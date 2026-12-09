// 🔔 Watch: alerts for the tokens a wallet follows, for the Ember Seeker app (Long Tail, the Seeker track). The phone that read a token
// with Lens (solana/lens.mjs) can ask to be told when it moves: this server checks the list once a minute on Coingecko's onchain data and
// sends a push, and the notification opens the token with the trade one tap away.
//
// What is watched, per token and per wallet (each rule can be off):
//   up, down    the price against the price when the watch was set (Coingecko: tokens/multi, fifty tokens a request)
//   liq         the dollars in the token's pools against the same moment: liquidity leaving is the way out getting narrower
//   holder      one of the ten largest wallets selling (Coingecko: top_holders, read every few minutes and compared with the last read)
//   an Ember coin adds what Ember itself knows: it graduated, its Sniper Shield ended
// After an alert the baseline moves to where the market is, so the next one means another move from here, and one rule speaks at most
// once in fifteen minutes. Where the token stood when it was first followed is kept apart (`start`), so the list can always say what
// it did since.
//
// Who may write a list: a wallet that proved it holds its key. The app asks for a challenge, the wallet signs it as a message (Sign in
// with Solana's text, through Mobile Wallet Adapter: free, no transaction), and the server hands back a session that is kept hashed.
// A demo server signs nothing and keeps its lists in memory only, so nothing a demo accepted can ever be read by a live server.
//
// Push goes through Expo's push service (the app registers an Expo push token; Firebase's key stays with Expo, not here). A wallet with
// no device still gets its alerts: they are kept on the list and the app shows them when it opens.
//
//   SOLANA_WATCH=0            turns Watch off            SOLANA_WATCH_FILE    where the lists are kept (beside the launches by default)
//   WATCH_EVERY_S             seconds between checks (60, at least 20)
//   WATCH_PUSH=0              keeps alerts in the app only                    EXPO_ACCESS_TOKEN   only if the Expo project asks for one
//   WATCH_PUSH_URL            another push endpoint in place of Expo's (the test server of scripts/lens-smoke.mjs)
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { PublicKey } from '@solana/web3.js';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import * as CG from './coingecko.mjs';
import { classifyHolders, money, pctText, isAddress } from './lens.mjs';

export const WATCH = Object.freeze({ items: 8, genesisItems: 24, devices: 4, alerts: 60, sessionS: 30 * 86_400, sessions: 6, challengeS: 300, cooldownS: 900, holderEveryS: 300, holdersPerTick: 10, maxMints: 500, pushPerDay: 40,
  defaults: Object.freeze({ up: 25, down: 15, liq: 25, holder: true }), holderDropShare: 0.25, holderDropPct: 0.5 });
export const PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export class WatchError extends Error { constructor(message, { status = 400, code = 'WATCH' } = {}) { super(message); this.name = 'WatchError'; this.statusCode = status; this.code = code; } }

