import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

const SECRET = 'test-secret-0123456789abcdef';

function makeAi(handler) {
  const calls = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input });
      return handler(model, input, calls.length);
    }
  };
}

test('GET /health returns 200 without auth', async () => {
  const res = await worker.fetch(new Request('https://example.workers.dev/health'), { AUTH_SECRET: SECRET });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { ok: true, backend: 'cloudflare-workers-ai' });
});

test('GET /api/tags rejects missing or wrong bearer token with 401', async () => {
  const res1 = await worker.fetch(new Request('https://example.workers.dev/api/tags'), { AUTH_SECRET: SECRET });
  assert.equal(res1.status, 401);
  const res2 = await worker.fetch(
    new Request('https://example.workers.dev/api/tags', { headers: { authorization: 'Bearer wrong' } }),
    { AUTH_SECRET: SECRET }
  );
  assert.equal(res2.status, 401);
});

test('GET /api/tags and /api/ps list all 3 expected models', async () => {
  const headers = { authorization: `Bearer ${SECRET}` };
  const tagsRes = await worker.fetch(new Request('https://example.workers.dev/api/tags', { headers }), { AUTH_SECRET: SECRET });
  assert.equal(tagsRes.status, 200);
  const tags = await tagsRes.json();
  assert.deepEqual(tags.models.map((m) => m.name), ['qwen2.5:7b', 'qwen2.5-coder:14b', 'nomic-embed-text:latest']);

  const psRes = await worker.fetch(new Request('https://example.workers.dev/api/ps', { headers }), { AUTH_SECRET: SECRET });
  assert.equal(psRes.status, 200);
  const ps = await psRes.json();
  assert.equal(ps.models.length, 3);
  assert.equal(ps.models[0].size_vram, 7000000000);
  assert.ok(Date.parse(ps.models[0].expires_at) > Date.now() + 23 * 3600 * 1000);
});

test('POST /api/chat routes default model, passes options + json guard, and falls back on error', async () => {
  const ai = makeAi(async (model) => {
    if (model === '@cf/meta/llama-3.1-8b-instruct-fast') throw new Error('primary busy');
    return { response: '{"ok":true}', usage: { prompt_tokens: 11, completion_tokens: 4 } };
  });
  const res = await worker.fetch(
    new Request('https://example.workers.dev/api/chat', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'qwen2.5:7b',
        messages: [{ role: 'user', content: 'Return json' }],
        format: 'json',
        options: { num_predict: 64, temperature: 0.1 }
      })
    }),
    { AUTH_SECRET: SECRET, AI: ai }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(ai.calls.length, 2);
  assert.equal(ai.calls[0].model, '@cf/meta/llama-3.1-8b-instruct-fast');
  assert.equal(ai.calls[1].model, '@cf/meta/llama-3.1-8b-instruct');
  assert.equal(ai.calls[0].input.max_tokens, 64);
  assert.equal(ai.calls[0].input.temperature, 0.1);
  assert.equal(ai.calls[0].input.messages[0].role, 'system');
  assert.match(ai.calls[0].input.messages[0].content, /strictly valid JSON/i);
  assert.equal(body.message.content, '{"ok":true}');
  assert.equal(body.done, true);
  assert.equal(body.prompt_eval_count, 11);
  assert.equal(body.eval_count, 4);
});

test('POST /api/chat routes coder models to qwen2.5-coder-32b', async () => {
  const ai = makeAi(async () => ({ response: 'function ok() {}' }));
  const res = await worker.fetch(
    new Request('https://example.workers.dev/api/chat', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'qwen2.5-coder:14b',
        messages: [{ role: 'user', content: 'Write ok' }]
      })
    }),
    { AUTH_SECRET: SECRET, AI: ai }
  );
  assert.equal(res.status, 200);
  assert.equal(ai.calls[0].model, '@cf/qwen/qwen2.5-coder-32b-instruct');
  const body = await res.json();
  assert.equal(body.message.content, 'function ok() {}');
});

test('POST /api/embed calls bge-base-en-v1.5 and returns 768-dim vectors', async () => {
  const vec = Array(768).fill(0.01);
  const ai = makeAi(async () => ({ data: [vec] }));
  const res = await worker.fetch(
    new Request('https://example.workers.dev/api/embed', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'nomic-embed-text:latest', input: 'hello' })
    }),
    { AUTH_SECRET: SECRET, AI: ai }
  );
  assert.equal(res.status, 200);
  assert.equal(ai.calls[0].model, '@cf/baai/bge-base-en-v1.5');
  assert.deepEqual(ai.calls[0].input, { text: ['hello'] });
  const body = await res.json();
  assert.equal(body.embeddings.length, 1);
  assert.equal(body.embeddings[0].length, 768);
});
