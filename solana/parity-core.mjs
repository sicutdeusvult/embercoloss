// ⚖️ Parity, the arithmetic. Everything here is pure: no network, no clock of its own, no file. solana/parity.mjs gathers the facts
// (Coingecko's pools, the share's price, the token's multiplier on chain) and this file turns them into the numbers the desk shows and
// the decisions the guarded buy and the Discount Window make. tests/parity-core.test.mjs pins every formula with hand-worked cases.
//
// THE NUMBERS, in one place
//
//   multiplier m      A tokenized stock on Solana is a Token-2022 mint with the Scaled UI Amount extension: one raw token stands for
//                     m shares, and the issuer raises m when a dividend is reinvested (or multiplies it on a split). The multiplier in
//                     force is `newMultiplier` once `newMultiplierEffectiveTimestamp` has passed, else `multiplier` (Solana's own rule).
//   raw price         What a pool trades: USD per raw token. A pool never hears of m.
//   share price       raw price / m: USD for the part of the token that is one share. This is what compares with the stock.
//   premium           share price / reference − 1, in basis points. Positive: the token costs more than the share.
//   buy impact        A buyer takes the token out of the pools, so a buy draws on what the pools hold OF THE TOKEN. With S dollars of
//                     it there, a buy of U dollars moves the average price by U / S against the buyer.
//   sell impact       A seller is paid out of what stands against the token. With Y dollars of that there, selling tokens worth V
//                     fills V / (Y + V) below the mid price.
//                     Both are exact for a constant-product pool, where the two sides are worth the same (reserves of same-price
//                     pools summed: the best split is by depth and behaves as one pool). For a concentrated-liquidity pool (Orca,
//                     Raydium CLMM, Meteora DLMM) the two sides differ and the side matters: the token a pool holds is its asks, what
//                     stands against it is its bids, and nobody can buy more of a token than the pools hold. There the figures are
//                     ESTIMATES from balances: liquidity placed near the price fills better than this, liquidity parked far from it
//                     fills worse. Jupiter's quote is the fill, and the cap is always held on that quote.
//   effective premium (1 + premium) × (1 + buy impact) − 1: what the buyer pays over the share once the size is counted.
import { nyParts, nyWallToTs } from './nyclose.mjs';

export const BPS = 10_000;
const fin = v => typeof v === 'number' && Number.isFinite(v);
const pos = v => fin(v) && v > 0;
const round = (v, d = 2) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

// ---------------------------------------------------------------- the multiplier
/**
 * The multiplier in force at `nowS`, and the one that is waiting if a change is scheduled.
 * `cfg`: { multiplier, newMultiplier, newMultiplierEffectiveAt (unix seconds) }, any of it missing. A mint without the extension has
 * no multiplier: one token is one share and `known` says whether that is a fact (`source` given) or an assumption.
 */
export function multiplierAt(cfg, nowS) {
  const m0 = Number(cfg?.multiplier); const m1 = Number(cfg?.newMultiplier); const eff = Number(cfg?.newMultiplierEffectiveAt);
  if (!pos(m0) && !pos(m1)) return { value: 1, known: Boolean(cfg && cfg.none === true), pending: null };
  const hasNew = pos(m1) && fin(eff) && eff > 0; const live = hasNew && nowS >= eff ? m1 : pos(m0) ? m0 : m1;
  const pending = hasNew && nowS < eff && pos(m0) && Math.abs(m1 / m0 - 1) > 1e-9 ? { value: m1, effectiveAt: eff, inS: eff - nowS, changeBps: round((m1 / m0 - 1) * BPS, 2) } : null;
  return { value: live, known: true, pending };
}
/** USD for the one-share part of a token. */
export const sharePrice = (rawUsd, multiplier) => (pos(rawUsd) && pos(multiplier) ? rawUsd / multiplier : null);
/** share price over the reference, in basis points (null when either is missing). */
export const premiumBps = (shareUsd, referenceUsd) => (pos(shareUsd) && pos(referenceUsd) ? (shareUsd / referenceUsd - 1) * BPS : null);
/** What a fill really cost over the share: `paidUsd` bought `tokens` raw tokens, each `multiplier` shares, against `referenceUsd` a share. */
export const fillPremiumBps = ({ paidUsd, tokens, multiplier, referenceUsd }) => (pos(paidUsd) && pos(tokens) && pos(multiplier) && pos(referenceUsd) ? (paidUsd / tokens / multiplier / referenceUsd - 1) * BPS : null);

