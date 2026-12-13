const PAGES_ORIGIN = 'https://genesis402.pages.dev/';
const TWIN_HEALTH_URL = 'https://twin.unykorn.org/health';
const INCENTIV_STATUS_URL = 'https://incentiv.genesis402.com/status.json';

function escapeHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchJsonSafe(url, fetchImpl) {
  try {
    const r = await fetchImpl(url, {
      headers: { 'user-agent': 'genesis402-ssr-edge/1.0' },
      signal: AbortSignal.timeout(3500)
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

export function hydrateHtml(html, twinHealth, incentivStatus) {
  let out = html
    .replace(
      '360+ pay-per-call APIs for AI agents, paid per call in USDC over x402 or MPP.',
      '380+ live pay-per-call APIs for AI agents across Base, Polygon, Solana, Stellar, and Incentiv (eip155:24101), paid per call in USDC over x402 or MPP.'
    )
    .replace(
      'content="360+ pay-per-call APIs for AI agents, paid per call in USDC over x402 or MPP.',
      'content="380+ live pay-per-call APIs for AI agents across Base, Polygon, Solana, Stellar, and Incentiv (eip155:24101), paid per call in USDC over x402 or MPP.'
    );

  const items = [];
  const taskCount = Array.isArray(twinHealth?.tasks) ? twinHealth.tasks.length : null;
  const lanes = Array.isArray(twinHealth?.payable_lanes) ? twinHealth.payable_lanes : null;
  if (taskCount !== null) {
    items.push(`<span><strong>Endpoints Payable:</strong> ${escapeHtml(taskCount)} tasks</span>`);
  }
  if (lanes && lanes.length > 0) {
    items.push(`<span><strong>Active Rails:</strong> ${escapeHtml(lanes.join(', '))}</span>`);
  }
  const incBazaar = incentivStatus?.guardian?.bazaar;
  if (incBazaar) {
    const ownCount = Number(incBazaar.by_host?.['incentiv.genesis402.com'] || 0)
      + Number(incBazaar.by_host?.['incentiv.digitalgiant.xyz'] || 0)
      + Number(incBazaar.by_host?.['twin.unykorn.org'] || 0);
    items.push(`<span><strong>Incentiv Bazaar:</strong> ${escapeHtml(ownCount || incBazaar.eoa)} EOA / ${escapeHtml(incBazaar.userop ?? 0)} Smart Account UserOp live</span>`);
  }
  if (incentivStatus?.guardian?.chain_block != null) {
    items.push(`<span><strong>Incentiv Block:</strong> ${escapeHtml(incentivStatus.guardian.chain_block)}</span>`);
  }
  items.push('<span><strong>ERC-8004:</strong> <a href="https://8004scan.io/agents/base/95721" style="color:inherit;text-decoration:underline">#95721</a></span>');
  items.push('<span><a href="https://incentiv.genesis402.com/status" style="color:inherit;text-decoration:underline">Live Status Portal</a></span>');
  items.push('<span><code>npx -y genesis402-mcp</code></span>');

  const banner = `<section id="g402-live-ssr" aria-label="Live Production Telemetry" style="background:#0f172a;color:#f1f5f9;font:13px/1.45 ui-sans-serif,system-ui,sans-serif;padding:8px 16px;border-bottom:1px solid rgba(255,255,255,0.12);display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;justify-content:center">${items.join('')}</section>`;

  if (/<body[^>]*>/i.test(out)) {
    out = out.replace(/(<body[^>]*>)/i, `$1\n${banner}`);
  }
  return out;
}

export async function handle(
  request,
  env,
  fetchImpl = fetch,
  ctx = null,
  cache = typeof caches !== 'undefined' ? caches.default : null
) {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return fetchImpl(PAGES_ORIGIN, request);
  }
  const cacheKey = cache ? new Request(request.url, { method: 'GET' }) : null;
  if (cacheKey) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const headers = new Headers(hit.headers);
        headers.set('x-genesis402-ssr', 'edge-cache');
        return new Response(method === 'HEAD' ? null : hit.body, { status: hit.status, headers });
      }
    } catch {}
  }

  const [originRes, twinHealth, incentivStatus] = await Promise.all([
    fetchImpl(PAGES_ORIGIN, {
      method: 'GET',
      headers: { accept: 'text/html,*/*' },
      signal: AbortSignal.timeout(8000)
    }),
    fetchJsonSafe(env?.TWIN_HEALTH_URL || TWIN_HEALTH_URL, fetchImpl),
    fetchJsonSafe(env?.INCENTIV_STATUS_URL || INCENTIV_STATUS_URL, fetchImpl)
  ]);

  const ct = originRes.headers.get('content-type') || '';
  if (!originRes.ok || !ct.includes('text/html')) {
    return originRes;
  }

  const rawHtml = await originRes.text();
  const body = hydrateHtml(rawHtml, twinHealth, incentivStatus);
  const headers = new Headers(originRes.headers);
  headers.delete('content-length');
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'public, max-age=60, stale-while-revalidate=300');
  headers.set('x-genesis402-ssr', 'hydrated');

  const response = new Response(method === 'HEAD' ? null : body, { status: 200, headers });
  if (cacheKey && method === 'GET') {
    const cloned = new Response(body, { status: 200, headers });
    const put = Promise.resolve(cache.put(cacheKey, cloned)).catch(() => {});
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
  }
  return response;
}

export default { fetch: (request, env, ctx) => handle(request, env, fetch, ctx) };
