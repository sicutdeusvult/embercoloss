// How much did Ember pay to Meteora's pool authorities by mistake, and on which coins? (ui.70) Read-only: it changes nothing.
// The DBC pool authority (FhVo3mq…UwuGpH2hmHLuM) owns every bonding-curve pool's base vault, so on a coin still on its curve it is
// the biggest "holder". For months the exclusion list carried a mistyped version of that address, so every holder-type round on a
// curve-phase coin paid the vault its pro-rata share in SOL (money sent to a program PDA nobody can move). The per-wallet ledger
// recorded each of those payments like any other, under the authority's address, so the whole history is here, offline.
//   npm run leak:report                 totals by coin and kind, first and last payment, the newest signatures
//   npm run leak:report -- --json out.json     also write every row to a file
//   npm run leak:report -- --wallet <address>  audit another address the same way
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt } = parseArgs(process.argv, ['json', 'wallet']);
const A = await import('../solana/authorities.mjs'); const L = await import('../solana/ledger.mjs');
const targets = opt('wallet') ? [String(opt('wallet'))] : [A.DBC_POOL_AUTHORITY, A.DAMM_V2_POOL_AUTHORITY];
const fmt = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 4 }); const day = t => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
// The ledger keeps the last 100 rows per wallet but a RUNNING SUM that is never trimmed (n, usd, byKind, byCoin): the totals come
// from the sum, the rows only give the newest signatures. (The first version of this report summed the 100 rows: a floor, not the total.)
let grand = 0, grandN = 0; const all = [];
for (const w of targets) {
  const rec = L.walletPayouts(w); const list = L.walletEntries(rec); const sum = L.walletSum(rec);
  console.log(`\n${w}${w === A.DBC_POOL_AUTHORITY ? ' · DBC pool authority (curve vaults)' : w === A.DAMM_V2_POOL_AUTHORITY ? ' · DAMM v2 pool authority (graduated vaults)' : ''}: ${sum.n || 0} payment(s) recorded all-time (${list.length} row(s) kept, the ledger keeps the last 100)`);
  if (!sum.n) continue;
  const coins = Object.entries(sum.byCoin || {}); let lastAt = 0; for (const [, c] of coins) lastAt = Math.max(lastAt, Number(c.lastAt || 0)); const oldestKept = list.length ? Math.min(...list.map(r => Number(r.at || 0))) : 0;
  for (const r of list) all.push({ to: w, ...r });
  grand += Number(sum.usd || 0); grandN += Number(sum.n || 0);
  console.log(`  total ≈ $${fmt(sum.usd || 0)} across ${coins.length} coin(s) · last payment ${day(lastAt)} UTC · oldest row still kept ${oldestKept ? day(oldestKept) + ' UTC' : '-'} (earlier payments are in the total, not in the rows)`);
  console.log(`  by kind: ${Object.entries(sum.byKind || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} $${fmt(v)}`).join(' · ')}`);
  console.log(`  by coin (top 30 of ${coins.length}, all-time):`);
  for (const [pool, c] of coins.sort((a, b) => Number(b[1].usd || 0) - Number(a[1].usd || 0)).slice(0, 30)) console.log(`    ${`${c.symbol || '?'} · ${pool}`.padEnd(60)} ${String(c.n).padStart(5)} payments · $${fmt(c.usd || 0).padStart(10)} · ${fmt(c.amount || 0)} ${c.quoteTicker || ''} · last ${day(c.lastAt || 0)} · ${Object.entries(c.kinds || {}).map(([k, n]) => `${k}×${n}`).join(' ')}`);
  console.log(`  newest signatures:`); for (const r of list.slice(0, 8)) console.log(`    ${day(r.at)} ${r.symbol || '?'} ${r.kind} ${fmt(r.amount)} ${r.unit === 'quote' ? (r.quoteTicker || '') : r.unit} ${r.signature ? `https://solscan.io/tx/${r.signature}` : '(no signature)'}`);
}
console.log(`\nGRAND TOTAL ≈ $${fmt(grand)} in ${grandN} payment(s) to program authorities (ledger USD at the time of each payment; the on-chain amounts are in the by-coin lines).`);
console.log('These lamports sit on a program-derived address; no Ember key can move them. Meteora could only return them with a program change: ask them with this report, and do not expect it.');
if (opt('json')) { const fs = await import('node:fs'); fs.writeFileSync(String(opt('json')), JSON.stringify(all, null, 1)); console.log(`rows written to ${opt('json')}`); }
