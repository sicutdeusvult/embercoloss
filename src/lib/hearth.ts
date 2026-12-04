/* HEARTH · small things the look's own pages share. */
import { useEffect, useRef, useState } from 'react'
import type { FeedEvent } from './api'

/** Has the person asked for less motion? Asked each time: the setting can change while the page is open. */
export const calm = () => typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)

/** A figure that counts up to its value when it first shows, and moves on to the next value when it changes. With less motion asked for it is simply there. */
export function useCountUp(target: number, ms = 1100) {
  const [shown, setShown] = useState(0); const from = useRef(0)
  useEffect(() => {
    if (!Number.isFinite(target)) return
    if (calm()) { from.current = target; setShown(target); return }
    const a = from.current, t0 = performance.now(); let raf = 0
    const step = (now: number) => { const k = Math.min(1, (now - t0) / ms); const v = a + (target - a) * (1 - Math.pow(1 - k, 3)); from.current = v; setShown(v); if (k < 1) raf = requestAnimationFrame(step) }
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return shown
}

/* ---------- the feed, as the look reads it ----------
   The feed is live data from the server and it is wider than its type: an event may be about no coin at all (POLY's desk, a council
   vote: no pool, no mint, no symbol), and a new kind can appear before this file knows it. Nothing here may assume a field is there. */

/** Feed lines that are fees reaching somebody: holders, winners, a creator, liquidity providers. */
export const PAID_KINDS: ReadonlySet<string> = new Set(['holders', 'lotto', 'bounty', 'jackpot', 'airdrop', 'lp', 'payout', 'vault', 'xclaim'])
/** Feed lines that take a coin out of supply. */
export const BURN_KINDS: ReadonlySet<string> = new Set(['burn', 'booster'])
const WORDS: Record<string, string> = { buy: 'Buy', sell: 'Sell', burn: 'Burned', booster: 'Burned', launch: 'Launched', graduate: 'Graduated' }

export interface Tick { tone: 'buy' | 'sell' | 'fee' | 'say'; /** an English key for t(), or '' when the event is told in its own sentence */ word: string; symbol: string; usd: number; route: string }
/** One event on the live line. A trade, a burn, a launch, a graduation and a payout have a word of their own and the coin's ticker.
 *  Everything else the feed carries (a bet opened, a vote, a toll, POLY's desk) is told in the feed's own sentence: one word for it would
 *  be a guess, and it may have no coin to stand beside. Returns null for something that is not an event. */
export function tickOf(e: Partial<FeedEvent> | null | undefined): Tick | null {
  if (!e || typeof e !== 'object') return null
  const kind = typeof e.kind === 'string' ? e.kind : ''
  const symbol = typeof e.symbol === 'string' ? e.symbol.trim() : ''
  const usd = typeof e.usd === 'number' && Number.isFinite(e.usd) && e.usd > 0 ? e.usd : 0
  const route = typeof e.route === 'string' && e.route.startsWith('/') ? e.route : '/markets'
  const word = WORDS[kind] || (PAID_KINDS.has(kind) ? 'Paid out' : '')
  if (!word || !symbol) return { tone: 'say', word: '', symbol, usd, route }
  return { tone: kind === 'buy' ? 'buy' : kind === 'sell' ? 'sell' : 'fee', word, symbol, usd, route }
}
/** The event with the gaps the server itself fills when it writes the sentence ('?' for a missing ticker), for code that builds a sentence from it. */
export const whole = <T extends Partial<FeedEvent>>(e: T): T & { symbol: string; wallet: string; usd: number } => ({ ...e, symbol: typeof e.symbol === 'string' && e.symbol ? e.symbol : '?', wallet: typeof e.wallet === 'string' ? e.wallet : '', usd: typeof e.usd === 'number' && Number.isFinite(e.usd) ? e.usd : 0 })
