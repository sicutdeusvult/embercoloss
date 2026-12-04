// Append-only JSON ledger of everything the keeper does: claims, payouts, burns, holder rounds, lotto draws, sweeps.
// Read by /api/solana/fees*, the token page's "payouts" tab and the home "paying out next" panel.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';

const launchesFile = () => path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json');
const payoutsFile = () => path.resolve(process.env.SOLANA_PAYOUTS_FILE || path.join(path.dirname(launchesFile()), 'solana-payouts.json'));

let cache = { rows: null, mtime: 0 };
function mt(p) { try { return fs.statSync(p).mtimeMs; } catch { return 0; } }
export function listPayouts() { const m = mt(payoutsFile()); if (!cache.rows || (m && m !== cache.mtime)) { const rows = readJsonSafe(payoutsFile(), null); cache = { rows: Array.isArray(rows) ? rows : cache.rows || [], mtime: m }; } return cache.rows; }
/** 24h rollup (in quote units) for one pool: claimed from the curve, and what the module paid out by kind. */
// 24h aggregates for EVERY pool in one pass over the ledger, memoised for 5 s. The markets refresh asks for ~500 pools every
// 15 s; scanning the whole ledger per pool was O(pools × rows) and pinned the event loop.
let agg24 = { at: 0, map: new Map() };
function aggregate24h(now) {
  if (Date.now() - agg24.at < 5000) return agg24.map; const map = new Map(); const cut = now - 86400;
  for (const r of listPayouts()) { if (!(r.at >= cut) || !r.pool) continue; let out = map.get(r.pool); if (!out) { out = { claimed: 0, paid: 0, byKind: { payout: 0, holders: 0, burn: 0, lotto: 0, bounty: 0, jackpot: 0, sweep: 0, basket: 0 }, rounds: 0 }; map.set(r.pool, out); }
    if (r.kind === 'claim') { out.claimed += Number(r.claimed || 0); continue; } if (r.kind === 'note' || r.kind === 'wheel') continue; const amt = Number(r.paidQuote ?? r.amount ?? 0); out.paid += amt; out.byKind[r.kind] = (out.byKind[r.kind] || 0) + amt; out.rounds++; }
  agg24 = { at: Date.now(), map }; return map;
}
export function ledger24h(pool, now = Math.floor(Date.now() / 1000)) {
  const out = aggregate24h(now).get(pool) || { claimed: 0, paid: 0, byKind: { payout: 0, holders: 0, burn: 0, lotto: 0, bounty: 0, jackpot: 0, sweep: 0, basket: 0 }, rounds: 0 };
  return out;
}
export function recordPayout(row) {
  const full = { ...row, at: row.at || Math.floor(Date.now() / 1000) };
  const rows = listPayouts(); rows.unshift(full); // one shared in-memory list: concurrent workers append to the same array, never overwrite each other
  if (rows.length > 20000) { const old = rows.splice(10000); archiveRows(old); } // never drop history: the oldest half moves to an archive file
  scheduleLedgerWrite(rows);
  bumpTotals(full);
}
// ---- all-time totals: the ledger rows roll off eventually, these never do.
const totalsFile = () => path.resolve(process.env.SOLANA_TOTALS_FILE || path.join(path.dirname(launchesFile()), 'solana-totals.json'));
let totals = null, totalsMtime = 0; const emptyT = () => ({ claimedUsd: 0, paidUsd: 0, byKindUsd: { payout: 0, holders: 0, burn: 0, lotto: 0, bounty: 0, jackpot: 0, wheel: 0, airdrop: 0, lp: 0, sweep: 0, basket: 0 }, rounds: { payout: 0, holders: 0, burn: 0, lotto: 0, bounty: 0, jackpot: 0, wheel: 0, airdrop: 0, lp: 0, sweep: 0, basket: 0 }, recipients: 0, winners: 0, burnedTokens: 0 });
// Re-read when the file changed under us (repair-prices / pull-state run while the server is up), so an in-memory copy can
// never overwrite a repair with stale numbers.
function loadTotals() { let m = 0; try { m = fs.statSync(totalsFile()).mtimeMs; } catch {} if (!totals || (m && m !== totalsMtime)) { totals = readJsonSafe(totalsFile(), null) || { all: emptyT(), byPool: {}, since: Math.floor(Date.now() / 1000), backfilled: false }; totalsMtime = m; } return totals; }
function saveTotals() { atomicWrite(totalsFile(), JSON.stringify(totals)); try { totalsMtime = fs.statSync(totalsFile()).mtimeMs; } catch {} }
function apply(t, r) {
  const usd = Number(r.quoteUsd || 0);
  if (r.kind === 'claim') { const q = Number(r.claimed || 0); t.claimedUsd += q * usd; t.claimedQuote = (t.claimedQuote || 0) + q; return; }
  if (/^furnace(-|$)/.test(String(r.kind || ''))) { if (r.kind === 'furnace') { const u = Number(r.paidQuote ?? r.amount ?? 0); t.paidUsd += u; t.byKindUsd.furnace = (t.byKindUsd.furnace || 0) + u; t.rounds.furnace = (t.rounds.furnace || 0) + 1; t.recipients += Number(r.recipients || 0); } return; } /* ui.318: legacy rows of the removed house module: its cash-book payouts were dollars already (ui.240), its open/win/loss rows are tape, never routing totals */
  const q = Number(r.paidQuote ?? r.amount ?? 0); const v = r.kind === 'holders' && r.payInQuote === false && r.sol ? Number(r.sol) * Number(r.solUsd || 0) : q * usd + (r.kind === 'airdrop' || r.kind === 'finisher' ? Number(r.baseAmount || 0) * Number(r.baseUsd || 0) : 0);
  if (r.kind === 'note' || r.kind === 'vault') return; /* xescrow rows count as paid under their own kind */ if (r.kind === 'recovery') { t.recoveryUsd = (t.recoveryUsd || 0) + v; return; } if (r.kind === 'treasury') { t.treasuryUsd = (t.treasuryUsd || 0) + v; return; } if (r.kind !== 'wheel') t.paidUsd += v; /* wheel prizes are a marketing budget, not fee routing */ t.byKindUsd[r.kind] = (t.byKindUsd[r.kind] || 0) + v; t.rounds[r.kind] = (t.rounds[r.kind] || 0) + 1;
  if (r.kind === 'holders' || r.kind === 'airdrop' || r.kind === 'finisher' || r.kind === 'lp' || r.kind === 'basket') t.recipients += Number(r.recipients || 0); if (r.kind === 'lotto' || r.kind === 'jackpot' || r.kind === 'wheel') t.winners += (r.winners || []).length; if (r.kind === 'burn') { t.burnedTokens += Number(r.burned || 0); if (r.burnSymbol === 'EMBER') { t.emberBurned = (t.emberBurned || 0) + Number(r.burned || 0); t.boosterUsd = (t.boosterUsd || 0) + v; t.boosterRounds = (t.boosterRounds || 0) + 1; } }
}
export const _applyForTest = apply;
function bumpTotals(r) { const T = loadTotals(); apply(T.all, r); T.byPool[r.pool] = T.byPool[r.pool] || { ...emptyT(), symbol: r.symbol }; apply(T.byPool[r.pool], r); saveTotals(); }
export function setTotalsSince(ts) { const T = loadTotals(); if (ts && (!T.since || ts < T.since)) { T.since = ts; saveTotals(); } return T.since; }
export function allTimeTotals() { return loadTotals(); }
/** One-off: rebuild totals from whatever ledger rows still exist, pricing rows that predate `quoteUsd` with `priceOf(mint)`. */
export function backfillTotals(priceOf, { force = false } = {}) { const T = loadTotals(); if (T.backfilled && !force) return T; const fresh = { all: emptyT(), byPool: {}, since: T.since, backfilled: true }; for (const r of [...listPayoutsAll()].reverse()) { const row = r.quoteUsd ? r : { ...r, quoteUsd: priceOf(r.quoteMint) || 0 }; apply(fresh.all, row); fresh.byPool[row.pool] = fresh.byPool[row.pool] || { ...emptyT(), symbol: row.symbol }; apply(fresh.byPool[row.pool], row); if (row.at && row.at < fresh.since) fresh.since = row.at; } totals = fresh; saveTotals(); return totals; }
export function payoutsFor(pool, limit = 50) { return listPayouts().filter(x => x.pool === pool).slice(0, limit); }
/** Archive rows, loaded once per archive file (they are immutable) and kept in memory; refreshed only when a new archive appears. */
let archCache = { files: '', rows: [] };
function archiveRowsAll() { let files = []; try { files = fs.readdirSync(archiveDir()).filter(f => f.startsWith('solana-payouts-archive-') && f.endsWith('.json')).sort().reverse(); } catch {} const key = files.join('|'); if (key !== archCache.files) { let rows = []; for (const f of files) { const r = readJsonSafe(path.join(archiveDir(), f), []); if (Array.isArray(r)) rows = rows.concat(r); } archCache = { files: key, rows }; } return archCache.rows; }
/** A coin's rows across the WHOLE ledger - live file first, then archives - optionally limited to some kinds. The live file only
 *  holds the newest ~20k rows site-wide (hours, at current volume), so a coin's draws and rounds must be read from the archives too. */
