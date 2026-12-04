// 🧹 The fresh start (ui.226): day one for the module books. Every pot and every owed figure of EVERY module, on EVERY pair
// token, goes to zero in one pass: pending, parked, jackpots, carries, the owed map of failed sends, the pay-token owed, each
// Gacha coin's USDC on hand, and the Basket vaults' stock books. History stays (rounds, cards, ledger); money books start over.
//
// What is deliberately NOT touched, because it is user money, not module books: X escrow for unlinked handles, X Money bookings
// not yet off-ramped, Veil notes queued, the scheduled burn plan and SOLANA_TREASURY_RESERVE. After a fresh start the owed
// figure equals exactly those, and nothing else.
//
// Safety: the whole previous state is archived next to the modes file first (modes.fresh-<ts>.json), every zeroed coin gets a
// `writeoff` ledger row, and the sweep is applied by the SERVER KEEPER between ticks (the coins:stop pattern), so no round that
// is paying can resurrect the old numbers with a whole-file write. `applyFreshStart` runs only in the process that owns the
// files: the server keeper, or a script with the server stopped (--offline).
import fs from 'node:fs';
import { readModeState, writeModeState } from './modes.mjs';
import { listLaunches } from './dbc.mjs';
import { recordPayout } from './ledger.mjs';
import { stateOf as gachaStateOf } from './gacha.mjs';

export const FRESH_FIELDS = ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw', 'carryPayRaw', 'owedRaw'];
const big = v => { try { return BigInt(String(v ?? '0')); } catch { return 0n; } };

/** What a fresh start would zero, read-only: one row per module-state key that holds anything, plus the basket vaults. */
export async function freshPlan() {
  const st = readModeState(); const launches = listLaunches(); const byPool = new Map(launches.map(l => [l.pool, l]));
  const rows = [];
  for (const [key, v] of Object.entries(st)) {
    const pool = key.split('#')[0]; const l = byPool.get(pool); const zeroed = {};
    for (const f of FRESH_FIELDS) { const raw = big(v?.[f]); if (raw > 0n) zeroed[f] = raw.toString(); }
    const owedWallets = v?.owed && typeof v.owed === 'object' ? Object.keys(v.owed).length : 0;
    const owedPayRaw = big(v?.owedPayRaw);
    const g = v?.gacha ? gachaStateOf(v) : null; const gachaUsd = g ? Number(big(g.usdcRaw)) / 1e6 : 0;
    if (!Object.keys(zeroed).length && !owedWallets && owedPayRaw <= 0n && !(gachaUsd > 0)) continue;
    rows.push({ key, pool, symbol: l?.symbol || pool.slice(0, 6), mode: l?.mode || '?', quoteTicker: l?.quoteTicker || '?', quoteDecimals: Number(l?.quoteDecimals ?? 9), zeroed, owedWallets, owedPayRaw: owedPayRaw.toString(), gachaUsd });
  }
  let baskets = [];
  try { const B = await import('./basket.mjs'); baskets = B.listBasketPools().map(pool => { const S = B.readBasketState(pool); const vault = Object.entries(S.vault || {}).filter(([, raw]) => big(raw) > 0n); const boost = Object.entries(S.boost || {}).filter(([, e]) => big(e?.raw) > 0n); return { pool, symbol: byPool.get(pool)?.symbol || pool.slice(0, 6), vaultMints: vault.length, boostMints: boost.length }; }).filter(b => b.vaultMints || b.boostMints); } catch {}
  return { rows, baskets };
}

