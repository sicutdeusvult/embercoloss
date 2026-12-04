// 👀 fomode: FOMO traders (fomo.family) as a directory of fee recipients. A fomode coin sends the whole module side to ONE trader,
// picked by X handle at launch. The wallet is never typed by the launcher: it is the one on record for that handle, pinned into the launch
// record at prepare time, so a launcher cannot point "@unipcs" at a wallet of their own. Two sources feed the directory:
//   the REGISTRY  traders the platform adds by hand (npm run fomo:add: handle, the wallet fomo.family shows, name, picture), always on
//   the LIVE list the clan leaderboard's top members, only when a FOMO login is configured (their API answers signed-in users only)
// A registry wallet is authoritative; the live list fills stats and adds handles the registry does not have.
//   FOMO_TRADERS_FILE      the registry (default .data/fomo-traders.json)
//   FOMO_LEADERBOARD_URL   default https://prod-api.fomo.family/v2/clans/leaderboard?window=all&limit=25
//   FOMO_CACHE_MIN         minutes a fetch stays fresh (default 10); a stale copy on disk still serves search when FOMO is down
//   FOMO_FIXTURE=1         serve the built-in fixture (local demo, tests) instead of fetching
//   FOMO_PRIVY_REFRESH_TOKEN  the API answers signed-in users only: a Privy session for a FOMO account made for Ember (fomo-auth.mjs renews it)
//   FOMO_HEADERS           JSON of extra request headers, added to the front-end shape the request already has (browser UA, origin, referer, bearer)
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey } from '@solana/web3.js';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { fomoAccessToken, fomoAuthConfigured } from './fomo-auth.mjs';

export const FOMO_URL = String(process.env.FOMO_LEADERBOARD_URL || 'https://prod-api.fomo.family/v2/clans/leaderboard?window=all&limit=25');
/** The request as fomo.family's own front end makes it (a plain node fetch gets HTTP 431 `unauthorized`): browser shape plus the Privy
 *  bearer of Ember's FOMO session when one is configured. FOMO_HEADERS adds or overrides. */
export async function fomoHeaders({ fetchImpl = globalThis.fetch } = {}) {
  const base = fomoHeadersSync(); if (fomoAuthConfigured() && !('authorization' in base)) base.authorization = `Bearer ${await fomoAccessToken({ fetchImpl })}`; return base;
}
export function fomoHeadersSync() {
  const base = { accept: 'application/json, text/plain, */*', 'accept-language': 'en-US,en;q=0.9', origin: 'https://fomo.family', referer: 'https://fomo.family/', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36', 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-site' };
  let extra = {}; try { extra = JSON.parse(String(process.env.FOMO_HEADERS || '{}')) || {}; } catch {} for (const [k, v] of Object.entries(extra)) if (v === null || v === '') delete base[k.toLowerCase()]; else base[k.toLowerCase()] = String(v);
  return base;
}
const CACHE_MS = Math.max(1, Number(process.env.FOMO_CACHE_MIN || 10)) * 60_000;
const STALE_OK_MS = 7 * 86_400_000; // a copy on disk older than this is not used for a NEW launch (search still works, launch says so)
const cacheFile = () => path.resolve(process.env.FOMO_CACHE_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'fomo-leaderboard.json'));
export const HANDLE_RE = /^[A-Za-z0-9_]{1,30}$/; // a FOMO username: usually the X handle (15 max), sometimes longer ("doctorshrimppuertorico")
export const normHandle = h => String(h || '').trim().replace(/^@/, '').toLowerCase();
/** A valid 32-byte address, on the curve or not: FOMO issues some users a program-derived (smart) wallet, which can own token accounts and receive SOL like any other. */
const isPubkey = w => { try { return new PublicKey(String(w)).toBytes().length === 32; } catch { return false; } };

