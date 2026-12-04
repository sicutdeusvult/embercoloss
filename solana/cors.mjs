// ui.172: CORS for a side site that reads Ember's API from its own domain (the pull reads /api/solana/* and the SSE feed from pull's domain).
// SOLANA_CORS_ORIGINS is a comma list of origins (scheme + host, port when not the default), `*` for any, and `https://*.example.com` for every
// subdomain. Nothing set: no cross-origin header, as before (same-origin pages are unaffected; the demo server allows every origin so the side
// site's smoke test can run against it). The answer is pure so the tests cover it.
export function parseOrigins(raw) { return String(raw || '').split(',').map(s => s.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean); }
/** The `access-control-allow-origin` value for a request from `origin` under the `allowed` list: the origin itself, `*`, or '' (no header). */
export function corsOrigin(origin, allowed) {
  const list = Array.isArray(allowed) ? allowed : parseOrigins(allowed); if (!list.length) return '';
  const o = String(origin || '').trim().toLowerCase().replace(/\/+$/, ''); if (list.includes('*')) return o ? o : '*';
  if (!o || !/^https?:\/\/[^/\s]+$/.test(o)) return '';
  for (const a of list) { if (a === o) return o; const m = /^(https?):\/\/\*\.([^/\s]+)$/.exec(a); if (m) { const [, scheme, host] = m; const u = /^(https?):\/\/([^/:\s]+)(:\d+)?$/.exec(o); if (u && u[1] === scheme && (u[2] === host || u[2].endsWith('.' + host))) return o; } }
  return '';
}
/** The headers to add (none when the origin is not allowed). `vary: origin` keeps shared caches from serving one origin's answer to another. */
export function corsHeaders(origin, allowed, { methods = 'GET, POST, OPTIONS', headers = 'content-type' } = {}) {
  const v = corsOrigin(origin, allowed); if (!v) return {};
  return { 'access-control-allow-origin': v, 'access-control-allow-methods': methods, 'access-control-allow-headers': headers, 'access-control-max-age': '600', ...(v === '*' ? {} : { vary: 'origin' }) };
}
