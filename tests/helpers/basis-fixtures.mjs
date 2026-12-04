// TEST FIXTURES for Basis: Phoenix's public API as it answers, written by hand. The SHAPES follow Phoenix's API reference and the
// types of its Rise SDK (read on 2 December 2026); every NUMBER is invented, chosen so the arithmetic can be followed on paper.
// Nothing here is market data, and a server that reads these answers says so on every page (see `source` in solana/basis.mjs).
//
// The venue's documents state two figures two ways, so the fixtures can speak either: `feeUnit` (decimal: 0.00035, percent: 0.035),
// `rateUnit` for the stats' funding (decimal or percent), `symbolForm` (SOL or SOL-PERP), `timeAs` (iso, seconds, ms), `bpsTwin`
// (whether a risk factor carries its basis point twin). The desk has to show the same board whichever way they arrive.
export const NOW_S = 1_796_212_800; // 2 December 2026, 12:00:00 UTC
export const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

/** [maxLeverage, maxBase in units]; fundingH(h): what longs paid shorts in the hour that ended h hours ago, as a fraction of the position; step: the size of each hourly move, in log. */
export const UNIVERSE = [
  { symbol: 'SOL', name: 'Solana', assetId: 1, d: 2, tick: 100, taker: 3.5, maker: 0.5, tiers: [[25, 20_000], [10, 100_000], [5, 400_000]], mark: 187.42, index: 187.36, prev: 181.9, volumeUsd: 48_200_000, oi: 612_345, oiCap: 3_000_000, fundingH: h => (h < 20 ? 0.00002 : 0.0000125), step: 0.008,
    asks: [[187.43, 120], [187.45, 300], [187.50, 800], [187.60, 2000], [187.80, 5000]], bids: [[187.41, 120], [187.39, 300], [187.34, 800], [187.24, 2000], [187.04, 5000]] },
  { symbol: 'BTC', name: 'Bitcoin', assetId: 2, d: 4, tick: 10, taker: 3.5, maker: 0.5, tiers: [[40, 50], [20, 200], [10, 1000]], mark: 97_412.6, index: 97_380.1, prev: 96_100, volumeUsd: 61_500_000, oi: 4210.5, oiCap: 20_000, fundingH: () => 0.0000125, step: 0.006,
    asks: [[97_413.1, 0.8], [97_420, 2.5], [97_450, 6], [97_500, 15]], bids: [[97_412.1, 0.8], [97_405.2, 2.5], [97_375.2, 6], [97_325.2, 15]] },
  { symbol: 'ETH', name: 'Ethereum', assetId: 3, d: 3, tick: 10, taker: 3.5, maker: 0.5, tiers: [[25, 500], [10, 3000]], mark: 3412.55, index: 3411.9, prev: 3350, volumeUsd: 22_400_000, oi: 51_200, oiCap: 400_000, fundingH: () => 0.00001, step: 0.007,
    asks: [[3412.6, 12], [3413, 40], [3414.5, 120], [3418, 400]], bids: [[3412.5, 12], [3412.1, 40], [3410.6, 120], [3407.1, 400]] },
  { symbol: 'JUP', name: 'Jupiter', assetId: 9, d: 0, tick: 100, taker: 3.5, maker: 0.5, tiers: [[10, 500_000], [5, 2_000_000]], mark: 0.8421, index: 0.8437, prev: 0.87, volumeUsd: 1_900_000, oi: 3_400_000, oiCap: 20_000_000, fundingH: h => (h < 30 ? -0.00001 : 0.000005), step: 0.014,
    asks: [[0.843, 4000], [0.845, 9000], [0.85, 20_000]], bids: [[0.8412, 4000], [0.8392, 9000], [0.8342, 20_000]] },
  { symbol: 'BONK', name: 'Bonk', assetId: 14, d: -3, tick: 1, taker: 3.5, maker: 0.5, tiers: [[10, 5e10], [3, 3e11]], mark: 0.00002137, index: 0.00002135, prev: 0.0000209, volumeUsd: 3_100_000, oi: 9.1e10, oiCap: 6e11, fundingH: () => 0.00004, step: 0.02,
    asks: [[0.00002138, 2e8], [0.00002141, 6e8], [0.0000215, 2e9]], bids: [[0.00002136, 2e8], [0.00002133, 6e8], [0.00002124, 2e9]] },
  { symbol: 'XAU', name: 'Gold', assetId: 31, d: 3, tick: 10, taker: 3.5, maker: 0.5, tiers: [[20, 100], [10, 500]], mark: 2652.1, index: 2650.4, prev: 2641, volumeUsd: 5_400_000, oi: 2100, oiCap: 20_000, fundingH: () => 0.000005, step: 0.003, commodity: { status: 'afterHours', isAfterHours: true, isReopen: false, last: '2650.40', band: ['2623.90', '2676.90'] },
    asks: [[2652.4, 3], [2653.5, 10], [2657, 30]], bids: [[2651.8, 3], [2650.7, 10], [2647.2, 30]] },
  { symbol: 'NVDA', name: 'NVIDIA', assetId: 40, d: 2, tick: 100, taker: 3.5, maker: 0.5, tiers: [[10, 5000], [5, 20_000]], mark: 156.31, index: 156.19, prev: 154.2, volumeUsd: 8_800_000, oi: 41_000, oiCap: 400_000, fundingH: () => 0.00000625, step: 0.005, calendar: { id: 'us-equities', nextIn: 9000 },
    asks: [[156.33, 200], [156.4, 600], [156.6, 1500]], bids: [[156.29, 200], [156.22, 600], [156.02, 1500]] },
  { symbol: 'EURUSD', name: 'Euro / US Dollar', assetId: 52, d: 0, tick: 10, taker: 0.35, maker: 0.05, tiers: [[50, 2_000_000], [20, 10_000_000]], mark: 1.0842, index: 1.0841, prev: 1.081, volumeUsd: 12_300_000, oi: 6_800_000, oiCap: 50_000_000, fundingH: () => 0, step: 0.0012, calendar: { id: 'fx', nextIn: 180_000 },
    asks: [[1.08425, 500_000], [1.0843, 1_500_000]], bids: [[1.08415, 500_000], [1.0841, 1_500_000]] },
  { symbol: 'WIF', name: 'dogwifhat', assetId: 17, d: 1, tick: 100, taker: 3.5, maker: 0.5, status: 'paused', tiers: [[10, 100_000]], mark: 1.912, index: 1.91, prev: 1.95, volumeUsd: 400_000, oi: 800_000, oiCap: 5_000_000, fundingH: () => 0.0000125, step: 0.015, asks: [[1.914, 500]], bids: [[1.91, 500]] },
  { symbol: 'OLD', name: 'A market that was closed for good', assetId: 99, d: 2, tick: 100, taker: 3.5, maker: 0.5, status: 'tombstoned', tiers: [[5, 1000]], mark: 1, index: 1, prev: 1, volumeUsd: 0, oi: 0, oiCap: 1000, fundingH: () => 0, step: 0.001, asks: [], bids: [] },
];
/** Jupiter Perps' three markets as solana/basis.mjs normalises them from the chain. Invented figures in the venue's real structure. */
export const JUPITER = [
  { venue: 'jupiter', kind: 'pool', symbol: 'SOL', name: 'Solana', status: 'active', mark: 187.39, index: 187.39, openBps: 6, closeBps: 6, impactScalarUsd: 1.25e9, wholeBps: true, borrowPerHour: { long: 0.0000082, short: 0.0000061 }, maxLeverage: 250, maintRatio: 0.002, availableUsd: { long: 41_000_000, short: 29_000_000 }, at: NOW_S },
  { venue: 'jupiter', kind: 'pool', symbol: 'BTC', name: 'Bitcoin (wBTC)', status: 'active', mark: 97_395, index: 97_395, openBps: 6, closeBps: 6, impactScalarUsd: 8e9, wholeBps: true, borrowPerHour: { long: 0.0000055, short: 0.0000061 }, maxLeverage: 250, maintRatio: 0.002, availableUsd: { long: 63_000_000, short: 29_000_000 }, at: NOW_S },
  { venue: 'jupiter', kind: 'pool', symbol: 'ETH', name: 'Ethereum (wETH)', status: 'active', mark: 3412.1, index: 3412.1, openBps: 6, closeBps: 6, impactScalarUsd: 5e9, wholeBps: true, borrowPerHour: { long: 0.0000048, short: 0.0000061 }, maxLeverage: 250, maintRatio: 0.002, availableUsd: { long: 22_000_000, short: 29_000_000 }, at: NOW_S },
];

