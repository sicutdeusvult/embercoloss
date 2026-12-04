// 👀 fomode: take EVERY fomode coin off the whole site at once (Ember's "delete": the token stays on-chain, the site forgets it), and stop
// their payouts while the trader directory is being fixed. Dry by default: prints what would happen. Same thing as the admin panel's
// "Remove all fomode coins from the site" at /admin/fomo.
//   npm run fomo:hide-all                       list the fomode coins and what --apply would do
//   npm run fomo:hide-all -- --apply            hide them all + pause their payouts (the pot keeps accumulating; a graduation airdrop waits)
//   npm run fomo:hide-all -- --apply --keep-paying    hide only, the keeper keeps paying the pinned wallets
//   npm run fomo:hide-all -- --undo             bring them all back (unhide, and resume the payouts this command paused)
// Live within 5 s, no restart. Per coin: npm run solana:hide -- <mint> [--unhide].
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { flag } = parseArgs(process.argv, []);
const D = await import('../solana/dbc.mjs'); const F = await import('../solana/fomo.mjs'); const H = await import('../solana/hidden.mjs');
const all = D.listLaunches(); const coins = all.filter(l => l.mode === 'fomo'); const hid = H.hiddenSet(); const undo = flag('undo'); const apply = flag('apply') || undo;
console.log(`👀 ${coins.length} fomode coin${coins.length === 1 ? '' : 's'} on file · ${coins.filter(l => hid.has(l.mint)).length} hidden · ${coins.filter(l => l.paused).length} paused\n`);
for (const l of coins) console.log(`  ${l.symbol.padEnd(10)} ${l.mint} · @${l.fomoHandle} → ${l.fomoWallet}${hid.has(l.mint) ? ' · HIDDEN' : ''}${l.paused ? ' · PAUSED' : ''}${l.graduated ? ' · graduated' : ''}`);
if (!coins.length) process.exit(0);
if (!apply) { console.log(`\ndry run. --apply hides all ${coins.length} from the whole site and pauses their payouts (add --keep-paying to leave the payouts running) · --undo brings them back`); process.exit(0); }
const r = F.hideAllFomoCoins(all, { hide: !undo, pausePayouts: !flag('keep-paying'), setHidden: H.setHidden, by: 'fomo:hide-all' }); D.saveLaunches(all); D.invalidateMarkets?.();
console.log(`\n${undo ? 'brought back' : 'hidden from the whole site'}: ${r.coins.length} coin(s)${r.paused ? ` · payouts paused on ${r.paused}` : ''}${r.resumed ? ` · payouts resumed on ${r.resumed}` : ''} · live within 5 s, no restart`);
for (const c of r.coins) console.log(`  ${c.symbol.padEnd(10)} ${c.mint} · payouts ${c.payouts}`);
process.exit(0);
