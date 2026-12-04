// 🔥 Phoenix perps, read. Phoenix (Ellipsis Labs) is an order book for perpetuals that lives on Solana; its API at
// perp-api.phoenix.trade serves the same state the program holds, without a key and without a wallet. This file is the only place
// that talks to it for market data: one polite client (few requests at a time, a pause when the venue says 429, an old answer served
// while a new one fails) and the functions that turn each answer into plain numbers with stated units. solana/basis.mjs builds the
// desk on top; solana/perp-phoenix.mjs (the Conviction adapter, on Phoenix's Rise SDK) stays the only place that signs.
//
// WHAT IS READ, AND IN WHICH UNITS (Phoenix's API reference, its Rise SDK and its margin and funding pages, read on 2 December 2026)
//
//   GET /v1/view/exchange/markets        every market's static terms: tick (quote lots per base lot), lot (10^−decimals units), fees,
//                                        leverage tiers (in base lots), risk factors (percent of the initial margin, with a bps twin),
//                                        the funding interval, the open interest and its cap (base lots), and for a real-world market
//                                        whether its exchange is closed.
//   GET /v1/markets/stats/latest         every market's mark and oracle (index) price, yesterday's mark, the day's volume and the
//                                        funding it is accruing now.
//   GET /v1/funding/overview             every market's settled funding, hour by hour: dollars per unit held, with the mark it was
//                                        charged at. Cash over price is a fraction with no unit to mistake, so the desk reads funding
//                                        there and uses the venue's own rate field only for its sign.
//   GET /v1/view/orderbook/{symbol}      the book: [price in dollars, size in units], with the market makers' spline quotes folded in.
//   GET /v1/candles/{symbol}             hourly candles, for a day of normal movement.
//
// Two figures arrive in a unit the venue's documents state two ways (the taker fee: "percent" in the reference, "decimal" in the SDK)
// or not at all (the funding rate of the stats). Those are decided by the figures themselves (readUnits below, readUnit in
// basis-core.mjs): a fee is the unit that puts the median market between 1 and 10 bps (Phoenix publishes 3.5), the stats' funding is
// the unit that agrees with the cash the same market settled last hour. When neither unit fits, the desk shows no number built on it
// and the guard builds no order. EMBER_PHOENIX_FEE_UNIT (decimal | percent) overrides the first, for the day a figure changes shape.
import { readUnit, factorBps } from './basis-core.mjs';

export const PHX_DEFAULT_API = 'https://perp-api.phoenix.trade';
export const _deps = { fetch: (...a) => globalThis.fetch(...a), now: () => Date.now(), sleep: ms => new Promise(r => setTimeout(r, ms)), env: () => process.env };
export class PhxError extends Error { constructor(message, { status = 0, code = 'UPSTREAM', path = '' } = {}) { super(message); this.name = 'PhxError'; this.status = status; this.code = code; this.path = path; } }
export function phxConfig(env = _deps.env()) { const base = String(env.EMBER_PERP_API || PHX_DEFAULT_API).trim().replace(/\/+$/, ''); const u = String(env.EMBER_PHOENIX_FEE_UNIT || '').trim().toLowerCase(); return { base, feeUnit: u === 'decimal' || u === 'percent' ? u : '', maxConcurrent: Math.min(8, Math.max(1, Number(env.EMBER_PHOENIX_CONCURRENCY) || 3)) }; }

