/** What an empty cell shows when there is no value yet (a blank fee, date, amount). One place, so the glyph is a one-word change. */
export const NONE = '-'
export const short = (a?: string, n = 4) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : '')
export function usd(v?: number, opts: { compact?: boolean; dp?: number } = {}) {
  if (v === undefined || v === null || !Number.isFinite(v)) return NONE
  const abs = Math.abs(v)
  if (opts.compact !== false && abs >= 1_000_000) return `$${(v / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
  if (opts.compact !== false && abs >= 10_000) return `$${(v / 1000).toFixed(1)}K`
  if (abs >= 1000) return `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
  if (abs >= 1) return `$${v.toFixed(opts.dp ?? 2)}`
  if (abs === 0) return '$0'
  return `$${v.toPrecision(3)}`
}
export function price(v?: number) {
  if (v === undefined || !Number.isFinite(v) || v === 0) return NONE
  if (v >= 1) return `$${v.toFixed(v >= 100 ? 2 : 4)}`
  const s = v.toFixed(12).replace(/0+$/, ''); const m = s.match(/^0\.(0+)(\d+)/)
  if (m && m[1].length >= 4) return `$0.0${subscript(m[1].length)}${m[2].slice(0, 4)}`
  return `$${v.toPrecision(4)}`
}
const subscript = (n: number) => String(n).split('').map(d => '₀₁₂₃₄₅₆₇₈₉'[Number(d)]).join('')
export function num(v?: number, dp = 2) {
  if (v === undefined || !Number.isFinite(v)) return NONE
  const abs = Math.abs(v)
  if (abs >= 1_000_000_000) return `${(v / 1e9).toFixed(2)}B`
  if (abs >= 1_000_000) return `${(v / 1e6).toFixed(2)}M`
  if (abs >= 10_000) return `${(v / 1e3).toFixed(1)}K`
  if (abs >= 1) return v.toLocaleString(undefined, { maximumFractionDigits: dp })
  if (abs === 0) return '0'
  return v.toPrecision(3)
}
export const pct = (v?: number, dp = 0) => (v === undefined || !Number.isFinite(v) ? NONE : `${(v * 100).toFixed(dp)}%`)
/** Ledger notes written before 1.33.4 were stored with an em dash. Render them exactly like the notes written today, so old rows read the same and still hit their zh.ts key. */
export const plainNote = (s?: string) => (s || '').replace(/\s\u2014\s/g, ', ')
export function ago(ts?: number) {
  if (!ts) return NONE; const s = Math.max(0, Math.floor(Date.now() / 1000 - ts))
  if (s < 60) return `${s}s`; if (s < 3600) return `${Math.floor(s / 60)}m`; if (s < 86400) return `${Math.floor(s / 3600)}h`; return `${Math.floor(s / 86400)}d`
}
export function mmss(secs: number) { const s = Math.max(0, Math.floor(secs)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` }
export function toRaw(amount: string | number, decimals: number): string {
  const s = String(amount || '0').trim(); if (!/^\d*(\.\d*)?$/.test(s) || s === '' || s === '.') return '0'
  const [w = '0', f = ''] = s.split('.'); return (BigInt(w || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0')).toString()
}
export const fromRaw = (raw: string | number | bigint, decimals: number) => Number(raw) / 10 ** decimals
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
