// X identity - via Privy. A person signs in with X; Privy gives them an embedded Solana wallet (exposed to the site as a normal
// Wallet Standard wallet). We record `@handle ↔ wallet` after verifying Privy's access token with the app secret, and from then on:
//   · coins launched by that wallet show the creator's @handle on the card and the page
//   · a Split recipient can be `@handle` instead of an address - paid straight to the wallet if the handle is linked, otherwise
//     ESCROWED per handle (in the pair token, inside the keeper wallet) until that person signs in and claims
//   · claims are signed by the platform wallet, written to the ledger as `xclaim`, and announced in the feed
// Nothing here runs unless PRIVY_APP_ID + PRIVY_APP_SECRET are set. The escrow is a per-handle ledger, never a separate wallet.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';

export const PRIVY = { appId: String(process.env.PRIVY_APP_ID || '').trim(), appSecret: String(process.env.PRIVY_APP_SECRET || '').trim(), clientId: String(process.env.PRIVY_CLIENT_ID || '').trim() };
export const xEnabled = () => Boolean(PRIVY.appId && PRIVY.appSecret);
/** ui.140/141: the social sign-ins Ember offers: X, GitHub and Twitch. X keeps the bare `@handle` (the keys on file); the others are `provider:username`,
 *  so a Split recipient can be `@alice`, `github:octocat` or `twitch:ninja`. `username` is what the provider allows. */
export const PROVIDERS = {
  twitter: { label: 'X', prefix: '@', privy: 'twitter_oauth', username: /^[a-z0-9_]{1,15}$/i, url: u => `https://x.com/${u}`, example: '@alice' },
  github: { label: 'GitHub', prefix: 'github:', privy: 'github_oauth', username: /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i, url: u => `https://github.com/${u}`, example: 'github:octocat' },
  twitch: { label: 'Twitch', prefix: 'twitch:', privy: 'twitch_oauth', username: /^[a-z0-9_]{3,25}$/i, url: u => `https://twitch.tv/${u}`, example: 'twitch:ninja' },
};
/** The sign-in methods offered on the site, in the order of the button: PRIVY_LOGIN_METHODS (comma-separated Privy names), default X only. Each one must
 *  also be switched on in the Privy dashboard (Login methods), with the provider's own credentials for production: docs/social-logins.md. */
