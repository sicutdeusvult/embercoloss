// Stuck-graduation fixer. A DBC curve that reached its migration threshold is "complete" (migration_progress ≥ 1) but the
// DAMM v2 pool only exists once someone cranks the permissionless migration. Meteora's crank usually does it within a
// minute; when it lags, we do it ourselves from the platform wallet (it pays ~0.05 SOL rent per pool):
//   1) migration_damm_v2_create_metadata (once)  2) create_locker (only if the config vests tokens)  3) migration_damm_v2
// Used by `npm run solana:migrate` and by the keeper every tick for curves complete for > 2 minutes.
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { DAMM_V2_MIGRATION_FEE_ADDRESS, DYNAMIC_BONDING_CURVE_PROGRAM_ID, deriveDbcEventAuthority } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { deriveDammV2MigrationMetadataAddress } from './dbc-sdk.mjs'; /* ui.257: 2.0 keeps this helper private */
import { solanaConnection, platformKeypair, dbcClient, listLaunches, saveLaunches, poolState, invalidateMarkets, sendRaw, withPriorityFee, marketVolumeMap, FEATURED_MINTS } from './dbc.mjs';
import { readModeState, writeModeState } from './modes.mjs';
import { keeperShouldVisit } from './keeper-select.mjs';
import { emit } from './events.mjs';

/** Curves whose reserve reached the threshold (or whose progress flag says complete) but are not migrated. Only the active coins are
 *  scanned (same gate the keeper tick uses): a curve about to graduate is trading, so a dead low-volume coin is skipped, not read. */
