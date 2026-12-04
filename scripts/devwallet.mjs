// Dev-wallet tracker, by hand - run in the Render shell to see what the keeper sees:
//   npm run devwallet            → one refresh pass (EMBER_DEV_WALLET_BATCH transactions per token account), then the totals
//   npm run devwallet -- --all   → keep passing until the whole history is loaded
//   npm run devwallet -- --reset → forget everything on disk and start over (e.g. after changing EMBER_DEV_WALLET)
import fs from 'node:fs';
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); process.env.EMBER_DEV_WALLET_BATCH ||= '200'; process.env.EMBER_DEV_WALLET_CONCURRENCY ||= '8'; const DW = await import('../solana/devwallet.mjs');
if (args.includes('--reset')) { try { fs.rmSync(process.env.EMBER_DEV_WALLET_FILE || '.data/solana-devwallet.json', { force: true }); } catch {} console.log('reset'); }
console.log(`wallet ${DW.DEV.wallet} · mint ${DW.DEV.mint} · batch ${DW.DEV.batch}`);
if (args.includes('--reset')) { try { fs.rmSync('.data/solana-devwallet.json', { force: true }); } catch {} }
let s; let passes = 0; do { s = await DW.refreshDevWallet({ log: console.log }); passes++; if (s.lastError) { console.log(`⚠️  ${s.lastError}`); break; } console.log(`pass ${passes}: ${s.txs} movement(s) on record${s.backfilled ? ' · history complete' : ' · still backfilling'}`); } while (args.includes('--all') && !s.backfilled && passes < 200);
console.log(`\ntoken accounts: ${(s.accounts || []).join(', ') || '(none found)'}`);
console.log(`bought ${Math.round(s.bought).toLocaleString()} EMBER (≈ $${Math.round(s.boughtUsd).toLocaleString()}) · sold ${Math.round(s.sold).toLocaleString()} · burned ${Math.round(s.burned).toLocaleString()} · in ${Math.round(s.transferredIn).toLocaleString()} · out ${Math.round(s.transferredOut).toLocaleString()} · holding ${Math.round(s.balance).toLocaleString()}`);
for (const e of s.entries.slice(0, 15)) console.log(`  ${new Date(e.at * 1000).toISOString().slice(0, 16)}  ${e.kind.padEnd(5)} ${Math.round(e.amount).toLocaleString().padStart(12)} EMBER${e.usd ? `  ≈ $${e.usd.toFixed(2)}` : ''}  ${e.sig.slice(0, 12)}…`);
