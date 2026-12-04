import { emergencyEnabled, guardEmergencyRpc } from './emergency-policy.mjs';
// Multi-RPC transport. Every endpoint has its OWN requests-per-second budget and a set of ROLES, and every JSON-RPC call is routed to
// the endpoint that (a) serves the call's role and (b) can take it soonest. Work therefore spreads across providers in proportion to
// what each one allows, a 429/5xx/timeout moves the call to the next endpoint while the failing one cools down, and web3.js' own
// retry loop stays disabled so this is the only backoff in play.
//
//   SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=…                      primary, kept a plain URL (other code reads it too)
//   SOLANA_RPC_PRIMARY_RPS=50   SOLANA_RPC_PRIMARY_ROLES=send+read+scan            its budget and roles (default: SOLANA_RPC_RPS, all roles)
//   SOLANA_RPC_URLS=<entry>,<entry>,…      entry = url | url|rps | url|rps|roles     roles joined with '+', e.g. read+web
//     https://xyz.quiknode.pro/abc/|50|send+read+scan , https://go.getblock.io/A|15|read+web , https://go.getblock.io/B|5|web
//
// Roles (an entry without roles serves all of them; a role nobody serves falls back to every endpoint):
//   send   sending and confirming transactions: sendTransaction, simulateTransaction, getLatestBlockhash, getSignatureStatuses,
//          getBlockHeight, fee queries. Give this to the fastest, least load-balanced providers (Helius, QuickNode).
//   scan   heavy reads: getProgramAccounts, getTokenLargestAccounts, getTokenAccountsByOwner, getSignaturesForAddress, getTransaction.
//   read   everything else (account reads, balances, pool state): the bulk of the keeper's and the site's traffic.
//   web    the browser proxy (/api/solana/rpc): wallet balances and the trade panel. Cheap shared endpoints are fine here.
//   das    Helius-only DAS methods (getAssetsByOwner, getTokenAccounts); set automatically on Helius URLs.
//
//   SOLANA_RPC_RPS=10                 default rps for an entry that does not say
//   SOLANA_RPC_TIMEOUT_MS=20000       a call that takes longer fails over to the next endpoint
if (String(process.env.SOLANA_RPC_URL || '').includes('|')) process.env.SOLANA_RPC_URL = String(process.env.SOLANA_RPC_URL).split('|')[0].trim(); // keep the primary a plain URL for the code that reads the env directly
const DEFAULT_RPS = Math.max(1, Number(process.env.SOLANA_RPC_RPS || 10));
const TIMEOUT_MS = Math.max(2000, Number(process.env.SOLANA_RPC_TIMEOUT_MS || 20_000));
export const ROLES = ['send', 'read', 'scan', 'web', 'das'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
let endpoints = null;

/** Parse one SOLANA_RPC_URLS entry: `url`, `url|rps` or `url|rps|role+role`. Exported for tests. */
export function parseEntry(raw, { defaultRps = DEFAULT_RPS } = {}) {
  const parts = String(raw || '').split('|').map(s => s.trim()); const url = parts[0]; if (!/^https?:\/\//i.test(url)) return null;
  const rps = Number(parts[1]) > 0 ? Number(parts[1]) : defaultRps;
  const roles = new Set((parts[2] || '').split('+').map(s => s.trim().toLowerCase()).filter(r => ROLES.includes(r)));
  if (!roles.size) for (const r of ROLES) roles.add(r);
  if (/helius/i.test(url)) roles.add('das'); else roles.delete('das');
  return { url, rps, roles, host: safeHost(url) };
}
export function rpcEndpoints() {
  if (endpoints) return endpoints;
  const primary = String(process.env.SOLANA_RPC_URL || '').trim().split('|')[0]; const pr = Number(process.env.SOLANA_RPC_PRIMARY_RPS) > 0 ? Number(process.env.SOLANA_RPC_PRIMARY_RPS) : DEFAULT_RPS; const proles = String(process.env.SOLANA_RPC_PRIMARY_ROLES || '').trim();
  const raws = [primary ? `${primary}|${pr}${proles ? `|${proles}` : ''}` : '', ...String(process.env.SOLANA_RPC_URLS || '').split(',').map(s => s.trim())];
  const seen = new Set(); endpoints = [];
  for (const raw of raws) { const e = parseEntry(raw); if (!e || seen.has(e.url)) continue; seen.add(e.url); endpoints.push({ ...e, nextAt: 0, coolUntil: 0, fails: 0, calls: 0, limited: 0, errors: 0, byRole: {}, http429: 0, http5xx: 0, timeouts: 0, network: 0, denied: 0, slowMs: 0, slowN: 0, failBy: {} }); } /* 🩺 ui.311: the failures split by kind and by method */
  return endpoints;
}
/** Forget the parsed pool (tests, or after the env changed at runtime). */
export function resetRpcPool() { endpoints = null; }
const safeHost = u => { try { return new URL(u).host; } catch { return u.slice(0, 24); } };
export const rpcPrimary = () => rpcEndpoints()[0]?.url || '';
/** The Helius endpoint in the pool if any (DAS methods only exist there). */
export const heliusEndpoint = () => rpcEndpoints().find(e => e.roles.has('das'))?.url || '';

const SEND = new Set(['sendTransaction', 'simulateTransaction', 'getLatestBlockhash', 'getSignatureStatuses', 'getBlockHeight', 'getFeeForMessage', 'getRecentPrioritizationFees', 'isBlockhashValid', 'requestAirdrop']);
const SCAN = new Set(['getProgramAccounts', 'getTokenLargestAccounts', 'getTokenAccountsByOwner', 'getTokenAccountsByDelegate', 'getSignaturesForAddress', 'getTransaction', 'getBlock', 'getParsedTransaction', 'getConfirmedSignaturesForAddress2']);
const DAS = new Set(['getAsset', 'getAssetsByOwner', 'getTokenAccounts', 'getAssetsByGroup', 'searchAssets', 'getAssetProof']);
/** Which role a JSON-RPC body wants. A batch takes the role of its first call. Exported for tests. */
export function roleOf(body) {
  let method = ''; try { const j = typeof body === 'string' ? JSON.parse(body) : body; method = String((Array.isArray(j) ? j[0] : j)?.method || ''); } catch {}
  if (DAS.has(method)) return 'das'; if (SEND.has(method)) return 'send'; if (SCAN.has(method)) return 'scan'; return 'read';
}

/** The endpoint that serves `role` and can take a call soonest. Burst credit: an idle endpoint may fire up to half a second of its
 *  budget at once, so a batch of reads does not wait 1/rps between each call. Exported for tests. */
/** ui.298: the JSON-RPC method of a body (a batch takes its first call's). Exported for tests. */
export function methodOf(body) { try { const j = typeof body === 'string' ? JSON.parse(body) : body; return String((Array.isArray(j) ? j[0] : j)?.method || ''); } catch { return ''; } }
/** ui.298: a 200 whose body says the ENDPOINT will not serve this method (not that the request was wrong): method not
 *  found, disabled, unsupported, over a plan's limit. Such a call must move to another endpoint, whatever its role.
 *  Returns the reason, or '' when the body is a normal answer or an ordinary request error. Exported for tests. */
const REFUSED = /method not found|not (supported|allowed|enabled|available)|disabled|unsupported|not permitted|forbidden|restricted|exceeds? (the )?(max|limit)|too (many|large)|plan|upgrade your|rate ?limit|getProgramAccounts/i;
export function methodRefused(text) {
  let j; try { j = JSON.parse(text); } catch { return ''; }
  const err = Array.isArray(j) ? j.find(x => x && x.error)?.error : j?.error; if (!err) return '';
  const code = Number(err.code); const msg = String(err.message || '');
  if (code === -32601 || code === -32010 || code === -32005 || code === -32004 || REFUSED.test(msg)) return `${code}: ${msg}`.slice(0, 160);
  return '';
}
const NO_METHOD_MS = 60 * 60_000; /* an endpoint that refused a method is asked again an hour later */
export function pick(role = 'read', now = Date.now(), method = '') {
  const all = rpcEndpoints(); if (!all.length) return null;
  let cands = all.filter(e => e.roles.has(role)); if (!cands.length) cands = all;
  if (method) { const can = cands.filter(e => !(e.noMethod?.get(method) > now)); if (can.length) cands = can; else { const any = all.filter(e => !(e.noMethod?.get(method) > now)); if (any.length) cands = any; } }
  const live = cands.filter(e => e.coolUntil <= now); const pool = live.length ? live : cands; // everything cooling → least-recently-cooled
  pool.sort((a, b) => Math.max(a.nextAt, a.coolUntil) - Math.max(b.nextAt, b.coolUntil) || b.rps - a.rps);
  const e = pool[0]; const gap = 1000 / e.rps; const burst = Math.min(500, gap * Math.max(1, e.rps / 2));
  const at = Math.max(now - burst, e.nextAt, e.coolUntil); e.nextAt = at + gap; return { e, wait: Math.max(0, at - now) };
}
function cool(e, ms) { e.fails++; e.coolUntil = Date.now() + Math.min(ms, 1500 * e.fails); }
/** 🩺 ui.311: which methods fail on an endpoint and how (`getProgramAccounts: { timeout: 812 }`), for the status page and modules:check. */
function failBy(e, method, kind) { const m = String(method || '?'); const row = (e.failBy[m] ||= {}); row[kind] = (row[kind] || 0) + 1; }
/** fetch(url, init) replacement for web3.js: routes by role, paces per endpoint, fails over on 429/5xx/timeout. */
export async function rpcFetch(_url, init, { role } = {}) {
  if (emergencyEnabled() && init?.body) guardEmergencyRpc(JSON.parse(String(init.body)));
  const eps = rpcEndpoints(); if (!eps.length) throw new Error('SOLANA_RPC_URL missing');
  const r = role || roleOf(init?.body); const method = methodOf(init?.body); let lastErr; const maxAttempts = Math.max(4, eps.length * 3);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const { e, wait } = pick(r, Date.now(), method); if (wait > 0) await sleep(Math.min(wait, 5000));
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), TIMEOUT_MS); const signal = init?.signal ? anySignal(init.signal, ac.signal) : ac.signal;
    const t0 = Date.now();
    try {
      const res = await fetch(e.url, { ...init, signal }); e.calls++; e.byRole[r] = (e.byRole[r] || 0) + 1;
      if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) { e.limited++; if (res.status === 429) e.http429++; else e.http5xx++; failBy(e, method, res.status === 429 ? '429' : String(res.status)); cool(e, 15_000); lastErr = new Error(`RPC ${e.host} HTTP ${res.status}`); continue; }
      if (res.status === 401 || res.status === 403) { e.errors++; e.denied++; failBy(e, method, String(res.status)); cool(e, 60_000); lastErr = new Error(`RPC ${e.host} HTTP ${res.status} (key or plan rejected)`); continue; }
      { const ms = Date.now() - t0; if (ms > 5_000) { e.slowN++; e.slowMs += ms; } }
      /* ui.298: a scan or DAS call answered with "this endpoint will not serve that method" moves to the next endpoint of any role */
      if ((r === 'scan' || r === 'das') && res.status === 200) {
        const text = await res.text(); const refused = methodRefused(text);
        if (refused) { e.errors++; failBy(e, method, 'refused'); (e.noMethod ||= new Map()).set(method, Date.now() + NO_METHOD_MS); e.refused = (e.refused || 0) + 1; if (!(e.warned ||= new Set()).has(method)) { e.warned.add(method); console.warn(`[rpc] ${e.host} refuses ${method} (${refused}); routing it to another endpoint`); } lastErr = new Error(`RPC ${e.host} refuses ${method}: ${refused}`); continue; }
        e.fails = 0; return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
      }
      e.fails = 0; return res;
    } catch (err) { e.errors++; const timedOut = err?.name === 'AbortError'; if (timedOut) e.timeouts++; else e.network++; failBy(e, method, timedOut ? 'timeout' : 'network'); cool(e, 15_000); lastErr = timedOut ? new Error(`RPC ${e.host} timed out after ${TIMEOUT_MS} ms`) : err; }
    finally { clearTimeout(timer); }
  }
  throw lastErr || new Error('all RPC endpoints failed');
}
function anySignal(a, b) { if (typeof AbortSignal.any === 'function') return AbortSignal.any([a, b]); const ac = new AbortController(); for (const s of [a, b]) { if (s.aborted) { ac.abort(); break; } s.addEventListener('abort', () => ac.abort(), { once: true }); } return ac.signal; }
/** Raw JSON-RPC through the pool (the browser proxy passes role 'web'; DAS calls pin the Helius endpoint). */
export async function rpcRaw(body, { endpoint, role, timeoutMs } = {}) {
  if (emergencyEnabled()) guardEmergencyRpc(typeof body === 'string' ? JSON.parse(body) : body);
  const init = { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) };
  if (endpoint) { const res = await fetch(endpoint, timeoutMs ? { ...init, signal: AbortSignal.timeout(timeoutMs) } : init); return { status: res.status, text: await res.text() }; }
  const res = await rpcFetch('', init, { role }); return { status: res.status, text: await res.text() };
}
export function rpcStats() { const now = Date.now(); return rpcEndpoints().map(e => ({ host: e.host, rps: e.rps, roles: [...e.roles], calls: e.calls, byRole: e.byRole, limited: e.limited, errors: e.errors, refused: e.refused || 0, refuses: [...(e.noMethod || new Map()).entries()].filter(([, until]) => until > now).map(([m]) => m), cooling: e.coolUntil > now,
  /* 🩺 ui.311: the same failures, split: 429 vs gateway 5xx vs timeouts vs network vs key denied, slow answers, and the worst methods */
  http429: e.http429 || 0, http5xx: e.http5xx || 0, timeouts: e.timeouts || 0, network: e.network || 0, denied: e.denied || 0, slow: { n: e.slowN || 0, avgMs: e.slowN ? Math.round(e.slowMs / e.slowN) : 0 }, worst: Object.entries(e.failBy || {}).map(([method, kinds]) => ({ method, total: Object.values(kinds).reduce((a, b) => a + b, 0), ...kinds })).sort((a, b) => b.total - a.total).slice(0, 5) })); }
/** One line for the boot log: `helius-rpc.com 50rps send+read+scan+das · quiknode.pro 50rps send+read+scan · …` */
export function rpcPoolSummary() { return rpcEndpoints().map(e => `${e.host} ${e.rps}rps ${[...e.roles].join('+')}`).join(' · '); }
