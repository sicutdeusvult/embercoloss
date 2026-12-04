// LP Farm: show the liquidity providers of a graduated coin's DAMM v2 pool and what a round would pay each of them.
//   npm run lp:check -- <pool-or-mint>
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { listLaunches } from '../solana/dbc.mjs';
import { dammLiquidityProviders, dammPool } from '../solana/damm.mjs';
import { readModeState } from '../solana/modes.mjs';
const key = process.argv[2]; const l = listLaunches().find(x => x.pool === key || x.mint === key); if (!l) { console.error('usage: npm run lp:check -- <pool-or-mint>'); process.exit(1); }
const p = await dammPool(l); if (!p) { console.log(`${l.symbol}: still on the curve - LP Farm pays holders until graduation.`); process.exit(0); }
const { lps, totalLiquidity } = await dammLiquidityProviders(l); const pending = Number(readModeState()[l.pool]?.pendingRaw || 0) / 10 ** (l.quoteDecimals || 9);
console.log(`${l.symbol} · DAMM v2 pool ${p.pool} · mode ${l.mode} · ${lps.length} outside LP(s) · pending ${pending.toFixed(4)} ${l.quoteTicker}\n`);
if (!lps.length) console.log('  no outside liquidity yet - rounds fall back to holders until someone adds liquidity on Meteora');
for (const x of lps.sort((a, b) => (b.liquidity > a.liquidity ? 1 : -1))) console.log(`  ${x.owner}  ${(Number(x.liquidity * 10000n / totalLiquidity) / 100).toFixed(2)}%  → ${(pending * Number(x.liquidity * 10000n / totalLiquidity) / 10000).toFixed(4)} ${l.quoteTicker} of the pending round`);
console.log(`\nAdd liquidity: https://app.meteora.ag/dammv2/${p.pool}`);
process.exit(0);
