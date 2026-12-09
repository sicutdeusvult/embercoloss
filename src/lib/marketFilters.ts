import type { Economics, Market, Quote } from './api'

export type MarketView = 'all' | 'trending' | 'new' | 'graduated' | 'watch'
export type PairCategory = 'all' | 'stocks' | 'memes' | 'crypto'
export type MarketSort = 'volume' | 'cap' | 'newest' | 'progress' | 'holders' | 'fees'

/** A PreStock (tokenized pre-IPO share): the provider says so, or a "Pre…" vanity mint with the issuer in its name. They are stocks for every
 *  other filter; the pairs page gives them their own tab (ui.136). */
export const isPreStock = (quote?: Quote): boolean => /^prestocks?$/i.test(quote?.provider || '') || (/^Pre[1-9A-HJ-NP-Za-km-z]{28,}$/.test(quote?.mint || '') && /prestock/i.test(quote?.name || ''))
/** ui.257: a pre-IPO pair of either issuer (PreStocks, Tessera): what the Pre-IPO tab lists and the IPO Bell module runs on. */
export const isTessera = (quote?: Quote): boolean => /^tessera$/i.test(quote?.provider || '')
export const isPreIpo = (quote?: Quote): boolean => isPreStock(quote) || isTessera(quote)
/** ui.258: why a pair cannot be picked right now. A fee-charging Token-2022 pair (every PreStock and Tessera mint so far) needs Meteora's token
 *  badge ('badge': Meteora creates it; the server re-checks every ten minutes) and the 0.2.2 program with SDK 2.0 ('v2': live since 16 October 2026; the server must run SDK 2.0, which
 *  `economics.toll.ready` reports). null: open. */
export type PairLock = 'badge' | 'v2' | null
export function pairLock(quote?: Quote, econ?: Economics | null): PairLock {
  if (econ?.launchEngine === 'dlmm') return quote?.launch && quote.launch.open === false ? 'badge' : null /* 🟣 a DLMM Pro launch pool takes its fees in the pair token, which Meteora allows for SOL, USDC and the tokens it has whitelisted */
  if (!quote?.needsConfig2) return null
  if (quote.hasBadge === false) return 'badge'
  return econ?.toll?.ready ? null : 'v2'
}
export function pairCategory(quote?: Quote): Exclude<PairCategory, 'all'> {
  if (quote?.kind === 'stock' || quote?.group === 'stocks') return 'stocks'
  if (quote?.kind === 'meme' || quote?.provider?.toLowerCase() === 'meme') return 'memes'
  return 'crypto'
}
const finite = (value?: number | null): number => Number.isFinite(value) ? Number(value) : 0

/** Derive the visible list without mutating the shared API cache. */
export function filterMarkets(markets: readonly Market[], options: {
  query?: string; view?: MarketView; pair?: PairCategory; mode?: string;
  sort?: MarketSort; watch?: readonly string[]; quoteOf?: (mint: string) => Quote | undefined;
} = {}): Market[] {
  const { query = '', view = 'all', pair = 'all', mode = 'all', sort = 'volume', watch = [], quoteOf } = options
  const text = query.trim().toLowerCase()
  const watched = new Set(watch)
  const result = markets.filter(m => {
    if (m.suspect) return false
    if (text && !`${m.name} ${m.symbol} ${m.quoteTicker} ${m.mint} ${m.pool}`.toLowerCase().includes(text)) return false
    if (mode === 'paybox') { if (m.custodial?.via !== 'paybox') return false } /* 🤖 ui.291: the coins agents launched through PayBox */
    else if (mode === 'seeker') { if (m.custodial?.via !== 'seeker') return false } /* 📱 ui.325: the coins launched from Ember for Seeker */
    else if (mode === 'poly') { if (m.via !== 'poly') return false } /* 🔵 ui.330: the coins launched from a POLY draft */
    else if (mode === 'window') { if (!(m.mode === 'basket' && m.window)) return false } /* 🪟 the Discount Window coins: Stock Baskets that carry a window */
    else if (mode !== 'all' && m.mode !== mode) return false
    if (view === 'graduated' && !m.graduated) return false
    if (view === 'watch' && !watched.has(m.pool)) return false
    if (pair !== 'all') {
      const quote = quoteOf?.(m.quoteMint)
      const category = quote ? pairCategory(quote) : /(?:x|pre)$/i.test(m.quoteTicker) ? 'stocks' : 'crypto'
      if (category !== pair) return false
    }
    return true
  })
  const keys: Record<MarketSort, (m: Market) => number> = {
    volume: m => finite(m.volume24hUsd), cap: m => finite(m.marketCapUsd),
    newest: m => finite(m.createdAt), progress: m => finite(m.progress),
    holders: m => finite(m.holders), fees: m => finite(m.allTime?.feesUsd ?? m.fees24hUsd),
  }
  const key = keys[view === 'new' ? 'newest' : view === 'trending' ? 'volume' : sort] || keys.volume
  // Featured coins ($EMBER) are pinned to the top of every list, then the chosen key. The default key is market cap (highest first).
  const rank = (m: Market) => (m.featured ? 1 : 0)
  return result.sort((a, b) => rank(b) - rank(a) || key(b) - key(a) || a.pool.localeCompare(b.pool))
}

export function paginate<T>(rows: readonly T[], page: number, pageSize: number) {
  const size = Math.max(1, Math.floor(finite(pageSize)))
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const current = Math.min(pages - 1, Math.max(0, Math.floor(finite(page))))
  return { pages, current, visible: rows.slice(current * size, (current + 1) * size),
    first: rows.length ? current * size + 1 : 0, last: Math.min((current + 1) * size, rows.length) }
}

/** The detail panel must never retain a hidden or disabled token after filtering. */
export function selectedPair(rows: readonly Quote[], mint: string): Quote | undefined {
  const enabled = rows.filter(q => q.enabled !== false)
  return enabled.find(q => q.mint === mint) || enabled[0]
}
