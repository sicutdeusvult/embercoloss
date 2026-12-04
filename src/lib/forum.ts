// 🔥 Campfire (ui.87): the forum's API client, types and pure text helpers. The session token lives in localStorage per wallet and
// rides as a bearer header; the server verifies it against the session it opened when the wallet signed the challenge.
import { apiUrl } from './config'

export interface ForumAuthor { wallet: string; name: string; avatar: string; tier: string; ember: number; role: string }
export interface ForumBoard { slug: string; title: string; emoji: string; about: string; rules: string; by: string; createdAt: number; mods: string[]; posts: number; locked?: boolean; removed?: boolean; root?: boolean; me?: { mod: boolean; banned: boolean } }
export interface ForumPollOption { id: string; text: string; votes: number }
export interface ForumPoll { options: ForumPollOption[]; total: number; closesAt: number; closed: boolean; mine: string }
export interface ForumPost { id: string; board: string; by: string; author: ForumAuthor; title: string; body: string; excerpt: string; at: number; editedAt: number; lastAt: number; ups: number; downs: number; score: number; myVote: number; comments: number; pinned: boolean; locked: boolean; removed: boolean; deleted: boolean; removedReason: string; cashtag: string; poll: ForumPoll | null; mine: boolean; canEdit: boolean }
export interface ForumComment { id: string; postId: string; parent: string; depth: number; by: string; author: ForumAuthor; body: string; at: number; editedAt: number; ups: number; downs: number; score: number; myVote: number; removed: boolean; deleted: boolean; mine: boolean; canEdit: boolean; postTitle?: string; board?: string }
export interface ForumProfile { wallet: string; name: string; bio: string; avatar: string; avatarAt?: number; joinedAt: number; seenAt?: number; posts: number; comments: number; heat: number; ember: number; tier: string; tierEmoji?: string; banned: { until: number; reason: string } | null; role: string; boards?: Array<{ slug: string; title: string; emoji: string; mod: boolean }> }
export interface ForumHolding { mint: string; symbol: string; name: string; image: string; route: string; amount: number; usd: number }
export interface ForumTier { id: string; min: number; emoji: string }
export interface ForumMe { signedIn?: boolean; wallet: string; profile: ForumProfile | null; tier: ForumTier; ember: number; role: string; modOf: string[]; canCreateBoard: boolean; boardMinEmber: number; postMinEmber: number; nextBoardAt: number; canPost: boolean; banned: { until: number; reason: string } | null; openReports: number }
export interface ForumRules { rootBoard: string; boardMinEmber: number; postMinEmber: number; boardEverySec: number; writesPerMinute: number; votesPerMinute: number; editWindowSec: number; titleMin: number; titleMax: number; bodyMax: number; commentMax: number; nameMin: number; nameMax: number; bioMax: number; aboutMax: number; rulesMax: number; boardTitleMax: number; avatarBytes: number; pollMin: number; pollMax: number; pollOptionMax: number; pollHoursMin: number; pollHoursMax: number; commentDepth: number; pageSize: number; maxLinks: number; tiers: ForumTier[] }
export interface ForumHome { boards: ForumBoard[]; posts: ForumPost[]; stats: { boards: number; posts: number; campers: number; today: number }; rules: ForumRules }
export interface ForumList { total: number; page: number; pages: number; posts: ForumPost[] }
export interface ForumReport { rid: string; kind: 'post' | 'comment'; id: string; postId: string; board: string; by: string; reason: string; at: number; resolved: boolean; content: ForumPost | ForumComment | null }
export interface ForumModQueue { role: string; boards: string[]; reports: ForumReport[]; removed: Array<ForumPost & { removedBy: string }>; modlog: Array<{ at: number; by: string; action: string; [k: string]: unknown }>; globalMods: string[] }

