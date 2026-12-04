// 🧹 ui.304 · THE SWEEP from the shell: every module wallet closed and emptied into the keeper wallet; the Paper Mill's $PAPER unstaked and sent to one address.
//   npm run sweep                                   the inventory: every wallet, what it holds, what would be done. Nothing moves.
//   npm run sweep -- --go                           do it: Conviction / Predict / YOLO wallets → the keeper wallet; Paper Mill $PAPER → PAPER_SWEEP_TO
//   npm run sweep -- --go --lanes yolo,paper        only these lanes (perp, predict, yolo, paper)
//   npm run sweep -- --go --to 0x...                the $PAPER destination for this run (default PAPER_SWEEP_TO, else 0x6689e1C0Cf15518acA8211164ace261368f55fAC)
//   npm run sweep -- --go --close                   Paper Mill: also close every open round before unstaking
//   npm run sweep -- --go --usdc                    Paper Mill: also withdraw the venue USDC to HyperEVM and send what has landed there to the same address
// Re-runnable: whatever could not move (a position the venue would not close, an unstake still executing) is reported and picked up next time.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const flag = f => args.includes(f); const val = (f, d = '') => { const i = args.indexOf(f); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const S = await import('../solana/sweep-all.mjs');
const go = flag('--go'); const lanes = val('--lanes') ? val('--lanes').split(',').map(x => x.trim()).filter(Boolean) : S.SWEEP.lanes; const to = val('--to', S.SWEEP.paperTo);
for (const l of lanes) if (!S.SWEEP.lanes.includes(l)) { console.log(`unknown lane ${l}: ${S.SWEEP.lanes.join(', ')}`); process.exit(1); }
if (!S.isEvmAddress(to)) { console.log(`--to must be an EVM address (got ${to})`); process.exit(1); }
console.log(`🧹 THE SWEEP ${go ? '· LIVE: money moves' : '· dry: the inventory only (add --go)'} · lanes ${lanes.join(', ')} · $PAPER → ${to}${flag('--close') ? ' · Paper rounds closed' : ''}${flag('--usdc') ? ' · Paper USDC sent on' : ''}\n`);
const res = await S.sweepAll({ go, lanes, to, close: flag('--close'), usdc: flag('--usdc'), log: m => console.log(m) });
console.log(go ? 'done:' : 'would:'); for (const line of S.summarize(res)) console.log(`  ${line}`);
if (!go) console.log('\nnothing moved. Add --go to run it. Modules keep running afterwards: new fees open new positions, so run it again whenever you want the wallets emptied.');
process.exit(0);