// ---------------------------------------------------------------- which price does Coingecko report: raw or per share?
/**
 * A pool trades raw tokens, so a price built from swaps is a raw price; a data provider may also divide by the multiplier before it
 * answers. The two differ by exactly m, and for a stock whose m is 1.0017 that is 17 basis points: as large as the premium being
 * measured. So the desk does not assume: it measures. For every token with a multiplier that is not 1 and a second, independent raw
 * price (Jupiter publishes both of its prices), z = ln(coingecko / raw) / ln(m) is about 0 when Coingecko's price is raw and about −1
 * when it is per share. One token says little (the two feeds are seconds apart); the median over the board, weighted by how far each m
 * is from 1, says it plainly. Too little evidence: raw is assumed and the answer says "assumed".
 *   samples: [{ cg, raw, multiplier }]
 */
export function calibrateBasis(samples, { minLog = 0.0005, minEvidence = 6, strongLog = 0.01 } = {}) {
  const zs = [];
  for (const s of samples || []) { const lm = pos(s?.multiplier) ? Math.log(s.multiplier) : 0; if (!pos(s?.cg) || !pos(s?.raw) || Math.abs(lm) < minLog) continue; const z = Math.log(s.cg / s.raw) / lm; if (fin(z) && Math.abs(z) < 25) zs.push({ z, w: Math.abs(lm) }); }
  if (!zs.length) return { basis: 'raw', measured: false, evidence: 0, medianZ: null, note: 'no token on the board has a multiplier far enough from 1 to tell; raw is assumed (a pool trades raw tokens)' };
  zs.sort((a, b) => a.z - b.z); const total = zs.reduce((a, x) => a + x.w, 0); let acc = 0, median = zs[zs.length - 1].z; for (const x of zs) { acc += x.w; if (acc >= total / 2) { median = x.z; break; } }
  const strong = zs.some(x => x.w >= strongLog); const enough = zs.length >= minEvidence || strong;
  const basis = enough && median < -0.5 ? 'scaled' : 'raw';
  return { basis, measured: enough, evidence: zs.length, medianZ: round(median, 3), note: enough ? `measured on ${zs.length} token${zs.length === 1 ? '' : 's'}: Coingecko's onchain price is ${basis === 'raw' ? 'the raw pool price' : 'already per share'}` : `only ${zs.length} token${zs.length === 1 ? '' : 's'} could be compared; raw is assumed (a pool trades raw tokens)` };
}
/** Coingecko's price as a raw price, whichever of the two it reports. */
export const asRawPrice = (cgUsd, multiplier, basis = 'raw') => (pos(cgUsd) ? (basis === 'scaled' && pos(multiplier) ? cgUsd * multiplier : cgUsd) : null);

// ---------------------------------------------------------------- the New York sessions
/** NYSE full-day closures and 13:00 closes, September 2026 to July 2027, as Pyth publishes them in the schedule of its US equity feeds
 *  (read on 1 December 2026). PARITY_HOLIDAYS / PARITY_EARLY_CLOSES (comma lists of YYYY-MM-DD) replace them. */
