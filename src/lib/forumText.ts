// 🔥 Campfire text helpers: no imports, so tests/ui-logic.test.mjs can load them in plain Node.
export interface ForumTier { id: string; min: number; emoji: string }
export type BodyToken = { kind: 'text' | 'link' | 'cashtag' | 'board' | 'br'; value: string }
/** Break a message into things the page renders differently: links (http/https only), $cashtags, e/board mentions and line breaks. Everything else is text. */
export function tokenize(body: string): BodyToken[] {
  const out: BodyToken[] = []; const re = /(https?:\/\/[^\s<>"')\]]+)|(?<![A-Za-z0-9$])\$([A-Za-z][A-Za-z0-9]{1,11})\b|(?<![A-Za-z0-9/])e\/([a-z0-9][a-z0-9-]{1,22}[a-z0-9])\b|(\n)/g
  let last = 0; for (const m of String(body || '').matchAll(re)) { const i = m.index || 0; if (i > last) out.push({ kind: 'text', value: body.slice(last, i) }); if (m[1]) out.push({ kind: 'link', value: m[1] }); else if (m[2]) out.push({ kind: 'cashtag', value: m[2].toUpperCase() }); else if (m[3]) out.push({ kind: 'board', value: m[3] }); else out.push({ kind: 'br', value: '' }); last = i + m[0].length }
  if (last < body.length) out.push({ kind: 'text', value: body.slice(last) }); return out
}
export const fmtEmber = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K` : String(Math.round(n)))
export const TIER_LABEL: Record<string, string> = { spark: '✨ Spark', ember: '🪵 Ember', flame: '🔥 Flame', blaze: '🌋 Blaze', inferno: '☄️ Inferno' }
export const TIER_EMOJI: Record<string, string> = { spark: '✨', ember: '🪵', flame: '🔥', blaze: '🌋', inferno: '☄️' }
/** The next tier above `ember`, or null at the top. */
export function nextTier(tiers: ForumTier[], ember: number): ForumTier | null { const above = tiers.filter(t => t.min > ember).sort((a, b) => a.min - b.min); return above[0] || null }
/** How a slug will look before the server sees it (mirrors solana/forum.mjs slugify). */
export function slugPreview(s: string) { return String(s || '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 24) }
export const EMOJIS = ['🔥', '🪵', '✨', '🌋', '☄️', '🚀', '🪙', '💎', '🧺', '👀', '🎯', '🏆', '🎟️', '🛡️', '🌊', '🤝', '🐱', '🐶', '🐸', '🦍', '🐂', '🐻', '📈', '📉', '💰', '💸', '🤑', '😂', '😭', '😎', '🤔', '🙏', '👍', '👎', '👏', '🫡', '💪', '🧠', '❤️', '🧡', '💛', '💚', '🩵', '💜', '⚡', '🌙', '☀️', '🍀', '🎉', '🥳', '🫠', '🤡', '💀', '🫂', '👋', '✅', '❌', '⚠️', '❓', '‼️', '🔔', '📌', '🗳️', '🧧', '🐉', '🀄', '🥢', '🍜', '🧨']
