/* 📐 Basis: the shapes the perps desk is answered in (solana/basis-http.mjs) and the small pure helpers its pages share. The helpers
   draw nothing and fetch nothing, so tests/basis-ui.test.mjs can hold them to hand-worked cases. */

export type BasisSource = { text: string; url: string; fixture: boolean }
export type BasisOff = { live: false; code: string; reason: string; source: BasisSource }
export type BasisFlag = { code: string; level?: 'block' | 'warn'; text: string }
export type BasisCost = { usd: number; buyBps: number | null; sellBps: number | null; fills: boolean; spreadBps: number | null; askUsd25: number; bidUsd25: number; ageS: number }
export type BasisRow = {
  venue: 'phoenix'; id: string; symbol: string; name: string; logo: string; color: string; kind: 'crypto' | 'rwa'; status: string; afterHours: boolean
  mark: number | null; index: number | null; basisBps: number | null; change24hPct: number | null
  funding: { nowBpsH: number | null; lastBpsH: number | null; avg24hBpsH: number | null; avg7dBpsH: number | null; sign: number; streakH: number; annualPct: number | null }
  carryBpsDay: { long: number; short: number } | null; oiUsd: number | null; volumeUsd: number | null; takerBps: number | null; maxLeverage: number | null; sigmaDayPct: number | null; strip: Array<number | null> | null
  cost: BasisCost | null; jupiter: { mark: number; borrowLongBpsDay: number; borrowShortBpsDay: number; costBps: number; gapBps: number | null } | null; flags: BasisFlag[]
}
export type BasisBoard = {
  live: true; at: number; source: BasisSource; refUsd: number; rows: BasisRow[]; count: number
  venues: { phoenix: { name: string; site: string; markets: number; ageS: { stats: number; terms: number; funding: number | null }; fundingError?: string; units: { fee: string | null; fundingNow: string | null } }; jupiter: { name: string; site: string; markets: number; error?: string; off?: boolean } }
  totals: { oiUsd: number; volumeUsd: number; paying: number; receiving: number }
}
export type BasisLevel = { price: number; size: number; cumUsd: number }
export type BasisMarket = {
  live: true; at: number; source: BasisSource; row: BasisRow
  market: { id: string; symbol: string; name: string; tickUsd: number | null; lot: number; takerBps: number | null; makerBps: number | null; tiers: Array<{ maxLeverage: number; maxBase: number; maxUsd: number | null }>; maintPct: number | null; isolatedOnly: boolean; oiBase: number | null; oiCapBase: number | null; fundingIntervalS: number; fundingCapBpsH: number | null; hours: { status: string; afterHours: boolean; reopen: boolean; lastIndex: number | null; band: { min: number | null; max: number | null } | null } | null; nextTransition: number | null }
  book: { ageS: number; mid: number; spreadBps: number; bids: BasisLevel[]; asks: BasisLevel[]; bidUsd: number; askUsd: number } | null; bookError?: string
  sizes: Array<{ usd: number; buyBps: number | null; sellBps: number | null; jupiterBps: number | null }>
  funding: { points: Array<{ t: number; bpsH: number }>; positiveShare: number | null; streakH: number; sign: number }; candles: Array<{ t: number; close: number }>; sigma: { dayPct: number | null; hours: number; error?: string }
  jupiter: { mark: number; openBps: number; closeBps: number; borrowLongBpsDay: number; borrowShortBpsDay: number; maxLeverage: number; availableUsd: { long: number; short: number } } | null
}
export type QuoteCost = { avg: number | null; best: number | null; worst: number | null; mid: number | null; halfSpreadBps: number | null; impactBps: number | null; slipBps: number | null; feeBps: number | null; totalBps: number | null; totalUsd: number | null; full: boolean; levels: number | null; limit: { bps: number; price: number; fitsUsd: number; fitsAll: boolean; roomUsd: number } | null }
export type QuoteRisk = { price: number | null; distPct: number | null; sigmas: number | null; touchPct: number | null; safe: boolean }
export type BasisReason = { code: string; text: string; [k: string]: unknown }
export type VenueQuote = {
  ok: boolean; venue: 'phoenix' | 'jupiter'; symbol: string; kind: 'book' | 'pool'; side: 'long' | 'short'; usd: number; leverage: number; days: number; collateralUsd: number | null; base: number | null; mark: number | null; index: number | null; basisBps: number | null; sigmaDayPct: number | null
  entry: QuoteCost | null; exit: QuoteCost | null; carry: { perDayBps: number; perDayUsd: number; overDaysUsd: number; annualPct: number; known: boolean } | null; margin: { maxLeverage: number | null; initialUsd: number | null; maintenanceUsd: number | null; maintPct: number | null } | null
  liq: QuoteRisk | null; liqAfter: QuoteRisk | null; breakEven: { bps: number; price: number | null; usd: number } | null; limits: { maxEntryBps: number; maxTouchPct: number; afterHours: boolean; minFill: number; minSigmas: number | null }; reasons: BasisReason[]
  order?: { taker: 'buy' | 'sell'; base: number; lots: number; limitPrice: number; limitTicks: number; limitAt: number | null; minLots: number; collateralUsd: number }
}
export type BasisQuote = {
  live: true; at: number; source: BasisSource; market: { id: string; symbol: string; name: string; logo: string; afterHours: boolean; status: string; maxLeverage: number | null }; bookAgeS: number | null
  funding: { usedBpsH: number | null; nowBpsH: number | null; avg24hBpsH: number | null; basis: 'avg24h' | 'last' | 'now' | null }; phoenix: VenueQuote; jupiter: VenueQuote | null
  compare: { best: string | null; saveUsd: number | null; rows: Array<{ venue: string; ok: boolean; inUsd: number; outUsd: number; carryUsd: number; costUsd: number; costBps: number }> }
}
export type BasisPromise = { limitPrice: number; limitTicks: number; lots: number; minLots: number; maxEntryBps: number; maxTouchPct: number; days: number }
export type BasisOpen = { transactionBase64?: string; versioned?: boolean; demo?: boolean; venue: 'phoenix'; market: { id: string; symbol: string; name: string }; quote: VenueQuote; wallet: { account: string; exists: boolean; freeUsd: number | null; walletUsdc: number | null; feeMultiplier: number; shared: boolean }; deposit: { usd: number }; promise: BasisPromise; simulated?: { ok: boolean; units: number | null }; note?: string; source: BasisSource }
export type BasisRefusal = { refused: true; error: string; code: string; reasons: BasisReason[]; quote: VenueQuote | null }
export type BasisWallet = { venue: 'phoenix'; wallet: string; account: string; walletUsdc: number | null; site: string; invite?: string; exists: boolean; canOpen: boolean; note?: string; collateralUsd?: number; freeUsd?: number; feeMultiplier?: number; positions?: Array<{ id: string; symbol: string; side: 'long' | 'short'; base: number; entry: number | null; valueUsd: number | null; pnlUsd: number | null; liq: number | null }>; source: BasisSource }
export type CarryRankRow = { symbol: string; name: string; logo: string; kind: 'crypto' | 'rwa'; afterHours: boolean; shortBpsDay: number; onPotPctYear: number | null; streakH: number; sign: number; spot: boolean; action: string; code: string; costBps: number | null }
export type CarryBars = { openBpsDay: number; closeBpsDay: number; lookbackH: number; rebalancePct: number }
export type CarryRank = { live: true; at: number; source: BasisSource; leverage: number; bars: CarryBars; spotBps: number; rows: CarryRankRow[]; paying: number }
export type CarryEvent = { t: number; type: 'open' | 'rebalance' | 'unwind'; price: number; costUsd: number; text: string }
export type CarrySim = {
  live: true; at: number; source: BasisSource; market: { id: string; symbol: string; name: string; logo: string; mark: number; spot: boolean }; potUsd: number; leverage: number; bars: CarryBars
  plan: { spotUsd: number; shortUsd: number; collateralUsd: number; yieldSharePct: number; units: number }; costs: { perpBps: number | null; spotBps: number; spotAssumed: boolean; roundTripUsd: number }
  funding: { nowBpsDay: number | null; avg24hBpsDay: number | null; avg7dBpsDay: number | null; streakH: number; sign: number }
  week: { hours: number; hoursIn: number; opens: number; unwinds: number; rebalances: number; fundingUsd: number; costsUsd: number; netUsd: number; netBps: number; annualPct: number | null; worstRoomPct: number | null; liquidated: boolean; events: CarryEvent[] } | null
  now: { action: 'open' | 'hold' | 'rebalance' | 'unwind' | 'wait'; code: string; text: string; fundingBpsDay: number | null; holding: boolean } | null; liq: { price: number; distPct: number; sigmas: number | null; touchPct7d: number | null } | null; flags: BasisFlag[]; note: string
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** A price with the digits its size needs: $97,412.60, $187.42, $1.0842, $0.8421, $0.00002137. */
export function pxText(v: number | null | undefined): string {
  if (!fin(v)) return '–'; const a = Math.abs(v); const s = v < 0 ? '−' : ''
  if (a >= 10 || a === 0) return `${s}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: a >= 100 ? 2 : 3 })}`
  return a >= 1 ? `${s}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` : `${s}$${Number(a.toPrecision(4))}`
}
/** A number with its sign written out: +0.20, −0.10, 0.00. `d` decimals. */
export function signed(v: number | null | undefined, d = 2): string { if (!fin(v)) return '–'; const a = Math.abs(v).toFixed(d); return Number(a) === 0 ? a : `${v > 0 ? '+' : '−'}${a}` }
/** Funding for an hour, in basis points of the position: +0.20 bps/h. */
export const fundingText = (bpsH: number | null | undefined): string => (fin(bpsH) ? `${signed(bpsH, Math.abs(bpsH) >= 1 ? 2 : 3)} bps/h` : '–')
/** A percent with one or two decimals and its sign. */
export const pctText = (v: number | null | undefined, d = 2): string => (fin(v) ? `${signed(v, d)}%` : '–')
/** A chance: under 0.1%, 1.3%, 34%. */
export function chanceText(pct: number | null | undefined): string { if (!fin(pct)) return '–'; return pct < 0.1 ? '<0.1%' : pct < 10 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%` }
/** Which side funding pays: positive funding is paid by longs to shorts. */
export const paidSide = (sign: number | null | undefined): 'short' | 'long' | 'none' => (!fin(sign) || sign === 0 ? 'none' : sign > 0 ? 'short' : 'long')
/** The side a market's funding paid over the last day: the sign of the average of its last 24 settled hours, the figure the carry column
    and the ticket work from. One hour can run against its day (thin markets flip hour to hour), so the last settled hour only decides
    when a day is not covered. The filter and the board's count both use this, so "shorts are paid" always shows a short that earned. */
export const paidOf = (r: BasisRow): 'short' | 'long' | 'none' => paidSide(fin(r.funding.avg24hBpsH) ? r.funding.avg24hBpsH : fin(r.funding.lastBpsH) ? r.funding.lastBpsH : r.funding.sign)
/** Days in words a ticket can carry: 1 day, 7 days, 12 hours. */
export const daysText = (d: number): string => (d < 1 ? `${Math.round(d * 24)} h` : d === 1 ? '1 day' : `${Number(d.toFixed(1))} days`)

export type BoardKind = 'all' | 'crypto' | 'rwa'
export type BoardPaid = 'any' | 'short' | 'long'
export type BoardSort = 'volume' | 'funding' | 'basis' | 'cost' | 'move' | 'oi'
export type BoardFilter = { q: string; kind: BoardKind; paid: BoardPaid; sort: BoardSort }
const key: Record<BoardSort, (r: BasisRow) => number | null> = { volume: r => r.volumeUsd, funding: r => (fin(r.funding.avg24hBpsH) ? Math.abs(r.funding.avg24hBpsH) : fin(r.funding.lastBpsH) ? Math.abs(r.funding.lastBpsH) : null), basis: r => (fin(r.basisBps) ? Math.abs(r.basisBps) : null), cost: r => (r.cost && fin(r.cost.buyBps) ? -r.cost.buyBps : null), move: r => r.sigmaDayPct, oi: r => r.oiUsd }
/** The board, narrowed and ordered. Every order is largest first, except cost (cheapest first); a row without the figure goes last. */
export function filterRows(rows: BasisRow[], f: BoardFilter): BasisRow[] {
  const q = f.q.trim().toLowerCase(); const k = key[f.sort]
  return rows.filter(r => (f.kind === 'all' || r.kind === f.kind) && (f.paid === 'any' || paidOf(r) === f.paid) && (!q || r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)))
    .map((r, i) => ({ r, i, v: k(r) })).sort((a, b) => (a.v === null ? (b.v === null ? a.i - b.i : 1) : b.v === null ? -1 : b.v - a.v || a.i - b.i)).map(x => x.r)
}
export type StripBar = { h: number; side: 'short' | 'long' | 'none' }
/** A week of funding as bars around a zero line. Heights are against the strip's own largest hour, with a floor so a quiet market does not shout. */
export function stripBars(strip: Array<number | null> | null | undefined, floor = 0.1): StripBar[] {
  if (!strip) return []; const top = Math.max(floor, ...strip.map(v => (fin(v) ? Math.abs(v) : 0)))
  return strip.map(v => (fin(v) && v !== 0 ? { h: Math.max(0.08, Math.abs(v) / top), side: v > 0 ? 'short' as const : 'long' as const } : { h: 0, side: 'none' as const }))
}
export type Ruler = { span: number; ticks: number[]; liqAt: number | null; limitAt: number | null; beyond: boolean; inside: boolean }
/**
 * The ticket's ruler: distance from the mark in days of normal movement. `sigmas` is where the liquidation price sits, `minSigmas`
 * where the trader's risk limit puts the line. The ruler is long enough to show both with a day to spare, and never shorter than 8.
 * Positions are fractions of its length; `beyond` when the liquidation price is off its end (or there is none), `inside` when it sits
 * closer than the limit allows.
 */
export function rulerOf({ sigmas, minSigmas, safe = false }: { sigmas: number | null | undefined; minSigmas: number | null | undefined; safe?: boolean }): Ruler {
  const far = Math.max(fin(sigmas) ? Math.min(sigmas, 40) : 0, fin(minSigmas) ? Math.min(minSigmas, 40) : 0); const span = Math.max(8, Math.min(24, Math.ceil(far + 1))); const step = span > 16 ? 4 : span > 8 ? 2 : 1
  const ticks: number[] = []; for (let x = step; x < span; x += step) ticks.push(x)
  const beyond = safe || (fin(sigmas) && sigmas > span)
  return { span, ticks, liqAt: !safe && fin(sigmas) && sigmas <= span ? sigmas / span : null, limitAt: fin(minSigmas) && minSigmas > 0 ? Math.min(1, minSigmas / span) : null, beyond, inside: !safe && fin(sigmas) && fin(minSigmas) && sigmas < minSigmas }
}
/** The short name of a reason; the server's own sentence, with the numbers, follows it on the page. */
export const REASON_LABEL: Record<string, string> = {
  entry: 'Costs more than your limit', liq: 'Too close to liquidation', hours: 'Its exchange is closed', status: 'Not open for positions', stale: 'Old figures', fee: 'Fee not read', margin: 'Margin not read', sigma: 'Movement not measured', book: 'No book to take', size: 'Too small', leverage: 'Too much leverage', cap: 'At its cap',
  account: 'Phoenix account', position: 'Already in this market', funds: 'Not enough collateral', simulation: 'Refused in simulation', venue: 'Could not be built', unknown: 'Not on the board', thin: 'Thin book', spot: 'No spot leg', cost: 'Cost not read',
}
export const SIZE_PRESETS = [1_000, 5_000, 10_000, 50_000] as const
export const DAY_PRESETS = [1, 3, 7, 30] as const
