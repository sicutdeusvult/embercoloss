// ui.170: move every coin paired with $EMBER under the floor to Burn, for good. Dry by default.
//   npm run ember:burn-force                      what would change (reads the market rows; --snapshot skips the RPC refresh)
//   npm run ember:burn-force -- --go              apply: records switched to Burn and locked (emberBurn), pots folded, market rows refreshed, a ledger note per coin
//   npm run ember:burn-force -- --go --all        every $EMBER pair whatever its market cap
//   npm run ember:burn-force -- --only SYM --go   one coin
//   --max-mcap 10000                              the floor (default SOLANA_EMBER_BURN_FLOOR_USD or 10000)
// Run it where the server's data lives (the Render shell). The keeper picks the new module up on its next tick; the coin page on its next refresh.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const argv = process.argv.slice(2); const go = argv.includes('--go'); const all = argv.includes('--all'); const snapshotOnly = argv.includes('--snapshot'); const val = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const E = await import('../solana/ember-burn.mjs'); const floorUsd = Number(val('--max-mcap', E.EMBER_BURN_FLOOR_USD)); const only = String(val('--only', ''));
console.log(`$EMBER pair policy · floor $${floorUsd.toLocaleString()}${all ? ' (ignored: --all)' : ''}${only ? ` · only ${only}` : ''} · ${go ? 'APPLYING' : 'dry run (add --go)'}`);
const r = await E.forceEmberBurn({ go, floorUsd, all, only, snapshotOnly, log: s => console.log(`  ${s}`) });
const icon = { switched: '🔥', locked: '🔒', already: '·', skip: '–' };
for (const x of r.rows) console.log(`  ${icon[x.action] || '?'} ${String(x.symbol).padEnd(10)} ${x.from.padEnd(8)} cap ${x.mcap == null ? '?' : '$' + Math.round(x.mcap).toLocaleString().padStart(9)}  ${x.action.padEnd(8)} ${x.note}`);
console.log(`\n${r.rows.length} $EMBER pair(s): ${r.switched} switched to Burn, ${r.locked} already Burn now locked, ${r.already} already locked, ${r.skipped} skipped.${go ? '' : ' Nothing written: add --go.'}`);
if (go && (r.switched || r.locked)) console.log('Written. The keeper runs Burn for them from its next tick; coin pages show Burn on their next refresh.');