const file = () => path.resolve(process.env.SOLANA_WATCH_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-watch.json'));
/** The seams: the clock, the disk, the push service and the Seeker Genesis Token check, swapped in tests. */
export const _deps = {
  now: () => Math.floor(Date.now() / 1000),
  env: () => process.env,
  read: () => readJsonSafe(file(), null),
  write: s => atomicWrite(file(), JSON.stringify(s)),
  random: n => randomBytes(n),
  site: () => String(process.env.SITE_URL || process.env.PUBLIC_URL || 'https://embercurve.fun').replace(/\/$/, ''),
  /** Expo's push service: an array of messages in, one ticket per message out ({ status: 'ok' } or { status: 'error', details: { error } }). */
  push: async messages => {
    const token = String(_deps.env().EXPO_ACCESS_TOKEN || '').trim();
    const r = await fetch(String(_deps.env().WATCH_PUSH_URL || PUSH_URL), { method: 'POST', headers: { accept: 'application/json', 'accept-encoding': 'gzip, deflate', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(messages), signal: AbortSignal.timeout(10_000) });
    const j = await r.json().catch(() => null); if (!r.ok || !Array.isArray(j?.data)) throw new Error(`Expo's push service answered ${r.status}${j?.errors?.[0]?.message ? `: ${String(j.errors[0].message).slice(0, 120)}` : ''}`); return j.data;
  },
  /** Does the wallet hold a Seeker Genesis Token? (solana/points.mjs reads it; false wherever there is no RPC) */
  sgt: async wallet => { if (!(await import('./rpc.mjs')).rpcPrimary()) return false; return (await (await import('./points.mjs'))._deps.sgtMints(wallet)).length > 0; },
};
export const watchOn = () => String(_deps.env().SOLANA_WATCH ?? '1') !== '0';
export const pushOn = () => String(_deps.env().WATCH_PUSH ?? '1') !== '0';

// ---------------------------------------------------------------- the lists
let state = null, memoryOnly = false; const nonces = new Map(); const snaps = new Map(); const sgtCache = new Map(); let lastTickAt = 0, lastTick = null;
const blank = () => ({ v: 1, wallets: {}, sessions: {} });
const load = () => { if (state) return state; const s = memoryOnly ? null : _deps.read(); state = s && typeof s === 'object' && s.wallets && s.sessions ? s : blank(); return state; };
const save = () => { if (!memoryOnly && state) _deps.write(state); };
/** A demo server keeps its lists in memory: what it accepted without a signature must never reach a file a live server reads. */
export function watchConfigure({ demo = false } = {}) { if (memoryOnly !== Boolean(demo)) { memoryOnly = Boolean(demo); state = null; } }
/** Forget everything in memory (tests). */
export function watchReset() { state = null; nonces.clear(); snaps.clear(); sgtCache.clear(); lastTickAt = 0; lastTick = null; }
const book = wallet => { const s = load(); return (s.wallets[wallet] ||= { items: [], devices: [], alerts: [], seq: 0, seenUpTo: 0, createdAt: _deps.now(), pushes: { day: '', n: 0 } }); };
const hashOf = token => createHash('sha256').update(String(token)).digest('hex');

// ---------------------------------------------------------------- signing in: a message the wallet signs, free
/** The text the wallet is asked to sign: Sign in with Solana's layout, so a wallet shows it as a sign-in and not as bytes. Pure. */
export function challengeText({ domain, wallet, nonce, issuedAt, expiresAt, uri }) {
  return `${domain} wants you to sign in with your Solana account:\n${wallet}\n\nSign in to Ember Watch to keep your watchlist and its alerts. This is free: it signs a message, sends nothing and moves nothing.\n\nURI: ${uri}\nVersion: 1\nChain ID: mainnet\nNonce: ${nonce}\nIssued At: ${new Date(issuedAt * 1000).toISOString()}\nExpiration Time: ${new Date(expiresAt * 1000).toISOString()}`;
}
export function challenge(wallet) {
  if (!isAddress(wallet)) throw new WatchError('wallet: a Solana address'); const now = _deps.now(); for (const [k, v] of nonces) if (v.exp < now) nonces.delete(k); if (nonces.size > 20_000) nonces.clear();
  const nonce = bs58.encode(_deps.random(12)); const uri = _deps.site(); const expiresAt = now + WATCH.challengeS; nonces.set(nonce, { wallet, exp: expiresAt });
  return { wallet, nonce, expiresAt, message: challengeText({ domain: new URL(uri).host, wallet, nonce, issuedAt: now, expiresAt, uri }) };
}
const bytesOf = v => { const s = String(v || '').trim(); if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(s) && s.length >= 80 && s.length <= 90) { try { const b = bs58.decode(s); if (b.length === 64) return b; } catch {} } return new Uint8Array(Buffer.from(s, 'base64')); };
/**
 * A signed challenge → a session. `message` is the text exactly as it was signed (or `messageBase64`, its bytes, when the wallet wrote
 * the text itself from the same fields); `signature` is the 64 bytes, base64 or base58. The message must carry this server's nonce for
 * this wallet, this site's name on its first line and the wallet on its second: a signature made for another site or another wallet
 * opens nothing here.
 */
export function openSession({ wallet, message = '', messageBase64 = '', signature = '' } = {}, { demo = false } = {}) {
  if (!isAddress(wallet)) throw new WatchError('wallet: a Solana address'); const now = _deps.now(); const bytes = messageBase64 ? new Uint8Array(Buffer.from(String(messageBase64), 'base64')) : new Uint8Array(Buffer.from(String(message), 'utf8')); const text = Buffer.from(bytes).toString('utf8');
  const nonce = /^Nonce: ([1-9A-HJ-NP-Za-km-z]{8,40})$/m.exec(text)?.[1] || ''; const n = nonces.get(nonce); const lines = text.split('\n');
  if (!n || n.wallet !== wallet || n.exp < now) throw new WatchError('That sign-in request has expired. Ask for a new one.', { status: 401, code: 'STALE' });
  if (lines[0] !== `${new URL(_deps.site()).host} wants you to sign in with your Solana account:` || lines[1] !== wallet) throw new WatchError('The signed message is not this site\'s sign-in for this wallet.', { status: 401, code: 'WRONG_MESSAGE' });
  let ok = false; if (demo && signature === 'demo') ok = true; else { try { const sig = bytesOf(signature); ok = sig.length === 64 && nacl.sign.detached.verify(bytes, sig, new PublicKey(wallet).toBytes()); } catch { ok = false; } }
  if (!ok) throw new WatchError('The signature does not match the wallet.', { status: 401, code: 'BAD_SIGNATURE' });
  nonces.delete(nonce); const s = load(); const token = Buffer.from(_deps.random(32)).toString('base64url'); const mine = Object.entries(s.sessions).filter(([, v]) => v.wallet === wallet).sort((a, b) => a[1].at - b[1].at);
  for (const [k, v] of Object.entries(s.sessions)) if (v.exp < now) delete s.sessions[k]; for (const [k] of mine.slice(0, Math.max(0, mine.length - WATCH.sessions + 1))) delete s.sessions[k];
  s.sessions[hashOf(token)] = { wallet, at: now, exp: now + WATCH.sessionS }; book(wallet); save(); return { session: token, wallet, expiresAt: now + WATCH.sessionS };
}
/** The wallet a session belongs to, or a 401 that tells the app to sign in again. */
export function walletOf(session) { const v = session ? load().sessions[hashOf(session)] : null; if (!v || v.exp < _deps.now()) throw new WatchError('Sign in with your wallet to use Watch.', { status: 401, code: 'SIGN_IN' }); return v.wallet; }
export function signOut(session) { const s = load(); if (s.sessions[hashOf(session)]) { delete s.sessions[hashOf(session)]; save(); } return { ok: true }; }

// ---------------------------------------------------------------- the rules and what a wallet sees
/** The rules as kept: a percentage, or null for off. Throws with the range when a number is out of it. Pure. */
export function normalizeRules(r = {}, base = WATCH.defaults) {
  const pick = (k, lo, hi) => { const v = r[k] === undefined ? base[k] : r[k]; if (v === null || v === false || v === 0 || v === '') return null; const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new WatchError(`${k}: a percentage from ${lo} to ${hi}, or 0 for off`); return Math.round(n * 10) / 10; };
  return { up: pick('up', 1, 1000), down: pick('down', 1, 95), liq: pick('liq', 5, 95), holder: r.holder === undefined ? Boolean(base.holder) : Boolean(r.holder) };
}
const priceText = v => { const n = Number(v); if (!(n > 0)) return '$0'; return n >= 1 ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : `$${parseFloat(n.toFixed(Math.min(12, Math.max(2, 2 - Math.floor(Math.log10(n))))))}`.replace(/e-\d+$/, ''); };
const cut = a => `${String(a).slice(0, 4)}…${String(a).slice(-4)}`;
const publicItem = it => { const ch = it.base?.priceUsd > 0 && it.last?.priceUsd > 0 ? (it.last.priceUsd / it.base.priceUsd - 1) * 100 : null; const lq = it.base?.liquidityUsd > 0 && Number.isFinite(it.last?.liquidityUsd) ? (it.last.liquidityUsd / it.base.liquidityUsd - 1) * 100 : null;
  const st = it.start || it.base; const sp = st?.priceUsd > 0 && it.last?.priceUsd > 0 ? (it.last.priceUsd / st.priceUsd - 1) * 100 : null;
  return { mint: it.mint, symbol: it.symbol, name: it.name, image: it.image || '', ember: Boolean(it.ember), addedAt: it.addedAt, rules: it.rules, start: st, base: it.base, last: it.last || null, sincePct: sp === null ? null : Math.round(sp * 100) / 100, changePct: ch === null ? null : Math.round(ch * 100) / 100, liquidityChangePct: lq === null ? null : Math.round(lq * 100) / 100 }; };
async function limitFor(wallet) { const hit = sgtCache.get(wallet); const now = _deps.now(); let genesis = hit && now - hit.at < 21_600 ? hit.holder : null; if (genesis === null) { genesis = await Promise.race([_deps.sgt(wallet), new Promise(r => setTimeout(() => r(false), 3500).unref?.())]).catch(() => false); if (sgtCache.size > 5000) sgtCache.clear(); sgtCache.set(wallet, { at: now, holder: Boolean(genesis) }); } return { items: genesis ? WATCH.genesisItems : WATCH.items, genesis: Boolean(genesis) }; }
/** Everything the app's Watch screen shows for one wallet. */
export async function watchView(wallet) {
  const b = book(wallet); const limit = await limitFor(wallet);
  return { ok: true, wallet, items: b.items.map(publicItem), alerts: b.alerts.slice(-30).reverse(), unseen: b.alerts.filter(a => a.id > b.seenUpTo).length, devices: b.devices.length, push: pushOn() && b.devices.length > 0,
    limits: { items: limit.items, genesis: limit.genesis, standard: WATCH.items, withGenesis: WATCH.genesisItems, devices: WATCH.devices }, defaults: WATCH.defaults, everyS: everyS(), checkedAt: lastTickAt };
}
/**
 * Follow a token. `ctx.ember(q)` answers { coin } for an Ember coin (its figures stand in while Coingecko has not indexed it yet).
 * The baseline is the market at this moment, so "up 25%" means from here: the price is asked for again unless it was read in the last
 * ten seconds, and an answer kept from an earlier minute is never taken for it.
 */
export async function addItem(wallet, mint, rules, ctx = {}) {
  if (!isAddress(mint) && !(ctx.ember && (await Promise.resolve(ctx.ember(mint)).catch(() => null))?.coin)) throw new WatchError('mint: the token\'s address'); const b = book(wallet); const now = _deps.now(); const have = b.items.find(x => x.mint === mint);
  if (!have) { const limit = await limitFor(wallet); if (b.items.length >= limit.items) throw new WatchError(limit.genesis ? `A watchlist holds ${limit.items} tokens. Remove one first.` : `A watchlist holds ${limit.items} tokens (${WATCH.genesisItems} for a wallet with a Seeker Genesis Token). Remove one first.`, { status: 409, code: 'FULL' }); }
  let failed = false; const [multi, em] = await Promise.all([CG.cgConfigured() ? CG.tokensMulti([mint], { ttlMs: 10_000, staleMs: 0, timeoutMs: 6000, retries: 1 }).catch(() => { failed = true; return null; }) : null, ctx.ember ? Promise.resolve(ctx.ember(mint)).catch(() => null) : null]); const row = multi?.tokens.get(mint) || null; const coin = em?.coin || null;
  if (!row && !coin) { if (failed) throw new WatchError('Coingecko did not answer just now, so the watch has no price to start from. Try again in a moment.', { status: 503, code: 'NO_ANSWER' }); throw new WatchError(CG.cgConfigured() ? 'Coingecko lists no market for this token, so there is nothing to watch yet.' : 'This server has no Coingecko API key, so it cannot watch a token.', { status: 404, code: 'NO_MARKET' }); }
  const facts = { priceUsd: row?.priceUsd ?? coin?.priceUsd ?? null, liquidityUsd: row?.reserveUsd ?? null }; const item = { mint, symbol: row?.symbol || coin?.symbol || '', name: row?.name || coin?.name || '', image: row?.image || coin?.image || '', ember: Boolean(coin), addedAt: have?.addedAt || now, rules: normalizeRules(rules || have?.rules || {}),
    start: have?.start || { priceUsd: facts.priceUsd, liquidityUsd: facts.liquidityUsd, at: have?.addedAt || now }, base: { priceUsd: facts.priceUsd, liquidityUsd: facts.liquidityUsd, at: now }, last: { ...facts, at: now }, fired: {}, ...(coin ? { em: { graduated: Boolean(coin.graduated), shield: Boolean(coin.shieldNow?.active) } } : {}) };
  if (have) b.items[b.items.indexOf(have)] = item; else b.items.push(item); save(); return { ok: true, item: publicItem(item), added: !have };
}
export function removeItem(wallet, mint) { const b = book(wallet); const n = b.items.length; b.items = b.items.filter(x => x.mint !== mint); if (b.items.length !== n) save(); return { ok: true, removed: n - b.items.length }; }
/** Change a token's rules. The baseline moves to the last price and liquidity read: new rules count from now. */
export function setRules(wallet, mint, rules) { const b = book(wallet); const it = b.items.find(x => x.mint === mint); if (!it) throw new WatchError('That token is not on your watchlist.', { status: 404, code: 'NOT_WATCHED' }); it.rules = normalizeRules(rules, it.rules); it.base = { priceUsd: it.last?.priceUsd ?? it.base.priceUsd, liquidityUsd: it.last?.liquidityUsd ?? it.base.liquidityUsd, at: _deps.now() }; it.fired = {}; save(); return { ok: true, item: publicItem(it) }; }
export const isPushToken = v => /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,120}\]$/.test(String(v || ''));
/** Register the phone: an Expo push token. A token moves with its device, so it is taken off any other wallet's list. */
export function addDevice(wallet, token, platform = '') {
  if (!isPushToken(token)) throw new WatchError('token: an Expo push token'); const s = load(); const now = _deps.now(); for (const [w, v] of Object.entries(s.wallets)) if (w !== wallet) v.devices = v.devices.filter(d => d.token !== token);
  const b = book(wallet); const d = b.devices.find(x => x.token === token); if (d) d.at = now; else { b.devices.push({ token, platform: String(platform || '').slice(0, 20), at: now }); if (b.devices.length > WATCH.devices) b.devices = b.devices.sort((a, c) => c.at - a.at).slice(0, WATCH.devices); } save(); return { ok: true, devices: b.devices.length };
}
export function removeDevice(wallet, token) { const b = book(wallet); b.devices = b.devices.filter(d => d.token !== token); save(); return { ok: true, devices: b.devices.length }; }
export function markSeen(wallet, upTo) { const b = book(wallet); const top = b.alerts.length ? b.alerts[b.alerts.length - 1].id : 0; b.seenUpTo = Math.max(b.seenUpTo, Math.min(top, Number(upTo) || top)); save(); return { ok: true, unseen: b.alerts.filter(a => a.id > b.seenUpTo).length }; }

