// 📐 Basis, the arithmetic. Everything here is pure: no network, no clock of its own, no file. solana/basis.mjs gathers the facts (a
// venue's markets, its order book, its funding, its candles) and this file turns them into the numbers the desk shows and the decision
// the guarded open makes. tests/basis-core.test.mjs pins every formula: by hand, against Phoenix's own SDK, against a simulated walk.
//
// THE NUMBERS, in one place
//
//   mark, index       The mark is the venue's price for profit, loss and liquidation. The index is the spot price the venue reads from
//                     outside (its oracle). A perp is a bet on the index that never expires, so the two drift apart.
//   basis             mark / index − 1, in basis points. Positive: the perp is rich, longs are paying to be long.
//   funding           What longs pay shorts for one hour, as a fraction of the position (negative: shorts pay longs). Phoenix quotes
//                     an eight hour rate F and settles F / 8 every hour, in cash, per unit held. Here it is always PER HOUR.
//   borrow            What a position on a pool venue (Jupiter Perps) pays the pool per hour, whichever side it is on.
//   carry             What holding earns per day: a long earns −funding − borrow, a short +funding − borrow, times 24. Negative: it pays.
//   entry cost        On an order book: the half spread (best price against the mid), the impact (the book walked for the size, against
//                     the best price) and the taker fee, in bps of the notional. On a pool: the open fee and the price impact fee; the
//                     fill is at the oracle price, so there is no spread.
//   limit             The worst price the order may fill at: the entry cap minus the fee, away from the mid. It travels with the order
//                     and the venue's program holds it, so the cap is a promise and not a hope.
//   initial margin    notional / L, with L the most leverage the venue allows a position of that size (Phoenix: tiers, linear between
//                     their bounds, as its SDK computes it).
//   maintenance       initial margin × the venue's maintenance factor. Below it the position can be liquidated.
//   liquidation price The mark where collateral + profit and loss = maintenance. With C dollars of collateral behind q units entered
//                     at E and mr = maintenance factor / L:   long (E − C/q) / (1 − mr)      short (E + C/q) / (1 + mr)
//   distance          |ln(liquidation / mark)|, and the same in DAYS OF NORMAL MOVEMENT: divided by σ, the standard deviation of one
//                     day's log return over the last week of hourly closes.
//   touch chance      The chance the mark touches the liquidation price within T days if it keeps moving as it did: 2 Φ(−d / (σ √T)),
//                     a random walk with no drift, watched continuously (the reflection principle). Markets jump and trend: this is
//                     the mildest honest estimate, and the desk says so wherever it shows it.
//   break even        The move the position needs to pay for its way in, its way out and its carry over the days it is held.

