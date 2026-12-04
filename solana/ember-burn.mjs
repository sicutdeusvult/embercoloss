// ui.170: the $EMBER-pair Burn policy for coins that already exist. ui.118 made Burn the only module for NEW launches paired with $EMBER (any other
// module pays fees out in $EMBER and holders sell them; Burn spends the $EMBER inside the coin's own pool, buying the coin and burning it, so the
// $EMBER stays locked as liquidity). The pairs launched before kept their module. This policy moves them too: every coin paired with $EMBER whose
// market cap is under the floor ($10K) is switched to Burn, for good (`emberBurn: true`: the keeper runs Burn whatever the record says, the Council
// cannot propose another module, and when the coin takes off later it stays on Burn). The coin page shows Burn from the next refresh.
//   npm run ember:burn-force                 dry: lists what would change
//   npm run ember:burn-force -- --go         applies it
//   --max-mcap 10000   the floor (default 10000) · --all  every $EMBER pair whatever its cap · --only SYM  one coin · --snapshot  no RPC, use the cached market rows
// What moves with the switch: the module pot (pendingRaw) stays and burns from the next round; a SuperLotto jackpot pot and a Milestone Vault escrow
// are folded into it (burned too); shares already owed to wallets (carry, owed) are left for the keeper to pay. A coin with an open Conviction
// position is skipped (close it first); custody coins are skipped (their module side already goes to the treasury).
import { listLaunches, saveLaunches, invalidateMarkets, refreshMarketRowStatic, marketSnapshot, FEATURED_MINTS, EMBER_MINT } from './dbc.mjs';
import { readModeState, writeModeState } from './modes.mjs';
import { recordPayout } from './ledger.mjs';

export const EMBER_BURN_FLOOR_USD = Number(process.env.SOLANA_EMBER_BURN_FLOOR_USD || 10_000);
/** Pure: decide and apply the policy on in-memory rows. `mcapOf(l)` → USD or null (unknown), `perpOpen(l)` → true when a Conviction position is open.
 *  Mutates `launches` and `modeState` rows it switches; returns the report. */
export function applyEmberBurn({ launches, modeState, mcapOf, perpOpen = () => false, floorUsd = EMBER_BURN_FLOOR_USD, all = false, only = '', now = Math.floor(Date.now() / 1000), featured = FEATURED_MINTS, emberMint = EMBER_MINT }) {
  const rows = []; const want = String(only || '').toUpperCase();
  for (const l of launches) {
    if (l.quoteMint !== emberMint) continue; if (want && l.symbol !== want && l.mint !== only && l.pool !== only) continue;
    const row = { symbol: l.symbol, mint: l.mint, pool: l.pool, from: l.mode, mcap: mcapOf(l), action: '', note: '' };
    if (featured.includes(l.mint)) { row.action = 'skip'; row.note = 'the platform coin'; rows.push(row); continue; }
    if (l.retired) { row.action = 'skip'; row.note = 'retired'; rows.push(row); continue; }
    if (l.custody) { row.action = 'skip'; row.note = 'in custody: the module side already goes to the treasury'; rows.push(row); continue; }
    if (perpOpen(l)) { row.action = 'skip'; row.note = 'Conviction position open: close it first (perp:unwind)'; rows.push(row); continue; }
    if (!all && row.mcap != null && row.mcap >= floorUsd) { row.action = 'skip'; row.note = `cap $${Math.round(row.mcap).toLocaleString()} is at or above the $${floorUsd.toLocaleString()} floor (--all to include)`; rows.push(row); continue; }
    if (l.mode === 'burn' && l.emberBurn) { row.action = 'already'; row.note = 'Burn, locked'; rows.push(row); continue; }
    // the switch
    const ps = modeState[l.pool] || (modeState[l.pool] = { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 }); let folded = 0n; const foldedFrom = [];
    for (const f of ['jackpotRaw', 'parkedRaw']) { let v = 0n; try { v = BigInt(String(ps[f] || '0')); } catch { v = 0n; } if (v > 0n) { folded += v; foldedFrom.push(`${f} ${v}`); ps[f] = '0'; } }
    if (folded > 0n) ps.pendingRaw = (BigInt(String(ps.pendingRaw || '0')) + folded).toString();
    const from = l.mode; l.modeHistory = [...(l.modeHistory || []), { at: now, from, to: 'burn', by: 'ember-burn-policy', mcapUsd: row.mcap ?? null }];
    l.mode = 'burn'; l.emberBurn = true; l.emberForcedAt = now; l.modeChangedAt = now; if (l.displayMode) delete l.displayMode;
    row.action = from === 'burn' ? 'locked' : 'switched'; row.note = `${from} → burn${folded > 0n ? ` · folded into the pot: ${foldedFrom.join(', ')}` : ''}${row.mcap == null ? ' · cap unknown (no market row), treated as under the floor' : ''}`;
    rows.push(row);
  }
  return { rows, switched: rows.filter(r => r.action === 'switched').length, locked: rows.filter(r => r.action === 'locked').length, skipped: rows.filter(r => r.action === 'skip').length, already: rows.filter(r => r.action === 'already').length };
}
/** The IO wrapper: reads the files, decides, writes when `go`, refreshes the cached market rows, one ledger note per switched coin. */
export async function forceEmberBurn({ go = false, floorUsd = EMBER_BURN_FLOOR_USD, all = false, only = '', snapshotOnly = false, log = () => {} } = {}) {
  const launches = listLaunches(); const modeState = readModeState();
  if (!snapshotOnly) { try { const { listMarkets } = await import('./dbc.mjs'); await Promise.race([listMarkets(), new Promise((_, rej) => setTimeout(() => rej(new Error('market refresh took over 90 s')), 90_000))]); } catch (e) { log(`market rows not refreshed (${String(e?.message || e).slice(0, 80)}); using the cached snapshot`); } }
  const mcapOf = l => { const r = marketSnapshot(l.pool); return r && Number.isFinite(Number(r.marketCapUsd)) ? Number(r.marketCapUsd) : null; };
  let perpOpen = () => false; try { const P = await import('./perp.mjs'); perpOpen = l => { try { return Boolean(P.coinState(l.pool)?.position); } catch { return false; } }; } catch {}
  const report = applyEmberBurn({ launches, modeState, mcapOf, perpOpen, floorUsd, all, only });
  const now = Math.floor(Date.now() / 1000);
  if (go && (report.switched || report.locked)) {
    saveLaunches(launches); writeModeState(modeState); invalidateMarkets();
    for (const r of report.rows) { if (r.action !== 'switched' && r.action !== 'locked') continue; const l = launches.find(x => x.pool === r.pool);
      try { recordPayout({ kind: 'note', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, at: now, note: `$EMBER pair policy: module ${r.from} → burn, locked (${r.note})` }); } catch {}
      try { refreshMarketRowStatic(l.pool); } catch {} }
  }
  return report;
}
