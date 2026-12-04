// 🪦 RETIRED COINS (ui.99). A coin that never found a market costs the keeper a visit every tick it has a pot, a row in every
//   market refresh and a line in the log, for nothing: no trades, no fees, sometimes no holders left to pay. A retired coin is taken
//   out of the keeper's rounds and out of the market list and snapshot. Its page still opens (with a "retired" note), its ledger and
//   holders' rows stay, trading on chain is untouched (the curve is Meteora's, not ours), and `coins:retire -- <coin> --revive` or a
//   kick bring it back. Nothing is deleted.
//   AUTO: once per keeper tick, without RPC. A coin is retired when it is older than SOLANA_RETIRE_AFTER_DAYS (3), its lifetime volume
//   on chain (solana/chain-metrics.mjs, from the pool's own fee counters) is under SOLANA_RETIRE_MAX_VOLUME_USD ($500), and whatever
//   is parked in its modules is under SOLANA_RETIRE_SWEEP_MAX_USD ($10): that dust is booked to the platform treasury like a stale pot,
//   so nothing stays owed on a coin nobody visits. Featured, graduated, Conviction and Stock Basket coins are never retired by the policy.
//   WRITE-OFF: a keep / split pot the platform wallet cannot back ("0x1 insufficient funds" on every round) is a book entry with no
//   coins behind it. `pots:writeoff` zeroes it and records a `writeoff` ledger row, so the round stops failing and the books say why.
import { listLaunchesAll, saveLaunches, FEATURED_MINTS, invalidateMarkets } from './dbc.mjs';
import { chainMetricsFor } from './chain-metrics.mjs';
import { recordPayout } from './ledger.mjs';
import { proHeld } from './keeper-select.mjs'; /* ⛏ a DLMM Pro book with a pool, a wall or a budget */

export const RETIRE = {
  enabled: !/^(0|false|no)$/i.test(String(process.env.SOLANA_RETIRE_ENABLED || '')),
  maxVolumeUsd: Number(process.env.SOLANA_RETIRE_MAX_VOLUME_USD || 500),     // lifetime volume under this = never found a market
  afterDays: Number(process.env.SOLANA_RETIRE_AFTER_DAYS || 3),              // a coin younger than this is still launching
  sweepMaxUsd: Number(process.env.SOLANA_RETIRE_SWEEP_MAX_USD || 10),        // parked dust up to this is booked to the treasury on retirement; more keeps the coin
};
export const POT_FIELDS = ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw']; // pots in the coin's PAIR token; carryPayRaw is in the pay token and keeps a coin instead
const NEVER = new Set(['perp', 'basket', 'predict']);

/** What a coin has parked across its module rows, in the pair token's smallest unit. Pure. */
export function parkedRawOf(modeRow) { let raw = 0n; for (const f of POT_FIELDS) { try { raw += BigInt(String(modeRow?.[f] || '0')); } catch {} } return raw; }

/** Why a coin is kept, or '' when the policy retires it. Pure: everything comes in as arguments.
 *   metrics  the coin's row in the chain-metrics snapshot ({ volumeUsd, quoteUsd }) or null when not read yet
 *   modeRow  the coin's mode-state row (pots)
 *   force    a hand-run retirement: age, volume and the parked ceiling are ignored; the hard exclusions still hold */
export function keepReason(l, { now, featured = false, metrics = null, modeRow = null, cfg = RETIRE, force = false } = {}) {
  if (l?.retired) return 'already retired';
  if (featured) return 'featured';
  if (l?.dammPool || l?.graduatedAt) return 'graduated';
  if (NEVER.has(l?.mode)) return `${l.mode}: holds positions or assets for holders`;
  if (l?.custody) return 'in custody: the creator left, the treasury collects the module side until a CTO';
  if (force) return '';
  if (Number(l?.createdAt || 0) > Number(now) - Number(cfg.afterDays) * 86400) return `younger than ${cfg.afterDays} d`;
  if (!metrics) return 'no chain metrics yet';
  if (!(Number(metrics.quoteUsd) > 0)) return 'pair token has no price yet (its volume cannot be valued)';
  try { if (BigInt(String(modeRow?.carryPayRaw || '0')) > 0n) return 'a carry in the pay token is waiting'; } catch {}
  if (proHeld(modeRow)) return 'its DLMM Pro book holds a pool, a wall or a budget: the keeper looks after it every round (npm run pro:status)'; /* ⛏ SOL in a book or in bids on chain is not a pot in the pair token: it is never "dust" */
  const vol = Number(metrics.volumeUsd || 0); if (vol >= Number(cfg.maxVolumeUsd)) return `lifetime volume $${vol.toFixed(0)} is at or above $${cfg.maxVolumeUsd}`;
  const parkedUsd = Number(parkedRawOf(modeRow)) / 10 ** Number(l?.quoteDecimals ?? 9) * Number(metrics.quoteUsd || 0); if (parkedUsd >= Number(cfg.sweepMaxUsd)) return `$${parkedUsd.toFixed(2)} parked in its modules (over the $${cfg.sweepMaxUsd} sweep ceiling; retire it by hand with --force to book that to the treasury)`;
  return '';
}

