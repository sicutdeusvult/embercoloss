// Post from Ember's X account (X API v2, OAuth 1.0a user context, pay-per-use). Used for the "@handle - $X is waiting for you" notices.
//   X_API_KEY / X_API_SECRET (app), X_ACCESS_TOKEN / X_ACCESS_SECRET (the @embercurve user), EMBER_X_NOTIFY=1 to enable.
import { createHmac, randomBytes } from 'node:crypto';
const env = k => String(process.env[k] || '').trim();
export const xPostEnabled = () => /^(1|true|yes)$/i.test(env('EMBER_X_NOTIFY')) && Boolean(env('X_API_KEY') && env('X_API_SECRET') && env('X_ACCESS_TOKEN') && env('X_ACCESS_SECRET'));
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function oauthHeader(method, url) {
  const p = { oauth_consumer_key: env('X_API_KEY'), oauth_nonce: randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_token: env('X_ACCESS_TOKEN'), oauth_version: '1.0' };
  const base = [method.toUpperCase(), enc(url), enc(Object.keys(p).sort().map(k => `${enc(k)}=${enc(p[k])}`).join('&'))].join('&');
  const key = `${enc(env('X_API_SECRET'))}&${enc(env('X_ACCESS_SECRET'))}`; p.oauth_signature = createHmac('sha1', key).update(base).digest('base64');
  return 'OAuth ' + Object.keys(p).sort().map(k => `${enc(k)}="${enc(p[k])}"`).join(', ');
}
/** Post a tweet (optionally as a reply). Returns { id } or throws with X's error body. */
export async function postTweet(text, { replyTo = '' } = {}) {
  if (!xPostEnabled()) throw new Error('X posting is off (EMBER_X_NOTIFY / X_API_* not set)');
  const url = 'https://api.x.com/2/tweets'; const body = { text, ...(replyTo ? { reply: { in_reply_to_tweet_id: replyTo } } : {}) };
  const r = await fetch(url, { method: 'POST', headers: { Authorization: oauthHeader('POST', url), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`X ${r.status}: ${JSON.stringify(j).slice(0, 200)}`); return { id: j?.data?.id || '' };
}
/** Milestones UsePaid-style: notify a handle the first time its waiting balance crosses each one. */
export const MILESTONES = [5, 10, 20, 50, 100, 250, 500, 1000];
export function milestoneFor(usd) { let m = 0; for (const x of MILESTONES) if (usd >= x) m = x; if (usd >= 1000) m = Math.floor(usd / 1000) * 1000; return m; }