// ---------------------------------------------------------------- judging one token against its rules
/**
 * One watched token against the market right now. Pure: answers the alerts to raise and the item as it should be kept (its baseline
 * moved where an alert fired, its last reading set). `facts`: { priceUsd, liquidityUsd } from Coingecko, null where it sent none.
 */
export function judge(item, facts, now) {
  const it = { ...item, base: { ...item.base }, fired: { ...(item.fired || {}) } }; const r = it.rules || {}; const out = []; const px = Number(facts?.priceUsd), liq = Number(facts?.liquidityUsd); const ready = k => now - (it.fired[k] || 0) >= WATCH.cooldownS; const sym = it.symbol || cut(it.mint);
  const EPS = 1e-9; /* 1.2 against 1 is 19.999999999999996% in floating point: a line is crossed when the market stands on it */
  if (px > 0) {
    if (!(it.base.priceUsd > 0)) it.base.priceUsd = px; /* the first price ever read for it is where it starts */
    else { const ch = (px / it.base.priceUsd - 1) * 100;
      if (r.up && ch >= r.up - EPS && ready('up')) { out.push({ kind: 'up', title: `${sym} is up ${pctText(ch)}`, body: `${priceText(it.base.priceUsd)} to ${priceText(px)} since your watch was set. Tap to read it again or trade.` }); it.fired.up = now; it.base.priceUsd = px; it.base.at = now; }
      else if (r.down && ch <= -r.down + EPS && ready('down')) { out.push({ kind: 'down', title: `${sym} is down ${pctText(Math.abs(ch))}`, body: `${priceText(it.base.priceUsd)} to ${priceText(px)} since your watch was set. Tap to read it again or trade.` }); it.fired.down = now; it.base.priceUsd = px; it.base.at = now; } }
  }
  if (Number.isFinite(liq) && liq >= 0 && facts?.liquidityUsd !== null) {
    if (!(it.base.liquidityUsd > 0)) it.base.liquidityUsd = liq > 0 ? liq : it.base.liquidityUsd;
    else { const ch = (liq / it.base.liquidityUsd - 1) * 100; if (r.liq && ch <= -r.liq + EPS && ready('liq')) { out.push({ kind: 'liq', title: `${sym}: liquidity down ${pctText(Math.abs(ch))}`, body: `${money(it.base.liquidityUsd)} to ${money(liq)} in its pools. The way out is getting narrower.` }); it.fired.liq = now; it.base.liquidityUsd = liq; } }
  }
  it.last = { priceUsd: px > 0 ? px : it.last?.priceUsd ?? null, liquidityUsd: Number.isFinite(liq) && facts?.liquidityUsd !== null ? liq : it.last?.liquidityUsd ?? null, at: now };
  return { alerts: out, item: it };
}
/**
 * Which of the ten largest wallets sold between two reads of the holders. Pure. A wallet counts when it gave up at least a quarter of
 * what it held and at least half a percent of the supply; pools, program addresses and named addresses are never "a holder selling".
 * A wallet that left the list altogether holds less than the smallest share still on it.
 */