export const loginMethods = () => { const raw = String(process.env.PRIVY_LOGIN_METHODS || 'twitter').split(',').map(x => x.trim().toLowerCase()).filter(Boolean); const out = raw.filter(m => PROVIDERS[m]); return out.length ? [...new Set(out)] : ['twitter']; };
/** Parse a social recipient or key: `@alice`, `alice` (X), `github:octocat`… → { provider, username, key, label, url } or null. Pure. */
export function parseSocial(s) {
  const raw = String(s || '').trim(); if (!raw) return null;
  const m = raw.match(/^([a-z]+):(.+)$/i); if (m && PROVIDERS[m[1].toLowerCase()] && m[1].toLowerCase() !== 'twitter') { const provider = m[1].toLowerCase(); const username = m[2].trim().replace(/^@/, ''); const P = PROVIDERS[provider]; if (!P.username.test(username)) return null; const u = username.toLowerCase(); return { provider, username: u, key: `${provider}:${u}`, label: P.label, url: P.url(u), display: `${provider}:${u}` }; }
  const x = raw.replace(/^https?:[/][/](x|twitter)[.]com[/]/i, '').replace(/[?#].*$/, '').replace(/^@/, '').replace(/^twitter:/i, ''); if (!PROVIDERS.twitter.username.test(x)) return null; const u = x.toLowerCase(); return { provider: 'twitter', username: u, key: u, label: 'X', url: PROVIDERS.twitter.url(u), display: `@${u}` };
}
/** A recipient string that names a person rather than a wallet: `@handle` or `provider:username` (never a bare X handle: that could be a wallet). Pure. */
export const isSocialRecipient = s => { const r = String(s || '').trim(); return /^@/.test(r) ? Boolean(parseSocial(r)) : /^(github|twitch):/i.test(r) && Boolean(parseSocial(r)); };
/** The key a recipient is filed under: `alice` for `@alice`, `github:octocat` as is. Pure. */
export const socialKey = s => parseSocial(s)?.key || String(s || '').trim().toLowerCase();
/** What a key reads as: `@alice`, `github:octocat`. Pure. */
export const socialDisplay = key => parseSocial(key)?.display || `@${String(key || '')}`;
const file = () => path.resolve(process.env.EMBER_X_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-x-identities.json'));
let state = null;
const load = () => { if (!state) state = readJsonSafe(file(), null) || { byHandle: {}, byWallet: {}, escrow: {}, claims: [] }; state.escrow ||= {}; state.claims ||= []; return state; };
const save = () => { try { fs.mkdirSync(path.dirname(file()), { recursive: true }); atomicWrite(file(), JSON.stringify(state)); } catch {} };
/** Normalise an X handle OR a social key (`github:Octocat` → `github:octocat`); X-only callers (X Money, fomode) keep passing handles. */
export const normHandle = h => { const r = String(h || '').trim(); if (/^(github|twitch):/i.test(r)) return parseSocial(r)?.key || r.toLowerCase(); return r.replace(/^@/, '').replace(/^https?:[/][/](x|twitter)[.]com[/]/i, '').replace(/[?#].*$/, '').toLowerCase(); };
/** An X handle (X Money, fomode, the X-only surfaces). */
export const isHandle = s => /^@?[a-z0-9_]{1,15}$/i.test(String(s || '').trim());
/** An X handle or a social key: what /x/resolve, escrow and Split accept. */
export const isSocialKey = s => isHandle(s) || Boolean(parseSocial(s));

let client = null;
async function privy() { if (!xEnabled()) throw new Error('X sign-in is not configured (PRIVY_APP_ID / PRIVY_APP_SECRET)'); if (!client) { const { PrivyClient } = await import('@privy-io/server-auth'); client = new PrivyClient(PRIVY.appId, PRIVY.appSecret); } return client; }

/** The social accounts of a Privy user, in the order the site prefers them (X first, then the sign-in methods in PRIVY_LOGIN_METHODS order): each with
 *  its key. Pure over the user object (the `linkedAccounts` list, plus Privy's convenience fields). */
export function socialsOf(user) {
  const out = []; const seen = new Set(); const order = ['twitter', ...loginMethods().filter(m => PROVIDERS[m] && m !== 'twitter'), ...Object.keys(PROVIDERS)];
  const accounts = Array.isArray(user?.linkedAccounts) ? user.linkedAccounts : [];
  for (const provider of order) { if (seen.has(provider)) continue; seen.add(provider); const P = PROVIDERS[provider]; const a = accounts.find(x => x?.type === P.privy) || user?.[provider] || null; if (!a) continue;
    const username = String(a.username || a.name || a.vanityName || '').trim().replace(/^@/, ''); if (!username || !P.username.test(username)) continue; const u = username.toLowerCase();
    out.push({ provider, username: u, key: provider === 'twitter' ? u : `${provider}:${u}`, name: String(a.name || a.username || username), avatar: String(a.profilePictureUrl || a.avatarUrl || a.photoUrl || ''), label: P.label, url: P.url(u) }); }
  return out;
}
/** The identity a Privy user signs in as: the first social account of theirs (X when they have one), the others as aliases; plus the embedded Solana wallet. Pure. */
export function identityFromUser(user) {
  const socials = socialsOf(user); if (!socials.length) throw new Error(`This account has no social login Ember can use (${loginMethods().map(m => PROVIDERS[m]?.label || m).join(', ')})`);
  const [main, ...rest] = socials; const ws = (user?.linkedAccounts || []).filter(a => a.type === 'wallet' && a.chainType === 'solana'); const embedded = ws.find(w => w.walletClientType === 'privy') || ws[0];
  return { userId: user?.id, provider: main.provider, handle: main.key, username: main.username, name: main.name, avatar: main.avatar, aliases: rest.map(r => r.key), socials, wallet: embedded?.address || '', wallets: ws.map(w => w.address) };
}
/** ui.142: @privy-io/server-auth 1.32.x parses getUser() through a fixed list of account types and DROPS any it does not know (Twitch among them), so a
 *  Twitch-only user came back with no social account and the link failed forever ("Finishing sign-in…"). Privy's REST API returns every linked account as
 *  is; this reads that list and maps the snake_case fields to the names socialsOf() reads. `fetch` is injectable for tests. */
const PRIVY_API = String(process.env.PRIVY_API_URL || 'https://auth.privy.io').replace(/[/]+$/, '');
export async function rawLinkedAccounts(userId, { fetch: f = globalThis.fetch } = {}) {
  const r = await f(`${PRIVY_API}/api/v1/users/${encodeURIComponent(String(userId || ''))}`, { headers: { Authorization: `Basic ${Buffer.from(`${PRIVY.appId}:${PRIVY.appSecret}`).toString('base64')}`, 'privy-app-id': PRIVY.appId, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Privy users API answered ${r.status}`);
  const j = await r.json(); const list = Array.isArray(j?.linked_accounts) ? j.linked_accounts : Array.isArray(j?.linkedAccounts) ? j.linkedAccounts : [];
  return list.map(a => ({ type: a.type, subject: a.subject, username: a.username ?? null, name: a.name ?? null, profilePictureUrl: a.profile_picture_url ?? a.profilePictureUrl ?? null, address: a.address, chainType: a.chain_type ?? a.chainType, walletClientType: a.wallet_client_type ?? a.walletClientType, connectorType: a.connector_type ?? a.connectorType }));
}
/** The SDK's parsed accounts plus the raw ones it dropped, deduplicated by type + subject/address. Pure. */
export function mergeAccounts(sdk, raw) {
  const keyOf = a => `${a?.type}|${a?.subject || a?.address || a?.username || ''}`.toLowerCase(); const out = [...(Array.isArray(sdk) ? sdk : [])]; const seen = new Set(out.map(keyOf));
  for (const a of Array.isArray(raw) ? raw : []) { const k = keyOf(a); if (!a?.type || seen.has(k)) continue; seen.add(k); out.push(a); }
  return out;
}
/** getUser() with every linked account: the SDK's parsed list, completed from the REST API when a sign-in method the SDK cannot parse is offered. */
export async function userWithAllAccounts(c, userId, { fetch: f } = {}) {
  const user = await c.getUser(userId); const sdkKnows = new Set(['twitter_oauth', 'github_oauth']); const needRaw = loginMethods().some(m => !sdkKnows.has(PROVIDERS[m]?.privy));
  if (!needRaw) return user;
  try { const raw = await rawLinkedAccounts(userId, f ? { fetch: f } : {}); return { ...user, linkedAccounts: mergeAccounts(user?.linkedAccounts, raw) }; }
  catch (e) { if (socialsOf(user).length) return user; throw new Error(`Could not read your linked accounts from Privy (${String(e?.message || e).slice(0, 80)})`); }
}
/** Verify a Privy access token and return the user's social identity + embedded Solana wallet. */
export async function identityFromToken(accessToken, { fetch: f } = {}) {
  const c = await privy(); const claims = await c.verifyAuthToken(String(accessToken || '')); let user = await userWithAllAccounts(c, claims.userId, { fetch: f });
  let id = identityFromUser(user);
  for (let i = 0; i < 6 && !id.wallet; i++) { await new Promise(r => setTimeout(r, 1500)); user = await userWithAllAccounts(c, claims.userId, { fetch: f }); id = identityFromUser(user); } // Privy creates the embedded wallet just after login
  if (!id.wallet) throw new Error('Your wallet is still being created. Try again in a few seconds');
  return id;
}
/** Record (or refresh) the link. The record is filed under the main key and every alias (a person with X and GitHub linked is paid whichever a creator named). */
export function link(id) {
  const st = load(); const now = Math.floor(Date.now() / 1000); const prev = st.byHandle[id.handle];
  const rec = { handle: id.handle, provider: id.provider || 'twitter', username: id.username || id.handle, name: id.name, avatar: id.avatar, wallet: id.wallet, wallets: id.wallets || [id.wallet], userId: id.userId, aliases: [...new Set(id.aliases || [])], socials: id.socials || [], linkedAt: prev?.linkedAt || now, seenAt: now };
  if (prev && prev.wallet !== id.wallet) delete st.byWallet[prev.wallet]; for (const a of prev?.aliases || []) if (!rec.aliases.includes(a) && st.byHandle[a]?.handle === id.handle) delete st.byHandle[a];
  st.byHandle[id.handle] = rec; for (const a of rec.aliases) if (!st.byHandle[a] || st.byHandle[a].handle === id.handle || st.byHandle[a].alias) st.byHandle[a] = { ...rec, alias: true }; for (const w of rec.wallets) st.byWallet[w] = id.handle; save(); return rec;
}
export const byWallet = w => { const st = load(); const h = st.byWallet[w]; return h ? st.byHandle[h] : null; };
export const byHandle = h => load().byHandle[normHandle(h)] || null;
/** Every key a record answers to: the main one and its aliases. */
export const keysOf = rec => (rec ? [...new Set([rec.handle, ...(rec.aliases || [])])] : []);
export const publicIdentity = rec => (rec ? { provider: rec.provider || 'twitter', handle: rec.username || rec.handle, key: rec.handle, display: socialDisplay(rec.handle), label: PROVIDERS[rec.provider || 'twitter']?.label || 'X', name: rec.name, avatar: rec.avatar, url: PROVIDERS[rec.provider || 'twitter']?.url(rec.username || rec.handle) || `https://x.com/${rec.handle}`, aliases: (rec.aliases || []).map(socialDisplay) } : null);

/** Escrow: a fee share addressed to an X handle that has no wallet yet. Keyed by handle → mint → raw amount (string). */
export function escrowAdd(handle, mint, ticker, decimals, raw, meta = {}) {
  const st = load(); const h = normHandle(handle); const e = st.escrow[h] ||= {}; const cur = e[mint] || { raw: '0', ticker, decimals, since: Math.floor(Date.now() / 1000), rounds: 0, coins: {} };
  cur.raw = (BigInt(cur.raw) + BigInt(raw)).toString(); cur.rounds++; if (meta.symbol) cur.coins[meta.symbol] = (BigInt(cur.coins[meta.symbol] || '0') + BigInt(raw)).toString(); e[mint] = cur; save(); return cur;
}
export function escrowOf(handle) { const st = load(); const e = st.escrow[normHandle(handle)] || {}; return Object.entries(e).map(([mint, v]) => ({ mint, ticker: v.ticker, decimals: v.decimals, raw: v.raw, ui: Number(v.raw) / 10 ** v.decimals, since: v.since, rounds: v.rounds, coins: v.coins, key: normHandle(handle) })).filter(x => BigInt(x.raw) > 0n); }
/** Everything escrowed for a record, under its main key and every alias (what the portfolio lists and a claim can take). */
export function escrowOfRecord(rec) { const out = []; for (const k of keysOf(rec)) out.push(...escrowOf(k)); return out; }
export function escrowTake(handle, mint) { const st = load(); const h = normHandle(handle); const v = st.escrow[h]?.[mint]; if (!v) return null; const out = { ...v }; v.raw = '0'; v.rounds = 0; v.coins = {}; save(); return out; }
export function escrowRestore(handle, mint, v) { const st = load(); const h = normHandle(handle); (st.escrow[h] ||= {})[mint] = v; save(); }
export function recordClaim(c) { const st = load(); st.claims = [c, ...st.claims].slice(0, 500); save(); }
export function recentClaims(n = 20) { return load().claims.slice(0, n); }
/** Everything escrowed, per mint - the keeper wallet must keep this (treasury sweep obligations). */
export function escrowTotals() { const st = load(); const out = {}; for (const e of Object.values(st.escrow)) for (const [mint, v] of Object.entries(e)) out[mint] = ((out[mint] || 0n) + BigInt(v.raw || '0')); return out; }
/** Public ledger by handle: waiting (escrow), claimed, paid directly (linked handles), receipts. Amounts in USD via `priceOf(mint)`. */
export function paidBoard({ priceOf = () => 0, payouts = [] } = {}) {
  const st = load(); const rows = new Map(); const get = h => rows.get(h) || rows.set(h, { handle: h, waitingUsd: 0, waiting: [], claimedUsd: 0, paidUsd: 0, coins: new Set(), last: 0, linked: Boolean(st.byHandle[h]) }).get(h);
  for (const [h, e] of Object.entries(st.escrow)) for (const [mint, v] of Object.entries(e)) { const ui = Number(v.raw || 0) / 10 ** v.decimals; if (ui <= 0) continue; const r = get(h); const usd = ui * priceOf(mint); r.waitingUsd += usd; r.waiting.push({ ticker: v.ticker, ui, usd, rounds: v.rounds }); for (const c of Object.keys(v.coins || {})) r.coins.add(c); r.last = Math.max(r.last, v.since || 0); }
  for (const c of st.claims) { const r = get(normHandle(c.handle)); r.claimedUsd += Number(c.usd || 0); r.last = Math.max(r.last, c.at || 0); }
  for (const p of payouts) { if (!p.xHandle) continue; const r = get(normHandle(p.xHandle)); r.paidUsd += Number(p.amount || 0) * Number(p.quoteUsd || 0); if (p.symbol) r.coins.add(p.symbol); r.last = Math.max(r.last, p.at || 0); }
  const list = [...rows.values()].map(r => ({ ...r, coins: [...r.coins].slice(0, 6), totalUsd: r.waitingUsd + r.claimedUsd + r.paidUsd })).sort((a, b) => b.totalUsd - a.totalUsd);
  const receipts = [...st.claims.map(c => ({ kind: 'claim', handle: c.handle, ticker: c.ticker, amount: c.amount, usd: c.usd, at: c.at, signature: c.signature, wallet: c.wallet })), ...payouts.filter(p => p.xHandle).map(p => ({ kind: 'payout', handle: p.xHandle, ticker: p.quoteTicker, amount: p.amount, usd: Number(p.amount || 0) * Number(p.quoteUsd || 0), at: p.at, signature: p.signature, symbol: p.symbol }))].sort((a, b) => b.at - a.at).slice(0, 200);
  const totals = { handles: list.length, waitingUsd: list.reduce((a, r) => a + r.waitingUsd, 0), claimedUsd: list.reduce((a, r) => a + r.claimedUsd, 0), paidUsd: list.reduce((a, r) => a + r.paidUsd, 0) };
  return { totals, handles: list, receipts };
}
export function stats() { const st = load(); const handles = Object.values(st.byHandle).filter(r => !r?.alias).length; let pending = 0; for (const e of Object.values(st.escrow)) for (const v of Object.values(e)) if (BigInt(v.raw || '0') > 0n) pending++; return { linked: handles, escrowsPending: pending, claims: st.claims.length, enabled: xEnabled() }; }
