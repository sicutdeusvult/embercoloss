import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { setFeeSplit, setShareByMode } from './i18n'
import { api, type Economics, type Market, type Quote, type Totals } from './api'

/** Poll while visible. Ignore stale responses after a route, wallet, or interval changes. */
export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[] = [], enabled = true) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(enabled)
  const fnRef = useRef(fn); fnRef.current = fn
  const enabledRef = useRef(enabled); enabledRef.current = enabled
  const mounted = useRef(false)
  const request = useRef(0)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current++ } }, [])
  const tick = useCallback(async () => {
    if (!enabledRef.current || !mounted.current) return
    const id = ++request.current
    try {
      const next = await fnRef.current()
      if (mounted.current && id === request.current) { setData(next); setError('') }
    } catch (e) {
      if (mounted.current && id === request.current) setError((e as Error).message || 'Failed to load')
    } finally {
      if (mounted.current && id === request.current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    request.current++
    setData(null); setError(''); setLoading(enabled)
    if (!enabled) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const loop = async () => {
      if (stopped) return
      if (document.visibilityState === 'visible') await tick()
      if (!stopped) timer = setTimeout(loop, Math.max(250, ms))
    }
    void loop()
    const onVisible = () => { if (document.visibilityState === 'visible') void tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { stopped = true; request.current++; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible) }
    // The caller supplies identity dependencies, not the changing function closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, enabled, ...deps])
  return { data, error, loading, refresh: tick }
}

// ---- shared market/quote cache (one poller for the whole app)
interface DataCtx { markets: Market[]; totals: Totals | null; economics: Economics | null; quotes: Quote[]; quotesLoading: boolean; quotesError: string; loading: boolean; warming: boolean; error: string; refresh: () => void; quoteOf: (mint: string) => Quote | undefined; marketOf: (pool: string) => Market | undefined }
export const DataContext = createContext<DataCtx>({ markets: [], totals: null, economics: null, quotes: [], quotesLoading: true, quotesError: '', loading: true, warming: false, error: '', refresh: () => {}, quoteOf: () => undefined, marketOf: () => undefined })
export const useData = () => useContext(DataContext)
export function useDataProvider(): DataCtx {
  const m = usePoll(() => api.markets(), 25_000)
  /* a coin that just launched (or graduated) is announced on the live feed: fetch the list now, and once more shortly after, instead of waiting for the next poll */
  useEffect(() => { let t1 = 0, t2 = 0; const on = () => { window.clearTimeout(t1); window.clearTimeout(t2); t1 = window.setTimeout(() => void m.refresh(), 1200); t2 = window.setTimeout(() => void m.refresh(), 5000) }; window.addEventListener('ember:markets-refresh', on); return () => { window.removeEventListener('ember:markets-refresh', on); window.clearTimeout(t1); window.clearTimeout(t2) } }, [m.refresh])
  const warming = Boolean(m.data?.warming)
  const q = usePoll(() => api.quotes(), 180_000)
  const quotes = q.data?.quotes || []; const allMarkets = m.data?.markets || []; const markets = useMemo(() => allMarkets.filter(x => !x.suspect), [allMarkets])
  const quoteMap = useMemo(() => new Map(quotes.map(x => [x.mint, x])), [quotes])
  const marketMap = useMemo(() => { const mm = new Map<string, Market>(); for (const x of allMarkets) { mm.set(x.pool, x); mm.set(x.mint, x) } return mm }, [allMarkets])
  const econ = m.data?.economics || q.data?.economics ? { ...(q.data?.economics || {}), ...(m.data?.economics || {}) } as Economics : null; /* ui.257: the two responses carry different blocks (the pairs' /quotes has the toll and the DBC generation); the markets' figures win where both answer */ if (econ?.feeSplit) setFeeSplit(econ.feeSplit); const withShare = [m.data?.economics, q.data?.economics].find(e => e?.shareByMode); if (withShare) setShareByMode(withShare.shareByMode, withShare.holderModuleShareBps) // whichever payload carries the per-module share (markets used to come without it and won the merge)
  return { markets, totals: m.data?.totals || null, economics: econ, quotes, quotesLoading: q.loading, quotesError: q.error, loading: m.loading || (warming && !markets.length), warming, error: m.error, refresh: () => { void m.refresh(); void q.refresh() }, quoteOf: mint => quoteMap.get(mint), marketOf: pool => marketMap.get(pool) }
}

export function useNow(ms = 1000) { const [now, setNow] = useState(() => Date.now()); useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms]); return now }
export function useCountdown(targetSec?: number) { const now = useNow(1000); return Math.max(0, (targetSec || 0) - now / 1000) }

export type Theme = 'light' | 'dark'
export function useTheme(): [Theme, () => void] {
  const currentTheme = (): Theme => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
  const [theme, setTheme] = useState<Theme>(currentTheme)
  useEffect(() => {
    const update = () => setTheme(currentTheme())
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])
  const toggle = useCallback(() => {
    const next: Theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    document.documentElement.style.colorScheme = next
    setTheme(next)
    try { localStorage.setItem('ember-theme', next) } catch {}
  }, [])
  return [theme, toggle]
}
export function useMedia(query: string) { const [m, setM] = useState(() => (typeof window !== 'undefined' ? matchMedia(query).matches : false)); useEffect(() => { const mq = matchMedia(query); const on = () => setM(mq.matches); mq.addEventListener('change', on); on(); return () => mq.removeEventListener('change', on) }, [query]); return m }
export const useIsMobile = () => useMedia('(max-width: 760px)')

/** Persistent UI state, synchronized across mounted components and browser tabs.
 * A card's watch button and the watchlist always see the same update.
 */
export function useLocalState<T>(key: string, init: T): [T, (v: T | ((p: T) => T)) => void] {
  const initial = useRef(init)
  const read = useCallback((): T => {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) return initial.current
      const parsed = JSON.parse(raw)
      if (Array.isArray(initial.current) && !Array.isArray(parsed)) return initial.current
      if (typeof parsed !== typeof initial.current) return initial.current
      return parsed as T
    } catch { return initial.current }
  }, [key])
  const [value, setValue] = useState<T>(read)
  const current = useRef(value)
  current.current = value
  useEffect(() => {
    const update = (next: T) => { current.current = next; setValue(next) }
    update(read())
    const onLocal = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; value: T }>).detail
      if (detail?.key === key) update(detail.value)
    }
    const onStorage = (event: StorageEvent) => { if (event.key === key || event.key === null) update(read()) }
    window.addEventListener('ember:local-state', onLocal)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener('ember:local-state', onLocal); window.removeEventListener('storage', onStorage) }
  }, [key, read])
  const set = useCallback((nextValue: T | ((p: T) => T)) => {
    const next = typeof nextValue === 'function' ? (nextValue as (p: T) => T)(current.current) : nextValue
    current.current = next
    setValue(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Still works when storage is unavailable. */ }
    window.dispatchEvent(new CustomEvent('ember:local-state', { detail: { key, value: next } }))
  }, [key])
  return [value, set]
}