export const NYSE_CLOSED = Object.freeze(['2026-09-07', '2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05']);
export const NYSE_EARLY = Object.freeze(['2026-11-27', '2026-12-24']);
export const SESSIONS = Object.freeze({ regular: 'Regular session', pre: 'Pre-market', post: 'After hours', overnight: 'Overnight session', closed: 'Market closed' });
const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const dayShift = (y, m, d, by) => { const t = new Date(Date.UTC(y, m - 1, d) + by * 86_400_000); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
const weekdayOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
/** New York wall clock (y, m, d, minutes after midnight) → unix seconds. */
const nyAt = (y, m, d, minutes) => nyWallToTs(y, m, d, 0) + minutes * 60;
/**
 * Which session of the US stock market a moment falls in.
 *   regular 09:30–16:00 Mon–Fri (to 13:00 on an early close) · pre 04:00–09:30 · post 16:00–20:00 (13:00–17:00 on an early close)
 *   overnight 20:00–04:00 from Sunday evening to Friday morning · closed otherwise (the weekend, a holiday's day)
 * Answers { id, label, regular, trading (any session is open), holiday, early, nextOpenAt, lastCloseAt } with the next regular open
 * and the last regular close as unix seconds.
 */
export function nySession(ts, { closed = NYSE_CLOSED, early = NYSE_EARLY } = {}) {
  const p = nyParts(ts); const min = p.h * 60 + p.min; const key = ymd(p.y, p.m, p.d); const wd = p.wd; const weekday = wd >= 1 && wd <= 5;
  const isHoliday = k => closed.includes(k); const isEarly = k => early.includes(k);
  const closeMin = k => (isEarly(k) ? 13 * 60 : 16 * 60); const tradingDay = (y, m, d) => { const w = weekdayOf(y, m, d); return w >= 1 && w <= 5 && !isHoliday(ymd(y, m, d)); };
  const today = weekday && !isHoliday(key); const cm = closeMin(key);
  let id = 'closed';
  if (today && min >= 570 && min < cm) id = 'regular';
  else if (today && min >= 240 && min < 570) id = 'pre';
  else if (today && min >= cm && min < cm + 240) id = 'post';
  else if ((wd >= 0 && wd <= 4 && min >= 1200) || (wd >= 1 && wd <= 5 && min < 240)) id = 'overnight';
  // the next regular open: today's, when it is still ahead, else the next trading day's
  let [y, m, d] = [p.y, p.m, p.d]; if (!(today && min < 570)) [y, m, d] = dayShift(y, m, d, 1);
  for (let i = 0; i < 10 && !tradingDay(y, m, d); i++) [y, m, d] = dayShift(y, m, d, 1);
  const nextOpenAt = nyAt(y, m, d, 570);
  // the last regular close: today's, when it has passed, else the previous trading day's
  let [cy, c2, cd] = [p.y, p.m, p.d]; if (!(today && min >= cm)) [cy, c2, cd] = dayShift(cy, c2, cd, -1);
  for (let i = 0; i < 10 && !tradingDay(cy, c2, cd); i++) [cy, c2, cd] = dayShift(cy, c2, cd, -1);
  const lastCloseAt = nyAt(cy, c2, cd, closeMin(ymd(cy, c2, cd)));
  return { id, label: SESSIONS[id], regular: id === 'regular', trading: id !== 'closed', holiday: weekday && isHoliday(key), early: today && isEarly(key), nextOpenAt, lastCloseAt, sinceCloseS: Math.max(0, ts - lastCloseAt), untilOpenS: Math.max(0, nextOpenAt - ts) };
}

// ---------------------------------------------------------------- pools: one price out of several, and how far they disagree
/**
 * Has nobody traded this pool for `maxAgeS`? The time of its last trade decides when Coingecko sent one; when it did not (only the
 * token endpoints send it), an empty 24-hour trade count does. A pool that says neither is not called dead. Pure.
 */
export const poolIdle = (p, nowS, maxAgeS = 86_400) => (fin(p?.lastTradeAt) && p.lastTradeAt > 0 ? fin(nowS) && nowS - p.lastTradeAt > maxAgeS : p?.idle24h === true);
/**
 * Why a pool is left out of the depth and of the price across pools, or '' when it counts:
 *   'quote'  what stands against the token is not something a buyer pays with (`unpaid`, set by the desk: a pool against another
 *            stock token or a memecoin holds "depth" worth whatever that other token's price says, and a price nobody arbitrages)
 *   'idle'   nobody has traded it for `maxAgeS`
 * Pure.
 */
export const poolOut = (p, nowS, maxAgeS = 86_400) => (p?.unpaid === true ? 'quote' : poolIdle(p, nowS, maxAgeS) ? 'idle' : '');
/**
 * The token's price across its pools, weighted by what each pool holds of the token, and the spread between the pools that matter.
 * A pool counts when it has a price, holds at least `minUsd` of depth, has traded within `maxAgeS` (a pool nobody trades keeps the
 * price of its last swap for ever) and stands against a token a buyer pays with (poolOut). `spreadBps` is measured across the pools holding at least 2% of the counted depth: a dust pool far
 * from the market is not a market.
 */
export function poolConsensus(pools, { nowS, minUsd = 1000, maxAgeS = 86_400 } = {}) {
  const used = [];
  for (const p of pools || []) { const w = pos(p?.tokenLiquidityUsd) ? p.tokenLiquidityUsd : pos(p?.reserveUsd) ? p.reserveUsd / 2 : 0; if (!pos(p?.priceUsd) || w < minUsd) continue; if (poolOut(p, nowS, maxAgeS)) continue; used.push({ address: p.address, dex: p.dex, priceUsd: p.priceUsd, weightUsd: w }); }
  if (!used.length) return { priceUsd: null, pools: 0, weightUsd: 0, spreadBps: null, lowUsd: null, highUsd: null, used: [] };
  const total = used.reduce((a, p) => a + p.weightUsd, 0); const price = used.reduce((a, p) => a + p.priceUsd * p.weightUsd, 0) / total;
  const major = used.filter(p => p.weightUsd >= total * 0.02); const lo = Math.min(...major.map(p => p.priceUsd)); const hi = Math.max(...major.map(p => p.priceUsd));
  return { priceUsd: price, pools: used.length, weightUsd: total, spreadBps: major.length > 1 ? round((hi - lo) / price * BPS, 1) : 0, lowUsd: lo, highUsd: hi, used: used.map(p => ({ ...p, share: round(p.weightUsd / total, 4), offBps: round((p.priceUsd / price - 1) * BPS, 1) })) };
}

// ---------------------------------------------------------------- depth and size
/**
 * What stands on each side of the token's pools, in dollars. `buySideUsd` is what the pools hold of the token itself: what a buyer
 * takes out (the asks; nobody buys more of a token than the pools hold). `sellSideUsd` is what they hold of the OTHER token: what a
 * seller is paid out of (the bids). In a constant-product pool the two are equal; in a concentrated one they are not, and taking
 * the wrong one would size a buy on the bids. `exact` is true when every counted pool came with its composition; a pool without one
 * is counted as half its reserve on each side and the answer says `exact: false`.
 */
export function depthOf(pools, { nowS, minUsd = 1000, maxAgeS = 86_400 } = {}) {
  let buy = 0, sell = 0, tokens = 0, n = 0, exact = true, feeW = 0, feeSum = 0;
  for (const p of pools || []) {
    if (!pos(p?.priceUsd)) continue; if (poolOut(p, nowS, maxAgeS)) continue;
    const known = pos(p.tokenLiquidityUsd) || pos(p.otherLiquidityUsd); const half = pos(p.reserveUsd) ? p.reserveUsd / 2 : 0;
    const b = known ? Math.max(0, p.tokenLiquidityUsd || 0) : half; const s = known ? Math.max(0, p.otherLiquidityUsd || 0) : half; if (b + s < minUsd) continue;
    if (!known) exact = false; buy += b; sell += s; tokens += pos(p.tokenBalance) ? p.tokenBalance : b / p.priceUsd; n++;
    if (fin(p.feePct) && p.feePct >= 0) { feeW += b + s; feeSum += p.feePct * (b + s); }
  }
  return { buySideUsd: buy, sellSideUsd: sell, tokenBalance: tokens, pools: n, exact: n > 0 && exact, feeBps: feeW > 0 ? round(feeSum / feeW * 100, 1) : null };
}
/** Average price paid over the mid, in basis points, for a buy of `usd` (see the head of this file). Null without depth. */
export const buyImpactBps = (usd, depth) => (pos(usd) && pos(depth?.buySideUsd) ? usd / depth.buySideUsd * BPS : usd === 0 ? 0 : null);
/** Average price received under the mid, in basis points, for a sale worth `usd`. */
export const sellImpactBps = (usd, depth) => (pos(usd) && pos(depth?.sellSideUsd) ? usd / (depth.sellSideUsd + usd) * BPS : usd === 0 ? 0 : null);
/** The largest buy, in USD, whose average price stays within `budgetBps` of the mid. */
export const maxBuyUsd = (budgetBps, depth) => (pos(budgetBps) && pos(depth?.buySideUsd) ? depth.buySideUsd * budgetBps / BPS : 0);
/** The largest sale, in USD of token at the mid, whose average price stays within `budgetBps` of the mid. */
export const maxSellUsd = (budgetBps, depth) => { const s = budgetBps / BPS; return pos(budgetBps) && s < 1 && pos(depth?.sellSideUsd) ? depth.sellSideUsd * s / (1 - s) : 0; };
/** premium and impact compounded: what a buyer of this size pays over the share. */
export const effectivePremiumBps = (premium, impact) => (fin(premium) && fin(impact) ? ((1 + premium / BPS) * (1 + impact / BPS) - 1) * BPS : null);
/** The size ladder the desk shows: for each budget, the largest buy and the largest sale. */
export function sizeLadder(depth, budgets = [10, 25, 50, 100, 200]) { return budgets.map(b => ({ budgetBps: b, buyUsd: round(maxBuyUsd(b, depth), 2), sellUsd: round(maxSellUsd(b, depth), 2) })); }

// ---------------------------------------------------------------- the reference
/** How old a reference may be before it is called stale, by session: a live market moves in seconds, a closed one not at all. */
export const REF_MAX_AGE_S = Object.freeze({ regular: 180, pre: 900, post: 900, overnight: 1800, closed: Infinity });
/**
 * Pick the reference among the sources that answered and say how far they disagree.
 *   refs: [{ source, usd, at (unix s), confUsd? }], in the order of preference. The first with a price wins; a second one is the
 *   cross-check, and `disagreeBps` is how far it stands from the first.
 */
export function pickReference(refs, nowS) {
  const good = (refs || []).filter(r => pos(r?.usd)); if (!good.length) return null; const main = good[0]; const other = good[1] || null;
  return { usd: main.usd, source: main.source, at: fin(main.at) ? main.at : null, ageS: fin(main.at) && fin(nowS) ? Math.max(0, nowS - main.at) : null, confBps: pos(main.confUsd) ? round(main.confUsd / main.usd * BPS, 1) : null,
    check: other ? { source: other.source, usd: other.usd, at: fin(other.at) ? other.at : null, disagreeBps: round((other.usd / main.usd - 1) * BPS, 1) } : null };
}

// ---------------------------------------------------------------- one row of the board
export const THRESHOLDS = Object.freeze({ thinUsd: 25_000, tooThinUsd: 5_000, quietS: 1800, deadS: 86_400, spreadWarnBps: 100, spreadBlockBps: 300, anomalyBps: 500, refDisagreeBps: 50, pendingS: 172_800, basisGapBps: 5 });
const FLAG_ORDER = { block: 0, warn: 1, info: 2 };
/**
 * A token's row: prices, premium, depth and every reason to be careful, in words.
 *   token      Coingecko's token row with its pools (solana/coingecko.mjs tokensMulti hands over the deepest one; solana/parity.mjs
 *              lays the others over it). `token.complete === false` says only the deepest is here: the row then says so.
 *              `token.lead` is the address of the pool Coingecko prices the token from (its most liquid); the first pool when absent
 *   asset      the directory's row: { mint, symbol, name, issuer, underlying, underlyingName, icon, decimals, tags, kind, tradingHours }
 *   multiplier { value, known, pending, source }
 *   refs       [{ source, usd, at, confUsd? }] in order of preference
 *   basis      'raw' | 'scaled' (calibrateBasis), session (nySession), nowS
 */
export function buildRow({ token, asset, multiplier, refs, basis = 'raw', session, nowS, thresholds = THRESHOLDS }) {
  const T = thresholds; const m = multiplier || { value: 1, known: false, pending: null }; const flags = []; const flag = (code, level, text) => flags.push({ code, level, text });
  const pools = token?.pools || []; const top = pools[0] || null; const rawUsd = asRawPrice(token?.priceUsd ?? null, m.value, basis); const shareUsd = sharePrice(rawUsd, m.value);
  const reference = pickReference(refs, nowS); const premium = premiumBps(shareUsd, reference?.usd ?? null);
  const depth = depthOf(pools, { nowS }); const consensus = poolConsensus(pools, { nowS }); const complete = token ? token.complete !== false : true;
  const lastTradeAt = fin(token?.lastTradeAt) ? token.lastTradeAt : fin(top?.lastTradeAt) ? top.lastTradeAt : null; const quietS = fin(lastTradeAt) && lastTradeAt > 0 ? Math.max(0, nowS - lastTradeAt) : null;
  if (!token || !pos(token.priceUsd)) flag('no-price', 'block', 'Coingecko has no onchain price for this token right now.');
  if (!reference) flag('no-reference', 'block', 'No reference price for the share: the premium cannot be computed.');
  else {
    const limit = REF_MAX_AGE_S[session?.id] ?? 900;
    if (fin(reference.ageS) && reference.ageS > limit) flag('stale-reference', 'warn', `The reference is ${Math.round(reference.ageS / 60)} min old while the market is in its ${String(session?.label || 'session').toLowerCase()}.`);
    if (reference.check && Math.abs(reference.check.disagreeBps) > T.refDisagreeBps) flag('reference-disagree', 'warn', `Two references disagree by ${Math.abs(reference.check.disagreeBps).toFixed(0)} bps (${reference.source} against ${reference.check.source}).`);
  }
  if (session && !session.trading) flag('market-closed', 'warn', session.holiday ? 'The US market is closed for a holiday: the reference is the last close, and the gap to it is an opinion about the next open, not a discount.' : 'The US market is closed: the reference is the last close, and the gap to it is an opinion about the next open, not a discount.');
  else if (session && !session.regular) flag('off-hours', 'info', `${session.label}: the share trades thinly now, so the reference moves in steps and the gap to it is wider than in the regular session.`);
  if (!m.known) flag('multiplier-unknown', 'warn', 'The token\'s share multiplier could not be read: one token is assumed to be one share.');
  if (m.pending && m.pending.inS <= T.pendingS) flag('multiplier-pending', 'info', `The multiplier changes by ${m.pending.changeBps > 0 ? '+' : ''}${m.pending.changeBps} bps in ${m.pending.inS < 5400 ? `${Math.max(1, Math.round(m.pending.inS / 60))} min` : `${Math.round(m.pending.inS / 3600)} h`} (a reinvested dividend or a split): each token will stand for more shares.`);
  if (m.mismatchBps && Math.abs(m.mismatchBps) > 1) flag('multiplier-mismatch', 'warn', `The multiplier on chain and the directory's differ by ${Math.abs(m.mismatchBps).toFixed(1)} bps; the chain's is used.`);
  // the pool Coingecko prices the token from (its most liquid). When the desk does not count that pool, the headline price is not one to buy against
  const lead = pools.find(p => p.address === token?.lead) || top; const leadOut = lead ? poolOut(lead, nowS) : '';
  if (depth.pools === 0) flag('no-depth', 'block', pools.length && !complete && leadOut === 'quote' ? 'No pool is counted yet: its deepest pool does not stand against a token a buyer pays with, and its other pools are still to be read.' : 'No pool with a recent trade and real depth against a token a buyer pays with (USDC, SOL, a dollar stablecoin): this token cannot be sized.');
  else if (depth.buySideUsd < T.tooThinUsd) flag('too-thin', 'block', `Its pools hold only $${Math.round(depth.buySideUsd).toLocaleString('en-US')} of the token to be bought: a small order moves the price.`);
  else if (depth.buySideUsd < T.thinUsd) flag('thin', 'warn', `Its pools hold $${Math.round(depth.buySideUsd).toLocaleString('en-US')} of the token to be bought: size carefully.`);
  if (depth.pools > 0 && !depth.exact) flag('depth-estimated', 'info', 'A pool came without its composition: its depth is counted as half its reserve on each side.');
  if (!complete && depth.pools > 0) flag('depth-partial', 'info', 'Only its deepest pool is counted on the board: the depth is a floor, and the pools are not compared with each other. The token\'s own page counts them all.');
  if (fin(quietS) && quietS > T.deadS) flag('no-trades', 'block', 'No trade in the last 24 hours: the price is the price of an old swap.');
  else if (fin(quietS) && quietS > T.quietS) flag('quiet', 'warn', `The last trade was ${Math.round(quietS / 60)} min ago: the price may be behind the market.`);
  if (depth.pools > 0 && leadOut === 'quote') flag('price-pool', 'block', 'Coingecko prices this token from its most liquid pool, and that pool does not stand against a token a buyer pays with (USDC, SOL, a dollar stablecoin): the price here may not be the market\'s.');
  else if (depth.pools > 0 && leadOut === 'idle') flag('price-pool', 'block', 'Coingecko prices this token from its most liquid pool, and nobody has traded that pool for a day: the price here is an old one.');
  if (fin(consensus.spreadBps) && consensus.spreadBps > T.spreadBlockBps) flag('pools-disagree', 'block', `Its pools disagree by ${consensus.spreadBps.toFixed(0)} bps: one of them is not following the market.`);
  else if (fin(consensus.spreadBps) && consensus.spreadBps > T.spreadWarnBps) flag('pools-apart', 'warn', `Its pools are ${consensus.spreadBps.toFixed(0)} bps apart: the route decides the price.`);
  if (fin(premium) && Math.abs(premium) > T.anomalyBps && session?.regular) flag('anomaly', 'block', `${Math.abs(premium / 100).toFixed(1)}% away from the share during the regular session: a halt, a corporate action or a bad feed. Check before trading.`);
  if (token?.stale) flag('stale-data', 'warn', 'Coingecko could not be reached just now: these are the last figures it sent.');
  flags.sort((a, b) => FLAG_ORDER[a.level] - FLAG_ORDER[b.level]);
  const level = flags.some(f => f.level === 'block') ? 'avoid' : flags.some(f => f.level === 'warn') ? 'caution' : 'ok';
  return {
    mint: asset?.mint || token?.mint || '', symbol: asset?.symbol || token?.symbol || '', name: asset?.name || token?.name || '', icon: asset?.icon || token?.image || '', issuer: asset?.issuer || '', underlying: asset?.underlying || '', underlyingName: asset?.underlyingName || '', kind: asset?.kind || 'stock', decimals: asset?.decimals ?? token?.decimals ?? null, rwaId: asset?.rwaId || '',
    price: { rawUsd, shareUsd, basis, at: token?.at ?? null },
    multiplier: { value: m.value, known: Boolean(m.known), source: m.source || '', pending: m.pending || null },
    reference, premiumBps: round(premium, 4), level, flags, /* four decimals of a basis point: what is compounded with the impact later must not have been rounded first */
    liquidity: { reserveUsd: token?.reserveUsd ?? null, buySideUsd: round(depth.buySideUsd, 0), sellSideUsd: round(depth.sellSideUsd, 0), pools: depth.pools, exact: depth.exact, complete, feeBps: depth.feeBps, buy50Usd: round(maxBuyUsd(50, depth), 0), sell50Usd: round(maxSellUsd(50, depth), 0), spreadBps: consensus.spreadBps },
    topPool: top ? { address: top.address, dex: top.dexName || top.dex, name: top.name, against: top.otherMint || '', counted: !poolOut(top, nowS) } : null,
    volume24hUsd: token?.volume24hUsd ?? null, lastTradeAt, quietS,
  };
}

// ---------------------------------------------------------------- the gate: may this be bought now, at this size, under this cap?
export const GATE_DEFAULTS = Object.freeze({ capBps: 25, sessions: ['regular'], maxImpactBps: 100, maxSpreadBps: 150, minBuySideUsd: 10_000 });
/**
 * The decision the guarded buy and the Discount Window share. It never guesses: without a fresh reference, a known multiplier, a
 * recent trade and real depth the answer is no, with the reason. `row` is a board row; `sizeUsd` what would be spent.
 *   capBps        the most the buyer may pay over the share, size included (a negative cap asks for a discount)
 *   sessions      the sessions in which buying is allowed ('regular', 'pre', 'post', 'overnight', 'closed')
 *   quoteDecides  the caller holds a real quote for the size and checks the cap on it (the guarded buy): here the cap is then held against
 *                 the pool price alone, and the size only has to stay inside `maxImpactBps`. Without a quote (the calculator, the
 *                 Discount Window) the cap is held against the premium and the estimated impact together.
 * Answers { ok, premiumBps, impactBps, effectiveBps, capBps, reasons: [{ code, text }] }. `ok` only when `reasons` is empty.
 */
export function gate(row, { sizeUsd = 0, capBps = GATE_DEFAULTS.capBps, sessions = GATE_DEFAULTS.sessions, maxImpactBps = GATE_DEFAULTS.maxImpactBps, maxSpreadBps = GATE_DEFAULTS.maxSpreadBps, minBuySideUsd = GATE_DEFAULTS.minBuySideUsd, session = null, quoteDecides = false } = {}) {
  const reasons = []; const no = (code, text) => reasons.push({ code, text });
  const depth = { buySideUsd: row?.liquidity?.buySideUsd || 0, sellSideUsd: row?.liquidity?.sellSideUsd || 0 }; const impact = buyImpactBps(sizeUsd, depth); const premium = row?.premiumBps; const eff = effectivePremiumBps(premium, impact ?? 0);
  if (!row) { no('unknown', 'This token is not on the board.'); return { ok: false, premiumBps: null, impactBps: null, effectiveBps: null, capBps, reasons }; }
  for (const f of row.flags || []) if (f.level === 'block') no(f.code, f.text);
  if (!fin(premium)) { if (!reasons.length) no('no-premium', 'The premium is unknown.'); }
  if ((row.flags || []).some(f => f.code === 'stale-reference')) no('stale-reference', 'The reference is stale: no buy against an old price.');
  if ((row.flags || []).some(f => f.code === 'multiplier-unknown')) no('multiplier-unknown', 'The share multiplier is unknown: the premium could be off by a dividend or a split.');
  if ((row.flags || []).some(f => f.code === 'reference-disagree')) no('reference-disagree', 'Two references disagree: no buy until they agree.');
  if ((row.flags || []).some(f => f.code === 'stale-data')) no('stale-data', 'The market data is not live right now.');
  if (session && !sessions.includes(session.id)) no('session', `${session.label}: buying is set to ${sessions.map(s => SESSIONS[s] || s).join(', ').toLowerCase()} only.`);
  if (depth.buySideUsd < minBuySideUsd && !reasons.some(r => r.code === 'too-thin' || r.code === 'no-depth')) no('thin', `Its pools hold only $${Math.round(depth.buySideUsd).toLocaleString('en-US')} of the token to be bought: under the $${minBuySideUsd.toLocaleString('en-US')} this gate asks for.`);
  if (fin(row.liquidity?.spreadBps) && row.liquidity.spreadBps > maxSpreadBps && !reasons.some(r => r.code === 'pools-disagree')) no('spread', `Its pools are ${row.liquidity.spreadBps.toFixed(0)} bps apart: over the ${maxSpreadBps} bps this gate allows.`);
  if (pos(sizeUsd) && fin(impact) && impact > maxImpactBps) no('impact', `$${Math.round(sizeUsd).toLocaleString('en-US')} would move the price about ${impact.toFixed(0)} bps: over the ${maxImpactBps} bps this gate allows. The largest size inside it is $${Math.floor(maxBuyUsd(maxImpactBps, depth)).toLocaleString('en-US')}.`);
  // in words that read on either side of par: "+36 bps over the share", "10 bps under the share"; "the cap is +25 bps", "the cap asks for 25 bps under it or better"
  const side = v => (v >= 0 ? `+${v.toFixed(0)} bps over the share` : `${Math.abs(v).toFixed(0)} bps under the share`); const signed = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}`; const capWords = capBps > 0 ? `the cap is +${capBps} bps` : capBps < 0 ? `the cap asks for ${Math.abs(capBps)} bps under it or better` : 'the cap is par';
  if (quoteDecides ? fin(premium) && premium > capBps : false) no('over-cap', `${side(premium)} before any size: ${capWords}.`);
  else if (!quoteDecides && fin(eff) && eff > capBps) no('over-cap', `${side(eff)}${pos(sizeUsd) && fin(impact) && impact >= 0.5 ? ` (${signed(premium)} now, ${impact.toFixed(0)} for the size)` : ''}: ${capWords}.`);
  return { ok: reasons.length === 0, premiumBps: fin(premium) ? round(premium, 2) : null, impactBps: fin(impact) ? round(impact, 2) : null, effectiveBps: fin(eff) ? round(eff, 2) : null, capBps, reasons };
}
/**
 * The cap, held against a real quote. The gate judged the pools; this judges the swap that would actually be signed.
 *   paidUsd, tokens     what goes in, in dollars, and what the quote pays out, in raw tokens
 *   multiplier          shares per token (Scaled UI Amount), referenceUsd the share's price
 *   capBps              the most that may be paid over the share
 *   wantSlippageBps     the slippage the caller would like; it is never widened past the room under the cap
 * The room under the cap becomes the slippage the chain enforces: `out × (1 − s)` must still fill within the cap, so
 * s = 1 − (1 + fill) / (1 + cap). Less room than `minSlippageBps` is a no: a swap that cannot land is not worth signing.
 * Answers { ok, code, text, fillBps, roomBps, slippageBps }. Pure.
 */
export function quoteGuard({ paidUsd, tokens, multiplier, referenceUsd, capBps = GATE_DEFAULTS.capBps, wantSlippageBps = 100, minSlippageBps = 10 } = {}) {
  const fill = fillPremiumBps({ paidUsd, tokens, multiplier, referenceUsd });
  if (!fin(fill)) return { ok: false, code: 'no-quote', text: 'The quote could not be read.', fillBps: null, roomBps: null, slippageBps: null };
  if (fill > capBps) return { ok: false, code: 'over-cap', text: `The quote for this size fills ${bpsText(fill)} against the share: the cap is ${bpsText(capBps)}.`, fillBps: fill, roomBps: 0, slippageBps: null };
  const room = Math.floor((1 - (1 + fill / BPS) / (1 + capBps / BPS)) * BPS); const slip = Math.min(Math.max(1, Math.round(Number(wantSlippageBps) || 100)), room);
  if (slip < minSlippageBps) return { ok: false, code: 'no-room', text: `The quote fills ${bpsText(fill)} against the share and the cap is ${bpsText(capBps)}: ${Math.max(0, room)} bps of room is less than the ${minSlippageBps} bps a swap needs to land.`, fillBps: fill, roomBps: Math.max(0, room), slippageBps: null };
  return { ok: true, code: '', text: '', fillBps: fill, roomBps: room, slippageBps: slip };
}

// ---------------------------------------------------------------- words
/** "+12 bps" under one percent, "+1.20%" over it; an en dash for "nothing". */
export function bpsText(bps) { if (!fin(bps)) return '–'; const s = bps > 0 ? '+' : bps < 0 ? '−' : ''; const a = Math.abs(bps); return a < 100 ? `${s}${a < 10 ? a.toFixed(1) : a.toFixed(0)} bps` : `${s}${(a / 100).toFixed(2)}%`; }
/** One line for a log or an agent: "NVDAx $156.29 raw · ×1.001701 · share $156.03 vs NVDA $156.19 (Jupiter, 42 s) · −10.8 bps". */
export function rowLine(r) {
  if (!r) return ''; const p = r.price || {}; const ref = r.reference;
  return `${r.symbol} ${pos(p.rawUsd) ? `$${p.rawUsd.toFixed(2)} raw` : 'no price'} · ×${Number(r.multiplier?.value || 1).toFixed(6)}${r.multiplier?.known ? '' : ' (assumed)'} · share ${pos(p.shareUsd) ? `$${p.shareUsd.toFixed(2)}` : '–'} vs ${r.underlying || 'the share'} ${ref ? `$${ref.usd.toFixed(2)} (${ref.source}${fin(ref.ageS) ? `, ${ref.ageS < 90 ? `${Math.round(ref.ageS)} s` : `${Math.round(ref.ageS / 60)} min`}` : ''})` : 'no reference'} · ${bpsText(r.premiumBps)}`;
}