export const BPS = 10_000;
const fin = v => typeof v === 'number' && Number.isFinite(v);
const pos = v => fin(v) && v > 0;
const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
const usdText = v => (!fin(v) ? '–' : Math.abs(v) >= 1000 ? `$${Math.round(v).toLocaleString('en-US')}` : `$${v.toFixed(2)}`);
const bpsNum = v => (!fin(v) ? '–' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
const pctNum = v => (!fin(v) ? '–' : v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v >= 0.1 ? v.toFixed(2) : 'under 0.1');
const pxText = v => (!fin(v) ? '–' : v >= 1000 ? `$${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : v >= 1 ? `$${v.toFixed(3)}` : `$${v.toPrecision(4)}`);

// ---------------------------------------------------------------- units: a venue's figures, read without guessing
/**
 * A venue can publish one figure as a fraction, as a percent or in basis points, and its own documents do not always agree (Phoenix's
 * API reference calls its taker fee a percent, its SDK a decimal). The figures decide: the unit under which their median lands inside
 * the band the venue is known to work in. Exactly one unit has to fit; with none, or two, the answer is '' and the desk shows no number
 * built on it. `units`: [{ unit, k }] with k the factor to the common scale; `band`: [low, high] on that scale.
 */
export function readUnit(values, units, [low, high]) {
  const v = (values || []).filter(x => fin(x) && x !== 0).map(Math.abs).sort((a, b) => a - b); if (!v.length) return { unit: '', k: null, median: null, n: 0, fits: [] };
  const median = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; const fits = units.filter(u => median * u.k >= low && median * u.k <= high);
  return fits.length === 1 ? { unit: fits[0].unit, k: fits[0].k, median, n: v.length, fits: [fits[0].unit] } : { unit: '', k: null, median, n: v.length, fits: fits.map(u => u.unit) };
}
/**
 * A risk factor in basis points of the initial margin. Phoenix sends a percent (50.0) and, beside it, the same in bps (5000); the bps
 * twin wins when it is there. A maintenance factor lives between a tenth and the whole of the initial margin, and the three ways of
 * writing that range do not overlap (0.1 to 1, 10 to 100, 1000 to 10000), so the reading cannot be mistaken; anything else is null.
 */
export function factorBps(value, bps) {
  const ok = b => (fin(b) && b >= 1000 && b <= BPS ? Math.round(b) : null); if (fin(bps) && ok(bps) !== null) return ok(bps); if (!pos(value)) return null;
  return value <= 1 ? ok(value * BPS) : value <= 100 ? ok(value * 100) : ok(value);
}

// ---------------------------------------------------------------- the order book
const levelsOf = (raw, rising) => (Array.isArray(raw) ? raw : []).map(l => (Array.isArray(l) ? [num(l[0]), num(l[1])] : [num(l?.price), num(l?.size)])).filter(l => pos(l[0]) && pos(l[1])).sort((a, b) => (rising ? a[0] - b[0] : b[0] - a[0]));
/** The taker's side of a position's way in: a long buys, a short sells. */
export const takerSide = side => (side === 'long' || side === 'buy' ? 'buy' : 'sell');
/** The levels a taker meets, best first: a buy lifts the asks from the lowest up, a sell hits the bids from the highest down. Levels are [price, size in base units]. */
export const bookSide = (book, taker) => levelsOf(taker === 'buy' ? book?.asks : book?.bids, taker === 'buy');
/** Best bid, best ask and the mid between them. The mid is computed from the same reading as the walk, never taken from another one. */
export function bookTop(book) { const ask = bookSide(book, 'buy')[0]?.[0] ?? null, bid = bookSide(book, 'sell')[0]?.[0] ?? null; const mid = pos(ask) && pos(bid) ? (ask + bid) / 2 : null; return { bid, ask, mid, spreadBps: mid ? (ask - bid) / mid * BPS : null, crossed: mid ? bid >= ask : false }; }
/**
 * A taker's fill, level by level. `levels` best first; ask for `base` units, or for `usd` of notional spent or received; `limit` ends the
 * walk at a price (a buy takes nothing above it, a sell nothing below it).
 * Answers what filled: { base, usd, avg, best, worst, levels, full }. `full` is false when the levels inside the limit ran out first.
 */
export function walkBook(levels, { base = null, usd = null, limit = null, side = 'buy' } = {}) {
  const wantBase = pos(base) ? base : null, wantUsd = wantBase === null && pos(usd) ? usd : null; let gotBase = 0, gotUsd = 0, used = 0, worst = null;
  if (wantBase === null && wantUsd === null) return { base: 0, usd: 0, avg: null, best: levels?.[0]?.[0] ?? null, worst: null, levels: 0, full: false };
  for (const [px, size] of levels || []) {
    if (pos(limit) && (side === 'buy' ? px > limit * (1 + 1e-12) : px < limit * (1 - 1e-12))) break;
    const left = wantBase !== null ? wantBase - gotBase : (wantUsd - gotUsd) / px; if (left <= (wantBase !== null ? wantBase : wantUsd / px) * 1e-12) break;
    const take = Math.min(size, left); gotBase += take; gotUsd += take * px; used += 1; worst = px;
  }
  const full = wantBase !== null ? gotBase >= wantBase * (1 - 1e-9) : gotUsd >= wantUsd * (1 - 1e-9);
  return { base: gotBase, usd: gotUsd, avg: gotBase > 0 ? gotUsd / gotBase : null, best: levels?.[0]?.[0] ?? null, worst, levels: used, full };
}
/** Whole lots of a size: a venue trades in lots of 10^−decimals units, and an order is never rounded up. */
export const baseToLots = (base, decimals) => (pos(base) && fin(decimals) ? Math.floor(base * 10 ** decimals + 1e-9) : 0);
/**
 * What taking `usd` of notional costs on an order book right now, against its mid, in basis points of that notional:
 *   halfSpreadBps  the best price against the mid: what the first unit costs
 *   impactBps      the average fill against the best price: what the size adds
 *   feeBps         the venue's taker fee, charged on what matched
 *   totalBps       the three together, and totalUsd the same in dollars
 * The size is `usd / mid` units, cut to whole lots when `lotDecimals` is given. With `slipCapBps`, `limit` says what an order held to
 * that many bps past the mid would do on this book: its price, how much of the size fills inside it (`fitsUsd`, `fitsAll`) and how
 * much the book holds there at all (`roomUsd`). null when there is no size, no mid or no level to take.
 */
export function bookCost(book, taker, usd, { takerBps = 0, slipCapBps = null, lotDecimals = null } = {}) {
  const levels = bookSide(book, taker); const { mid } = bookTop(book); if (!pos(usd) || !mid || !levels.length) return null;
  const sign = taker === 'buy' ? 1 : -1; const base = fin(lotDecimals) ? baseToLots(usd / mid, lotDecimals) / 10 ** lotDecimals : usd / mid; if (!(base > 0)) return null;
  const w = walkBook(levels, { base, side: taker }); const past = px => sign * (px / mid - 1) * BPS; const best = levels[0][0];
  const out = { taker, usd: base * mid, base, mid, best, avg: w.avg, worst: w.worst, halfSpreadBps: past(best), impactBps: past(w.avg) - past(best), slipBps: past(w.avg), feeBps: takerBps * w.avg / mid, levels: w.levels, full: w.full, filledUsd: w.base * mid, sideUsd: levels.reduce((s, l) => s + l[0] * l[1], 0) };
  out.totalBps = out.slipBps + out.feeBps; out.totalUsd = out.usd * out.totalBps / BPS; out.feeUsd = out.usd * out.feeBps / BPS;
  if (fin(slipCapBps)) { const price = mid * (1 + sign * slipCapBps / BPS); const f = walkBook(levels, { base, side: taker, limit: price }); const room = levels.filter(l => (taker === 'buy' ? l[0] <= price * (1 + 1e-12) : l[0] >= price * (1 - 1e-12))).reduce((s, l) => s + l[1], 0); out.limit = { bps: slipCapBps, price, fitsUsd: f.base * mid, fitsAll: f.full, avg: f.avg, roomUsd: room * mid }; }
  return out;
}
/**
 * The same on a pool venue. The fill is at the oracle price; the venue charges its fee and a price impact fee that grows with the size
 * (Jupiter Perps: size / the market's impact scalar, in whole basis points, rounded up as its program does).
 */
export function poolCost(usd, { feeBps = 0, impactScalarUsd = null, wholeBps = false } = {}) {
  if (!pos(usd)) return null; const raw = pos(impactScalarUsd) ? usd / impactScalarUsd * BPS : 0; const impactBps = wholeBps ? Math.ceil(raw - 1e-9) : raw; const totalBps = feeBps + impactBps;
  return { usd, halfSpreadBps: 0, impactBps, slipBps: 0, feeBps, totalBps, totalUsd: usd * totalBps / BPS, feeUsd: usd * totalBps / BPS, full: true };
}

// ---------------------------------------------------------------- basis, funding, carry
/** The perp against its index, in basis points. Positive: the perp is rich. */
export const basisBps = (mark, index) => (pos(mark) && pos(index) ? (mark / index - 1) * BPS : null);
/**
 * A market's settled funding, summed up. `points`: [{ t (unix seconds), perHour }] with perHour what longs paid shorts for an hour of
 * that interval, as a fraction of the position. Averages need three quarters of their window covered, else null: a market listed
 * yesterday has no week. `streakH` is how long funding has kept the sign it has now, the thing a carry trade lives on.
 */
export function fundingStats(points, { nowS, intervalS = 3600, minCover = 0.75 } = {}) {
  const p = (points || []).filter(x => fin(x?.t) && fin(x?.perHour) && (!fin(nowS) || x.t <= nowS + 60)).sort((a, b) => a.t - b.t); const last = p[p.length - 1] || null; const H = intervalS / 3600;
  const over = hours => { if (!last || !fin(nowS)) return null; const w = p.filter(x => x.t > nowS - hours * 3600); return w.length * H / hours >= minCover ? w.reduce((s, x) => s + x.perHour, 0) / w.length : null; };
  let streak = 0; const sign = last ? Math.sign(last.perHour) : 0; if (sign !== 0) for (let i = p.length - 1; i >= 0 && Math.sign(p[i].perHour) === sign; i -= 1) streak += 1;
  const week = fin(nowS) ? p.filter(x => x.t > nowS - 168 * 3600) : p;
  return { n: p.length, last: last ? { t: last.t, perHour: last.perHour } : null, avg24h: over(24), avg3d: over(72), avg7d: over(168), sign, streakH: streak * H, positiveShare: week.length ? week.filter(x => x.perHour > 0).length / week.length : null, ageS: last && fin(nowS) ? nowS - last.t : null };
}
/** What holding `usd` of a position earns per day (negative: it pays). Funding moves between the sides; borrow is paid by both. */
export function carry({ side, usd, fundingPerHour = 0, borrowPerHour = 0 } = {}) {
  if (!pos(usd)) return null; const f = (fin(fundingPerHour) ? fundingPerHour : 0) * (side === 'long' ? -1 : 1), b = pos(borrowPerHour) ? borrowPerHour : 0; const perHour = f - b;
  return { perHour, perDayBps: perHour * 24 * BPS, perDayUsd: usd * perHour * 24, annualPct: perHour * 8760 * 100, fundingPerDayBps: f * 24 * BPS, borrowPerDayBps: -b * 24 * BPS };
}

// ---------------------------------------------------------------- margin and the liquidation price
/**
 * The most leverage a venue allows a position of `base` units. `tiers`: [{ maxLeverage, maxBase }]. Inside the first tier it is that
 * tier's leverage; between two bounds it runs in a straight line from one tier's leverage to the next and is cut to a whole number;
 * past the last bound it is 1. This is Phoenix's own rule (getLeverageConstant in its SDK), size for size.
 */
export function tierLeverage(tiers, base) {
  const t = (tiers || []).filter(x => pos(x?.maxLeverage) && pos(x?.maxBase)).sort((a, b) => a.maxBase - b.maxBase); if (!t.length || !pos(base)) return null;
  for (let i = 0; i < t.length; i += 1) if (base <= t[i].maxBase) { if (i === 0) return t[0].maxLeverage; const a = t[i - 1], b = t[i]; if (a.maxBase === b.maxBase || a.maxLeverage === b.maxLeverage) return a.maxLeverage; return Math.trunc(a.maxLeverage + Math.min(Math.max((base - a.maxBase) / (b.maxBase - a.maxBase), 0), 1) * (b.maxLeverage - a.maxLeverage)); }
  return 1;
}
/**
 * The same tiers as a reader should see them. Phoenix pads its list to a fixed length with tiers of 1x one lot apart (SOL, live:
 * 25x up to 321,646.84, then three rows of 1x at 321,646.85, .86 and .87): a run of tiers at one leverage is one row, the widest,
 * and a last row of 1x says nothing the rule does not (past the last bound it is 1x anyway), so it is dropped. Never used to size.
 */
export function tierRows(tiers) {
  const t = (tiers || []).filter(x => pos(x?.maxLeverage) && pos(x?.maxBase)).sort((a, b) => a.maxBase - b.maxBase); const rows = t.filter((x, i) => i === t.length - 1 || t[i + 1].maxLeverage !== x.maxLeverage);
  while (rows.length > 1 && rows[rows.length - 1].maxLeverage <= 1) rows.pop();
  return rows;
}
/** Initial and maintenance margin of a position: notional / L, and that times the maintenance factor. `maintRatio` is the maintenance margin per dollar of notional. */
export function marginOf({ usd, base, tiers, maintBps } = {}) { const L = tierLeverage(tiers, base); if (!L || !pos(usd)) return null; const f = pos(maintBps) ? maintBps / BPS : null; return { maxLeverage: L, initialUsd: usd / L, maintRatio: f === null ? null : f / L, maintenanceUsd: f === null ? null : usd / L * f }; }
/**
 * The mark at which a position alone in its account is liquidated: collateral + q (P − E) = mr |q| P, solved for P. This is the
 * equation of Phoenix's margin documents and of calculateLiquidationPriceUsd in its SDK, which the tests hold this against.
 * 0 for a long that is paid for in full (no price takes it); null when a figure is missing.
 */
export function liqPrice({ side, entry, base, collateralUsd, maintRatio } = {}) {
  if (!pos(entry) || !pos(base) || !fin(collateralUsd) || !fin(maintRatio) || maintRatio < 0 || maintRatio >= 1) return null; const perUnit = collateralUsd / base;
  const p = side === 'long' ? (entry - perUnit) / (1 - maintRatio) : (entry + perUnit) / (1 + maintRatio); return p > 0 ? p : 0;
}
/**
 * The same on a pool venue that counts its margin in dollars of the size at entry (Jupiter Perps): the position goes when its loss
 * reaches the collateral less the maintenance (size / the protocol's own top leverage) and the fee to close.
 */
export function liqPricePool({ side, entry, leverage, maintRatio = 0, closeFeeRatio = 0 } = {}) { if (!pos(entry) || !pos(leverage)) return null; const room = 1 / leverage - maintRatio - closeFeeRatio; return Math.max(0, side === 'long' ? entry * (1 - room) : entry * (1 + room)); }

// ---------------------------------------------------------------- movement, and the chance of touching a price
/**
 * σ of one day's log return, from closes with their times: [{ t (unix seconds), close }]. Squared returns are summed against the time
 * they took, so a missing candle stretches its neighbour instead of counting as a quiet hour. No mean is taken out: over a week the
 * drift of an hourly series is noise, and removing it only flatters the estimate. null under `min` returns.
 */
export function sigmaDaily(points, { min = 24 } = {}) {
  const p = (points || []).filter(x => fin(x?.t) && pos(x?.close)).sort((a, b) => a.t - b.t); let sq = 0, dt = 0, n = 0;
  for (let i = 1; i < p.length; i += 1) { const d = p[i].t - p[i - 1].t; if (d <= 0) continue; const r = Math.log(p[i].close / p[i - 1].close); sq += r * r; dt += d; n += 1; }
  return n >= min && dt > 0 ? Math.sqrt(sq / dt * 86_400) : null;
}
/** Φ, the standard normal distribution (Zelen and Severo's polynomial, Abramowitz and Stegun 26.2.17: within 7.5e-8 everywhere). */
export function normCdf(x) {
  if (!fin(x)) return x > 0 ? 1 : 0; const z = Math.abs(x), t = 1 / (1 + 0.2316419 * z);
  const tail = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - tail : tail;
}
/** Φ⁻¹ (Acklam's rational approximation, within 1.2e-9 relative). The tests hold it against Φ above. */
export function normInv(p) {
  if (!fin(p) || p <= 0 || p >= 1) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN; const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00], b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01], c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00], d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const tail = q => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p))); if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p))); const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
/**
 * The other way round: how many days of normal movement a liquidation price has to be away for the chance of touching it within `days`
 * to stay at `maxTouchProb`. The guard's risk limit as a distance: the line the ticket draws on its ruler. 0 when any chance is accepted.
 */
export function minSigmas(maxTouchProb, days) { if (!pos(days) || !fin(maxTouchProb)) return null; if (maxTouchProb >= 1) return 0; if (maxTouchProb <= 0) return null; return normInv(1 - maxTouchProb / 2) * Math.sqrt(days); }
/** The chance a driftless walk with daily deviation σ touches a level `dist` away (in log price) within `days`: 2 Φ(−dist / (σ √days)). */
export function touchProb(dist, sigmaDay, days) { if (!fin(dist) || !pos(sigmaDay) || !pos(days)) return null; return dist <= 0 ? 1 : Math.min(1, 2 * normCdf(-dist / (sigmaDay * Math.sqrt(days)))); }
/**
 * How far a liquidation price is from the mark: in percent, in days of normal movement, and as the chance of being touched within the
 * horizon. `safe` when no price can take the position (a long paid for in full). A price already behind the mark is distance 0.
 */
export function liqRisk({ side, mark, liq, sigmaDay, days } = {}) {
  if (!pos(mark) || !fin(liq)) return null; if (side === 'long' && liq <= 0) return { price: 0, dist: null, distPct: null, sigmas: null, touchProb: 0, safe: true };
  const gone = side === 'long' ? liq >= mark : liq <= mark; const dist = gone ? 0 : Math.abs(Math.log(liq / mark));
  return { price: liq, dist, distPct: gone ? 0 : Math.abs(liq / mark - 1) * 100, sigmas: pos(sigmaDay) ? dist / sigmaDay : null, touchProb: touchProb(dist, sigmaDay, days), safe: false };
}

// ---------------------------------------------------------------- prices as the venue's program counts them
/** One tick in dollars. Phoenix states a tick in quote lots (millionths of a dollar) per base lot, and a base lot is 10^−decimals units. */
export const tickUsd = m => (pos(m?.tickSize) && fin(m?.lotDecimals) ? m.tickSize * 10 ** m.lotDecimals / 1e6 : null);
/** A price in ticks, rounded the way that keeps a promise: a buy's limit `down` (never above the cap), a sell's limit `up`. */
export function priceToTicks(price, m, toward = 'down') { const t = tickUsd(m); if (!pos(price) || !t) return null; const x = price / t; return Math.max(1, toward === 'down' ? Math.floor(x + 1e-9) : Math.ceil(x - 1e-9)); }
export const ticksToPrice = (ticks, m) => (pos(ticks) && tickUsd(m) ? ticks * tickUsd(m) : null);

// ---------------------------------------------------------------- the ticket and the guard
export const GUARD_DEFAULTS = Object.freeze({ maxEntryBps: 15, maxTouchProb: 0.05, days: 7, afterHours: false, minFill: 1, maxBookAgeS: 15, maxStatsAgeS: 120, minUsd: 10 });
const VENUE_NAMES = { phoenix: 'Phoenix', jupiter: 'Jupiter Perps' };
/**
 * One position, before it exists: what it costs to get in and out, what it earns or pays while it is held, where it is liquidated, how
 * likely that is, what move it needs to come out even, and whether the guard lets it through.
 * `m` is a venue's market as solana/basis.mjs normalises it:
 *   { venue, symbol, kind: 'book' | 'pool', status, afterHours, mark, index, sigmaDay, fundingPerHour (the rate used to look ahead),
 *     age: { book, stats } in seconds,
 *     book venues:  book { bids, asks }, takerBps, tiers [{ maxLeverage, maxBase }], maintBps, tickSize, lotDecimals, oiBase, oiCapBase
 *     pool venues:  openBps, closeBps, impactScalarUsd, borrowPerHour { long, short }, maxLeverage, maintRatio, wholeBps }
 * `ask`: { side: 'long' | 'short', usd (the notional), leverage, days (how long it is meant to be held) }.
 * `limits`: { maxEntryBps (the most the way in may cost, fee included), maxTouchProb (the most chance of liquidation accepted over the
 * days), afterHours (trade a real-world market while its exchange is closed), minFill (the share that has to fill, 1 = all or nothing) }.
 * The guard never guesses: without a fresh book, a known fee, a known maintenance margin and a measured σ the answer is no, with the
 * reason. `ok` only when `reasons` is empty, and then `order` carries what goes on chain: lots, the limit in ticks (`limitAt`: the same as a price on the tick grid), the least to fill.
 */
export function quote(m, { side = 'long', usd = 0, leverage = 1, days = GUARD_DEFAULTS.days } = {}, limits = {}) {
  const L = { ...GUARD_DEFAULTS, ...limits }; const reasons = []; const no = (code, text, extra = {}) => reasons.push({ code, text, ...extra });
  if (!m) { no('unknown', 'This market is not on the board.'); return { ok: false, reasons, limits: L }; }
  const venue = VENUE_NAMES[m.venue] || m.venue; const taker = takerSide(side), back = taker === 'buy' ? 'sell' : 'buy'; const book = m.kind !== 'pool';
  const out = { ok: false, venue: m.venue, symbol: m.symbol, kind: m.kind || 'book', side, usd, leverage, days, limits: L, mark: m.mark ?? null, index: m.index ?? null, basisBps: basisBps(m.mark, m.index), sigmaDay: m.sigmaDay ?? null, reasons };
  if (m.status && m.status !== 'active') no('status', `${m.symbol} is ${m.status} on ${venue}: it takes no new position now.`);
  if (m.afterHours && !L.afterHours) no('hours', `The market behind ${m.symbol} is closed. Its index is the last known price and fills are held inside a band; allow after hours to trade it now.`);
  if (book && fin(m.age?.book) && m.age.book > L.maxBookAgeS) no('stale', `The order book is ${Math.round(m.age.book)} seconds old. The desk does not promise a price on an old book.`);
  if (fin(m.age?.stats) && m.age.stats > L.maxStatsAgeS) no('stale', `The mark price is ${Math.round(m.age.stats)} seconds old.`);
  if (!pos(usd) || usd < L.minUsd) no('size', `The smallest position here is ${usdText(L.minUsd)}.`);
  if (!pos(leverage)) no('leverage', 'Leverage has to be a positive number.');
  if (reasons.some(r => r.code === 'size' || r.code === 'leverage')) return out;
  const collateralUsd = usd / leverage; let entry, exit, margin = null, liq = null, slipCap = null;
  if (book) {
    if (!fin(m.takerBps)) no('fee', `${venue}'s fee could not be read, so no cost can be promised.`);
    slipCap = fin(m.takerBps) ? L.maxEntryBps - m.takerBps : null;
    entry = bookCost(m.book, taker, usd, { takerBps: m.takerBps || 0, slipCapBps: slipCap, lotDecimals: m.lotDecimals }); exit = bookCost(m.book, back, usd, { takerBps: m.takerBps || 0, lotDecimals: m.lotDecimals });
    if (!entry) no('book', bookSide(m.book, taker).length ? `This size is under one lot of ${m.symbol}.` : `The order book has no ${taker === 'buy' ? 'asks' : 'bids'} to take right now.`);
    else if (slipCap !== null && slipCap <= 0) no('entry', `${venue}'s fee alone is ${bpsNum(m.takerBps)} bps: nothing fits under a limit of ${bpsNum(L.maxEntryBps)} bps.`, { costBps: entry.totalBps, capBps: L.maxEntryBps });
    else if (slipCap !== null && !entry.limit.fitsAll) no('entry', `${usdText(entry.limit.fitsUsd)} of this ${usdText(entry.usd)} fills inside your limit of ${bpsNum(L.maxEntryBps)} bps (${bpsNum(m.takerBps)} fee, ${bpsNum(slipCap)} of price). ${entry.full ? `All of it would cost ${bpsNum(entry.totalBps)} bps.` : 'The book does not hold the whole size at any price.'}`, { costBps: entry.full ? entry.totalBps : null, capBps: L.maxEntryBps, fitsUsd: entry.limit.fitsUsd });
    if (entry) { margin = marginOf({ usd: entry.base * (m.mark || entry.mid), base: entry.base, tiers: m.tiers, maintBps: m.maintBps });
      if (!margin) no('margin', `${venue}'s leverage tiers could not be read.`); else { if (leverage > margin.maxLeverage) no('leverage', `At this size ${venue} allows ${margin.maxLeverage}x at most. You asked for ${Number(leverage.toFixed(2))}x.`, { max: margin.maxLeverage }); if (margin.maintRatio === null) no('margin', `${venue}'s maintenance margin could not be read, so no liquidation price can be promised.`); else liq = liqPrice({ side, entry: entry.avg, base: entry.base, collateralUsd: collateralUsd - entry.feeUsd, maintRatio: margin.maintRatio }); }
      if (pos(m.oiCapBase) && fin(m.oiBase) && m.oiBase + entry.base > m.oiCapBase) no('cap', `${m.symbol} is at its open interest cap on ${venue}: ${Number((m.oiCapBase - m.oiBase).toPrecision(4))} ${m.symbol} of room is left.`); }
  } else {
    entry = poolCost(usd, { feeBps: m.openBps || 0, impactScalarUsd: m.impactScalarUsd, wholeBps: m.wholeBps }); exit = poolCost(usd, { feeBps: m.closeBps || 0, impactScalarUsd: m.impactScalarUsd, wholeBps: m.wholeBps }); if (entry && pos(m.mark)) { entry.base = usd / m.mark; entry.avg = m.mark; entry.mid = m.mark; }
    if (!pos(m.mark)) no('book', `${venue} has no price for ${m.symbol} right now.`);
    if (entry.totalBps > L.maxEntryBps) no('entry', `Opening this costs ${bpsNum(entry.totalBps)} bps on ${venue} (${bpsNum(entry.feeBps)} fee, ${bpsNum(entry.impactBps)} for the size). Your limit is ${bpsNum(L.maxEntryBps)} bps.`, { costBps: entry.totalBps, capBps: L.maxEntryBps });
    if (pos(m.maxLeverage) && leverage > m.maxLeverage) no('leverage', `${venue} allows ${m.maxLeverage}x at most here. You asked for ${Number(leverage.toFixed(2))}x.`, { max: m.maxLeverage });
    if (pos(m.availableUsd?.[side]) && usd > m.availableUsd[side]) no('cap', `${venue}'s pool has ${usdText(m.availableUsd[side])} left for ${side}s of ${m.symbol}.`);
    margin = { maxLeverage: m.maxLeverage ?? null, initialUsd: collateralUsd, maintRatio: m.maintRatio ?? null, maintenanceUsd: fin(m.maintRatio) ? usd * m.maintRatio : null };
    if (pos(m.mark)) liq = liqPricePool({ side, entry: m.mark, leverage, maintRatio: m.maintRatio || 0, closeFeeRatio: (exit?.totalBps || 0) / BPS });
  }
  const hold = carry({ side, usd, fundingPerHour: book ? m.fundingPerHour : 0, borrowPerHour: book ? 0 : m.borrowPerHour?.[side] }); const carryKnown = book ? fin(m.fundingPerHour) : fin(m.borrowPerHour?.[side]);
  // The carry a position pays comes out of its collateral, so the liquidation price walks toward the mark while it is held. What it earns is not counted as safety.
  let liqAfter = liq; if (liq !== null && hold && hold.perDayUsd < 0 && entry) liqAfter = book ? liqPrice({ side, entry: entry.avg, base: entry.base, collateralUsd: collateralUsd - entry.feeUsd + hold.perDayUsd * days, maintRatio: margin.maintRatio }) : liqPricePool({ side, entry: m.mark, leverage: usd / Math.max(1e-9, collateralUsd + hold.perDayUsd * days), maintRatio: m.maintRatio || 0, closeFeeRatio: (exit?.totalBps || 0) / BPS });
  const risk = liq === null ? null : liqRisk({ side, mark: m.mark, liq, sigmaDay: m.sigmaDay, days }); const riskAfter = liqAfter === null ? null : liqRisk({ side, mark: m.mark, liq: liqAfter, sigmaDay: m.sigmaDay, days });
  if (riskAfter && !riskAfter.safe) {
    if (riskAfter.touchProb === null) { if (L.maxTouchProb < 1) no('sigma', `There is not enough price history to measure how ${m.symbol} moves, so the chance of liquidation is unknown.`); }
    else if (riskAfter.touchProb > L.maxTouchProb) no('liq', `Liquidation at ${pxText(riskAfter.price)}: ${Number(riskAfter.sigmas.toFixed(1))} days of normal movement away, about a ${pctNum(riskAfter.touchProb * 100)}% chance of being touched within ${days} ${days === 1 ? 'day' : 'days'}. Your limit is ${pctNum(L.maxTouchProb * 100)}%.`, { prob: riskAfter.touchProb, cap: L.maxTouchProb, sigmas: riskAfter.sigmas });
  }
  const evenBps = entry && exit && hold ? entry.totalBps + exit.totalBps - hold.perDayBps * days : null;
  Object.assign(out, { collateralUsd, base: entry?.base ?? null, entry: entry || null, exit: exit || null, slipCapBps: slipCap, carry: hold ? { ...hold, known: carryKnown, overDaysUsd: hold.perDayUsd * days } : null, margin, liq: risk, liqAfter: riskAfter,
    breakEven: evenBps === null ? null : { bps: evenBps, price: pos(m.mark) ? m.mark * (1 + (side === 'long' ? 1 : -1) * evenBps / BPS) : null, usd: usd * evenBps / BPS } });
  out.ok = reasons.length === 0;
  if (out.ok && book) { const lots = baseToLots(entry.base, m.lotDecimals); const limitTicks = priceToTicks(entry.limit.price, m, taker === 'buy' ? 'down' : 'up'); out.order = { taker, base: entry.base, lots, limitPrice: entry.limit.price, limitTicks, limitAt: ticksToPrice(limitTicks, m), minLots: Math.max(1, Math.ceil(lots * Math.min(1, Math.max(0, L.minFill)) - 1e-9)), collateralUsd }; if (!out.order.limitTicks || lots < 1) { out.ok = false; no('book', `${venue}'s tick and lot sizes could not be read, so the limit cannot be written into the order.`); delete out.order; } }
  return out;
}
/**
 * The same position on several venues, cheapest first: the way in, the way out and the carry over the days, in dollars. A venue whose
 * guard said no still shows its cost when it has one, marked `ok: false`; one without a cost is left out.
 */
