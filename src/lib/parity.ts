// ⚖️ Parity on the page: the shapes the server answers with (solana/parity-http.mjs) and the little arithmetic the screen does itself.
// Everything the desk measures is a distance from par, so everything it draws is drawn from a centre line: the rail of the whole
// board, the gauge in each row, the pools of one token, the history of the gap. This file turns basis points into those positions.
// Pure: tests/parity-ui.test.mjs runs it without a browser.

export type ParityLevel = 'ok' | 'caution' | 'avoid'
export type SessionId = 'regular' | 'pre' | 'post' | 'overnight' | 'closed'
export interface ParityFlag { code: string; level: 'info' | 'warn' | 'block'; text: string }
export interface ParitySession { id: SessionId; label: string; regular: boolean; trading: boolean; holiday: boolean; early: boolean; nextOpenAt: number; lastCloseAt: number; sinceCloseS: number; untilOpenS: number }
export interface ParityAttribution { text: string; url: string; covers: string; fixture?: boolean /* the server reads a test upstream, not Coingecko: the page says so in place of the credit */; host?: string }
export interface ParityReference { usd: number; source: string; at: number | null; ageS: number | null; confBps: number | null; check: { source: string; usd: number; at: number | null; disagreeBps: number } | null }
export interface ParityRow {
  mint: string; symbol: string; name: string; icon: string; issuer: string; underlying: string; underlyingName: string; kind: string; decimals: number | null; rwaId: string
  price: { rawUsd: number | null; shareUsd: number | null; basis: 'raw' | 'scaled'; at: number | null }
  multiplier: { value: number; known: boolean; source: string; pending: { value: number; effectiveAt: number; inS: number; changeBps: number } | null }
  reference: ParityReference | null; premiumBps: number | null; level: ParityLevel; flags: ParityFlag[]
  /* `complete: false`: only the token's deepest pool is counted so far (the server reads the others a few tokens a board), so the depth is a floor */
  liquidity: { reserveUsd: number | null; buySideUsd: number; sellSideUsd: number; pools: number; exact: boolean; complete?: boolean; feeBps: number | null; buy50Usd: number; sell50Usd: number; spreadBps: number | null }
  topPool: { address: string; dex: string; name: string; against?: string /* the mint on the other side */; counted?: boolean } | null; volume24hUsd: number | null; lastTradeAt: number | null; quietS: number | null
}
export interface ParityBasis { basis: 'raw' | 'scaled'; measured: boolean; evidence: number; medianZ: number | null; note: string }
export interface ParityBoard {
  live: true; at: number; session: ParitySession; basis: ParityBasis; rows: ParityRow[]
  summary: { tokens: number; priced: number; medianPremiumBps: number | null; discounts: number; premiums: number; ok: number; caution: number; avoid: number; liquidityUsd: number; volume24hUsd: number; counted?: number }
  sources: { coingecko: { at: number; stale: boolean; errors: string[] }; pools?: { counted: number; of: number; read: number; requests: number; error: string }; directory: { at: number; stale: boolean; error: string }; multipliers: { from: string; rpc: string; error: string }; pyth: { on: boolean; prices: number; error: string } }
  attribution: ParityAttribution
}
export interface ParityOff { live: false; code: string; reason: string; attribution: ParityAttribution }
export interface ParityPool { address: string; dex: string; name: string; shareUsd: number | null; premiumBps: number | null; offBps: number | null; buySideUsd: number | null; sellSideUsd: number | null; reserveUsd: number | null; feePct: number | null; volume24hUsd: number | null; volume1hUsd: number | null; buys1h: number | null; sells1h: number | null; lastTradeAt: number | null; tradedWithinS?: number | null /* no time of the last trade was sent for this pool: the shortest window that holds a trade, in seconds */; idle24h?: boolean; counted: boolean; out?: '' | 'quote' | 'idle' | 'small' /* why it is not counted */; against?: string /* the token on the other side: a name the desk knows (USDC, SOL) or a mint */ }
export interface ParityLadderStep { budgetBps: number; buyUsd: number; sellUsd: number }
export interface ParityAsset {
  live: true; at: number; row: ParityRow; session: ParitySession; basis: ParityBasis; pools: ParityPool[]
  consensus: { shareUsd: number | null; pools: number; spreadBps: number | null }
  depth: { buySideUsd: number; sellSideUsd: number; tokenBalance: number; pools: number; exact: boolean; feeBps: number | null; ladder: ParityLadderStep[] }
  candles: Array<{ t: number; o: number | null; h: number | null; l: number | null; c: number | null; v: number | null }> | null
  trades: Array<{ tx: string; at: number | null; side: string; usd: number | null; shareUsd: number | null; wallet: string }> | null
  token: { gtScore: number | null; gtVerified: boolean; holders: number | null; distribution: Record<string, string> | null; mintAuthority: string | null; freezeAuthority: string | null; coingeckoId: string } | null
  rwa: { id: string; name: string; assetType: string; slug: string; marketPriceUsd: number | null; marketCapUsd: number | null; volume24hUsd: number | null; perps: { openInterestUsd: number | null; volume24hUsd: number | null } | null; tokens: number; siblings: Array<{ symbol: string; name: string; issuer: string; mint: string; onBoard: boolean; premiumBps: number | null; buySideUsd: number | null; self: boolean; chains: number }> } | null
  venues: Array<{ base: string; target: string; venue: string; venueId: string; lastUsd: number | null; volumeUsd: number | null; spreadPct: number | null; depthUpUsd: number | null; depthDownUsd: number | null; lastTradedAt: number | null; stale: boolean; anomaly: boolean; url: string }> | null
  history: Array<[number, number, number, number]>; errors: Record<string, string>; attribution: ParityAttribution
}
export interface ParityGate { ok: boolean; premiumBps: number | null; impactBps: number | null; effectiveBps: number | null; capBps: number; reasons: Array<{ code: string; text: string }> }
export interface ParitySize { live: true; at: number; row: ParityRow; session: ParitySession; side: 'buy' | 'sell'; usd: number; pay: { symbol: string; amount: number; priceUsd: number } | null; impactBps: number | null; effectiveBps: number | null; feeBps: number | null; depth: { buySideUsd: number; sellSideUsd: number; pools: number; exact: boolean }; ladder: ParityLadderStep[]; gate: ParityGate | null; note: string; attribution: ParityAttribution }
export interface ParityGuard { ok: boolean; capBps: number; sessions: SessionId[]; session: string; reference: ParityReference | null; multiplier: number; boardPremiumBps: number | null; gate?: ParityGate; reasons: Array<{ code: string; text: string }>; paidUsd?: number; quotePremiumBps?: number | null; worstPremiumBps?: number | null; slippageBps?: number }
export interface ParityBuy { transactionBase64?: string; versioned?: boolean; demo?: boolean; note?: string; row: ParityRow; guard: ParityGuard; pay?: { symbol: string; mint: string; amount: string; priceUsd: number }; quote?: { tokens: number; minimumTokens: number; shares: number; priceImpactPct: number; route: string[]; slippageBps: number; platformFeeBps: number }; warnings?: string[]; attribution: ParityAttribution }
export interface ParityRefusal { refused: true; error: string; code: string; guard: ParityGuard | null }
export interface WindowDecision { mint: string; ticker: string; underlying: string; ok: boolean; premiumBps: number | null; impactBps: number | null; effectiveBps: number | null; reference: { usd: number; source: string; ageS: number | null } | null; codes: string[]; reasons: Array<{ code: string; text: string }>; why: string; fill?: WindowFill }
/** What a buy came to, written onto the round once the keeper has traded: the premium the wallet actually paid over the share, or why the buy did not land. */
export type WindowFill = { bought: true; sig: string; tokens: number; paidUsd: number | null; realizedBps: number | null; quoteBps: number | null; worstBps: number | null; slippageBps: number | null } | { bought: false; code: string; error: string }
export interface WindowPlan { at: number; session: string; sessionLabel: string; capBps: number; sessions: string; potUsd: number; sliceUsd: number; assets: number; open: number; closed: number; spendUsd: number; carryUsd: number; error?: string; decisions: WindowDecision[]; bought?: number; missed?: number; spentUsd?: number | null }
export interface WindowSim { live: true; simulated: true; plan: WindowPlan; unknown: string[]; options: { caps: number[]; sessions: string[] }; ready: { enabled: boolean; ready: boolean; why: string }; attribution: ParityAttribution }
export interface WindowView { pool: string; mint: string; symbol: string; capBps: number; capText: string; sessions: string; sessionIds: SessionId[]; ready: { enabled: boolean; ready: boolean; why: string }; last: WindowPlan | null; rounds: WindowPlan[]; totals: { rounds: number; bought: number; waited: number }; assets: number; now: WindowPlan | null; nowError: string; attribution: ParityAttribution }
/** What a wallet made on one token, as Coingecko counts it from the swaps it indexed. A figure it did not send is null. */
export interface ParityWalletPnl { avgBuyUsd: number | null; avgSellUsd: number | null; buys: number | null; sells: number | null; boughtUsd: number | null; soldUsd: number | null; realizedUsd: number | null; unrealizedUsd: number | null }
export interface ParityWalletRow { mint: string; symbol: string; underlying: string; underlyingName: string; issuer: string; icon: string; tokens: number; shares: number; marketUsd: number | null; parUsd: number | null; gapUsd: number | null; premiumBps: number | null; level: ParityLevel; sell50Usd: number; change24hPct: number | null; sharePct: number | null /* its part of the wallet's tokenized stocks */; pnl: ParityWalletPnl | null }
/** One swap of the wallet in a token of the desk. `gapBps`: what it paid per share against the share's price in the desk's sample nearest the trade (null: the record has none near enough). */
export interface ParityWalletTrade { tx: string; at: number; side: 'buy' | 'sell'; mint: string; symbol: string; tokens: number | null; usd: number | null; shareUsd: number | null; gapBps: number | null; referenceUsd: number | null; session: SessionId; dex: string; pool: string }
/** One side of the week's swaps: how many, their dollars, how many the desk's record covers, and what those paid against the share (weighted by size). */
export interface ParityPaid { n: number; usd: number; covered: number; coveredUsd: number; gapBps: number | null }
export interface ParityWallet { live: true; at: number; address: string; rows: ParityWalletRow[]; closed: Array<{ mint: string; symbol: string; underlying: string; icon: string } & ParityWalletPnl>; totals: { marketUsd: number; parUsd: number; gapUsd: number; realizedUsd: number | null; unrealizedUsd: number | null }
  wallet: { totalUsd: number | null; holdings: number; stocksPct: number | null; updatedAt: number | null }; pnl: { read: boolean; tokens?: number | null; realizedUsd?: number | null; unrealizedUsd?: number | null }
  trades: { read: boolean; days: number; swaps: number | null; rows: ParityWalletTrade[]; more: number; oldestAt: number | null; recordFrom: number | null; toleranceS: number; bought: ParityPaid; sold: ParityPaid }; gaps: string[]; session: ParitySession; attribution: ParityAttribution }
