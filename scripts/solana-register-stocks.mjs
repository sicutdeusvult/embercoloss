// Register tokenized stocks (incremental: already-registered mints only get a price refresh; new ones are verified in batches of 100 - seconds, not minutes; --refresh re-verifies everything) from Jupiter's stocks directory as Solana quotes. Pages datapi.jup.ag (50 per page), verifies
// every mint on-chain (program, decimals, Meteora token badge for Token-2022), drops anything DBC can't use, keeps logos.
// node scripts/solana-register-stocks.mjs [--pages 3] [--all] [--dry]     (default 3 pages = top 150 by 24h volume; --all walks every page)
import fs from 'node:fs';
import { loadProjectEnv } from './load-env.mjs';
import { verifyQuoteMint, loadQuoteRegistry, saveQuoteRegistry } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const dry = args.includes('--dry'); const all = args.includes('--all'); const pi = args.indexOf('--pages'); const pages = all ? 100 : pi >= 0 ? Number(args[pi + 1]) : 3;
const providerOf = a => { const tags = (a.tags || []).map(String); const n = String(a.name || ''); if (tags.includes('xstocks') || /xStock/i.test(n)) return 'xStocks'; if (/Ondo Tokenized/i.test(n) || /ondo$/.test(a.id)) return 'Ondo'; if (/PreStocks/i.test(n) || /^Pre/.test(a.id)) return 'PreStocks'; if (/Backpack Securities/i.test(n)) return 'Backpack'; if (tags.includes('shift') || /^Shift /i.test(n)) return 'Shift'; if (/^T-/.test(n)) return 'Trado'; return 'Other'; };
const assets = []; let offset = 0, total = Infinity;
for (let p = 0; p < pages && offset < total; p++) {
  const url = `https://datapi.jup.ag/v2/assets/stocks/24h?sortBy=volume&sortDir=desc&offset=${offset}&includeOndoStatus=true`;
  const body = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' } }).then(r => r.json()).catch(() => null);
  const list = body?.assets || []; total = Number(body?.total || total); if (!list.length) break; assets.push(...list); offset = Number(body?.next ?? offset + list.length);
  console.log(`page ${p + 1}: ${list.length} assets (total ${total})`);
}
console.log(`\nVerifying ${assets.length} stock tokens on-chain…\n`);
const reg = loadQuoteRegistry(); const quotes = reg.file.quotes ||= []; let added = 0, skipped = 0, kept = 0;
const refresh = args.includes('--refresh'); const known = new Map(quotes.map(q => [q.mint, q]));
// 1) already registered → just refresh the reference price from the directory (no RPC); use --refresh to re-verify on-chain
// 2) new mints → verified in BATCHES: one getMultipleAccountsInfo per 100 mints (program + decimals), one per 100 token-badge PDAs
const todo = [];
for (const a of assets) { const mint = a.id; const label = `${String(a.symbol || '?').padEnd(10)} ${mint}`;
  if (!a.symbol || !(Number(a.usdPrice) > 0)) { skipped++; continue; }
  const have = known.get(mint); if (have && !refresh) { have.usdPrice = Number(a.usdPrice); have.refAt = Math.floor(Date.now() / 1000); kept++; continue; }
  todo.push({ a, mint, label }); }
console.log(`  ${kept} already registered (price refreshed) · ${todo.length} to verify on-chain · ${skipped} without symbol/price
`);
const { PublicKey } = await import('@solana/web3.js'); const { TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token'); const { solanaConnection, tokenBadgeAddress } = await import('../solana/dbc.mjs'); const conn = solanaConnection();
for (let i = 0; i < todo.length; i += 100) {
  const chunk = todo.slice(i, i + 100); let infos = []; try { infos = await conn.getMultipleAccountsInfo(chunk.map(x => new PublicKey(x.mint))); } catch (e) { console.log(`  ✗ batch ${i / 100 + 1}: ${String(e?.message || e).slice(0, 80)}`); skipped += chunk.length; continue; }
  const badgePdas = await Promise.all(chunk.map(x => tokenBadgeAddress(x.mint))); let badges = []; try { badges = await conn.getMultipleAccountsInfo(badgePdas); } catch { badges = chunk.map(() => null); }
  for (let j = 0; j < chunk.length; j++) { const { a, mint, label } = chunk[j]; const info = infos[j];
    if (!info) { console.log(`  ✗ ${label} · mint account not found`); skipped++; continue; }
    const is2022 = info.owner.equals(TOKEN_2022_PROGRAM_ID); const decimals = info.data[44]; let badge = is2022 ? Boolean(badges[j]) : true; let ok = decimals <= 9 && badge;
    // ui.136: the program needs a badge only for a Token-2022 mint with a transfer hook (or another unsupported extension); a plain Token-2022 mint such as a
    // PreStock is a fine pair without one. The batch cannot see extensions, so a badge-less Token-2022 mint gets the per-mint check before it is refused.
    if (!ok && is2022 && decimals <= 9) { try { const v = await verifyQuoteMint(mint); if (v.ok) { ok = true; badge = v.tokenBadge; } else console.log(`  ✗ ${label} · ${v.note}`); } catch (e) { console.log(`  ✗ ${label} · ${String(e?.message || e).slice(0, 80)}`); } if (!ok) { skipped++; continue; } }
    else if (!ok) { console.log(`  ✗ ${label} · ${!badge ? 'Token-2022 mint without a Meteora token badge' : 'more than 9 decimals'}`); skipped++; continue; }
    const row = { mint, ticker: a.symbol, name: a.name || a.symbol, decimals, usdPrice: Number(a.usdPrice), refAt: Math.floor(Date.now() / 1000), tokenProgram: is2022 ? 'token-2022' : 'spl', tokenBadge: badge, engine: 'dbc', engines: ['dbc'], icon: a.icon || '', provider: providerOf(a), group: 'stock', enabled: true };
    const k = quotes.findIndex(q => q.mint === mint); if (k >= 0) quotes[k] = { ...quotes[k], ...row }; else quotes.push(row); added++;
    console.log(`  ✅ ${label} · ${row.provider} · ${decimals} dec · $${Number(a.usdPrice).toFixed(2)}`); }
}
if (!dry) { saveQuoteRegistry(reg.file); console.log(`\nRegistry now has ${quotes.length} quote(s) · ${added} added · ${kept} kept · ${skipped} skipped. Live within a minute, no restart.`); } else console.log(`\nDry run: ${added} would be added, ${kept} kept, ${skipped} skipped. Nothing written.`);
