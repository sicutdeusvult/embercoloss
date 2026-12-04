// 📐 Basis, the desk. Every perpetual market on Phoenix against the index it tracks: the gap, what funding pays and to whom, what
// YOUR size costs on the real book, and how far a position sits from its liquidation in days of the market's own movement. For the
// three markets Jupiter Perps also lists, the same position is priced there too, so the cheaper venue is a number and not a belief.
//
// This file gathers the facts and solana/basis-core.mjs does the arithmetic. Where the facts come from:
//   Phoenix        solana/phoenix-data.mjs: the venue's public API. Three calls cover the whole board (terms, live figures, a week
//                  of settled funding); a book or a week of candles is one call per market. The board reads those behind the scenes
//                  for the markets people are looking at, a few a second, so a row's cost column carries its own age. The ticket
//                  never uses that copy: a quote reads the book at that moment.
//   Jupiter Perps  solana/agent-perps.mjs: the custody accounts and oracles on chain, the way Ember's agent tools already read them.
// Nothing here needs a key. A server that cannot reach Phoenix answers `live: false` with the reason and shows nothing invented.
import * as C from './basis-core.mjs';
import * as PHX from './phoenix-data.mjs';

export const VENUES = Object.freeze({ phoenix: { id: 'phoenix', name: 'Phoenix', kind: 'book', site: 'https://phoenix.trade', by: 'Ellipsis Labs' }, jupiter: { id: 'jupiter', name: 'Jupiter Perps', kind: 'pool', site: 'https://jup.ag/perps', by: 'Jupiter' } });
export const SIZES = Object.freeze([1_000, 5_000, 10_000, 50_000, 100_000, 500_000]);
const fin = v => typeof v === 'number' && Number.isFinite(v); const pos = v => fin(v) && v > 0;
const r = (v, d = 4) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null); const sig = (v, n = 8) => (fin(v) ? Number(v.toPrecision(n)) : null);
export const fail = (message, statusCode = 400, code = '') => Object.assign(new Error(message), { statusCode, code });

/** Jupiter Perps' three markets as pool venues, read from the chain. Any failure is the caller's to show: the desk works without it. */
async function liveJupiter() {
  const mirror = String(_deps.env().EMBER_BASIS_JUPITER_URL || '').trim(); if (mirror) { const res = await fetch(mirror, { signal: AbortSignal.timeout(4000) }); if (!res.ok) throw new Error(`the Jupiter mirror answered ${res.status}`); const list = await res.json(); if (!Array.isArray(list)) throw new Error('the Jupiter mirror did not send a list'); return list; } /* a ready-made read in place of the chain's: the fixtures of the tests. `source()` then marks every answer as fixtures */
  const A = await import('./agent-perps.mjs'); const [view, chain] = await Promise.all([A.perpMarketsView(), A.chainMarkets()]);
  return view.markets.map(m => { const top = Number(chain.custodies[m.symbol]?.raw?.pricing?.maxLeverage?.toString?.() || 0); return { venue: 'jupiter', kind: 'pool', symbol: m.symbol, name: m.name, status: 'active', mark: m.markUsd, index: m.markUsd, openBps: m.openFeeBps, closeBps: m.closeFeeBps, impactScalarUsd: m.priceImpactScalarUsd, wholeBps: true, borrowPerHour: { long: m.borrowRateHourlyPct.long / 100, short: m.borrowRateHourlyPct.short / 100 }, maxLeverage: m.leverage.jupiterMax || m.leverage.max, maintRatio: top > 0 ? 1e4 / top : 0.002, availableUsd: { long: m.availableLongUsd, short: m.availableShortUsd }, at: m.markAt || view.at }; });
}
export const _deps = { now: () => Date.now(), env: () => process.env, sleep: ms => new Promise(res => setTimeout(res, ms)), jupiter: liveJupiter };
export function basisConfig(env = _deps.env()) { const n = (k, d, lo, hi) => { const v = Number(env[k]); return Number.isFinite(v) && v >= lo && v <= hi ? v : d; }; return { refUsd: n('EMBER_BASIS_REF_USD', 10_000, 100, 1_000_000), sweep: String(env.EMBER_BASIS_SWEEP ?? '1') !== '0', jupiter: String(env.EMBER_BASIS_JUPITER ?? '1') !== '0', sweepGapMs: n('EMBER_BASIS_SWEEP_GAP_MS', 250, 0, 5000), bookTtlMs: n('EMBER_BASIS_BOOK_TTL_MS', 90_000, 5000, 600_000) }; }