/* 🧲 the movers: Coingecko's megafilter for coins orders the tokenized stocks on Solana by how far each moved; the desk lays its own reading over each */
export type MoversWindow = '1h' | '24h' | '7d' | '14d' | '30d'
/** What the desk knows of a mover it carries. `then`, `gapChangeBps` and `shareMovePct` come from the desk's own record and are null when it does not reach back over the window. */
export interface ParityMoverDesk { symbol: string; underlying: string; underlyingName: string; issuer: string; premiumBps: number | null; level: ParityLevel; flag: string; buy50Usd: number; poolsVolume24hUsd: number | null; shareUsd: number | null; referenceUsd: number | null; then: { at: number; premiumBps: number; referenceUsd: number | null } | null; gapChangeBps: number | null; shareMovePct: number | null }
export interface ParityMover { id: string; rank: number /* its place in Coingecko's order on its side: 1 moved the most */; symbol: string; name: string; image: string; mint: string; movePct: number | null; changePct: Record<string, number>; priceUsd: number | null; marketCapUsd: number | null; volume24hUsd: number | null; desk: ParityMoverDesk | null /* null: a coin Coingecko lists that the desk does not carry */ }
export interface ParityMoversSide { total: number | null /* every coin that passes, by Coingecko's count */; more: boolean; read: number /* how many of them the desk read */; onDesk: number /* and how many of those it carries */; rows: ParityMover[] }
interface ParityMoversHead { live: true; window: MoversWindow; category: string; categories: string[]; minVolumeUsd: number; windows: MoversWindow[]; volumes: number[]; source: string; attribution: ParityAttribution }
export interface ParityMovers extends ParityMoversHead { available: true; at: number; boardAt: number; session: ParitySession; stale: boolean; perSide: number; up: ParityMoversSide; down: ParityMoversSide; counts: { onDesk: number; offDesk: number; desk: number }; gaps: string[] }
/** The megafilter is a paid plan's endpoint: on a key that does not carry it the answer is this, with the reason in words. */
export interface ParityMoversOff extends ParityMoversHead { available: false; code: string; reason: string }
export interface ParityStatus { configured: boolean; plan: string; host: string; demo: boolean; key: { plan: string; rateLimitPerMinute: number | null; monthlyCredit: number | null; usedThisMonth: number | null; remainingThisMonth: number | null } | null; keyError: string; usage: { calls: number; ok: number; errors: number; cacheHits: number; staleServed: number; lastError: string; byFamily: Record<string, number> }; basis: ParityBasis; window: { enabled: boolean; ready: boolean; why: string }; sampler: { on: boolean; everySec: number; tokensWithHistory: number }; movers?: { available: boolean; categories: string[]; everySec: number; tied: number }; census?: { tokens: number; pools: number; perBoard: number; everyHours: number; poolsPerToken: number; poolsMax: number; okAt: number | null; error: string } }

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** A move in percent, as the movers print it: "+2.40%", "−3.80%", "+12.5%", "+140%", an en dash for "unknown". */
export function moveText(pct: number | null | undefined): string { if (!fin(pct)) return '–'; const a = Math.abs(pct); const s = pct > 0 ? '+' : pct < 0 ? '−' : ''; return `${s}${a >= 100 ? a.toFixed(0) : a >= 10 ? a.toFixed(1) : a.toFixed(2)}%` }
/** Which way a move went. Under a two-hundredth of a percent prints as 0.00% and is flat. */
export const moveSide = (pct: number | null | undefined): 'up' | 'down' | 'flat' | 'none' => (!fin(pct) ? 'none' : pct >= 0.005 ? 'up' : pct <= -0.005 ? 'down' : 'flat')
/** The stretch a mover's move is measured over, in the page's words. */
export const MOVERS_WINDOW_LABEL: Record<MoversWindow, string> = { '1h': '1 hour', '24h': '24 hours', '7d': '7 days', '14d': '14 days', '30d': '30 days' }
/** What the visitor chose, held to what the server offers: a window or a floor it does not know falls back to the first choice (a day, $10,000). */
export function moversPick(p: { window?: string; minVolume?: number; category?: string } | null | undefined, offer: { windows: readonly string[]; volumes: readonly number[]; categories: readonly string[] }): { window: MoversWindow; minVolume: number; category: string } {
  const window = (offer.windows.includes(String(p?.window)) ? String(p?.window) : offer.windows.includes('24h') ? '24h' : offer.windows[0] || '24h') as MoversWindow
  const minVolume = offer.volumes.includes(Number(p?.minVolume)) ? Number(p?.minVolume) : offer.volumes.includes(10_000) ? 10_000 : offer.volumes[0] ?? 0
  return { window, minVolume, category: offer.categories.includes(String(p?.category)) ? String(p?.category) : offer.categories[0] || '' }
}
/** A round amount as a choice reads: $10K, $100K, $1M, $2.5M. For the floors of a list, where usdShort's decimals would only be noise. */
export function usdRound(v: number | null | undefined): string { if (!fin(v)) return '–'; const a = Math.abs(v); const s = v < 0 ? '−' : ''; const n = (x: number) => String(Number(x.toFixed(2))); return a >= 1e9 ? `${s}$${n(a / 1e9)}B` : a >= 1e6 ? `${s}$${n(a / 1e6)}M` : a >= 1e3 ? `${s}$${n(a / 1e3)}K` : `${s}$${n(a)}` }
/** A category id as a chip's words when Coingecko's own name is not at hand: "xstocks-ecosystem" → "Xstocks ecosystem". */
export const categoryText = (id: string): string => { const s = String(id || '').replace(/[-_]+/g, ' ').trim(); return s ? s[0].toUpperCase() + s.slice(1) : '' }

