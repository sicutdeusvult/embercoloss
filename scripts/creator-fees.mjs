#!/usr/bin/env node
// 👑 ui.241 Deployer's ledger: what a creator wallet earns across every coin it launched, and why a coin pays it nothing.
// There are no on-chain creator fees to claim on Ember: the DBC config carries creatorTradingFeePercentage 0, the platform is
// the fee claimer, and the keeper routes the creator's cut (where the module HAS one) to the wallet every round. This tool is
// that truth, per coin: the module, the creator's cut of the side, the pending pot, and every payment the ledger holds.
//   npm run creator:fees -- <WALLET>            the table
//   npm run creator:fees -- <WALLET> --kick     also run the round NOW for each coin that owes the creator something
//   npm run creator:fees -- <WALLET> --kick --dry
// Run it where the books live (the Render shell for prod). --kick reuses coin:kick, so a live server runs the rounds itself.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { execFileSync } from 'node:child_process';
const argv = process.argv.slice(2).filter(a => a !== '--');
const wallet = argv.find(a => !a.startsWith('--')); const kick = argv.includes('--kick'); const dry = argv.includes('--dry');
if (!wallet || wallet.length < 32) { console.log('usage: npm run creator:fees -- <CREATOR WALLET> [--kick] [--dry]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const L = await import('../solana/ledger.mjs');
const fmt = u => `$${Number(u || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const coins = D.listLaunches().filter(l => l.creatorWallet === wallet);
if (!coins.length) { console.log(`no coin on this server was launched by ${wallet}`); process.exit(0); }
/* the creator's share of the MODULE SIDE, the same arithmetic the coin page shows: Keep it 100%, Holder rewards / Bounty what the
 * slider left (100 - holdersBps), Split goes to the split wallets, every "nothing to you" module 0 (the blurb is the contract). */
const cutPct = l => (l.mode === 'keep' ? 100 : (l.mode === 'holders' || l.mode === 'bounty') && l.holdersBps ? 100 - l.holdersBps / 100 : 0);
const why = l => (l.mode === 'split' ? 'forwarded to the split wallets' : l.mode === 'fomo' ? 'pays the FOMO trader' : l.mode === 'xmoney' ? 'pays the X handle' : 'the whole side runs through the module for the holders');
const paidRows = (() => { try { return L.walletEntries(L.walletPayouts(wallet)); } catch { return []; } })();
let totalPaid = 0; const due = [];
console.log(`👑 ${wallet}\n   ${coins.length} coin(s) on this server. No on-chain claim exists for creators (the platform is the DBC fee claimer); everything below is keeper-paid, every round.\n`);
for (const l of coins) {
  const s = (() => { try { return M.modeStats(l.pool, l.mode, l); } catch { return {}; } })();
  const dec = l.quoteDecimals || 9; const pendingQ = Number(s.pendingRaw || 0) / 10 ** dec;
  const pct = cutPct(l); const mine = paidRows.filter(r => r.pool === l.pool && r.unit !== 'base');
  const paidUsd = mine.reduce((a, r) => a + (Number(r.usd || 0) || 0), 0); totalPaid += paidUsd;
  const last = mine[0];
  console.log(`· ${l.symbol} · ${M.MODES[l.mode]?.label || l.mode}${l.retired ? ' · RETIRED' : ''}${l.paused ? ' · PAUSED' : ''}`);
  console.log(`    your cut of the module side: ${pct}%${pct === 0 ? ` (${why(l)})` : ''}`);
  console.log(`    pending this round: ${pendingQ.toFixed(4)} ${l.quoteTicker}${pct > 0 ? ` · yours ≈ ${(pendingQ * pct / 100).toFixed(4)} ${l.quoteTicker}` : ''}`);
  console.log(`    paid to this wallet so far: ${fmt(paidUsd)} over ${mine.length} payment(s)${last ? ` · last ${new Date((last.at || 0) * 1000).toISOString().slice(0, 16)}` : ''}`);
  if (pct > 0 && pendingQ > 0 && !l.retired && !l.paused && !l.custody) due.push(l);
}
console.log(`\n   TOTAL paid to ${wallet.slice(0, 4)}…: ${fmt(totalPaid)} · the full list is /w/${wallet} on the site`);
if (!kick) { if (due.length) console.log(`   ${due.length} coin(s) owe this wallet from their pending pot: add --kick to run their rounds now`); process.exit(0); }
if (!due.length) { console.log('   nothing to kick: no coin with a creator cut has a pending pot'); process.exit(0); }
for (const l of due) {
  console.log(`\n⚡ kicking ${l.symbol}${dry ? ' (dry)' : ''}`);
  try { execFileSync(process.execPath, ['scripts/coin-kick.mjs', l.mint, ...(dry ? ['--dry'] : [])], { stdio: 'inherit' }); }
  catch { console.log(`   ${l.symbol}: kick exited with an error (see above)`); }
}