export function payoutsForPool(pool, { limit = 60, kinds = null } = {}) {
  const want = kinds && kinds.length ? new Set(kinds) : null; const pick = r => r.pool === pool && (!want || want.has(r.kind)); const out = [];
  for (const r of listPayouts()) { if (pick(r)) { out.push(r); if (out.length >= limit) return out; } }
  for (const r of archiveRowsAll()) { if (pick(r)) { out.push(r); if (out.length >= limit) break; } }
  return out;
}

// Per-wallet index: what every holder, lotto winner and creator actually received (holder rounds pay up to 300 wallets,
// so those recipients live here rather than in the main ledger rows). Capped at 60 entries per wallet.
const walletFile = () => path.resolve(process.env.SOLANA_WALLET_PAYOUTS_FILE || path.join(path.dirname(launchesFile()), 'solana-wallet-payouts.json'));
const shardDir = () => path.join(path.dirname(walletFile()), 'wallets'); const shardOf = w => path.join(shardDir(), `${w[0] || '_'}.json`);
// The index is sharded by the first character of the wallet (58 files of ~300 KB instead of one 16 MB file). Shards load lazily
// and only dirty shards are written, coalesced to one write per shard per 2 s. A legacy monolithic file is split on first use.
const shards = new Map(); const dirty = new Set(); let walletTimer = null;
function migrateMonolith() { const f = walletFile(); if (!fs.existsSync(f) || fs.existsSync(path.join(shardDir(), '.migrated'))) return; const map = readJsonSafe(f, {}) || {}; fs.mkdirSync(shardDir(), { recursive: true }); const groups = {}; for (const [w, v] of Object.entries(map)) (groups[w[0] || '_'] ||= {})[w] = v; for (const [k, g] of Object.entries(groups)) atomicWrite(path.join(shardDir(), `${k}.json`), JSON.stringify(g)); fs.writeFileSync(path.join(shardDir(), '.migrated'), String(Date.now())); console.log(`[wallets] split ${Object.keys(map).length} wallets into ${Object.keys(groups).length} shards`); }
function shard(w) { migrateMonolith(); const k = w[0] || '_'; let s = shards.get(k); if (!s) { s = readJsonSafe(shardOf(w), {}) || {}; shards.set(k, s); } return s; }
function readWallets() { migrateMonolith(); const all = {}; try { for (const f of fs.readdirSync(shardDir())) if (f.endsWith('.json')) { const k = f.slice(0, -5); if (!shards.has(k)) shards.set(k, readJsonSafe(path.join(shardDir(), f), {}) || {}); Object.assign(all, shards.get(k)); } } catch {} return all; }
function scheduleWalletWrite(k) { dirty.add(k); if (walletTimer) return; walletTimer = setTimeout(flushWallets, 2000); walletTimer.unref?.(); }
export function flushWallets() { if (walletTimer) { clearTimeout(walletTimer); walletTimer = null; } for (const k of dirty) { const s = shards.get(k); if (s) atomicWrite(path.join(shardDir(), `${k}.json`), JSON.stringify(s)); } dirty.clear(); }
/** Cumulative per-wallet sums (kept even when the entry list is trimmed). */
function bump(sum, r) { const usd = Number(r.usd || 0); sum.n = (sum.n || 0) + 1; sum.usd = (sum.usd || 0) + usd; sum.byKind[r.kind] = (sum.byKind[r.kind] || 0) + usd; const c = sum.byCoin[r.pool] ||= { symbol: r.symbol, quoteTicker: r.quoteTicker, n: 0, usd: 0, amount: 0, lastAt: 0, kinds: {} }; c.n++; c.usd += usd; c.amount += Number(r.amount || 0); c.quoteTicker = r.quoteTicker || c.quoteTicker; c.lastAt = Math.max(c.lastAt, r.at || 0); c.kinds[r.kind] = (c.kinds[r.kind] || 0) + 1; }
function sumOf(list) { const s = { n: 0, usd: 0, byKind: {}, byCoin: {} }; for (const r of [...list].reverse()) bump(s, r); return s; }
export const walletEntries = w => (Array.isArray(w) ? w : w?.entries || []);
export const walletSum = w => (Array.isArray(w) ? sumOf(w) : w?.sum || sumOf([]));
export function recordWalletPayouts(rows) {
  if (!rows?.length) return;
  for (const r of rows) { if (!r.wallet) continue; const s = shard(r.wallet); const arr = s[r.wallet]; const list = Array.isArray(arr) ? arr : (arr?.entries || []); const sum = (Array.isArray(arr) ? sumOf(arr) : arr?.sum) || { n: 0, usd: 0, byKind: {}, byCoin: {} }; bump(sum, r); list.unshift({ kind: r.kind, pool: r.pool, symbol: r.symbol, quoteTicker: r.quoteTicker, amount: Number(r.amount || 0), usd: Number(r.usd || 0) || undefined, unit: r.unit || 'quote', signature: r.signature || '', at: r.at || Math.floor(Date.now() / 1000), ...(r.round ? { round: r.round } : {}), ...(r.note ? { note: r.note } : {}), ...(r.nft ? { nft: r.nft, cardImage: r.cardImage || '', rarity: r.rarity || '', grade: r.grade || '', buySig: r.buySig || '' } : {}) /* ui.165: a Gacha card row keeps the NFT, so the wallet page links to it */ }); s[r.wallet] = { entries: list.slice(0, 100), sum }; scheduleWalletWrite(r.wallet[0] || '_'); }
}
export function walletPayouts(wallet) { return shard(wallet)[wallet] || []; }
/** 📊 ui.281: how many distinct wallets a module ever paid, and how much (the per-wallet sums survive the entry trim). One pass over every shard, memoised 10 min. */
let kindRoll = new Map();
export function walletKindRollup(kind, { now = Date.now() } = {}) {
  const hit = kindRoll.get(kind); if (hit && now - hit.at < 600_000) return hit.v;
  let wallets = 0, usd = 0, n = 0; for (const w of Object.values(readWallets())) { const sum = walletSum(w); const u = Number(sum.byKind?.[kind] || 0); if (!(u > 0)) continue; wallets++; usd += u; n += Object.values(sum.byCoin || {}).reduce((a, c) => a + Number(c.kinds?.[kind] || 0), 0); }
  const v = { kind, wallets, usd, payments: n }; kindRoll.set(kind, { at: now, v }); return v;
}
export const _resetWalletKindRollup = () => { kindRoll = new Map(); };
/** 🤝 ui.283: every wallet Ember paid in one token (by ticker: TSPX, TKLS, OPAI, SOL, USDC …), from the per-wallet entries (exact while the list is
 *  whole) and the per-coin sums for a wallet whose entries were trimmed. Largest first. Memoised 10 min per ticker. */
