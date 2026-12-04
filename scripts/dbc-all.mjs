#!/usr/bin/env node
// 💸 ui.243 One hammer for every pool: claim the partner (platform) DBC fees everywhere and run every coin's round NOW,
// creator payouts included, slot ignored, TAKE-ALL floor ($0.01: every pot pays, dust included; --floor <usd> to raise it). Two ways in:
//   npm run dbc:all                      the LIVE path: drops the keeper's kick file; the keeper inside the server picks it
//                                        up within ~15 s and runs one full kicked tick itself (one process, one writer)
//   npm run dbc:all -- --local           run the kicked tick IN THIS PROCESS (only when no server is running)
//   npm run dbc:all -- --dry             preview in this process: what every coin would claim and route, nothing moves
//   npm run dbc:all -- --local --mode yolo       one module's coins only
// "Creator fees" on Ember are keeper-routed (the DBC config carries creatorTradingFeePercentage 0 and the platform is the
// fee claimer), so kicking the rounds IS the creator claim. npm run creator:fees -- <WALLET> shows one wallet's slice.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const argv = process.argv.slice(2).filter(a => a !== '--');
const local = argv.includes('--local'); const dry = argv.includes('--dry');
const mi = argv.indexOf('--mode'); const mode = mi > -1 ? String(argv[mi + 1] || '') : '';
const fi = argv.indexOf('--floor'); const floor = Math.max(0.01, Number(fi > -1 ? argv[fi + 1] : 0.01) || 0.01); // take-all by default: he who kicks wants EVERYTHING paid
const K = await import('../solana/keeper.mjs'); const D = await import('../solana/dbc.mjs');
if (!local && !dry) {
  const file = K.requestKick({ all: true, pay: true, floor, reason: `dbc:all: claim partner fees everywhere and run every round now ($${floor.toFixed(2)} floor)`, by: 'dbc:all' });
  console.log(`💸 kick requested for EVERY pool: partner fees claimed (curve and DAMM v2), every round run now (slot ignored, $${floor.toFixed(2)} floor: everything pays).`);
  console.log(`   request file: ${file}`);
  console.log('   the keeper inside the server picks it up within ~15 s: watch the server logs, or /api/solana/status → keeperTick.');
  console.log('   (no server running on this machine? npm run dbc:all -- --local)');
  process.exit(0);
}
/* in-process: the coin-kick loop, every coin. Only for a machine where NO server keeper runs beside this process: two writers
 * on one module state could book the same USDC twice. Retired and custody coins are skipped; a paused coin parks itself. */
const coins = D.listLaunches().filter(l => !l.retired && !l.custody && (!mode || l.mode === mode));
console.log(`${dry ? '(dry) ' : ''}kicking ${coins.length} coin(s)${mode ? ` on ${mode}` : ''} in this process…`);
let didClaim = 0, errs = 0;
for (const l of coins) {
  try {
    const out = await K.runKeeperOnce({ only: l.pool, dry, kick: true, floor, log: () => {} }); const r = out[0] || {};
    if (Number(r.claimed || 0) > 0) didClaim++;
    console.log(`  ${String(l.symbol || '').padEnd(10)} claimed ${r.claimed || 0} · routed ${r.routed || 0} · ${r.error ? `ERROR ${String(r.error).slice(0, 90)}` : r.action || r.reason || 'no action'}`);
    if (r.error) errs++;
  } catch (e) { errs++; console.log(`  ${String(l.symbol || '').padEnd(10)} ERROR ${String(e?.message || e).slice(0, 110)}`); }
}
console.log(`done: ${coins.length} visited · ${didClaim} claimed something${errs ? ` · ${errs} error(s), the keeper retries them on its own ticks` : ''}`);
process.exit(errs ? 1 : 0);