/** Whose figures the desk is showing. A server pointed anywhere but Phoenix's own API (the fixtures of the tests) says so on every answer. */
export function source(env = _deps.env()) { let host = ''; try { host = new URL(PHX.phxConfig(env).base).host; } catch {} return /(^|\.)phoenix\.trade$/i.test(host) && !String(env.EMBER_BASIS_JUPITER_URL || '').trim() ? { text: 'Market data: Phoenix', url: VENUES.phoenix.site, fixture: false } : { text: 'Test fixtures, not market data', url: '', fixture: true }; }

// ---------------------------------------------------------------- what is kept between requests
const books = new Map(), sigmas = new Map(); let jup = { at: 0, markets: [], error: '', inflight: null }; let sweeping = null, watchedAt = 0, last = null;
export function _reset() { books.clear(); sigmas.clear(); jup = { at: 0, markets: [], error: '', inflight: null }; sweeping = null; watchedAt = 0; last = null; PHX.phxReset(); }
async function jupiterMarkets() {
  if (!basisConfig().jupiter) return { markets: [], error: 'off' }; if (_deps.now() - jup.at < 8000) return jup; if (jup.inflight) return jup.inflight;
  jup.inflight = (async () => { try { const markets = await _deps.jupiter(); jup = { at: _deps.now(), markets, error: '', inflight: null }; } catch (e) { jup = { at: _deps.now(), markets: jup.markets?.length && _deps.now() - jup.at < 120_000 ? jup.markets : [], error: String(e?.message || e).replace(/\bhttps?:\/\/[^\s'"<>)]+/gi, '(an address)').slice(0, 160), inflight: null }; } return jup; })(); return jup.inflight;
}

// ---------------------------------------------------------------- the three calls behind the board
async function facts() {
  const [mk, st] = await Promise.all([PHX.markets(), PHX.stats()]); const intervals = new Map(mk.markets.map(m => [m.symbol, m.fundingIntervalS]));
  let fu = { funding: new Map(), at: 0, stale: false, error: '' }; try { fu = { ...(await PHX.funding({ intervals })), error: '' }; } catch (e) { fu.error = String(e?.message || e); }
  const stats = new Map(st.stats.map(s => [s.symbol, s])); const units = PHX.readUnits({ markets: mk.markets, stats: st.stats, funding: fu.funding });
  return { markets: mk.markets, stats, funding: fu.funding, units, at: { markets: mk.at, stats: st.at, funding: fu.at }, stale: { markets: mk.stale, stats: st.stale, funding: fu.stale }, fundingError: fu.error };
}
/** One Phoenix market as the engine wants it (see quote in basis-core.mjs), from its terms, its live figures and its settled funding. */
function venueMarket(m, s, pts, units, nowMs) {
  const nowS = nowMs / 1000; const f = C.fundingStats(pts || [], { nowS, intervalS: m.fundingIntervalS }); const raw8 = s?.fundingRaw?.eightHour; const now = units.fundingNow.k !== null && fin(raw8) ? raw8 * units.fundingNow.k / 8 : null;
  const takerBps = units.fee.k !== null && fin(m.takerRaw) ? m.takerRaw * units.fee.k : null, makerBps = units.fee.k !== null && fin(m.makerRaw) ? m.makerRaw * units.fee.k : null; const sg = sigmas.get(m.symbol);
  return { venue: 'phoenix', kind: 'book', id: m.symbol, symbol: m.base, name: m.name, logo: m.logo, color: m.color, status: m.status, rwa: m.rwa, afterHours: Boolean(m.hours?.afterHours), hours: m.hours, nextTransition: m.nextTransition, mark: s?.mark ?? null, index: s?.index ?? null, prevDayMark: s?.prevDayMark ?? null, volumeUsd: s?.volumeUsd ?? null,
    takerBps, makerBps, tiers: m.tiers, maxLeverage: m.maxLeverage, maintBps: m.maintBps, tickSize: m.tickSize, lotDecimals: m.lotDecimals, oiBase: m.oiBase, oiCapBase: m.oiCapBase, isolatedOnly: m.isolatedOnly,
    funding: { now, ...f, capPerHour: m.fundingCapPerHour, intervalS: m.fundingIntervalS }, strip: pts?.length ? stripOf(pts, nowS) : null, fundingPerHour: f.avg24h ?? f.last?.perHour ?? now, sigmaDay: sg?.sigma ?? null, statsAt: s?.at ?? null };
}
/** A week of settled funding as 28 six-hour averages in bps an hour, oldest first; null where a step has no settled hour. */
function stripOf(pts, nowS) { const out = Array(28).fill(null), sum = Array(28).fill(0), n = Array(28).fill(0); for (const p of pts || []) { const i = 27 - Math.floor((nowS - p.t) / 21_600); if (i >= 0 && i < 28) { sum[i] += p.perHour; n[i] += 1; } } for (let i = 0; i < 28; i += 1) if (n[i]) out[i] = r(sum[i] / n[i] * C.BPS, 3); return out; }
/** A board row: the market's figures rounded for the wire, with the cost of the reference size when its book has been read. */
function rowOf(v, jupMarket, nowMs, cfg) {
  const b = books.get(v.id); const flags = []; const flag = (code, level, text) => flags.push({ code, level, text });
  let cost = null; if (b?.book) { const buy = C.bookCost(b.book, 'buy', cfg.refUsd, { takerBps: v.takerBps || 0, slipCapBps: 25, lotDecimals: v.lotDecimals }), sell = C.bookCost(b.book, 'sell', cfg.refUsd, { takerBps: v.takerBps || 0, slipCapBps: 25, lotDecimals: v.lotDecimals }); const top = C.bookTop(b.book); const fee = fin(v.takerBps); cost = { usd: cfg.refUsd, buyBps: buy?.full && fee ? r(buy.totalBps, 2) : null, sellBps: sell?.full && fee ? r(sell.totalBps, 2) : null, fills: Boolean(buy?.full && sell?.full), spreadBps: r(top.spreadBps, 2), askUsd25: buy ? Math.round(buy.limit.roomUsd) : 0, bidUsd25: sell ? Math.round(sell.limit.roomUsd) : 0, ageS: Math.max(0, Math.round((nowMs - b.at) / 1000)) }; }
  const f = v.funding; const look = v.fundingPerHour; const statsAge = v.statsAt ? nowMs / 1000 - v.statsAt : null;
  if (v.status !== 'active') flag('status', 'block', `${v.status === 'postOnly' ? 'Post only' : v.status === 'paused' ? 'Paused' : 'Closed'} on Phoenix: no new position now.`);
  if (v.afterHours) flag('hours', 'warn', 'The market behind this perp is closed: the index is the last known price and fills are held inside a band.');
  if (!fin(v.takerBps)) flag('fee', 'block', "Phoenix's fee could not be read, so no cost is shown.");
  if (v.maintBps === null) flag('margin', 'block', "Phoenix's maintenance margin could not be read, so no liquidation price is shown.");
  if (fin(statsAge) && statsAge > 120) flag('stale', 'warn', `Phoenix last priced this market ${Math.round(statsAge / 60)} minutes ago.`);
  if (pos(v.oiCapBase) && fin(v.oiBase) && v.oiBase >= v.oiCapBase * 0.95) flag('cap', 'warn', 'Open interest is at its cap: new positions may be refused.');
  if (cost && !cost.fills) flag('thin', 'warn', `The book does not hold $${cfg.refUsd.toLocaleString('en-US')} on both sides.`);
  const j = jupMarket ? { mark: sig(jupMarket.mark), borrowLongBpsDay: r(jupMarket.borrowPerHour.long * 24 * C.BPS, 3), borrowShortBpsDay: r(jupMarket.borrowPerHour.short * 24 * C.BPS, 3), costBps: r(C.poolCost(cfg.refUsd, { feeBps: jupMarket.openBps, impactScalarUsd: jupMarket.impactScalarUsd, wholeBps: true })?.totalBps, 2), gapBps: r(C.basisBps(v.mark, jupMarket.mark), 2) } : null;
  return { venue: 'phoenix', id: v.id, symbol: v.symbol, name: v.name, logo: v.logo, color: v.color, kind: v.rwa ? 'rwa' : 'crypto', status: v.status, afterHours: v.afterHours, mark: sig(v.mark), index: sig(v.index), basisBps: r(C.basisBps(v.mark, v.index), 2), change24hPct: pos(v.prevDayMark) && pos(v.mark) ? r((v.mark / v.prevDayMark - 1) * 100, 2) : null,
    funding: { nowBpsH: f.now === null ? null : r(f.now * C.BPS, 4), lastBpsH: f.last ? r(f.last.perHour * C.BPS, 4) : null, avg24hBpsH: f.avg24h === null ? null : r(f.avg24h * C.BPS, 4), avg7dBpsH: f.avg7d === null ? null : r(f.avg7d * C.BPS, 4), sign: f.sign, streakH: f.streakH, annualPct: fin(look) ? r(look * 8760 * 100, 2) : null },
    carryBpsDay: fin(look) ? { long: r(-look * 24 * C.BPS, 3), short: r(look * 24 * C.BPS, 3) } : null, oiUsd: fin(v.oiBase) && pos(v.mark) ? Math.round(v.oiBase * v.mark) : null, volumeUsd: fin(v.volumeUsd) ? Math.round(v.volumeUsd) : null, takerBps: r(v.takerBps, 3), maxLeverage: v.maxLeverage, sigmaDayPct: fin(v.sigmaDay) ? r(v.sigmaDay * 100, 2) : null, strip: v.strip || null, cost, jupiter: j, flags };
}
/** Reads books and candles for the markets on the board, busiest first, a few a second, while somebody is looking. */
function sweep(list, cfg) {
  if (sweeping || !cfg.sweep) return sweeping; const order = [...list].sort((a, b) => (b.volumeUsd || 0) - (a.volumeUsd || 0));
  sweeping = (async () => { try { for (const v of order) {
    if (_deps.now() - watchedAt > 120_000) break; const b = books.get(v.id), sg = sigmas.get(v.id); const needBook = !b || _deps.now() - b.at > cfg.bookTtlMs, needSigma = !sg || _deps.now() - sg.at > 3_600_000; if (!needBook && !needSigma) continue;
    try { if (needBook) { const got = await PHX.book(v.id, { ttlMs: Math.min(60_000, cfg.bookTtlMs) }); books.set(v.id, { book: got.book, at: got.at, error: '' }); } } catch (e) { books.set(v.id, { book: b?.book || null, at: b?.at || _deps.now(), error: e.message }); if (e.code === 'RATE') break; }
    try { if (needSigma) { const got = await PHX.candles(v.id); sigmas.set(v.id, { sigma: C.sigmaDaily(got.candles), n: got.candles.length, at: _deps.now(), error: '' }); } } catch (e) { sigmas.set(v.id, { sigma: sg?.sigma ?? null, n: sg?.n ?? 0, at: _deps.now() - 3_300_000, error: e.message }); if (e.code === 'RATE') break; }
    if (cfg.sweepGapMs) await _deps.sleep(cfg.sweepGapMs);
  } } finally { sweeping = null; } })(); return sweeping;
}
/**
 * The board: every Phoenix market, busiest first. `wait` holds the answer until every book and candle has been read (the tests and the
 * smoke script; a page never waits, it shows a row's cost when it arrives).
 */
export async function board({ wait = false } = {}) {
  const cfg = basisConfig(); const nowMs = _deps.now(); const [fx, j] = await Promise.all([facts(), jupiterMarkets()]); watchedAt = nowMs;
  const venueRows = fx.markets.map(m => venueMarket(m, fx.stats.get(m.symbol), fx.funding.get(m.symbol), fx.units, nowMs)).filter(v => pos(v.mark)); const job = sweep(venueRows, cfg); if (wait && job) await job;
  const fresh = wait ? fx.markets.map(m => venueMarket(m, fx.stats.get(m.symbol), fx.funding.get(m.symbol), fx.units, nowMs)).filter(v => pos(v.mark)) : venueRows; const jm = new Map(j.markets.map(x => [x.symbol, x]));
  const rows = fresh.map(v => rowOf(v, jm.get(v.symbol), nowMs, cfg)).sort((a, b) => (b.volumeUsd || 0) - (a.volumeUsd || 0));
  last = { at: nowMs, markets: rows.length, units: fx.units, logos: rows.map(x => x.logo).filter(Boolean) };
  return { live: true, at: Math.floor(nowMs / 1000), source: source(), refUsd: cfg.refUsd, rows, count: rows.length, venues: { phoenix: { ...VENUES.phoenix, markets: rows.length, ageS: { stats: Math.round((nowMs - fx.at.stats) / 1000), terms: Math.round((nowMs - fx.at.markets) / 1000), funding: fx.at.funding ? Math.round((nowMs - fx.at.funding) / 1000) : null }, stale: fx.stale, fundingError: fx.fundingError || undefined, units: { fee: fx.units.fee.unit || null, fundingNow: fx.units.fundingNow.unit || null } }, jupiter: { ...VENUES.jupiter, markets: j.markets.length, error: j.error && j.error !== 'off' ? j.error : undefined, off: j.error === 'off' || undefined } },
    totals: { oiUsd: rows.reduce((s, x) => s + (x.oiUsd || 0), 0), volumeUsd: rows.reduce((s, x) => s + (x.volumeUsd || 0), 0), paying: rows.filter(x => x.funding.sign > 0).length, receiving: rows.filter(x => x.funding.sign < 0).length } };
}
/** The pictures of the markets on the board, for the server's image route (it serves only addresses it knows). */
export const logoUrls = () => (last?.logos ? [...last.logos] : []);
const norm = q => String(q || '').trim().toUpperCase().replace(/[-_/]?PERP$/, '');
/** A market by its asset (SOL), its venue symbol (SOL-PERP) or either in any case. */
async function find(q) { const want = norm(q); if (!want) throw fail('Which market? Name its asset, for example SOL.', 400, 'NO_MARKET'); const fx = await facts(); const m = fx.markets.find(x => x.base === want) || fx.markets.find(x => x.symbol.toUpperCase() === String(q).trim().toUpperCase()); if (!m) throw fail(`Phoenix lists no market for ${want}.`, 404, 'UNKNOWN_MARKET'); return { m, fx }; }
/** A market's σ, read now if the board has not come to it yet. */
async function sigmaOf(id) { const sg = sigmas.get(id); if (sg && _deps.now() - sg.at < 3_600_000) return sg; try { const got = await PHX.candles(id); const out = { sigma: C.sigmaDaily(got.candles), n: got.candles.length, at: _deps.now(), error: '', candles: got.candles }; sigmas.set(id, out); return out; } catch (e) { return { sigma: sg?.sigma ?? null, n: sg?.n ?? 0, at: _deps.now(), error: e.message }; } }
/** One market with its book of this moment, as the engine wants it, and its Jupiter twin when there is one. */
async function fresh(q) {
  const { m, fx } = await find(q); const [bk, sg, j] = await Promise.all([PHX.book(m.symbol, { ttlMs: 1500 }).catch(e => ({ book: null, at: _deps.now(), error: e.message })), sigmaOf(m.symbol), jupiterMarkets()]); const nowMs = _deps.now(); /* the clock is read after the book, so the book's age is never negative */
  if (bk.book) books.set(m.symbol, { book: bk.book, at: bk.at, error: '' }); const v = venueMarket(m, fx.stats.get(m.symbol), fx.funding.get(m.symbol), fx.units, nowMs); v.sigmaDay = sg.sigma; v.book = bk.book; v.bookError = bk.error || ''; const nowS = nowMs / 1000;
  v.age = { book: bk.book ? Math.max(0, (nowMs - bk.at) / 1000) : null, stats: Math.max((nowMs - fx.at.stats) / 1000, v.statsAt ? nowS - v.statsAt : 0) }; const found = j.markets.find(x => x.symbol === v.symbol) || null; const twin = found ? { ...found, sigmaDay: sg.sigma, age: { stats: Math.max(0, nowS - (found.at || nowS)) } } : null;
  return { v, twin, fx, sg, nowMs, cfg: basisConfig() };
}
/** The facts the Carry module works from: a market with its book of this moment, its settled funding and its hourly closes. */
export async function inputsFor(q) { const { v, fx, sg, nowMs } = await fresh(q); const candles = sg.candles || (await PHX.candles(v.id).then(x => x.candles).catch(() => [])); return { v, points: fx.funding.get(v.id) || [], candles, nowMs }; }
const ladder = (levels, n = 14) => { let cum = 0, usd = 0; return levels.slice(0, n).map(([px, size]) => { cum += size; usd += px * size; return { price: sig(px), size: sig(size, 6), cumUsd: Math.round(usd) }; }); };
/** One market in full: its book, what each size costs on each side, a week of funding, a week of closes, its terms, its Jupiter twin. */
export async function marketDetail(q) {
  const { v, twin, fx, sg, nowMs, cfg } = await fresh(q); const row = rowOf(v, twin, nowMs, cfg); const pts = fx.funding.get(v.id) || []; const cs = sg.candles || (await PHX.candles(v.id).then(x => x.candles).catch(() => []));
  const sizes = SIZES.map(usd => { const buy = v.book ? C.bookCost(v.book, 'buy', usd, { takerBps: v.takerBps || 0, lotDecimals: v.lotDecimals }) : null, sell = v.book ? C.bookCost(v.book, 'sell', usd, { takerBps: v.takerBps || 0, lotDecimals: v.lotDecimals }) : null; const pool = twin ? C.poolCost(usd, { feeBps: twin.openBps, impactScalarUsd: twin.impactScalarUsd, wholeBps: true }) : null; return { usd, buyBps: buy?.full ? r(buy.totalBps, 2) : null, sellBps: sell?.full ? r(sell.totalBps, 2) : null, jupiterBps: pool ? r(pool.totalBps, 2) : null }; });
  const top = v.book ? C.bookTop(v.book) : null;
  return { live: true, at: Math.floor(nowMs / 1000), source: source(), row, market: { id: v.id, symbol: v.symbol, name: v.name, tickUsd: sig(C.tickUsd(v)), lot: v.lotDecimals >= 0 ? 1 / 10 ** v.lotDecimals : 10 ** -v.lotDecimals /* 1 / 10000 is 0.0001; 10 ** -4 is 0.00009999999999999999 */, takerBps: r(v.takerBps, 3), makerBps: r(v.makerBps, 3), tiers: C.tierRows(v.tiers).map(t => ({ maxLeverage: t.maxLeverage, maxBase: sig(t.maxBase, 8), maxUsd: pos(v.mark) ? Math.round(t.maxBase * v.mark) : null })), maintPct: v.maintBps === null ? null : v.maintBps / 100, isolatedOnly: v.isolatedOnly, oiBase: sig(v.oiBase), oiCapBase: sig(v.oiCapBase), fundingIntervalS: v.funding.intervalS, fundingCapBpsH: v.funding.capPerHour === null ? null : r(v.funding.capPerHour * C.BPS, 4), hours: v.hours, nextTransition: v.nextTransition },
    book: v.book ? { ageS: r(v.age.book, 1), mid: sig(top.mid), spreadBps: r(top.spreadBps, 2), bids: ladder(C.bookSide(v.book, 'sell')), asks: ladder(C.bookSide(v.book, 'buy')), bidUsd: Math.round(C.bookSide(v.book, 'sell').reduce((s, l) => s + l[0] * l[1], 0)), askUsd: Math.round(C.bookSide(v.book, 'buy').reduce((s, l) => s + l[0] * l[1], 0)) } : null, bookError: v.bookError || undefined, sizes,
    funding: { points: pts.map(p => ({ t: p.t, bpsH: r(p.perHour * C.BPS, 4) })), positiveShare: r(v.funding.positiveShare, 3), streakH: v.funding.streakH, sign: v.funding.sign }, candles: cs.map(c => ({ t: c.t, close: sig(c.close) })), sigma: { dayPct: fin(sg.sigma) ? r(sg.sigma * 100, 2) : null, hours: sg.n, error: sg.error || undefined },
    jupiter: twin ? { mark: sig(twin.mark), openBps: twin.openBps, closeBps: twin.closeBps, borrowLongBpsDay: r(twin.borrowPerHour.long * 24 * C.BPS, 3), borrowShortBpsDay: r(twin.borrowPerHour.short * 24 * C.BPS, 3), maxLeverage: twin.maxLeverage, availableUsd: twin.availableUsd } : null };
}
const cost = c => (c ? { avg: sig(c.avg), best: sig(c.best), worst: sig(c.worst), mid: sig(c.mid), halfSpreadBps: r(c.halfSpreadBps, 3), impactBps: r(c.impactBps, 3), slipBps: r(c.slipBps, 3), feeBps: r(c.feeBps, 3), totalBps: r(c.totalBps, 3), totalUsd: r(c.totalUsd, 4), full: c.full, levels: c.levels ?? null, limit: c.limit ? { bps: r(c.limit.bps, 3), price: sig(c.limit.price), fitsUsd: r(c.limit.fitsUsd, 2), fitsAll: c.limit.fitsAll, roomUsd: Math.round(c.limit.roomUsd) } : null } : null);
const risk = x => (x ? { price: sig(x.price), distPct: r(x.distPct, 3), sigmas: r(x.sigmas, 2), touchPct: x.touchProb === null ? null : r(x.touchProb * 100, 3), safe: x.safe } : null);
/** A quote rounded for the wire. The order's exact figures (lots, ticks) stay whole. */
export function wire(q) {
  return { ok: q.ok, venue: q.venue, symbol: q.symbol, kind: q.kind, side: q.side, usd: r(q.usd, 2), leverage: q.leverage, days: q.days, collateralUsd: r(q.collateralUsd, 2), base: sig(q.base), mark: sig(q.mark), index: sig(q.index), basisBps: r(q.basisBps, 2), sigmaDayPct: fin(q.sigmaDay) ? r(q.sigmaDay * 100, 2) : null, entry: cost(q.entry), exit: cost(q.exit),
    carry: q.carry ? { perDayBps: r(q.carry.perDayBps, 3), perDayUsd: r(q.carry.perDayUsd, 4), overDaysUsd: r(q.carry.overDaysUsd, 2), annualPct: r(q.carry.annualPct, 2), known: q.carry.known } : null, margin: q.margin ? { maxLeverage: q.margin.maxLeverage, initialUsd: r(q.margin.initialUsd, 2), maintenanceUsd: r(q.margin.maintenanceUsd, 2), maintPct: q.margin.maintRatio === null ? null : r(q.margin.maintRatio * 100, 4) } : null,
    liq: risk(q.liq), liqAfter: risk(q.liqAfter), breakEven: q.breakEven ? { bps: r(q.breakEven.bps, 2), price: sig(q.breakEven.price), usd: r(q.breakEven.usd, 2) } : null, limits: { maxEntryBps: q.limits.maxEntryBps, maxTouchPct: r(q.limits.maxTouchProb * 100, 4), afterHours: q.limits.afterHours, minFill: q.limits.minFill, minSigmas: r(C.minSigmas(q.limits.maxTouchProb, q.days), 3) }, reasons: q.reasons, order: q.order ? { ...q.order, base: sig(q.order.base), limitPrice: sig(q.order.limitPrice, 10), limitAt: sig(q.order.limitAt, 10) } : undefined };
}
const numIn = (v, name, lo, hi, dflt) => { if (v === undefined || v === null || v === '') { if (dflt === undefined) throw fail(`${name} is required.`, 400, 'BAD_INPUT'); return dflt; } const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw fail(`${name}: a number from ${lo} to ${hi}.`, 400, 'BAD_INPUT'); return n; };
/** The ticket's inputs, checked. `cap` is the most the way in may cost (bps, fee included); `risk` the most chance of liquidation accepted (percent). */
export function askOf({ market, side, usd, leverage, days, cap, risk: riskPct, hours, minFill } = {}) {
  const s = String(side || 'long').toLowerCase(); if (s !== 'long' && s !== 'short') throw fail('side: long or short.', 400, 'BAD_INPUT');
  return { market: String(market || ''), ask: { side: s, usd: numIn(usd, 'usd (the size of the position in dollars)', 1, 50_000_000), leverage: numIn(leverage, 'leverage', 0.1, 1000, 1), days: numIn(days, 'days', 0.04, 365, C.GUARD_DEFAULTS.days) },
    limits: { maxEntryBps: numIn(cap, 'cap (basis points)', 0, 1000, C.GUARD_DEFAULTS.maxEntryBps), maxTouchProb: numIn(riskPct, 'risk (percent)', 0, 100, C.GUARD_DEFAULTS.maxTouchProb * 100) / 100, afterHours: hours === true || /^(any|all|1|true|after)$/i.test(String(hours || '')), minFill: numIn(minFill, 'min fill (percent)', 1, 100, 100) / 100 } };
}
/**
 * The ticket: one position on Phoenix, on the book of this moment, with the guard's answer; the same position on Jupiter Perps when
 * that venue lists the market; and the two side by side over the days it is meant to be held. `raw` keeps the engine's unrounded quote
 * for the caller that goes on to build the order.
 */
export async function quoteFor(input, { raw = false } = {}) {
  const { market, ask, limits } = askOf(input); const { v, twin, nowMs } = await fresh(market); const q = C.quote(v, ask, limits); if (v.bookError && !v.book) q.reasons.unshift({ code: 'book', text: `Phoenix's order book could not be read: ${v.bookError}` }), q.ok = false;
  const jq = twin ? C.quote(twin, ask, limits) : null; const cmp = C.compare([q, jq].filter(Boolean), ask.days);
  const out = { live: true, at: Math.floor(nowMs / 1000), source: source(), market: { id: v.id, symbol: v.symbol, name: v.name, logo: v.logo, afterHours: v.afterHours, status: v.status, maxLeverage: v.maxLeverage }, bookAgeS: r(v.age.book, 1), funding: { usedBpsH: fin(v.fundingPerHour) ? r(v.fundingPerHour * C.BPS, 4) : null, nowBpsH: v.funding.now === null ? null : r(v.funding.now * C.BPS, 4), avg24hBpsH: v.funding.avg24h === null ? null : r(v.funding.avg24h * C.BPS, 4), basis: v.funding.avg24h !== null ? 'avg24h' : v.funding.last ? 'last' : v.funding.now !== null ? 'now' : null },
    phoenix: wire(q), jupiter: jq ? wire(jq) : null, compare: { best: cmp.best, saveUsd: r(cmp.saveUsd, 2), rows: cmp.rows.map(x => ({ venue: x.venue, ok: x.ok, inUsd: r(x.inUsd, 2), outUsd: r(x.outUsd, 2), carryUsd: r(x.carryUsd, 2), costUsd: r(x.costUsd, 2), costBps: r(x.costBps, 2) })) } };
  if (raw) Object.defineProperty(out, 'raw', { value: { q, v, twin, limits, ask }, enumerable: false }); return out;
}
/** What the desk reads and how fresh it is. Nothing here is secret: Basis has no key. */
export async function status() {
  const cfg = basisConfig(); const usage = PHX.phxUsage(); const j = jup; const now = _deps.now();
  return { ok: true, live: usage.families.stats ? !usage.families.stats.error : null, source: source(), refUsd: cfg.refUsd, sweep: cfg.sweep, lastBoard: last ? { agoS: Math.round((now - last.at) / 1000), markets: last.markets, units: { fee: last.units.fee, fundingNow: last.units.fundingNow, eightOverCurrent: r(last.units.eightOverCurrent, 3) } } : null,
    phoenix: { ...VENUES.phoenix, api: usage.base, calls: usage.calls, ok: usage.ok, errors: usage.errors, retried: usage.retried, throttled: usage.throttled, cacheHits: usage.cacheHits, staleServed: usage.staleServed, pausedS: usage.pausedS, families: usage.families, books: books.size, sigmas: [...sigmas.values()].filter(s => fin(s.sigma)).length },
    jupiter: { ...VENUES.jupiter, on: cfg.jupiter, markets: j.markets.length, agoS: j.at ? Math.round((now - j.at) / 1000) : null, error: j.error || '' } };
}
