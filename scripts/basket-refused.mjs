// 🧺 Deliveries the token program refused (ui.93 "auto-delivery refused · claim it"), with the error the keeper recorded, when, how many
// times, and whether the platform wallet even holds the asset (a vault short of the asset refuses every push AND every claim of it).
// Read-only. To retry them now: npm run basket:push -- <coin> --wallet <W> --retry-failed --wallet-min-usd 0 --go
//   npm run basket:refused                       every basket coin
//   npm run basket:refused -- <mint|symbol|pool> one coin
//   npm run basket:refused -- <coin> --wallet <W> one holder
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, opt } = parseArgs(process.argv, ['wallet']); const onlyWallet = String(opt('wallet') || '');
const B = await import('../solana/basket.mjs'); const D = await import('../solana/dbc.mjs'); const { getAccount, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token'); const { PublicKey } = await import('@solana/web3.js');
const launches = D.listLaunchesAll(); const byPool = new Map(launches.map(l => [l.pool, l]));
const pools = B.listBasketPools().filter(p => { const l = byPool.get(p); return !id || id === 'all' || (l && (l.mint === id || l.symbol === id || p === id)); });
if (!pools.length) { console.log(id ? `no basket ledger for ${id}` : 'no basket ledgers on file'); process.exit(0); }
let platform = null; try { platform = D.platformPubkey(); } catch {} const conn = B.basketConnection(); const ago = s => { const d = Math.max(0, Math.floor(Date.now() / 1000) - Number(s || 0)); return d < 3600 ? `${Math.floor(d / 60)} min ago` : d < 86400 ? `${(d / 3600).toFixed(1)} h ago` : `${(d / 86400).toFixed(1)} d ago`; };
const programOf = m => (m === TOKEN_2022_PROGRAM_ID.toBase58() ? TOKEN_2022_PROGRAM_ID : m === TOKEN_PROGRAM_ID.toBase58() ? TOKEN_PROGRAM_ID : null);
let total = 0;
for (const pool of pools) {
  const S = B.readBasketState(pool); const l = byPool.get(pool); const sym = l?.symbol || pool.slice(0, 8); const failed = Object.entries(S.pushFailed || {}).filter(([w]) => !onlyWallet || w === onlyWallet);
  if (!failed.length) { console.log(`${sym}: no refused deliveries on record${onlyWallet ? ` for ${onlyWallet}` : ''}`); continue; }
  const mints = [...new Set(failed.flatMap(([, o]) => Object.keys(o)))]; const bal = new Map(); const owedAll = new Map();
  for (const m of mints) { const meta = S.meta?.[m] || {}; const prog = programOf(meta.program); let b = null; if (platform && prog) { try { b = (await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(m), platform, false, prog), 'confirmed', prog)).amount; } catch { b = 0n; } } bal.set(m, b); owedAll.set(m, Object.values(S.owed || {}).reduce((a, o) => a + BigInt(o?.[m] || '0'), 0n)); }
  console.log(`\n${sym} · ${pool} · ${failed.length} holder${failed.length === 1 ? '' : 's'} with refused deliveries`);
  for (const [w, o] of failed) { console.log(`  ${w}`); for (const [m, f] of Object.entries(o)) { const meta = S.meta?.[m] || {}; const d = Number(meta.decimals ?? 0); const owed = BigInt(S.owed?.[w]?.[m] || '0'); const b = bal.get(m); const short = b != null && b < owedAll.get(m); total++;
      console.log(`    ${String(meta.ticker || B.tickerOf(m)).padEnd(8)} owed ${(Number(owed) / 10 ** d).toFixed(6).padStart(14)} · refused ${f.n || 1}x · last ${ago(f.at)} · ${f.error || '(no error text)'}${short ? ` · ⚠ VAULT SHORT: wallet holds ${(Number(b) / 10 ** d).toFixed(6)}, all holders are owed ${(Number(owedAll.get(m)) / 10 ** d).toFixed(6)} (claims of it fail too; see npm run basket:vault -- --deficit)` : ''}`); } }
}
if (total) console.log(`\n${total} refused deliver${total === 1 ? 'y' : 'ies'}. Retry now: npm run basket:push -- <coin> --wallet <W> --retry-failed --wallet-min-usd 0 --go. A 0x11 (frozen) or transfer-hook refusal is on the issuer's side and a claim fails the same way; "Blockhash not found", timeouts and RPC errors were transient, the retry lands them.`);