/** The leaderboard JSON → one flat, de-duplicated member list, best PnL first. Exported for tests. */
/** ui.216: one authorized GET of a fomo.family API url (the session bearer renewed once on a 431/401/403), json or throw. */
export async function fomoFetchJson(url, { fetchImpl = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    let res = await fetchImpl(url, { headers: await fomoHeaders({ fetchImpl }), signal: ac.signal });
    if ((res.status === 431 || res.status === 401 || res.status === 403) && fomoAuthConfigured()) { await fomoAccessToken({ fetchImpl, force: true }); res = await fetchImpl(url, { headers: await fomoHeaders({ fetchImpl }), signal: ac.signal }); }
    if (!res.ok) { const e = new Error(`FOMO HTTP ${res.status}`); e.status = res.status; throw e; }
    return await res.json();
  } finally { clearTimeout(t); }
}
/** ui.216: every FOMO user anywhere in a fomo.family JSON (userHandle + a Solana address), restricted skipped, first hit wins. Pure. */
export function extractFomoUsers(json) {
  const out = new Map();
  const walk = o => { if (!o || typeof o !== 'object') return;
    if (!Array.isArray(o) && typeof o.userHandle === 'string' && isPubkey(o.address)) { const h = normHandle(o.userHandle); if (HANDLE_RE.test(h) && !o.isRestricted && !out.has(h)) out.set(h, { handle: h, wallet: String(o.address), name: String(o.displayName || o.userHandle) }); }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v); };
  walk(json); return [...out.values()];
}
/** ui.216: the DEEP roster: the board widened to `limitClans` clans, then each clan's FULL member list (the leaderboard only carries
 *  topMembers while memberCount says 27), via FOMO_CLAN_MEMBERS_URL ({id}/{limit} placeholders; a 404 means fomo.family keeps no
 *  such endpoint and that clan contributes its top members only).  Every pair comes with a published wallet; nothing is looked up elsewhere. */
