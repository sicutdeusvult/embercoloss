// 🔥 Campfire (ui.87): Ember's own community forum. Boards (e/embercurve is the root, holders open more), posts, threaded comments,
// polls, up/down votes ("heat"), wallet profiles with an avatar and an $EMBER tier, wallet sign-in sessions, moderation and rate limits.
// Everything lives in <data dir>/forum/ as JSON written atomically (posts, boards, profiles, sessions, reports, a mod log, and one
// comments file per post) plus avatars/<wallet>.<ext>. State is held in memory and every mutation is flushed to disk on the next
// turn of the event loop, so a restart loses nothing. Pure helpers (slugs, moderation, cashtags, hot ranking) are exported for tests.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
const now = () => Math.floor(Date.now() / 1000);
const err = (status, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, ...extra });
export const FORUM = Object.freeze({
  rootBoard: 'embercurve',
  boardMinEmber: num(process.env.FORUM_BOARD_MIN_EMBER, 5000),       // hold this much $EMBER to open a board
  postMinEmber: num(process.env.FORUM_POST_MIN_EMBER, 0),            // hold this much $EMBER to post or comment (0: any connected wallet)
  boardEverySec: 24 * 3600,                                          // one new board per wallet per day
  writesPerMinute: Math.max(1, num(process.env.FORUM_WRITES_PER_MINUTE, 3)), // posts + comments that LAND, per wallet
  votesPerMinute: 40,
  editWindowSec: 15 * 60,
  sessionDays: 30, maxSessions: 6,
  titleMin: 3, titleMax: 140, bodyMax: 4000, commentMax: 2000, nameMin: 2, nameMax: 24, bioMax: 200, aboutMax: 300, rulesMax: 1200, boardTitleMax: 48,
  avatarBytes: 500 * 1024,
  pollMin: 2, pollMax: 6, pollOptionMax: 60, pollHoursMin: 1, pollHoursMax: 24 * 14,
  commentDepth: 8, pageSize: 25, maxLinks: 3,
  tiers: [{ id: 'inferno', min: 5_000_000, emoji: '☄️' }, { id: 'blaze', min: 500_000, emoji: '🌋' }, { id: 'flame', min: 50_000, emoji: '🔥' }, { id: 'ember', min: 5_000, emoji: '🪵' }, { id: 'spark', min: 0, emoji: '✨' }],
});
export const RESERVED_SLUGS = new Set(['embercurve', 'ember', 'admin', 'admins', 'mod', 'mods', 'api', 'all', 'new', 'hot', 'top', 'popular', 'me', 'u', 'p', 'e', 'b', 'c', 'settings', 'search', 'login', 'null', 'undefined', 'www', 'campfire', 'forum']);