const lots = (base, d) => Math.round(base * 10 ** d); const cap = s => s[0].toUpperCase() + s.slice(1);
/** One market's terms, as GET /v1/view/exchange/markets lists it. */
export function marketConfig(u, { feeUnit = 'decimal', bpsTwin = true, sym = x => x.symbol, now = NOW_S, capital = false } = {}) {
  const fee = bps => (feeUnit === 'percent' ? bps / 100 : bps / 1e4); const twin = (pct, key) => (bpsTwin ? { [`${key}Bps`]: pct * 100 } : {}); const status = u.status || 'active';
  return { symbol: sym(u), assetId: u.assetId, marketStatus: capital ? cap(status) : status, marketPubkey: `Mkt${u.symbol}11111111111111111111111111111111111`.slice(0, 44), splinePubkey: `Spl${u.symbol}11111111111111111111111111111111111`.slice(0, 44), tickSize: u.tick, baseLotsDecimals: u.d, takerFee: fee(u.taker), makerFee: fee(u.maker),
    leverageTiers: u.tiers.map(([maxLeverage, maxBase]) => ({ maxLeverage, maxSizeBaseLots: lots(maxBase, u.d), limitOrderRiskFactor: 60, ...twin(60, 'limitOrderRiskFactor') })),
    riskFactors: { maintenance: 50, ...twin(50, 'maintenance'), backstop: 20, ...twin(20, 'backstop'), highRisk: 10, ...twin(10, 'highRisk'), upnl: 100, ...twin(100, 'upnl'), upnlForWithdrawals: 100, ...twin(100, 'upnlForWithdrawals'), cancelOrder: 70, ...twin(70, 'cancelOrder') },
    fundingIntervalSeconds: 3600, fundingPeriodSeconds: 28_800, maxFundingRatePerInterval: 500, maxFundingRatePerIntervalPercentage: 0.05, openInterestCapBaseLots: String(lots(u.oiCap, u.d)), maxLiquidationSizeBaseLots: String(lots(u.oiCap / 100, u.d)), isolatedOnly: false,
    commodityMetadata: u.commodity ? { isCommodity: true, isReopen: u.commodity.isReopen, isAfterHours: u.commodity.isAfterHours, status: u.commodity.status, afterHoursRadius: '26.50', lastKnownIndexPrice: u.commodity.last, lastIndexExpiryTimestamp: now - 7200, markPriceBand: { min: u.commodity.band[0], max: u.commodity.band[1] }, executionPriceBand: { min: u.commodity.band[0], max: u.commodity.band[1] } } : null,
    metadata: { name: u.name, description: `${u.name} perpetual`, logoUri: `https://fixture.invalid/logos/${u.symbol.toLowerCase()}.svg`, coinGeckoId: u.symbol.toLowerCase(), coinMarketCapId: u.assetId, displayColor: '#f0763a', tokensXyzAssetId: null, calendar: u.calendar ? { id: u.calendar.id, description: `${u.calendar.id} hours`, calendarUri: `https://fixture.invalid/calendars/${u.calendar.id}.json`, contentSha256: '0'.repeat(64), nextMarketTransitionUtc: new Date((now + u.calendar.nextIn) * 1000).toISOString() } : null },
    statsSnapshot: { slot: 381_000_000, slotIndex: 0, openInterestBaseLots: String(lots(u.oi, u.d)), fundingStartIntervalTimestamp: String(Math.floor(now / 3600) * 3600), cumulativeFundingRate: '0' } };
}
/** One market's live figures, as GET /v1/markets/stats/latest lists it. */
export function statsOf(u, { rateUnit = 'decimal', sym = x => x.symbol, now = NOW_S } = {}) { const k = rateUnit === 'percent' ? 100 : 1; const hour = u.nowH ?? u.fundingH(0); return { symbol: sym(u), timestamp_ms: (now - 2) * 1000, mark_price: u.mark, oracle_price: u.index, prev_day_mark_price: u.prev, open_interest: u.oi, day_volume_usd: u.volumeUsd, day_volume_base: u.volumeUsd / u.mark, current_funding_rate: hour * k, eight_hour_funding_rate: hour * 8 * k, annualized_funding_rate: hour * 8760 * k }; }
/** A market's settled funding, hour by hour for `hours`, as GET /v1/funding/overview lists it: the newest hour last. */
export function fundingSeries(u, { hours = 168, timeAs = 'iso', sym = x => x.symbol, now = NOW_S, unsigned = false } = {}) {
  const top = Math.floor(now / 3600) * 3600; const stamp = t => (timeAs === 'iso' ? new Date(t * 1000).toISOString() : timeAs === 'ms' ? t * 1000 : t); const points = [];
  for (let h = hours - 1; h >= 0; h -= 1) { const rate = u.fundingH(h); points.push({ timestamp: stamp(top - h * 3600), fundingAmountPerUnit: String(unsigned ? Math.abs(rate * u.mark) : rate * u.mark), markPrice: String(u.mark), fundingRate: String(rate) }); }
  return { marketId: u.assetId, symbol: sym(u), points };
}
export const bookView = (u, { sym = x => x.symbol } = {}) => ({ slot: 381_000_123, symbol: sym(u), bids: u.bids, asks: u.asks, mid: u.bids.length && u.asks.length ? (u.bids[0][0] + u.asks[0][0]) / 2 : null });
/** A week of hourly candles ending at the mark, every close one `step` from the last, up then down. */
export function candleList(u, { hours = 168, now = NOW_S } = {}) { const top = Math.floor(now / 3600) * 3600; const out = []; for (let k = 0; k <= hours; k += 1) { const close = u.mark * Math.exp(u.step * ((hours - k) % 2)); out.push({ time: (top - (hours - k) * 3600) * 1000, open: close, high: close * 1.001, low: close * 0.999, close, markOpen: close, markHigh: close * 1.001, markLow: close * 0.999, markClose: close, volume: 100, volumeQuote: 100 * close, tradeCount: 12 }); } return out; }

