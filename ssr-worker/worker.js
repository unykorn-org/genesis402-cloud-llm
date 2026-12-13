const PAGES_ORIGIN = 'https://genesis402.pages.dev/';
const TWIN_HEALTH_URL = 'https://twin.unykorn.org/health';
const INCENTIV_STATUS_URL = 'https://incentiv.genesis402.com/status.json';
const INCENTIV_CATALOG_URL = 'https://incentiv.genesis402.com/catalog';

const PROBE_ALLOWLIST = new Set([
  'twin.unykorn.org',
  'incentiv.genesis402.com',
  'incentiv.digitalgiant.xyz',
]);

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
      headers: { 'user-agent': 'genesis402-ssr-edge/1.1' },
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

function jsonResponse(body, status = 200, maxAge = 30) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

export function hydrateHtml(html, twinHealth, incentivStatus) {
  const out = html;
  const items = [];
  const taskCount = Array.isArray(twinHealth?.tasks) ? twinHealth.tasks.length : null;
  const lanes = Array.isArray(twinHealth?.payable_lanes) ? twinHealth.payable_lanes : null;
  if (taskCount !== null) {
    items.push(`<span><strong>Endpoints Payable:</strong> ${escapeHtml(taskCount)} tasks</span>`);
  }
  if (lanes && lanes.length > 0) {
    items.push(`<span><strong>Active Rails:</strong> ${escapeHtml(lanes.join(', '))}</span>`);
  }
  const incDir = incentivStatus?.guardian?.bazaar;
  if (incDir) {
    const ownCount =
      Number(incDir.by_host?.['incentiv.genesis402.com'] || 0) +
      Number(incDir.by_host?.['incentiv.digitalgiant.xyz'] || 0) +
      Number(incDir.by_host?.['twin.unykorn.org'] || 0);
    items.push(
      `<span><strong>Incentiv Directory:</strong> ${escapeHtml(ownCount || incDir.eoa)} EOA / ${escapeHtml(incDir.userop ?? 0)} Smart Account UserOp live</span>`
    );
  }
  if (incentivStatus?.guardian?.chain_block != null) {
    items.push(`<span><strong>Incentiv Block:</strong> ${escapeHtml(incentivStatus.guardian.chain_block)}</span>`);
  }
  items.push('<span><strong>ERC-8004:</strong> <a href="https://8004scan.io/agents/base/95721">#95721</a></span>');
  items.push('<span><a href="/catalog/">Catalog</a></span>');
  items.push('<span><a href="/rails/">Rails</a></span>');
  items.push('<span><a href="/pricing/">Pricing</a></span>');
  items.push('<span><code>npx -y genesis402-mcp</code></span>');

  const banner = `<section id="g402-live-ssr" class="ssr-strip" aria-label="Live Production Telemetry">${items.join('')}</section>`;

  if (/<body[^>]*>/i.test(out)) {
    return out.replace(/(<body[^>]*>)/i, `$1\n${banner}`);
  }
  return out;
}

async function handleApiBridge(url, env, fetchImpl) {
  if (url.pathname === '/api/live/incentiv-status') {
    const data = await fetchJsonSafe(env?.INCENTIV_STATUS_URL || INCENTIV_STATUS_URL, fetchImpl);
    if (!data) return jsonResponse({ error: 'incentiv_status_unavailable' }, 502, 0);
    return jsonResponse(data, 200, 30);
  }

  if (url.pathname === '/api/live/incentiv-catalog') {
    const data = await fetchJsonSafe(env?.INCENTIV_CATALOG_URL || INCENTIV_CATALOG_URL, fetchImpl);
    if (!data) return jsonResponse({ error: 'incentiv_catalog_unavailable' }, 502, 0);
    return jsonResponse(data, 200, 60);
  }

  if (url.pathname === '/api/live/probe402') {
    const rawTarget = url.searchParams.get('url') || '';
    const method = (url.searchParams.get('method') || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
    let parsedTarget;
    try {
      parsedTarget = new URL(rawTarget);
    } catch {
      return jsonResponse({ error: 'invalid_url' }, 400, 0);
    }
    if (parsedTarget.protocol !== 'https:' || !PROBE_ALLOWLIST.has(parsedTarget.host)) {
      return jsonResponse({ error: 'host_not_allowlisted' }, 403, 0);
    }
    try {
      const r = await fetchImpl(parsedTarget.toString(), {
        method,
        headers: { accept: 'application/json', ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
        ...(method === 'POST' ? { body: '{}' } : {}),
        signal: AbortSignal.timeout(7000),
      });
      const hdr = r.headers.get('payment-required');
      let parsedHeader = null;
      if (hdr) {
        try {
          parsedHeader = JSON.parse(atob(hdr));
        } catch {}
      }
      let jsonBody = null;
      try {
        jsonBody = await r.json();
      } catch {}
      return jsonResponse(
        {
          http_status: r.status,
          target: parsedTarget.toString(),
          x402_header_present: Boolean(hdr),
          accepts: parsedHeader?.accepts || jsonBody?.accepts || [],
        },
        200,
        0
      );
    } catch (err) {
      return jsonResponse({ error: 'probe_failed', message: err.message }, 502, 0);
    }
  }

  return jsonResponse({ error: 'not_found' }, 404, 0);
}

export async function handle(
  request,
  env,
  fetchImpl = fetch,
  ctx = null,
  cache = typeof caches !== 'undefined' ? caches.default : null
) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/live/')) {
    return handleApiBridge(url, env, fetchImpl);
  }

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

  const targetPage = new URL(url.pathname + url.search, PAGES_ORIGIN).toString();
  const [originRes, twinHealth, incentivStatus] = await Promise.all([
    fetchImpl(targetPage, {
      method: 'GET',
      headers: { accept: 'text/html,*/*' },
      signal: AbortSignal.timeout(8000),
    }),
    fetchJsonSafe(env?.TWIN_HEALTH_URL || TWIN_HEALTH_URL, fetchImpl),
    fetchJsonSafe(env?.INCENTIV_STATUS_URL || INCENTIV_STATUS_URL, fetchImpl),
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
