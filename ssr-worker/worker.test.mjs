import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, hydrateHtml } from './worker.js';

const SAMPLE_HTML = `<!doctype html><html><head>
<meta name="description" content="Genesis402 by UnyKorn: 360+ pay-per-call APIs for AI agents, paid per call in USDC over x402 or MPP.">
<meta property="og:description" content="360+ pay-per-call APIs for AI agents, paid per call in USDC over x402 or MPP.">
</head><body><main>App</main></body></html>`;

test('hydrateHtml upgrades meta descriptions and injects live telemetry without emojis', () => {
  const html = hydrateHtml(
    SAMPLE_HTML,
    { tasks: new Array(380).fill('x'), payable_lanes: ['base:usdc', 'incentiv:usdc'] },
    { guardian: { chain_block: 7297100, bazaar: { eoa: 103, userop: 16, by_host: { 'incentiv.genesis402.com': 50, 'incentiv.digitalgiant.xyz': 50, 'twin.unykorn.org': 3 } } } }
  );
  assert.match(html, /380\+ live pay-per-call APIs/);
  assert.match(html, /id="g402-live-ssr"/);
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
