// Migrate stuck curves to DAMM v2.   npm run solana:migrate            → list curves that are complete but not migrated
//                                     npm run solana:migrate -- --all   → migrate them (platform wallet pays ~0.05 SOL each)
//                                     npm run solana:migrate -- --pool <pool-or-mint> [--dry]
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { listLaunches } from '../solana/dbc.mjs';
import { stuckPools, migratePool } from '../solana/migrate.mjs';
const args = process.argv.slice(2); const dry = args.includes('--dry'); const key = args.includes('--pool') ? args[args.indexOf('--pool') + 1] : '';
if (key) { const l = listLaunches().find(x => x.pool === key || x.mint === key); if (!l) { console.error('not an Ember launch'); process.exit(1); } const r = await migratePool(l, { dry, log: console.log }); console.log(`${l.symbol}: ${r.steps.join(' → ')}${r.signature ? ` · ${r.signature}` : dry ? ' (dry)' : ''}`); process.exit(0); }
const list = await stuckPools({ olderThanSec: 0, all: true }); console.log(`${list.length} curve(s) complete but not migrated\n`); // manual run scans EVERY curve, not just the active ones the keeper gates to
for (const { l, st, progress, since } of list) console.log(`  ${l.symbol.padEnd(10)} pool ${l.pool} · progress ${progress} · reserve ${(Number(st.quoteReserve) / 10 ** (l.quoteDecimals || 9)).toFixed(2)} / ${(Number(st.migrationThreshold) / 10 ** (l.quoteDecimals || 9)).toFixed(2)} ${l.quoteTicker} · complete for ${Math.round((Date.now() / 1000 - since) / 60)} min`);
if (args.includes('--all')) { for (const { l } of list) { try { const r = await migratePool(l, { dry, log: console.log }); console.log(`  → ${l.symbol}: ${r.steps.join(' → ')}${r.signature ? ` · ${r.signature}` : ''}`); } catch (e) { console.log(`  ✗ ${l.symbol}: ${String(e?.message || e).slice(0, 160)}`); } } }
else if (list.length) console.log('\nadd --all to migrate them now (or --pool <pool>); the keeper also does this automatically for curves stuck > 2 min.');
process.exit(0);
