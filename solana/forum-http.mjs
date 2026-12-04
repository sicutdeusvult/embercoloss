// 🔥 Campfire routes (ui.87): /api/forum/*. Mounted by server.mjs, which passes its own helpers (json, readBody, per-IP rate buckets) so this file
// has no framework of its own. Sessions: the wallet signs one challenge, then sends `authorization: Bearer <token>` for 30 days.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import * as F from './forum.mjs';

const bearer = req => { const h = String(req.headers.authorization || ''); const m = h.match(/^Bearer\s+([a-f0-9]{48})$/i); return m ? m[1].toLowerCase() : ''; };
const viewerOf = req => F.sessionWallet(bearer(req));
const need = req => { const w = viewerOf(req); if (!w) throw Object.assign(new Error('sign in with your wallet first'), { statusCode: 401 }); return w; };
let verifyImpl = null;
/** ed25519 check of a signed sign-in message (base58 signature, base58 wallet). */
async function verify(message, signature, wallet) { if (!verifyImpl) { const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default; const { PublicKey } = await import('@solana/web3.js'); verifyImpl = (m, s, w) => { try { return nacl.sign.detached.verify(Buffer.from(m, 'utf8'), bs58.decode(String(s || '')), new PublicKey(w).toBytes()); } catch { return false; } }; } return verifyImpl(message, signature, wallet); }
/** Read a body up to `max` bytes. Past the cap the rest is drained (so the 413 reaches the browser) unless it is absurdly large, then the socket is dropped. */
function readLimited(req, max) { return new Promise((ok, reject) => { let size = 0; let over = false; const chunks = []; req.on('data', c => { size += c.length; if (over) { if (size > max * 4) req.destroy(); return; } if (size > max) { over = true; chunks.length = 0; return; } chunks.push(c); }); req.on('end', () => ok(over ? null : Buffer.concat(chunks))); req.on('error', reject); }); }
const seg = (p, i) => decodeURIComponent(p.split('/')[i] || '');
const int = (v, d) => { const n = Number.parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : d; };

