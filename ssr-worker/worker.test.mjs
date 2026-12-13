import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, hydrateHtml } from './worker.js';

const SAMPLE_HTML = `<!doctype html><html><head><title>Genesis402</title></head><body><main>App</main></body></html>`;

test('hydrateHtml injects strict-CSP class-based telemetry without inline styles or emojis', () => {
  const html = hydrateHtml(
    SAMPLE_HTML,
    { tasks: new Array(380).fill('x'), payable_lanes: ['base:usdc', 'incentiv:usdc'] },
    {
      guardian: {
        chain_block: 7297100,
        bazaar: {
          eoa: 103,
          userop: 16,
          by_host: { 'incentiv.genesis402.com': 50, 'incentiv.digitalgiant.xyz': 50, 'twin.unykorn.org': 3 },
        },
      },
    }
  );
  assert.match(html, /id="g402-live-ssr" class="ssr-strip"/);
  assert.doesNotMatch(html, /\sstyle="/i);
  assert.doesNotMatch(html, /\bbazaar\b/i);
  assert.match(html, /380 tasks/);
  assert.match(html, /103 EOA \/ 16 Smart Account UserOp live/);
  assert.match(html, /7297100/);
  assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(html), false);
});

test('handle degrades gracefully when telemetry endpoints fail', async () => {
  const mockFetch = async (url) => {
    if (url.startsWith('https://genesis402.pages.dev')) {
      return new Response(SAMPLE_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    throw new Error('timeout');
  };
  const res = await handle(new Request('https://genesis402.com/'), {}, mockFetch, null, null);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-genesis402-ssr'), 'hydrated');
  const html = await res.text();
  assert.match(html, /id="g402-live-ssr"/);
  assert.match(html, /#95721/);
});

test('/api/live/probe402 blocks non-allowlisted hosts and bridges real 402 headers for allowlisted rails', async () => {
  const blocked = await handle(
    new Request('https://genesis402.com/api/live/probe402?url=https://evil.example/test'),
    {},
    async () => new Response('no'),
    null,
    null
  );
  assert.equal(blocked.status, 403);

  const allowed = await handle(
    new Request('https://genesis402.com/api/live/probe402?method=POST&url=https://incentiv.genesis402.com/incentiv/aa/derive-smart-account'),
    {},
    async () =>
      new Response(JSON.stringify({ x402Version: 2, accepts: [{ network: 'eip155:24101', scheme: 'incentiv-userop' }] }), {
        status: 402,
        headers: { 'content-type': 'application/json' },
      }),
    null,
    null
  );
  assert.equal(allowed.status, 200);
  const body = await allowed.json();
  assert.equal(body.http_status, 402);
  assert.equal(body.accepts[0].scheme, 'incentiv-userop');
});
