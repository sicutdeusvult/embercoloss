// ⚓ Carry, the module. A pot that stops being a bet on the price and collects funding instead: it holds the asset itself, shorts the
// same amount of it on Phoenix, and is paid by the longs for as long as longs pay. solana/basis-core.mjs holds the policy (when the
// legs go on, when they come off, when they are cut again) and the replay; this file runs them on the desk's live facts.
//
//   simulate()            the policy on a market's last week of SETTLED funding and hourly closes, for a pot of a given size: what it
//                         would have collected and paid, what it did and when, how close the short came to liquidation, and what it
//                         says now. Costs are the perp's real cost for that size on the book of this moment (both ways) and the spot
//                         swap's cost, which is an assumption and is named as one (EMBER_CARRY_SPOT_BPS, 10 bps unless set).
//   Without a market      where carry pays now: every market's average funding to the short over the last day, best first.
//
// Nothing here opens a position. A replay is arithmetic on what already happened; it does not say what funding will do next.
import * as B from './basis.mjs';
import * as C from './basis-core.mjs';

const fin = v => typeof v === 'number' && Number.isFinite(v); const r = (v, d = 2) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
export const CARRY = {
  get spotBps() { const n = Number(process.env.EMBER_CARRY_SPOT_BPS); return Number.isFinite(n) && n >= 0 && n <= 200 ? n : 10; }, leverages: [1, 2, 3], defaultLeverage: C.CARRY_DEFAULTS.leverage,
  /* the assets Ember can hold as the spot leg today: the ones with deep spot on Solana that Jupiter Perps and Phoenix both list */
  spot: ['SOL', 'BTC', 'ETH'], bars: { openBpsDay: C.CARRY_DEFAULTS.openBpsDay, closeBpsDay: C.CARRY_DEFAULTS.closeBpsDay, lookbackH: C.CARRY_DEFAULTS.lookbackH, rebalancePct: C.CARRY_DEFAULTS.rebalancePct },
};
const numIn = (v, name, lo, hi, dflt) => { if (v === undefined || v === null || v === '') return dflt; const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw B.fail(`${name}: a number from ${lo} to ${hi}.`, 400, 'BAD_INPUT'); return n; };

