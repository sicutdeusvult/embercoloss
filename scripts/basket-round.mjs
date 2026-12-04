// 🧺 Stock Basket: run one coin's round RIGHT NOW (claim its fees, buy the basket with the pot, book and push shares), ignoring the
// hourly slot and with the $10 floor. Dry by default.
//   npm run basket:round -- <mint|symbol|pool>          show what it would do
//   npm run basket:round -- <mint|symbol|pool> --go     do it
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag } = parseArgs(process.argv, []); const go = flag('go');
if (!id) { console.log('usage: npm run basket:round -- <mint|symbol|pool> [--go]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const K = await import('../solana/keeper.mjs'); const M = await import('../solana/modes.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunchesAll());
if (l.mode !== 'basket') { console.log(`${l.symbol} runs ${l.mode}, not Stock Basket. Nothing was done.`); process.exit(1); }
const before = M.modeStats(l.pool, 'basket', l); console.log(`${l.symbol} · Stock Basket · ${(l.basketAssets || []).length} assets · pot before: ${Number(before.pendingRaw) / 10 ** (l.quoteDecimals || 9)} ${l.quoteTicker}${go ? '' : ' · DRY RUN (add --go)'}`);
const out = await K.runKeeperOnce({ only: l.pool, dry: !go, kick: true, log: console.log }); const r = out[0] || {}; const after = M.modeStats(l.pool, 'basket', l);
console.log(`\n${go ? '' : '(dry) '}claimed ${r.claimed || 0} · routed ${r.routed || 0} · ${r.error ? `ERROR ${r.error}` : r.action || 'no action'}${r.recipients !== undefined ? ` · ${r.recipients} eligible` : ''}${r.pushed !== undefined ? ` · ${r.pushed} pushed` : ''}${r.reason ? ` · ${r.reason}` : ''}${r.claimError ? ` · ⚠️ ${r.claimError}` : ''} · pot after: ${Number(after.pendingRaw) / 10 ** (l.quoteDecimals || 9)} ${l.quoteTicker}`);
