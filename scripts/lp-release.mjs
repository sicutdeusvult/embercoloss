// ⚙️ ui.327 · the timed LP lock's handover, by hand (SOLANA_LP_LOCK_DAYS). Every graduated coin whose lock has run gets its DAMM v2 position(s)
// handed to its creator: one last claim-and-route visit by the keeper, then the position NFT moves to the creator's wallet (solana/damm.mjs
// releaseLockedLiquidity). The keeper inside the server runs the same pass every 10 minutes; this prints the plan, or runs it once.
//   npm run lp:release -- --dry        the plan: which coins are due, their positions, the creator, the fees still to claim; nothing is sent
//   npm run lp:release -- --go         hand them over (simulated first, one transaction per position), stamp the rows
// Needs SOLANA_PLATFORM_KEYPAIR and the launch file (run it in the Render shell, or with the same .env and data dir as the server).
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { flag } = parseArgs(process.argv); const go = flag('go'); const dry = !go || flag('dry');
if (!go && !flag('dry')) { console.log('usage: npm run lp:release -- --dry | --go'); process.exit(1); }
const W = await import('../solana/whitelabel.mjs'); const D = await import('../solana/dbc.mjs'); const DM = await import('../solana/damm.mjs');
const days = W.lpLockDaysSafe(); const now = Math.floor(Date.now() / 1000); const short = a => (a ? `${String(a).slice(0, 6)}…${String(a).slice(-4)}` : '-');
const locked = D.listLaunches().filter(l => Number(l.lpLock?.days) > 0);
console.log(`LP lock: ${days ? `${days} day${days === 1 ? '' : 's'} on new launches` : 'off for new launches'} · ${locked.length} coin(s) on file carry a lock · ${locked.filter(l => l.lpLock.released).length} released · ${locked.filter(l => W.lpLockDue(l, now)).length} due now${dry ? ' · DRY RUN' : ''}`);
for (const l of locked.filter(l => !l.lpLock.released && !W.lpLockDue(l, now))) { const at = W.lpLockReleasesAt(l); console.log(`  ${l.symbol}: ${at ? `releases ${new Date(at * 1000).toISOString()} (in ${Math.ceil((at - now) / 86400)} day(s))` : 'still on its curve: the clock starts at graduation'}`); }
let out; try { out = await DM.releaseLockedLiquidity({ dry, log: m => console.log(m), now }); } catch (e) { console.log(`✗ ${String(e?.message || e)}`); process.exit(1); }
if (!out.length) { console.log('nothing due.'); process.exit(0); }
for (const r of out) {
  const head = `${r.symbol} · pool ${short(r.dammPool)} · creator ${short(r.creator)} · due since ${new Date(r.releasesAt * 1000).toISOString()}`;
  if (r.error) console.log(`✗ ${head}\n    ${r.error}`);
  else if (r.skipped) console.log(`· ${head}\n    skipped: ${r.skipped}`);
  else if (r.released && !dry) console.log(`✅ ${head}\n    ${r.positions} position(s) handed over · ${(r.signatures || []).join(', ') || r.note || ''}`);
  else console.log(`→ ${head}\n    would hand over ${r.positions} position(s)${r.claimed && r.claimed !== '0' ? ` · the keeper would claim ${r.claimed} raw of fees first` : ''}`);
  for (const p of r.plan || []) console.log(`    position ${short(p.position)} · NFT ${short(p.nftMint)} (${p.program === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'Token-2022' : 'SPL'}) · ${p.from === p.to ? 'already there' : `${short(p.from)} → ${short(p.to)}`} · liquidity ${p.liquidity} (vested ${p.vested}, permanent ${p.permanentLocked})`);
}
if (dry) console.log('\nnothing sent · add --go to hand them over');
