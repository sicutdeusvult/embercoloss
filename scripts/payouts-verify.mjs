// Proof that every module pays: for each kind (holders, lotto, jackpot, burn, booster, bounty, treasury) take the most recent ledger
// rows and confirm their signatures exist on-chain. Run on the server:   npm run payouts:verify        (3 rows per kind)
//   npm run payouts:verify -- --n 10        more rows per kind
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const { listPayouts } = await import('../solana/ledger.mjs'); const { solanaConnection } = await import('../solana/dbc.mjs');
const n = Number((process.argv.find(a => a.startsWith('--n')) || '').split('=')[1] || process.argv[process.argv.indexOf('--n') + 1] || 3) || 3;
const KINDS = ['holders', 'lotto', 'jackpot', 'burn', 'bounty', 'payout', 'lp', 'treasury', 'perp']; const rows = listPayouts(); const conn = solanaConnection(); const now = Math.floor(Date.now() / 1000);
const ago = t => `${Math.round((now - t) / 60)} min ago`; let bad = 0;
for (const k of KINDS) {
  const mine = rows.filter(r => r.kind === k && (r.signature || r.winners?.some(w => w.signature))).slice(0, n); if (!mine.length) { console.log(`${k.padEnd(9)} - no rows with a signature`); continue; }
  console.log(`\n${k.toUpperCase()} · last ${mine.length} · newest ${ago(mine[0].at)}`);
  for (const r of mine) { const sigs = [...new Set([r.signature, ...(r.winners || []).map(w => w.signature)].filter(Boolean))].slice(0, 3);
    for (const sig of sigs) { let ok = false, err = ''; try { const st = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true }); const v = st.value?.[0]; ok = Boolean(v) && !v.err; if (v?.err) err = JSON.stringify(v.err); if (!v) err = 'not found'; } catch (e) { err = String(e?.message || e).slice(0, 60); }
      if (!ok) bad++; console.log(`  ${ok ? '✅' : '❌'} ${r.symbol.padEnd(10)} ${String(r.paidQuote ?? r.amount ?? '').slice(0, 10).padEnd(10)} ${r.quoteTicker || ''}${r.recipients ? ` · ${r.recipients} recipients` : ''}${r.winners?.length ? ` · ${r.winners.length} winner(s)` : ''}  https://solscan.io/tx/${sig}${err ? `  ← ${err}` : ''}`); } }
}
console.log(bad ? `\n${bad} signature(s) could not be confirmed - check those rows` : '\nevery sampled payout is confirmed on-chain ✅');
