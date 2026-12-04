// Register (or recategorize) ONE pair token by mint, using the same logic as the admin dashboard's "Add a pair token" form (solana/dbc.mjs
// registerQuote). Verifies the mint on-chain, requires 9 or fewer decimals (the 6-9 limit is on the base token, not the pair), and lands it in the right Markets tab. Live
// within a minute, no restart.
//   npm run solana:pair -- --mint <mint> --group meme                 add/recategorize as a meme (provider "Meme")
//   npm run solana:pair -- --mint <mint> --group crypto               add as crypto (default provider "Crypto")
//   npm run solana:pair -- --mint <mint> --group stock --provider xStocks
//   npm run solana:pair -- --mint <mint> --ticker CYPH --name Cypher  override the ticker/name Jupiter reports
//   npm run solana:pair -- --mint <mint> --group meme --trust         add on Meteora's badge even if Jupiter has no price yet
//   npm run solana:pair -- --mint <mint> --disable                    keep the row but hide it from the pair picker
//   npm run solana:pair -- --mint <mint> --dry                        verify and show what would change, write nothing
import { loadProjectEnv } from './load-env.mjs';
import { registerQuote, verifyQuoteMint } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : undefined; };
const dry = args.includes('--dry'); const disable = args.includes('--disable'); const trust = args.includes('--trust');
const mint = flag('--mint') || args.find(a => !a.startsWith('--') && a.length >= 32);
if (!mint || mint === true) { console.log('Usage: npm run solana:pair -- --mint <mint> [--group meme|crypto|stock|base] [--provider <name>] [--ticker <TICK>] [--name <name>] [--trust] [--disable] [--dry]'); process.exit(1); }
const group = String(flag('--group') || 'crypto').toLowerCase();
const provider = typeof flag('--provider') === 'string' ? flag('--provider') : '';
const ticker = typeof flag('--ticker') === 'string' ? flag('--ticker') : ''; const name = typeof flag('--name') === 'string' ? flag('--name') : '';

console.log(`Verifying ${mint} as a Meteora DBC quote mint…\n`);
if (dry) {
  const v = await verifyQuoteMint(mint); const tick = ticker || v.symbol || String(mint).slice(0, 5);
  if (!(v.decimals <= 9)) { console.log(`  ✗ ${tick} · ${v.decimals} decimals. A pair token can have up to 9 decimals (Meteora's 6-9 limit is on the base token the curve mints, not the pair), and this mint has more than 9.`); process.exit(1); }
  if (v.transferHook) { console.log(`  ✗ ${tick} · Token-2022 with a transfer hook (like $PUMP): needs a Meteora token badge and the transfer-hook launch path, which Ember does not build, so it cannot be a pair. Plain SPL and non-hook Token-2022 tokens work.`); process.exit(1); }
  if (!v.ok && !trust) { console.log(`  ✗ ${tick} · ${v.note}. Add --trust to register without a Jupiter price.`); process.exit(1); }
  console.log(`  • ${tick.padEnd(9)} ${mint}\n     ${v.tokenProgram}${v.tokenProgram === 'token-2022' ? ' (no hook)' : ''} · ${v.decimals} dec · ${v.usdPrice > 0 ? `$${v.usdPrice}` : 'no price yet (shows once Jupiter has one)'} · group ${group}${trust && !v.ok ? ' · trusted' : ''}\n\nDry run: nothing written.`);
  process.exit(0);
}
try {
  const r = await registerQuote({ mint, group, provider, ticker, name, trust, disable });
  console.log(`  ✅ ${r.ticker.padEnd(9)} ${mint}`);
  console.log(`     ${r.added ? 'new' : 'update'} · ${r.decimals} dec · ${r.priced ? 'priced' : 'no price yet (shows once Jupiter has one)'} · group ${r.group} · provider ${r.provider}${r.trusted ? ' · trusted' : ''}${disable ? ' · disabled' : ''}`);
  console.log(`\nLive within a minute, no restart. Set a custom logo any time from the admin dashboard at /admin/logos, or run npm run solana:icons to backfill from Jupiter.`);
} catch (e) { console.log(`  ✗ ${String(e?.message || e)}`); process.exit(1); }
