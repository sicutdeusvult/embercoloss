// Referral attribution. The on-chain part is Meteora's: a swap that carries `referral_token_account` pays that account 20% of the
// protocol fee (= 4% of the trading tax) instantly. This file keeps the leaderboard: which referrer brought which buys.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import * as NY from './nyclose.mjs'; /* 🏛 ui.270: the Roadshow's day buckets end at the New York close */
const file = () => path.resolve(process.env.SOLANA_REFERRALS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-referrals.json'));
let state = null, mtime = 0, timer = null;
function load() { let m = 0; try { m = fs.statSync(file()).mtimeMs; } catch {} if (!state || (m && m !== mtime)) { state = readJsonSafe(file(), null) || { pools: {}, wallets: {} }; mtime = m; } return state; }
function save() { if (timer) return; timer = setTimeout(() => { timer = null; atomicWrite(file(), JSON.stringify(state)); try { mtime = fs.statSync(file()).mtimeMs; } catch {} }, 2000); timer.unref?.(); }
/** Record a referred buy (called on submit). */
export function recordReferral({ pool, symbol, referrer, buyer, quoteAmount, usd, taxBps, signature, at: at0 }) {
  if (!pool || !referrer || !buyer || referrer === buyer) return; const st = load(); const at = Number(at0) || Math.floor(Date.now() / 1000); const earned = Number(quoteAmount || 0) * ((taxBps || 200) / 10_000) * 0.04; const earnedUsd = Number(usd || 0) * ((taxBps || 200) / 10_000) * 0.04;
  const p = st.pools[pool] ||= { symbol, refs: {} }; const r = p.refs[referrer] ||= { trades: 0, volumeQuote: 0, volumeUsd: 0, earnedQuote: 0, earnedUsd: 0, buyers: {}, lastAt: 0 };
  /* 🏛 ui.270: the day bucket the Roadshow pays at the New York close this buy belongs to; a buyer no referral of this coin has seen before is a new wallet */
  const fresh = !Object.values(p.refs).some(x => x.buyers?.[buyer]); const close = String(NY.nextClose(at)); const days = p.days ||= {}; const d = (days[close] ||= {})[referrer] ||= { trades: 0, volumeUsd: 0, volumeQuote: 0, newBuyers: 0, buyers: {} };
  d.trades++; d.volumeUsd += Number(usd || 0); d.volumeQuote += Number(quoteAmount || 0); if (fresh) d.newBuyers++; d.buyers[buyer] = (d.buyers[buyer] || 0) + 1; for (const k of Object.keys(days)) if (Number(k) < at - 21 * 86400) delete days[k];
  r.trades++; r.volumeQuote += Number(quoteAmount || 0); r.volumeUsd += Number(usd || 0); r.earnedQuote += earned; r.earnedUsd += earnedUsd; r.buyers[buyer] = (r.buyers[buyer] || 0) + 1; r.lastAt = at; r.lastSig = signature || r.lastSig;
  const w = st.wallets[referrer] ||= { pools: {}, trades: 0, earnedUsd: 0 }; w.trades++; w.earnedUsd += earnedUsd; const wp = w.pools[pool] ||= { symbol, trades: 0, earnedQuote: 0, earnedUsd: 0 }; wp.trades++; wp.earnedQuote += earned; wp.earnedUsd += earnedUsd; save();
}
/** 🏛 ui.270: the referrers of one close's day: [{ wallet, trades, volumeUsd, volumeQuote, newBuyers, buyers }], heaviest volume first. */
export function dayReferrals(pool, close) { const d = load().pools[pool]?.days?.[String(close)] || {}; return Object.entries(d).map(([wallet, r]) => ({ wallet, trades: r.trades, volumeUsd: r.volumeUsd, volumeQuote: r.volumeQuote, newBuyers: r.newBuyers, buyers: Object.keys(r.buyers || {}).length })).sort((a, b) => b.volumeUsd - a.volumeUsd); }
export function leaderboard(pool, limit = 20) { const p = load().pools[pool]; if (!p) return { pool, refs: [] }; return { pool, symbol: p.symbol, refs: Object.entries(p.refs).map(([wallet, r]) => ({ wallet, trades: r.trades, buyers: Object.keys(r.buyers).length, volumeQuote: r.volumeQuote, volumeUsd: r.volumeUsd, earnedQuote: r.earnedQuote, earnedUsd: r.earnedUsd, lastAt: r.lastAt })).sort((a, b) => b.volumeUsd - a.volumeUsd).slice(0, limit) }; }
export function walletReferrals(wallet) { const w = load().wallets[wallet]; return w ? { wallet, trades: w.trades, earnedUsd: w.earnedUsd, pools: Object.entries(w.pools).map(([pool, x]) => ({ pool, ...x })).sort((a, b) => b.earnedUsd - a.earnedUsd) } : { wallet, trades: 0, earnedUsd: 0, pools: [] }; }
