// Run the fee keeper once (cron / Render cron job) or loop with --loop. node scripts/solana-keeper.mjs [--dry] [--loop] [--pool <pool-or-mint>]
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const { runKeeperOnce, startKeeper, KEEPER_INTERVAL_MS } = await import('../solana/keeper.mjs');
const args = process.argv.slice(2);
if (args.includes('--loop')) { console.log(`keeper loop every ${KEEPER_INTERVAL_MS / 60_000} min`); startKeeper(); await new Promise(() => {}); }
else { const only = args.includes('--pool') ? args[args.indexOf('--pool') + 1] : ''; const out = await runKeeperOnce({ dry: args.includes('--dry'), only }); console.log(`\n${out.length} pool(s) processed${args.includes('--dry') ? ' (dry)' : ''}`); }