/** "+12 bps" under one percent, "+1.20%" over it, an en dash for "unknown". The same words the server writes in its sentences. */
export function bpsText(bps: number | null | undefined): string { if (!fin(bps)) return '–'; const s = bps > 0 ? '+' : bps < 0 ? '−' : ''; const a = Math.abs(bps); return a < 100 ? `${s}${a < 10 ? a.toFixed(1) : a.toFixed(0)} bps` : `${s}${(a / 100).toFixed(2)}%` }
/** Which side of par a gap is on. Under a tenth of a basis point is par. */
export const sideOf = (bps: number | null | undefined): 'under' | 'over' | 'par' | 'none' => (!fin(bps) ? 'none' : bps < -0.1 ? 'under' : bps > 0.1 ? 'over' : 'par')
/** A gauge: how far from the centre a bar reaches, as a share (0 to 1) of half the track. `span` is the gap that fills the half. */
export function gaugeOf(bps: number | null | undefined, span = 100): { side: 'under' | 'over' | 'par' | 'none'; reach: number; clipped: boolean } { const side = sideOf(bps); if (!fin(bps) || side === 'par' || side === 'none') return { side, reach: 0, clipped: false }; const r = Math.abs(bps) / span; return { side, reach: Math.min(1, r), clipped: r > 1 } }

