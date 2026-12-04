// All-time stats integrity check (read-only, runs locally on pulled state).   npm run ledger:check
// Verifies: ledger live + archive rows, date range, all-time totals vs a recomputation from every row, wallet-index sums vs
// totals paid, retention caps, and prints the numbers the header / Meteora page derive from.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import fs from 'node:fs'; import path from 'node:path';
import { listPayouts, listPayoutsAll, allTimeTotals, walletEntries, walletSum } from '../solana/ledger.mjs';
import { readJsonSafe } from '../solana/fsutil.mjs';
const f = n => `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`; const d = ts => (ts ? new Date(ts * 1000).toISOString().slice(0, 16).replace('T', ' ') : '-');
const ok = m => console.log(`  ✅ ${m}`), warn = m => console.log(`  ⚠️  ${m}`), bad = m => console.log(`  ❌ ${m}`);
const live = listPayouts(); const all = listPayoutsAll(); const dir = path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')); const archives = fs.readdirSync(dir).filter(x => x.startsWith('solana-payouts-archive-')).length;
console.log('Ledger'); ok(`${live.length.toLocaleString()} live rows + ${(all.length - live.length).toLocaleString()} archived in ${archives} file(s) = ${all.length.toLocaleString()} total`);
const ats = all.map(r => r.at).filter(Boolean); const oldest = Math.min(...ats), newest = Math.max(...ats); ok(`rows span ${d(oldest)} → ${d(newest)} (${((newest - oldest) / 86400).toFixed(1)} days)`);
if (live.length >= 19000 && !archives) warn('live ledger near the 20,000-row cap; on this release the oldest half is archived instead of dropped');
const T = allTimeTotals(); console.log('\nAll-time totals (what the header and Meteora page show)');
ok(`since ${d(T.since)} · collected ${f(T.all.claimedUsd)} · paid out ${f(T.all.paidUsd)} (${((T.all.paidUsd / (T.all.claimedUsd || 1)) * 100).toFixed(0)}%) · holder payouts ${T.all.recipients?.toLocaleString()} · winners ${T.all.winners?.toLocaleString()}`);
if (T.since > oldest) bad(`totals start ${d(T.since)} but the ledger has rows back to ${d(oldest)} - run 'npm run totals:rebuild' to fold them in`); else if (oldest > T.since) warn(`ledger's oldest row is ${d(oldest)}; anything before that was lost to the old 20,000-row cap - totals from ${d(T.since)} are cumulative and remain correct, but history before ${d(oldest)} can't be audited row by row`);
// recompute from every row
const re = { claimed: 0, paid: 0 }; for (const r of all) { const usd = Number(r.quoteUsd || 0); if (r.kind === 'claim') re.claimed += Number(r.claimed || 0) * usd; else if (r.kind !== 'wheel' && r.kind !== 'note') { const q = Number(r.paidQuote ?? r.amount ?? 0); re.paid += r.kind === 'holders' && r.payInQuote === false && r.sol ? Number(r.sol) * Number(r.solUsd || 0) : q * usd + (r.kind === 'airdrop' ? Number(r.baseAmount || 0) * Number(r.baseUsd || 0) : 0); } }
const dc = re.claimed / (T.all.claimedUsd || 1), dp = re.paid / (T.all.paidUsd || 1);
(Math.abs(dc - 1) < 0.02 ? ok : warn)(`recomputed from rows: collected ${f(re.claimed)} (${(dc * 100).toFixed(1)}% of totals) · paid ${f(re.paid)} (${(dp * 100).toFixed(1)}%)${Math.abs(dc - 1) >= 0.02 ? ' - totals include history the rows no longer have, or rows were repriced' : ''}`);
// wallet index vs totals
const wf = path.resolve(process.env.SOLANA_WALLET_PAYOUTS_FILE || path.join(dir, 'solana-wallet-payouts.json')); const W = readJsonSafe(wf, {}); let wUsd = 0, wN = 0, capped = 0; for (const rec of Object.values(W)) { const s = walletSum(rec); wUsd += s.usd; wN += s.n; if (walletEntries(rec).length >= 60 && Array.isArray(rec)) capped++; }
console.log('\nWallet index (Did I get paid?)'); ok(`${Object.keys(W).length.toLocaleString()} wallets · ${wN.toLocaleString()} payouts · ${f(wUsd)} received`);
if (capped) warn(`${capped} wallet(s) sit at the old 60-entry cap - their per-wallet "all time" was under-reported until this release; sums are now cumulative going forward`);
const ratio = wUsd / (T.all.paidUsd || 1); (ratio > 0.7 && ratio < 1.3 ? ok : warn)(`wallet index covers ${(ratio * 100).toFixed(0)}% of totals paid (creator payouts and burns are not per-wallet, so < 100% is expected)`);
console.log('\nSmoke: what the UI shows');
ok(`header "collected all time" = ${f(T.all.claimedUsd)} · fee flow creators' side = ${f(T.all.claimedUsd * 0.8)} · paid by modules = ${f(T.all.paidUsd)}`);
process.exit(0);
