// Send claims made on THIS machine (solana:claim-dbc) to the production server so its keeper routes the 80%.
//   SOLANA_ADMIN_TOKEN=… node scripts/push-claims.mjs https://embercurve.fun [--since <unix>]
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { listPayouts } from '../solana/ledger.mjs';
const base = (process.argv[2] || '').replace(/\/+$/, ''); const token = String(process.env.SOLANA_ADMIN_TOKEN || '').trim(); const since = Number(process.argv.includes('--since') ? process.argv[process.argv.indexOf('--since') + 1] : 0);
if (!base || !token) { console.error('usage: SOLANA_ADMIN_TOKEN=… node scripts/push-claims.mjs https://your-site'); process.exit(1); }
const claims = listPayouts().filter(r => r.kind === 'claim' && r.source === 'manual-dbc' && r.at >= since).map(r => ({ pool: r.pool, symbol: r.symbol, mode: r.mode, quoteMint: r.quoteMint, quoteTicker: r.quoteTicker, quoteUsd: r.quoteUsd, claimed: r.claimed, amount: 0, signature: r.signature, at: r.at }));
console.log(`pushing ${claims.length} local claim(s) to ${base}…`);
const r = await fetch(`${base}/api/solana/admin/import-claims`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': token }, body: JSON.stringify({ claims }) }); const j = await r.json().catch(() => ({}));
if (!r.ok) { console.error(`failed: HTTP ${r.status} ${JSON.stringify(j)}`); process.exit(1); }
console.log(`  added ${j.added} · already known ${j.duplicates} · parked ≈ $${Number(j.parkedUsd || 0).toFixed(2)} of creator side for the keeper to route at the next slot`);
process.exit(0);