export interface RailDot { mint: string; symbol: string; x: number; y: number; r: number; bps: number; side: 'under' | 'over' | 'par'; level: ParityLevel; clipped: boolean }
/**
 * The rail: every priced token as a dot at its gap, on one axis with par in the middle. Deeper pools draw larger dots. Dots that would
 * overlap are stacked away from the axis, first above, then below, so a crowded market reads as a swarm around its level and an outlier
 * stands alone. A gap beyond `span` is pinned at the edge and marked `clipped` (the page counts those in words).
 *   width   the drawing's width in pixels · span  the gap, in basis points, at each end of the axis
 * Answers the dots and the height the swarm needs above and below the axis.
 */
export function railLayout(rows: ParityRow[], { width, span = 100, pad = 14, minR = 3.5, maxR = 10 }: { width: number; span?: number; pad?: number; minR?: number; maxR?: number }): { dots: RailDot[]; up: number; down: number; clippedUnder: number; clippedOver: number } {
  const half = Math.max(1, width / 2 - pad); const centre = width / 2; const priced = rows.filter(r => fin(r.premiumBps))
  const deepest = Math.max(1, ...priced.map(r => r.liquidity?.buySideUsd || 0)); const dots: RailDot[] = []; let up = 0, down = 0, clippedUnder = 0, clippedOver = 0
  const ordered = [...priced].sort((a, b) => (b.liquidity?.buySideUsd || 0) - (a.liquidity?.buySideUsd || 0)) // the deepest sit on the axis, the shallow ones stack around them
  for (const row of ordered) {
    const bps = row.premiumBps as number; const clipped = Math.abs(bps) > span; if (clipped) { if (bps < 0) clippedUnder++; else clippedOver++ }
    const x = centre + Math.max(-1, Math.min(1, bps / span)) * half; const r = minR + (maxR - minR) * Math.sqrt(Math.max(0, row.liquidity?.buySideUsd || 0) / deepest)
    let y = 0; for (let step = 0; step < 400; step++) { const k = Math.ceil(step / 2) * (step % 2 ? -1 : 1); const cand = k * 3; if (!dots.some(d => (d.x - x) ** 2 + (d.y - cand) ** 2 < (d.r + r + 1.5) ** 2)) { y = cand; break } }
    const side = sideOf(bps); dots.push({ mint: row.mint, symbol: row.symbol, x, y, r, bps, side: side === 'none' ? 'par' : side, level: row.level, clipped }); up = Math.max(up, -y + r); down = Math.max(down, y + r)
  }
  return { dots, up, down, clippedUnder, clippedOver }
}

