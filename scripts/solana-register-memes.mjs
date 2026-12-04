// Register $EMBER, meme and major crypto tokens as pair tokens (quotes). Verifies each mint on-chain (program, decimals, Meteora token
// badge for Token-2022) and against Jupiter's price API, then writes them to the registry under provider "Meme".
//   node scripts/solana-register-memes.mjs [--dry] [--mint <mint> ...]      (defaults to the list below + any --mint)
import { loadProjectEnv } from './load-env.mjs';
import { verifyQuoteMint, loadQuoteRegistry, saveQuoteRegistry, routerUsdPrice } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const dry = args.includes('--dry');
const DEFAULTS = [
  ['EMBER', 'Ember', '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6'],
  ['PUMP', 'Pump', 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn'],
  ['BONK', 'Bonk', 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'],
  ['WIF', 'dogwifhat', 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'],
  ['POPCAT', 'Popcat', '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr'],
  ['PENGU', 'Pudgy Penguins', '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv'],
  ['TRUMP', 'Official Trump', '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN'],
  ['FARTCOIN', 'Fartcoin', '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump'],
  ['MOODENG', 'Moo Deng', 'ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY'],
  ['PNUT', 'Peanut the Squirrel', '2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump'],
  ['JUP', 'Jupiter', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'],
  ['RAY', 'Raydium', '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R'],
  ['USDT', 'Tether USD', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCdmzSbHuYw'],
];
const extra = []; for (let i = 0; i < args.length; i++) if (args[i] === '--mint' && args[i + 1]) extra.push(['', '', args[++i]]);
const list = [...DEFAULTS, ...extra];
const reg = loadQuoteRegistry(); const quotes = reg.file.quotes ||= []; let added = 0, skipped = 0;
console.log(`Verifying ${list.length} token(s) as Meteora DBC quote mints…\n`);
for (const [tick, nm, mint] of list) {
  try {
    const v = await verifyQuoteMint(mint); const ticker = tick || v.symbol || mint.slice(0, 5); const name = nm || v.name || ticker;
    if (!v.ok) { console.log(`  ✗ ${ticker.padEnd(9)} ${mint} · ${v.note}`); skipped++; continue; }
    const ref = await routerUsdPrice(mint, v.decimals).catch(() => 0) || v.usdPrice;
    const row = { mint, ticker, name, decimals: v.decimals, usdPrice: ref, refAt: Math.floor(Date.now() / 1000), tokenProgram: v.tokenProgram, tokenBadge: v.tokenBadge, engine: 'dbc', engines: ['dbc'], icon: v.icon || '', group: ['USDT'].includes(ticker) ? 'base' : 'crypto', provider: ticker === 'EMBER' ? 'Ember' : ['JUP', 'RAY', 'USDT'].includes(ticker) ? 'Solana majors' : 'Meme', featured: ticker === 'EMBER', enabled: true };
    const i = quotes.findIndex(q => q.mint === mint); if (i >= 0) quotes[i] = { ...quotes[i], ...row }; else quotes.push(row); added++;
    console.log(`  ✅ ${ticker.padEnd(9)} ${mint} · ${v.tokenProgram} · ${v.decimals} dec · $${ref < 1 ? ref.toFixed(6) : ref.toFixed(2)} · ${row.provider}`);
  } catch (e) { console.log(`  ✗ ${(tick || mint.slice(0, 6)).padEnd(9)} ${mint} · ${String(e?.message || e).slice(0, 80)}`); skipped++; }
  await new Promise(r => setTimeout(r, 250));
}
if (!dry) { saveQuoteRegistry(reg.file); console.log(`\nRegistry now has ${quotes.length} quote(s) · ${added} added/updated · ${skipped} skipped. Restart the server to serve them.`); }
else console.log(`\nDry run: ${added} would be added/updated, ${skipped} skipped. Nothing written.`);
