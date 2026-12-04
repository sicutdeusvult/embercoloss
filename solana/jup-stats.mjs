// 📈 Jupiter launchpad stats (ui.102): what Jupiter's data API reports for the "ember" launchpad, the same numbers jup.ag shows on its
// launchpad leaderboard: volume, traders, market share, mints and graduates for 1d / 7d / 30d, and a daily volume series. Jupiter counts
// every trade of an Ember token it routed or indexed, on any venue, so this is the launchpad's volume as the market sees it; the pools'
// own fee counters (chain-metrics.mjs) are the volume that paid Ember a fee. The daily series is accumulated here day by day (Jupiter
// keeps a rolling window), so the all-time total keeps counting after the window moves on. Read hourly with the stats loop; kept in
// <data dir>/solana-jup-launchpad.json. Nothing here ever fails the page: no data means the on-chain figures alone.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';

export const JUP_STATS_URL = String(process.env.SOLANA_JUP_LAUNCHPAD_STATS_URL || 'https://datapi.jup.ag/v3/launchpads/stats');
export const JUP_LAUNCHPAD = String(process.env.SOLANA_JUP_LAUNCHPAD_NAME || 'ember');
const file = () => path.resolve(process.env.SOLANA_JUP_STATS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-jup-launchpad.json'));
let cache = null, cacheMtime = 0;
const mt = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** The last snapshot or null: { at, launchpad, stats1d, stats7d, stats30d, daily: [{ date, volume, marketShare }], volumeUsd, rank, launchpads }. */
export function jupStats() { const f = file(); const m = mt(f); if (!m) { cache = null; return null; } if (!cache || m !== cacheMtime) { cache = readJsonSafe(f, null); cacheMtime = m; } return cache; }

/** Merge Jupiter's answer into the kept daily series and totals. Pure: (previous snapshot, Jupiter payload, now) -> snapshot.
 *  A day already kept is only ever raised (Jupiter revises a day upward as late trades index); the all-time volume is the sum of every
 *  day ever seen, so it survives Jupiter's rolling window. */
export function mergeJupStats(prev, payload, { now = Math.floor(Date.now() / 1000), launchpad = JUP_LAUNCHPAD } = {}) {
  const list = Array.isArray(payload?.launchpads) ? payload.launchpads : []; const me = list.find(x => String(x?.launchpad || '').toLowerCase() === launchpad.toLowerCase());
  if (!me) throw new Error(`Jupiter lists no launchpad named ${launchpad}`);
  const days = new Map((prev?.daily || []).map(d => [d.date, { ...d }]));
  for (const d of Array.isArray(me.dailyStats) ? me.dailyStats : []) { const date = String(d?.date || '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue; const old = days.get(date); const volume = num(d.volume), share = num(d.marketShare); if (!old || volume >= old.volume) days.set(date, { date, volume, marketShare: share }); }
  const daily = [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const pick = s => ({ volume: num(s?.volume), traders: num(s?.traders), marketShare: num(s?.marketShare), mints: num(s?.mints), graduates: num(s?.graduates), runners: num(s?.runners), newVolume: num(s?.newVolume), newTraders: num(s?.newTraders) });
  // where Ember sits on Jupiter's board this month, by 30d volume
  const board = list.map(x => ({ launchpad: String(x?.launchpad || ''), volume30d: num(x?.stats30d?.volume), marketShare30d: num(x?.stats30d?.marketShare) })).sort((a, b) => b.volume30d - a.volume30d);
  const rank = board.findIndex(x => x.launchpad.toLowerCase() === launchpad.toLowerCase()) + 1;
  return { at: now, launchpad, stats1d: pick(me.stats1d), stats7d: pick(me.stats7d), stats30d: pick(me.stats30d), daily, volumeUsd: daily.reduce((a, d) => a + d.volume, 0), since: daily[0]?.date || null, rank, launchpads: board.length, board: board.slice(0, 12), source: JUP_STATS_URL };
}
/** Fetch and merge. Returns the snapshot; throws when Jupiter cannot be read (the caller keeps the last one). */
export async function refreshJupStats({ fetchImpl = globalThis.fetch, log = () => {}, write = true, now } = {}) {
  const r = await fetchImpl(JUP_STATS_URL, { headers: { accept: 'application/json', 'user-agent': 'embercurve-stats/1.0' }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`Jupiter HTTP ${r.status}`); const payload = await r.json();
  const snap = mergeJupStats(jupStats(), payload, { now: now ?? Math.floor(Date.now() / 1000) });
  if (write) { try { atomicWrite(file(), JSON.stringify(snap)); cache = snap; cacheMtime = mt(file()); } catch (e) { log(`[jup-stats] write: ${String(e?.message || e)}`); } }
  log(`[jup-stats] ${snap.launchpad}: $${(snap.volumeUsd / 1e6).toFixed(1)}M all-time over ${snap.daily.length} days · 24h $${(snap.stats1d.volume / 1e6).toFixed(2)}M · 30d $${(snap.stats30d.volume / 1e6).toFixed(1)}M, ${snap.stats30d.traders.toLocaleString('en-US')} traders, #${snap.rank} of ${snap.launchpads}`);
  return snap;
}