export function holderMoves(prev, next, { pools = [] } = {}) {
  if (!prev?.length || !next?.length) return []; const now = new Map(next.map(h => [h.address, h.pct])); const floor = Math.min(...next.map(h => h.pct).filter(Number.isFinite)); const out = [];
  for (const h of classifyHolders(prev.slice(0, 10), { pools })) { if (h.kind !== 'wallet' && h.kind !== 'dev') continue; const to = now.has(h.wallet) ? now.get(h.wallet) : Math.min(h.pct, floor); const drop = h.pct - to; if (drop >= WATCH.holderDropPct && drop >= h.pct * WATCH.holderDropShare) out.push({ wallet: h.wallet, from: h.pct, to, left: !now.has(h.wallet) }); }
  return out;
}

// ---------------------------------------------------------------- the round: read the market once, judge every list, push
const everyS = () => Math.max(20, Math.min(3600, Number(_deps.env().WATCH_EVERY_S) || 60));
function raise(wallet, it, a, now) { const b = book(wallet); const alert = { id: ++b.seq, at: now, mint: it.mint, symbol: it.symbol, kind: a.kind, title: a.title, body: a.body }; b.alerts.push(alert); if (b.alerts.length > WATCH.alerts) b.alerts = b.alerts.slice(-WATCH.alerts); return alert; }
/** Hand a wallet's alerts to its devices. Never throws: a push that failed is counted and the alert stays on the list. */
async function deliver(queue, log) {
  if (!pushOn() || !queue.length) return { sent: 0, failed: 0, dropped: 0 }; const s = load(); const day = new Date(_deps.now() * 1000).toISOString().slice(0, 10); const messages = [], owners = [];
  for (const { wallet, alert } of queue) { const b = s.wallets[wallet]; if (!b?.devices.length) continue; b.pushes = b.pushes?.day === day ? b.pushes : { day, n: 0 }; if (b.pushes.n >= WATCH.pushPerDay) continue; b.pushes.n++;
    for (const d of b.devices) { messages.push({ to: d.token, title: alert.title, body: alert.body, sound: 'default', priority: 'high', channelId: 'alerts', data: { type: 'watch', kind: alert.kind, mint: alert.mint, symbol: alert.symbol, alert: alert.id } }); owners.push({ wallet, token: d.token }); } }
  let sent = 0, failed = 0, dropped = 0;
  for (let i = 0; i < messages.length; i += 100) { const chunk = messages.slice(i, i + 100);
    try { const tickets = await _deps.push(chunk); tickets.forEach((t, k) => { if (t?.status === 'ok') { sent++; return; } failed++; if (t?.details?.error === 'DeviceNotRegistered') { const o = owners[i + k]; const b = s.wallets[o.wallet]; if (b) { b.devices = b.devices.filter(d => d.token !== o.token); dropped++; } } }); }
    catch (e) { failed += chunk.length; log?.(`[watch] push failed: ${String(e?.message || e).slice(0, 140)}`); } }
  return { sent, failed, dropped };
}
/**
 * One round. Reads every watched token's price and liquidity in one request per fifty, the holders of a few tokens whose turn it is,
 * and what Ember knows of its own coins; judges every wallet's list; pushes what fired. Answers what it did.
 */
