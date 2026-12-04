// 🏛 Register every pre-IPO pair token (ui.136, ui.257): PreStocks (Anthropic, SpaceX, OpenAI, Anduril, Kalshi, Neuralink, Polymarket, xAI, Figure AI,
// Oura…) and Tessera's mints. PreStocks come from the issuer's metrics feed (mint, price, holders) plus Jupiter's token details (name, logo,
// decimals, program); Tessera from the built-in mint list plus Jupiter. Every mint is verified on chain against the DBC rules, and since 0.2.2
// the verdict says WHICH path a curve on it takes: permissionless (no transfer fee, or a zero fee with the authority revoked), or create_config2
// + a Meteora token badge (a non-zero fee or a live fee authority), which program 0.2.2 answers (live since 2026-10-16) with SDK 2.0. A mint on
// that path is registered and LISTED: with the badge it is open on a server running SDK 2.0 (else "needs DBC 0.2.2"), without one it shows "needs Meteora badge" and
// cannot be picked (Meteora creates badges, not Ember; the server re-checks every ten minutes and unlocks the pair the moment one exists).
//   npm run solana:prestocks                register / refresh both issuers
//   npm run solana:prestocks -- --dry       show what would be written
//   npm run solana:prestocks -- --force     register even a mint the DBC check refuses (disabled, so it shows nowhere until it passes)
//   npm run solana:prestocks -- --only=tessera | --only=prestocks
// Run it in the Render shell (the registry lives at SOLANA_QUOTES_FILE there). Add it after solana:stocks in a cron if you want it daily.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const dry = args.includes('--dry'); const force = args.includes('--force'); const only = String((args.find(a => a.startsWith('--only=')) || '').split('=')[1] || '').toLowerCase();
const P = await import('../solana/prestocks.mjs'); const D = await import('../solana/dbc.mjs'); const X = await import('../solana/dbc-sdk.mjs');
console.log(`SDK ${X.flavor()} (${await X.installedVersion()}) · create_config2 ${X.hasCreateConfig2() ? 'available' : 'not in this SDK (bump to 2.0.0)'}\n`);
const reg = D.loadQuoteRegistry(); const quotes = reg.file.quotes ||= []; let added = 0, refreshed = 0, refused = 0, needV2 = 0, noBadge = 0;
const pathOf = v => (v.needsConfig2 && !v.transferHook && v.decimals <= 9 && v.usdPrice > 0 ? `${v.hasBadge ? (X.hasCreateConfig2() ? '✅ listed, open · create_config2 + badge' : '🕓 listed · create_config2 (bump the SDK to 2.0.0)') : '🔒 listed, locked · needs a Meteora token badge'} · ${v.transferFeeBps / 100}% fee${v.transferFeeAuthority === 'live' ? ', authority live' : ''}` : !v.ok ? `✗ ${v.note}` : `✅ ${v.tokenProgram} · ${v.decimals} dec`);
async function register(issuer, rows, rowOf) {
  console.log(`\n${issuer}: ${rows.length} mint(s)`); console.log(`${'ticker'.padEnd(11)} ${'company'.padEnd(14)} ${'price'.padStart(10)} ${'holders'.padStart(8)}  chain`);
  for (const p of rows) {
    let v; try { v = await D.verifyQuoteMint(p.mint, { usdPrice: p.usdPrice }); } catch (e) { console.log(`${p.ticker.padEnd(11)} ${String(p.company || '').padEnd(14)} ${('$' + Number(p.usdPrice || 0).toFixed(2)).padStart(10)} ${String(p.holders || 0).padStart(8)}  ✗ ${String(e?.message || e).slice(0, 80)}`); refused++; continue; }
    const listed = v.ok || (v.needsConfig2 && !v.transferHook && v.decimals <= 9 && v.usdPrice > 0); /* ui.258: a fee pair is listed and locked, not refused (a hook mint, >9 decimals or no price at all is still refused) */ const ok = listed || force; const row = rowOf(p, v); if (!listed) row.enabled = false; if (listed && v.needsConfig2) needV2++; if (listed && v.needsConfig2 && !v.hasBadge) noBadge++;
    console.log(`${p.ticker.padEnd(11)} ${String(p.company || '').slice(0, 14).padEnd(14)} ${('$' + Number(row.usdPrice || 0).toFixed(2)).padStart(10)} ${String(p.holders || 0).padStart(8)}  ${pathOf(v)}${!listed && force ? ' (registered disabled)' : ''}`);
    if (!ok) { refused++; continue; }
    const k = quotes.findIndex(q => q.mint === p.mint); if (k >= 0) { quotes[k] = { ...quotes[k], ...row, iconOverride: quotes[k].iconOverride }; refreshed++; } else { quotes.push(row); added++; }
  }
}
if (only !== 'tessera') {
  let metrics = []; try { metrics = await P.fetchPreStockMetrics(); console.log(`feed: ${metrics.length} PreStock(s) from ${P.PRESTOCKS_METRICS_URL}`); } catch (e) { console.log(`feed unreachable (${String(e?.message || e).slice(0, 80)}): using the built-in list of ${P.KNOWN_PRESTOCKS.length}`); }
  const jup = new Map(); for (const m of (metrics.length ? metrics : P.KNOWN_PRESTOCKS)) { const j = await P.fetchJupiterToken(m.mint); if (j) jup.set(m.mint, j); }
  const rows = P.mergePreStocks(metrics, jup); console.log(`${rows.length} PreStock(s) · Jupiter details for ${jup.size}`);
  await register('PreStocks', rows, P.preStockRow);
}
if (only !== 'prestocks') {
  const jup = new Map(); for (const m of P.KNOWN_TESSERA) { const j = await P.fetchJupiterToken(m.mint); if (j) jup.set(m.mint, j); }
  const rows = P.mergeTessera(jup); console.log(`\n${rows.length} Tessera mint(s) · Jupiter details for ${jup.size}`);
  await register('Tessera', rows, P.tesseraRow);
}
console.log(`\n${added} added · ${refreshed} refreshed · ${refused} refused · ${needV2} on the create_config2 path, ${noBadge} of them locked until Meteora badges the mint${dry ? ' · dry: nothing written' : ''}`);
if (noBadge) console.log(`ask Meteora for token badges on: ${quotes.filter(q => q.needsConfig2 && !q.hasBadge).map(q => `${q.ticker} ${q.mint}`).join(', ')}\n(the server re-checks the badges every ten minutes and unlocks a pair the moment one exists)`);
if (!dry && (added || refreshed)) { D.saveQuoteRegistry(reg.file); console.log(`registry saved · the pairs page shows them on the Pre-IPO tab within a minute (the /quotes cache)`); }
