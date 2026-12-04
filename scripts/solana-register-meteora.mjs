// Register EVERY quote mint Meteora has badge-verified, from https://meteora.fyi/api/quotes (their allowlist: mint, symbol, name,
// logo, category, badge date). Run on the server:
//   npm run solana:meteora -- --dry        preview: new / kept / would-skip
//   npm run solana:meteora                 verify each new mint on-chain (program, decimals, badge) and register it
//   npm run solana:meteora -- --refresh    also re-verify existing entries and refresh their logo / name / category
//   npm run solana:meteora -- --trust      Meteora's badge is the authority: add every listed mint even if Jupiter has no price yet
//                                          or our own badge lookup disagrees (decimals/program still read from the mint account)
// Incremental: already-registered mints are kept (logo + category refreshed), so re-runs are cheap. Live within a minute, no restart.
import { loadProjectEnv } from './load-env.mjs';
import { verifyQuoteMint, loadQuoteRegistry, saveQuoteRegistry } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const dry = args.includes('--dry'); const refresh = args.includes('--refresh'); const trust = args.includes('--trust'); const SRC = process.env.METEORA_QUOTES_URL || 'https://meteora.fyi/api/quotes';
const BASE = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
/** Meteora category → Ember group/provider (drives the Markets filters and the launch studio pair picker). */
const classify = (c, sym) => { const k = String(c || '').toLowerCase();
  if (/xstock/.test(k)) return { group: 'stock', provider: 'xStocks' }; if (/backpack/.test(k)) return { group: 'stock', provider: 'Backpack Securities' }; if (/prestock|pre[-_ ]?ipo/.test(k)) return { group: 'stock', provider: 'PreStocks' };
  if (/ondo/.test(k)) return { group: 'stock', provider: 'Ondo' }; if (/dinari|remora|superstate|stock|equit|etf/.test(k)) return { group: 'stock', provider: c || 'Stocks' };
  if (/commod|gold|silver|oil/.test(k)) return { group: 'stock', provider: 'Commodities' }; if (/meme/.test(k)) return { group: 'crypto', provider: 'Meme' }; if (/stable/.test(k)) return { group: 'base', provider: 'Stablecoin' };
  if (/^[A-Z]{1,6}(x|pre)$/.test(String(sym || ''))) return { group: 'stock', provider: 'xStocks' }; return { group: 'crypto', provider: c ? c.replace(/\b\w/g, ch => ch.toUpperCase()) : 'Crypto' }; };
