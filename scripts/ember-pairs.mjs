// 🔥 $EMBER as a pair token runs on Burn only for every launch from ui.118 on; the pairs launched before keep the module they have.
// Read-only: every coin paired with $EMBER, its recorded module, whether it was launched under the rule (Burn for life) or before it,
// and what the keeper actually runs for it.
//   npm run ember:pairs
//   npm run ember:pairs -- --coin <mint|symbol|pool>
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt } = parseArgs(process.argv, ['coin']); const onlyCoin = String(opt('coin') || '');
const D = await import('../solana/dbc.mjs'); const md = await import('../solana/modes.mjs'); const { pickLaunch } = await import('./pick-launch.mjs');
const launches = D.listLaunches(); const only = onlyCoin ? pickLaunch(onlyCoin, launches) : null;
const rows = launches.filter(l => l.quoteMint === md.EMBER_MINT && !l.hidden && (!only || l.pool === only.pool));
if (!rows.length) { console.log(`no coin is paired with $EMBER${onlyCoin ? ` (${onlyCoin})` : ''}`); process.exit(0); }
const runs = l => { if (D.FEATURED_MINTS.includes(l.mint)) return l.mode || 'keep'; if (l.emberBurn) return 'burn'; return ['burn', 'dip', 'perp', 'deep', 'basket', 'predict'].includes(l.mode) && !(l.mode === 'deep' && D.deepEmberZap()) ? 'holders (paid in $EMBER)' : (l.mode || 'keep'); };
console.log(`${rows.length} coin${rows.length === 1 ? '' : 's'} paired with $EMBER (${md.EMBER_MINT})\n`);
console.log(`${'symbol'.padEnd(10)} ${'recorded'.padEnd(10)} ${'runs as'.padEnd(24)} ${'launched'.padEnd(18)} ${'grad'.padEnd(5)} mint`);
for (const l of rows.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))) console.log(`${String(l.symbol || '').padEnd(10)} ${String(l.mode || 'keep').padEnd(10)} ${runs(l).padEnd(24)} ${(l.emberBurn ? 'under the rule' : 'before the rule').padEnd(18)} ${(l.graduated ? 'yes' : 'no').padEnd(5)} ${l.mint}${l.retired ? '  (retired)' : ''}`);
const era = rows.filter(l => l.emberBurn).length;
console.log(`\n${era} launched under the rule (Burn for life, in-pool buybacks), ${rows.length - era} from before it (unchanged: the module they chose, with the old $EMBER guard).`);