export class ForumError extends Error { status: number; retryIn?: number; constructor(m: string, s: number, r?: number) { super(m); this.status = s; this.retryIn = r } }
const KEY = (w: string) => `ember-forum:${w}`
export const savedToken = (wallet: string) => { try { return wallet ? localStorage.getItem(KEY(wallet)) || '' : '' } catch { return '' } }
export const saveToken = (wallet: string, token: string) => { try { if (token) localStorage.setItem(KEY(wallet), token); else localStorage.removeItem(KEY(wallet)) } catch {} }
let current = ''
export const setForumToken = (t: string) => { current = t }
async function j<T>(path: string, init?: RequestInit & { raw?: boolean }): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', ...(init?.body && !init.raw ? { 'content-type': 'application/json' } : {}), ...(current ? { authorization: `Bearer ${current}` } : {}), ...((init?.headers as Record<string, string>) || {}) }
  const r = await fetch(apiUrl(path), { ...init, headers }); const b = await r.json().catch(() => ({}))
  if (!r.ok) throw new ForumError(b?.error || `HTTP ${r.status}`, r.status, b?.retryIn); return b as T
}
const post = <T,>(path: string, body: unknown = {}) => j<T>(path, { method: 'POST', body: JSON.stringify(body) })
export const forumApi = {
  home: () => j<ForumHome>('/api/forum/'),
  boards: (q = '') => j<{ boards: ForumBoard[] }>(`/api/forum/boards?q=${encodeURIComponent(q)}`),
  board: (slug: string, sort = 'hot', page = 0, top = 'week') => j<{ board: ForumBoard } & ForumList>(`/api/forum/b/${encodeURIComponent(slug)}?sort=${sort}&page=${page}&top=${top}`),
  all: (sort = 'hot', page = 0, top = 'week') => j<ForumList>(`/api/forum/posts?sort=${sort}&page=${page}&top=${top}`),
  post: (id: string, sort = 'best') => j<{ post: ForumPost; board: ForumBoard; total: number; comments: ForumComment[] }>(`/api/forum/p/${encodeURIComponent(id)}?sort=${sort}`),
  profile: (wallet: string) => j<{ profile: ForumProfile; holdings: ForumHolding[]; posts: ForumPost[]; comments: ForumComment[] }>(`/api/forum/u/${encodeURIComponent(wallet)}`),
  search: (q: string) => j<{ posts: ForumPost[]; boards: ForumBoard[] }>(`/api/forum/search?q=${encodeURIComponent(q)}`),
  challenge: (wallet: string) => post<{ message: string; nonce: string; exp: number }>('/api/forum/auth/challenge', { wallet }),
  verify: (wallet: string, message: string, signature: string) => post<{ token: string; exp: number; me: ForumMe }>('/api/forum/auth/verify', { wallet, message, signature }),
  logout: () => post<{ ok: boolean }>('/api/forum/auth/logout'),
  me: () => j<ForumMe & { signedIn: boolean }>('/api/forum/me'),
  updateProfile: (name: string, bio: string) => post<{ profile: ForumProfile }>('/api/forum/me/profile', { name, bio }),
  uploadAvatar: (file: File) => j<{ kind: string; url: string }>('/api/forum/me/avatar', { method: 'POST', body: file, raw: true, headers: { 'content-type': file.type || 'application/octet-stream' } }),
  clearAvatar: () => post<{ ok: boolean }>('/api/forum/me/avatar?clear=1'),
  createBoard: (b: { slug: string; title: string; about: string; emoji: string; rules?: string }) => post<{ board: ForumBoard }>('/api/forum/boards', b),
  createPost: (slug: string, b: { title: string; body: string; poll?: { options: string[]; hours: number } | null }) => post<{ post: ForumPost }>(`/api/forum/b/${encodeURIComponent(slug)}/posts`, b),
  comment: (id: string, body: string, parent = '') => post<{ comment: ForumComment }>(`/api/forum/p/${id}/comments`, { body, parent }),
  vote: (id: string, dir: number) => post<{ up: number; down: number; score: number; myVote: number }>(`/api/forum/p/${id}/vote`, { dir }),
  /* 🏛 ui.270: a Price Target call, one per wallet per New York close, through the Campfire session */
  placeCall: (pool: string, price: number) => j<{ ok: boolean; close: number; call: { price: number; at: number; changes: number }; callers: number; wallet: string }>('/api/solana/floor/call', { method: 'POST', body: JSON.stringify({ pool, price }) }),
  voteComment: (postId: string, cid: string, dir: number) => post<{ up: number; down: number; score: number; myVote: number }>(`/api/forum/p/${postId}/c/${cid}/vote`, { dir }),
  pollVote: (id: string, option: string) => post<{ poll: ForumPoll }>(`/api/forum/p/${id}/poll`, { option }),
  editPost: (id: string, b: { title?: string; body?: string }) => post<{ post: ForumPost }>(`/api/forum/p/${id}/edit`, b),
  deletePost: (id: string) => post<{ post: ForumPost }>(`/api/forum/p/${id}/delete`),
  editComment: (postId: string, cid: string, body: string) => post<{ comment: ForumComment }>(`/api/forum/p/${postId}/c/${cid}/edit`, { body }),
  deleteComment: (postId: string, cid: string) => post<{ comment: ForumComment }>(`/api/forum/p/${postId}/c/${cid}/delete`),
  report: (kind: 'post' | 'comment', id: string, postId: string, reason: string) => post<{ ok: boolean; open: number }>('/api/forum/report', { kind, id, postId, reason }),
  modQueue: () => j<ForumModQueue>('/api/forum/mod/queue'),
  mod: (action: string, body: Record<string, unknown>) => post<Record<string, unknown>>(`/api/forum/mod/${action}`, body),
}

export { tokenize, fmtEmber, TIER_LABEL, TIER_EMOJI, nextTier, slugPreview, EMOJIS } from './forumText'
export type { BodyToken } from './forumText'
