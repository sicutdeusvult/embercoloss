// Tiny i18n: English strings are the keys; `t()` returns the active language's text (falls back to English) with {var}
// interpolation. The language lives in a module-level store so `t()` works anywhere (JSX, toasts, formatters); the App
// re-keys its tree on change so every component re-renders. Add a language by adding a dictionary.
import { useEffect, useState } from 'react'
import { ZH } from './zh'

export type Lang = 'en' | 'zh'
export const LANGS: Array<{ id: Lang; label: string; short: string }> = [{ id: 'en', label: 'English', short: 'EN' }, { id: 'zh', label: '中文', short: '中文' }]
const DICT: Record<Lang, Record<string, string>> = { en: {}, zh: ZH }
const KEY = 'ember-lang'
let current: Lang = (() => { try { const v = localStorage.getItem(KEY); if (v === 'en' || v === 'zh') return v; const nav = (navigator.language || '').toLowerCase(); return nav.startsWith('zh') ? 'zh' : 'en' } catch { return 'en' } })()
const listeners = new Set<() => void>()
export const getLang = () => current
export function setLang(l: Lang) { current = l; try { localStorage.setItem(KEY, l) } catch {} document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en'; for (const f of listeners) f() }
export function useLang(): [Lang, (l: Lang) => void] { const [, tick] = useState(0); useEffect(() => { const f = () => tick(x => x + 1); listeners.add(f); return () => { listeners.delete(f) } }, []); return [current, setLang] }
/** Translate. `t('Hold {n} $EMBER', { n: 50000 })`. Unknown keys return the English text. */
/** The fee split as shares of the trading tax. Defaults match the server; `setFeeSplit` updates them once economics load. */
export const FEE = { creatorPct: 50, platformPct: 30, meteoraPct: 20 }
/** Per-module share of the tax (what the module routes): Keep it / Split 32, holder modules 48, Stock Basket 76. Filled from the economics endpoint; the base creator share until then. */
const SHARE_BY_MODE: Record<string, number> = {}
let HOLDER_MODULE_BPS = 6000
export function setShareByMode(m?: Record<string, { pctOfTax?: number } | undefined> | null, holderBps?: number) { if (!m) return; for (const [k, v] of Object.entries(m)) if (v && typeof v.pctOfTax === 'number') SHARE_BY_MODE[k] = v.pctOfTax; if (typeof holderBps === 'number' && holderBps > 0) HOLDER_MODULE_BPS = holderBps }
/** The share of the tax a module routes, as a percent. For Holder rewards and Top Buyer Bounty the bonus scales with the holders' pick (holdersBps). */
export function sharePct(mode?: string, holdersBps = 10000): number {
  const base = FEE.creatorPct; const full = SHARE_BY_MODE[mode || ''] ?? (mode === 'basket' || mode === 'window' ? 76 : base)
  if ((mode === 'holders' || mode === 'bounty') && holdersBps < 10000) { const h = Math.max(0, Math.min(10000, holdersBps)); return Math.round((base + (full - base) * h / 10000) * 100) / 100 }
  return full
}
export const holderModuleBps = () => HOLDER_MODULE_BPS
export function setFeeSplit(f?: { creatorPct?: number; platformPct?: number; meteoraPct?: number } | null) {
  if (!f) return
  for (const key of ['creatorPct', 'platformPct', 'meteoraPct'] as const) {
    const value = f[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100) FEE[key] = value
  }
}
// Copy that describes the creator/platform split was written as "80% / 20%". Any string whose ENGLISH key talks about that split has
// its numbers swapped for the live values (in every language). Strings about other 80/20s (lotto pot, dynamic fee, profit splits)
// are excluded by keyword.
const SPLIT_KEY = /80% of every|your 80%|the 80%|of the 80%|80% creators|80 \/ 20|creator side \(80%\)|keeps 20%|20% of tax|20% platform|platform 20%|20% of fees|the 20% side|80% to your module|80% of the 3% tax|80% is the creator|80% goes|80% lands|80% fills|80% buys|80% opens|80% is forwarded|80% of your|where the 80%|of your 80%|20% to |20% side/i
const NOT_SPLIT = /dynamic fee|\+20%|50% holder|30% coin|coin burn|burn \$EMBER|to holders, 30%|of the surplus|quote surplus/i // the graduation airdrop's 80 / 20 of the surplus is its own, fixed split
function applySplit(key: string, s: string, share?: number): string {
  if (!SPLIT_KEY.test(key) || NOT_SPLIT.test(key)) return s
  const c = typeof share === 'number' ? share : FEE.creatorPct; const p = typeof share === 'number' ? Math.round((100 - FEE.meteoraPct - share) * 100) / 100 : FEE.platformPct
  return s.replace(/80 \/ 20/g, `${c} / ${p}`).replace(/80%/g, `${c}%`).replace(/20%/g, `${p}%`)
}
export function t(key: string, vars?: Record<string, string | number>): string {
  let s = DICT[current][key] ?? (key.endsWith('-suffix') ? '' : key)
  s = applySplit(key, s, typeof vars?.share === 'number' ? vars.share : undefined) // `share` (a percent of the tax) makes the 80/20 copy read as that module's split
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}
export const locale = () => (current === 'zh' ? 'zh-CN' : 'en-US')
if (typeof document !== 'undefined') document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en'