export function compare(quotes, days) {
  const rows = (quotes || []).filter(q => q?.entry && q?.exit && q?.carry).map(q => { const costUsd = q.entry.totalUsd + q.exit.totalUsd - q.carry.perDayUsd * days; return { venue: q.venue, ok: q.ok, inUsd: q.entry.totalUsd, outUsd: q.exit.totalUsd, carryUsd: q.carry.perDayUsd * days, costUsd, costBps: costUsd / q.usd * BPS }; }).sort((a, b) => a.costUsd - b.costUsd);
  return { rows, best: rows[0]?.venue ?? null, saveUsd: rows.length > 1 ? rows[1].costUsd - rows[0].costUsd : null };
}

// ---------------------------------------------------------------- the carry trade: spot held, the same amount short, paid by funding
//   A pot of P dollars at leverage L holds S = P × L / (L + 1) of the asset itself and keeps C = P / (L + 1) as the collateral of a
//   short of the same S on the perp. What the asset does to one leg it undoes on the other, so the pot is worth P whatever the price;
//   what is left is funding: every hour longs pay shorts, the short leg is paid S × rate, and when shorts pay longs it pays instead.
//   So the trade is worth holding only while funding pays the short, and the module's whole policy is when to be in it:
//     in       when the average funding of the last `lookbackH` settled hours is worth at least `openBpsDay` a day to the short
//     out      when that average falls to `closeBpsDay` or under (0: the moment the short stops being paid on average)
//     re-cut   when the price has moved `rebalancePct` from where the legs were last cut: both legs are cut back to S and C at the
//              new price, which keeps the short's liquidation price as far away as it was on the first day
//   Getting in, out and re-cut costs the perp's taker cost and the spot swap's cost on what is moved. Nothing here predicts funding.
export const CARRY_DEFAULTS = Object.freeze({ leverage: 2, lookbackH: 24, openBpsDay: 1, closeBpsDay: 0, rebalancePct: 10, minPoints: 12 });
/** How a pot is cut between the two legs. `yieldShare`: the part of the pot that earns funding. */
export function carrySplit(potUsd, leverage = CARRY_DEFAULTS.leverage) { if (!pos(potUsd) || !pos(leverage)) return null; const spotUsd = potUsd * leverage / (leverage + 1); return { potUsd, leverage, spotUsd, shortUsd: spotUsd, collateralUsd: potUsd - spotUsd, yieldShare: leverage / (leverage + 1) }; }
/** The average funding of the hours before index `i`, per hour, over `lookbackH` hours; null with fewer than `minPoints` of them. */
const trailing = (points, i, lookbackH, minPoints) => { const from = Math.max(0, i - lookbackH); const n = i - from; if (n < Math.min(minPoints, lookbackH)) return null; let s = 0; for (let k = from; k < i; k += 1) s += points[k].perHour; return s / n; };
/**
 * What the module does this hour. `avgPerHour`: the trailing average funding (null: not enough settled hours yet); `open`: whether the
 * legs are on; `moved`: how far the price is from where the legs were last cut, as a fraction. Answers { action, code, text }:
 * open | hold | rebalance | unwind | wait.
 */
