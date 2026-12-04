// 🧹 The fresh start (ui.226): day one for the module books. Zeroes every pot and every owed figure of EVERY module on EVERY
// pair token (pending, parked, jackpots, carries, the owed map of failed sends, the pay-token owed, Gacha USDC on hand, the
// Basket vaults' stock books), archives the old state first, and leaves user money alone (X escrow, X Money, Veil notes, the
// burn plan, the treasury reserve): after it runs, the owed figure is exactly those and nothing else. Dry by default.
//   npm run modules:fresh                         what would be zeroed, coin by coin, and what stays (user money)
//   npm run modules:fresh -- --go                 ask the SERVER KEEPER to apply it between ticks (~15 s; the safe way)
//   npm run modules:fresh -- --go --offline       the server is STOPPED: apply from this process instead
//   … --reason "why"                              kept in every ledger row
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const go = args.includes('--go'); const offline = args.includes('--offline');
const ri = args.indexOf('--reason'); const reason = ri > -1 ? String(args[ri + 1] || '') : '';
const F = await import('../solana/fresh.mjs'); const K = await import('../solana/keeper.mjs'); const D = await import('../solana/dbc.mjs');

const plan = await F.freshPlan();
if (!plan.rows.length && !plan.baskets.length) { console.log('nothing to zero: every module book is already at 0'); process.exit(0); }
console.log(`${go ? 'FRESH START' : 'DRY RUN · fresh start would zero'} ${plan.rows.length} module book(s) and ${plan.baskets.length} basket vault(s):\n`);
for (const r of plan.rows) {
  const dec = r.quoteDecimals; const pots = Object.entries(r.zeroed).map(([f, raw]) => `${f.replace(/Raw$/, '')} ${(Number(BigInt(raw)) / 10 ** dec).toFixed(dec > 6 ? 4 : 2)} ${r.quoteTicker}`).join(' · ');
  console.log(`  ${r.symbol.padEnd(12)} ${r.mode.padEnd(8)} ${[pots, r.owedWallets ? `owed map: ${r.owedWallets} wallet(s)` : '', BigInt(r.owedPayRaw) > 0n ? 'owedPay' : '', r.gachaUsd > 0 ? `gacha $${r.gachaUsd.toFixed(2)}` : ''].filter(Boolean).join(' · ')}`);
}
for (const b of plan.baskets) console.log(`  ${b.symbol.padEnd(12)} basket   vault: ${b.vaultMints} stock(s) · boost: ${b.boostMints}`);
console.log('\nstays (user money, never touched): X escrow · X Money bookings · Veil notes · the burn plan · SOLANA_TREASURY_RESERVE');
try { const Kp = await import('../solana/keeper.mjs'); const owed = await Kp.obligationsBreakdown(D.USDC_MINT, 6); const keep = owed.filter(r => !['pot', 'owed-pay', 'gacha-pot'].includes(r.source)); if (keep.length) { console.log('after the fresh start the USDC owed figure will be exactly:'); for (const r of keep) console.log(`   $${(Number(r.raw) / 1e6).toFixed(2).padStart(10)}  ${r.source.padEnd(10)} ${r.label}`); } } catch { /* read-only nicety */ }

if (!go) { console.log('\nAdd --go to apply it (the server keeper takes it between ticks). The old books are archived first, every coin gets its ledger row.'); process.exit(0); }
if (offline) { const r = await F.applyFreshStart({ by: 'modules:fresh --offline', reason, log: m => console.log(m) }); console.log(`\n⚠️  --offline: applied from this process · ${r.rows} book(s), ${r.baskets} basket vault(s) · archive ${r.archive}`); process.exit(0); }
const file = K.requestKick({ pay: false, fresh: { by: 'modules:fresh', reason } });
console.log(`\nasked the server keeper (${file})`);
const until = Date.now() + 75_000; while (K.kickRequest() && Date.now() < until) await new Promise(r => setTimeout(r, 1000));
if (K.kickRequest()) { console.log('⚠️  not taken after 75 s: a long tick is still running (it is taken right after; the request stays valid 1 h), or no server keeper runs here (then rerun with --go --offline while the service is stopped).'); process.exit(1); }
console.log('✅ taken by the server keeper: its log shows "[keeper] 🧹 fresh start: …" · day one from here');