// ---- toasts
export interface Toast { id: number; kind: 'ok' | 'bad' | 'info'; text: string; href?: string; label?: string }
interface ToastCtx { toasts: Toast[]; push: (t: Omit<Toast, 'id'>) => void; dismiss: (id: number) => void }
export const ToastContext = createContext<ToastCtx>({ toasts: [], push: () => {}, dismiss: () => {} })
export const useToast = () => useContext(ToastContext)
export function useToastProvider(): ToastCtx {
  const [toasts, setToasts] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setToasts(t => t.filter(x => x.id !== id)), [])
  const push = useCallback((t: Omit<Toast, 'id'>) => { const id = Date.now() + Math.random(); setToasts(x => [...x.slice(-3), { ...t, id }]); setTimeout(() => dismiss(id), t.kind === 'bad' ? 9000 : 6000) }, [dismiss])
  return { toasts, push, dismiss }
}

let modalLocks = 0
let bodyOverflowBeforeModal = ''
/** Lock background scrolling, contain keyboard focus, and restore the trigger on close. */
export function useModalBehaviour(open: boolean, onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open) return
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (modalLocks++ === 0) { bodyOverflowBeforeModal = document.body.style.overflow; document.body.style.overflow = 'hidden' }
    const dialogs = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'))
    let dialog: HTMLElement | undefined = dialogs().at(-1)
    const focusable = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(node => node.getClientRects().length > 0 && node.getAttribute('aria-hidden') !== 'true')
    const frame = requestAnimationFrame(() => {
      dialog = dialogs().at(-1)
      if (dialog && !dialog.contains(document.activeElement)) (focusable(dialog)[0] || dialog).focus()
    })
    const onKey = (event: KeyboardEvent) => {
      if (!dialog || dialogs().at(-1) !== dialog || event.defaultPrevented) return
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return }
      if (event.key !== 'Tab') return
      const items = focusable(dialog)
      if (!items.length) { event.preventDefault(); dialog.focus(); return }
      const first = items[0], last = items[items.length - 1]
      if (!dialog.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) { event.preventDefault(); (event.shiftKey ? last : first).focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('keydown', onKey)
      if (--modalLocks === 0) document.body.style.overflow = bodyOverflowBeforeModal
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [open])
}
export function useDocumentTitle(title: string) { useEffect(() => { const prev = document.title; document.title = title; return () => { document.title = prev } }, [title]) }
export function useDebounced<T>(v: T, ms = 250) { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms]); return d }
