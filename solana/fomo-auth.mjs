// 👀 fomode: the FOMO API only answers a signed-in user. fomo.family signs people in with Privy; the front end sends
// `authorization: Bearer <privy access token>` (an ES256 JWT that lives one hour) and renews it with a long-lived REFRESH token through
// `POST https://auth.privy.io/api/v1/sessions`. Refresh tokens ROTATE: every renewal returns a new one and retires the old, so the server
// keeps the latest pair on disk and the env value is only the seed it starts from.
//   FOMO_PRIVY_REFRESH_TOKEN   the seed refresh token (from a fomo.family session: DevTools → Network → auth.privy.io/api/v1/sessions)
//   FOMO_PRIVY_ACCESS_TOKEN    optional, the matching access token (saves one refresh at boot)
//   FOMO_PRIVY_APP_ID          FOMO's Privy app id (default: the `aud` of their tokens)
//   FOMO_SESSION_FILE          where the rotated pair lives (default .data/fomo-session.json)
// Use a FOMO account made for Ember, not a personal one: the rotation logs the other holder of the same token out.
import path from 'node:path';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';

export const PRIVY_SESSIONS_URL = 'https://auth.privy.io/api/v1/sessions';
export const FOMO_PRIVY_APP_ID = String(process.env.FOMO_PRIVY_APP_ID || 'cm6h485o300n3zj9yl6vpedq7');
const sessionFile = () => path.resolve(process.env.FOMO_SESSION_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'fomo-session.json'));
const RENEW_AHEAD_S = 120; // renew when the access token has less than this left

/** The `exp` (unix seconds) of a JWT, 0 when it cannot be read. Exported for tests. */
export function jwtExp(token) { try { const p = String(token || '').split('.')[1]; const json = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); return Number(json.exp || 0); } catch { return 0; } }
export function jwtClaims(token) { try { const p = String(token || '').split('.')[1]; return JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch { return null; } }

let mem = null; // { accessToken, refreshToken, exp, updatedAt, seedRefresh }
function load() {
  if (mem) return mem;
  const disk = readJsonSafe(sessionFile(), null); const seedRefresh = String(process.env.FOMO_PRIVY_REFRESH_TOKEN || '').trim(); const seedAccess = String(process.env.FOMO_PRIVY_ACCESS_TOKEN || '').trim();
  if (disk?.refreshToken) mem = { accessToken: String(disk.accessToken || ''), refreshToken: String(disk.refreshToken), exp: jwtExp(disk.accessToken), updatedAt: Number(disk.updatedAt || 0), seedRefresh, seedUsed: disk.seedUsed || '' };
  else if (seedRefresh) mem = { accessToken: seedAccess, refreshToken: seedRefresh, exp: jwtExp(seedAccess), updatedAt: 0, seedRefresh, seedUsed: seedRefresh };
  else mem = null;
  return mem;
}
function save() { if (!mem) return; try { atomicWrite(sessionFile(), JSON.stringify({ accessToken: mem.accessToken, refreshToken: mem.refreshToken, updatedAt: mem.updatedAt, seedUsed: mem.seedUsed || '' })); } catch {} }
export const fomoAuthConfigured = () => Boolean(load());
/** Renew the pair with Privy. Throws with the HTTP status when Privy refuses (a revoked or already-rotated refresh token). */
export async function refreshFomoSession({ fetchImpl = globalThis.fetch, refreshToken, accessToken } = {}) {
  const s = load(); const rt = refreshToken || s?.refreshToken; if (!rt) throw new Error('no FOMO session: set FOMO_PRIVY_REFRESH_TOKEN');
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15_000);
  try {
    const headers = { 'content-type': 'application/json', accept: 'application/json', 'privy-app-id': FOMO_PRIVY_APP_ID, 'privy-client': 'react-auth:2.13.0', origin: 'https://fomo.family', referer: 'https://fomo.family/', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36' };
    const at = accessToken || s?.accessToken; if (at) headers.authorization = `Bearer ${at}`;
    const res = await fetchImpl(PRIVY_SESSIONS_URL, { method: 'POST', headers, body: JSON.stringify({ refresh_token: rt }), signal: ac.signal });
    const text = await res.text(); let j = null; try { j = JSON.parse(text); } catch {}
    // the access token comes back as privy_access_token (fomo.family's front end), sometimes as token, or only as the privy-token cookie
    const cookie = String(res.headers?.get?.('set-cookie') || ''); const fromCookie = cookie.match(/privy-token=([^;,\s]+)/)?.[1] || ''; const access = String(j?.privy_access_token || j?.token || j?.access_token || fromCookie || '');
    if (!res.ok || !access) throw new Error(`Privy session refresh failed: HTTP ${res.status}${j ? ` · body keys ${Object.keys(j).join(',')} · token ${j.token === null ? 'null' : typeof j.token} · privy_access_token ${j.privy_access_token === undefined ? 'absent' : j.privy_access_token === null ? 'null' : 'present'}` : ' ' + text.replace(/\s+/g, ' ').slice(0, 140)}`);
    mem = { accessToken: access, refreshToken: String(j.refresh_token || rt), exp: jwtExp(access), updatedAt: Math.floor(Date.now() / 1000), seedRefresh: s?.seedRefresh || '', seedUsed: s?.seedUsed || '', user: j.user?.id || '' }; save();
    return { accessToken: mem.accessToken, exp: mem.exp, rotated: mem.refreshToken !== rt, user: mem.user };
  } finally { clearTimeout(t); }
}
/** A valid access token for FOMO's API, renewing it when it is about to expire. Falls back to the env seed once when the stored pair was revoked. */
export async function fomoAccessToken({ fetchImpl = globalThis.fetch, force = false } = {}) {
  const s = load(); if (!s) throw new Error('fomode needs a FOMO session: set FOMO_PRIVY_REFRESH_TOKEN (see solana/fomo-auth.mjs)');
  const now = Math.floor(Date.now() / 1000); if (!force && s.accessToken && s.exp > now + RENEW_AHEAD_S) return s.accessToken;
  try { return (await refreshFomoSession({ fetchImpl })).accessToken; }
  catch (e) { const seed = String(process.env.FOMO_PRIVY_REFRESH_TOKEN || '').trim(); if (seed && seed !== s.refreshToken && seed !== s.seedUsed) { mem = { ...s, refreshToken: seed, accessToken: String(process.env.FOMO_PRIVY_ACCESS_TOKEN || ''), seedUsed: seed }; return (await refreshFomoSession({ fetchImpl })).accessToken; } throw e; }
}
/** For the status line and the probe: never the tokens themselves. */
export function fomoSessionInfo() { const s = load(); if (!s) return { configured: false }; const now = Math.floor(Date.now() / 1000); return { configured: true, user: jwtClaims(s.accessToken)?.sub || '', expiresIn: s.exp ? s.exp - now : 0, updatedAt: s.updatedAt, file: sessionFile() }; }
export function _resetFomoSession() { mem = null; }