/** "36 s", "4 min", "2 h", "3 d": an age or a wait, in the largest unit that says it. */
export function spanText(seconds: number | null | undefined): string { if (!fin(seconds) || seconds < 0) return '–'; if (seconds < 90) return `${Math.round(seconds)} s`; if (seconds < 5400) return `${Math.round(seconds / 60)} min`; if (seconds < 172_800) return `${Math.round(seconds / 3600)} h`; return `${Math.round(seconds / 86_400)} d` }
/** A dollar amount for a table: $8.3K, $1.66M, $940. */
/** Dollars with their sign, for a gain or a loss: "+$74.20", "−$45.00". */
export function signedUsd(v: number | null | undefined): string { if (!fin(v)) return '–'; const a = Math.abs(v); const body = a >= 10_000 ? usdShort(a) : `$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; const zero = a < 0.005; return `${zero ? '' : v > 0 ? '+' : '−'}${body}` }
/** A holding's value: to the cent up to a hundred thousand dollars, rounded above it ("$1.23M"), so a large wallet does not push its own table off a phone. */
export function valueText(v: number | null | undefined): string { return fin(v) && Math.abs(v) >= 100_000 ? usdShort(v) : priceText(v) }
/** A count of tokens or shares: every digit that matters for a small holding, rounded for a large one. */
export function qtyText(v: number | null | undefined): string { if (!fin(v)) return '–'; const a = Math.abs(v); const s = v < 0 ? '−' : ''; return s + (a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1e5 ? `${(a / 1e3).toFixed(1)}K` : a.toLocaleString('en-US', { maximumFractionDigits: a >= 1000 ? 2 : a >= 1 ? 6 : 8 })) }
/** The Solana address in what somebody pasted: the address itself, or the last one in a link to a wallet's page. '' when there is none. A transaction signature (87 or 88 characters) is not an address cut short. */
export function walletIn(text: string | null | undefined): string { const m = (String(text ?? '').trim().match(/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/g) || []).filter(x => base58Bytes(x) === 32); return m.length ? m[m.length - 1] : '' }
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
/** How many bytes a base58 string stands for (-1 when a character is not base58). A Solana address is 32 of them. */
export function base58Bytes(text: string): number { const bytes: number[] = []; for (const ch of text) { let carry = B58.indexOf(ch); if (carry < 0) return -1; for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 0xff; carry >>= 8 } while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8 } } let zeros = 0; for (const ch of text) { if (ch === '1') zeros++; else break } return zeros + bytes.length }
/** An address of an Ethereum-style chain, which a visitor may paste here by mistake. */
export function isEvmAddress(text: string | null | undefined): boolean { return /^0x[0-9a-fA-F]{40}$/.test(String(text ?? '').trim()) }
export function usdShort(v: number | null | undefined): string { if (!fin(v)) return '–'; const a = Math.abs(v); const s = v < 0 ? '−' : ''; if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`; if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`; if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`; return `${s}$${a.toFixed(a >= 100 ? 0 : 2)}` }
/** A price: two decimals from a dollar up, more below. */
export function priceText(v: number | null | undefined): string { if (!fin(v)) return '–'; const a = Math.abs(v); const s = v < 0 ? '−' : ''; return a >= 1 || a === 0 ? `${s}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${s}$${Number(a.toPrecision(4))}` }