const r = await fetch(SRC, { headers: { accept: 'application/json' } }); if (!r.ok) { console.log(`meteora.fyi → HTTP ${r.status}`); process.exit(1); } const j = await r.json(); const list = Array.isArray(j.quotes) ? j.quotes : [];
console.log(`meteora.fyi: ${list.length} badge-verified quote(s) · generated ${j.generated_at || '?'}`);
const reg = loadQuoteRegistry(); const file = reg.file; file.quotes ||= []; const have = new Map(file.quotes.map(q => [q.mint, q]));
let added = 0, kept = 0, skipped = 0, failed = 0; const byCat = {};
// --trust: Meteora's badge is the authority, so the only chain read we need is decimals + token program - fetched 100 mints per call
const mintInfo = new Map();
if (trust && !dry) { const { PublicKey } = await import('@solana/web3.js'); const { MintLayout, TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token'); const conn = (await import('../solana/dbc.mjs')).solanaConnection();
  const todo = list.map(q => String(q.mint || '')).filter(m => m && !BASE.has(m) && (refresh || !have.has(m)));
  for (let i = 0; i < todo.length; i += 100) { const chunk = todo.slice(i, i + 100); const infos = await conn.getMultipleAccountsInfo(chunk.map(m => new PublicKey(m))).catch(() => []); chunk.forEach((m, k) => { const inf = infos[k]; if (!inf) return; try { const d = MintLayout.decode(inf.data.subarray(0, MintLayout.span)); mintInfo.set(m, { decimals: d.decimals, tokenProgram: inf.owner.equals(TOKEN_2022_PROGRAM_ID) ? 'token2022' : 'spl' }); } catch {} }); }
  console.log(`read ${mintInfo.size}/${todo.length} mint account(s) in ${Math.ceil(todo.length / 100)} batched call(s)`); }
for (const q of list.sort((a, b) => (b.pool_count || 0) - (a.pool_count || 0))) {
  const mint = String(q.mint || ''); if (!mint || BASE.has(mint)) continue; const cls = classify(q.category, q.symbol); byCat[cls.provider] = (byCat[cls.provider] || 0) + 1;
  const ex = have.get(mint);
  if (ex && !refresh) { if (!dry) Object.assign(ex, { icon: ex.icon || q.logo || '', name: ex.name || q.name, ticker: ex.ticker || q.symbol, group: ex.group === 'stocks' ? 'stock' : ex.group || cls.group, provider: ex.provider || cls.provider, meteoraBadgeAt: q.badge_verified_at || ex.meteoraBadgeAt, meteoraPools: q.pool_count || 0 }); kept++; continue; }
  if (dry) { console.log(`  + ${String(q.symbol || '?').padEnd(10)} ${mint} · ${cls.provider} · ${q.pool_count || 0} pool(s) on Meteora`); added++; continue; }
  try { const v = trust && mintInfo.has(mint) ? { ...mintInfo.get(mint), mint, ok: true, tokenBadge: 'meteora-allowlist', engines: ['dbc'], engine: 'dbc', symbol: q.symbol, name: q.name, icon: q.logo, usdPrice: 0 } : await verifyQuoteMint(mint); if (!v.ok && !trust) { console.log(`  ✗ ${String(q.symbol || v.symbol || '?').padEnd(10)} ${mint} · ${v.note || 'not usable as a DBC quote'} (use --trust to add on Meteora's word)`); skipped++; continue; }
    if (!v.ok) { v.ok = true; v.tokenBadge = v.tokenBadge || 'meteora-allowlist'; v.engines = ['dbc']; v.engine = 'dbc'; }
    if (!(v.decimals >= 0)) { console.log(`  ✗ ${String(q.symbol || '?').padEnd(10)} ${mint} · could not read the mint account (decimals unknown) - not added`); skipped++; continue; }
    const row = { ...(ex || {}), mint, ticker: q.symbol || v.symbol || mint.slice(0, 4), name: q.name || v.name || q.symbol, decimals: v.decimals, tokenProgram: v.tokenProgram, tokenBadge: v.tokenBadge, engine: v.engine, engines: v.engines || [v.engine], icon: q.logo || v.icon || '', group: cls.group, provider: cls.provider, usdPrice: v.usdPrice, enabled: ex?.enabled ?? true, meteoraBadgeAt: q.badge_verified_at || '', meteoraPools: q.pool_count || 0 };
    if (ex) { Object.assign(ex, row); kept++; } else { file.quotes.push(row); have.set(mint, row); added++; console.log(`  ✅ ${String(row.ticker).padEnd(10)} ${mint} · ${cls.provider} · ${v.decimals} dec · ${v.usdPrice > 0 ? `$${v.usdPrice}` : 'no price yet (shows once Jupiter has one)'}`); }
  } catch (e) { failed++; console.log(`  ? ${String(q.symbol || '?').padEnd(10)} ${mint} · ${String(e?.message || e).slice(0, 80)}`); }
}
if (!dry) { saveQuoteRegistry(file); }
console.log(`\n${dry ? 'would add' : 'added'} ${added} · kept ${kept} · skipped ${skipped} · errors ${failed} → registry ${dry ? 'unchanged' : `now has ${file.quotes.length} quote(s)`}`);
console.log('by provider: ' + Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · '));
