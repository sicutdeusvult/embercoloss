// Re-register a coin whose launch record went missing (e.g. written by one server process and overwritten by another).
//   node scripts/solana-recover-launch.mjs <pool-address> [--creator <wallet>]
// Reads the DBC pool + config from chain, rebuilds the launch row (mode defaults to `keep` unless --mode given) and appends it.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey } from '@solana/web3.js';
import { dbcClient, listLaunches, saveLaunches, loadQuoteRegistry, solanaConnection, jupiterToken } from '../solana/dbc.mjs';
const args = process.argv.slice(2); const poolStr = args[0]; const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
if (!poolStr) { console.error('usage: node scripts/solana-recover-launch.mjs <pool> [--mode holders|keep|lotto|burn|dip|bounty|split] [--holders 10000]'); process.exit(1); }
const c = dbcClient(); const pool = new PublicKey(poolStr); const st = await c.state.getPool(pool); const ps = st?.poolState || st; if (!ps) { console.error('pool not found on chain'); process.exit(1); }
if (listLaunches().some(l => l.pool === poolStr)) { console.log('already registered'); process.exit(0); }
const cfgKey = new PublicKey(ps.config); const cfg = await c.state.getPoolConfig(cfgKey); const cs = cfg?.poolConfig || cfg;
const quoteMint = cs.quoteMint.toBase58(); const q = loadQuoteRegistry().quotes.find(x => x.mint === quoteMint); if (!q) { console.error(`quote ${quoteMint} is not in the registry - register it first`); process.exit(1); }
const mint = ps.baseMint.toBase58(); const meta = await jupiterToken(mint).catch(() => null); const feeBps = Math.round(Number(cs.poolFees.baseFee.cliffFeeNumerator.toString()) / 1e5);
const info = await solanaConnection().getAccountInfo(pool); const created = Math.floor(Date.now() / 1000);
const row = { engine: 'dbc', pool: poolStr, config: cfgKey.toBase58(), mint, name: val('--name', meta?.name || 'Recovered'), symbol: val('--symbol', meta?.symbol || mint.slice(0, 5)), uri: meta?.uri || '', image: meta?.icon || meta?.logoURI || '', description: '', links: {}, creatorWallet: val('--creator', ps.creator.toBase58()), quoteMint, quoteTicker: q.ticker, quoteDecimals: q.decimals, quoteProgram: q.tokenProgram, feeBps, graduateUsd: Number(val('--grad', 35000)), mode: val('--mode', 'keep'), holdersBps: Number(val('--holders', 10000)), payInQuote: true, dipPct: 25, splits: [], createdAt: Number(val('--created', created)), signature: '', recovered: true };
saveLaunches([row, ...listLaunches()]); console.log(`re-registered ${row.symbol} · pool ${poolStr} · pair ${q.ticker} · mode ${row.mode} · fee ${feeBps} bps`); console.log('restart not needed; the market snapshot picks it up within 15 s. Adjust --mode/--holders/--name/--symbol if the defaults are wrong.'); process.exit(0);