export type BoardSort = 'volume' | 'gap' | 'discount' | 'premium' | 'depth' | 'name'
export interface BoardFilter { q: string; issuer: string; buyable: boolean; sort: BoardSort }
/** The issuers on the board, the most common first. */
export function issuersOf(rows: ParityRow[]): string[] { const n = new Map<string, number>(); for (const r of rows) if (r.issuer) n.set(r.issuer, (n.get(r.issuer) || 0) + 1); return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(e => e[0]) }
/** The board as the visitor asked to see it. A token without a gap sorts last under every order that is about the gap. */
export function filterRows(rows: ParityRow[], f: BoardFilter): ParityRow[] {
  const q = f.q.trim().toLowerCase(); const out = rows.filter(r => (!q || r.symbol.toLowerCase().includes(q) || r.underlying.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || r.underlyingName.toLowerCase().includes(q) || r.mint === f.q.trim()) && (!f.issuer || r.issuer === f.issuer) && (!f.buyable || r.level !== 'avoid'))
  const gap = (r: ParityRow) => (fin(r.premiumBps) ? r.premiumBps : null); const last = Number.POSITIVE_INFINITY
  const by: Record<BoardSort, (a: ParityRow, b: ParityRow) => number> = {
    volume: (a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0),
    gap: (a, b) => Math.abs(gap(b) ?? -1) - Math.abs(gap(a) ?? -1),
    discount: (a, b) => (gap(a) ?? last) - (gap(b) ?? last),
    premium: (a, b) => (gap(b) ?? -last) - (gap(a) ?? -last),
    depth: (a, b) => (b.liquidity?.buySideUsd || 0) - (a.liquidity?.buySideUsd || 0),
    name: (a, b) => a.symbol.localeCompare(b.symbol),
  }
  return out.sort(by[f.sort] || by.volume)
}

