// 🧧🌑 Routes of the two Privacy Rings modules, mounted by server.mjs under /api/solana in both the live and the demo handler:
//
//   GET  /rings/status                    is the integration switched on, the program ids, the modules' numbers
//   GET  /rings/registered?wallet=…       does this wallet have a record in the Ring's user registry (can it receive an envelope)
//   GET  /sealed/<pool|mint>              a coin's vault, Ring size, open round and last rounds. Never an amount per wallet.
//   GET  /sealed/<pool|mint>/round/<n>    one round with everything a verifier needs (and, once unsealed, the secret and every envelope)
//   POST /sealed/mine                     { wallet, message, signature, pools? } → that wallet's own envelopes, with amounts and Merkle proofs.
//                                         The amounts of a sealed round are private, so the wallet proves itself with a signed message first.
//   POST /rings/gw/session                { wallet, message, signature } → a half-hour token for the gateway, only for a wallet that is in the Ring
//   POST /rings/gw                        browser gateway to the Ring's indexer (JSON-RPC, read-only methods)
//   ANY  /rings/gw/prove/…  /rings/gw/attestation  /rings/gw/proving-keys  /rings/gw/health   browser gateway to the prover
//   GET  /rings/gw/tee-policy/<network>.json   the signed enclave policy the SDK verifies (a copy of Helius' public file)
//
// The gateway exists because a holder's private balance is read and spent in the browser (the keys never leave it), and the indexer and the
// prover sit behind the server's Helius key: a read costs 10 credits, a proof 1,000. So it is not an open relay. A wallet first proves itself with
// one signed message (POST /rings/gw/session) and must have a record in the Ring's registry; the token it gets rides on every request. Each wallet
// has a daily allowance (EMBER_RINGS_READS_PER_WALLET, EMBER_RINGS_PROOFS_PER_WALLET) and the whole server a daily budget
// (EMBER_RINGS_READS_PER_DAY, EMBER_RINGS_PROOFS_PER_DAY), on top of the per-IP rate limits. Proof requests are encrypted by the SDK to the
// attested enclave, so this server forwards bytes it cannot read. EMBER_RINGS_GATEWAY=0 turns the gateway off.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { RINGS, RING_PROGRAM_ID, REGISTRY_PROGRAM_ID, RING_TREE, isRegistered, registryAddress, ringsStatus, ringsDerive, SIM } from './rings.mjs';
import { SEALED, SEAL_DAYS, isSealedMode, normalizeSealDays, sealedView, sealedRound, envelopesFor, sealedPools, lastRingCount, verifyRound, roundCredits } from './sealed.mjs';

