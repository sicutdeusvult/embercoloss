// 🦎 Coingecko API client (Parity, the Discount Window, the PayBox parity tools; Lens and Watch for the Seeker app). One place that talks
// to Coingecko, so one place that holds the key, the rate budget and the cache.
//
//   COINGECKO_API_KEY     the key. Never logged, never in an error, never sent anywhere but Coingecko's own host
//   COINGECKO_API_PLAN    "pro" (any paid plan, the hackathon's Analyst key included: pro-api.coingecko.com, x-cg-pro-api-key) or
//                         "demo" (the free Demo key: api.coingecko.com, x-cg-demo-api-key). Default: pro
//   COINGECKO_API_BASE    overrides the base URL (a test server)
//   COINGECKO_RPM         requests a minute this process may spend (default 240 on pro, 25 on demo: under the plan's own limit on purpose)
//
// What the client does for every caller:
//   - a token bucket: no burst can pass the minute budget, and a request that would wait too long is refused instead of queued forever
//   - a cache per URL with a freshness the caller picks, and one request in flight per URL however many callers ask at once
//   - on a failure, the last good answer for that URL when it is still inside its stale window (the answer says so: `stale: true`)
//   - 429 and 5xx are retried with backoff (Retry-After is honoured); other 4xx are not: they are the caller's mistake or the plan's limit
//   - a count of what was spent, by endpoint family, for the status route
//   - the `total` header of a paged answer (the megafilter's count of matching coins), kept with the answer it came with
//   - a count of the wallets read a minute and a day for the whole server (walletGate): a wallet is an address anybody may type, and each one costs requests
//
// The response shapes below follow Coingecko's own TypeScript SDK (@coingecko/coingecko-typescript 9.1.0, generated from their OpenAPI
// file): every field this file reads is named there. The wrappers turn the JSON:API envelopes into flat rows and never invent a value:
// a number Coingecko did not send is null here, not zero.

const BASES = { pro: 'https://pro-api.coingecko.com/api/v3', demo: 'https://api.coingecko.com/api/v3' };
const HEADERS = { pro: 'x-cg-pro-api-key', demo: 'x-cg-demo-api-key' };
export const NETWORK = 'solana'; // Coingecko's onchain network id for Solana

/** Everything injectable, so the tests run without a network and without a clock. */
export const _deps = { fetch: (...a) => globalThis.fetch(...a), now: () => Date.now(), sleep: ms => new Promise(r => setTimeout(r, ms)), env: () => process.env };

export class CgError extends Error {
  constructor(message, { status = 0, code = '', path = '', retryable = false } = {}) { super(message); this.name = 'CgError'; this.status = status; this.code = code; this.path = path; this.retryable = retryable; }
}

/** The client's configuration, read at call time (a key added to the environment needs no restart of the importing module). Pure. */
export function cgConfig(env = _deps.env()) {
  const key = String(env.COINGECKO_API_KEY || env.CG_API_KEY || '').trim();
  const plan = /^demo$/i.test(String(env.COINGECKO_API_PLAN || '').trim()) ? 'demo' : 'pro';
  const base = String(env.COINGECKO_API_BASE || BASES[plan]).trim().replace(/\/+$/, '');
  const rpmEnv = Number(env.COINGECKO_RPM); const rpm = Number.isFinite(rpmEnv) && rpmEnv > 0 ? Math.min(1000, Math.floor(rpmEnv)) : plan === 'demo' ? 25 : 240;
  return { key, plan, base, header: HEADERS[plan], rpm, configured: Boolean(key), multiMax: plan === 'demo' ? 30 : 50 };
}
export const cgConfigured = () => cgConfig().configured;

// ---------------------------------------------------------------- the budget, the cache, the meter
const bucket = { tokens: null, at: 0, rpm: 0 };
/** Take one request from the minute budget; resolves with the wait in ms, rejects when the wait would pass `maxWaitMs`. */
async function takeToken(rpm, maxWaitMs) {
  const now = _deps.now(); if (bucket.tokens === null || bucket.rpm !== rpm) { bucket.tokens = Math.min(rpm, 20); bucket.at = now; bucket.rpm = rpm; }
  const perMs = rpm / 60_000; bucket.tokens = Math.min(rpm, bucket.tokens + (now - bucket.at) * perMs); bucket.at = now;
  if (bucket.tokens >= 1) { bucket.tokens -= 1; return 0; }
  const wait = Math.ceil((1 - bucket.tokens) / perMs); if (wait > maxWaitMs) throw new CgError(`Coingecko budget: ${rpm} requests a minute are spent, the next one is ${Math.ceil(wait / 1000)} s away`, { status: 429, code: 'LOCAL_BUDGET', retryable: true });
  bucket.tokens -= 1; await _deps.sleep(wait); return wait;
}
const cache = new Map(); const inflight = new Map(); const CACHE_MAX = 4000; const notCovered = new Map(); /* pools Coingecko keeps no liquidity events for (poolLiquidityEvents) */
const mintsMemo = { at: 0, map: null }; /* the coin ids with a token on Solana, as a Map, built once per answer (coinSolanaMints) */
const meter = { startedAt: 0, calls: 0, ok: 0, errors: 0, retried: 0, throttled: 0, cacheHits: 0, staleServed: 0, byFamily: {}, lastError: '', lastErrorAt: 0, lastOkAt: 0 };
const family = path => path === '/coins/megafilter' ? 'megafilter' : path.startsWith('/onchain/') ? (path.includes('/wallets/') ? 'onchain wallets' : path.includes('/ohlcv/') ? 'onchain ohlcv' : path.includes('/trades') ? 'onchain trades' : path.includes('/pools') ? 'onchain pools' : 'onchain tokens') : path.startsWith('/rwas') ? 'rwa' : path === '/key' ? 'key' : path.split('/')[1] || 'other';
export function cgUsage() { return { ...meter, byFamily: { ...meter.byFamily }, cached: cache.size, budget: { rpm: bucket.rpm || cgConfig().rpm, available: bucket.tokens === null ? null : Math.floor(bucket.tokens) } }; }
/** Forget everything (tests, and the operator's refresh). */
export function cgReset() { cache.clear(); inflight.clear(); notCovered.clear(); walletReads.length = 0; walletDay.key = 0; walletDay.used = 0; mintsMemo.at = 0; mintsMemo.map = null; bucket.tokens = null; Object.assign(meter, { startedAt: 0, calls: 0, ok: 0, errors: 0, retried: 0, throttled: 0, cacheHits: 0, staleServed: 0, byFamily: {}, lastError: '', lastErrorAt: 0, lastOkAt: 0 }); }

/** Words a visitor may read: never the key, whatever the upstream echoed back. Pure. */
export function scrub(text, key = cgConfig().key) { let s = String(text ?? ''); if (key) s = s.split(key).join('[key]'); return s.replace(/x_cg_(pro|demo)_api_key=[^&\s"']+/gi, 'x_cg_$1_api_key=[key]').replace(/CG-[A-Za-z0-9]{16,}/g, '[key]').slice(0, 300); }
/** The reason in Coingecko's error body, whichever of its shapes it came in. Pure. */
export function upstreamReason(body) {
  if (!body || typeof body !== 'object') return ''; const s = body.status;
  if (s && typeof s === 'object' && (s.error_message || s.error_code)) return `${s.error_message || 'error'}${s.error_code ? ` (code ${s.error_code})` : ''}`;
  if (typeof body.error === 'string') return body.error; if (body.error && typeof body.error === 'object') return String(body.error.message || body.error.status?.error_message || JSON.stringify(body.error).slice(0, 160));
  if (Array.isArray(body.errors) && body.errors.length) return body.errors.map(e => e?.title || e?.detail || String(e)).join('; ');
  return '';
}
const qs = params => Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== '').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');

/**
 * GET one Coingecko path. Answers { body, at, cached, stale, total }.
 *   ttlMs    how long an answer is fresh (served from memory, no request)
 *   staleMs  how long past that an answer may still be served when the request fails (0: never)
 *   maxWaitMs how long this caller is willing to wait for the minute budget
 *   shape    a function the answer goes through before it is kept: a very large answer (the list of every coin) is kept as the part
 *            that is read from it, not whole. One shape per path: the kept answer is the shaped one for every caller of that URL
 * `total` is Coingecko's `total` response header as a number (the megafilter sends how many coins match there), null when none came.
 */
export async function cgGet(path, params = {}, { ttlMs = 30_000, staleMs = 0, timeoutMs = 9000, maxWaitMs = 8000, retries = 2, shape = null } = {}) {
  const cfg = cgConfig(); if (!cfg.configured) throw new CgError('COINGECKO_API_KEY is not set on this server', { status: 503, code: 'NO_KEY', path });
  const q = qs(params); const id = `${cfg.base}${path}${q ? `?${q}` : ''}`; const now = _deps.now(); const hit = cache.get(id);
  if (hit && now - hit.at < ttlMs) { meter.cacheHits++; return { body: hit.body, at: hit.at, cached: true, stale: false, total: hit.total ?? null }; }
  if (inflight.has(id)) return inflight.get(id);
  const run = (async () => {
    if (!meter.startedAt) meter.startedAt = now; let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const waited = await takeToken(cfg.rpm, maxWaitMs); if (waited > 0) meter.throttled++;
        meter.calls++; const fam = family(path); meter.byFamily[fam] = (meter.byFamily[fam] || 0) + 1;
        let res; try { res = await _deps.fetch(id, { headers: { accept: 'application/json', [cfg.header]: cfg.key, 'user-agent': 'ember-parity/1.0 (+https://embercurve.fun/parity)' }, signal: AbortSignal.timeout(timeoutMs) }); }
        catch (e) { throw new CgError(`Coingecko did not answer (${e?.name === 'TimeoutError' ? `timeout after ${timeoutMs} ms` : scrub(e?.cause?.code || e?.message || e, cfg.key)})`, { status: 0, code: 'NETWORK', path, retryable: true }); }
        const text = await res.text(); let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = null; }
        if (!res.ok) {
          const reason = scrub(upstreamReason(body) || text.slice(0, 160) || res.statusText, cfg.key); const retryable = res.status === 429 || res.status >= 500;
          const err = new CgError(`Coingecko answered ${res.status}${reason ? `: ${reason}` : ''}`, { status: res.status, code: String(body?.status?.error_code || body?.error_code || ''), path, retryable });
          if (retryable && attempt < retries) { const ra = Number(res.headers?.get?.('retry-after')); const wait = Number.isFinite(ra) && ra > 0 ? Math.min(20_000, ra * 1000) : Math.min(8000, 600 * 2 ** attempt) + Math.floor(Math.random() * 250); meter.retried++; lastErr = err; await _deps.sleep(wait); continue; }
          throw err;
        }
        if (body === null) throw new CgError('Coingecko answered with something that is not JSON', { status: res.status, code: 'NOT_JSON', path, retryable: false });
        const at = _deps.now(); if (cache.size >= CACHE_MAX) { const cut = at - 3_600_000; for (const [k, v] of cache) if (v.at < cut) cache.delete(k); if (cache.size >= CACHE_MAX) cache.clear(); }
        const total = num(res.headers?.get?.('total')); const kept = typeof shape === 'function' ? shape(body) : body;
        cache.set(id, { body: kept, at, total }); meter.ok++; meter.lastOkAt = at; return { body: kept, at, cached: false, stale: false, total };
      } catch (e) {
        lastErr = e instanceof CgError ? e : new CgError(scrub(e?.message || e, cfg.key), { path, retryable: false });
        if (lastErr.retryable && lastErr.code !== 'LOCAL_BUDGET' && attempt < retries) { meter.retried++; await _deps.sleep(Math.min(8000, 500 * 2 ** attempt)); continue; }
        break;
      }
    }
    /* which wallet somebody looked up is nobody else's business: the status page names the endpoint, never the address */
    meter.errors++; meter.lastError = `${path.replace(/\/wallets\/[^/]+/, '/wallets/(address)')}: ${lastErr?.message || 'failed'}`.slice(0, 240); meter.lastErrorAt = _deps.now();
    if (hit && staleMs > 0 && _deps.now() - hit.at < ttlMs + staleMs) { meter.staleServed++; return { body: hit.body, at: hit.at, cached: true, stale: true, error: lastErr.message, total: hit.total ?? null }; }
    throw lastErr;
  })().finally(() => inflight.delete(id));
  inflight.set(id, run); return run;
}