const ta = (v, decimals = 6) => ({ value: Math.round(v * 10 ** decimals), decimals, ui: String(v) }); const yes = { immediate: true, viaColdActivation: true }, cold = { immediate: false, viaColdActivation: true };
/** A wallet's account, as GET /v1/view/trader/{address} shows it. positions: [{ symbol, base (negative for a short), entry, liq, d }]. */
export function traderView({ collateral = 5000, free = collateral, positions = [], active = true, mult = 1, authority = WALLET } = {}) {
  const pos = positions.map(p => ({ symbol: p.symbol, positionSize: ta(p.base, p.d ?? 2), virtualQuotePosition: ta(-p.base * p.entry), entryPrice: ta(p.entry), unrealizedPnl: ta(0), positionInitialMargin: ta(Math.abs(p.base) * p.entry / 10), initialMargin: ta(Math.abs(p.base) * p.entry / 10), maintenanceMargin: ta(Math.abs(p.base) * p.entry / 20), backstopMargin: ta(0), limitOrderMargin: ta(0), positionValue: ta(Math.abs(p.base) * p.entry), unsettledFunding: ta(0), accumulatedFunding: ta(0), liquidationPrice: ta(p.liq) }));
  return { flags: active ? 63 : 0, state: active ? 'active' : 'cold', capabilities: { placeLimitOrder: active ? yes : cold, placeMarketOrder: active ? yes : cold, riskIncreasingTrade: active ? yes : cold, riskReducingTrade: yes, depositCollateral: yes, withdrawCollateral: yes }, slot: 381_000_200, slotIndex: 0, traderKey: 'fixture', traderPdaIndex: 0, traderSubaccountIndex: 0, authority,
    collateralBalance: ta(collateral), effectiveCollateral: ta(collateral), effectiveCollateralForWithdrawals: ta(free), unrealizedPnl: ta(0), discountedUnrealizedPnl: ta(0), unsettledFundingOwed: ta(0), accumulatedFunding: ta(0), portfolioValue: ta(collateral), maintenanceMargin: ta(pos.length ? (collateral - free) / 2 : 0), cancelMargin: ta(0), initialMargin: ta(collateral - free), initialMarginForWithdrawals: ta(collateral - free), riskState: 'healthy', riskTier: 'lowRisk', positions: pos, limitOrders: {}, maxPositions: 128, lastDepositSlot: 380_000_000, isInActiveTraders: pos.length > 0, makerFeeOverrideMultiplier: mult, takerFeeOverrideMultiplier: mult };
}