export async function tick(ctx = {}) {
  const s = load(); const now = _deps.now(); const log = ctx.log; const wallets = Object.entries(s.wallets).filter(([, b]) => b.items.length); const mints = [...new Set(wallets.flatMap(([, b]) => b.items.map(i => i.mint)))].slice(0, WATCH.maxMints);
  const done = r => { lastTickAt = now; lastTick = r; return r; }; if (!mints.length) return done({ at: now, tokens: 0, wallets: 0, alerts: 0, sent: 0, failed: 0 });
  const fresh = ctx.fresh ? 0 : null; /* a round asked for by hand (the demo's /watch/round) reads the market again instead of the last minute's answer */
  let rows = new Map(), marketError = ''; if (CG.cgConfigured()) { try { rows = (await CG.tokensMulti(mints, { ttlMs: fresh ?? 20_000, staleMs: 0, timeoutMs: 8000, retries: 1 })).tokens; } catch (e) { marketError = CG.scrub(e?.message || e); } } else marketError = 'no Coingecko API key';
  /* the holders: a few tokens a round, each at most once in holderEveryS, and only tokens somebody watches the holders of */
  const wantHolders = [...new Set(wallets.flatMap(([, b]) => b.items.filter(i => i.rules?.holder).map(i => i.mint)))].filter(m => rows.has(m)).map(m => ({ m, at: snaps.get(m)?.at || 0 })).filter(x => now - x.at >= WATCH.holderEveryS).sort((a, b) => a.at - b.at).slice(0, WATCH.holdersPerTick);
  const moves = new Map();
  await Promise.all(wantHolders.map(async ({ m }) => { try { const h = await CG.topHolders(m, { holders: 20, ttlMs: fresh ?? 60_000, staleMs: 0, timeoutMs: 8000, retries: 1 }); const next = h.holders.map(x => ({ address: x.address, pct: x.pct, label: x.label })); const prev = snaps.get(m); if (prev) { const mv = holderMoves(prev.rows, next, { pools: rows.get(m)?.pools || [] }); if (mv.length) moves.set(m, mv); } if (snaps.size > 2000) snaps.clear(); snaps.set(m, { at: now, rows: next }); } catch {} }));
  const emberOf = new Map(); if (ctx.ember) await Promise.all([...new Set(wallets.flatMap(([, b]) => b.items.filter(i => i.ember).map(i => i.mint)))].map(async m => { try { const e = await ctx.ember(m); if (e?.coin) emberOf.set(m, e.coin); } catch {} }));
  const queue = []; let changed = false;
  for (const [wallet, b] of wallets) b.items = b.items.map(item => {
    const row = rows.get(item.mint); const coin = emberOf.get(item.mint); let it = item; const fire = a => queue.push({ wallet, alert: raise(wallet, it, a, now) });
    if (row || coin) { const j = judge(item, { priceUsd: row?.priceUsd ?? coin?.priceUsd ?? null, liquidityUsd: row ? row.reserveUsd : null }, now); it = j.item; j.alerts.forEach(fire); changed = true; }
    const sym = it.symbol || cut(it.mint);
    if (it.rules?.holder && moves.has(it.mint) && now - (it.fired?.holder || 0) >= WATCH.cooldownS) { const mv = moves.get(it.mint).sort((x, y) => y.from - y.to - (x.from - x.to))[0]; it = { ...it, fired: { ...it.fired, holder: now } }; fire({ kind: 'holder', title: `${sym}: a top holder is selling`, body: `Wallet ${cut(mv.wallet)} went from ${pctText(mv.from)} to ${mv.left ? `under ${pctText(mv.to)}` : pctText(mv.to)} of the supply${moves.get(it.mint).length > 1 ? `, and ${moves.get(it.mint).length - 1} more of the ten largest sold too` : ''}.` }); changed = true; }
    if (coin) { const was = it.em || {}; const is = { graduated: Boolean(coin.graduated), shield: Boolean(coin.shieldNow?.active) };
      if (is.graduated && was.graduated === false) fire({ kind: 'graduated', title: `${sym} graduated`, body: 'It left Ember\'s curve and trades in a Meteora pool now.' });
      if (!is.shield && was.shield === true) fire({ kind: 'shield', title: `${sym}: the Sniper Shield is over`, body: `A buy pays the coin's normal ${coin.feePct}% fee from now on.` });
      if (was.graduated !== is.graduated || was.shield !== is.shield) { it = { ...it, em: is }; changed = true; } }
    return it; });
  const pushed = await deliver(queue, log); if (changed || queue.length || pushed.dropped) save();
  return done({ at: now, tokens: mints.length, read: rows.size, wallets: wallets.length, holdersRead: wantHolders.length, alerts: queue.length, ...pushed, ...(marketError ? { error: marketError } : {}) });
}
/** A test alert, so a person can see what one looks like on the phone before the market sends a real one. */
export async function testAlert(wallet) {
  const b = book(wallet); const now = _deps.now(); if (now - (b.testAt || 0) < 30) throw new WatchError('One test alert every 30 seconds.', { status: 429, code: 'SLOW_DOWN' }); b.testAt = now; const it = b.items[0] || { mint: '', symbol: '' };
  const alert = raise(wallet, it, { kind: 'test', title: 'This is an Ember Watch alert', body: it.symbol ? `A real one names the token and what moved. Tapping it opens ${it.symbol} with the trade one tap away.` : 'A real one names the token and what moved, and opens it with the trade one tap away.' }, now);
  const pushed = await deliver([{ wallet, alert }]); save(); return { ok: true, alert, devices: b.devices.length, ...pushed, push: pushOn() };
}
let timer = null;
/** Start the rounds (the live server and the demo both: the demo's lists live in memory). */
export function startWatchLoop(ctx = {}) {
  if (timer || !watchOn()) return false; const log = ctx.log || (() => {});
  const run = async () => { try { const r = await tick(ctx); if (r.alerts || r.error) log(`[watch] ${r.tokens} token(s), ${r.wallets} list(s): ${r.alerts} alert(s), ${r.sent} pushed${r.failed ? `, ${r.failed} failed` : ''}${r.error ? ` · market not read: ${r.error}` : ''}`); } catch (e) { log(`[watch] round failed: ${String(e?.message || e).slice(0, 140)}`); } timer = setTimeout(run, everyS() * 1000); timer.unref?.(); };
  timer = setTimeout(run, 5000); timer.unref?.(); return true;
}
export function stopWatchLoop() { if (timer) clearTimeout(timer); timer = null; }
/** For the status route: how many lists, tokens and devices, and what the last round did. Never a wallet, a token or a session. */
export function watchStatus() { const s = load(); const books = Object.values(s.wallets); return { on: watchOn(), push: pushOn(), everyS: everyS(), lists: books.filter(b => b.items.length).length, tokens: new Set(books.flatMap(b => b.items.map(i => i.mint))).size, devices: books.reduce((n, b) => n + b.devices.length, 0), lastRound: lastTick, limits: { items: WATCH.items, genesisItems: WATCH.genesisItems } }; }