// ---------------------------------------------------------------- reading the JSON:API envelopes
/** A finite number or null: Coingecko sends most figures as strings, and "nothing" as null, "" or a missing key. Pure. */
export const num = v => { if (v === null || v === undefined || v === '') return null; const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : null; };
const unix = v => { if (v === null || v === undefined || v === '') return null; if (typeof v === 'number') return v > 1e12 ? Math.floor(v / 1000) : Math.floor(v); const s = String(v); if (/^\d+$/.test(s)) { const n = Number(s); return n > 1e12 ? Math.floor(n / 1000) : n; } const t = Date.parse(s); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
/** "solana_<address>" → "<address>" (Coingecko's ids carry the network in front). Pure. */
export const addressOfId = id => { const s = String(id || ''); const i = s.indexOf('_'); return i >= 0 ? s.slice(i + 1) : s; };
const windows = (o, keys = ['m5', 'm15', 'm30', 'h1', 'h6', 'h24']) => Object.fromEntries(keys.map(k => [k, num(o?.[k])]));
const txWindows = o => Object.fromEntries(['m5', 'm15', 'm30', 'h1', 'h6', 'h24'].map(k => [k, o?.[k] ? { buys: num(o[k].buys), sells: num(o[k].sells), buyers: num(o[k].buyers), sellers: num(o[k].sellers) } : null]));
const maybeWindows = o => (o && typeof o === 'object' ? windows(o) : null);
/** A launchpad curve's line on a token or a pool ("launchpad_details"): how full the curve is, whether it graduated and into which pool. Null when Coingecko sent none. Pure. */
export const launchpadOf = d => (d && typeof d === 'object' ? { graduationPct: num(d.graduation_percentage), completed: d.completed === true, completedAt: unix(d.completed_at), migratedPool: String(d.migrated_destination_pool_address || '') } : null);
const TX_SPANS = [['m5', 300], ['m15', 900], ['m30', 1800], ['h1', 3600], ['h6', 21_600], ['h24', 86_400]];
/**
 * How recently a pool traded, read from its trade counts by window. Only the token endpoints send a pool's `last_trade_timestamp`;
 * the pool endpoints (a token's page of pools, pools by address) send the counts alone, so they are what says whether such a pool is
 * alive. `tradedWithinS`: the shortest window that holds a trade, in seconds (null when no window was sent or none holds one).
 * `idle24h`: the 24-hour window was sent and it is empty. Pure.
 */
export function recencyOf(tx) {
  let within = null, idle = false;
  for (const [k, span] of TX_SPANS) { const w = tx?.[k]; if (!w || (w.buys === null && w.sells === null)) continue; const n = (w.buys || 0) + (w.sells || 0); if (n > 0 && within === null) within = span; if (k === 'h24') idle = n === 0; }
  return { tradedWithinS: within, idle24h: idle };
}

/**
 * One pool, flat, seen from one token's side. `forMint` decides which side of the pair "the token" is: its price, its balance in the
 * pool and what stands against it. Coingecko's pool rows name a base and a quote; a tokenized stock is the base in most pools and the
 * quote in some, so nothing here assumes either. Pure.
 */
export function poolRow(p, forMint = '') {
  const a = p?.attributes || {}; const rel = p?.relationships || {}; const base = addressOfId(rel.base_token?.data?.id); const quote = addressOfId(rel.quote_token?.data?.id);
  const side = forMint && quote === forMint && base !== forMint ? 'quote' : 'base'; const isBase = side === 'base';
  const tokenPrice = num(a.token_price_usd) ?? num(isBase ? a.base_token_price_usd : a.quote_token_price_usd); const tx = txWindows(a.transactions);
  return {
    address: String(a.address || addressOfId(p?.id)), name: String(a.pool_name || a.name || ''), dex: String(rel.dex?.data?.id || ''), side,
    mint: isBase ? base : quote, otherMint: isBase ? quote : base,
    priceUsd: tokenPrice, otherPriceUsd: num(isBase ? a.quote_token_price_usd : a.base_token_price_usd),
    reserveUsd: num(a.reserve_in_usd),
    /* the composition (asked for with include_composition): what the pool holds of each side. Null when the plan or the endpoint did not send it */
    tokenBalance: num(isBase ? a.base_token_balance : a.quote_token_balance), tokenLiquidityUsd: num(isBase ? a.base_token_liquidity_usd : a.quote_token_liquidity_usd),
    otherBalance: num(isBase ? a.quote_token_balance : a.base_token_balance), otherLiquidityUsd: num(isBase ? a.quote_token_liquidity_usd : a.base_token_liquidity_usd),
    feePct: num(a.pool_fee_percentage), lockedPct: num(a.locked_liquidity_percentage),
    volumeUsd: windows(a.volume_usd), tx, priceChangePct: windows(a.price_change_percentage),
    /* the volume breakdown (asked for with include_volume_breakdown): dollars of THE TOKEN bought and sold by window. Coingecko counts both from the pool's base token, so a token
       that is the pool's quote reads them the other way round (a buy of the base is a sale of the quote). Null when the endpoint did not send it */
    buyUsd: maybeWindows(isBase ? a.buy_volume_usd : a.sell_volume_usd), sellUsd: maybeWindows(isBase ? a.sell_volume_usd : a.buy_volume_usd), launchpad: launchpadOf(a.launchpad_details),
    createdAt: unix(a.pool_created_at), lastTradeAt: unix(a.last_trade_timestamp), ...recencyOf(tx),
  };
}
/** A pool's trade counts by window as THE TOKEN's buys and sells: the counts come from the base token's side, so they are swapped for a token that is the quote. Pure. */
export function txForToken(row) {
  if (row?.side !== 'quote') return row?.tx || {};
  return Object.fromEntries(Object.entries(row.tx || {}).map(([k, w]) => [k, w ? { buys: w.sells, sells: w.buys, buyers: w.sellers, sellers: w.buyers } : null]));
}
/** One token, flat. Pure. */
export function tokenRow(t) {
  const a = t?.attributes || {};
  return { mint: String(a.address || addressOfId(t?.id)), symbol: String(a.symbol || ''), name: String(a.name || ''), decimals: num(a.decimals), image: a.image_url && a.image_url !== 'missing.png' ? String(a.image_url) : '', coingeckoId: a.coingecko_coin_id || '',
    priceUsd: num(a.price_usd), reserveUsd: num(a.total_reserve_in_usd), volume24hUsd: num(a.volume_usd?.h24), marketCapUsd: num(a.market_cap_usd), fdvUsd: num(a.fdv_usd), lastTradeAt: unix(a.last_trade_timestamp),
    topPoolIds: (t?.relationships?.top_pools?.data || []).map(x => String(x?.id || '')).filter(Boolean) };
}

// ---------------------------------------------------------------- onchain (GeckoTerminal) endpoints
// Three endpoints describe pools, and each sends a different part (docs.coingecko.com, read on 2 December 2026):
//   tokens/multi?include=top_pools   ONE pool per token, the most liquid: what it holds of each side, the time of its last trade. No fee
//   tokens/{mint}/pools              every pool of a token, 20 a page: price, reserve, volume and trade counts. No composition, fee or trade time
//   pools/multi/{addresses}          any 50 pools: what each holds of each side, its fee tier, volume and trade counts. No trade time
// So a token's full depth takes the three together (solana/parity.mjs lays them over one another), and a pool whose trade time nobody
// sends is judged by its trade counts (recencyOf).
/**
 * Many tokens in one request, each with its most liquid pool and what that pool holds.
 * GET /onchain/networks/{network}/tokens/multi/{addresses}?include=top_pools&include_composition=true
 * Answers { tokens: Map<mint, token & { pools: poolRow[] }>, at, stale }. A mint Coingecko does not know is simply absent (their rule).
 */
export async function tokensMulti(mints, { network = NETWORK, ttlMs = 45_000, staleMs = 600_000, ...rest } = {}) {
  const cfg = cgConfig(); const list = [...new Set((mints || []).map(String).filter(Boolean))]; const out = new Map(); let at = Infinity, stale = false; const errors = [];
  const chunks = []; for (let i = 0; i < list.length; i += cfg.multiMax) chunks.push(list.slice(i, i + cfg.multiMax));
  await Promise.all(chunks.map(async chunk => {
    try {
      const r = await cgGet(`/onchain/networks/${network}/tokens/multi/${chunk.join(',')}`, { include: 'top_pools', include_composition: 'true' }, { ttlMs, staleMs, ...rest });
      const pools = new Map(); for (const inc of r.body?.included || []) if (inc?.type === 'pool') pools.set(String(inc.id), inc);
      for (const t of r.body?.data || []) { const row = tokenRow(t); row.pools = row.topPoolIds.map(id => pools.get(id)).filter(Boolean).map(p => poolRow(p, row.mint)); row.at = Math.floor(r.at / 1000); row.stale = Boolean(r.stale); out.set(row.mint, row); }
      at = Math.min(at, r.at); stale ||= Boolean(r.stale);
    } catch (e) { errors.push(e instanceof CgError ? e : new CgError(scrub(e?.message || e))); }
  }));
  if (!out.size && errors.length) throw errors[0];
  return { tokens: out, at: Number.isFinite(at) ? Math.floor(at / 1000) : Math.floor(_deps.now() / 1000), stale, errors: errors.map(e => e.message) };
}
/** The pools a token trades in, the busiest twenty (Coingecko's own order: liquidity and 24-hour volume). GET /onchain/networks/{network}/tokens/{address}/pools */
export async function tokenPools(mint, { network = NETWORK, page = 1, ttlMs = 45_000, staleMs = 600_000, ...rest } = {}) {
  const r = await cgGet(`/onchain/networks/${network}/tokens/${mint}/pools`, { include: 'dex', page, sort: 'h24_volume_usd_liquidity_desc' }, { ttlMs, staleMs, ...rest });
  const dexNames = new Map(); for (const inc of r.body?.included || []) if (inc?.type === 'dex') dexNames.set(String(inc.id), String(inc.attributes?.name || inc.id));
  return { pools: (r.body?.data || []).map(p => { const row = poolRow(p, mint); row.dexName = dexNames.get(row.dex) || row.dex; return row; }), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** Up to 30 or 50 pools by address, with what each holds and its fee tier. GET /onchain/networks/{network}/pools/multi/{addresses} */
export async function poolsMulti(addresses, forMint, { network = NETWORK, ttlMs = 45_000, staleMs = 600_000 } = {}) {
  const cfg = cgConfig(); const list = [...new Set((addresses || []).map(String).filter(Boolean))].slice(0, cfg.multiMax); if (!list.length) return { pools: [], at: Math.floor(_deps.now() / 1000), stale: false };
  const r = await cgGet(`/onchain/networks/${network}/pools/multi/${list.join(',')}`, { include: 'dex', include_composition: 'true' }, { ttlMs, staleMs });
  const dexNames = new Map(); for (const inc of r.body?.included || []) if (inc?.type === 'dex') dexNames.set(String(inc.id), String(inc.attributes?.name || inc.id));
  return { pools: (r.body?.data || []).map(p => { const row = poolRow(p, forMint); row.dexName = dexNames.get(row.dex) || row.dex; return row; }), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/**
 * Many pools by address, whichever token each belongs to: the raw resources, so the caller lays each out from its own token's side
 * (poolRow). One request per 50 addresses (30 on the Demo plan), the addresses in a fixed order so the same set is the same request.
 * Never throws: a chunk that failed is a line in `errors`, and its pools are simply absent (as are addresses Coingecko does not know).
 * GET /onchain/networks/{network}/pools/multi/{addresses}?include=dex&include_composition=true
 * Answers { pools: Map<address, resource>, dexNames: Map<dex id, name>, at, stale, errors }.
 */
export async function poolsByAddress(addresses, { network = NETWORK, ttlMs = 60_000, staleMs = 600_000 } = {}) {
  const cfg = cgConfig(); const list = [...new Set((addresses || []).map(String).filter(Boolean))].sort(); const pools = new Map(); const dexNames = new Map(); let at = Infinity, stale = false; const errors = [];
  const chunks = []; for (let i = 0; i < list.length; i += cfg.multiMax) chunks.push(list.slice(i, i + cfg.multiMax));
  await Promise.all(chunks.map(async chunk => {
    try {
      const r = await cgGet(`/onchain/networks/${network}/pools/multi/${chunk.join(',')}`, { include: 'dex', include_composition: 'true' }, { ttlMs, staleMs });
      for (const inc of r.body?.included || []) if (inc?.type === 'dex') dexNames.set(String(inc.id), String(inc.attributes?.name || inc.id));
      for (const p of r.body?.data || []) { const address = String(p?.attributes?.address || addressOfId(p?.id)); if (address) pools.set(address, p); }
      at = Math.min(at, r.at); stale ||= Boolean(r.stale);
    } catch (e) { errors.push(scrub(e?.message || e)); }
  }));
  return { pools, dexNames, at: Number.isFinite(at) ? Math.floor(at / 1000) : null, stale, errors, requests: chunks.length };
}
/**
 * A pool's candles, oldest first: [{ t, o, h, l, c, v }] in USD, priced for `mint` (Coingecko inverts the chart when the token is the
 * pool's quote). GET /onchain/networks/{network}/pools/{pool}/ohlcv/{timeframe}?aggregate=&limit=&currency=usd&token=
 */
export async function poolOhlcv(pool, { network = NETWORK, timeframe = 'hour', aggregate = 1, limit = 168, mint = '', before = 0, ttlMs = 120_000, staleMs = 1_800_000 } = {}) {
  const r = await cgGet(`/onchain/networks/${network}/pools/${pool}/ohlcv/${timeframe}`, { aggregate, limit: Math.max(1, Math.min(1000, limit)), currency: 'usd', token: mint || undefined, before_timestamp: before || undefined }, { ttlMs, staleMs });
  const rows = (r.body?.data?.attributes?.ohlcv_list || []).map(c => ({ t: num(c?.[0]), o: num(c?.[1]), h: num(c?.[2]), l: num(c?.[3]), c: num(c?.[4]), v: num(c?.[5]) })).filter(c => c.t !== null && c.c !== null).sort((a, b) => a.t - b.t);
  return { candles: rows, at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** A pool's latest trades (Coingecko keeps the last 300 of the past 24 hours), newest first. GET /onchain/networks/{network}/pools/{pool}/trades */
export async function poolTrades(pool, mint, { network = NETWORK, minUsd = 0, ttlMs = 20_000, staleMs = 300_000 } = {}) {
  const r = await cgGet(`/onchain/networks/${network}/pools/${pool}/trades`, { trade_volume_in_usd_greater_than: minUsd > 0 ? minUsd : undefined }, { ttlMs, staleMs });
  return { trades: (r.body?.data || []).map(t => tradeRow(t, mint)).filter(Boolean), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** One swap seen from the token's side: did the wallet buy the token or sell it, how much of it, at what price in USD. Pure. */
export function tradeRow(t, mint) {
  const a = t?.attributes; if (!a) return null; const from = String(a.from_token_address || ''), to = String(a.to_token_address || '');
  const side = to === mint ? 'buy' : from === mint ? 'sell' : String(a.kind || '');
  const tokens = side === 'buy' ? num(a.to_token_amount) : side === 'sell' ? num(a.from_token_amount) : null; const priceUsd = side === 'buy' ? num(a.price_to_in_usd) : side === 'sell' ? num(a.price_from_in_usd) : null;
  /* the block (on Solana: the slot) and the trade's place in it: Coingecko's trade ids read <network>_<block>_<transaction>_<index>_<unix time>, and the index is the only thing that orders two trades of one block */
  const seq = num(/_(\d+)_\d+$/.exec(String(t.id || ''))?.[1]);
  return { tx: String(a.tx_hash || ''), at: unix(a.block_timestamp), block: num(a.block_number), seq, side, tokens, priceUsd, usd: num(a.volume_in_usd), wallet: String(a.tx_from_address || ''), pool: String(a.pool_address || ''), dex: String(a.pool_dex || ''), fromMint: from, toMint: to, fromAmount: num(a.from_token_amount), toAmount: num(a.to_token_amount), anomalous: Boolean(a.is_anomalous) };
}
/** What Coingecko knows about the token itself: its GeckoTerminal score, the holders' spread, the authorities. GET /onchain/networks/{network}/tokens/{address}/info */
export async function tokenInfo(mint, { network = NETWORK, ttlMs = 900_000, staleMs = 86_400_000, ...rest } = {}) {
  const r = await cgGet(`/onchain/networks/${network}/tokens/${mint}/info`, {}, { ttlMs, staleMs, ...rest }); const a = r.body?.data?.attributes || {};
  return { mint: String(a.address || mint), symbol: String(a.symbol || ''), name: String(a.name || ''), decimals: num(a.decimals), image: a.image_url && a.image_url !== 'missing.png' ? String(a.image_url) : '', description: String(a.description || '').slice(0, 600), coingeckoId: a.coingecko_coin_id || '',
    gtScore: num(a.gt_score), gtScoreDetails: a.gt_score_details && typeof a.gt_score_details === 'object' ? Object.fromEntries(['pool', 'transaction', 'creation', 'info', 'holders'].map(k => [k, num(a.gt_score_details[k])])) : null, gtVerified: Boolean(a.gt_verified), nsfw: Boolean(a.is_nsfw),
    holders: num(a.holders?.count), distribution: a.holders?.distribution_percentage || null, holdersUpdatedAt: unix(a.holders?.last_updated),
    mintAuthority: a.mint_authority ?? null, freezeAuthority: a.freeze_authority ?? null, honeypot: a.is_honeypot ?? null,
    /* the wallet Coingecko reads as the token's developer and what it still holds of the supply (percent); the launchpad line of a token on a curve */
    developer: String(a.developer_address || ''), developerPct: num(a.developer_holding_percentage), launchpad: launchpadOf(a.launchpad_details),
    categories: Array.isArray(a.categories) ? a.categories : [], websites: Array.isArray(a.websites) ? a.websites : [], twitter: String(a.twitter_handle || ''), telegram: String(a.telegram_handle || ''), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
// ---------------------------------------------------------------- 🔎 what Lens and Watch read (the Seeker app; docs.coingecko.com, read on 4 December 2026)
// One token read in depth takes these together: the pool with its buy and sell volume, the largest holders, the token's first trades
// (the range endpoints carry each trade's block, which on Solana is the slot) and the liquidity that went in and out. The holders, the
// range endpoints and the liquidity events are Analyst plan and above; the holders are in beta at Coingecko.
const includedOf = body => { const inc = new Map(); for (const x of body?.included || []) inc.set(`${x?.type}:${x?.id}`, x); return inc; };
const tokenOf = (inc, id) => { const a = inc.get(`token:${id}`)?.attributes; return { mint: addressOfId(id), symbol: String(a?.symbol || ''), name: String(a?.name || ''), decimals: num(a?.decimals), image: a?.image_url && a.image_url !== 'missing.png' ? String(a.image_url) : '' }; };
/** A pool resource with its tokens and its DEX named. `forMint` picks the side as in poolRow; left empty, the token is the pool's base unless the base is one of `quotes` (what coins are priced in) and the other side is not. */
function poolWithTokens(p, inc, forMint, quotes) {
  const base = tokenOf(inc, String(p?.relationships?.base_token?.data?.id || '')), quote = tokenOf(inc, String(p?.relationships?.quote_token?.data?.id || ''));
  const mint = forMint || (quotes.includes(base.mint) && !quotes.includes(quote.mint) ? quote.mint : base.mint); const row = poolRow(p, mint);
  row.dexName = String(inc.get(`dex:${row.dex}`)?.attributes?.name || row.dex); row.token = row.side === 'base' ? base : quote; row.other = row.side === 'base' ? quote : base; return row;
}
/**
 * One pool by address: both of its tokens named, what it holds of each, and the dollars of the token bought and sold by window.
 * GET /onchain/networks/{network}/pools/{address}?include=base_token,quote_token,dex&include_composition=true&include_volume_breakdown=true
 */
export async function poolDetail(address, forMint = '', { network = NETWORK, quotes = [], ttlMs = 45_000, staleMs = 600_000, ...rest } = {}) {
  const path = `/onchain/networks/${network}/pools/${address}`; const r = await cgGet(path, { include: 'base_token,quote_token,dex', include_composition: 'true', include_volume_breakdown: 'true' }, { ttlMs, staleMs, ...rest });
  if (!r.body?.data) throw new CgError('Coingecko sent no pool for that address', { status: 404, code: 'NO_POOL', path });
  return { pool: poolWithTokens(r.body.data, includedOf(r.body), forMint, quotes), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** What Coingecko finds for a word or an address: pools with their tokens named, in Coingecko's own order. GET /onchain/search/pools?query=&network=&include=base_token,quote_token,dex */
export async function searchPools(query, { network = NETWORK, quotes = [], page = 1, ttlMs = 60_000, staleMs = 300_000, ...rest } = {}) {
  const r = await cgGet('/onchain/search/pools', { query: String(query || '').slice(0, 80), network, include: 'base_token,quote_token,dex', page }, { ttlMs, staleMs, ...rest }); const inc = includedOf(r.body);
  return { pools: (r.body?.data || []).map(p => poolWithTokens(p, inc, '', quotes)), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** The pools that opened last on a network, the newest first, with their tokens named. GET /onchain/networks/{network}/new_pools?include=base_token,quote_token,dex */
export async function newPools({ network = NETWORK, quotes = [], page = 1, ttlMs = 20_000, staleMs = 300_000, ...rest } = {}) {
  const r = await cgGet(`/onchain/networks/${network}/new_pools`, { include: 'base_token,quote_token,dex', page }, { ttlMs, staleMs, ...rest }); const inc = includedOf(r.body);
  return { pools: (r.body?.data || []).map(p => poolWithTokens(p, inc, '', quotes)), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** The pools trending on a network over `duration` ('5m', '1h', '6h' or '24h'), in Coingecko's order. GET /onchain/networks/{network}/trending_pools?duration=&include=base_token,quote_token,dex */
export async function trendingPools({ network = NETWORK, quotes = [], duration = '1h', page = 1, ttlMs = 60_000, staleMs = 600_000, ...rest } = {}) {
  const r = await cgGet(`/onchain/networks/${network}/trending_pools`, { include: 'base_token,quote_token,dex', duration: ['5m', '1h', '6h', '24h'].includes(duration) ? duration : '1h', page }, { ttlMs, staleMs, ...rest }); const inc = includedOf(r.body);
  return { pools: (r.body?.data || []).map(p => poolWithTokens(p, inc, '', quotes)), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/**
 * A token's largest holders, the largest first (Analyst plan and above; at most 40 on Solana and 50 elsewhere; in beta at Coingecko).
 * GET /onchain/networks/{network}/tokens/{address}/top_holders?holders=&include_pnl_details=
 * `pct` is the share of the total supply. The trading figures come only when asked for (`pnl`), and are null where Coingecko has none.
 */
export async function topHolders(mint, { network = NETWORK, holders = 40, pnl = false, ttlMs = 120_000, staleMs = 1_800_000, ...rest } = {}) {
  const r = await cgGet(`/onchain/networks/${network}/tokens/${mint}/top_holders`, { holders: holders === 'max' ? 'max' : Math.max(1, Math.min(50, Math.floor(Number(holders) || 10))), include_pnl_details: pnl ? 'true' : undefined }, { ttlMs, staleMs, ...rest }); const a = r.body?.data?.attributes || {};
  return { holders: (Array.isArray(a.holders) ? a.holders : []).map(h => ({ rank: num(h.rank), address: String(h.address || ''), label: h.label ? String(h.label) : '', amount: num(h.amount), pct: num(h.percentage), usd: num(h.value), avgBuyUsd: num(h.average_buy_price_usd), buys: num(h.total_buy_count), sells: num(h.total_sell_count), realizedUsd: num(h.realized_pnl_usd), unrealizedUsd: num(h.unrealized_pnl_usd) })).filter(h => h.address),
    updatedAt: unix(a.last_updated_at), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** `YYYY-MM-DDTHH:MM` in UTC: the form Coingecko's range endpoints ask for (they take a UNIX time too and recommend this one). Pure. */
export const isoMinute = unixS => new Date(Math.floor(Number(unixS) / 60) * 60_000).toISOString().slice(0, 16);
const oldestFirst = (a, b) => (a.block ?? 0) - (b.block ?? 0) || (a.seq ?? 0) - (b.seq ?? 0) || (a.at ?? 0) - (b.at ?? 0);
/** Page through a trades endpoint by its cursor, at most `pages` pages, and hand the trades back OLDEST FIRST whatever order they came in. `order` is the order Coingecko used ('desc': newest first), read from the pages themselves. */
async function tradePages(path, params, mint, { perPage, pages, ...opts }) {
  const rows = []; const seen = new Set(); let cursor, n = 0, at = 0;
  while (n < Math.max(1, pages)) {
    const r = await cgGet(path, { ...params, per_page: Math.max(1, Math.min(300, perPage)), cursor }, opts); n++; at ||= r.at; const page = (r.body?.data || []).map(x => tradeRow(x, mint)).filter(Boolean);
    for (const t of page) { const k = `${t.tx}:${t.seq}:${t.side}:${t.tokens}`; if (!seen.has(k)) { seen.add(k); rows.push(t); } }
    cursor = r.body?.meta?.next_cursor || undefined; if (!cursor || !page.length) { cursor = undefined; break; }
  }
  const first = rows[0], last = rows[rows.length - 1]; const order = rows.length < 2 || oldestFirst(first, last) === 0 ? '' : oldestFirst(first, last) > 0 ? 'desc' : 'asc';
  return { trades: rows.sort(oldestFirst), complete: !cursor, pages: n, order, at: Math.floor((at || _deps.now()) / 1000) };
}
/**
 * A token's trades in every pool inside a window of time, oldest first (Analyst plan and above).
 * GET /onchain/networks/{network}/tokens/{address}/trades/range?from=&to=&per_page=300, then the cursor
 * The window is whole minutes (`from` rounded down, `to` up), at most 30 days, and never ahead of the clock: Coingecko refuses all three.
 * `complete` says the cursor ran out, so every trade of the window is here. When it is false the answer holds `pages` pages from ONE end
 * of the window and `order` says which: 'desc' means the newest trades of the window, so its first seconds may be missing.
 */
export async function tokenTradesRange(mint, { from, to, network = NETWORK, perPage = 300, pages = 4, minUsd = 0, ttlMs = 600_000, staleMs = 0, ...rest } = {}) {
  const now = Math.floor(_deps.now() / 1000); const f = Math.floor(Number(from) / 60) * 60; const t = Math.min(Math.ceil(Number(to) / 60) * 60, Math.floor(now / 60) * 60, f + 30 * 86_400);
  if (!(f > 0) || !(t > f)) return { trades: [], complete: true, pages: 0, order: '', from: f, to: t, at: now };
  const r = await tradePages(`/onchain/networks/${network}/tokens/${mint}/trades/range`, { from: isoMinute(f), to: isoMinute(t), trade_volume_in_usd_greater_than: minUsd > 0 ? minUsd : undefined }, mint, { perPage, pages, ttlMs, staleMs, ...rest });
  return { ...r, from: f, to: t };
}
/**
 * A token's latest trades in every pool, oldest first (Analyst plan and above): the last `period` ('1d', '7d' or '30d'), `pages` pages of 300.
 * GET /onchain/networks/{network}/tokens/{address}/trades?trading_period=&per_page=300, then the cursor
 * For a token a few minutes old this is its whole history (`complete`), which is how its first trades are read before a range window can end.
 */
export async function tokenTrades(mint, { network = NETWORK, period = '1d', perPage = 300, pages = 1, minUsd = 0, ttlMs = 20_000, staleMs = 300_000, ...rest } = {}) {
  return tradePages(`/onchain/networks/${network}/tokens/${mint}/trades`, { trading_period: period, trade_volume_in_usd_greater_than: minUsd > 0 ? minUsd : undefined }, mint, { perPage, pages, ttlMs, staleMs, ...rest });
}
/**
 * Liquidity put into a pool and taken out of it, as Coingecko sends them (Analyst plan and above).
 * GET /onchain/networks/{network}/pools/{pool}/liquidity_events?kind=&per_page=50
 * Coingecko keeps these for Solana pools on PumpSwap and Meteora DAMM v2 only, from May 2026 on. Any other pool is a 400 there, answered
 * here as `covered: false` with no events and remembered for an hour, so the same pool is not asked again on every read.
 */
export async function poolLiquidityEvents(pool, { network = NETWORK, kind = '', perPage = 50, minUsd = 0, ttlMs = 60_000, staleMs = 600_000, ...rest } = {}) {
  const id = `${network}:${pool}`; const now = _deps.now(); const none = () => ({ events: [], covered: false, at: Math.floor(now / 1000), stale: false }); const no = notCovered.get(id); if (no && now - no < 3_600_000) return none();
  let r; try { r = await cgGet(`/onchain/networks/${network}/pools/${pool}/liquidity_events`, { kind: kind === 'add' || kind === 'remove' ? kind : undefined, per_page: Math.max(1, Math.min(50, perPage)), volume_in_usd_greater_than: minUsd > 0 ? minUsd : undefined }, { ttlMs, staleMs, ...rest }); }
  catch (e) { if (e instanceof CgError && e.status === 400) { if (notCovered.size > 5000) notCovered.clear(); notCovered.set(id, now); return none(); } throw e; }
  return { events: (r.body?.data || []).map(x => { const a = x?.attributes || {}; return { kind: a.kind === 'remove' ? 'remove' : 'add', at: unix(a.block_timestamp), block: num(a.block_number), usd: num(a.volume_in_usd), wallet: String(a.tx_from_address || ''), tx: String(a.tx_hash || ''), baseMint: String(a.base_token_address || ''), baseAmount: num(a.base_token_amount), quoteMint: String(a.quote_token_address || ''), quoteAmount: num(a.quote_token_amount) }; }).filter(e => e.at !== null),
    covered: true, at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** The Solana mint of a coin on coingecko.com, by its coin id (the last part of its page's address); '' when the coin has none. GET /coins/{id} */
export async function coinSolanaMint(id, { ttlMs = 3_600_000, staleMs = 86_400_000, ...rest } = {}) {
  const r = await cgGet(`/coins/${encodeURIComponent(String(id || '').toLowerCase())}`, { localization: 'false', tickers: 'false', market_data: 'false', community_data: 'false', developer_data: 'false', sparkline: 'false' }, { ttlMs, staleMs, ...rest });
  return { id: String(r.body?.id || id), symbol: String(r.body?.symbol || '').toUpperCase(), name: String(r.body?.name || ''), mint: String(r.body?.platforms?.solana || ''), at: Math.floor(r.at / 1000) };
}
// ---------------------------------------------------------------- 👛 the wallet endpoints (docs.coingecko.com/reference/onchain-wallets-overview, read on 14 December 2026)
// Four reads of one address, each on the Analyst plan and above. Coingecko's changelog (1 December 2026) says all four cover Solana:
//   balances    what the wallet holds: each holding with its price, its value, its change over a day and the dollars in its token's pools
//   pnl         what it made and what it is sitting on, token by token, as Coingecko counts it from the swaps it indexed
//   trades      its swaps on one network by cursor: the last 7 days unless a window is sent (both ends, at most 30 days)
//   transfers   the tokens that came in and went out, the same way (the native coin's transfers are not in them)
// An address is something anybody may type, and every new one costs requests, so the wallets read fresh are counted for the whole
// server: walletGate() is called once per reading by the features that read wallets, and refuses when the minute is spent
// (COINGECKO_WALLET_READS, 30) or the day is (COINGECKO_WALLET_DAILY, 1,000: at three to five requests a wallet, a day of somebody
// typing addresses costs 5,000 requests at the most, and a month of it 150,000, not the key's whole month).
const B58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/; const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; const walletReads = []; const walletDay = { key: 0, used: 0 };
/** How many bytes a base58 string stands for (-1 when a character is not base58). Pure. A Solana address is 32 of them. */
export function base58Bytes(text) { const s = String(text ?? ''); const bytes = []; for (const ch of s) { let carry = B58.indexOf(ch); if (carry < 0) return -1; for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 0xff; carry >>= 8; } while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; } } let zeros = 0; for (const ch of s) { if (ch === '1') zeros++; else break; } return zeros + bytes.length; }
/* an address that is not one is refused here, before it costs a request: base58, and the 32 bytes of a key (an Ethereum address with no 0 in it is 41 base58 characters, and not 32 bytes) */
const walletPath = address => { const a = String(address || '').trim(); if (!B58_ADDRESS.test(a) || base58Bytes(a) !== 32) throw new CgError('That is not a Solana address (base58, the 32 bytes of a key).', { status: 400, code: 'BAD_ADDRESS' }); return a; };
/** How many wallets this server reads fresh in a minute (COINGECKO_WALLET_READS, 30 unless set; a cached reading is not counted). Pure. */
export function walletReadsPerMin(env = _deps.env()) { const n = Number(env.COINGECKO_WALLET_READS); return Number.isFinite(n) && n >= 1 ? Math.min(600, Math.floor(n)) : 30; }
/** How many wallets this server reads fresh in a day (UTC), whoever asks: COINGECKO_WALLET_DAILY, 1,000 unless set. It is what an address typed over and over can cost the key's month. */
export function walletReadsPerDay(env = _deps.env()) { const n = Number(env.COINGECKO_WALLET_DAILY); return Number.isFinite(n) && n >= 1 ? Math.min(100_000, Math.floor(n)) : 1000; }
/** How many wallets this server has read fresh today (UTC). Never throws: it is what a status page prints. */
export function walletReadsToday() { const day = Math.floor(_deps.now() / 86_400_000); return walletDay.key === day ? walletDay.used : 0; }
/** Count one wallet about to be read fresh; throws a 429 when the minute's wallets, or the day's, are spent. `peek` asks without counting. */
export function walletGate({ peek = false } = {}) {
  const now = _deps.now(); const limit = walletReadsPerMin(); const dayLimit = walletReadsPerDay(); while (walletReads.length && now - walletReads[0] >= 60_000) walletReads.shift();
  const day = Math.floor(now / 86_400_000); if (walletDay.key !== day) { walletDay.key = day; walletDay.used = 0; }
  /* both refusals are this server's own, not Coingecko's: they carry the seconds to wait (`retryAfterS`), and the routes answer them as a 429 in those words */
  if (walletDay.used >= dayLimit) throw Object.assign(new CgError(`This server reads ${dayLimit.toLocaleString('en-US')} wallets a day and today's are spent: try again after midnight UTC.`, { status: 429, code: 'WALLET_BUSY', retryable: false }), { retryAfterS: Math.max(1, Math.ceil(((day + 1) * 86_400_000 - now) / 1000)) });
  if (walletReads.length >= limit) { const wait = Math.max(1, Math.ceil((60_000 - (now - walletReads[0])) / 1000)); throw Object.assign(new CgError(`This server reads ${limit} wallets a minute and they are spent: try again in ${wait} s.`, { status: 429, code: 'WALLET_BUSY', retryable: true }), { retryAfterS: wait }); }
  if (!peek) { walletReads.push(now); walletDay.used++; } return { limit, used: walletReads.length, dayLimit, dayUsed: walletDay.used };
}
/**
 * What a wallet holds on Solana, the most valuable first (100 holdings a page, up to `pages` pages).
 * GET /onchain/wallets/{address}/balances?networks=solana[&token_type=native|non_native&value_usd_min=&reserve_in_usd_min=]
 * `balance` comes back null when Coingecko cannot resolve the token while `balance_raw` is always there, so the amount falls back to
 * raw units over the decimals (their own advice). A token with no price has a null price and a null value, never a zero.
 * `reserveUsd` is the dollars in all the token's pools together (their `total_reserve_in_usd`); `totalUsd` and `totalHoldings` cover
 * what passed the filters that were sent. `complete` says every holding is here.
 */
export async function walletBalances(address, { networks = NETWORK, perPage = 100, pages = 3, tokenType = '', valueUsdMin = 0, reserveUsdMin = 0, ttlMs = 30_000, staleMs = 0, ...rest } = {}) {
  const who = walletPath(address); const per = Math.max(1, Math.min(100, perPage)); const holdings = []; let first = null, at = 0, stale = false, ended = false;
  for (let page = 1; page <= Math.max(1, pages); page++) {
    const r = await cgGet(`/onchain/wallets/${who}/balances`, { networks, per_page: per, page: page > 1 ? page : undefined, token_type: tokenType === 'native' || tokenType === 'non_native' ? tokenType : undefined, value_usd_min: valueUsdMin > 0 ? valueUsdMin : undefined, reserve_in_usd_min: reserveUsdMin > 0 ? reserveUsdMin : undefined }, { ttlMs, staleMs, ...rest });
    const a = r.body?.data?.attributes || {}; first ||= a; at ||= r.at; stale ||= Boolean(r.stale); const list = Array.isArray(a.balances) ? a.balances : [];
    for (const b of list) { const decimals = num(b.decimals); const raw = String(b.balance_raw ?? ''); const balance = num(b.balance) ?? (/^\d+$/.test(raw) && Number.isInteger(decimals) && decimals >= 0 ? Number(raw) / 10 ** decimals : null);
      holdings.push({ mint: String(b.address || ''), symbol: String(b.symbol || ''), name: String(b.name || ''), decimals, balance, balanceRaw: raw, priceUsd: num(b.price_usd), valueUsd: num(b.value_usd), type: String(b.token_type || ''), coinId: b.coingecko_coin_id ? String(b.coingecko_coin_id) : '', change24hPct: num(b.h24_price_change_percentage), reserveUsd: num(b.total_reserve_in_usd) }); }
    if (list.length < per) { ended = true; break; }
  }
  const total = num(first?.total_holdings); const net = (Array.isArray(first?.networks) ? first.networks : []).find(n => n?.network === networks);
  return { address: String(first?.wallet_address || who), totalUsd: num(first?.total_value_usd), totalHoldings: total, holdings, complete: ended || (total !== null && holdings.length >= total), updatedAt: unix(net?.last_updated_at), at: Math.floor(at / 1000), stale };
}
const PNL_SORTS = { realized: 'realized_pnl_usd_desc', unrealized: 'unrealized_pnl_usd_desc', bought: 'total_buy_usd_desc', sold: 'total_sell_usd_desc' };
/**
 * What a wallet made and what it is sitting on, token by token, as Coingecko counts it from the swaps it indexed.
 * GET /onchain/wallets/{address}/pnl?networks=solana&sort=&per_page=300&page=
 * The totals are all-time and cover the networks asked for. A token's figures are Coingecko's: its reference page does not say how a
 * token that arrived by transfer is counted, and an `unrealizedUsd` of null is theirs too. `sort` picks which tokens come first when
 * the wallet traded more than a page of them: 'realized' (the default), 'unrealized', 'bought', 'sold'.
 */
export async function walletPnl(address, { networks = NETWORK, sort = 'realized', perPage = 300, pages = 1, ttlMs = 120_000, staleMs = 0, ...rest } = {}) {
  const who = walletPath(address); const per = Math.max(1, Math.min(300, perPage)); const stats = []; let first = null, at = 0, stale = false, ended = false;
  for (let page = 1; page <= Math.max(1, pages); page++) {
    const r = await cgGet(`/onchain/wallets/${who}/pnl`, { networks, sort: PNL_SORTS[sort] || PNL_SORTS.realized, per_page: per, page: page > 1 ? page : undefined }, { ttlMs, staleMs, ...rest });
    const a = r.body?.data?.attributes || {}; first ||= a; at ||= r.at; stale ||= Boolean(r.stale); const list = Array.isArray(a.token_stats) ? a.token_stats : [];
    for (const x of list) { if (x?.network && String(x.network) !== networks) continue;
      stats.push({ mint: String(x.address || ''), symbol: String(x.symbol || ''), name: String(x.name || ''), decimals: num(x.decimals), realizedUsd: num(x.realized_pnl_usd), unrealizedUsd: num(x.unrealized_pnl_usd), avgBuyUsd: num(x.average_buy_price_usd), avgSellUsd: num(x.average_sell_price_usd),
        buys: num(x.total_buy_count), sells: num(x.total_sell_count), boughtTokens: num(x.total_buy_token_amount), soldTokens: num(x.total_sell_token_amount), boughtUsd: num(x.total_buy_usd), soldUsd: num(x.total_sell_usd) }); }
    if (list.length < per) { ended = true; break; }
  }
  const tokens = num(first?.total_tokens);
  return { address: String(first?.wallet_address || who), realizedUsd: num(first?.total_realized_pnl_usd), unrealizedUsd: num(first?.total_unrealized_pnl_usd), tokens, stats: stats.filter(x => x.mint), complete: ended || (tokens !== null && stats.length >= tokens), at: Math.floor(at / 1000), stale };
}
/** One swap as the wallet made it: what it gave and what it got, each at its price in USD. Pure. (tradeRow reads the same swap from one token's side.) */
export function walletTradeRow(t) {
  const a = t?.attributes; if (!a) return null; const seq = num(/_(\d+)_\d+$/.exec(String(t.id || ''))?.[1]);
  return { tx: String(a.tx_hash || ''), at: unix(a.block_timestamp), block: num(a.block_number), seq, kind: a.kind === 'buy' || a.kind === 'sell' ? a.kind : '', gaveMint: String(a.from_token_address || ''), gaveAmount: num(a.from_token_amount), gavePriceUsd: num(a.price_from_in_usd), gotMint: String(a.to_token_address || ''), gotAmount: num(a.to_token_amount), gotPriceUsd: num(a.price_to_in_usd),
    usd: num(a.volume_in_usd), wallet: String(a.tx_from_address || ''), pool: String(a.pool_address || ''), dex: String(a.pool_dex || ''), anomalous: Boolean(a.is_anomalous) };
}
const newestFirst = (a, b) => (b.at ?? 0) - (a.at ?? 0) || (b.block ?? 0) - (a.block ?? 0) || (b.seq ?? 0) - (a.seq ?? 0);
/** The window a wallet's trades or transfers are asked for: both ends or neither (Coingecko refuses one alone), whole minutes, at most 30 days, never ahead of the clock. Pure. */
export function walletWindow(from, to, now = Math.floor(_deps.now() / 1000)) {
  const f = Math.floor(Number(from) / 60) * 60; if (!(f > 0)) return { params: {}, from: null, to: null }; const end = Number(to) > f ? Number(to) : now;
  const t = Math.min(Math.ceil(end / 60) * 60, Math.floor(now / 60) * 60, f + 30 * 86_400); if (!(t > f)) return { params: {}, from: null, to: null };
  return { params: { from: isoMinute(f), to: isoMinute(t) }, from: f, to: t };
}
/**
 * A wallet's swaps on Solana, the newest first: the last 7 days, or the window sent (`from`, and `to` when not now).
 * GET /onchain/networks/{network}/wallets/{address}/trades?token=&from=&to=&include_anomalous=&per_page=, then the cursor
 * `token` keeps the swaps that touch one mint. Trades Coingecko flags as anomalous stay out unless asked for. `complete` says the
 * cursor ran out, so every swap of the window is here; when it is false these are the newest `pages` pages of it.
 */
export async function walletTrades(address, { network = NETWORK, token = '', from = 0, to = 0, perPage = 100, pages = 1, includeAnomalous = false, ttlMs = 60_000, staleMs = 0, ...rest } = {}) {
  const who = walletPath(address); const win = walletWindow(from, to); const rows = []; const seen = new Set(); let cursor, n = 0, at = 0, stale = false;
  while (n < Math.max(1, pages)) {
    const r = await cgGet(`/onchain/networks/${network}/wallets/${who}/trades`, { ...win.params, token: token ? walletPath(token) : undefined, include_anomalous: includeAnomalous ? 'true' : undefined, per_page: Math.max(1, Math.min(300, perPage)), cursor }, { ttlMs, staleMs, ...rest });
    n++; at ||= r.at; stale ||= Boolean(r.stale); const page = (Array.isArray(r.body?.data) ? r.body.data : []).map(walletTradeRow).filter(Boolean);
    for (const t of page) { const k = `${t.tx}:${t.seq}:${t.gaveMint}:${t.gaveAmount}`; if (!seen.has(k)) { seen.add(k); rows.push(t); } }
    cursor = r.body?.meta?.next_cursor || undefined; if (!cursor || !page.length) { cursor = undefined; break; }
  }
  return { address: who, trades: rows.sort(newestFirst), complete: !cursor, pages: n, from: win.from, to: win.to, at: Math.floor((at || _deps.now()) / 1000), stale };
}
/**
 * The tokens that came into a wallet and went out of it on Solana, the newest first: the last 7 days, or the window sent.
 * GET /onchain/networks/{network}/wallets/{address}/transfers?token=&direction=in|out&from=&to=&per_page=, then the cursor
 * A swap moves tokens too, so a trade shows here as its two legs. Transfers of the native coin are not in Coingecko's list.
 */
export async function walletTransfers(address, { network = NETWORK, token = '', direction = '', from = 0, to = 0, perPage = 100, pages = 1, ttlMs = 60_000, staleMs = 0, ...rest } = {}) {
  const who = walletPath(address); const win = walletWindow(from, to); const rows = []; const seen = new Set(); let cursor, n = 0, at = 0, stale = false;
  while (n < Math.max(1, pages)) {
    const r = await cgGet(`/onchain/networks/${network}/wallets/${who}/transfers`, { ...win.params, token: token ? walletPath(token) : undefined, direction: direction === 'in' || direction === 'out' ? direction : undefined, per_page: Math.max(1, Math.min(300, perPage)), cursor }, { ttlMs, staleMs, ...rest });
    n++; at ||= r.at; stale ||= Boolean(r.stale); const list = Array.isArray(r.body?.data) ? r.body.data : [];
    for (const x of list) { const a = x?.attributes; if (!a) continue; const decimals = num(a.decimals); const raw = String(a.amount_raw ?? ''); const amount = num(a.amount) ?? (/^\d+$/.test(raw) && Number.isInteger(decimals) && decimals >= 0 ? Number(raw) / 10 ** decimals : null);
      const row = { id: String(x.id || ''), tx: String(a.tx_hash || ''), at: unix(a.block_timestamp), block: num(a.block_number), direction: a.direction === 'out' ? 'out' : 'in', mint: String(a.token_address || ''), symbol: String(a.symbol || ''), name: String(a.name || ''), decimals, amount, amountRaw: raw, from: String(a.from_address || ''), to: String(a.to_address || '') };
      const k = row.id || `${row.tx}:${row.direction}:${row.mint}:${row.amountRaw}`; if (!seen.has(k)) { seen.add(k); rows.push(row); } }
    cursor = r.body?.meta?.next_cursor || undefined; if (!cursor || !list.length) { cursor = undefined; break; }
  }
  return { address: who, transfers: rows.sort(newestFirst), complete: !cursor, pages: n, from: win.from, to: win.to, at: Math.floor((at || _deps.now()) / 1000), stale };
}

// ---------------------------------------------------------------- 🧲 the megafilter for coins (docs.coingecko.com/reference/coins-megafilter, read on 11 December 2026)
// One request that screens every coin Coingecko lists: by category, exchange or chain, between bounds of market cap, 24-hour volume,
// price, fully diluted valuation, the share of the supply that circulates (market cap over FDV) and the price change over a window,
// in any of twenty orders. Twenty coins a page, the count of all that match in the `total` response header. Paid plans only (Analyst
// and above; the Demo plan does not carry it), on pro-api.coingecko.com. Every bound and every order is in US dollars whatever
// `vs_currency` says, bounds are inclusive, and a filter by chain leaves out the chain's own coin. The answer names a coin by its
// Coingecko id and carries no address, so a coin is tied to its Solana mint by the list of coins (coinSolanaMints).
export const MEGAFILTER = Object.freeze({
  perPage: 20,
  /** the windows a price change can be filtered and ordered by */
  durations: Object.freeze(['1h', '24h', '7d', '14d', '30d']),
  /** the windows whose price change the answer can carry */
  changes: Object.freeze(['1h', '24h', '7d', '14d', '30d', '200d', '1y']),
  orders: Object.freeze(['market_cap_desc', 'market_cap_asc', 'volume_desc', 'volume_asc', 'fdv_desc', 'fdv_asc', 'market_cap_fdv_ratio_desc', 'market_cap_fdv_ratio_asc', 'price_desc', 'price_asc',
    ...['1h', '24h', '7d', '14d', '30d'].flatMap(d => [`price_change_percentage_${d}_desc`, `price_change_percentage_${d}_asc`])]),
});
const SLUG = /^[a-z0-9][a-z0-9._-]{0,79}$/; const MONEY = [['marketCap', 'market_cap_usd', 'market cap'], ['volume', 'volume_usd', '24-hour volume'], ['price', 'price_usd', 'price'], ['fdv', 'fdv_usd', 'fully diluted valuation']];
const given = v => v !== undefined && v !== null && v !== '';
/**
 * A screen in this file's words, turned into the megafilter's own query. Pure. Answers { params, errors }: `errors` says in words what
 * the endpoint would refuse (or quietly misread), so nothing is sent that is not a filter Coingecko documents.
 *   category, exchange, platform        Coingecko's ids (/coins/categories/list, /exchanges/list, /asset_platforms)
 *   marketCapMin/Max, volumeMin/Max, priceMin/Max, fdvMin/Max      US dollars
 *   floatMin/Max                        market cap over FDV, 0 to 1: the share of the fully diluted supply that circulates
 *   changeMin/Max with changeDuration   percent over '1h' | '24h' | '7d' | '14d' | '30d' (the duration is required with either bound)
 *   order                               one of MEGAFILTER.orders (default: market_cap_desc)
 *   page                                1 and up, twenty coins each
 *   changes                             the windows whose price change the answer should carry (the filter's and the order's are added)
 *   sparkline                           the last seven days of prices with each coin
 */
export function megafilterParams(f = {}) {
  const errors = []; const params = { vs_currency: 'usd' };
  for (const [key, to, what] of [['category', 'category', 'category'], ['exchange', 'exchange_id', 'exchange'], ['platform', 'asset_platform_id', 'chain']]) { if (!given(f[key])) continue; const v = String(f[key]).trim().toLowerCase(); if (SLUG.test(v)) params[to] = v; else errors.push(`${what}: "${String(f[key]).slice(0, 40)}" is not a Coingecko id`); }
  for (const [key, to, what] of MONEY) {
    const lo = given(f[`${key}Min`]) ? Number(f[`${key}Min`]) : null, hi = given(f[`${key}Max`]) ? Number(f[`${key}Max`]) : null;
    for (const [v, side] of [[lo, 'min'], [hi, 'max']]) { if (v === null) continue; if (!Number.isFinite(v) || v < 0) errors.push(`${what}: the ${side === 'min' ? 'lower' : 'upper'} bound is not an amount in US dollars`); else params[`${to}_${side}`] = v; }
    if (lo !== null && hi !== null && Number.isFinite(lo) && Number.isFinite(hi) && lo > hi) errors.push(`${what}: the lower bound is above the upper one`);
  }
  { const lo = given(f.floatMin) ? Number(f.floatMin) : null, hi = given(f.floatMax) ? Number(f.floatMax) : null;
    for (const [v, side] of [[lo, 'min'], [hi, 'max']]) { if (v === null) continue; if (!Number.isFinite(v) || v < 0 || v > 1) errors.push('float: market cap over FDV runs from 0 to 1'); else params[`market_cap_fdv_ratio_${side}`] = v; }
    if (lo !== null && hi !== null && Number.isFinite(lo) && Number.isFinite(hi) && lo > hi) errors.push('float: the lower bound is above the upper one'); }
  const windows = new Set();
  { const lo = given(f.changeMin) ? Number(f.changeMin) : null, hi = given(f.changeMax) ? Number(f.changeMax) : null; const d = String(f.changeDuration || '').trim();
    if (lo !== null || hi !== null) {
      if (!MEGAFILTER.durations.includes(d)) errors.push(`price change: say over which window (${MEGAFILTER.durations.join(', ')})`); else { params.price_change_percentage_duration = d; windows.add(d); }
      for (const [v, side] of [[lo, 'min'], [hi, 'max']]) { if (v === null) continue; if (!Number.isFinite(v) || v < -100) errors.push(`price change: the ${side === 'min' ? 'lower' : 'upper'} bound is not a percentage`); else params[`price_change_percentage_${side}`] = v; }
      if (lo !== null && hi !== null && Number.isFinite(lo) && Number.isFinite(hi) && lo > hi) errors.push('price change: the lower bound is above the upper one');
    } }
  if (given(f.order)) { const o = String(f.order).trim(); if (MEGAFILTER.orders.includes(o)) { params.order = o; const m = /^price_change_percentage_(\w+?)_(?:asc|desc)$/.exec(o); if (m) windows.add(m[1]); } else errors.push(`order: "${o.slice(0, 40)}" is not one of the megafilter's orders`); }
  if (given(f.page)) { const n = Number(f.page); if (Number.isInteger(n) && n >= 1 && n <= 5000) { if (n > 1) params.page = n; } else errors.push('page: a whole number from 1 up'); }
  for (const w of Array.isArray(f.changes) ? f.changes : given(f.changes) ? String(f.changes).split(',') : []) { const d = String(w).trim(); if (!d) continue; if (MEGAFILTER.changes.includes(d)) windows.add(d); else errors.push(`price change: "${d.slice(0, 12)}" is not a window the answer can carry (${MEGAFILTER.changes.join(', ')})`); }
  if (windows.size) params.price_change_percentage = MEGAFILTER.changes.filter(d => windows.has(d)).join(','); /* the filter only filters: the figure comes back only when it is asked for too */
  if (f.sparkline) params.sparkline = 'true';
  return { params, errors };
}
/** One coin of the megafilter's answer, flat. `changePct` holds the windows that came back and only those. Pure. */
export function megafilterCoin(x) {
  const changePct = {}; for (const d of MEGAFILTER.changes) { const v = num(x?.[`price_change_percentage_${d}_in_currency`]); if (v !== null) changePct[d] = v; } if (changePct['24h'] === undefined && num(x?.price_change_percentage_24h) !== null) changePct['24h'] = num(x.price_change_percentage_24h);
  const spark = Array.isArray(x?.sparkline_in_7d?.price) ? x.sparkline_in_7d.price.map(num).filter(v => v !== null) : null;
  return { id: String(x?.id || ''), symbol: String(x?.symbol || '').toUpperCase(), name: String(x?.name || ''), image: /^https:\/\//i.test(String(x?.image || '')) ? String(x.image) : '', rank: num(x?.market_cap_rank),
    priceUsd: num(x?.current_price), marketCapUsd: num(x?.market_cap), fdvUsd: num(x?.fully_diluted_valuation), volume24hUsd: num(x?.total_volume), floatRatio: num(x?.market_cap_fdv_ratio),
    high24hUsd: num(x?.high_24h), low24hUsd: num(x?.low_24h), circulating: num(x?.circulating_supply), totalSupply: num(x?.total_supply), maxSupply: num(x?.max_supply),
    athUsd: num(x?.ath), athChangePct: num(x?.ath_change_percentage), athAt: unix(x?.ath_date), changePct, sparkline: spark && spark.length ? spark : null, updatedAt: unix(x?.last_updated) };
}
/**
 * One page of the megafilter: the coins that pass a screen, in the order asked for. GET /coins/megafilter
 * Answers { coins, page, perPage, total, pages, more, at, stale }. `total` is the count of every coin that matches (Coingecko's
 * `total` header), null when the header did not come: `more` then goes by whether the page came back full.
 * Throws a CgError before any request is spent when the screen holds something the endpoint does not take (code BAD_FILTER, 400) or
 * when this server's key is on the Demo plan, which does not carry the endpoint (code PLAN, 403).
 */
export async function coinsMegafilter(filters = {}, { ttlMs = 120_000, staleMs = 900_000, ...rest } = {}) {
  const path = '/coins/megafilter'; const cfg = cgConfig();
  const { params, errors } = megafilterParams(filters); if (errors.length) throw new CgError(errors.join('; '), { status: 400, code: 'BAD_FILTER', path });
  if (cfg.configured && cfg.plan === 'demo') throw new CgError("Coingecko's megafilter for coins is for paid plans (Analyst and above): the Demo plan does not carry it", { status: 403, code: 'PLAN', path });
  const r = await cgGet(path, params, { ttlMs, staleMs, ...rest }); if (!Array.isArray(r.body)) throw new CgError('Coingecko sent something that is not a list of coins', { status: 502, code: 'SHAPE', path });
  const coins = r.body.map(megafilterCoin).filter(c => c.id); const page = params.page || 1; const total = r.total ?? null;
  return { coins, page, perPage: MEGAFILTER.perPage, total, pages: total === null ? null : Math.max(1, Math.ceil(total / MEGAFILTER.perPage)), more: total === null ? r.body.length >= MEGAFILTER.perPage : page * MEGAFILTER.perPage < total, at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/**
 * Every coin on coingecko.com that has a token on Solana: its mint by its coin id. GET /coins/list?include_platform=true
 * The megafilter names coins by id, and this is what ties an id to an address without a request per coin. The answer is one large
 * list of every coin on every chain; what is kept of it is the Solana part alone, for half a day (a week when Coingecko cannot be
 * asked again). A coin listed since the last read is not in it yet: coinSolanaMint reads that one coin.
 */
export async function coinSolanaMints({ ttlMs = 43_200_000, staleMs = 7 * 86_400_000, timeoutMs = 25_000, ...rest } = {}) {
  const r = await cgGet('/coins/list', { include_platform: 'true' }, { ttlMs, staleMs, timeoutMs, shape: body => { const solana = {}; for (const c of Array.isArray(body) ? body : []) { const id = String(c?.id || ''), mint = String(c?.platforms?.solana || ''); if (id && mint) solana[id] = mint; } return { solana }; }, ...rest });
  if (mintsMemo.at !== r.at || !mintsMemo.map) { mintsMemo.map = new Map(Object.entries(r.body?.solana || {})); mintsMemo.at = r.at; }
  return { byId: mintsMemo.map, at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** Coingecko's coin categories, by id and name (what the megafilter's `category` takes). GET /coins/categories/list */
export async function coinCategories({ ttlMs = 21_600_000, staleMs = 7 * 86_400_000, ...rest } = {}) {
  const r = await cgGet('/coins/categories/list', {}, { ttlMs, staleMs, ...rest });
  return { categories: (Array.isArray(r.body) ? r.body : []).map(c => ({ id: String(c?.category_id || ''), name: String(c?.name || '') })).filter(c => c.id), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}

// ---------------------------------------------------------------- real-world assets
/** Every tokenized stock, ETF or commodity Coingecko tracks, with the price of the whole tokenized market for it. GET /rwas/markets */
export async function rwaMarkets({ assetType = '', perPage = 250, page = 1, ttlMs = 600_000, staleMs = 86_400_000 } = {}) {
  const r = await cgGet('/rwas/markets', { asset_type: assetType || undefined, per_page: perPage, page, order: 'volume_desc' }, { ttlMs, staleMs });
  return { rows: (Array.isArray(r.body) ? r.body : []).map(x => ({ id: String(x.id || ''), symbol: String(x.symbol || '').toUpperCase(), name: String(x.name || ''), assetType: String(x.asset_type || ''), image: String(x.image || ''), priceUsd: num(x.tokenized_market_data?.current_price), marketCapUsd: num(x.tokenized_market_data?.market_cap), volume24hUsd: num(x.tokenized_market_data?.total_volume), change24hPct: num(x.tokenized_market_data?.price_change_percentage_24h), updatedAt: unix(x.tokenized_market_data?.last_updated) })).filter(x => x.id), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** One real-world asset: every token that tracks it, by issuer, with its address on every chain. GET /rwas/{id}?tokens=true */
export async function rwaDetail(id, { ttlMs = 600_000, staleMs = 86_400_000 } = {}) {
  const r = await cgGet(`/rwas/${encodeURIComponent(id)}`, { tokens: 'true', tokenized_market_data: 'true', perps_market_data: 'true' }, { ttlMs, staleMs }); const b = r.body || {};
  return { id: String(b.id || id), symbol: String(b.symbol || '').toUpperCase(), name: String(b.name || ''), assetType: String(b.asset_type || ''), slug: String(b.web_slug || ''), priceUsd: num(b.tokenized_market_data?.current_price), marketCapUsd: num(b.tokenized_market_data?.market_cap), volume24hUsd: num(b.tokenized_market_data?.total_volume),
    perps: b.perps_market_data ? { openInterestUsd: num(b.perps_market_data.open_interest_24h), volume24hUsd: num(b.perps_market_data.volume_24h) } : null,
    tokens: (b.tokens || []).map(t => ({ id: String(t.id || ''), symbol: String(t.symbol || '').toUpperCase(), name: String(t.name || ''), issuerId: String(t.issuer_details?.id || ''), issuer: String(t.issuer_details?.name || ''), platforms: t.platforms && typeof t.platforms === 'object' ? { ...t.platforms } : {}, solana: String(t.platforms?.solana || '') })), updatedAt: unix(b.last_updated), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}
/** Where a real-world asset's tokens trade, exchange by exchange (centralized and decentralized), with Coingecko's 2% depth. GET /rwas/{id}/tickers?depth=true */
export async function rwaTickers(id, { page = 1, ttlMs = 120_000, staleMs = 1_800_000 } = {}) {
  const r = await cgGet(`/rwas/${encodeURIComponent(id)}/tickers`, { depth: 'true', dex_pair_format: 'symbol', order: 'volume_desc', page }, { ttlMs, staleMs });
  return { name: String(r.body?.name || ''), tickers: (r.body?.tickers || []).map(t => ({ base: String(t.base || ''), target: String(t.target || ''), coinId: String(t.coin_id || ''), venue: String(t.market?.name || ''), venueId: String(t.market?.identifier || ''), lastUsd: num(t.converted_last?.usd), volumeUsd: num(t.converted_volume?.usd), spreadPct: num(t.bid_ask_spread_percentage), depthUpUsd: num(t.cost_to_move_up_usd), depthDownUsd: num(t.cost_to_move_down_usd), lastTradedAt: unix(t.last_traded_at), stale: Boolean(t.is_stale), anomaly: Boolean(t.is_anomaly), url: t.trade_url || '' })), at: Math.floor(r.at / 1000), stale: Boolean(r.stale) };
}

// ---------------------------------------------------------------- the account
/** The plan, its minute limit and what is left of the month. GET /key (paid plans). The answer never carries the key. */
export async function keyUsage({ ttlMs = 300_000 } = {}) {
  const r = await cgGet('/key', {}, { ttlMs, staleMs: 3_600_000 }); const b = r.body || {};
  return { plan: String(b.plan || ''), rateLimitPerMinute: num(b.rate_limit_request_per_minute), monthlyCredit: num(b.monthly_call_credit), usedThisMonth: num(b.current_total_monthly_calls), remainingThisMonth: num(b.current_remaining_monthly_calls), keyRateLimitPerMinute: num(b.api_key_rate_limit_request_per_minute), keyUsedThisMonth: num(b.api_key_current_total_monthly_calls), at: Math.floor(r.at / 1000) };
}
/** Is the API there and the key accepted? GET /ping */
export async function ping() { const r = await cgGet('/ping', {}, { ttlMs: 10_000, retries: 0 }); return { ok: true, said: String(r.body?.gecko_says || ''), at: Math.floor(r.at / 1000) }; }
