// ⛔ Stop coins for good (ui.198): out of EVERY keeper path - no fee claim, no module round, no owed-share settlement, no migration-fee
// withdraw, no airdrop / finisher, no Veil notes, no Conviction / Predict upkeep, no kick, no LaserStream subscription, no trade polling,
// no market-list refresh. Works on graduated coins too (coins:retire refuses those).
//
// NOTHING IS SWEPT. Whatever a stopped coin holds (pots, jackpots, carries, owed shares) stays where it is and stays counted as owed, so the
// treasury sweep never spends it. `--resume` puts the coin back exactly as it was. Applied by the running server's keeper between ticks (~15 s),
// so it can never collide with a round that is paying.
//
//   npm run coins:stop -- GPUCAT,KAST,TRENDS,DOOM            stop these (tickers, mints or pools; an ambiguous ticker is refused - pass the mint)
//   npm run coins:stop -- GPUCAT --hide                      …and also hide them from every public page (solana:hide)
//   npm run coins:stop -- GPUCAT --reason "pool broken"      a note kept on the record
//   npm run coins:stop -- --list                             the stopped coins and what each still holds
//   npm run coins:stop -- GPUCAT --resume [--unhide]         back into the keeper (and the site)
//   npm run coins:stop -- GPUCAT --dry                       show what would happen
//   npm run coins:stop -- GPUCAT --offline                   the server is STOPPED: apply from here
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const has = f => args.includes(f); const opt = f => { const i = args.indexOf(f); return i > -1 ? args[i + 1] : undefined; };
const D = await import('../solana/dbc.mjs'); const K = await import('../solana/keeper.mjs'); const M = await import('../solana/modes.mjs'); const H = await import('../solana/hidden.mjs'); const { pickLaunch } = await import('./pick-launch.mjs');
const all = D.listLaunchesAll(); const st = M.readModeState();
const POTS = ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw', 'owedRaw', 'carryPayRaw'];
const holds = l => { const parts = []; for (const [k, v] of Object.entries(st)) { if (k !== l.pool && !k.startsWith(l.pool + '#')) continue; for (const f of POTS) { try { const raw = BigInt(String(v?.[f] || '0')); if (raw > 0n) parts.push(`${f.replace(/Raw$/, '')} ${Number(raw) / 10 ** (l.quoteDecimals ?? 9)}`); } catch {} } } return parts.length ? `${parts.join(', ')} ${l.quoteTicker || ''} (stays, still owed)` : 'nothing parked'; };

if (has('--list')) { const s = all.filter(l => l.stopped); console.log(`${s.length} stopped coin(s)`); for (const l of s) console.log(`  ${String(l.symbol).padEnd(10)} ${String(l.mode || 'keep').padEnd(8)} since ${new Date(l.stopped.at * 1000).toISOString().slice(0, 16)} · ${l.stopped.reason} · ${holds(l)} · ${l.mint}`); process.exit(0); }

const reason = opt('--reason') || ''; const skip = new Set([reason]);
const ids = args.filter(a => !a.startsWith('--') && !skip.has(a)).flatMap(a => a.split(',')).map(x => x.trim()).filter(Boolean);
if (!ids.length) { console.error('usage: npm run coins:stop -- <coin>[,<coin>…] [--hide] [--reason "…"] [--dry] | --resume [--unhide] | --list'); process.exit(1); }
let coins; try { coins = ids.map(id => pickLaunch(id, all)); } catch (e) { console.error(String(e?.message || e)); process.exit(1); }
const resume = has('--resume'); const pools = [...new Set(coins.map(l => l.pool))];
console.log(`${resume ? 'resume' : 'stop'} ${coins.length} coin(s):`); for (const l of coins) console.log(`  ${String(l.symbol).padEnd(10)} ${String(l.mode || 'keep').padEnd(8)} ${l.dammPool || l.graduatedAt ? 'graduated' : 'on curve '} · ${l.stopped ? 'already stopped' : 'running'} · ${holds(l)} · ${l.mint}`);
if (has('--dry')) { console.log('\n(dry run, nothing changed)'); process.exit(0); }

if (has('--offline')) { const d = K.applyStop(resume ? { resume: pools, by: 'coins:stop' } : { stop: pools, reason, by: 'coins:stop' }); console.log(`\n⚠️  --offline: applied from this process · ${resume ? `resumed: ${d.resumed.join(', ') || 'none'}` : `stopped: ${d.stopped.join(', ') || 'none'}`}`); }
else {
  const file = K.requestKick(resume ? { pay: false, resume: pools, by: 'coins:stop' } : { pay: false, stop: pools, reason, by: 'coins:stop' });
  console.log(`\nasked the server keeper (${file})`); const until = Date.now() + 75_000; while (K.kickRequest() && Date.now() < until) await new Promise(r => setTimeout(r, 1000));
  if (K.kickRequest()) { console.log('⚠️  not taken after 75 s: a long tick is still running (it is taken right after, the request stays valid 1 h), or the server keeper is not running here (then use --offline).'); process.exit(1); }
  console.log(`✅ taken by the server keeper: its log shows "[keeper] ⛔ ${resume ? 'resumed' : 'stopped for good'}: …"`);
}
if (!resume && has('--hide')) { for (const l of coins) H.setHidden(l.mint, true); console.log(`hidden from the site: ${coins.map(l => l.symbol).join(', ')}`); }
if (resume && has('--unhide')) { for (const l of coins) H.setHidden(l.mint, false); console.log(`back on the site: ${coins.map(l => l.symbol).join(', ')}`); }
console.log(resume ? 'the keeper visits them again from the next tick.' : 'the keeper never visits them again. Their money is untouched; `npm run coins:stop -- --list` shows what each still holds.');
