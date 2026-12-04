// 👾 ui.314 · Friends routes: /api/friends/* (the studio's design call, a coin's shelf and gallery, a holder's transactions) and
// /f/<mint>/... (the metadata mirror of the chain: the collection JSON, every Friend's JSON, SVG and PNG, the atlas). Mounted by
// server.mjs, which passes its helpers (json, readJson, rate, security). The chain is read through a 15-second snapshot cache.
import * as F from './friends.mjs';
import * as A from './friends-art.mjs';
import * as V from './friends-vault.mjs';

const seg = (p, i) => decodeURIComponent(p.split('/')[i] || '');
const isKey = s => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s || ''));
const isDemoKey = s => /^[A-Za-z0-9]{32,44}$/.test(String(s || '')); /* the demo's mints carry zeros */
const snaps = new Map(); const SNAP_MS = 15_000;
export const _resetFriendsCache = () => snaps.clear();
async function launchOf(mint, demo = false) { if (demo) { const D = await import('./demo.mjs'); return D.MARKETS.find(l => (l.mint === mint || l.pool === mint) && l.mode === 'friends') || null; } const D = await import('./dbc.mjs'); return D.listLaunchesAll().find(l => l.mint === mint && l.mode === 'friends') || null; }
async function snapshotOf(l, { deps = {} } = {}) {
  const hit = snaps.get(l.mint); if (hit && Date.now() - hit.at < SNAP_MS) return hit.snap;
  if (!F.FRIENDS.enabled) return null;
  const D = deps.dbc || await import('./dbc.mjs'); const conn = deps.connection || D.solanaConnection();
  try { const snap = await V.snapshot(conn, F.FRIENDS.programId(), l.mint); snaps.set(l.mint, { at: Date.now(), snap }); return snap; } catch (e) { return hit?.snap || null; }
}
const ser = (k, v) => (typeof v === 'bigint' ? v.toString() : v?.toBase58 ? v.toBase58() : v);
const pub = v => JSON.parse(JSON.stringify(v, ser));
/** One Friend's public row: its number, state, owner, traits as names, image urls. Pure over the design and the snapshot. */
export function friendRow(l, d, n, snapFriend) {
  const i = n - 1; const traits = d.launch?.assignments?.[i] || null;
  return { n, index: i, name: F.friendName(l.symbol, n), asset: snapFriend?.asset || null, state: snapFriend?.state || (d.launch ? 'minting' : 'unknown'), owner: snapFriend?.owner || null, inEscrow: snapFriend?.inEscrow ?? null, timesStaked: snapFriend?.timesStaked || 0, traits, attributes: traits ? A.attributesOf(d.atlas, traits) : [], image: F.friendImage(l.mint, n, 'png'), svg: F.friendImage(l.mint, n, 'svg'), json: F.friendUri(l.mint, n) };
}
/** The shelf: the state-machine view plus the live counts of the chain (when the vault stands). */
export function shelfOf(l, d, view, snap) {
  const chain = snap?.initialized ? { available: snap.config.available, staked: snap.config.staked, pending: snap.config.pending, total: snap.config.total, paused: snap.config.paused, vaultBalance: snap.vaultBalance.toString(), vaultCoins: Number(snap.vaultBalance) / 10 ** Number(snap.config.decimals), tickets: snap.tickets.length, deposit: snap.config.deposit.toString(), unit: snap.config.unit.toString(), decimals: snap.config.decimals, collection: snap.config.collection.toBase58(), authority: snap.config.authority ? snap.config.authority.toBase58() : null, fees: { stakeSol: Number(snap.config.stakeFee) / 1e9, unstakeSol: Number(snap.config.unstakeFee) / 1e9, rerollSol: Number(snap.config.rerollFee) / 1e9 }, atlas: snap.atlas ? { sealed: snap.atlas.sealed, len: snap.atlas.len, size: snap.atlas.size, hash: snap.atlas.len ? A.atlasHash(A.decodeAtlas(snap.atlas.bytes)) : '' } : null, stakes: Number(snap.config.stakes), unstakes: Number(snap.config.unstakes), rerolls: Number(snap.config.rerolls) } : null;
  return { ...view, chain, design: view.design ? { ...view.design, samples: (d?.samples || []).slice(0, 5) } : null };
}
/** @param ctx { json, readJson, rate, security } from server.mjs */
export async function handleFriends(req, res, url, ctx, { deps = {} } = {}) {
  try { await route(req, res, url, ctx, deps); } catch (e) { const status = e?.status || e?.statusCode || 500; ctx.json(res, status, { error: String(e?.message || e).slice(0, 240) }); }
}
async function route(req, res, url, ctx, deps) {
  const { json, readJson, rate } = ctx; const get = req.method === 'GET', post = req.method === 'POST'; const noStore = { 'cache-control': 'no-store' };
  // ---- the metadata mirror: /f/<mint>/collection.json · /f/<mint>/<n>.json|.svg|.png · /f/<mint>/atlas.json|.bin
  if (url.pathname.startsWith('/f/')) {
    if (!get && req.method !== 'HEAD') { json(res, 405, { error: 'Use GET.' }); return; }
    const mint = seg(url.pathname, 2); const what = seg(url.pathname, 3); if (!(ctx.demo ? isDemoKey(mint) : isKey(mint)) || !what) { json(res, 404, { error: 'unknown Friend' }); return; }
    const l = await launchOf(mint, ctx.demo); const d = l ? (ctx.demo ? F.demoFriends(l) : F.designOf(l)) : null; if (!l || !d?.launch) { json(res, 404, { error: 'no Friends collection on this coin' }); return; }
    const long = { 'cache-control': 'public, max-age=3600' };
    if (what === 'collection.json') { json(res, 200, F.collectionMeta(l, d), long); return; }
    if (what === 'atlas.json') { json(res, 200, { mint, atlas: d.atlas, hash: d.atlasHash, bytes: d.atlasBytes, supply: d.launch.supply, program: F.FRIENDS.programId(), account: F.FRIENDS.programId() ? V.addresses(F.FRIENDS.programId(), mint).atlas.toBase58() : null, assignments: d.launch.assignments }, long); return; }
    if (what === 'atlas.bin') { ctx.security(res); const b = A.encodeAtlas(d.atlas); res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': b.length, ...long }); res.end(b); return; }
    const m = /^(\d+)\.(json|svg|png)$/.exec(what); if (!m) { json(res, 404, { error: 'unknown Friend' }); return; }
    const n = Number(m[1]); if (!(n >= 1 && n <= d.launch.supply)) { json(res, 404, { error: `this collection has ${d.launch.supply} Friends` }); return; }
    if (m[2] === 'json') { json(res, 200, F.friendMeta(l, d, n), long); return; }
    ctx.security(res);
    if (m[2] === 'svg') { const svg = F.friendSvg(d, n, { scale: 16 }); res.writeHead(200, { 'content-type': 'image/svg+xml', ...long }); res.end(svg); return; }
    const png = F.friendPng(d, n, { scale: 16 }); res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length, ...long }); res.end(png); return;
  }
  const p = url.pathname.slice('/api/friends'.length) || '/';
  if (!get && !post) { json(res, 405, { error: 'Use GET or POST.' }); return; }
  if (get) rate(req, 'friends-read', 300); else rate(req, 'friends-write', 30);
  // ---- the studio
  if (p === '/' || p === '/ready') { const r = F.friendsReady(); json(res, 200, { ...r, limits: { sizes: A.ART.sizes, defaultSize: A.ART.defaultSize, traitsMin: A.ART.traitsMin, traitsMax: A.ART.traitsMax, defaultTraits: A.ART.defaultTraits, supplyMin: A.ART.supplyMin, supplyMax: A.ART.supplyMax, defaultSupply: A.ART.defaultSupply, descriptionMax: A.ART.descriptionMax, designsPerWalletDay: F.FRIENDS.designsPerWalletDay() }, tollBps: F.FRIENDS.tollBps, royaltyBps: F.FRIENDS.royaltyBps, fees: F.FRIENDS.fees(), lamportsPerFriend: F.FRIENDS.lamportsPerFriend(), model: A.ART.model(), tollRoutes: F.FRIENDS.tollRoutes }, noStore); return; }
  if (p === '/design' && post) {
    rate(req, 'friends-design', 6); const body = await readJson(req);
    if (!F.FRIENDS.enabled) { json(res, 503, { error: 'Friends is not open on this server (FRIENDS_PROGRAM_ID is not set)' }); return; }
    const d = await F.createDesign({ creatorWallet: String(body.creatorWallet || ''), description: String(body.description || ''), traits: Number(body.traits) || A.ART.defaultTraits, size: Number(body.size) || A.ART.defaultSize, supply: Number(body.supply) || A.ART.defaultSupply, log: m => console.log(`[friends] ${m}`) });
    json(res, 200, { design: d, quota: F.quotaCheck(d.creatorWallet) }, noStore); return;
  }
  if (p.startsWith('/design/') && get) {
    const id = seg(p, 2); const d = F.loadDesign(id); if (!d) { json(res, 404, { error: 'no such design (drafts expire after 72 hours)' }); return; }
    const m = /^(\d+)\.svg$/.exec(seg(p, 3) || ''); if (m) { const k = Number(m[1]); const traits = d.samples?.[k]; if (!traits) { json(res, 404, { error: 'no such sample' }); return; } ctx.security(res); res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=600' }); res.end(A.renderSvg(d.atlas, traits, { scale: 8 })); return; }
    const supply = Number(url.searchParams.get('supply') || 0); json(res, 200, { design: F.publicDesign(d), quota: F.quotaCheck(d.creatorWallet), numbers: supply ? A.collectionNumbers({ supply, atlasBytes: d.atlasBytes, lamportsPerFriend: F.FRIENDS.lamportsPerFriend() }) : null }, noStore); return;
  }
  // ---- a coin's shelf, gallery, a wallet, the transactions
  const mint = seg(p, 1); if (!(ctx.demo ? isDemoKey(mint) : isKey(mint))) { json(res, 404, { error: 'unknown coin' }); return; }
  const l = await launchOf(mint, ctx.demo); if (!l) { json(res, 404, { error: 'no Friends collection on this coin' }); return; }
  const d = ctx.demo ? F.demoFriends(l) : F.designOf(l); const view = ctx.demo ? F.demoFriendsView(l) : F.friendsView(l); const rest = p.slice(1 + mint.length) || '/';
  const snapshotFor = async () => (ctx.demo ? F.demoSnapshot(l) : snapshotOf(l, { deps }));
  if (rest === '/' && get) { const snap = await snapshotFor(); json(res, 200, pub(shelfOf(l, d, view, snap)), noStore); return; }
  if (rest === '/gallery' && get) {
    const snap = await snapshotFor(); const supply = d?.launch?.supply || 0; const per = Math.max(1, Math.min(120, Number(url.searchParams.get('per') || 48))); const page = Math.max(0, Number(url.searchParams.get('page') || 0)); const state = String(url.searchParams.get('state') || '');
    let rows = []; for (let n = 1; n <= supply; n++) rows.push(friendRow(l, d, n, snap?.friends?.[n - 1] || null)); if (state) rows = rows.filter(r => r.state === state);
    json(res, 200, pub({ supply, total: rows.length, page, per, friends: rows.slice(page * per, page * per + per) }), noStore); return;
  }
  if (rest.startsWith('/wallet/') && get) {
    const owner = seg(rest, 2); if (!isKey(owner)) { json(res, 400, { error: 'owner must be a Solana address' }); return; }
    const snap = await snapshotFor(); if (!snap?.initialized) { json(res, 200, { owner, friends: [], tickets: [], ready: [] }, noStore); return; }
    const mine = snap.friends.filter(f => f.owner === owner).map(f => friendRow(l, d, f.index + 1, f));
    const tickets = snap.tickets.filter(t => t.owner && t.owner.toBase58() === owner); let ready = [];
    if (tickets.length) { try { const D = deps.dbc || await import('./dbc.mjs'); const conn = deps.connection || D.solanaConnection(); ready = (await V.plannedDraws(conn, snap.a, snap.config, snap.registry, tickets)).filter(x => x.draw).map(x => ({ ticket: x.ticket.address.toBase58(), asset: x.draw.asset.toBase58(), index: x.draw.index, kind: x.ticket.kind })); } catch {} }
    json(res, 200, pub({ owner, friends: mine, tickets: tickets.map(t => ({ ticket: t.address.toBase58(), kind: t.kind === V.TICKET_REROLL ? 'reroll' : 'stake', requestSlot: t.requestSlot.toString(), createdAt: t.createdAt })), ready, unit: view.unitCoins, deposit: view.depositCoins }), noStore); return;
  }
  if (rest.startsWith('/tx/') && post) {
    const kind = seg(rest, 2); const body = await readJson(req);
    if (ctx.demo) { json(res, 400, { error: 'demo server: no real transactions. Launch a Friends coin on the production site to stake.' }); return; }
    if (!F.FRIENDS.enabled) { json(res, 503, { error: 'Friends is not open on this server' }); return; }
    if (kind === 'submit') { /* the signed transaction goes out through Ember's rail (sendRaw, its guards); the shelf is re-read on the next call */ const D = deps.dbc || await import('./dbc.mjs'); const r = await (deps.submit || D.submitSigned)(String(body.signedTransaction || '')); snaps.delete(l.mint); json(res, 200, r, noStore); return; }
    const owner = String(body.owner || ''); if (!isKey(owner)) { json(res, 400, { error: 'owner must be a Solana address' }); return; }
    const snap = await snapshotOf(l, { deps }); if (!snap?.initialized) { json(res, 409, { error: 'the vault is still being built; try again in a minute' }); return; }
    const D = deps.dbc || await import('./dbc.mjs'); const conn = deps.connection || D.solanaConnection(); const C = deps.core || await import('./friends-core.mjs');
    if (kind === 'stake') { if (snap.config.paused) { json(res, 409, { error: 'staking is paused right now (unstaking always works)' }); return; } if (snap.config.available < snap.config.pending + 1) { json(res, 409, { error: 'every Friend is out: buy one on a marketplace or wait for an unstake' }); return; } json(res, 200, await C.stakeTx(conn, snap.a, snap.config, { user: owner }), noStore); return; }
    const asset = String(body.asset || ''); if ((kind === 'unstake' || kind === 'reroll') && !isKey(asset)) { json(res, 400, { error: 'asset must be the Friend\'s address' }); return; }
    if (kind === 'unstake') { json(res, 200, await C.unstakeTx(conn, snap.a, snap.config, { user: owner, asset }), noStore); return; }
    if (kind === 'reroll') { if (snap.config.paused) { json(res, 409, { error: 'rerolls are paused right now' }); return; } json(res, 200, await C.rerollTx(conn, snap.a, snap.config, { user: owner, asset }), noStore); return; }
    if (kind === 'claim') { const ticket = String(body.ticket || ''); if (!isKey(ticket) || !isKey(asset)) { json(res, 400, { error: 'ticket and asset are needed (from /wallet/<owner> ready[])' }); return; } json(res, 200, await C.claimTx(conn, snap.a, snap.config, { user: owner, ticket, asset }), noStore); return; }
    json(res, 404, { error: 'tx must be stake, unstake, reroll, claim or submit' }); return;
  }
  json(res, 404, { error: 'Not found.' });
}
