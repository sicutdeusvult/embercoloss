// Where did a token go? Walks the keeper wallet's OUTFLOWS of one mint (via Helius Enhanced Transactions) and attributes each to
// what Ember's own records say it was: a module payout, a treasury sweep, a swap (buyback / pay-in-token), a burn -
// or "unknown", which is the list worth reading.
//   npm run treasury:where -- <mint|ticker>            last 3 days
//   npm run treasury:where -- <mint|ticker> --days 7
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const id = args[0]; const days = Number((args[args.indexOf('--days') + 1]) || 0) || 3; if (!id) { console.log('usage: npm run treasury:where -- <mint|ticker> [--days 3]'); process.exit(1); }
const key = String(process.env.HELIUS_API_KEY || '').trim() || (() => { for (const u of [String(process.env.SOLANA_RPC_URL || ''), ...String(process.env.SOLANA_RPC_URLS || '').split(',').map(x => x.split('|')[0])]) { try { if (/helius/i.test(u)) return new URL(u.trim()).searchParams.get('api-key') || ''; } catch {} } return ''; })();
if (!key) { console.log('needs HELIUS_API_KEY (Enhanced Transactions)'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const L = await import('../solana/ledger.mjs');
const reg = D.loadQuoteRegistry().quotes; const q = reg.find(x => x.mint === id || x.ticker.toLowerCase() === id.toLowerCase()); const mint = q?.mint || id; const ticker = q?.ticker || id.slice(0, 6); const dec = q?.decimals ?? 6;
const wallet = D.platformPubkey().toBase58(); const since = Math.floor(Date.now() / 1000) - days * 86400;
// who is who, from our own records
const payoutTo = new Map(); for (const r of L.listPayoutsAll()) { if (r.at < since - 3600) continue; if (r.signature) payoutTo.set(r.signature, r); }
const receivers = new Set([String(process.env.SOLANA_PLATFORM_RECEIVER || ''), 'Fg5Fs1Bn1bXAKZDM6FiDM2iLEvtzvA9rY7eMMhwjBM1z', 'GMGR4op7Vb5q1uQsxmeCnz6qCSJ2CvPvfhK8uR3ikFhJ'].filter(Boolean));
const rows = []; let before = '';
for (let page = 0; page < 60; page++) {
  const u = new URL(`https://api.helius.xyz/v0/addresses/${wallet}/transactions`); u.searchParams.set('api-key', key); u.searchParams.set('limit', '100'); if (before) u.searchParams.set('before', before);
  const r = await fetch(u); if (!r.ok) { console.log(`helius ${r.status}`); break; } const list = await r.json(); if (!Array.isArray(list) || !list.length) break;
  for (const tx of list) { if (tx.timestamp < since) { page = 999; break; } for (const t of (tx.tokenTransfers || [])) { if (t.mint !== mint || t.fromUserAccount !== wallet) continue; rows.push({ sig: tx.signature, at: tx.timestamp, to: t.toUserAccount, amount: Number(t.tokenAmount || 0), type: tx.type, source: tx.source }); } }
  before = list[list.length - 1].signature;
}
const classify = x => { const p = payoutTo.get(x.sig); if (p) return p.kind === 'treasury' ? 'treasury sweep' : p.kind === 'xclaim' ? 'X fee claim' : p.kind === 'burn' ? 'burn' : `payout · ${p.kind} · ${p.symbol}`; if (receivers.has(x.to)) return 'treasury sweep'; if (x.type === 'SWAP' || /JUPITER|RAYDIUM|METEORA/i.test(x.source || '')) return 'swap (buyback / pay-in-token / dust)'; if (/BURN/i.test(x.type || '')) return 'burn'; return 'unknown'; };
const byClass = {}; const unknown = [];
for (const x of rows) { const c = classify(x); byClass[c] = (byClass[c] || 0) + x.amount; if (c === 'unknown') unknown.push(x); }
const total = rows.reduce((a, x) => a + x.amount, 0);
console.log(`${ticker} left the keeper wallet in the last ${days} day(s): ${total.toLocaleString(undefined, { maximumFractionDigits: 4 })} across ${rows.length} transfer(s)\n`);
for (const [c, v] of Object.entries(byClass).sort((a, b) => b[1] - a[1])) console.log(`  ${c.padEnd(40)} ${v.toLocaleString(undefined, { maximumFractionDigits: 4 })}`);
if (unknown.length) { console.log(`\nunknown (${unknown.length}) - newest first:`); for (const x of unknown.sort((a, b) => b.at - a.at).slice(0, 25)) console.log(`  ${new Date(x.at * 1000).toISOString().slice(0, 16)}  ${x.amount.toLocaleString(undefined, { maximumFractionDigits: 4 }).padStart(14)} → ${x.to}  ${x.type}/${x.source}  https://solscan.io/tx/${x.sig}`); }
