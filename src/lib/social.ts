/** ui.140/141: the social recipient syntax, mirrored from solana/xid.mjs PROVIDERS so hints work before the server answers. `@alice` is X; GitHub and
 *  Twitch are `provider:username`. Returns the parsed recipient or null. */
export const SOCIAL = {
  twitter: { label: 'X', prefix: '@', re: /^[a-z0-9_]{1,15}$/i, url: (u: string) => `https://x.com/${u}` },
  github: { label: 'GitHub', prefix: 'github:', re: /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i, url: (u: string) => `https://github.com/${u}` },
  twitch: { label: 'Twitch', prefix: 'twitch:', re: /^[a-z0-9_]{3,25}$/i, url: (u: string) => `https://twitch.tv/${u}` },
} as const
export type SocialProvider = keyof typeof SOCIAL
export const SOCIAL_ORDER: SocialProvider[] = ['twitter', 'github', 'twitch']
export interface ParsedSocial { provider: SocialProvider; username: string; key: string; display: string; label: string; url: string }
export function parseSocial(value: string): ParsedSocial | null {
  const raw = String(value || '').trim(); if (!raw) return null
  const m = raw.match(/^([a-z]+):(.+)$/i)
  if (m && m[1].toLowerCase() in SOCIAL && m[1].toLowerCase() !== 'twitter') { const provider = m[1].toLowerCase() as SocialProvider; const u = m[2].trim().replace(/^@/, ''); if (!SOCIAL[provider].re.test(u)) return null; const username = u.toLowerCase(); return { provider, username, key: `${provider}:${username}`, display: `${provider}:${username}`, label: SOCIAL[provider].label, url: SOCIAL[provider].url(username) } }
  if (!/^@/.test(raw)) return null
  const u = raw.slice(1); if (!SOCIAL.twitter.re.test(u)) return null; const username = u.toLowerCase()
  return { provider: 'twitter', username, key: username, display: `@${username}`, label: 'X', url: SOCIAL.twitter.url(username) }
}
/** The label of a provider, for the sign-in menu and chips. */
export const providerLabel = (p?: string) => (p && p in SOCIAL ? SOCIAL[p as SocialProvider].label : 'X')
/** What an identity reads as: @alice for X, github:octocat for the rest. */
export const displayOf = (id?: { provider?: string; handle: string; display?: string } | null) => (id ? id.display || (id.provider && id.provider !== 'twitter' ? `${id.provider}:${id.handle}` : `@${id.handle}`) : '')