let paidIn = new Map();
export function walletsPaidIn(ticker, { now = Date.now() } = {}) {
  const t = String(ticker || '').toUpperCase(); const hit = paidIn.get(t); if (hit && now - hit.at < 600_000) return hit.v;
  const out = [];
  for (const [wallet, w] of Object.entries(readWallets())) {
    const entries = walletEntries(w); const sum = walletSum(w); let amount = 0, usd = 0, n = 0, firstAt = 0, lastAt = 0; const coins = new Set();
    if (sum.n <= entries.length) { for (const e of entries) { if (String(e.quoteTicker || '').toUpperCase() !== t || e.unit === 'base') continue; amount += Number(e.amount || 0); usd += Number(e.usd || 0); n++; coins.add(e.symbol); const at = Number(e.at || 0); if (at && (!firstAt || at < firstAt)) firstAt = at; if (at > lastAt) lastAt = at; } }
    else { for (const c of Object.values(sum.byCoin || {})) { if (String(c.quoteTicker || '').toUpperCase() !== t) continue; amount += Number(c.amount || 0); usd += Number(c.usd || 0); n += Number(c.n || 0); coins.add(c.symbol); if (Number(c.lastAt || 0) > lastAt) lastAt = Number(c.lastAt); } }
    if (n > 0) out.push({ wallet, amount, usd, payments: n, coins: [...coins].filter(Boolean).sort(), firstAt, lastAt });
  }
  out.sort((a, b) => b.amount - a.amount); paidIn.set(t, { at: now, v: out }); return out;
}
export const _resetWalletsPaidIn = () => { paidIn = new Map(); };
export function rewriteWallets(fn) { const map = readWallets(); const next = fn(map); shards.clear(); const groups = {}; for (const [w, v] of Object.entries(next)) (groups[w[0] || '_'] ||= {})[w] = v; fs.mkdirSync(shardDir(), { recursive: true }); for (const [k, g] of Object.entries(groups)) { shards.set(k, g); atomicWrite(path.join(shardDir(), `${k}.json`), JSON.stringify(g)); } }
// Writes are coalesced: a keeper tick records dozens of rows within seconds; serialising a multi-MB file for each one stalls the
// event loop (and with it every HTTP/SSE client). One write per 2 s, flushed on exit.
let ledgerTimer = null, ledgerPending = null;
function scheduleLedgerWrite(rows) { ledgerPending = rows; if (ledgerTimer) return; ledgerTimer = setTimeout(flushLedger, 2000); ledgerTimer.unref?.(); }
export function flushLedger() { if (ledgerTimer) { clearTimeout(ledgerTimer); ledgerTimer = null; } if (!ledgerPending) return; const rows = ledgerPending; ledgerPending = null; atomicWrite(payoutsFile(), JSON.stringify(rows)); cache.mtime = mt(payoutsFile()); }
for (const sig of ['SIGINT', 'SIGTERM', 'beforeExit']) process.once(sig, () => { try { flushLedger(); flushWallets(); } catch {} if (sig !== 'beforeExit') process.exit(0); });
const archiveDir = () => path.dirname(payoutsFile());
function archiveRows(old) { if (!old.length) return; const f = path.join(archiveDir(), `solana-payouts-archive-${old[old.length - 1].at || 0}-${old[0].at || 0}.json`); atomicWrite(f, JSON.stringify(old)); console.log(`[ledger] archived ${old.length} rows → ${path.basename(f)}`); }
/** Every ledger row ever written: live file + archives (oldest last). Used by totals rebuilds, audits and wallet reports. */
export function listPayoutsAll() { let out = [...listPayouts()]; try { const files = fs.readdirSync(archiveDir()).filter(f => f.startsWith('solana-payouts-archive-') && f.endsWith('.json')).sort().reverse(); for (const f of files) { const rows = readJsonSafe(path.join(archiveDir(), f), []); if (Array.isArray(rows)) out = out.concat(rows); } } catch {} return out; }
export function rewritePayouts(rows) { atomicWrite(payoutsFile(), JSON.stringify(rows.slice(0, 20000))); cache = { rows: null, mtime: 0 }; }
export const _resetLedgerCache = () => { cache = { rows: null, mtime: 0 }; }; /* 📊 ui.281: after a test pointed SOLANA_PAYOUTS_FILE elsewhere and back */
