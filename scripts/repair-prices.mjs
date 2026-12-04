// Repair USD figures written while a pair token's price feed was wrong. Re-prices every ledger row and wallet-index row whose
// stamped quote price is >8× off the router price, rebuilds all-time totals, and drops the market/vault snapshots so they
// recompute. Safe to re-run.   npm run repair-prices
import fs from 'node:fs'; import path from 'node:path';
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const dbc = await import('../solana/dbc.mjs'); const L = await import('../solana/ledger.mjs');
const rows = L.listPayouts(); const mints = [...new Set(rows.map(r => r.quoteMint).filter(Boolean))]; const sane = new Map();
console.log(`Repricing ${mints.length} pair token(s) via the Jupiter router…`);
for (const m of mints) { const dec = dbc.loadQuoteRegistry().quotes.find(q => q.mint === m)?.decimals ?? (m === dbc.SOL_MINT_ADDRESS ? 9 : 6); const p = await dbc.routerUsdPrice(m, dec).catch(() => 0); sane.set(m, p); console.log(`  ${m.slice(0, 6)}… → $${p}`); }
const solUsd = sane.get(dbc.SOL_MINT_ADDRESS) || await dbc.routerUsdPrice(dbc.SOL_MINT_ADDRESS, 9);
const off = (a, b) => a > 0 && b > 0 && (a / b > 8 || b / a > 8);
let fixed = 0; const repaired = rows.map(r => { const p = sane.get(r.quoteMint); if (!(p > 0)) return r; if (!r.quoteUsd || off(Number(r.quoteUsd), p)) { fixed++; return { ...r, quoteUsd: p, repaired: true }; } return r; });
L.rewritePayouts(repaired); console.log(`ledger: ${fixed} row(s) re-priced`);
let wfixed = 0; const pools = new Map(); for (const r of rows) pools.set(r.pool, r.quoteMint);
L.rewriteWallets(map => { for (const [w, list] of Object.entries(map)) map[w] = list.map(x => { const p = x.unit === 'sol' ? solUsd : sane.get(pools.get(x.pool)); if (!(p > 0)) return x; const want = Number(x.amount) * p; if (!x.usd || off(Number(x.usd), want)) { wfixed++; return { ...x, usd: want }; } return x; }); return map; });
console.log(`wallet index: ${wfixed} row(s) re-priced`);
const before = L.allTimeTotals(); console.log(`totals before: fees $${before.all.claimedUsd.toFixed(0)} · paid $${before.all.paidUsd.toFixed(0)}`);
const T = L.backfillTotals(m => sane.get(m) || 0, { force: true }); console.log(`totals rebuilt: fees $${T.all.claimedUsd.toFixed(0)} · paid $${T.all.paidUsd.toFixed(0)}${T.all.paidUsd > T.all.claimedUsd * 1.05 ? '  ⚠️ paid > collected - some rows still mispriced' : ''}`);
const dataDir = path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json'));
for (const f of ['solana-markets-snapshot.json', 'solana-vault-snapshot.json', 'solana-meteora-stats.json']) { const p = path.join(dataDir, f); if (fs.existsSync(p)) { fs.unlinkSync(p); console.log(`dropped ${f} (recomputes on restart)`); } }
console.log('Done. The running server picks the repaired files up automatically (no restart needed on release ≥ 1.3.1).');
