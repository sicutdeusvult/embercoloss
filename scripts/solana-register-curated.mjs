// Verify + register the curated Solana quote list (solana/curated-quotes.json) against Meteora DBC.
// node scripts/solana-register-curated.mjs [--dry] [--only TICKER,TICKER]
import fs from 'node:fs';
import { loadProjectEnv } from './load-env.mjs';
import { verifyQuoteMint, loadQuoteRegistry, saveQuoteRegistry } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const dry = args.includes('--dry'); const oi = args.indexOf('--only'); const only = oi >= 0 ? new Set(args[oi + 1].split(',').map(x => x.trim().toUpperCase())) : null;
const curated = JSON.parse(fs.readFileSync('solana/curated-quotes.json', 'utf8')).list.filter(c => !only || only.has(c.ticker.toUpperCase()));
const reg = loadQuoteRegistry(); const quotes = reg.file.quotes ||= []; let added = 0, skipped = 0; const sleep = ms => new Promise(r => setTimeout(r, ms));
console.log(`Checking ${curated.length} curated quote(s) against Meteora DBC…\n`);
for (const c of curated) {
  await sleep(250); const label = `${c.ticker.padEnd(8)} ${c.mint}`;
  try {
    let v; try { v = await verifyQuoteMint(c.mint); } catch { await sleep(800); v = await verifyQuoteMint(c.mint); }
    if (!v.ok) { console.log(`  ✗ ${label} · ${v.note}`); skipped++; continue; }
    const row = { mint: c.mint, ticker: c.ticker, name: c.name || v.name || c.ticker, decimals: v.decimals, usdPrice: v.usdPrice, refAt: Math.floor(Date.now() / 1000), tokenProgram: v.tokenProgram, tokenBadge: v.tokenBadge, engine: v.engine, engines: v.engines || [v.engine], icon: c.icon || v.icon || '', group: c.group || 'crypto', provider: c.provider || 'Crypto', enabled: true };
    const i = quotes.findIndex(q => q.mint === c.mint); if (i >= 0) quotes[i] = { ...quotes[i], ...row }; else quotes.push(row); added++;
    console.log(`  ✅ ${label} · ${row.provider} · ${v.decimals} dec · $${v.usdPrice.toFixed(v.usdPrice < 1 ? 4 : 2)} · engines ${(v.engines || [v.engine]).join('+')}`);
  } catch (e) { console.log(`  ✗ ${label} · ${String(e?.message || e).slice(0, 80)}`); skipped++; }
}
if (!dry) { saveQuoteRegistry(reg.file); console.log(`\nRegistry now has ${quotes.length} quote(s) · ${added} curated added/updated · ${skipped} skipped. Next: npm run solana:alt`); } else console.log(`\nDry run: ${added} would be added, ${skipped} skipped.`);