/** The plan over a catalogue: who goes and why the rest stay. Pure. */
export function retirePlan(launches, { now, metricsFor, modeState = {}, featured = FEATURED_MINTS, cfg = RETIRE, force = false, only = null } = {}) {
  const go = [], kept = [];
  for (const l of launches) { if (only && !only.has(l.pool) && !only.has(l.mint)) continue; const metrics = metricsFor(l.pool); const modeRow = modeState[l.pool] || null; const why = keepReason(l, { now, featured: featured.includes(l.mint), metrics, modeRow, cfg, force });
    const parkedRaw = parkedRawOf(modeRow); const quoteUsd = Number(metrics?.quoteUsd || 0); const row = { pool: l.pool, mint: l.mint, symbol: l.symbol, mode: l.mode, ageDays: Math.max(0, (Number(now) - Number(l.createdAt || now)) / 86400), volumeUsd: Number(metrics?.volumeUsd || 0), parkedRaw: parkedRaw.toString(), parkedUsd: Number(parkedRaw) / 10 ** Number(l.quoteDecimals ?? 9) * quoteUsd, quoteUsd, quoteTicker: l.quoteTicker };
    if (why) kept.push({ ...row, reason: why }); else go.push(row); }
  return { retire: go, kept };
}

/** Retire the coins in `rows` (from retirePlan): flag the launch record, book their parked dust to the treasury, zero the pots. Writes. */
export async function applyRetire(rows, { by = 'policy', reason = 'volume', log = () => {}, now = Math.floor(Date.now() / 1000) } = {}) {
  if (!rows.length) return 0; const md = await import('./modes.mjs'); const all = listLaunchesAll(); const st = md.readModeState(); let n = 0; const byPool = new Map(rows.map(r => [r.pool, r]));
  for (const l of all) { const r = byPool.get(l.pool); if (!r || l.retired) continue;
    l.retired = { at: now, by, reason, volumeUsd: Number(r.volumeUsd || 0) }; n++;
    const ps = st[l.pool]; const parked = parkedRawOf(ps); const dec = Number(l.quoteDecimals ?? 9);
    if (parked > 0n) { try { md.bookDustToTreasury(l, parked, dec); recordPayout({ mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd: Number(r.quoteUsd || 0), kind: 'sweep', amount: Number(parked) / 10 ** dec, claimed: 0, at: now, note: `retired (${reason}): ${Number(parked) / 10 ** dec} ${l.quoteTicker} parked in its modules booked to the platform treasury` }); } catch (e) { log(`  🪦 ${l.symbol}: could not book its parked ${l.quoteTicker} to the treasury (${String(e?.message || e).slice(0, 80)})`); }
      st[l.pool] = { ...ps }; for (const f of POT_FIELDS) if (st[l.pool][f] !== undefined) st[l.pool][f] = '0'; st[l.pool].emptyRounds = 0; st[l.pool].lastError = ''; st[l.pool].lastErrorAt = 0; st[l.pool].errorStreak = 0; }
    log(`  🪦 ${l.symbol}: retired · lifetime volume $${Number(r.volumeUsd || 0).toFixed(0)} · ${r.ageDays ? `${r.ageDays.toFixed(0)} d old` : ''}${parked > 0n ? ` · ${Number(parked) / 10 ** dec} ${l.quoteTicker} (≈ $${Number(r.parkedUsd || 0).toFixed(2)}) parked → treasury` : ''}`); }
  if (n) { saveLaunches(all); md.writeModeState(st); invalidateMarkets(); }
  return n;
}

/** Bring a coin back: the keeper and the market list see it again from the next tick. */
export function reviveCoin(mintOrPool, { by = '' } = {}) { const all = listLaunchesAll(); const l = all.find(x => x.mint === mintOrPool || x.pool === mintOrPool); if (!l) throw new Error('unknown coin'); if (!l.retired) return { symbol: l.symbol, revived: false }; const was = l.retired; delete l.retired; l.revivedAt = Math.floor(Date.now() / 1000); l.revivedBy = by; saveLaunches(all); invalidateMarkets(); return { symbol: l.symbol, revived: true, was }; }

