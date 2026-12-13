/**
 * Cloudflare Workers AI -> Ollama API compatibility adapter for Genesis402.
 * Protected by constant-time bearer auth (env.AUTH_SECRET) across /api/*.
 */

const CHAT_MODELS = Object.freeze([
  {
    name: 'qwen2.5:7b',
    model: 'qwen2.5:7b',
    size: 7000000000,
    digest: 'cf-workers-ai-llama-3.1-8b-fast',
    details: { format: 'gguf', family: 'qwen2', parameter_size: '7.6B', quantization_level: 'Q4_K_M' }
  },
  {
    name: 'qwen2.5-coder:14b',
    model: 'qwen2.5-coder:14b',
    size: 7000000000,
    digest: 'cf-workers-ai-qwen-2.5-coder-32b',
    details: { format: 'gguf', family: 'qwen2', parameter_size: '32B', quantization_level: 'Q4_K_M' }
  },
  {
    name: 'nomic-embed-text:latest',
    model: 'nomic-embed-text:latest',
    size: 7000000000,
    digest: 'cf-workers-ai-bge-base-en-v1.5',
    details: { format: 'gguf', family: 'nomic-bert', parameter_size: '137M', quantization_level: 'F16' }
  }
]);

const CF_CHAT_DEFAULT = '@cf/meta/llama-3.1-8b-instruct-fast';
const CF_CHAT_FALLBACK = '@cf/meta/llama-3.1-8b-instruct';
const CF_CODER_MODEL = '@cf/qwen/qwen2.5-coder-32b-instruct';
const CF_EMBED_MODEL = '@cf/baai/bge-base-en-v1.5';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

async function sha256Bytes(value) {
  const bytes = new TextEncoder().encode(String(value || ''));
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function authorized(request, env) {
  const secret = env && typeof env.AUTH_SECRET === 'string' ? env.AUTH_SECRET : '';
  if (!secret) return false;
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const presented = auth.slice(7);
  const [a, b] = await Promise.all([sha256Bytes(presented), sha256Bytes(secret)]);
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function clampTokens(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 512;
  return Math.min(Math.max(Math.trunc(n), 1), 2048);
}

function clampTemperature(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0.2;
  return Math.min(Math.max(n, 0), 2);
}

function normalizeMessages(raw, jsonMode) {
  const list = Array.isArray(raw) ? raw.filter((m) => m && typeof m.content === 'string') : [];
  const msgs = list.map((m) => ({
    role: ['system', 'user', 'assistant'].includes(m.role) ? m.role : 'user',
    content: m.content
  }));
  if (msgs.length === 0) msgs.push({ role: 'user', content: 'OK' });
  if (jsonMode) {
    const idx = msgs.findIndex((m) => m.role === 'system');
    const rule = 'Return strictly valid JSON with no markdown code fences or prose outside the JSON object.';
    if (idx >= 0) {
      msgs[idx] = { role: 'system', content: `${msgs[idx].content}\n${rule}` };
    } else {
      msgs.unshift({ role: 'system', content: rule });
    }
  }
  return msgs;
}

async function runChat(ai, body) {
  const requested = String(body?.model || 'qwen2.5:7b');
  const isCoder = /coder/i.test(requested);
  const primary = isCoder ? CF_CODER_MODEL : CF_CHAT_DEFAULT;
  const fallback = isCoder ? CF_CHAT_DEFAULT : CF_CHAT_FALLBACK;
  const payload = {
    messages: normalizeMessages(body?.messages, body?.format === 'json'),
    max_tokens: clampTokens(body?.options?.num_predict),
    temperature: clampTemperature(body?.options?.temperature)
  };

  let res;
  try {
    res = await ai.run(primary, payload);
  } catch {
    res = await ai.run(fallback, payload);
  }

  const content = typeof res?.response === 'string'
    ? res.response
    : (res?.choices?.[0]?.message?.content || '');
  return { res, content, requested };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, backend: 'cloudflare-workers-ai' });
    }
    if (!url.pathname.startsWith('/api/')) {
      return json({ error: 'not_found' }, 404);
    }
    if (!(await authorized(request, env))) {
      return json({ error: 'unauthorized' }, 401);
    }

    if (request.method === 'GET' && url.pathname === '/api/tags') {
      const modifiedAt = new Date().toISOString();
      return json({
        models: CHAT_MODELS.map((m) => ({
          name: m.name,
          model: m.model,
          modified_at: modifiedAt,
          size: m.size,
          digest: m.digest,
          details: m.details
        }))
      });
    }

    if (request.method === 'GET' && url.pathname === '/api/ps') {
      const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      return json({
        models: CHAT_MODELS.map((m) => ({
          name: m.name,
          model: m.model,
          size: m.size,
          size_vram: m.size,
          digest: m.digest,
          details: m.details,
          expires_at: expiresAt
        }))
      });
    }

    if (request.method === 'POST' && url.pathname === '/api/chat') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'invalid_json' }, 400);
      }
      const started = Date.now();
      try {
        const { res, content, requested } = await runChat(env.AI, body);
        return json({
          model: requested,
          created_at: new Date().toISOString(),
          message: { role: 'assistant', content },
          done: true,
          done_reason: 'stop',
          total_duration: (Date.now() - started) * 1_000_000,
          prompt_eval_count: res?.usage?.prompt_tokens ?? null,
          eval_count: res?.usage?.completion_tokens ?? null
        });
      } catch (err) {
        return json({ error: 'ai_inference_failed', detail: err?.message || String(err) }, 502);
      }
    }

    if (request.method === 'POST' && url.pathname === '/api/embed') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'invalid_json' }, 400);
      }
      const rawInput = body?.input;
      const text = Array.isArray(rawInput) ? rawInput.map((v) => String(v ?? '')) : [String(rawInput ?? '')];
      try {
        const res = await env.AI.run(CF_EMBED_MODEL, { text });
        return json({
          model: String(body?.model || 'nomic-embed-text:latest'),
          embeddings: Array.isArray(res?.data) ? res.data : [],
          prompt_eval_count: null
        });
      } catch (err) {
        return json({ error: 'ai_embed_failed', detail: err?.message || String(err) }, 502);
      }
    }

    return json({ error: 'method_or_route_not_supported' }, 404);
  }
};