export async function stuckPools({ olderThanSec = 120, all = false } = {}) {
  const out = []; const now = Math.floor(Date.now() / 1000); const ms = readModeState();
  const vol = marketVolumeMap(); const minMcap = Number(process.env.SOLANA_KEEPER_MIN_MCAP_USD || 10_000); const graceSec = Number(process.env.SOLANA_KEEPER_GRACE_MIN || 60) * 60;
  for (const l of listLaunches()) { if (l.stopped) continue; /* ui.198 */
    if (l.engine === 'dlmm') continue; /* 🟣 a DLMM Pro coin is graduated by its own keeper pass (solana/dlmm-keeper.mjs), never cranked */
    if (l.dammPool || l.graduatedAt) continue; // already migrated
    if (!all && !keeperShouldVisit(l, ms[l.pool], vol.get(l.pool), minMcap, now, FEATURED_MINTS.includes(l.mint), graceSec)) continue; // small-cap after grace: skip
    let st; try { st = await poolState(l.pool, l.config, { maxAgeMs: 30_000 }); } catch { continue; }
    if (st.isMigrated) continue; const ps = st.raw?.st?.poolState; const progress = Number(ps?.migrationProgress ?? 0); const reserve = BigInt(st.quoteReserve || '0'); const thr = BigInt(st.migrationThreshold || '0');
    const complete = progress >= 1 || (thr > 0n && reserve >= thr); if (!complete) continue;
    const finished = Number(ps?.finishCurveTimestamp?.toString?.() || 0); const seenAt = ms[l.pool]?.curveDoneAt || finished || now; if (!ms[l.pool]?.curveDoneAt) { ms[l.pool] = { ...(ms[l.pool] || {}), curveDoneAt: seenAt }; writeModeState(ms); }
    if (now - seenAt < olderThanSec) continue; out.push({ l, st, progress, since: seenAt });
  }
  return out;
}
async function accountExists(conn, pk) { const info = await conn.getAccountInfo(pk); return Boolean(info); }
/** Run the migration for one pool. Returns { steps: [...], dammPool } */
export async function migratePool(l, { dry = false, log = () => {} } = {}) {
  if (l?.engine === 'dlmm') throw new Error(`${l.symbol} is a DLMM Pro coin: it graduates inside its own pool and has nothing to migrate. The keeper graduates it when its target is reached (npm run dlmm -- graduate ${l.mint} does it by hand).`); /* 🟣 */
  const conn = solanaConnection(); const owner = platformKeypair(); const c = dbcClient(); const pool = new PublicKey(l.pool); const steps = [];
  const st = await poolState(l.pool, l.config); if (st.isMigrated) return { steps: ['already migrated'] }; const cfg = st.raw.cfg; const cfgKey = new PublicKey(st.config);
  const send = async (tx, extraSigners = []) => { withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner, ...extraSigners); return sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); };
  // 1) migration metadata
  const meta = deriveDammV2MigrationMetadataAddress(pool);
  if (!(await accountExists(conn, meta))) { steps.push('create metadata'); if (!dry) { const tx = await c.state.program.methods.migrationDammV2CreateMetadata().accountsStrict({ virtualPool: pool, config: cfgKey, migrationMetadata: meta, payer: owner.publicKey, systemProgram: SystemProgram.programId, eventAuthority: deriveDbcEventAuthority(), program: DYNAMIC_BONDING_CURVE_PROGRAM_ID }).transaction(); const sig = await send(tx); log(`  ${l.symbol}: migration metadata created · ${sig}`); } }
  // 2) locker - only when the config vests creator tokens
  const lv = cfg.lockedVestingConfig || cfg.lockedVesting || {}; const vests = Number(lv.amountPerPeriod?.toString?.() || 0) > 0 || Number(lv.cliffUnlockAmount?.toString?.() || 0) > 0; const progress = Number(st.raw?.st?.poolState?.migrationProgress ?? 0);
  if (vests && progress < 2) { steps.push('create locker'); if (!dry) { const tx = await c.migration.createLocker({ payer: owner.publicKey, pool }); const sig = await send(tx); log(`  ${l.symbol}: locker created · ${sig}`); } }
  // 3) migrate
  const dammConfig = DAMM_V2_MIGRATION_FEE_ADDRESS[Number(cfg.migrationFeeOption ?? 0)] || DAMM_V2_MIGRATION_FEE_ADDRESS[0]; steps.push(`migrate (fee option ${Number(cfg.migrationFeeOption ?? 0)})`);
  if (dry) return { steps };
  const { transaction, firstPositionNftKeypair, secondPositionNftKeypair } = await c.migration.migrateToDammV2({ payer: owner.publicKey, pool, dammConfig }); const sig = await send(transaction, [firstPositionNftKeypair, secondPositionNftKeypair]);
  log(`  ${l.symbol}: migrated to DAMM v2 · ${sig}`); invalidateMarkets(); emit({ kind: 'graduate', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: 0 });
  const ms = readModeState(); if (ms[l.pool]) { delete ms[l.pool].curveDoneAt; writeModeState(ms); }
  // Stamp graduation on the record now, before the DAMM v2 pool is even discovered, so the keeper treats it as graduated from
  // this moment (its ongoing fees come from the locked LP) even if a later DBC read comes back null. migrationFeePending lets the
  // one-time migration fee forward on a following tick. Both are idempotent (dammPool discovery and forwardMigrationFee clear/fill them).
  try { const all = listLaunches(); const row = all.find(x => x.pool === l.pool); if (row) { row.graduatedAt ||= Math.floor(Date.now() / 1000); row.migrationFeePending = true; saveLaunches(all); l.graduatedAt ||= row.graduatedAt; } } catch {}
  return { steps, signature: sig };
}
/** Keeper hook: migrate every stuck pool (max 5 per tick). */
export async function migrateStuck({ dry = false, log = () => {} } = {}) {
  const list = await stuckPools({ olderThanSec: 120 }); if (!list.length) return { migrated: 0, stuck: 0, migratedLaunches: [] }; let n = 0; const migratedLaunches = [];
  for (const { l, since } of list.slice(0, 5)) { try { log(`  ${l.symbol}: curve complete since ${Math.round((Date.now() / 1000 - since) / 60)} min, not migrated, cranking`); const r = await migratePool(l, { dry, log }); if (r.signature) { n++; migratedLaunches.push(l); } } catch (e) { log(`  ${l.symbol}: migration failed · ${String(e?.message || e).slice(0, 140)}`); } }
  return { migrated: n, stuck: list.length, migratedLaunches };
}
