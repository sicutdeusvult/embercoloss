// 🧺 Stock Basket BOOST: add an extra $N of EVERY asset in a coin's basket to its pot, taken from the vault (the platform wallet's stock
// inventory), never bought. Only FREE stock counts: the wallet's balance minus what every basket coin already owes its holders or has
// already earmarked. An asset with less free stock than asked gives what is free and the shortfall is reported; an asset with none is
// skipped. From that moment the earmark is an obligation (nothing else can spend it) and the coin page shows it as part of the pot;
// the next hourly round books it to every wallet holding 100,000+ pro-rata, together with what the pot buys, and pushes as usual.
// Dry by default: shows the plan.
//   npm run basket:boost -- <mint|symbol|pool> --usd 20            plan: $20 of each asset from the vault
//   npm run basket:boost -- <mint|symbol|pool> --usd 20 --go       earmark it
//   npm run basket:boost -- --all --usd 2 --go                     every Stock Basket coin, $2 of each asset
//   npm run basket:boost -- --all --usd 2 --except <mint> --go     every basket coin but that one
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, opt, flag } = parseArgs(process.argv, ['usd', 'except']); const go = flag('go'); const all = flag('all'); const usd = Number(opt('usd') || 0); const except = String(opt('except') || '');
if ((!id && !all) || !(usd > 0)) { console.log('usage: npm run basket:boost -- <mint|symbol|pool> --usd <dollars per asset> [--go]   or   --all --usd <n> [--except <mint>] [--go]'); process.exit(1); }
const B = await import('../solana/basket.mjs'); const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const launches = D.listLaunches();
const money = v => `$${Number(v || 0).toFixed(2)}`;
const nextRoundIn = l => { try { const s = M.modeStats(l.pool, 'basket', l); const secs = Number(s?.nextRunAt || 0) - Math.floor(Date.now() / 1000); return secs > 0 ? `${Math.ceil(secs / 60)} min` : 'the next keeper tick'; } catch { return 'the next round'; } };
async function one(l) {
  console.log(`\n🧺 ${l.symbol} (${l.mint.slice(0, 8)}…) · ${(l.basketAssets || []).length} assets · boost ${money(usd)} of each from the vault${go ? '' : ' · DRY RUN'}`);
  console.log(`  reading the vault (balances of ${(l.basketAssets || []).length} assets, minus what every basket coin already owes)…`);
  const r = await B.boostBasket(l, { usdPerAsset: usd, dry: !go, log: console.log });
  if (r.action === 'no-assets') { console.log(`  skipped: ${r.reason}`); return null; }
  if (r.action === 'nothing-free') { console.log(`  nothing to earmark: ${r.reason}`); for (const x of r.skipped) console.log(`    ${x}`); return null; }
  for (const p of r.plan) console.log(`  ${p.ticker.padEnd(8)} need ${p.needUi.toFixed(6)} · free in vault → earmarked ${p.takeUi.toFixed(6)} (${money(p.takeUsd)})${p.shortUsd > 0.005 ? ` · short ${money(p.shortUsd)} (boosts never buy)` : ''}`);
  if (r.skipped.length) console.log(`  skipped: ${r.skipped.join(' | ')}`);
  if (r.action === 'boost-plan') { console.log(`  → ${money(r.invUsd)} of ${r.assets} assets would be earmarked from the vault${r.shortUsd > 0.005 ? ` (${money(r.shortUsd)} of the ${money(usd * (r.assets + r.skipped.length))} asked is not in the vault)` : ''}; the pot on the coin page would show it, and the next round (in ${nextRoundIn(l)}) books it to every wallet holding 100,000+ ${l.symbol}`); return r; }
  console.log(`  ✅ earmarked ${money(r.invUsd)} of ${r.assets} assets · pot now carries ${money(r.boostUsd)} from the vault across ${r.boostAssets} assets · booked to holders with the next round (in ${nextRoundIn(l)}), pushed to wallets that qualify, claimable for the rest`); return r;
}
if (all) { const coins = launches.filter(l => l.mode === 'basket' && l.mint !== except && l.pool !== except); console.log(`${coins.length} Stock Basket coin${coins.length === 1 ? '' : 's'}${except ? ` (skipping ${except.slice(0, 8)}…)` : ''}`); let total = 0; for (const l of coins) { const r = await one(l); if (r) total += Number(r.invUsd || 0); } console.log(`\n${go ? 'earmarked from the vault' : 'would be earmarked from the vault'}: ${money(total)}${go ? '' : '\nDRY RUN. Nothing was written. Re-run with --go. (A dry plan reads the same vault for every coin; with --go each coin takes from what the ones before it left free.)'}`); process.exit(0); }
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, launches);
if (l.mode !== 'basket') { console.log(`${l.symbol} runs ${l.mode}, not Stock Basket. Nothing was done.`); process.exit(1); }
const r = await one(l); if (!go && r) console.log(`\nDRY RUN. Nothing was written. Re-run with --go to earmark it.`);