/** Zero everything the plan names. Archives first, writes once, one ledger row per touched key. Returns the report. */
export async function applyFreshStart({ by = 'operator', reason = '', log = () => {}, now = Math.floor(Date.now() / 1000) } = {}) {
  const plan = await freshPlan(); const st = readModeState();
  const stamp = new Date(now * 1000).toISOString().replace(/[:.]/g, '-');
  let archive = '';
  try { const file = String(process.env.SOLANA_MODES_FILE || '.data/solana-modes.json'); archive = `${file}.fresh-${stamp}.json`; const basketsFull = {}; try { const B = await import('./basket.mjs'); for (const pool of B.listBasketPools()) basketsFull[pool] = B.readBasketState(pool); } catch {} fs.writeFileSync(archive, JSON.stringify({ at: now, by, reason, modes: st, baskets: basketsFull })); } catch (e) { throw new Error(`refusing without the archive: ${String(e?.message || e)}`); }
  const launches = listLaunches(); const byPool = new Map(launches.map(l => [l.pool, l]));
  for (const row of plan.rows) {
    const v = { ...(st[row.key] || {}) };
    for (const f of FRESH_FIELDS) if (v[f] !== undefined) v[f] = '0';
    delete v.owed; delete v.owedWhy; delete v.owedWallets; if (v.owedPayRaw !== undefined) v.owedPayRaw = '0'; delete v.owedPay;
    if (v.gacha) v.gacha = { ...v.gacha, usdcRaw: '0', refundedRaw: '0', lastError: '' };
    v.emptyRounds = 0; v.lastError = ''; v.lastErrorAt = 0; v.errorStreak = 0; v.freshStartAt = now;
    st[row.key] = v;
    const l = byPool.get(row.pool); const dec = row.quoteDecimals; const potRaw = FRESH_FIELDS.reduce((a, f) => a + big(row.zeroed[f]), 0n);
    try { recordPayout({ mode: row.mode, pool: row.pool, symbol: row.symbol, quoteMint: l?.quoteMint, quoteTicker: row.quoteTicker, quoteDecimals: dec, kind: 'writeoff', amount: Number(potRaw) / 10 ** dec, claimed: 0, at: now, note: `fresh start by ${String(by).slice(0, 12)}: pots ${Number(potRaw) / 10 ** dec} ${row.quoteTicker}${row.owedWallets ? ` · owed map of ${row.owedWallets} wallet(s) cleared` : ''}${big(row.owedPayRaw) > 0n ? ' · owedPay cleared' : ''}${row.gachaUsd > 0 ? ` · gacha $${row.gachaUsd.toFixed(2)} cleared` : ''}${reason ? ` (${reason})` : ''}` }); } catch {}
    log(`  🧹 ${row.symbol}${row.key.includes('#') ? '#' + row.key.split('#')[1] : ''}: ${Object.entries(row.zeroed).map(([f, raw]) => `${f.replace(/Raw$/, '')} ${Number(big(raw)) / 10 ** dec}`).join(', ') || 'books'}${row.owedWallets ? ` · owed(${row.owedWallets})` : ''}${row.gachaUsd > 0 ? ` · gacha $${row.gachaUsd.toFixed(2)}` : ''} → 0`);
  }
  writeModeState(st);
  let basketsCleared = 0;
  try { const B = await import('./basket.mjs'); for (const b of plan.baskets) { const S = B.readBasketState(b.pool); B.writeBasketState(b.pool, { ...S, vault: {}, boost: {}, freshStartAt: now }); basketsCleared++; log(`  🧹 ${b.symbol}: basket vault (${b.vaultMints} stock(s)) and boost (${b.boostMints}) → 0`); } } catch (e) { log(`  ⚠️ baskets not cleared: ${String(e?.message || e).slice(0, 100)}`); }
  try { recordPayout({ kind: 'note', pool: '-', symbol: 'ALL', amount: 0, claimed: 0, at: now, note: `Fresh start by ${String(by).slice(0, 12)}: ${plan.rows.length} module book(s) and ${basketsCleared} basket vault(s) zeroed; archive ${archive}${reason ? ` (${reason})` : ''}` }); } catch {}
  try { const { invalidateMarkets } = await import('./dbc.mjs'); invalidateMarkets(); } catch {}
  return { rows: plan.rows.length, baskets: basketsCleared, archive };
}