const INDEXER_METHODS = new Set(['getEncryptedUtxosByTags', 'getShieldedTransactionsByTags', 'getShieldedTransactionsByNullifiers', 'getShieldedTransactionsBySignature', 'getMerkleProofs', 'getNonInclusionProofs', 'getUserRecords']);
const PROVER_PATH = /^\/(prove\/[A-Za-z0-9_.-]{1,80}(\/(status|indexed))?|attestation|proving-keys|health)$/;
// The SDK encrypts every prover request to the attested enclave and marks the exchange with these headers (the answer must carry Spr-Tee back,
// or the SDK refuses it). They are the only headers besides the content type that cross the gateway, in either direction.
const TEE_HEADER = /^spr-tee(-[a-z]+)?$/;
const SPR_PATH = '/v1/spr';
// The signed policy the SDK checks an enclave against is a public file on Helius' CDN. A browser may not be allowed to fetch it across origins, so the
// gateway serves a copy; the SDK verifies its signatures against the keys pinned inside the SDK, so a copy cannot lie. tests/rings.test.mjs holds these
// URLs to the ones the installed SDK carries.
export const TEE_POLICY_URL = { mainnet: 'https://d3gbdb0egjwcw9.cloudfront.net/tee-policy/mainnet.json', devnet: 'https://d3gbdb0egjwcw9.cloudfront.net/tee-policy/devnet.json' };
const policyCache = new Map();
async function teePolicy(network) {
  const hit = policyCache.get(network); if (hit && Date.now() - hit.at < 120_000) return hit.body;
  try { const r = await fetch(TEE_POLICY_URL[network], { signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); const body = Buffer.from(await r.arrayBuffer()); if (!body.length || body.length > 262_144) throw new Error('unexpected size'); policyCache.set(network, { at: Date.now(), body }); return body; }
  catch (e) { if (hit) return hit.body; throw Object.assign(new Error(`The enclave policy file is unreachable: ${String(e?.message || e).slice(0, 80)}`), { statusCode: 502 }); }
}
const MINE_TTL_S = 1800; const MINE_PREFIX = 'Ember · open my sealed envelopes';
/** The exact text a wallet signs to read its own envelopes. Nothing in it can be mistaken for a transaction or for the Ring's key-derivation message. */
export const mineMessage = (wallet, issued) => `${MINE_PREFIX}\nwallet: ${wallet}\nissued: ${issued}`;
const isKey = async v => { try { const { PublicKey } = await import('@solana/web3.js'); new PublicKey(String(v)); return String(v).length >= 32; } catch { return false; } };
let verifyImpl = null;
async function verifySig(message, signature, wallet) { if (!verifyImpl) { const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default; const { PublicKey } = await import('@solana/web3.js'); verifyImpl = (m, s, w) => { try { return nacl.sign.detached.verify(Buffer.from(m, 'utf8'), bs58.decode(String(s || '')), new PublicKey(w).toBytes()); } catch { return false; } }; } return verifyImpl(message, signature, wallet); }
/** Checks a signed "open my envelopes" message: the exact text, for this wallet, issued in the last half hour, signed by the wallet. Returns '' or why not. */
export async function checkMine({ wallet, message, signature }, now = Math.floor(Date.now() / 1000)) {
  if (!(await isKey(wallet))) return 'invalid wallet'; const m = String(message || '').match(/^Ember · open my sealed envelopes\nwallet: ([1-9A-HJ-NP-Za-km-z]{32,44})\nissued: (\d{9,11})$/); if (!m) return 'unexpected message';
  if (m[1] !== String(wallet)) return 'the message names another wallet'; const issued = Number(m[2]); if (issued > now + 120 || now - issued > MINE_TTL_S) return 'the signature has expired, sign again';
  return (await verifySig(String(message), signature, wallet)) ? '' : 'the signature does not match the wallet';
}
const gatewayOn = () => RINGS.live && Boolean(RINGS.rpcUrl) && String(process.env.EMBER_RINGS_GATEWAY ?? '1').trim() !== '0';
// ---- what the gateway may spend. Two budgets a day for the whole server, and an allowance per wallet inside them, so that no single visitor can
// spend the site's credits or everybody else's turn. Counted when a request is forwarded; a day is a UTC day.
const cap = (name, dflt) => { const n = Number(process.env[name]); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt; };
const proofsPerDay = () => cap('EMBER_RINGS_PROOFS_PER_DAY', 300); const readsPerDay = () => cap('EMBER_RINGS_READS_PER_DAY', 30_000);
const proofsPerWallet = () => cap('EMBER_RINGS_PROOFS_PER_WALLET', 8); const readsPerWallet = () => cap('EMBER_RINGS_READS_PER_WALLET', 600);
const today = () => Math.floor(Date.now() / 86_400_000); const spentDay = { day: 0, proofs: 0, reads: 0 }; const spentBy = new Map();
const tooMany = msg => Object.assign(new Error(msg), { statusCode: 429 });
function spend(wallet, kind, n = 1) {
  const day = today(); if (spentDay.day !== day) { spentDay.day = day; spentDay.proofs = 0; spentDay.reads = 0; spentBy.clear(); }
  let mine = spentBy.get(wallet); if (!mine) { if (spentBy.size >= 50_000) spentBy.delete(spentBy.keys().next().value); mine = { proofs: 0, reads: 0 }; spentBy.set(wallet, mine); }
  if (kind === 'proof') {
    if (mine.proofs + n > proofsPerWallet()) throw tooMany('This wallet has used its withdrawals for today on this site. Try again tomorrow; your envelopes are safe where they are.');
    if (spentDay.proofs + n > proofsPerDay()) throw tooMany('The private-balance prover is at its daily limit on this site. Try again tomorrow.');
    mine.proofs += n; spentDay.proofs += n;
  } else {
    if (mine.reads + n > readsPerWallet()) throw tooMany('This wallet has read its private balance too often today on this site. Try again tomorrow.');
    if (spentDay.reads + n > readsPerDay()) throw tooMany('The private-balance service is at its daily limit on this site. Try again tomorrow.');
    mine.reads += n; spentDay.reads += n;
  }
}
export const gatewayStats = () => { const fresh = spentDay.day === today(); return { on: gatewayOn(), proofsToday: fresh ? spentDay.proofs : 0, proofsPerDay: proofsPerDay(), readsToday: fresh ? spentDay.reads : 0, readsPerDay: readsPerDay(), wallets: fresh ? spentBy.size : 0 }; };
export const _resetGateway = () => { spentDay.day = 0; spentBy.clear(); gwKeyMem = null; };

// ---- who the gateway serves. One signed message (never a transaction, never the Ring's key-derivation message) buys a token for half an hour.
// The token is an HMAC under a key derived from EMBER_RINGS_SEED, so every instance of the server accepts it and nothing is stored.
const GW_TTL_S = 1800; const GW_PREFIX = 'Ember · private balance session';
export const gatewayMessage = (wallet, issued) => `${GW_PREFIX}\nwallet: ${wallet}\nissued: ${issued}`;
let gwKeyMem = null; const gwKey = () => (gwKeyMem ||= RINGS.seeded ? ringsDerive('gateway-session') : randomBytes(32));
const gwMac = (wallet, exp) => createHmac('sha256', gwKey()).update(`${wallet}|${exp}`).digest('base64url');
export const gatewayToken = (wallet, now = Math.floor(Date.now() / 1000)) => { const expiresAt = now + GW_TTL_S; return { token: `${wallet}.${expiresAt}.${gwMac(wallet, expiresAt)}`, expiresAt }; };
/** The wallet a token was issued to, or '' when it is missing, forged or expired. */
export function gatewayWallet(token, now = Math.floor(Date.now() / 1000)) {
  const [wallet, exp, mac, ...rest] = String(token || '').split('.'); if (!wallet || !mac || rest.length || !/^\d{9,11}$/.test(exp || '') || Number(exp) <= now) return '';
  const a = Buffer.from(mac), b = Buffer.from(gwMac(wallet, Number(exp))); return a.length === b.length && timingSafeEqual(a, b) ? wallet : '';
}
/** Checks a signed gateway-session message: the exact text, for this wallet, issued in the last few minutes, signed by the wallet (base64 signature). '' or why not. */
export async function checkGatewaySession({ wallet, message, signature }, now = Math.floor(Date.now() / 1000)) {
  if (!(await isKey(wallet))) return 'invalid wallet'; const m = String(message || '').match(/^Ember · private balance session\nwallet: ([1-9A-HJ-NP-Za-km-z]{32,44})\nissued: (\d{9,11})$/); if (!m) return 'unexpected message';
  if (m[1] !== String(wallet)) return 'the message names another wallet'; const issued = Number(m[2]); if (issued > now + 120 || now - issued > 600) return 'the signature has expired, sign again';
  try { const nacl = (await import('tweetnacl')).default; const { PublicKey } = await import('@solana/web3.js'); const sig = Buffer.from(String(signature || ''), 'base64'); return sig.length === 64 && nacl.sign.detached.verify(Buffer.from(String(message), 'utf8'), sig, new PublicKey(wallet).toBytes()) ? '' : 'the signature does not match the wallet'; } catch { return 'the signature does not match the wallet'; }
}
/** Where a gateway request goes. `search` is the visitor's own query (a queued proof is polled with ?jobId=…): its pairs are forwarded as sent and in order,
 *  because the SDK binds them into the encrypted request, minus any api-key, which only this server may supply. */
export const gatewayTarget = (sub, search = '') => {
  const base = new URL(RINGS.rpcUrl); let u;
  if (process.env.EMBER_RINGS_INDEXER_URL && !sub) u = new URL(String(process.env.EMBER_RINGS_INDEXER_URL).trim());
  else if (process.env.EMBER_RINGS_PROVER_URL && sub) { u = new URL(String(process.env.EMBER_RINGS_PROVER_URL).trim()); u.pathname = `${u.pathname.replace(/\/+$/, '')}${sub}`; }
  else { u = base; if (/(^|\.)helius-rpc\.com$/.test(u.hostname) && u.pathname.replace(/\/+$/, '') === '') u.pathname = SPR_PATH; u.pathname = `${u.pathname.replace(/\/+$/, '')}${sub || ''}`; }
  const own = u.search.replace(/^\?/, ''); const theirs = String(search || '').replace(/^\?/, '').split('&').filter(pair => pair && !new URLSearchParams(`?${pair}`).has('api-key')).slice(0, 8).join('&');
  u.search = [theirs, own].filter(Boolean).join('&'); return u;
};

/** @param ctx { json, readJson, readBody, rate, security, demo, launches } from server.mjs. Returns true when the route was one of these. */
export async function handleSealed(req, res, p, url, ctx) {
  if (!p.startsWith('/sealed') && !p.startsWith('/rings')) return false;
  try { await route(req, res, p, url, ctx); } catch (e) { const status = e?.statusCode || 500; ctx.json(res, status, { error: String(e?.message || e).slice(0, 200) }, status === 429 ? { 'retry-after': '5' } : {}); }
  return true;
}
async function route(req, res, p, url, ctx) {
  const { json, readJson, readBody, rate, security, demo } = ctx; const get = req.method === 'GET', post = req.method === 'POST'; const noStore = { 'cache-control': 'no-store' };
  const launches = () => ctx.launches() || []; const find = id => launches().find(x => x.pool === id || x.mint === id);
  if (p === '/rings/status' && get) {
    json(res, 200, { ...ringsStatus(), demo: Boolean(demo), tree: RING_TREE, minSet: SEALED.minSet, sealDays: SEAL_DAYS, defaultSealDays: SEALED.defaultSealDays, gateway: gatewayStats(),
      modules: { redpacket: { intervalMin: SEALED.redpacket.intervalMin, minUsd: SEALED.redpacket.minUsd, maxEnvelopes: SEALED.redpacket.maxEnvelopes, luckBps: SEALED.redpacket.luckBps, credits: roundCredits(SEALED.redpacket.maxEnvelopes) }, blackout: { intervalMin: SEALED.blackout.intervalMin, minUsd: SEALED.blackout.minUsd, envelopes: SEALED.blackout.envelopes, winnerBps: SEALED.blackout.winnerBps, credits: roundCredits(SEALED.blackout.envelopes) } } }, { 'cache-control': 'public, max-age=30' }); return; }
  if (p === '/rings/registered' && get) {
    rate(req, 'rings-read', 60); const wallet = String(url.searchParams.get('wallet') || ''); if (!(await isKey(wallet))) { json(res, 400, { error: 'invalid wallet' }); return; }
    if (!RINGS.enabled) { json(res, 200, { wallet, registered: false, enabled: false, record: registryAddress(wallet).toBase58(), program: REGISTRY_PROGRAM_ID }, noStore); return; }
    json(res, 200, { wallet, registered: await isRegistered(wallet, { fresh: url.searchParams.get('fresh') === '1' }), enabled: true, record: registryAddress(wallet).toBase58(), program: REGISTRY_PROGRAM_ID }, noStore); return; }
  if (p === '/sealed/mine' && post) {
    rate(req, 'sealed-mine', 20); const body = await readJson(req); const wallet = String(body.wallet || '');
    // the demo server has no wallets to sign with: it answers for one of its own sample holders, and says so
    if (demo && !body.signature) { const { demoViewer } = await import('./sealed-demo.mjs'); const w = demoViewer(); json(res, 200, mineOut(w, launches().filter(l => isSealedMode(l.mode)).map(l => l.pool), { demo: true }), noStore); return; }
    const why = await checkMine({ wallet, message: body.message, signature: body.signature }); if (why) { json(res, 401, { error: why }); return; }
    const want = Array.isArray(body.pools) && body.pools.length ? body.pools.map(String).slice(0, 40) : sealedPools().slice(0, 200); json(res, 200, mineOut(wallet, want), noStore); return; }
  if (p.startsWith('/sealed/') && get) {
    rate(req, 'sealed-read', 240); const parts = p.split('/'); const id = decodeURIComponent(parts[2] || ''); const l = find(id); if (!l) { json(res, 404, { error: 'unknown coin' }); return; }
    if (parts[3] === 'round') { const r = sealedRound(l.pool, Number(parts[4])); if (!r) { json(res, 404, { error: 'unknown round (or its file was pruned after the keep window)' }); return; } json(res, 200, { ...r, ...(r.status === 'unsealed' && url.searchParams.get('verify') === '1' ? { check: (v => ({ ok: v.ok, checks: v.checks }))(verifyRound(r)) } : {}) }, { 'cache-control': r.status === 'unsealed' ? 'public, max-age=300' : 'public, max-age=15' }); return; }
    const sealed = isSealedMode(l.mode); const view = sealedView(l.pool, { limit: Number(url.searchParams.get('limit')) || 20 });
    if (sealed && ctx.census) void Promise.resolve(ctx.census(l)).catch(() => {}); /* the Ring's size is refreshed behind the answer, never in front of it */
    json(res, 200, { ...view, symbol: l.symbol, mint: l.mint, mode: sealed ? l.mode : view.mode, active: sealed, sealDays: normalizeSealDays(l.sealDays), live: RINGS.enabled, sim: RINGS.sim, program: RING_PROGRAM_ID, ring: view.ring || lastRingCount(l.pool) }, { 'cache-control': 'public, max-age=10' }); return; }
  // ---- browser gateway
  if (p === '/rings/gw' || p.startsWith('/rings/gw/')) {
    if (!gatewayOn()) { json(res, 503, { error: 'The private-balance gateway is off on this server.' }); return; }
    const sub = p.slice('/rings/gw'.length);
    if (sub === '/session') { // a wallet proves itself once; everything below asks for the token this returns
      if (!post) { json(res, 405, { error: 'Use POST.' }); return; } rate(req, 'rings-gw-session', 12); const body = await readJson(req); const wallet = String(body.wallet || '');
      const why = await checkGatewaySession({ wallet, message: body.message, signature: body.signature }); if (why) { json(res, 401, { error: why, code: 'RING_SESSION' }); return; }
      if (!(await isRegistered(wallet, { fresh: true }))) { json(res, 403, { error: 'This wallet has not joined the Ring yet.', code: 'RING_NOT_REGISTERED' }); return; }
      json(res, 200, { wallet, ...gatewayToken(wallet) }, noStore); return; }
    const policy = /^\/tee-policy\/(mainnet|devnet)\.json$/.exec(sub);
    if (policy && get) { rate(req, 'rings-gw-read', 240); const body = await teePolicy(policy[1]); security(res); res.writeHead(200, { 'content-type': 'application/json', 'content-length': body.length, 'cache-control': 'public, max-age=60' }); res.end(body); return; }
    const who = gatewayWallet(req.headers['x-ring-session']); if (!who) { json(res, 401, { error: 'Open your private balance again: the session with this site has ended.', code: 'RING_SESSION' }, noStore); return; }
    if (!sub) { // indexer JSON-RPC: read-only methods, one or a small batch
      if (!post) { json(res, 405, { error: 'Use POST.' }); return; } const raw = await readBody(req, 512_000); let payload; try { payload = JSON.parse(raw.toString('utf8')); } catch { json(res, 400, { error: 'Invalid JSON.' }); return; }
      const reqs = Array.isArray(payload) ? payload : [payload]; if (!reqs.length || reqs.length > 12) { json(res, 400, { error: 'Batch is too large.' }); return; }
      for (const r of reqs) if (!INDEXER_METHODS.has(String(r?.method || ''))) { json(res, 400, { error: `Indexer method not allowed: ${String(r?.method || '').slice(0, 40)}` }); return; }
      rate(req, 'rings-gw-read', 240, reqs.length); spend(who, 'read', reqs.length); await forward(res, security, gatewayTarget(''), { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw }); return; }
    if (!PROVER_PATH.test(sub) || !(get || post)) { json(res, 404, { error: 'Not a prover route.' }); return; }
    const proving = post && /^\/prove\/[^/]+(\/indexed)?$/.test(sub); if (proving) { rate(req, 'rings-gw-prove', 6); spend(who, 'proof'); } else { rate(req, 'rings-gw-read', 240); spend(who, 'read'); }
    const headers = {}; for (const [k, v] of Object.entries(req.headers)) if (k === 'content-type' || k === 'accept' || TEE_HEADER.test(k)) headers[k] = String(v); /* the enclave's own headers ride through; nothing that identifies the visitor does */
    await forward(res, security, gatewayTarget(sub, url.search), { method: req.method, headers, ...(post ? { body: await readBody(req, 1_500_000) } : {}) }); return; }
  json(res, 404, { error: 'Not found.' });
}
function mineOut(wallet, pools, extra = {}) { const envelopes = []; for (const pool of pools) { try { envelopes.push(...envelopesFor(pool, wallet)); } catch {} } envelopes.sort((a, b) => b.at - a.at); const sealedSol = envelopes.filter(e => e.status === 'sealed').reduce((a, e) => a + e.sol, 0); return { wallet, envelopes: envelopes.slice(0, 200), count: envelopes.length, sol: envelopes.reduce((a, e) => a + e.sol, 0), sealedSol, ...extra }; }
async function forward(res, security, target, init) {
  let up; try { up = await fetch(target, { ...init, signal: AbortSignal.timeout(60_000) }); } catch (e) { throw Object.assign(new Error(`Privacy Rings upstream unreachable: ${String(e?.message || e).slice(0, 80)}`), { statusCode: 502 }); }
  const body = Buffer.from(await up.arrayBuffer()); security(res); const headers = { 'content-type': up.headers.get('content-type') || 'application/json', 'content-length': body.length, 'cache-control': 'no-store' }; for (const [k, v] of up.headers) if (TEE_HEADER.test(k) || k === 'retry-after') headers[k] = v;
  res.writeHead(up.status, headers); res.end(body);
}
/** For the demo server: registry answers come from the simulated Ring. */
export const demoRegistered = wallet => SIM.registered.has(String(wallet));