/** @param ctx { json, readBody, readJson, rate, security, demo } from server.mjs */
export async function handleForum(req, res, url, ctx) {
  try { await route(req, res, url, ctx); } catch (e) { const status = e?.statusCode || 500; ctx.json(res, status, { error: String(e?.message || e).slice(0, 200), ...(e?.retryIn ? { retryIn: e.retryIn } : {}) }, status === 429 && e?.retryIn ? { 'retry-after': String(e.retryIn) } : {}); }
}
async function route(req, res, url, ctx) {
  const { json, readJson, rate } = ctx; const p = url.pathname.slice('/api/forum'.length) || '/'; const get = req.method === 'GET', post = req.method === 'POST';
  if (!get && !post) { json(res, 405, { error: 'Use GET or POST.' }); return; }
  if (get) rate(req, 'forum-read', 600); else rate(req, 'forum-write', 120); /* per IP; the per-wallet limits (3 messages, 40 votes a minute) are the real gate */
  const noStore = { 'cache-control': 'no-store' }; const viewer = viewerOf(req);
  // ---- public reads
  if (p === '/' || p === '/home') { json(res, 200, F.homeView(viewer), noStore); return; }
  if (p === '/boards' && get) { json(res, 200, { boards: F.listBoards({ q: url.searchParams.get('q') || '', limit: int(url.searchParams.get('limit'), 200) }) }, noStore); return; }
  if (p === '/search' && get) { json(res, 200, F.search(url.searchParams.get('q') || '', viewer), noStore); return; }
  if (p === '/stats' && get) { json(res, 200, F.forumStats(), noStore); return; }
  if (p.startsWith('/avatar/') && get) { const a = F.avatarFile(seg(p, 2)); if (!a) { json(res, 404, { error: 'no avatar' }); return; } let info; try { info = await stat(a.file); } catch { json(res, 404, { error: 'no avatar' }); return; } ctx.security(res); res.writeHead(200, { 'content-type': a.type, 'content-length': info.size, 'cache-control': 'public, max-age=86400', 'content-disposition': 'inline', 'x-content-type-options': 'nosniff' }); createReadStream(a.file).pipe(res); return; }
  if (p.startsWith('/b/') && get) { const slug = seg(p, 2).toLowerCase(); const b = F.getBoard(slug); const list = F.listPosts({ board: b.slug, sort: url.searchParams.get('sort') || 'hot', top: url.searchParams.get('top') || 'week', page: int(url.searchParams.get('page'), 0), size: int(url.searchParams.get('size'), F.FORUM.pageSize), viewer }); json(res, 200, { board: F.boardView(b, viewer), ...list }, noStore); return; }
  if (p === '/posts' && get) { json(res, 200, F.listPosts({ sort: url.searchParams.get('sort') || 'hot', top: url.searchParams.get('top') || 'week', page: int(url.searchParams.get('page'), 0), size: int(url.searchParams.get('size'), F.FORUM.pageSize), viewer }), noStore); return; }
  if (p.startsWith('/p/') && get && p.split('/').length === 3) { const id = seg(p, 2); const v = F.getPost(id, viewer); const c = F.listComments(id, { sort: url.searchParams.get('sort') || 'best', viewer }); json(res, 200, { ...v, ...c }, noStore); return; }
  if (p.startsWith('/u/') && get) { json(res, 200, await F.profileView(seg(p, 2), viewer), noStore); return; }
  // ---- sign in
  if (p === '/auth/challenge' && post) { const body = await readJson(req, 4000); json(res, 200, F.challenge(String(body.wallet || '')), noStore); return; }
  if (p === '/auth/verify' && post) { const body = await readJson(req, 8000); const wallet = String(body.wallet || ''); const ok = await verify(String(body.message || ''), String(body.signature || ''), wallet); const s = F.openSession({ wallet, message: body.message, signature: body.signature, ua: req.headers['user-agent'] }, () => ok); json(res, 200, { ...s, me: await F.meView(wallet) }, noStore); return; }
  if (p === '/auth/logout' && post) { F.closeSession(bearer(req)); json(res, 200, { ok: true }, noStore); return; }
  if (p === '/me' && get) { const w = viewer; if (!w) { json(res, 200, { wallet: '', signedIn: false }, noStore); return; } json(res, 200, { signedIn: true, ...(await F.meView(w)) }, noStore); return; }
  // ---- signed-in writes
  if (p === '/me/notifications' && get) { const w = need(req); json(res, 200, { items: F.notificationsOf(w, int(url.searchParams.get('limit'), 30)) }, noStore); return; }
  if (p === '/me/profile' && post) { const w = need(req); const body = await readJson(req, 8000); json(res, 200, { profile: F.updateProfile(w, { name: body.name, bio: body.bio }) }, noStore); return; }
  if (p === '/me/avatar' && post) { const w = need(req); rate(req, 'forum-avatar', 6); if (url.searchParams.get('clear') === '1') { F.clearAvatar(w); json(res, 200, { ok: true, url: '' }, noStore); return; } const bytes = await readLimited(req, F.FORUM.avatarBytes); if (!bytes) { json(res, 413, { error: `an avatar is at most ${Math.round(F.FORUM.avatarBytes / 1024)} KB` }, noStore); return; } json(res, 200, F.setAvatar(w, bytes), noStore); return; }
  if (p === '/boards' && post) { const w = need(req); const body = await readJson(req, 16_000); json(res, 200, { board: await F.createBoard(w, body) }, noStore); return; }
  if (p.startsWith('/b/') && post && p.endsWith('/posts')) { const w = need(req); const body = await readJson(req, 32_000); json(res, 200, { post: await F.createPost(w, { board: seg(p, 2).toLowerCase(), title: body.title, body: body.body, poll: body.poll }) }, noStore); return; }
  if (p.startsWith('/p/') && post) {
    const parts = p.split('/'); const id = seg(p, 2); const action = parts[3] || ''; const w = need(req); const body = await readJson(req, 16_000);
    if (action === 'comments') { json(res, 200, { comment: await F.createComment(w, id, { body: body.body, parent: body.parent }) }, noStore); return; }
    if (action === 'vote') { json(res, 200, F.vote(w, 'post', id, Number(body.dir)), noStore); return; }
    if (action === 'poll') { json(res, 200, { poll: F.pollVote(w, id, String(body.option || '')) }, noStore); return; }
    if (action === 'edit') { json(res, 200, { post: F.editPost(w, id, { title: body.title, body: body.body }) }, noStore); return; }
    if (action === 'delete') { json(res, 200, { post: F.deletePost(w, id) }, noStore); return; }
    if (action === 'c' && parts[4]) { const cid = seg(p, 4); const sub = parts[5] || ''; if (sub === 'vote') { json(res, 200, F.vote(w, 'comment', cid, Number(body.dir), id), noStore); return; } if (sub === 'edit') { json(res, 200, { comment: F.editComment(w, cid, { body: body.body, postId: id }) }, noStore); return; } if (sub === 'delete') { json(res, 200, { comment: F.deleteComment(w, cid, id) }, noStore); return; } }
  }
  if (p === '/report' && post) { const w = need(req); const body = await readJson(req, 8000); json(res, 200, F.report(w, { kind: String(body.kind || ''), id: String(body.id || ''), postId: String(body.postId || ''), reason: body.reason }), noStore); return; }
  if (p === '/mod/queue' && get) { json(res, 200, F.modQueue(need(req)), noStore); return; }
  if (p.startsWith('/mod/') && post) { const w = need(req); const body = await readJson(req, 16_000); json(res, 200, F.modAction(w, seg(p, 2), body), noStore); return; }
  json(res, 404, { error: 'Not found.' });
}