/** Where carry pays now: the board's markets by what a short has been paid over the last day, best first. */
async function ranking(leverage) {
  const b = await B.board(); const share = leverage / (leverage + 1);
  const rows = b.rows.filter(x => x.carryBpsDay && x.status === 'active').map(x => { const perHour = x.carryBpsDay.short / 24 / C.BPS; const d = C.carryDecide({ avgPerHour: x.funding.avg24hBpsH === null ? null : perHour }); return { symbol: x.symbol, name: x.name, logo: x.logo, kind: x.kind, afterHours: x.afterHours, shortBpsDay: x.carryBpsDay.short, onPotPctYear: r(perHour * 8760 * 100 * share, 2), streakH: x.funding.streakH, sign: x.funding.sign, spot: CARRY.spot.includes(x.symbol), action: d.action, code: d.code, costBps: x.cost?.sellBps ?? null }; }).sort((a, z) => z.shortBpsDay - a.shortBpsDay);
  return { live: true, at: b.at, source: b.source, leverage, bars: CARRY.bars, spotBps: CARRY.spotBps, rows, paying: rows.filter(x => x.action === 'open').length };
}
/** The policy on one market's last week, for a pot of `pot` dollars at `leverage`; or, without a market, where carry pays now. */
export async function simulate({ market, pot, leverage } = {}) {
  const L = numIn(leverage, 'leverage', 1, 3, CARRY.defaultLeverage); if (!String(market || '').trim()) return ranking(L); const potUsd = numIn(pot, 'pot (dollars)', 50, 10_000_000, 1000);
  const { v, points, candles, nowMs } = await B.inputsFor(market); const split = C.carrySplit(potUsd, L); const margin = C.marginOf({ usd: split.shortUsd, base: split.shortUsd / v.mark, tiers: v.tiers, maintBps: v.maintBps });
  const sell = v.book ? C.bookCost(v.book, 'sell', split.shortUsd, { takerBps: v.takerBps || 0, lotDecimals: v.lotDecimals }) : null, buy = v.book ? C.bookCost(v.book, 'buy', split.shortUsd, { takerBps: v.takerBps || 0, lotDecimals: v.lotDecimals }) : null; const perpKnown = Boolean(sell?.full && buy?.full && fin(v.takerBps)); const perpBps = perpKnown ? Math.max(sell.totalBps, buy.totalBps) : null;
  const week = C.carryReplay(points, candles.map(c => ({ t: c.t, close: c.close })), { potUsd, leverage: L, costs: { perpBps: perpBps ?? 0, spotBps: CARRY.spotBps }, maintRatio: margin?.maintRatio ?? 0.02 });
  const liq = margin?.maintRatio != null ? C.liqRisk({ side: 'short', mark: v.mark, liq: C.liqPrice({ side: 'short', entry: v.mark, base: split.shortUsd / v.mark, collateralUsd: split.collateralUsd, maintRatio: margin.maintRatio }), sigmaDay: v.sigmaDay, days: 7 }) : null; const spot = CARRY.spot.includes(v.symbol); const flags = [];
  if (!spot) flags.push({ code: 'spot', text: `Ember holds no spot ${v.symbol} today: this is the arithmetic of the trade, not something the module can run yet.` }); if (!perpKnown) flags.push({ code: 'cost', text: "The perp leg's cost for this size could not be read from the book, so the replay charges the spot swap only." }); if (L > (margin?.maxLeverage ?? L)) flags.push({ code: 'leverage', text: `Phoenix allows ${margin.maxLeverage}x at this size.` });
  if (v.afterHours) flags.push({ code: 'hours', text: 'The market behind this perp is closed right now.' }); if (v.status !== 'active') flags.push({ code: 'status', text: `${v.symbol} is ${v.status} on Phoenix.` });
  return { live: true, at: Math.floor(nowMs / 1000), source: B.source(), market: { id: v.id, symbol: v.symbol, name: v.name, logo: v.logo, mark: v.mark, spot }, potUsd, leverage: L, bars: CARRY.bars,
    plan: { spotUsd: r(split.spotUsd), shortUsd: r(split.shortUsd), collateralUsd: r(split.collateralUsd), yieldSharePct: r(split.yieldShare * 100, 2), units: Number((split.shortUsd / v.mark).toPrecision(6)) }, costs: { perpBps: r(perpBps, 2), spotBps: CARRY.spotBps, spotAssumed: true, roundTripUsd: r(split.shortUsd * ((perpBps ?? 0) + CARRY.spotBps) * 2 / C.BPS) },
    funding: { nowBpsDay: v.funding.now === null ? null : r(v.funding.now * 24 * C.BPS, 3), avg24hBpsDay: v.funding.avg24h === null ? null : r(v.funding.avg24h * 24 * C.BPS, 3), avg7dBpsDay: v.funding.avg7d === null ? null : r(v.funding.avg7d * 24 * C.BPS, 3), streakH: v.funding.streakH, sign: v.funding.sign },
    week: week ? { hours: week.hours, hoursIn: week.hoursIn, opens: week.opens, unwinds: week.unwinds, rebalances: week.rebalances, fundingUsd: r(week.fundingUsd, 4), costsUsd: r(week.costsUsd, 4), netUsd: r(week.netUsd, 4), netBps: r(week.netBps, 3), annualPct: r(week.annualPct, 2), worstRoomPct: week.worstRoom === null ? null : r(week.worstRoom * 100, 2), liquidated: week.liquidated, events: week.events.map(e => ({ t: e.t, type: e.type, price: Number(e.price.toPrecision(8)), costUsd: r(e.costUsd, 4), text: e.text })) } : null,
    now: week ? { action: week.now.action, code: week.now.code, text: week.now.text, fundingBpsDay: r(week.now.fundingBpsDay, 3), holding: week.open } : null, liq: liq ? { price: Number(liq.price.toPrecision(8)), distPct: r(liq.distPct, 2), sigmas: r(liq.sigmas, 2), touchPct7d: liq.touchProb === null ? null : r(liq.touchProb * 100, 3) } : null, flags,
    note: 'A replay of what already happened, on settled funding and hourly closes. It does not say what funding will do next.' };
}
/** A coin on the Carry module. The module is not open for launches yet: the desk shows the policy and its replay, and says so. */
export async function coinView(row) { return { module: 'carry', launched: false, symbol: row?.symbol || '', note: 'Carry is not open for launches yet. The desk shows its policy on live funding: /basis/carry.' }; }