/** A line through the samples of the gap, as an SVG path in a box of `w` by `h`, with where par sits in it. The vertical scale is symmetric
 *  around par and at least ±`floor` basis points, so a quiet day does not look like a storm. */
export function gapPath(points: Array<[number, number, number, number]>, w: number, h: number, floor = 25): { d: string; zeroY: number; span: number; from: number; to: number } | null {
  const pts = points.filter(p => fin(p[0]) && fin(p[1])); if (pts.length < 2) return null; const from = pts[0][0], to = pts[pts.length - 1][0]; if (to <= from) return null
  const span = Math.max(floor, ...pts.map(p => Math.abs(p[1]))) * 1.1; const x = (t: number) => (t - from) / (to - from) * w; const y = (b: number) => h / 2 - b / span * (h / 2)
  return { d: pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(''), zeroY: h / 2, span, from, to }
}
/** The closes of the candles as an SVG path, with the low and the high it spans. */
export function closePath(candles: Array<{ t: number; c: number | null }>, w: number, h: number): { d: string; lo: number; hi: number; from: number; to: number } | null {
  const pts = candles.filter(c => fin(c.t) && fin(c.c)) as Array<{ t: number; c: number }>; if (pts.length < 2) return null; const from = pts[0].t, to = pts[pts.length - 1].t; if (to <= from) return null
  let lo = Math.min(...pts.map(p => p.c)), hi = Math.max(...pts.map(p => p.c)); if (hi === lo) { hi *= 1.001; lo *= 0.999 } const m = (hi - lo) * 0.08; lo -= m; hi += m
  return { d: pts.map((p, i) => `${i ? 'L' : 'M'}${((p.t - from) / (to - from) * w).toFixed(1)},${(h - (p.c - lo) / (hi - lo) * h).toFixed(1)}`).join(''), lo, hi, from, to }
}

/** A window of trade counts in words: 300 → "5 min", 21600 → "6 h". Pure. */
export const windowText = (s: number): string => (s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`)
/** The short name of each reason the desk or the gate gives (the server's own sentence, with the numbers, is shown beside it). */
export const FLAG_LABEL: Record<string, string> = {
  'no-price': 'No onchain price', 'no-reference': 'No reference price', 'stale-reference': 'Stale reference', 'reference-disagree': 'References disagree', 'market-closed': 'Market closed', 'off-hours': 'Outside regular hours',
  'multiplier-unknown': 'Multiplier unknown', 'multiplier-pending': 'Multiplier change ahead', 'multiplier-mismatch': 'Multiplier mismatch', 'no-depth': 'No depth', 'too-thin': 'Too thin', thin: 'Thin', 'depth-estimated': 'Depth estimated', 'depth-partial': 'Deepest pool only',
  'no-trades': 'No recent trades', quiet: 'Quiet', 'pools-disagree': 'Pools disagree', 'pools-apart': 'Pools apart', 'price-pool': 'Price from an odd pool', anomaly: 'Far from the share', 'stale-data': 'Data not live', session: 'Session not allowed', impact: 'Size moves the price', spread: 'Pools too far apart',
  'over-cap': 'Over the cap', 'no-premium': 'Gap unknown', unknown: 'Not on the desk', 'not-on-desk': 'Not on the desk', 'no-room': 'No room under the cap', 'no-quote': 'No quote', 'no-value': 'Cannot be valued', 'no-decimals': 'Decimals unknown', 'module-off': 'Module off', 'desk-unreadable': 'Desk unreadable', swap: 'Swap did not land', 'no-size': 'Nothing to spend',
}
/** Why a pool on a token's page is not counted, in the table's own small print. */
export const POOL_OUT_LABEL: Record<string, string> = { quote: 'not counted: not against a paying token', idle: 'not counted: no trade in a day', small: 'not counted: too small' }
export const SESSION_LABEL: Record<SessionId, string> = { regular: 'Regular session', pre: 'Pre-market', post: 'After hours', overnight: 'Overnight session', closed: 'Market closed' }
export const LEVEL_LABEL: Record<ParityLevel, string> = { ok: 'Buyable', caution: 'Careful', avoid: 'Not buyable' }