/** The policy, once per keeper tick: no RPC (chain metrics come from their hourly snapshot). Returns how many were retired. */
export async function autoRetire({ log = () => {}, dry = false, now = Math.floor(Date.now() / 1000) } = {}) {
  if (!RETIRE.enabled) return { retired: 0, kept: 0 }; const md = await import('./modes.mjs'); const modeState = md.readModeState();
  const plan = retirePlan(listLaunchesAll().filter(l => !l.retired), { now, metricsFor: chainMetricsFor, modeState });
  if (!plan.retire.length) return { retired: 0, kept: plan.kept.length };
  if (dry) { log(`  🪦 would retire ${plan.retire.length} coin(s) under $${RETIRE.maxVolumeUsd} lifetime volume: ${plan.retire.slice(0, 12).map(r => r.symbol).join(', ')}${plan.retire.length > 12 ? '…' : ''}`); return { retired: 0, kept: plan.kept.length, plan }; }
  const n = await applyRetire(plan.retire, { by: 'policy', reason: `lifetime volume under $${RETIRE.maxVolumeUsd} after ${RETIRE.afterDays} d`, log, now });
  if (n) log(`  🪦 retired ${n} coin(s) that never reached $${RETIRE.maxVolumeUsd} of volume; the keeper and the market list skip them from now on (coins:retire --list · --revive)`);
  return { retired: n, kept: plan.kept.length };
}

/** Pots the platform wallet cannot back. `pools` names coins; `auto` picks every coin whose last visits ended in "insufficient funds". Dry by default. */
export async function writeOffPots({ pools = [], auto = false, allUsdc = false, dry = true, by = '', log = () => {}, now = Math.floor(Date.now() / 1000) } = {}) {
  const md = await import('./modes.mjs'); const st = md.readModeState(); const all = listLaunchesAll(); const want = new Set(pools); const rows = [];
  const usdcMint = allUsdc ? (await import('./dbc.mjs')).USDC_MINT : ''; /* ✂️ ui.225: --all-usdc sweeps EVERY USDC-paired pot of EVERY module to $0, the operator's clean slate when the books across coins say more USDC than the wallet holds */
  for (const l of all) { const ps = st[l.pool]; if (!ps) continue; const raw = parkedRawOf(ps); if (raw <= 0n) continue;
    const named = want.has(l.pool) || want.has(l.mint); const insufficient = /insufficient funds|0x1 \(/i.test(String(ps.lastError || '')) && Number(ps.errorStreak || 0) >= 2;
    const sweep = allUsdc && l.quoteMint === usdcMint;
    if (!named && !sweep && !(auto && insufficient)) continue; const dec = Number(l.quoteDecimals ?? 9); const quoteUsd = Number(ps.lastUsd || 0) || Number(chainMetricsFor(l.pool)?.quoteUsd || 0);
    rows.push({ pool: l.pool, mint: l.mint, symbol: l.symbol, mode: l.mode, quoteTicker: l.quoteTicker, amount: Number(raw) / 10 ** dec, raw: raw.toString(), usd: Number(raw) / 10 ** dec * quoteUsd, lastError: String(ps.lastError || ''), streak: Number(ps.errorStreak || 0), reason: named ? 'named' : sweep ? 'all-usdc sweep' : 'insufficient funds on every round' });
    if (dry) continue;
    recordPayout({ mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd, kind: 'writeoff', amount: Number(raw) / 10 ** dec, claimed: 0, at: now, note: `${Number(raw) / 10 ** dec} ${l.quoteTicker} written off${by ? ` by ${by.slice(0, 4)}…${by.slice(-4)}` : ''}: the platform wallet holds less ${l.quoteTicker} than this pot (${String(ps.lastError || 'insufficient funds').slice(0, 80)})` });
    st[l.pool] = { ...ps }; for (const f of POT_FIELDS) if (st[l.pool][f] !== undefined) st[l.pool][f] = '0'; st[l.pool].emptyRounds = 0; st[l.pool].lastError = ''; st[l.pool].lastErrorAt = 0; st[l.pool].errorStreak = 0; st[l.pool].writtenOffAt = now;
    log(`  ✂️ ${l.symbol}: ${Number(raw) / 10 ** dec} ${l.quoteTicker} (≈ $${(Number(raw) / 10 ** dec * quoteUsd).toFixed(2)}) written off · the round stops failing`); }
  if (!dry && rows.length) md.writeModeState(st);
  return { dry, rows, usd: rows.reduce((a, r) => a + r.usd, 0) };
}