// ---------------------------------------------------------------- the client
const cache = new Map(), inflight = new Map(); let active = 0, pausedUntil = 0; const waiters = [];
const meter = { calls: 0, ok: 0, errors: 0, retried: 0, throttled: 0, cacheHits: 0, staleServed: 0, families: {} };
const fam = name => (meter.families[name] ||= { calls: 0, okAt: 0, errorAt: 0, error: '' });
const release = () => { active -= 1; const w = waiters.shift(); if (w) w(); };
async function turn(maxWaitMs) { for (;;) { const wait = pausedUntil - _deps.now(); if (wait > maxWaitMs) throw new PhxError('Phoenix asked this server to slow down; the desk is waiting before it asks again.', { status: 429, code: 'RATE' }); if (wait > 0) { await _deps.sleep(Math.min(wait, 500)); continue; } if (active < phxConfig().maxConcurrent) { active += 1; return; } await new Promise(r => waiters.push(r)); } }
const reasonOf = text => { try { const j = JSON.parse(text); return String(j?.error || j?.message || '').slice(0, 160); } catch { return ''; } };
async function call(url, path, family, { method = 'GET', body = null, timeoutMs = 8000, retries = 1, maxWaitMs = 4000 } = {}) {
  const f = fam(family); const failed = e => { meter.errors += 1; f.errorAt = _deps.now(); f.error = e.message; return e; };
  for (let attempt = 0; ; attempt += 1) {
    try { await turn(maxWaitMs); } catch (e) { throw failed(e); }
    meter.calls += 1; f.calls += 1; let res; const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try { res = await _deps.fetch(url, { method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal }); }
    catch (e) { clearTimeout(timer); release(); if (attempt < retries) { meter.retried += 1; await _deps.sleep(300 * (attempt + 1)); continue; } throw failed(new PhxError(e?.name === 'AbortError' ? `Phoenix did not answer within ${timeoutMs / 1000} seconds.` : `Phoenix could not be reached (${String(e?.cause?.code || e?.code || e?.message || e).slice(0, 80)}).`, { code: 'NETWORK', path })); }
    clearTimeout(timer); release();
    if (res.status === 429) { meter.throttled += 1; const ra = Number(res.headers?.get?.('retry-after')); pausedUntil = _deps.now() + Math.min(30_000, Math.max(1000, (Number.isFinite(ra) && ra > 0 ? ra : 5) * 1000)); if (attempt < retries) { meter.retried += 1; continue; } throw failed(new PhxError('Phoenix is rate limiting this server.', { status: 429, code: 'RATE', path })); }
    if (res.status >= 500 && attempt < retries) { meter.retried += 1; await _deps.sleep(400 * (attempt + 1)); continue; }
    let text = ''; try { text = await res.text(); } catch {}
    if (res.status === 404) { meter.ok += 1; f.okAt = _deps.now(); throw new PhxError(`Phoenix answered 404${reasonOf(text) ? `: ${reasonOf(text)}` : ''}`, { status: 404, code: 'NOT_FOUND', path }); } /* "there is no such market, no such account" is an answer, not a failure of the venue */
    if (!res.ok) { const why = reasonOf(text); throw failed(new PhxError(`Phoenix answered ${res.status}${why ? `: ${why}` : ''}`, { status: res.status, code: res.status === 401 || res.status === 403 ? 'AUTH' : 'UPSTREAM', path })); }
    try { const json = JSON.parse(text); meter.ok += 1; f.okAt = _deps.now(); f.error = ''; return json; } catch { throw failed(new PhxError('Phoenix answered something that is not JSON.', { status: res.status, code: 'SHAPE', path })); }
  }
}
const urlOf = (path, params) => { const qs = Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&'); return `${phxConfig().base}${path}${qs ? `?${qs}` : ''}`; };
/**
 * One GET, cached. Inside `ttlMs` the last answer is returned without a call; two callers of the same address share one request; when
 * the call fails and the last answer is younger than ttl + `staleMs`, that answer is returned marked `stale` with the error beside it.
 * Answers { body, at (ms), cached, stale, error? }.
 */
export async function phxGet(path, params = {}, { ttlMs = 5000, staleMs = 0, family = 'other', ...net } = {}) {
  const url = urlOf(path, params); const hit = cache.get(url); if (hit && _deps.now() - hit.at < ttlMs) { meter.cacheHits += 1; return { body: hit.body, at: hit.at, cached: true, stale: false }; }
  if (inflight.has(url)) return inflight.get(url);
  const run = (async () => { try { const body = await call(url, path, family, net); const at = _deps.now(); cache.set(url, { body, at }); if (cache.size > 800) cache.delete(cache.keys().next().value); return { body, at, cached: false, stale: false }; } catch (e) { if (hit && _deps.now() - hit.at < ttlMs + staleMs) { meter.staleServed += 1; return { body: hit.body, at: hit.at, cached: true, stale: true, error: e.message }; } throw e; } finally { inflight.delete(url); } })();
  inflight.set(url, run); return run;
}
/** One POST, never cached (the venue's transaction builders). */
export const phxPost = (path, body, { family = 'order', ...net } = {}) => call(urlOf(path), path, family, { method: 'POST', body, retries: 0, ...net });
export function phxUsage() { const now = _deps.now(); return { ...meter, families: Object.fromEntries(Object.entries(meter.families).map(([k, v]) => [k, { calls: v.calls, okAgoS: v.okAt ? Math.round((now - v.okAt) / 1000) : null, error: v.error && v.errorAt >= v.okAt ? v.error : '' }])), cached: cache.size, pausedS: Math.max(0, Math.round((pausedUntil - now) / 1000)), base: phxConfig().base }; }
export function phxReset() { cache.clear(); inflight.clear(); active = 0; pausedUntil = 0; waiters.length = 0; Object.assign(meter, { calls: 0, ok: 0, errors: 0, retried: 0, throttled: 0, cacheHits: 0, staleServed: 0, families: {} }); }

// ---------------------------------------------------------------- answers into numbers
export const num = v => { if (v === null || v === undefined || v === '') return null; const n = typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : Number(v); return Number.isFinite(n) ? n : null; };
/** A token amount, however it is written: a number, a string, or { value, decimals }. */
export const amount = v => (v && typeof v === 'object' ? (num(v.value ?? v.amount) === null ? null : num(v.value ?? v.amount) / 10 ** (num(v.decimals) ?? 0)) : num(v));
/** A time in unix seconds, from seconds, milliseconds or an ISO 8601 string. */
export const timeS = v => { const n = typeof v === 'string' && /[-:T]/.test(v) ? Date.parse(v) / 1000 : num(v); return n === null || !Number.isFinite(n) || n <= 0 ? null : n > 1e11 ? Math.floor(n / 1000) : Math.floor(n); };
/** The asset of a market symbol: Phoenix writes SOL in one place and SOL-PERP in another. */
export const baseOf = symbol => String(symbol || '').trim().toUpperCase().replace(/[-_/]?PERP$/, '');
const STATUSES = { active: 'active', postonly: 'postOnly', paused: 'paused', closed: 'closed', tombstoned: 'tombstoned', uninitialized: 'uninitialized' };
/** A market's static terms, in units a person can read. Fees stay raw here (`takerRaw`): their unit is decided across all markets. */
export function marketRow(c) {
  const d = num(c?.baseLotsDecimals); if (!c?.symbol || d === null) return null; const lot = 10 ** d; const lots = v => (num(v) === null ? null : num(v) / lot); const meta = c.metadata || {}; const cm = c.commodityMetadata || null; const snap = c.statsSnapshot || null;
  const tiers = (c.leverageTiers || []).map(t => ({ maxLeverage: num(t?.maxLeverage), maxBase: lots(t?.maxSizeBaseLots) })).filter(t => t.maxLeverage > 0 && t.maxBase > 0).sort((a, b) => a.maxBase - b.maxBase);
  const interval = num(c.fundingIntervalSeconds) || 3600; const capPct = num(c.maxFundingRatePerIntervalPercentage); const hours = cm ? { status: String(cm.status || ''), afterHours: Boolean(cm.isAfterHours) || (Boolean(cm.status) && String(cm.status) !== 'active'), reopen: Boolean(cm.isReopen), lastIndex: amount(cm.lastKnownIndexPrice), band: cm.executionPriceBand ? { min: amount(cm.executionPriceBand.min), max: amount(cm.executionPriceBand.max) } : null } : null;
  return { symbol: String(c.symbol), base: baseOf(c.symbol), assetId: num(c.assetId), status: STATUSES[String(c.marketStatus || '').toLowerCase()] || String(c.marketStatus || ''), name: String(meta.name || '') || baseOf(c.symbol), logo: /^https:\/\//.test(String(meta.logoUri || '')) ? String(meta.logoUri) : '', color: /^#[0-9a-f]{3,8}$/i.test(String(meta.displayColor || '')) ? String(meta.displayColor) : '', coinGeckoId: String(meta.coinGeckoId || ''),
    tickSize: num(c.tickSize), lotDecimals: d, takerRaw: num(c.takerFee), makerRaw: num(c.makerFee), tiers, maxLeverage: tiers[0]?.maxLeverage ?? null, maintBps: factorBps(num(c.riskFactors?.maintenance), num(c.riskFactors?.maintenanceBps)),
    fundingIntervalS: interval, fundingPeriodS: num(c.fundingPeriodSeconds), fundingCapPerHour: capPct === null ? null : capPct / 100 * 3600 / interval, oiBase: lots(snap?.openInterestBaseLots), oiCapBase: lots(c.openInterestCapBaseLots), isolatedOnly: Boolean(c.isolatedOnly), rwa: Boolean(cm || meta.calendar), hours, nextTransition: timeS(meta.calendar?.nextMarketTransitionUtc) };
}
/** A market's live figures. The funding rates stay raw: their unit is decided against the cash the market settled. */
export function statsRow(s) { if (!s?.symbol) return null; return { symbol: String(s.symbol), at: timeS(s.timestamp_ms ?? s.timestampMs ?? s.timestamp), mark: num(s.mark_price ?? s.markPrice), index: num(s.oracle_price ?? s.oraclePrice ?? s.spot_price), prevDayMark: num(s.prev_day_mark_price ?? s.prevDayMarkPrice), oiRaw: num(s.open_interest ?? s.openInterest), volumeUsd: num(s.day_volume_usd ?? s.dayVolumeUsd), volumeBase: num(s.day_volume_base ?? s.dayVolumeBase), fundingRaw: { current: num(s.current_funding_rate ?? s.currentFundingRate), eightHour: num(s.eight_hour_funding_rate ?? s.eightHourFundingRate), annualized: num(s.annualized_funding_rate ?? s.annualizedFundingRate) } }; }
/**
 * A market's settled funding as [{ t, perHour, cash, mark }], oldest first. perHour is what a long paid a short for an hour, as a
 * fraction of the position: the dollars per unit the venue charged over the mark it charged them at, scaled from the funding interval
 * to an hour. The venue's own rate field gives the sign when the cash is written without one.
 */
export function fundingPoints(points, intervalS = 3600) {
  const out = []; for (const p of points || []) { const t = timeS(p?.timestamp); const cash = num(p?.fundingAmountPerUnit), mark = num(p?.markPrice), rate = num(p?.fundingRate); if (t === null) continue; let per = cash !== null && mark > 0 ? cash / mark : rate; if (per === null) continue; if (cash !== null && mark > 0 && rate !== null && rate !== 0 && Math.sign(rate) !== Math.sign(per)) per = Math.sign(rate) * Math.abs(per); out.push({ t, perHour: per * 3600 / intervalS, cash, mark, rate }); }
  return out.sort((a, b) => a.t - b.t);
}
/** The book as { bids, asks } of [price, size], whatever shape the levels come in. */
export function bookOf(view) { const side = raw => (Array.isArray(raw) ? raw : []).map(l => (Array.isArray(l) ? [num(l[0]), num(l[1])] : [num(l?.price), num(l?.size ?? l?.quantity)])).filter(l => l[0] > 0 && l[1] > 0); const b = view?.orderbook || view || {}; return { symbol: String(view?.symbol || ''), slot: num(view?.slot), bids: side(b.bids), asks: side(b.asks), mid: num(b.mid) }; }
/** Candles as [{ t, close, high, low, volumeUsd }], oldest first; the close is the mark's when the venue sends one. */
export function candleRows(list) { return (Array.isArray(list) ? list : []).map(c => ({ t: timeS(c?.time), close: num(c?.markClose) ?? num(c?.close), high: num(c?.markHigh) ?? num(c?.high), low: num(c?.markLow) ?? num(c?.low), last: num(c?.close), volumeUsd: num(c?.volumeQuote) })).filter(c => c.t !== null && c.close > 0).sort((a, b) => a.t - b.t); }

// ---------------------------------------------------------------- the two figures whose unit the figures decide
const FEE_UNITS = [{ unit: 'decimal', k: 1e4 }, { unit: 'percent', k: 100 }]; const RATE_UNITS = [{ unit: 'decimal', k: 1 }, { unit: 'percent', k: 0.01 }];
/**
 * `fee.k` turns a raw fee into basis points; `fundingNow.k` turns the stats' eight hour funding rate into a fraction. Each is null when
 * the figures do not settle it. `funding`: Map of symbol → fundingPoints. Needs three markets with a fee and five with both a settled
 * hour and a live rate.
 */
export function readUnits({ markets = [], stats = [], funding = new Map() } = {}, env = _deps.env()) {
  const forced = phxConfig(env).feeUnit; const fees = markets.map(m => m?.takerRaw).filter(v => v !== null && v !== undefined && v !== 0);
  const fee = forced ? { unit: forced, k: FEE_UNITS.find(u => u.unit === forced).k, median: null, n: fees.length, fits: [forced], forced: true } : fees.length >= 3 ? readUnit(fees, FEE_UNITS, [1, 10]) : { unit: '', k: null, median: null, n: fees.length, fits: [] };
  const ratios = []; let eightOverCurrent = []; for (const s of stats) { const raw = s?.fundingRaw?.eightHour; const last = funding.get(s.symbol)?.at(-1); if (raw && s.fundingRaw.current) eightOverCurrent.push(Math.abs(raw / s.fundingRaw.current)); if (!raw || !last || Math.abs(last.perHour) < 1e-10) continue; ratios.push(Math.abs(raw) / (Math.abs(last.perHour) * 8)); }
  eightOverCurrent = eightOverCurrent.sort((a, b) => a - b); const fundingNow = ratios.length >= 5 ? readUnit(ratios, RATE_UNITS, [0.2, 5]) : { unit: '', k: null, median: null, n: ratios.length, fits: [] };
  return { fee, fundingNow, eightOverCurrent: eightOverCurrent.length ? eightOverCurrent[Math.floor(eightOverCurrent.length / 2)] : null };
}

// ---------------------------------------------------------------- the reads
/** Every market's terms. Markets that will never trade again (tombstoned, uninitialized) are left out. */
export async function markets({ ttlMs = 60_000, staleMs = 3_600_000 } = {}) { const r = await phxGet('/v1/view/exchange/markets', {}, { ttlMs, staleMs, family: 'markets' }); const list = (Array.isArray(r.body) ? r.body : r.body?.markets || []).map(marketRow).filter(m => m && m.status !== 'tombstoned' && m.status !== 'uninitialized'); if (!list.length) throw new PhxError('Phoenix listed no market.', { code: 'SHAPE', path: '/v1/view/exchange/markets' }); return { markets: list, at: r.at, stale: r.stale }; }
/** Every market's live figures. */
export async function stats({ ttlMs = 4000, staleMs = 60_000 } = {}) { const r = await phxGet('/v1/markets/stats/latest', {}, { ttlMs, staleMs, family: 'stats' }); const list = (Array.isArray(r.body) ? r.body : r.body?.markets || []).map(statsRow).filter(s => s && s.mark > 0); if (!list.length) throw new PhxError('Phoenix sent no market statistics.', { code: 'SHAPE', path: '/v1/markets/stats/latest' }); return { stats: list, at: r.at, stale: r.stale }; }
/** Every market's settled funding over the last `hours`, as a Map of symbol → fundingPoints. `intervals`: Map of symbol → seconds. */
export async function funding({ hours = 168, intervals = new Map(), ttlMs = 300_000, staleMs = 3_600_000 } = {}) {
  const end = Math.floor(_deps.now() / 300_000) * 300_000 + 300_000; const r = await phxGet('/v1/funding/overview', { startTime: end - hours * 3_600_000 - 300_000, endTime: end, perMarketLimit: Math.min(5000, hours + 8) }, { ttlMs, staleMs, family: 'funding', timeoutMs: 12_000 });
  const map = new Map(); for (const s of r.body?.series || []) if (s?.symbol) map.set(String(s.symbol), fundingPoints(s.points, intervals.get(String(s.symbol)) || 3600)); return { funding: map, at: r.at, stale: r.stale };
}
/** One market's book, with the makers' spline quotes folded into the levels (both spellings of the switch are sent; the venue reads its own). */
export async function book(symbol, { ttlMs = 2000, staleMs = 0 } = {}) { const r = await phxGet(`/v1/view/orderbook/${encodeURIComponent(symbol)}`, { include_splines: true, includeSplines: true }, { ttlMs, staleMs, family: 'book' }); return { book: bookOf(r.body), at: r.at, stale: r.stale }; }
/** One market's hourly candles for a week. */
export async function candles(symbol, { timeframe = '1h', limit = 168, ttlMs = 1_800_000, staleMs = 21_600_000 } = {}) { const r = await phxGet(`/v1/candles/${encodeURIComponent(symbol)}`, { timeframe, limit }, { ttlMs, staleMs, family: 'candles' }); return { candles: candleRows(r.body), at: r.at, stale: r.stale }; }