/**
 * Phoenix, answering. Returns (url, init) → { status, body, headers? }. `traders`: { '<trader address>': traderView(...) }. `fail`: { '<path or path prefix>': answer or (calls) => answer }
 * to make one endpoint misbehave; `calls` collects what was asked.
 */
export function upstream({ now = () => NOW_S, feeUnit = 'decimal', rateUnit = 'decimal', symbolForm = 'plain', timeAs = 'iso', bpsTwin = true, capital = false, unsigned = false, universe = UNIVERSE, calls = [], fail = {}, traders = {} } = {}) {
  const sym = u => (symbolForm === 'perp' ? `${u.symbol}-PERP` : u.symbol); const ok = body => ({ status: 200, body }); const live = () => universe.filter(u => (u.status || 'active') !== 'tombstoned');
  const bySymbol = s => universe.find(u => sym(u).toUpperCase() === decodeURIComponent(s).toUpperCase());
  return (url, init = {}) => {
    const u = new URL(url); const p = u.pathname; calls.push({ path: p, query: Object.fromEntries(u.searchParams), method: String(init.method || 'GET').toUpperCase() });
    const broken = Object.keys(fail).find(k => p === k || (k.endsWith('/') && p.startsWith(k))); if (broken) { const f = fail[broken]; const a = typeof f === 'function' ? f(calls) : f; if (a) return a; }
    if (p === '/v1/view/exchange/markets') return ok(universe.map(x => marketConfig(x, { feeUnit, bpsTwin, sym, now: now(), capital })));
    if (p === '/v1/markets/stats/latest') return ok({ markets: live().map(x => statsOf(x, { rateUnit, sym, now: now() })) });
    if (p === '/v1/funding/overview') { const start = Number(u.searchParams.get('startTime')), end = Number(u.searchParams.get('endTime')); if (!(start > 1e12) || !(end > start)) return { status: 400, body: { error: 'startTime and endTime are milliseconds since the Unix epoch' } }; const hours = Math.min(Number(u.searchParams.get('perMarketLimit')) || 500, Math.floor((end - start) / 3_600_000)); return ok({ series: live().map(x => fundingSeries(x, { hours: Math.min(hours, x.listedH || hours), timeAs, sym, now: now(), unsigned })) }); }
    let m = p.match(/^\/v1\/view\/orderbook\/(.+)$/); if (m) { const x = bySymbol(m[1]); return x ? ok(bookView(x, { sym })) : { status: 404, body: { error: 'market not found' } }; }
    m = p.match(/^\/v1\/candles\/(.+)$/); if (m) { const x = bySymbol(m[1]); if (!x) return { status: 404, body: { error: 'market not found' } }; if (!u.searchParams.get('timeframe')) return { status: 400, body: { error: 'timeframe is required' } }; return ok(candleList(x, { hours: Math.min(Number(u.searchParams.get('limit')) || 168, x.listedH || 168), now: now() })); }
    m = p.match(/^\/v1\/view\/trader\/(.+)$/); if (m) { const t = traders[decodeURIComponent(m[1])]; return t ? ok(t) : { status: 404, body: { error: 'trader not found' } }; }
    return { status: 404, body: { error: 'not found' } };
  };
}
/** The same as a fetch: what solana/phoenix-data.mjs is handed in tests. */
export const fetchOf = answer => async (url, init) => { const a = answer(String(url), init || {}); return new Response(typeof a.body === 'string' ? a.body : JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json', ...(a.headers || {}) } }); };
