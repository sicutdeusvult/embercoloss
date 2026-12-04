// Run ONLY the treasury sweep, right now (no keeper tick). Sends every booked pile that is free in the wallet to the receiver.
//   npm run treasury:sweep                       module pots, jackpots and escrows are always kept; only free platform piles are sent
//   npm run treasury:sweep -- --min 0             lower the per-pile floor for this run so small piles are swept too (default floor is $25)
//   npm run treasury:sweep -- --dry               show what would be sent
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2);
const minI = args.indexOf('--min'); if (minI >= 0 && args[minI + 1] !== undefined && Number(args[minI + 1]) >= 0) process.env.SOLANA_TREASURY_SWEEP_MIN_USD = String(Number(args[minI + 1])); // read at keeper import, so set it first
const K = await import('../solana/keeper.mjs'); console.log(`receiver ${K.TREASURY.receiver} · floor $${K.TREASURY.minUsd}${args.includes('--dry') ? ' · DRY' : ''}`);
K.setTreasuryNoteSink(console.log); console.log(''); const out = await K.sweepTreasury({ dry: args.includes('--dry'), log: console.log });
console.log(out.length ? `\n${out.length} transfer(s) ${args.includes('--dry') ? 'would be' : ''} sent` : '\nnothing free to send - see the reasons per token in /api/solana/status → treasury.log or npm run treasury:check');
