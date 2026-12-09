// Every pool launched on Ember, as CSV - run on the server:   npm run pools            (writes pools.csv and prints a summary)
//   npm run pools -- --stdout        print the CSV instead of writing a file
//   npm run pools -- --graduated     only coins that migrated to DAMM v2
//   npm run pools -- --curve         only coins still trading on their Dynamic Bonding Curve (not yet graduated)
//   npm run pools -- --configs       just the distinct DBC config keys (what Meteora uses to attribute pools to a partner)
// Columns: created (UTC), name, symbol, mint, dbc_pool, damm_pool, graduated_at, pair, pair_mint, mode, tax_bps, graduate_usd, creator, page, meteora, engine
// 🟣 engine is dbc or dlmm. A DLMM Pro coin's pool is in the dbc_pool column (it is the coin's one pool, before and after graduation); it has no config and no DAMM v2 pool.
import fs from 'node:fs';
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const { listLaunchesAll } = await import('../solana/dbc.mjs');
const args = process.argv.slice(2); const site = (process.env.SITE_URL || process.env.PUBLIC_URL || 'https://embercurve.fun').replace(/\/$/, '');
const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const iso = t => (t ? new Date(Number(t) * 1000).toISOString().slice(0, 19).replace('T', ' ') : '');
let rows = listLaunchesAll().slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
if (args.includes('--graduated')) rows = rows.filter(l => l.dammPool || l.graduatedAt); if (args.includes('--curve')) rows = rows.filter(l => !l.dammPool && !l.graduatedAt);
if (args.includes('--configs')) { const c = new Map(); for (const l of rows) { if (l.engine === 'dlmm') continue; /* 🟣 a DLMM Pro pool has no config: its launches are attributed by the platform wallet (GET /api/solana/configs → dlmm) */ c.set(l.config, (c.get(l.config) || 0) + 1); } for (const [k, n] of [...c.entries()].sort((a, b) => b[1] - a[1])) console.log(`${k}  ${n} pool(s)`); process.exit(0); }
const head = ['created', 'name', 'symbol', 'mint', 'dbc_pool', 'dbc_config', 'damm_pool', 'graduated_at', 'pair', 'pair_mint', 'mode', 'tax_bps', 'graduate_usd', 'creator', 'page', 'meteora', 'engine'];
const lines = rows.map(l => [iso(l.createdAt), l.name, l.symbol, l.mint, l.pool, l.config || '', l.dammPool || '', iso(l.graduatedAt), l.quoteTicker, l.quoteMint, l.mode || 'keep', l.feeBps, l.graduateUsd || '', l.creatorWallet, `${site}/t/${l.mint}`, l.engine === 'dlmm' ? '' : l.dammPool ? `https://app.meteora.ag/damm-v2/${l.dammPool}` : `https://app.meteora.ag/dbc/${l.pool}`, l.engine === 'dlmm' ? 'dlmm' : 'dbc'].map(esc).join(','));
const csv = head.join(',') + '\n' + lines.join('\n') + '\n';
if (args.includes('--stdout')) process.stdout.write(csv); else { fs.writeFileSync('pools.csv', csv); console.log(`pools.csv · ${rows.length} pool(s) · ${rows.filter(l => !l.dammPool && !l.graduatedAt).length} on the curve · ${rows.filter(l => l.dammPool || l.graduatedAt).length} graduated · ${rows.filter(l => l.engine === 'dlmm').length} on DLMM Pro · ${new Set(rows.filter(l => l.engine !== 'dlmm').map(l => l.config)).size} config key(s) · ${new Set(rows.map(l => l.quoteTicker)).size} pair token(s) · ${new Set(rows.map(l => l.creatorWallet)).size} creator(s)`); }
