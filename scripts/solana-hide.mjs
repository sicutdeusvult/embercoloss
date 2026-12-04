// Hide a coin from the whole site (or unhide).   npm run solana:hide -- <mint-or-pool> [--unhide]      npm run solana:hide -- --list
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { listLaunchesAll, invalidateMarkets } from '../solana/dbc.mjs';
import { setHidden, hiddenSet } from '../solana/hidden.mjs';
const args = process.argv.slice(2);
if (args.includes('--list')) { const s = hiddenSet(); console.log(`${s.size} hidden`); for (const m of s) { const l = listLaunchesAll().find(x => x.mint === m || x.pool === m); console.log(`  ${m}${l ? ` · ${l.symbol} (${l.name})` : ''}`); } process.exit(0); }
const key = args.find(a => !a.startsWith('--')); if (!key) { console.error('usage: npm run solana:hide -- <mint-or-pool> [--unhide] | --list'); process.exit(1); }
const l = listLaunchesAll().find(x => x.mint === key || x.pool === key); const mint = l?.mint || key; const list = setHidden(mint, !args.includes('--unhide')); invalidateMarkets();
console.log(`${args.includes('--unhide') ? 'unhidden' : 'hidden'}: ${mint}${l ? ` · ${l.symbol} (${l.name})` : ' (not a known launch - hidden by address anyway)'} · ${list.length} hidden total · live within 5 s, no restart`);
process.exit(0);