// ------------------------------------------------------------------ storage
/** <SOLANA_FORUM_DIR>, else <DATA_DIR>/forum (Render mounts the persistent disk there), else next to the launches file. */
const dir = () => path.resolve(process.env.SOLANA_FORUM_DIR || (process.env.DATA_DIR ? path.join(path.resolve(process.env.DATA_DIR), 'forum') : path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'forum')));
const file = name => path.join(dir(), `${name}.json`);
const commentsFile = postId => path.join(dir(), 'comments', `${safeId(postId)}.json`);
export const avatarDir = () => path.join(dir(), 'avatars');
const safeId = id => { const s = String(id || ''); if (!/^[a-z]_[a-z0-9]{6,24}$/.test(s)) throw err(400, 'bad id'); return s; };
let S = null, loadedDir = ''; const dirty = new Set(); let flushTimer = null;
const COLLECTIONS = ['boards', 'posts', 'profiles', 'sessions', 'reports', 'mods', 'modlog', 'notes'];
function state() {
  const d = dir(); if (S && loadedDir === d) return S;
  S = { comments: new Map() }; for (const c of COLLECTIONS) S[c] = readJsonSafe(file(c), c === 'reports' || c === 'modlog' ? [] : {}); if (!S.mods.global) S.mods.global = []; loadedDir = d;
  if (!S.boards[FORUM.rootBoard]) { S.boards[FORUM.rootBoard] = { slug: FORUM.rootBoard, title: 'Ember', emoji: '🔥', about: 'The main campfire: everything Ember, every coin, every module. Open a board of your own for your coin or your crew.', rules: '', by: 'ember', createdAt: now(), mods: [], posts: 0, bans: {} }; mark('boards'); }
  return S;
}
function mark(name) { dirty.add(name); if (!flushTimer) { flushTimer = setImmediate(flush); flushTimer.unref?.(); } }
/** Write every dirty collection now (atomic rename per file). Called automatically after each mutation, at exit, and by tests. */
export function flush() { flushTimer = null; if (!S) return; for (const name of [...dirty]) { dirty.delete(name); if (name.startsWith('comments:')) { const id = name.slice(9); const rows = S.comments.get(id); if (rows) atomicWrite(commentsFile(id), JSON.stringify(rows)); } else atomicWrite(file(name), JSON.stringify(S[name])); } }
process.on('exit', () => { try { flush(); } catch {} });
/** Drop the in-memory state (tests: prove a restart reads everything back). */
export function reload() { flush(); S = null; loadedDir = ''; }
function comments(postId) { const st = state(); let rows = st.comments.get(postId); if (!rows) { rows = readJsonSafe(commentsFile(postId), []); st.comments.set(postId, rows); } return rows; }
const newId = prefix => `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

// ------------------------------------------------------------------ pure helpers
/** NFKC, strip zero-width and control characters (keep newlines and tabs), collapse runs of blank lines. */
export function cleanText(s, max) { let t = String(s ?? '').normalize('NFKC').replace(/[\u200B-\u200F\u2028-\u202E\uFEFF\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); if (max && t.length > max) t = t.slice(0, max); return t; }
export const isWallet = w => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(w || ''));
export function slugify(s) { return String(s || '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 24); }
export function validSlug(slug) { const s = String(slug || ''); if (!/^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/.test(s)) return 'a board name is 3 to 24 characters: letters, numbers and dashes'; if (RESERVED_SLUGS.has(s)) return 'that name is reserved'; return ''; }
/** $CASHTAGS in a text, in order, unique, upper-cased: $EMBER, $NVDAx, $sol → EMBER, NVDAX, SOL. */
export function cashtags(text) { const out = []; const seen = new Set(); for (const m of String(text || '').matchAll(/(?:^|[^A-Za-z0-9$])\$([A-Za-z][A-Za-z0-9]{1,11})\b/g)) { const t = m[1].toUpperCase(); if (!seen.has(t)) { seen.add(t); out.push(t); } } return out; }
export function links(text) { return [...String(text || '').matchAll(/https?:\/\/[^\s<>"')\]]+/gi)].map(m => m[0]); }
/** Reddit's hot ranking: the sign and magnitude of the score, plus age. Newer posts with the same score rank higher. */
export function hotScore(score, at) { const s = Number(score) || 0; const order = Math.log10(Math.max(Math.abs(s), 1)); const sign = s > 0 ? 1 : s < 0 ? -1 : 0; return sign * order + (Number(at) || 0) / 45_000; }
export function tierFor(ember) { const b = Number(ember) || 0; return FORUM.tiers.find(t => b >= t.min) || FORUM.tiers[FORUM.tiers.length - 1]; }

// Words and hosts that are never welcome around the fire: sexual content, slurs, and the phrases scammers use. English patterns match whole words;
// Chinese ones match anywhere. Mods handle everything subtler through reports. Kept short on purpose: a long list blocks honest words.
const BAD_EN = ['porn', 'porno', 'pornhub', 'xvideos', 'onlyfans', 'nudes?', 'nsfw', 'hentai', 'xxx', 'blowjobs?', 'handjobs?', 'cumshots?', 'gangbang', 'escorts?', 'child ?porn', 'cp links?', 'loli', 'rape', 'nigg(?:er|a)s?', 'faggots?', 'retards?', 'kikes?', 'chinks?', 'spics?', 'trannys?', 'trannies', 'seed ?phrase', 'private ?key', 'recovery ?phrase', 'secret ?phrase', 'dm me your (?:seed|key|password)', 'send (?:me )?(?:\\d+ )?(?:sol|usdc|ember) (?:and|to) (?:get|receive|double)', 'airdrop claim link', 'connect (?:your )?wallet (?:here|at) http', 'guaranteed (?:profit|returns?)', 'kill yourself', 'kys'];
const BAD_ZH = ['色情', '黄片', '黄色电影', 'A片', '成人影片', '成人视频', '裸照', '裸聊', '援交', '卖淫', '嫖娼', '强奸', '轮奸', '幼女', '萝莉图', '私钥', '助记词', '种子短语', '恢复短语', '保证收益', '稳赚', '翻倍返还', '去死吧', '傻逼', '操你妈', '肏你妈', '死全家'];
const BAD_HOSTS = /(?:^|\.)(?:pornhub|xvideos|xnxx|xhamster|onlyfans|redtube|youporn|spankbang|chaturbate|stripchat|livejasmin|brazzers)\.[a-z]+$|\.(?:xxx|porn|sex|adult|cam)$/i;
const BAD_RE = new RegExp(`\\b(?:${BAD_EN.join('|')})\\b`, 'i');
/** Is this text welcome? { ok, reason }. Never quotes the offending word back in the reason. */
export function moderateText(text) {
  const t = String(text || ''); const flat = t.normalize('NFKC').replace(/[\u200B-\u200F\uFEFF]/g, '').replace(/[.\-_*]+(?=[a-z])/gi, m => (m.length > 1 ? m : ''));
  if (BAD_RE.test(flat) || BAD_RE.test(t)) return { ok: false, reason: 'that text has a word that is not welcome here (adult content, slurs and scam bait are refused)' };
  for (const w of BAD_ZH) if (flat.includes(w)) return { ok: false, reason: 'that text has a word that is not welcome here (adult content, slurs and scam bait are refused)' };
  const ls = links(t); if (ls.length > FORUM.maxLinks) return { ok: false, reason: `at most ${FORUM.maxLinks} links per message` };
  for (const l of ls) { let host = ''; try { host = new URL(l).hostname.toLowerCase(); } catch { return { ok: false, reason: 'one of the links is not a valid URL' }; } if (BAD_HOSTS.test(host)) return { ok: false, reason: 'links to adult sites are refused' }; }
  if (/(.)\1{29,}/.test(t)) return { ok: false, reason: 'too much of the same character' };
  if (t.length > 40 && t.replace(/\s/g, '').length && (t.match(/[A-Z]/g) || []).length > 0.85 * (t.match(/[A-Za-z]/g) || []).length && (t.match(/[A-Za-z]/g) || []).length > 30) return { ok: false, reason: 'please turn caps lock off' };
  return { ok: true, reason: '' };
}
export function imageKind(b) { if (!b || b.length < 12) return ''; if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'; if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'; if (['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('ascii'))) return 'gif'; return ''; }

// ------------------------------------------------------------------ roles
const ADMINS = () => String(process.env.SOLANA_ADMIN_WALLETS || '').split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
const ENV_MODS = () => String(process.env.FORUM_MODS || '').split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
export const isAdmin = w => Boolean(w) && ADMINS().includes(w);
export const isGlobalMod = w => Boolean(w) && (isAdmin(w) || ENV_MODS().includes(w) || state().mods.global.includes(w));
export const isBoardMod = (w, slug) => Boolean(w) && (isGlobalMod(w) || Boolean(state().boards[slug]?.mods?.includes(w)));
export const roleOf = (w, slug) => (isAdmin(w) ? 'admin' : isGlobalMod(w) ? 'mod' : slug && isBoardMod(w, slug) ? 'boardmod' : '');

// ------------------------------------------------------------------ balances and holdings (pluggable: tests and the demo inject theirs)
let balanceProvider = null, holdingsProvider = null; const balMem = new Map(), holdMem = new Map();
export function setBalanceProvider(fn) { balanceProvider = fn; balMem.clear(); }
export function setHoldingsProvider(fn) { holdingsProvider = fn; holdMem.clear(); }
async function defaultBalance(wallet) {
  const f = process.env.FORUM_BALANCES_FILE; if (f) { const m = readJsonSafe(path.resolve(f), {}); return Number(m[wallet] ?? m['*'] ?? 0) || 0; }
  if (/^(1|true|yes|on)$/i.test(String(process.env.SOLANA_DEMO || ''))) return 25_000;
  const C = await import('./council.mjs'); const D = await import('./dbc.mjs'); return C.balanceOf(D.EMBER_MINT, wallet);
}
/** $EMBER held by a wallet (ui units), cached 5 minutes; an RPC failure keeps the last known figure. */
export async function emberBalance(wallet, { fresh = false } = {}) {
  if (!isWallet(wallet)) return 0; const hit = balMem.get(wallet); if (hit && !fresh && Date.now() - hit.at < 300_000) return hit.v;
  try { const v = Number(await (balanceProvider || defaultBalance)(wallet)) || 0; balMem.set(wallet, { at: Date.now(), v }); return v; } catch { return hit?.v || 0; }
}
async function defaultHoldings(wallet) {
  if (/^(1|true|yes|on)$/i.test(String(process.env.SOLANA_DEMO || ''))) { /* demo: three fixture coins picked by the wallet, so profiles show what the badges look like */ const d = await import('./demo.mjs'); let h = 0; for (const c of wallet) h = (h * 31 + c.charCodeAt(0)) >>> 0; const n = d.MARKETS.length; return [0, 1, 2].map(i => d.MARKETS[(h + i * 7) % n]).map((m, i) => ({ mint: m.mint, symbol: m.symbol, name: m.name, image: m.image || '', route: m.route, amount: 250_000 / (i + 1), usd: (250_000 / (i + 1)) * Number(m.priceUsd || 0) })); }
  if (process.env.FORUM_BALANCES_FILE) return [];
  const D = await import('./dbc.mjs'); const { PublicKey } = await import('@solana/web3.js'); const { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token');
  const conn = D.solanaConnection(); const owner = new PublicKey(wallet); const amounts = new Map();
  for (const programId of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) { try { const r = await conn.getParsedTokenAccountsByOwner(owner, { programId }); for (const a of r.value) { const info = a.account.data.parsed?.info; const ui = Number(info?.tokenAmount?.uiAmount || 0); if (ui > 0) amounts.set(info.mint, (amounts.get(info.mint) || 0) + ui); } } catch {} }
  const rows = []; let markets = []; try { markets = await D.listMarkets(); } catch {}
  for (const l of D.listLaunches()) { const ui = amounts.get(l.mint); if (!ui || l.hidden) continue; const m = markets.find(x => x.pool === l.pool); rows.push({ mint: l.mint, symbol: l.symbol, name: l.name, image: l.image || '', route: `/t/${l.pool}`, amount: ui, usd: ui * Number(m?.priceUsd || 0) }); }
  return rows.sort((a, b) => b.usd - a.usd || b.amount - a.amount).slice(0, 6);
}
/** Ember-launched coins a wallet holds (top 6 by value), cached 10 minutes. Profiles wear them as badges. */
export async function holdingsOf(wallet) { if (!isWallet(wallet)) return []; const hit = holdMem.get(wallet); if (hit && Date.now() - hit.at < 600_000) return hit.v; try { const v = await (holdingsProvider || defaultHoldings)(wallet); holdMem.set(wallet, { at: Date.now(), v }); return v; } catch { return hit?.v || []; } }

// ------------------------------------------------------------------ profiles
function profile(wallet, create = false) { const st = state(); let p = st.profiles[wallet]; if (!p && create) { p = { wallet, name: '', bio: '', avatar: '', avatarAt: 0, joinedAt: now(), seenAt: now(), posts: 0, comments: 0, heat: 0, ember: 0, tier: 'spark', tierAt: 0, ban: null }; st.profiles[wallet] = p; mark('profiles'); } return p || null; }
export const displayName = w => { const p = profile(w); return p?.name || `${String(w).slice(0, 4)}…${String(w).slice(-4)}`; };
/** The bit of a profile that rides on every post and comment. */
export function authorCard(wallet, slug) { const p = profile(wallet); return { wallet, name: p?.name || '', avatar: p?.avatar ? `/api/forum/avatar/${wallet}?v=${p.avatarAt || 0}` : '', tier: p?.tier || 'spark', ember: p?.ember || 0, role: roleOf(wallet, slug) }; }
async function touchTier(wallet, fresh = false) { const p = profile(wallet, true); if (!fresh && now() - (p.tierAt || 0) < 300) return p; const bal = await emberBalance(wallet, { fresh }); p.ember = Math.round(bal); p.tier = tierFor(bal).id; p.tierAt = now(); p.seenAt = now(); mark('profiles'); return p; }
export function updateProfile(wallet, { name, bio }) {
  const p = profile(wallet, true); const n = cleanText(name, FORUM.nameMax).replace(/\s+/g, ' '); const b = cleanText(bio, FORUM.bioMax);
  if (n && n.length < FORUM.nameMin) throw err(400, `a name is ${FORUM.nameMin} to ${FORUM.nameMax} characters`); if (isWallet(String(name || '').trim()) || /^[1-9A-HJ-NP-Za-km-z]{20,}$/.test(n)) throw err(400, 'a name cannot be a wallet address');
  for (const s of [n, b]) { const m = moderateText(s); if (!m.ok) throw err(400, m.reason); }
  if (n && Object.values(state().profiles).some(o => o.wallet !== wallet && o.name && o.name.toLowerCase() === n.toLowerCase())) throw err(409, 'that name is taken');
  p.name = n; p.bio = b; mark('profiles'); return publicProfile(wallet);
}
export function setAvatar(wallet, bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw err(400, 'no image'); if (bytes.length > FORUM.avatarBytes) throw err(413, `an avatar is at most ${Math.round(FORUM.avatarBytes / 1024)} KB`);
  const kind = imageKind(bytes); if (!kind) throw err(415, 'jpg, png or gif only'); const p = profile(wallet, true);
  fs.mkdirSync(avatarDir(), { recursive: true }); for (const old of ['jpg', 'png', 'gif']) { if (old !== kind) { try { fs.unlinkSync(path.join(avatarDir(), `${wallet}.${old}`)); } catch {} } }
  fs.writeFileSync(path.join(avatarDir(), `${wallet}.${kind}`), bytes); p.avatar = kind; p.avatarAt = now(); mark('profiles'); return { kind, url: `/api/forum/avatar/${wallet}?v=${p.avatarAt}` };
}
export function clearAvatar(wallet) { const p = profile(wallet); if (!p?.avatar) return; try { fs.unlinkSync(path.join(avatarDir(), `${wallet}.${p.avatar}`)); } catch {} p.avatar = ''; p.avatarAt = now(); mark('profiles'); }
export function avatarFile(wallet) { if (!isWallet(wallet)) return null; const p = profile(wallet); if (!p?.avatar) return null; const f = path.join(avatarDir(), `${wallet}.${p.avatar}`); return fs.existsSync(f) ? { file: f, type: p.avatar === 'jpg' ? 'image/jpeg' : p.avatar === 'png' ? 'image/png' : 'image/gif', at: p.avatarAt } : null; }
export function publicProfile(wallet) { const p = profile(wallet); if (!p) return null; const { ban, ...rest } = p; return { ...rest, avatar: authorCard(wallet).avatar, banned: ban && ban.until > now() ? { until: ban.until, reason: ban.reason } : null, role: roleOf(wallet) }; }
/** A profile page: identity, $EMBER tier (refreshed), coin badges, recent posts and comments. */
export async function profileView(wallet, viewer) {
  if (!isWallet(wallet)) throw err(400, 'bad wallet'); const st = state(); const known = Boolean(st.profiles[wallet]);
  if (known || viewer === wallet) await touchTier(wallet, viewer === wallet); const p = publicProfile(wallet) || { wallet, name: '', bio: '', avatar: '', joinedAt: 0, posts: 0, comments: 0, heat: 0, ember: 0, tier: 'spark', banned: null, role: roleOf(wallet) };
  const holdings = await holdingsOf(wallet); const posts = Object.values(st.posts).filter(x => x.by === wallet && !x.removed && !x.deleted).sort((a, b) => b.at - a.at).slice(0, 10).map(x => postView(x, viewer));
  const recentComments = []; for (const x of Object.values(st.posts).filter(x => !x.removed).sort((a, b) => b.lastAt - a.lastAt).slice(0, 200)) { for (const c of comments(x.id)) if (c.by === wallet && !c.removed && !c.deleted) recentComments.push({ ...commentView(c, viewer), postId: x.id, postTitle: x.title, board: x.board }); if (recentComments.length >= 10) break; }
  return { profile: { ...p, tierEmoji: tierFor(p.ember).emoji, boards: Object.values(st.boards).filter(b => !b.removed && (b.by === wallet || b.mods.includes(wallet))).map(b => ({ slug: b.slug, title: b.title, emoji: b.emoji, mod: b.mods.includes(wallet) })) }, holdings, posts, comments: recentComments.sort((a, b) => b.at - a.at).slice(0, 10) };
}

// ------------------------------------------------------------------ sessions (sign once, then a bearer token for 30 days)
const nonces = new Map(); const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
export function challenge(wallet) { if (!isWallet(wallet)) throw err(400, 'bad wallet'); const nonce = crypto.randomBytes(12).toString('hex'); const exp = now() + 300; nonces.set(nonce, { wallet, exp }); if (nonces.size > 5000) for (const [k, v] of nonces) if (v.exp < now()) nonces.delete(k); const message = `Ember Campfire · sign in · ${wallet} · ${nonce} · valid 5 minutes · this signature costs nothing and moves nothing`; return { message, nonce, exp }; }
/** Verify the signed challenge and open a session. Returns { token, exp }. `verify(msg, sig, wallet)` is injected so this file stays free of web3 in tests. */
export function openSession({ wallet, message, signature, ua }, verify) {
  if (!isWallet(wallet)) throw err(400, 'bad wallet'); const m = String(message || '').match(/^Ember Campfire · sign in · ([1-9A-HJ-NP-Za-km-z]{32,44}) · ([a-f0-9]{24}) · valid 5 minutes/); if (!m || m[1] !== wallet) throw err(400, 'that is not a sign-in message for this wallet');
  const n = nonces.get(m[2]); if (!n || n.wallet !== wallet || n.exp < now()) throw err(400, 'sign-in expired, try again'); if (!verify(message, signature, wallet)) throw err(400, 'signature did not verify'); nonces.delete(m[2]);
  const st = state(); const token = crypto.randomBytes(24).toString('hex'); const exp = now() + FORUM.sessionDays * 86400; st.sessions[hash(token)] = { wallet, at: now(), exp, ua: String(ua || '').slice(0, 120) };
  const mine = Object.entries(st.sessions).filter(([, s]) => s.wallet === wallet).sort((a, b) => b[1].at - a[1].at); for (const [k] of mine.slice(FORUM.maxSessions)) delete st.sessions[k]; for (const [k, s] of Object.entries(st.sessions)) if (s.exp < now()) delete st.sessions[k]; mark('sessions');
  profile(wallet, true); return { token, exp };
}
export function sessionWallet(token) { if (!token || !/^[a-f0-9]{48}$/.test(token)) return ''; const s = state().sessions[hash(token)]; if (!s || s.exp < now()) return ''; return s.wallet; }
export function closeSession(token) { const st = state(); const k = hash(token || ''); if (st.sessions[k]) { delete st.sessions[k]; mark('sessions'); } }
export function closeAllSessions(wallet) { const st = state(); let n = 0; for (const [k, s] of Object.entries(st.sessions)) if (s.wallet === wallet) { delete st.sessions[k]; n++; } if (n) mark('sessions'); return n; }

// ------------------------------------------------------------------ limits and gates
const writes = new Map(), votes = new Map();
function take(map, key, perMin) { const t = Date.now(); const arr = (map.get(key) || []).filter(x => t - x < 60_000); if (arr.length >= perMin) { const retry = Math.ceil((60_000 - (t - arr[0])) / 1000); throw err(429, `slow down: ${perMin} per minute (try again in ${retry} s)`, { retryIn: retry }); } arr.push(t); map.set(key, arr); if (map.size > 20_000) map.clear(); }
export const takeWrite = wallet => take(writes, wallet, FORUM.writesPerMinute);
export const takeVote = wallet => take(votes, wallet, FORUM.votesPerMinute);
export function resetLimits() { writes.clear(); votes.clear(); }
function banOf(wallet, slug) { const p = profile(wallet); if (p?.ban && p.ban.until > now()) return { ...p.ban, scope: 'site' }; const b = slug ? state().boards[slug]?.bans?.[wallet] : null; if (b && b.until > now()) return { ...b, scope: 'board' }; return null; }
async function gateWrite(wallet, slug) {
  if (!isWallet(wallet)) throw err(401, 'sign in with your wallet first'); const ban = banOf(wallet, slug); if (ban) throw err(403, `you are banned ${ban.scope === 'board' ? 'from this board' : 'from the campfire'} until ${new Date(ban.until * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC${ban.reason ? ` (${ban.reason})` : ''}`);
  if (FORUM.postMinEmber > 0) { const bal = await emberBalance(wallet); if (bal < FORUM.postMinEmber) throw err(403, `hold at least ${FORUM.postMinEmber.toLocaleString('en-US')} $EMBER to post here`); }
  await touchTier(wallet);
}

// ------------------------------------------------------------------ boards
export function boardView(b, viewer) { if (!b) return null; const { bans, ...rest } = b; return { ...rest, mods: b.mods.slice(), root: b.slug === FORUM.rootBoard, me: viewer ? { mod: isBoardMod(viewer, b.slug), banned: Boolean(banOf(viewer, b.slug)) } : undefined }; }
export function getBoard(slug) { const b = state().boards[String(slug || '').toLowerCase()]; if (!b || b.removed) throw err(404, 'no such board'); return b; }
export function listBoards({ q = '', limit = 200 } = {}) { const needle = String(q || '').trim().toLowerCase(); return Object.values(state().boards).filter(b => !b.removed && (!needle || b.slug.includes(needle) || b.title.toLowerCase().includes(needle))).sort((a, b) => (a.slug === FORUM.rootBoard ? -1 : b.slug === FORUM.rootBoard ? 1 : b.posts - a.posts || a.createdAt - b.createdAt)).slice(0, limit).map(b => boardView(b)); }
export function nextBoardAt(wallet) { const last = Object.values(state().boards).filter(b => b.by === wallet).reduce((a, b) => Math.max(a, b.createdAt), 0); return last ? last + FORUM.boardEverySec : 0; }
export async function createBoard(wallet, { slug, title, about, emoji, rules }) {
  if (!isWallet(wallet)) throw err(401, 'sign in with your wallet first'); if (banOf(wallet)) throw err(403, 'you are banned from the campfire');
  const s = slugify(slug || title); const why = validSlug(s); if (why) throw err(400, why); const st = state(); if (st.boards[s]) throw err(409, `e/${s} already exists`);
  const ti = cleanText(title, FORUM.boardTitleMax).replace(/\s+/g, ' ') || s; const ab = cleanText(about, FORUM.aboutMax); const ru = cleanText(rules, FORUM.rulesMax); const em = [...String(emoji || '🔥').trim()].slice(0, 2).join('') || '🔥'; if (/[A-Za-z0-9]/.test(em)) throw err(400, 'the board mark is an emoji');
  for (const x of [s.replace(/-/g, ' '), ti, ab, ru]) { const m = moderateText(x); if (!m.ok) throw err(400, m.reason); }
  if (!isAdmin(wallet)) { const bal = await emberBalance(wallet, { fresh: true }); if (bal < FORUM.boardMinEmber) throw err(403, `hold at least ${FORUM.boardMinEmber.toLocaleString('en-US')} $EMBER to open a board (you hold ${Math.round(bal).toLocaleString('en-US')})`); const next = nextBoardAt(wallet); if (next > now()) throw err(429, `one board per day per wallet: the next one opens in ${Math.ceil((next - now()) / 60)} min`, { retryIn: next - now() }); }
  const b = { slug: s, title: ti, emoji: em, about: ab, rules: ru, by: wallet, createdAt: now(), mods: [wallet], posts: 0, bans: {} }; st.boards[s] = b; mark('boards'); await touchTier(wallet); modlog(wallet, 'board-create', { board: s }); return boardView(b, wallet);
}

// ------------------------------------------------------------------ posts
function tally(v) { let up = 0, down = 0; for (const d of Object.values(v || {})) { if (d > 0) up++; else if (d < 0) down++; } return { up, down, score: up - down }; }
export function postView(p, viewer, { body = true } = {}) {
  const t = tally(p.votes); const gone = p.removed || p.deleted; const poll = p.poll ? { options: p.poll.options.map(o => ({ id: o.id, text: o.text, votes: Object.keys(o.votes || {}).length })), total: p.poll.options.reduce((a, o) => a + Object.keys(o.votes || {}).length, 0), closesAt: p.poll.closesAt, closed: p.poll.closesAt <= now(), mine: viewer ? (p.poll.options.find(o => o.votes?.[viewer])?.id || '') : '' } : null;
  return { id: p.id, board: p.board, by: p.by, author: authorCard(p.by, p.board), title: gone ? (p.removed ? '[removed]' : '[deleted]') : p.title, body: gone ? '' : body ? p.body : '', excerpt: gone ? '' : p.body.slice(0, 180), at: p.at, editedAt: p.editedAt || 0, lastAt: p.lastAt || p.at, ups: t.up, downs: t.down, score: t.score, myVote: viewer ? (p.votes?.[viewer] || 0) : 0, comments: p.comments || 0, pinned: Boolean(p.pinned), locked: Boolean(p.locked), removed: Boolean(p.removed), deleted: Boolean(p.deleted), removedReason: p.removed ? (p.removedReason || '') : '', cashtag: gone ? '' : (p.cashtag || ''), poll, mine: viewer === p.by, canEdit: viewer === p.by && !gone && now() - p.at < FORUM.editWindowSec };
}
export function getPostRaw(id) { const p = state().posts[String(id || '')]; if (!p) throw err(404, 'no such post'); return p; }
export function listPosts({ board = '', sort = 'hot', page = 0, size = FORUM.pageSize, viewer = '', top = 'week', includeRemoved = false } = {}) {
  const st = state(); const t = now(); const since = sort === 'top' ? (top === 'day' ? t - 86400 : top === 'week' ? t - 7 * 86400 : top === 'month' ? t - 30 * 86400 : 0) : 0;
  let rows = Object.values(st.posts).filter(p => (!board || p.board === board) && (includeRemoved || (!p.removed && !st.boards[p.board]?.removed)) && (!since || p.at >= since));
  const key = sort === 'new' ? p => p.at : sort === 'top' ? p => tally(p.votes).score * 1e10 + p.at : sort === 'active' ? p => p.lastAt || p.at : p => hotScore(tally(p.votes).score, p.at);
  rows = rows.map(p => [key(p), p]).sort((a, b) => b[0] - a[0]).map(x => x[1]); if (board) rows = [...rows.filter(p => p.pinned), ...rows.filter(p => !p.pinned)];
  const sz = Math.max(1, Math.min(50, Number(size) || FORUM.pageSize)); const pg = Math.max(0, Number(page) || 0); return { total: rows.length, page: pg, pages: Math.ceil(rows.length / sz), posts: rows.slice(pg * sz, pg * sz + sz).map(p => postView(p, viewer, { body: false })) };
}
function normalizePoll(poll) {
  if (!poll || typeof poll !== 'object') return null; const opts = [...new Set((Array.isArray(poll.options) ? poll.options : []).map(o => cleanText(o, FORUM.pollOptionMax).replace(/\s+/g, ' ')).filter(Boolean))];
  if (opts.length < FORUM.pollMin || opts.length > FORUM.pollMax) throw err(400, `a poll has ${FORUM.pollMin} to ${FORUM.pollMax} options`); for (const o of opts) { const m = moderateText(o); if (!m.ok) throw err(400, m.reason); }
  const hours = Math.max(FORUM.pollHoursMin, Math.min(FORUM.pollHoursMax, Number(poll.hours) || 24)); return { options: opts.map((text, i) => ({ id: `o${i + 1}`, text, votes: {} })), closesAt: now() + Math.round(hours * 3600) };
}
export async function createPost(wallet, { board, title, body, poll }) {
  const b = getBoard(board); if (b.locked && !isBoardMod(wallet, b.slug)) throw err(403, 'this board is locked'); await gateWrite(wallet, b.slug);
  const ti = cleanText(title, FORUM.titleMax).replace(/\s+/g, ' '); const bo = cleanText(body, FORUM.bodyMax); if (ti.length < FORUM.titleMin) throw err(400, `a title is ${FORUM.titleMin} to ${FORUM.titleMax} characters`);
  for (const x of [ti, bo]) { const m = moderateText(x); if (!m.ok) throw err(400, m.reason); } const pl = normalizePoll(poll); if (!bo && !pl) throw err(400, 'say something, or add a poll');
  const st = state(); const dup = Object.values(st.posts).find(p => p.by === wallet && p.title === ti && p.body === bo && now() - p.at < 3600); if (dup) throw err(409, 'you posted exactly this less than an hour ago');
  takeWrite(wallet); /* a refused message costs nothing; only what lands counts against the 3 per minute */
  const p = { id: newId('p'), board: b.slug, by: wallet, title: ti, body: bo, poll: pl, at: now(), lastAt: now(), votes: { [wallet]: 1 }, comments: 0, cashtag: cashtags(`${ti}\n${bo}`)[0] || '' }; st.posts[p.id] = p; b.posts = (b.posts || 0) + 1; const pr = profile(wallet, true); pr.posts++; pr.heat++; mark('posts'); mark('boards'); mark('profiles'); return postView(p, wallet);
}
export function getPost(id, viewer) { const p = getPostRaw(id); const b = state().boards[p.board]; if (b?.removed && !isGlobalMod(viewer)) throw err(404, 'no such post'); return { post: postView(p, viewer), board: boardView(b, viewer) }; }
export function editPost(wallet, id, { title, body }) {
  const p = getPostRaw(id); if (p.by !== wallet) throw err(403, 'not yours'); if (p.removed || p.deleted) throw err(400, 'gone'); if (now() - p.at > FORUM.editWindowSec) throw err(400, `edits are open for ${FORUM.editWindowSec / 60} minutes after posting`);
  const ti = title === undefined ? p.title : cleanText(title, FORUM.titleMax).replace(/\s+/g, ' '); const bo = body === undefined ? p.body : cleanText(body, FORUM.bodyMax); if (ti.length < FORUM.titleMin) throw err(400, 'title too short'); if (!bo && !p.poll) throw err(400, 'say something');
  for (const x of [ti, bo]) { const m = moderateText(x); if (!m.ok) throw err(400, m.reason); } p.title = ti; p.body = bo; p.editedAt = now(); p.cashtag = cashtags(`${ti}\n${bo}`)[0] || ''; mark('posts'); return postView(p, wallet);
}
export function deletePost(wallet, id) { const p = getPostRaw(id); if (p.by !== wallet && !isBoardMod(wallet, p.board)) throw err(403, 'not yours'); if (p.by === wallet) { p.deleted = true; p.deletedAt = now(); } else { p.removed = true; p.removedBy = wallet; p.removedAt = now(); p.removedReason = 'removed by a moderator'; modlog(wallet, 'remove', { post: id }); } mark('posts'); return postView(p, wallet); }

// ------------------------------------------------------------------ notifications (the bell: someone commented on your thread, replied to you, or a mod removed your post)
function notify(wallet, note) { if (!isWallet(wallet)) return; const st = state(); const list = st.notes[wallet] || (st.notes[wallet] = []); list.unshift({ id: newId('n'), at: now(), ...note }); if (list.length > 60) list.length = 60; mark('notes'); }
/** Newest first. `by` is the wallet that did it, `byName` their display name at the time, `postId` where to go. */
export function notificationsOf(wallet, limit = 30) { if (!isWallet(wallet)) return []; return (state().notes[wallet] || []).slice(0, limit); }
// ------------------------------------------------------------------ comments
export function commentView(c, viewer) { const t = tally(c.votes); const gone = c.removed || c.deleted; return { id: c.id, postId: c.postId, parent: c.parent || '', depth: c.depth || 0, by: c.by, author: authorCard(c.by), body: gone ? (c.removed ? '[removed]' : '[deleted]') : c.body, at: c.at, editedAt: c.editedAt || 0, ups: t.up, downs: t.down, score: t.score, myVote: viewer ? (c.votes?.[viewer] || 0) : 0, removed: Boolean(c.removed), deleted: Boolean(c.deleted), mine: viewer === c.by, canEdit: viewer === c.by && !gone && now() - c.at < FORUM.editWindowSec }; }
/** The thread as a flat list in tree order (children under their parent), best or newest first among siblings. */
export function listComments(postId, { sort = 'best', viewer = '' } = {}) {
  getPostRaw(postId); const rows = comments(postId); const kids = new Map(); for (const c of rows) { const k = c.parent || ''; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(c); }
  const cmp = sort === 'new' ? (a, b) => b.at - a.at : sort === 'old' ? (a, b) => a.at - b.at : (a, b) => tally(b.votes).score - tally(a.votes).score || a.at - b.at; const out = [];
  const walk = (parent) => { for (const c of (kids.get(parent) || []).sort(cmp)) { out.push(commentView(c, viewer)); walk(c.id); } }; walk(''); return { total: rows.length, comments: out };
}
export async function createComment(wallet, postId, { body, parent }) {
  const p = getPostRaw(postId); const b = state().boards[p.board]; if (p.removed || p.deleted || b?.removed) throw err(404, 'no such post'); if (p.locked && !isBoardMod(wallet, p.board)) throw err(403, 'this thread is locked'); await gateWrite(wallet, p.board);
  const bo = cleanText(body, FORUM.commentMax); if (!bo) throw err(400, 'say something'); const m = moderateText(bo); if (!m.ok) throw err(400, m.reason);
  const rows = comments(postId); let depth = 0; let par = ''; if (parent) { const pc = rows.find(c => c.id === parent); if (!pc) throw err(404, 'no such comment'); if (pc.removed || pc.deleted) throw err(400, 'that comment is gone'); depth = Math.min(FORUM.commentDepth, (pc.depth || 0) + 1); par = pc.id; }
  if (rows.some(c => c.by === wallet && c.body === bo && now() - c.at < 600)) throw err(409, 'you said exactly this a moment ago');
  takeWrite(wallet); const c = { id: newId('c'), postId, parent: par, depth, by: wallet, body: bo, at: now(), votes: { [wallet]: 1 } }; rows.push(c); p.comments = (p.comments || 0) + 1; p.lastAt = now(); const pr = profile(wallet, true); pr.comments++; pr.heat++; mark(`comments:${postId}`); mark('posts'); mark('profiles');
  const who = { by: wallet, byName: pr.name || '', postId, cid: c.id, board: p.board, title: p.title.slice(0, 80), snippet: bo.slice(0, 120) }; const parentBy = par ? rows.find(x => x.id === par)?.by : ''; if (parentBy && parentBy !== wallet) notify(parentBy, { kind: 'reply', ...who }); if (p.by !== wallet && p.by !== parentBy) notify(p.by, { kind: 'comment', ...who });
  return commentView(c, wallet);
}
/** A comment and its post. Callers pass the post id when they know it (the page always does); the scan over every thread is the fallback. */
function findComment(cid, postId) { const st = state(); if (postId && st.posts[postId]) { const c = comments(postId).find(x => x.id === cid); if (c) return { c, p: st.posts[postId] }; } for (const p of Object.values(st.posts)) { const c = comments(p.id).find(x => x.id === cid); if (c) return { c, p }; } throw err(404, 'no such comment'); }
export function editComment(wallet, cid, { body, postId }) { const { c, p } = findComment(cid, postId); if (c.by !== wallet) throw err(403, 'not yours'); if (c.removed || c.deleted) throw err(400, 'gone'); if (now() - c.at > FORUM.editWindowSec) throw err(400, `edits are open for ${FORUM.editWindowSec / 60} minutes`); const bo = cleanText(body, FORUM.commentMax); if (!bo) throw err(400, 'say something'); const m = moderateText(bo); if (!m.ok) throw err(400, m.reason); c.body = bo; c.editedAt = now(); mark(`comments:${p.id}`); return commentView(c, wallet); }
export function deleteComment(wallet, cid, postId) { const { c, p } = findComment(cid, postId); if (c.by !== wallet && !isBoardMod(wallet, p.board)) throw err(403, 'not yours'); if (c.by === wallet) { c.deleted = true; } else { c.removed = true; c.removedBy = wallet; modlog(wallet, 'remove', { comment: cid, post: p.id }); } mark(`comments:${p.id}`); return commentView(c, wallet); }

// ------------------------------------------------------------------ 🏛 ui.270: what was said about a coin (The Floor reads this at the close)
/** Every post and comment carrying `$SYMBOL` with `at` in (from, to], not removed or deleted, on a board that stands: { kind, id, postId, board, by, at, title, votes }.
 *  A comment counts when its own body carries the cashtag or its thread's post does (a reply in the coin's thread is talk about the coin). Only threads
 *  touched inside the window are opened (a post's lastAt moves with every comment), so the scan stays cheap. Votes are the raw map; the caller weights them. */
export function cashtagActivity(symbol, from, to) {
  const sym = String(symbol || '').toUpperCase(); if (!sym) return []; const st = state(); const out = []; const f = Number(from) || 0; const t = Number(to) || Infinity;
  for (const p of Object.values(st.posts)) {
    if (p.removed || p.deleted || st.boards[p.board]?.removed) continue; const tagged = cashtags(`${p.title}\n${p.body}`).includes(sym);
    if (tagged && p.at > f && p.at <= t) out.push({ kind: 'post', id: p.id, postId: p.id, board: p.board, by: p.by, at: p.at, title: p.title, votes: { ...p.votes } });
    if (!((p.lastAt || p.at) > f)) continue;
    for (const c of comments(p.id)) { if (c.removed || c.deleted || !(c.at > f && c.at <= t)) continue; if (tagged || cashtags(c.body).includes(sym)) out.push({ kind: 'comment', id: c.id, postId: p.id, board: p.board, by: c.by, at: c.at, title: p.title, parent: c.parent || '', depth: c.depth || 0, votes: { ...c.votes } }); } /* 🧩 ui.279: parent and depth, so a Relay can follow the reply chain */
  }
  return out.sort((a, b) => a.at - b.at);
}

// ------------------------------------------------------------------ votes and polls
export function vote(wallet, kind, id, dir, postId) {
  if (!isWallet(wallet)) throw err(401, 'sign in first'); const d = dir > 0 ? 1 : dir < 0 ? -1 : 0; takeVote(wallet);
  if (kind === 'post') { const p = getPostRaw(id); if (p.removed || p.deleted) throw err(400, 'gone'); if (banOf(wallet, p.board)) throw err(403, 'banned'); const before = p.votes[wallet] || 0; if (d) p.votes[wallet] = d; else delete p.votes[wallet]; bumpHeat(p.by, (d - before)); mark('posts'); return { ...tally(p.votes), myVote: d }; }
  const { c, p } = findComment(id, postId); if (c.removed || c.deleted) throw err(400, 'gone'); if (banOf(wallet, p.board)) throw err(403, 'banned'); const before = c.votes[wallet] || 0; if (d) c.votes[wallet] = d; else delete c.votes[wallet]; bumpHeat(c.by, d - before); mark(`comments:${p.id}`); return { ...tally(c.votes), myVote: d };
}
function bumpHeat(wallet, delta) { if (!delta) return; const pr = profile(wallet, true); pr.heat = (pr.heat || 0) + delta; mark('profiles'); }
export function pollVote(wallet, postId, optionId) {
  if (!isWallet(wallet)) throw err(401, 'sign in first'); const p = getPostRaw(postId); if (!p.poll) throw err(400, 'no poll here'); if (p.poll.closesAt <= now()) throw err(400, 'this poll is closed'); if (p.removed || p.deleted) throw err(400, 'gone'); if (banOf(wallet, p.board)) throw err(403, 'banned'); takeVote(wallet);
  const o = p.poll.options.find(x => x.id === optionId); if (!o) throw err(404, 'no such option'); for (const x of p.poll.options) delete x.votes[wallet]; o.votes[wallet] = 1; mark('posts'); return postView(p, wallet).poll;
}

// ------------------------------------------------------------------ reports and moderation
export function report(wallet, { kind, id, reason, postId: hint }) {
  if (!isWallet(wallet)) throw err(401, 'sign in first'); takeVote(wallet); const st = state(); const why = cleanText(reason, 200) || 'no reason given'; let postId = '', board = '';
  if (kind === 'post') { const p = getPostRaw(id); postId = p.id; board = p.board; } else if (kind === 'comment') { const { p } = findComment(id, hint); postId = p.id; board = p.board; } else throw err(400, 'report a post or a comment');
  if (st.reports.some(r => r.by === wallet && r.id === id && !r.resolved)) throw err(409, 'you already reported this'); const r = { rid: newId('r'), kind, id, postId, board, by: wallet, reason: why, at: now(), resolved: false }; st.reports.push(r); if (st.reports.length > 5000) st.reports.splice(0, st.reports.length - 5000); mark('reports'); return { ok: true, open: st.reports.filter(x => x.board === board && !x.resolved).length };
}
function modlog(by, action, payload) { const st = state(); st.modlog.push({ at: now(), by, action, ...payload }); if (st.modlog.length > 5000) st.modlog.splice(0, st.modlog.length - 5000); mark('modlog'); }
/** Everything a moderator can do. Board mods act inside their boards; global mods and admins everywhere; only admins name mods and close boards. */
export function modAction(wallet, action, body = {}) {
  if (!isWallet(wallet)) throw err(401, 'sign in first'); const st = state(); const reason = cleanText(body.reason, 200); const need = slug => { if (!isBoardMod(wallet, slug)) throw err(403, 'moderators only'); };
  const targetPost = () => { const p = getPostRaw(body.id); need(p.board); return p; }; const targetComment = () => { const r = findComment(body.id, body.postId); need(r.p.board); return r; };
  switch (action) {
    case 'remove': { if (body.kind === 'comment') { const { c, p } = targetComment(); c.removed = true; c.removedBy = wallet; c.removedReason = reason; mark(`comments:${p.id}`); if (c.by !== wallet) notify(c.by, { kind: 'removed', by: wallet, byName: '', postId: p.id, cid: c.id, board: p.board, title: p.title.slice(0, 80), snippet: reason }); } else { const p = targetPost(); p.removed = true; p.removedBy = wallet; p.removedAt = now(); p.removedReason = reason; mark('posts'); if (p.by !== wallet) notify(p.by, { kind: 'removed', by: wallet, byName: '', postId: p.id, cid: '', board: p.board, title: p.title.slice(0, 80), snippet: reason }); } resolveReports(body.id, wallet); modlog(wallet, 'remove', { kind: body.kind || 'post', id: body.id, reason }); return { ok: true }; }
    case 'restore': { if (body.kind === 'comment') { const { c, p } = targetComment(); c.removed = false; c.removedBy = ''; mark(`comments:${p.id}`); } else { const p = targetPost(); p.removed = false; p.removedBy = ''; p.removedReason = ''; mark('posts'); } modlog(wallet, 'restore', { kind: body.kind || 'post', id: body.id }); return { ok: true }; }
    case 'lock': case 'unlock': { const p = targetPost(); p.locked = action === 'lock'; mark('posts'); modlog(wallet, action, { id: p.id }); return { ok: true, locked: p.locked }; }
    case 'pin': case 'unpin': { const p = targetPost(); if (action === 'pin' && Object.values(st.posts).filter(x => x.board === p.board && x.pinned && x.id !== p.id).length >= 3) throw err(400, 'three pins per board'); p.pinned = action === 'pin'; mark('posts'); modlog(wallet, action, { id: p.id }); return { ok: true, pinned: p.pinned }; }
    case 'ban': case 'unban': { const target = String(body.wallet || ''); if (!isWallet(target)) throw err(400, 'bad wallet'); if (isGlobalMod(target)) throw err(400, 'moderators cannot be banned here'); const days = Math.max(1, Math.min(3650, Number(body.days) || 7)); const until = now() + days * 86400;
      if (body.board) { const b = getBoard(body.board); need(b.slug); if (action === 'ban') b.bans[target] = { until, by: wallet, reason, at: now() }; else delete b.bans[target]; mark('boards'); } else { if (!isGlobalMod(wallet)) throw err(403, 'site-wide bans are for global moderators'); const pr = profile(target, true); pr.ban = action === 'ban' ? { until, by: wallet, reason, at: now() } : null; mark('profiles'); if (action === 'ban') closeAllSessions(target); }
      modlog(wallet, action, { wallet: target, board: body.board || '', days, reason }); return { ok: true }; }
    case 'resolve': { if (!isBoardMod(wallet, st.reports.find(r => r.rid === body.rid)?.board || '')) throw err(403, 'moderators only'); const r = st.reports.find(x => x.rid === body.rid); if (!r) throw err(404, 'no such report'); r.resolved = true; r.resolvedBy = wallet; r.resolvedAt = now(); mark('reports'); return { ok: true }; }
    case 'board-edit': { const b = getBoard(body.board); need(b.slug); if (body.title !== undefined) b.title = cleanText(body.title, FORUM.boardTitleMax).replace(/\s+/g, ' ') || b.title; if (body.about !== undefined) b.about = cleanText(body.about, FORUM.aboutMax); if (body.rules !== undefined) b.rules = cleanText(body.rules, FORUM.rulesMax); if (body.emoji !== undefined) { const em = [...String(body.emoji || '').trim()].slice(0, 2).join(''); if (em && !/[A-Za-z0-9]/.test(em)) b.emoji = em; } if (body.locked !== undefined) b.locked = Boolean(body.locked);
      for (const x of [b.title, b.about, b.rules]) { const m = moderateText(x); if (!m.ok) throw err(400, m.reason); } mark('boards'); modlog(wallet, 'board-edit', { board: b.slug }); return { ok: true, board: boardView(b, wallet) }; }
    case 'board-remove': case 'board-restore': { if (!isAdmin(wallet)) throw err(403, 'admins only'); const b = st.boards[String(body.board || '').toLowerCase()]; if (!b) throw err(404, 'no such board'); if (b.slug === FORUM.rootBoard) throw err(400, 'the root board stays'); b.removed = action === 'board-remove'; mark('boards'); modlog(wallet, action, { board: b.slug, reason }); return { ok: true }; }
    case 'add-mod': case 'remove-mod': { const target = String(body.wallet || ''); if (!isWallet(target)) throw err(400, 'bad wallet'); if (body.board) { const b = getBoard(body.board); if (!isAdmin(wallet) && b.by !== wallet) throw err(403, 'the board owner or an admin names its mods'); b.mods = b.mods.filter(w => w !== target); if (action === 'add-mod') b.mods.push(target); if (!b.mods.length) b.mods.push(b.by); mark('boards'); } else { if (!isAdmin(wallet)) throw err(403, 'admins only'); st.mods.global = st.mods.global.filter(w => w !== target); if (action === 'add-mod') st.mods.global.push(target); mark('mods'); }
      modlog(wallet, action, { wallet: target, board: body.board || '' }); return { ok: true }; }
    default: throw err(400, 'unknown action');
  }
}
function resolveReports(id, by) { const st = state(); let n = 0; for (const r of st.reports) if (r.id === id && !r.resolved) { r.resolved = true; r.resolvedBy = by; r.resolvedAt = now(); n++; } if (n) mark('reports'); }
/** What a moderator sees: open reports in the boards they moderate, with the reported content, plus the last mod-log lines. */
export function modQueue(wallet) {
  if (!isWallet(wallet)) throw err(401, 'sign in first'); const st = state(); const global = isGlobalMod(wallet); const mine = new Set(Object.values(st.boards).filter(b => b.mods.includes(wallet)).map(b => b.slug)); if (!global && !mine.size) throw err(403, 'moderators only');
  const can = slug => global || mine.has(slug); const reports = st.reports.filter(r => !r.resolved && can(r.board)).slice(-200).reverse().map(r => { let content = null; try { content = r.kind === 'post' ? postView(getPostRaw(r.id), wallet) : commentView(findComment(r.id, r.postId).c, wallet); } catch {} return { ...r, content }; });
  const removed = Object.values(st.posts).filter(p => p.removed && can(p.board)).sort((a, b) => (b.removedAt || 0) - (a.removedAt || 0)).slice(0, 30).map(p => ({ ...postView(p, wallet), title: p.title, body: p.body.slice(0, 300), removedBy: p.removedBy || '' }));
  return { role: isAdmin(wallet) ? 'admin' : global ? 'mod' : 'boardmod', boards: global ? Object.values(st.boards).filter(b => !b.removed).map(b => b.slug) : [...mine], reports, removed, modlog: st.modlog.filter(m => global || mine.has(m.board || '')).slice(-50).reverse(), globalMods: global ? [...new Set([...ADMINS(), ...ENV_MODS(), ...st.mods.global])] : [] };
}

// ------------------------------------------------------------------ home, me, search, stats
export function homeView(viewer) { const st = state(); const posts = listPosts({ sort: 'hot', size: 20, viewer }); const boards = listBoards({ limit: 40 }); const t = now(); return { boards, posts: posts.posts, stats: { boards: boards.length, posts: Object.values(st.posts).filter(p => !p.removed && !p.deleted).length, campers: Object.keys(st.profiles).length, today: Object.values(st.posts).filter(p => p.at > t - 86400).length + Object.values(st.profiles).filter(p => p.seenAt > t - 86400).length }, rules: FORUM }; }
export async function meView(wallet) {
  if (!isWallet(wallet)) throw err(401, 'sign in first'); const p = await touchTier(wallet); const bal = p.ember; const next = nextBoardAt(wallet); const st = state();
  return { wallet, profile: publicProfile(wallet), tier: tierFor(bal), ember: bal, role: roleOf(wallet), modOf: Object.values(st.boards).filter(b => !b.removed && b.mods.includes(wallet)).map(b => b.slug), canCreateBoard: isAdmin(wallet) || (bal >= FORUM.boardMinEmber && next <= now()), boardMinEmber: FORUM.boardMinEmber, postMinEmber: FORUM.postMinEmber, nextBoardAt: next, canPost: FORUM.postMinEmber <= 0 || bal >= FORUM.postMinEmber, banned: publicProfile(wallet)?.banned || null, openReports: isGlobalMod(wallet) ? st.reports.filter(r => !r.resolved).length : st.reports.filter(r => !r.resolved && st.boards[r.board]?.mods.includes(wallet)).length };
}
export function search(q, viewer) { const needle = cleanText(q, 80).toLowerCase(); if (needle.length < 2) return { posts: [], boards: [] }; const st = state(); const posts = Object.values(st.posts).filter(p => !p.removed && !p.deleted && !st.boards[p.board]?.removed && (p.title.toLowerCase().includes(needle) || p.body.toLowerCase().includes(needle) || (needle.startsWith('$') && p.cashtag === needle.slice(1).toUpperCase()))).sort((a, b) => b.at - a.at).slice(0, 30).map(p => postView(p, viewer, { body: false })); return { posts, boards: listBoards({ q: needle.replace(/^e\//, ''), limit: 10 }) }; }
export function forumStats() { const st = state(); return { boards: Object.values(st.boards).filter(b => !b.removed).length, posts: Object.keys(st.posts).length, profiles: Object.keys(st.profiles).length, sessions: Object.keys(st.sessions).length, openReports: st.reports.filter(r => !r.resolved).length, dir: dir() }; }
