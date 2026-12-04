// RESET and RESTART every module. Clears everything that can make a coin look stuck or keep the keeper away from it - failed-round memory,
// parking (error streaks), the quiet gate's "last visit", stale "last run" clocks, the owed-settlement hour - and keeps every pot, jackpot,
// accrual, carry and escrow intact (that is money owed to people).
//
// ui.197: the reset is applied BY THE RUNNING SERVER'S KEEPER, between two ticks. This script only drops a request file next to the keeper state
// and waits for the server to take it (~15 s). The keeper is then the only writer of the module state, so a reset can never overwrite a round that
// is paying at that moment, and there is never a second keeper.
//
//   npm run modules:reset                      reset; every coin runs on the server keeper's next tick (≤ 5 min)
//   npm run modules:reset -- --pay-now         reset, then the server keeper runs one full tick at once: every coin, slot ignored, $10 floor
//   npm run modules:reset -- --pay-now --all   …that tick also includes coins under the market-cap floor (SOLANA_KEEPER_MIN_MCAP_USD)
//   npm run modules:reset -- --unpause         also un-pause coins that were paused (Council / admin)
//   npm run modules:reset -- --dry             show what would be cleared, change nothing
//   npm run modules:reset -- --offline         the server is STOPPED (or its keeper is off): apply the reset from here
//                                              (with --pay-now: also run the full tick from here)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const has = f => args.includes(f);
const dry = has('--dry'), all = has('--all'), pay = has('--pay-now') || has('--local-pay-now'), unpause = has('--unpause'), offline = has('--offline') || has('--local-pay-now');
const M = await import('../solana/modes.mjs'); const D = await import('../solana/dbc.mjs'); const K = await import('../solana/keeper.mjs'); const S = await import('../solana/keeper-select.mjs');
const fmt = (n, up) => `${n.errors} error memory(ies) · ${n.parked} parked coin(s) released · ${n.clocks} round clock(s) set to "due now" · ${n.visits} quiet-gate visit(s) forgotten · ${n.owed} owed settlement(s) retried now${unpause ? ` · ${up} coin(s) un-paused` : ''}`;
const pausedNow = () => D.listLaunchesAll().filter(l => l.paused).length;

if (dry) { const n = S.resetKeeperState(M.readModeState(), { dry: true }); console.log(`would reset: ${fmt(n, pausedNow())}`); console.log('pots, jackpots, accruals, carries and escrows untouched'); process.exit(0); }

if (!offline) {
  const file = K.requestKick({ all, pay, reset: true, unpause, by: 'modules:reset' });
  console.log(`asked the server keeper to reset${pay ? ' and run every coin now' : ''} (${file})`);
  const until = Date.now() + 75_000; while (K.kickRequest() && Date.now() < until) await new Promise(r => setTimeout(r, 1000));
  if (K.kickRequest()) {
    console.log('\n⚠️  the server keeper has not taken the request after 75 s. Either a long tick is still running (it is taken as soon as that tick ends,');
    console.log('   the request stays valid for 1 h), or the server keeper is not running here. If the server is stopped, run again with --offline.');
    process.exit(1);
  }
  console.log('✅ taken by the server keeper. Its log shows "[keeper] 🔁 modules reset …"' + (pay ? ', then one line per coin and "reset tick done".' : '; every coin runs on the next tick.'));
  console.log('pots, jackpots, accruals, carries and escrows untouched · check the result with:  npm run modules:check');
  process.exit(0);
}

// --offline: the server keeper is not running, so this process is the only writer
console.log('⚠️  --offline: applying the reset from this process. Only do this when the server is stopped or its keeper is off.\n');
const st = M.readModeState(); const n = S.resetKeeperState(st); M.writeModeState(st);
let up = 0; if (unpause) { const list = D.listLaunchesAll(); for (const l of list) if (l.paused) { l.paused = false; up++; } if (up) D.saveLaunches(list); }
D.invalidateMarkets?.();
console.log(`reset: ${fmt(n, up)}`); console.log('pots, jackpots, accruals, carries and escrows untouched');
if (pay) {
  if (all) process.env.SOLANA_KEEPER_MIN_MCAP_USD = '0';
  console.log('\nrunning one full tick in this process, every coin, $10 floor…\n');
  const out = await K.runKeeperOnce({ kick: true, allCoins: all, log: console.log }); const failed = out.filter(r => r?.error);
  const paid = out.filter(r => /paid|burn|drawn|released|bought|boosted/i.test(String(r?.action || ''))).length;
  console.log(`\ndone: ${out.length} pool(s) · ${paid} paid/burned/drawn now · ${failed.length} failed${failed.length ? ':' : ''}`); for (const f of failed.slice(0, 30)) console.log(`  ✗ ${f.symbol}: ${String(f.error).slice(0, 120)}`);
} else console.log('\nstart the server: its keeper runs every coin on its first tick.');