export function carryDecide({ open = false, avgPerHour = null, moved = 0 } = {}, cfg = {}) {
  const c = { ...CARRY_DEFAULTS, ...cfg }; const day = avgPerHour === null ? null : avgPerHour * 24 * BPS; const say = (action, code, text) => ({ action, code, text, fundingBpsDay: day });
  if (day === null) return say(open ? 'hold' : 'wait', 'history', open ? 'Too few settled hours to judge funding: the legs stay as they are.' : 'Too few settled hours of funding to judge this market yet.');
  if (open) { if (day <= c.closeBpsDay) return say('unwind', 'turned', `Funding has paid the short ${bpsNum(day)} bps a day on average over the last ${c.lookbackH} hours: at or under the bar of ${bpsNum(c.closeBpsDay)}. The legs come off.`); if (Math.abs(moved) * 100 >= c.rebalancePct) return say('rebalance', 'moved', `The price has moved ${pctNum(Math.abs(moved) * 100)}% since the legs were cut: both are cut again at the new price.`); return say('hold', 'paying', `Funding pays the short ${bpsNum(day)} bps a day on average: the legs stay on.`); }
  return day >= c.openBpsDay ? say('open', 'paying', `Funding has paid the short ${bpsNum(day)} bps a day on average over the last ${c.lookbackH} hours: over the bar of ${bpsNum(c.openBpsDay)}. The legs go on.`) : say('wait', day <= 0 ? 'against' : 'low', day <= 0 ? `Shorts are paying longs (${bpsNum(day)} bps a day on average): there is no carry to collect. The pot waits.` : `Funding pays the short ${bpsNum(day)} bps a day on average: under the bar of ${bpsNum(c.openBpsDay)}. The pot waits.`);
}
/**
 * The module's policy run over settled history, hour by hour: what it would have collected, paid and done. `points`: fundingPoints
 * oldest first ([{ t, perHour }]); `closes`: [{ t, close }] (the price each hour; without them the price is taken as still and no
 * re-cut can happen); `costs`: { perpBps, spotBps } on what is moved, each way; `maintRatio`: the short's maintenance margin per dollar.
 * Decisions use only hours already settled when they are made. Answers the totals, the closest the short came to liquidation, the
 * events, and `now`: what the policy says at the end of the history.
 */
