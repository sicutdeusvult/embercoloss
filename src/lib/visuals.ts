const PALETTE = ['#E9C46A', '#F4A261', '#E76F51', '#2A9D8F', '#F2C7A3', '#9AD1C8', '#F7B267', '#D9A86C']
/** A name comes from the API and may not be there: a feed event that is not about a coin (POLY's desk, a council vote) carries no symbol,
 *  whatever the types say. These two are under every avatar, so they take anything and never throw. */
const words = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))
export function hue(seed: unknown) { let h = 0; for (const c of words(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length] }
export const initials = (s: unknown) => words(s).replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?'
export const isDark = (hex: string) => ['#E76F51', '#2A9D8F'].includes(hex)
/** Server already rewrites market/quote images to same-origin URLs (/img/<cid>, /api/logo?u=…); this covers raw values. */
export function imageUrl(v?: string | null) {
  if (typeof v !== 'string' || !v) return '' /* an image is what the API sent: anything but a non-empty string is no image */
  if (v.startsWith('ipfs://')) return `/img/${v.slice(7).replace(/^ipfs\//, '')}`
  if (v.startsWith('blob:') || v.startsWith('data:') || v.startsWith('/')) return v
  if (/^https:\/\//.test(v) && !v.startsWith(location.origin)) return `/api/logo?u=${encodeURIComponent(v)}`
  return v
}
