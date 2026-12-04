// Verify Solana quote mints (any Jupiter-listed mint) and register the good ones. node scripts/solana-smoke-quotes.mjs [--register] MINT [MINT…]
// With no mints, re-verifies every entry in deployment.solana-mainnet.json.
import { loadProjectEnv } from './load-env.mjs';
import { verifyQuoteMint, loadQuoteRegistry, saveQuoteRegistry } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const register = args.includes('--register'); const prune = args.includes('--prune'); const mints = args.filter(a => !a.startsWith('--'));
const reg = loadQuoteRegistry(); const targets = mints.length ? mints : reg.quotes.map(q => q.mint);
if (!targets.length) { console.log('usage: node scripts/solana-smoke-quotes.mjs [--register] MINT…'); process.exit(0); }
for (const mint of targets) {
  try { const v = await verifyQuoteMint(mint); console.log(`${(v.symbol || '?').padEnd(8)} ${mint} · ${v.tokenProgram} · ${v.decimals} dec · $${v.usdPrice} · Jupiter ${v.verifiedOnJupiter ? 'verified' : 'unverified'} → ${v.ok ? `READY ✅ (${v.engine})` : `NOT READY (${v.note})`}`);
    if (prune && !v.ok) { const list = reg.file.quotes || []; const i = list.findIndex(q => q.mint === mint); if (i >= 0) { list.splice(i, 1); console.log(`         pruned (${v.note})`); } }
    if (register && v.ok) { const list = reg.file.quotes ||= []; const i = list.findIndex(q => q.mint === mint); const isBase = ['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'].includes(mint); const row = { mint, ticker: v.symbol || mint.slice(0, 4), name: v.name || v.symbol, decimals: v.decimals, tokenProgram: v.tokenProgram, tokenBadge: v.tokenBadge, engine: v.engine, engines: v.engines || [v.engine], icon: v.icon, group: isBase ? 'base' : 'crypto', provider: isBase ? 'Solana' : 'Crypto', enabled: true }; if (i >= 0) list[i] = { ...list[i], ...row }; else list.push(row); } }
  catch (e) { console.log(`?        ${mint} · ✗ ${String(e?.message || e).slice(0, 80)}`); if (prune) { const list = reg.file.quotes || []; const i = list.findIndex(q => q.mint === mint); if (i >= 0) { list.splice(i, 1); console.log(`         pruned ${mint}`); } } }
}
if (register || prune) { saveQuoteRegistry(reg.file); console.log(`\nRegistry now has ${reg.file.quotes.length} quote(s) in deployment.solana-mainnet.json`); }