export function carryReplay(points, closes, { potUsd, leverage = CARRY_DEFAULTS.leverage, costs = {}, maintRatio = 0.02, cfg = {} } = {}) {
  const c = { ...CARRY_DEFAULTS, ...cfg }; const split = carrySplit(potUsd, leverage); const p = (points || []).filter(x => fin(x?.t) && fin(x?.perHour)).sort((a, b) => a.t - b.t); if (!split || !p.length) return null;
  const px = (closes || []).filter(x => fin(x?.t) && pos(x?.close)).sort((a, b) => a.t - b.t); let k = 0; const priceAt = t => { while (k + 1 < px.length && px[k + 1].t <= t) k += 1; return px.length ? px[k].close : 1; };
  const moveBps = (costs.perpBps || 0) + (costs.spotBps || 0); let open = false, units = 0, cutPx = 0, fundingUsd = 0, costsUsd = 0, hoursIn = 0, opens = 0, unwinds = 0, rebalances = 0, worst = null; const events = [];
  const cut = (price, t, type, text) => { const moved = open ? Math.abs(units * price - split.shortUsd) : split.shortUsd; const cost = moved * moveBps / BPS; costsUsd += cost; units = split.shortUsd / price; cutPx = price; open = true; events.push({ t, type, price, costUsd: cost, text }); };
  for (let i = 0; i < p.length; i += 1) {
    const price = priceAt(p[i].t); const d = carryDecide({ open, avgPerHour: trailing(p, i, c.lookbackH, c.minPoints), moved: open ? price / cutPx - 1 : 0 }, c);
    if (d.action === 'open') { cut(price, p[i].t, 'open', d.text); opens += 1; } else if (d.action === 'rebalance') { cut(price, p[i].t, 'rebalance', d.text); rebalances += 1; }
    else if (d.action === 'unwind') { const cost = units * price * moveBps / BPS; costsUsd += cost; open = false; unwinds += 1; events.push({ t: p[i].t, type: 'unwind', price, costUsd: cost, text: d.text }); units = 0; }
    if (open) { hoursIn += 1; fundingUsd += units * price * p[i].perHour; const equity = split.collateralUsd - units * (price - cutPx); const room = equity / (units * price) - maintRatio; if (worst === null || room < worst) worst = room; }
  }
  const last = p.length; const now = carryDecide({ open, avgPerHour: trailing(p, last, c.lookbackH, c.minPoints), moved: open && px.length ? px.at(-1).close / cutPx - 1 : 0 }, c); const hours = p.length; const netUsd = fundingUsd - costsUsd;
  return { split, hours, hoursIn, opens, unwinds, rebalances, fundingUsd, costsUsd, netUsd, netBps: netUsd / potUsd * BPS, annualPct: hours ? netUsd / potUsd * 8760 / hours * 100 : null, worstRoom: worst, liquidated: worst !== null && worst <= 0, open, events, now };
}
