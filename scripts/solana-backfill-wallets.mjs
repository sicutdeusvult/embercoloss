// One-off: rebuild the per-wallet payout index from the main ledger (creator payouts + lotto winners). Safe to re-run.
// node scripts/solana-backfill-wallets.mjs
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const L = await import('../solana/ledger.mjs');
const rows = L.listPayouts(); const add = [];
const seen = new Map(); const key = (w, r) => `${r.at}:${r.pool}:${Number(r.amount || 0).toFixed(9)}`;
const have = w => { if (!seen.has(w)) seen.set(w, new Set(L.walletEntries(L.walletPayouts(w)).map(x => `${x.at}:${x.pool}:${Number(x.amount || 0).toFixed(9)}`))); return seen.get(w); };
for (const r of [...rows].reverse()) {
  if (r.kind === 'payout' && r.creator && Number(r.amount) > 0 && !have(r.creator).has(key(r.creator, r))) { add.push({ wallet: r.creator, amount: Number(r.amount), unit: 'quote', kind: 'payout', pool: r.pool, symbol: r.symbol, quoteTicker: r.quoteTicker, signature: r.signature || '', at: r.at, ...(r.note ? { note: 'kept in place' } : {}) }); have(r.creator).add(key(r.creator, r)); }
  if (r.kind === 'lotto') for (const w of r.winners || []) { const amt = Number(w.amount ?? w.sol ?? 0); const k = `${r.at}:${r.pool}:${amt.toFixed(9)}`; if (amt > 0 && !have(w.wallet).has(k)) { add.push({ wallet: w.wallet, amount: amt, unit: r.payInQuote === false ? 'sol' : 'quote', kind: 'lotto', round: r.round, pool: r.pool, symbol: r.symbol, quoteTicker: r.payInQuote === false ? 'SOL' : r.quoteTicker, signature: w.signature || r.signature || '', at: r.at }); have(w.wallet).add(k); } }
}
L.recordWalletPayouts(add); console.log(`backfilled ${add.length} wallet payout row(s) from ${rows.length} ledger entries`);