export async function fomoClanRoster({ limitClans = 100, perClan = 200, fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  const boardUrl = /limit=\d+/.test(FOMO_URL) ? FOMO_URL.replace(/limit=\d+/, `limit=${limitClans}`) : `${FOMO_URL}${FOMO_URL.includes('?') ? '&' : '?'}limit=${limitClans}`;
  const json = await fomoFetchJson(boardUrl, { fetchImpl });
  const clans = json?.responseObject?.leaderboard || json?.leaderboard || [];
  const users = new Map(); for (const u of extractFomoUsers(json)) users.set(u.handle, u);
  const tpl = String(process.env.FOMO_CLAN_MEMBERS_URL || 'https://prod-api.fomo.family/v2/clans/{id}/members?limit={limit}');
  let fetched = 0, missed = 0;
  for (const c of clans) {
    const id = c?.id ?? c?.clanId ?? ''; if (!id) continue;
    if (Number(c.memberCount || 0) <= (c.topMembers || []).length) continue;
    try {
      const j = await fomoFetchJson(tpl.replace('{id}', encodeURIComponent(String(id))).replace('{limit}', String(perClan)), { fetchImpl });
      const before = users.size;
      for (const u of extractFomoUsers(j)) if (!users.has(u.handle)) users.set(u.handle, { ...u, clan: String(c.name || '') });
      fetched++; if (users.size > before) log(`  clan ${c.name || id}: +${users.size - before} member(s)`);
    } catch (e) { missed++; if (missed <= 3) log(`  clan ${c.name || id}: ${String(e?.message || e).slice(0, 60)}${missed === 3 ? ' (further clans silent)' : ''}`); }
  }
  return { users: [...users.values()], clans: clans.length, clansFetched: fetched, clansMissed: missed };
}
export function flattenLeaderboard(json) {
  const clans = json?.responseObject?.leaderboard || json?.leaderboard || []; const byHandle = new Map();
  for (const c of clans) for (const [i, tm] of (c.topMembers || []).entries()) {
    const u = tm?.user || {}; const handle = normHandle(u.userHandle); if (!HANDLE_RE.test(handle) || !isPubkey(u.address)) continue; // no handle or no Solana address: cannot receive
    const row = { handle, handleDisplay: String(u.userHandle), name: String(u.displayName || u.userHandle), wallet: String(u.address), pic: /^https:\/\//.test(u.profilePictureLink || '') ? String(u.profilePictureLink) : '', followers: Number(u.followers || 0), pnl: Number(tm.pnl || 0), volume: Number(u.totalVolume || 0), trades: Number(u.numTrades || 0), clan: String(c.name || ''), clanRank: Number(c.rank || 0), clanIcon: /^https:\/\//.test(c.iconLink || '') ? String(c.iconLink) : '', memberRank: i + 1, fomoVerified: Boolean(u.verified), restricted: Boolean(u.isRestricted) };
    const prev = byHandle.get(handle); if (!prev || row.pnl > prev.pnl) byHandle.set(handle, row); }
  return [...byHandle.values()].filter(m => !m.restricted).sort((a, b) => b.pnl - a.pnl);
}

let mem = null; // { members, fetchedAt, source }
let inflight = null;
/** Built-in fixture: the shape FOMO returns, a handful of real leaderboard rows, for the local demo and the tests. */
export function fomoFixture() {
  const u = (userHandle, displayName, address, followers, totalVolume, numTrades, pic = '') => ({ id: `fx-${userHandle}`, address, userHandle, displayName, profilePictureLink: pic, followers, totalVolume, numTrades, verified: false, isRestricted: false });
  return { success: true, responseObject: { leaderboard: [
    { id: 'c1', name: 'Dabal', rank: 1, pnl: 12978153.4, memberCount: 27, iconLink: 'https://prod-fomo-profile-pics.s3.amazonaws.com/4e06a6f1dfd20a96b96ee5e38c7e012a.jpg?k=264ZxsapDijkaa3SR96PJyXmg', topMembers: [
      { pnl: 6680561.7, role: 'member', user: u('theveeman', 'Vee', 'EYveLtK4M3PsNnzH6zAGQgLnCGb2CqFqkKnEoNtRirDX', 237010, 3850946.7, 3416, 'https://prod-fomo-profile-pics.s3.amazonaws.com/a381782ec0c447deb8fb3d520631f8a0_small.jpg?k=264ZxsapDijkaa3SR96PJyXmg') },
      { pnl: 996652.5, role: 'member', user: u('Visi235', 'Visionary', '5L76qBWKZfKp3g5v2ZPB6azJ27srssabbmbQGWeaRZWs', 11289, 1162871.8, 964) },
      { pnl: 938618.0, role: 'member', user: u('cryptolyxe', 'lyxe', 'GqFVVVZpnfWadMLjHiicar6YNT6hFMqz8JwprhGFVCQX', 36948, 1684462.5, 1914, 'https://prod-fomo-profile-pics.s3.amazonaws.com/5e75da651de7726e68c83500397961de_small.jpg?k=264ZxsapDijkaa3SR96PJyXmg') } ] },
    { id: 'c2', name: 'Fantom Troupe', rank: 2, pnl: 11200000, memberCount: 31, topMembers: [
      { pnl: 9969964.3, role: 'member', user: u('unipcs', 'Unipcs', 'FJDy9FDRy6bwGEUKuAC98bUtN8MkpE2pT7Dj7HE3Z7Q1', 676611, 4464312.5, 5851, 'https://prod-fomo-profile-pics.s3.amazonaws.com/685a72bf4e0ab7095593e7618caa5c8e_small.jpg?k=264ZxsapDijkaa3SR96PJyXmg') },
      { pnl: 410000, role: 'member', user: { ...u('nohandlewallet', 'No wallet', 'not-a-wallet', 10, 1, 1) } } ] },
    { id: 'c3', name: 'Conviction Capital', rank: 3, pnl: 9800000, memberCount: 18, topMembers: [
      { pnl: 2200000, role: 'member', user: u('theveeman', 'Vee (again, lower pnl)', 'EYveLtK4M3PsNnzH6zAGQgLnCGb2CqFqkKnEoNtRirDX', 237010, 100, 1) },
      { pnl: 1500000, role: 'member', user: { ...u('restrictedguy', 'Restricted', '2zFAh2Ad6UwXe3UMMgxzgRx1PQCiHteQBkE6Jj4B3UHp', 5, 5, 5), isRestricted: true } } ] },
  ] } };
}
const useFixture = () => /^(1|true|yes|on)$/i.test(String(process.env.FOMO_FIXTURE || '')) || /^(1|true|yes|on)$/i.test(String(process.env.SOLANA_DEMO || ''));
const liveConfigured = () => { if (fomoAuthConfigured()) return true; try { return 'authorization' in Object.fromEntries(Object.entries(JSON.parse(String(process.env.FOMO_HEADERS || '{}')) || {}).map(([k, v]) => [k.toLowerCase(), v])); } catch { return false; } };

// ---------------------------------------------------------------- the REGISTRY: traders the platform adds by hand (npm run fomo:add)
// The live leaderboard needs a FOMO login that can break; the registry never does. A row is a handle, the wallet FOMO shows for it (checked by
// the operator on fomo.family), a name and a picture, plus whatever stats are known. The wallet in the registry is authoritative: when the live
// list has the same handle, its stats fill the gaps and a different live wallet is FLAGGED (`liveWallet`, `mismatch`), never paid.
const registryFile = () => path.resolve(process.env.FOMO_TRADERS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'fomo-traders.json'));
let reg = null, regMtime = 0;
export function fomoRegistry() { let mt = 0; try { mt = fs.statSync(registryFile()).mtimeMs; } catch {} if (!reg || (mt && mt !== regMtime)) { reg = readJsonSafe(registryFile(), null) || { traders: {} }; if (!reg.traders || typeof reg.traders !== 'object') reg.traders = {}; regMtime = mt; } return reg; }
function saveRegistry(r) { atomicWrite(registryFile(), JSON.stringify(r, null, 1)); reg = r; try { regMtime = fs.statSync(registryFile()).mtimeMs; } catch {} }
const registryRows = () => Object.values(fomoRegistry().traders).map(t => ({ handle: normHandle(t.handle), handleDisplay: String(t.handle), name: String(t.name || t.handle), wallet: String(t.wallet), pic: String(t.pic || ''), followers: Number(t.followers || 0), pnl: Number(t.pnl || 0), volume: Number(t.volume || 0), trades: Number(t.trades || 0), clan: String(t.clan || ''), clanRank: Number(t.clanRank || 0), clanIcon: '', memberRank: 0, fomoVerified: false, restricted: false, source: 'registry', addedAt: Number(t.addedAt || 0), note: String(t.note || '') })).filter(t => HANDLE_RE.test(t.handle) && isPubkey(t.wallet));
/** Add or update a trader. Throws on a bad handle, wallet or picture. Returns the stored row. */
export function addFomoTrader({ handle, wallet, name, pic, followers, clan, clanRank, pnl, volume, trades, note, by } = {}) {
  const h = normHandle(handle); if (!HANDLE_RE.test(h)) throw new Error('handle: the FOMO username, 1 to 30 letters, digits or _'); const w = String(wallet || '').trim(); if (!isPubkey(w)) throw new Error('wallet: not a valid Solana address (the one fomo.family shows on the profile; a program-derived one is fine)');
  const p = String(pic || '').trim(); if (p && !/^https:\/\//.test(p)) throw new Error('pic: an https:// image url (right-click the profile picture on fomo.family, copy image address)');
  const r = fomoRegistry(); const prev = r.traders[h] || {}; const row = { handle: String(handle).trim().replace(/^@/, ''), wallet: w, name: String(name || prev.name || handle).trim().replace(/^@/, '').slice(0, 60), pic: p || String(prev.pic || ''), followers: Number(followers ?? prev.followers ?? 0) || 0, clan: String(clan ?? prev.clan ?? '').slice(0, 60), clanRank: Number(clanRank ?? prev.clanRank ?? 0) || 0, pnl: Number(pnl ?? prev.pnl ?? 0) || 0, volume: Number(volume ?? prev.volume ?? 0) || 0, trades: Number(trades ?? prev.trades ?? 0) || 0, note: String(note ?? prev.note ?? '').slice(0, 200), addedAt: Number(prev.addedAt || Math.floor(Date.now() / 1000)), updatedAt: Math.floor(Date.now() / 1000), by: String(by || prev.by || '') };
  r.traders[h] = row; saveRegistry(r); return { ...row, replaced: Boolean(prev.wallet), previousWallet: prev.wallet && prev.wallet !== w ? prev.wallet : '' };
}
export function removeFomoTrader(handle) { const h = normHandle(handle); const r = fomoRegistry(); if (!r.traders[h]) return false; delete r.traders[h]; saveRegistry(r); return true; }
export const fomoRegistryFile = () => registryFile();
/** Empty the whole directory (ui.60). A dated backup is written next to the file first (`fomo-traders.backup-<unix>.json`, importable with
 *  `npm run fomo:add -- --from-json`), the pause state is kept, and coins already launched are untouched (each pins its wallet at launch). */
export function clearFomoRegistry({ by = '' } = {}) {
  const r = fomoRegistry(); const count = Object.keys(r.traders || {}).length; const at = Math.floor(Date.now() / 1000);
  const backup = path.join(path.dirname(registryFile()), `fomo-traders.backup-${at}.json`); if (count) { try { fs.mkdirSync(path.dirname(backup), { recursive: true }); atomicWrite(backup, JSON.stringify({ traders: r.traders, clearedAt: at, clearedBy: by }, null, 1)); } catch {} }
  saveRegistry({ ...r, traders: {}, clearedAt: at, clearedBy: String(by || ''), clearedCount: count }); return { removed: count, backup: count ? backup : '' };
}

// ---------------------------------------------------------------- PAUSE (ui.58): shown as "paused", no new fomode launch is accepted.
// OPEN by default since ui.66 (the directory was checked and the module opened): the env default (SOLANA_FOMO_PAUSED=1 pauses; anything else,
// or unset, is open) is what a fresh server starts with; the admin panel's toggle is written into the registry file and wins over it, so a pause
// or a reopen needs no redeploy and survives one. Coins already launched keep paying.
const envPaused = () => String(process.env.SOLANA_FOMO_PAUSED ?? '').trim() === '1';
export function fomoPaused() { const r = fomoRegistry(); return typeof r.paused === 'boolean' ? r.paused : envPaused(); }
export function fomoPauseInfo() { const r = fomoRegistry(); return { paused: fomoPaused(), source: typeof r.paused === 'boolean' ? 'admin' : 'env', envDefault: envPaused(), at: Number(r.pausedAt || 0), by: String(r.pausedBy || ''), note: String(r.pauseNote || '') }; }
export function setFomoPaused(paused, { by = '', note = '' } = {}) { const r = fomoRegistry(); r.paused = Boolean(paused); r.pausedAt = Math.floor(Date.now() / 1000); r.pausedBy = String(by || ''); r.pauseNote = String(note || '').slice(0, 200); saveRegistry(r); return fomoPauseInfo(); }

// ---------------------------------------------------------------- HIDE ALL (ui.59): take every fomode coin off the whole site at once.
// Hiding is Ember's "delete": the token exists on-chain, but markets, cooking, search, the feed, stats, link previews, the /fomo board and
// the coin's own page (404) all drop it. With `pausePayouts` the keeper also stops routing their fees (the pot keeps accumulating, nothing
// reaches a wallet that may be wrong) and a fomode coin's graduation airdrop waits. Pure: mutates the launch rows it is given, calls
// `setHidden` per mint, returns a report; the caller saves. `unhide` reverses both, resuming only what this action paused (a Council pause stays).
export function hideAllFomoCoins(launches, { hide = true, pausePayouts = true, setHidden, by = '', now = Math.floor(Date.now() / 1000) } = {}) {
  const out = { hide, coins: [], paused: 0, resumed: 0 };
  for (const l of launches || []) {
    if (!l || l.mode !== 'fomo') continue;
    setHidden?.(l.mint, hide); l.hidden = hide; let payouts = 'left as is';
    if (hide && pausePayouts && !l.paused) { l.paused = true; l.fomoAdminPaused = true; out.paused++; payouts = 'paused'; }
    if (!hide && l.fomoAdminPaused) { l.paused = false; delete l.fomoAdminPaused; out.resumed++; payouts = 'resumed'; }
    l.adminEdits = [...(l.adminEdits || []).slice(-19), { at: now, by, changed: [hide ? 'hidden' : 'unhidden', ...(payouts === 'paused' ? ['paused'] : payouts === 'resumed' ? ['resumed'] : [])] }];
    out.coins.push({ pool: l.pool, mint: l.mint, symbol: l.symbol, handle: String(l.fomoHandle || ''), wallet: String(l.fomoWallet || ''), payouts });
  }
  return out;
}

// ---------------------------------------------------------------- RE-PIN (ui.58): fix the wallet of coins ALREADY launched for a handle.
// A registry change alone only affects future launches (each coin pins its wallet at launch). When a wallet was added wrongly and coins were
// launched with it, the admin can move those coins to the corrected wallet: every future payout, and the graduation airdrop if its snapshot
// still names the old wallet and nothing was sent to it yet. Pure: it mutates the launch rows and the mode state it is given and returns a
// report; the caller saves. Invariants: a real Solana address, never the coin's creator, never a platform or program address.
/** The fomode coins launched for a handle (case-insensitive), with whether their pinned wallet differs from `wallet`. */
export function fomoCoinsFor(launches, handle, wallet = '') { const h = normHandle(handle); return (launches || []).filter(l => l && l.mode === 'fomo' && normHandle(l.fomoHandle) === h).map(l => ({ pool: l.pool, mint: l.mint, symbol: l.symbol, fomoWallet: String(l.fomoWallet || ''), differs: Boolean(wallet) && String(l.fomoWallet || '') !== String(wallet), createdAt: Number(l.createdAt || 0), history: l.fomoWalletHistory || [] })); }
export function repinFomoWallet(launches, state, handle, wallet, { by = '', forbidden = new Set(), now = Math.floor(Date.now() / 1000), name, pic } = {}) {
  const h = normHandle(handle); const w = String(wallet || '').trim(); if (!HANDLE_RE.test(h)) throw new Error('handle: the FOMO username, 1 to 30 letters, digits or _'); if (!isPubkey(w)) throw new Error('wallet: not a valid Solana address'); if (forbidden.has(w)) throw new Error('wallet: a platform or program address can never be a recipient');
  const out = { handle: h, wallet: w, coins: [], skipped: [] };
  for (const l of launches || []) {
    if (!l || l.mode !== 'fomo' || normHandle(l.fomoHandle) !== h) continue;
    const from = String(l.fomoWallet || ''); if (from === w) { out.skipped.push({ mint: l.mint, symbol: l.symbol, reason: 'already this wallet' }); continue; }
    if (w === String(l.creatorWallet || '')) { out.skipped.push({ mint: l.mint, symbol: l.symbol, reason: 'the wallet is this coin\'s creator' }); continue; }
    l.fomoWallet = w; if (name) l.fomoName = String(name).slice(0, 60); if (pic) l.fomoPic = String(pic); l.fomoVerifiedAt = now; l.fomoWalletHistory = [...(l.fomoWalletHistory || []).slice(-9), { from, to: w, at: now, by }]; l.adminEdits = [...(l.adminEdits || []).slice(-19), { at: now, by, changed: ['fomoWallet'] }];
    let airdrop = 'none'; const a = state?.[l.pool]?.airdrop; // a graduation snapshot that still names the old wallet, untouched: move it too
    if (a?.holders?.length && !a.done) { const paid = new Set([...(a.paidBase || []), ...(a.paidQuote || [])]); if (paid.has(from)) airdrop = 'already sent to the old wallet'; else { let n = 0; for (const hh of a.holders) if (hh.owner === from) { hh.owner = w; n++; } airdrop = n ? 'snapshot moved' : 'snapshot without the old wallet'; } } else if (a?.done) airdrop = 'already done';
    out.coins.push({ pool: l.pool, mint: l.mint, symbol: l.symbol, from, to: w, airdrop });
  }
  return out;
}

/** The live leaderboard (needs a FOMO session), cached CACHE_MS in memory and on disk; on a failure the last copy is served `stale`. Throws only when nothing is cached. */
export async function fomoLiveMembers({ force = false, fetchImpl = globalThis.fetch } = {}) {
  const now = Date.now();
  if (useFixture()) { if (!mem) mem = { members: flattenLeaderboard(fomoFixture()), fetchedAt: now, source: 'fixture' }; return { ...mem, stale: false }; }
  if (!mem) { const disk = readJsonSafe(cacheFile(), null); if (disk?.members?.length) mem = { members: disk.members, fetchedAt: Number(disk.fetchedAt || 0), source: 'disk' }; }
  if (!force && mem && now - mem.fetchedAt < CACHE_MS) return { ...mem, stale: false };
  if (!inflight) inflight = (async () => { try {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15_000);
      let json; try { let res = await fetchImpl(FOMO_URL, { headers: await fomoHeaders({ fetchImpl }), signal: ac.signal }); if ((res.status === 431 || res.status === 401 || res.status === 403) && fomoAuthConfigured()) { await fomoAccessToken({ fetchImpl, force: true }); res = await fetchImpl(FOMO_URL, { headers: await fomoHeaders({ fetchImpl }), signal: ac.signal }); } /* a bearer FOMO no longer accepts: renew once and retry */ if (!res.ok) throw new Error(`FOMO HTTP ${res.status}${res.status === 431 || res.status === 401 || res.status === 403 ? (fomoAuthConfigured() ? ' (unauthorized even with the session bearer: the FOMO session may be revoked, run npm run fomo:session)' : ' (the API answers signed-in users only: set FOMO_PRIVY_REFRESH_TOKEN, see npm run fomo:session)') : ''}`); json = await res.json(); } finally { clearTimeout(t); }
      const members = flattenLeaderboard(json); if (!members.length) throw new Error('FOMO leaderboard came back empty');
      mem = { members, fetchedAt: Date.now(), source: 'fomo' }; try { atomicWrite(cacheFile(), JSON.stringify({ fetchedAt: mem.fetchedAt, members })); } catch {}
      return { ...mem, stale: false };
    } catch (e) { if (mem) return { ...mem, stale: true, error: String(e?.message || e).slice(0, 160) }; throw new Error(`FOMO leaderboard unavailable: ${String(e?.message || e).slice(0, 160)}`); }
    finally { inflight = null; } })();
  return inflight;
}
/** The directory a launch can pick from: the registry (always) merged with the live leaderboard (when a session is configured, or the fixture).
 *  A registry wallet wins over a live one for the same handle; the live stats fill what the registry does not know. Never throws: with no
 *  session and an empty registry it returns an empty list and says why. */
export async function fomoMembers({ force = false, fetchImpl = globalThis.fetch } = {}) {
  const rows = registryRows(); const byHandle = new Map(rows.map(r => [r.handle, r])); let live = null, error = '';
  if (useFixture() || liveConfigured() || force) { try { live = await fomoLiveMembers({ force, fetchImpl }); } catch (e) { error = String(e?.message || e).slice(0, 160); } } // force: try the live list even without a session (the tools), the error is reported, never thrown
  for (const m of live?.members || []) { const r = byHandle.get(m.handle); if (!r) { byHandle.set(m.handle, { ...m, source: 'fomo' }); continue; }
    byHandle.set(m.handle, { ...r, name: r.name || m.name, pic: r.pic || m.pic, followers: r.followers || m.followers, pnl: r.pnl || m.pnl, volume: r.volume || m.volume, trades: r.trades || m.trades, clan: r.clan || m.clan, clanRank: r.clanRank || m.clanRank, memberRank: m.memberRank, liveWallet: m.wallet, mismatch: m.wallet !== r.wallet, source: 'registry+fomo' }); }
  const members = [...byHandle.values()].sort((a, b) => b.pnl - a.pnl || a.handle.localeCompare(b.handle));
  const source = live && rows.length ? `registry+${live.source}` : live ? live.source : rows.length ? 'registry' : 'empty';
  return { members, fetchedAt: live?.fetchedAt || (rows.length ? Math.max(0, ...rows.map(r => r.addedAt * 1000)) : 0), stale: Boolean(live?.stale), source, registry: rows.length, live: live?.members?.length || 0, error: error || live?.error || (!rows.length && !live ? 'no traders yet: add some with npm run fomo:add, or set a FOMO session (npm run fomo:session)' : '') };
}
/** Search by handle, name or clan (case-insensitive substring; an exact handle match ranks first). */
export async function searchFomoMembers(q, { limit = 40, deps } = {}) {
  const d = await fomoMembers(deps || {}); const { members, fetchedAt, stale, source } = d; const s = normHandle(q); const needle = String(q || '').trim().toLowerCase();
  const hits = !needle ? members : members.filter(m => m.handle.includes(s) || m.name.toLowerCase().includes(needle) || m.clan.toLowerCase().includes(needle));
  hits.sort((a, b) => Number(b.handle === s) - Number(a.handle === s) || Number(b.handle.startsWith(s)) - Number(a.handle.startsWith(s)) || b.pnl - a.pnl);
  return { members: hits.slice(0, Math.max(1, Math.min(200, limit))), total: members.length, fetchedAt, stale, source, registry: d.registry, live: d.live, error: d.error };
}
/** The one member behind a handle, or null. `forLaunch` refuses a directory older than a week (a stale copy is fine for browsing, not for pinning a wallet). */
export async function resolveFomoHandle(handle, { forLaunch = false, deps } = {}) {
  const h = normHandle(handle); if (!HANDLE_RE.test(h)) throw new Error('fomoHandle must be a FOMO username (1 to 30 letters, digits or _)');
  const d = await fomoMembers(deps || {}); const m = d.members.find(x => x.handle === h) || null; if (!m) return null;
  if (forLaunch && m.source === 'fomo' && d.stale && Date.now() - d.fetchedAt > STALE_OK_MS) throw new Error(`the FOMO leaderboard could not be refreshed (${d.error || 'unreachable'}) and the last copy is over a week old; try again later`);
  return { ...m, verifiedAt: m.source === 'fomo' ? Math.floor(d.fetchedAt / 1000) : Number(m.addedAt || Math.floor(Date.now() / 1000)), stale: m.source === 'fomo' && Boolean(d.stale) };
}
/** What a launch record keeps about its recipient (never the whole profile). */
export const fomoRecord = m => ({ fomoHandle: m.handleDisplay, fomoWallet: m.wallet, fomoName: m.name, fomoPic: m.pic, fomoFollowers: m.followers, fomoClan: m.clan, fomoClanRank: m.clanRank, fomoPnl: Math.round(m.pnl), fomoVerifiedAt: m.verifiedAt || Math.floor(Date.now() / 1000) });
/** The public view of a fomode coin's recipient, for market rows. */
export const fomoView = l => l?.fomoWallet ? { handle: String(l.fomoHandle || ''), wallet: String(l.fomoWallet), name: String(l.fomoName || l.fomoHandle || ''), pic: String(l.fomoPic || ''), followers: Number(l.fomoFollowers || 0), clan: String(l.fomoClan || ''), clanRank: Number(l.fomoClanRank || 0), pnl: Number(l.fomoPnl || 0), verifiedAt: Number(l.fomoVerifiedAt || 0), flame: Boolean(l.fomoFlame), flamePct: l.fomoFlame ? Number(l.airdropPct || 60) : 0, x: `https://x.com/${String(l.fomoHandle || '').replace(/^@/, '')}` } : null;
export function _resetFomoCache() { mem = null; inflight = null; reg = null; regMtime = 0; }
