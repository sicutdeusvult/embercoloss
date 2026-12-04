// Reconcile creator-side payouts against the policy. For every pool: claimed total (ledger) → creator side owed (policy)
// → paid to VALID recipients (ledger entries whose wallet is allowed by the policy for that pool) → owed. --settle pays
// the difference from the platform wallet to the on-chain creator's current split plan. Misdirected past payouts (e.g. to
// the platform wallet) are counted as unpaid, so they are corrected here.
// node scripts/solana-reconcile.mjs [--settle] [--pool <pool>]
import { PublicKey } from '@solana/web3.js';
import { loadProjectEnv } from './load-env.mjs';
import { listLaunches, dbcClient, platformKeypair, jupiterUsdPrice } from '../solana/dbc.mjs';
import { listPayoutsAll as listPayouts } from '../solana/ledger.mjs';
import { computeDistribution, forbiddenRecipients, isPlatformWallet } from '../solana/policy.mjs';
import { routeShare } from '../solana/modes.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const settle = args.includes('--settle'); const only = args[args.indexOf('--pool') + 1] || ''; const onlyPool = args.includes('--pool') ? only : '';
const payouts = listPayouts(); const forbidden = forbiddenRecipients(); const platform = platformKeypair().publicKey.toBase58();
console.log(`Reconciling creator-side payouts · platform ${platform}${settle ? ' · SETTLE' : ' · report only'}\n`);
let totalOwedUsd = 0;
for (const l of listLaunches().filter(x => !onlyPool || x.pool === onlyPool)) {
  const dec = l.quoteDecimals || 9; const rows = payouts.filter(x => x.pool === l.pool && x.at >= (l.modeChangedAt || 0)); // fees before a module switch stay under the old rule
  let onChainCreator = l.creatorWallet; try { const st = await dbcClient().state.getPool(new PublicKey(l.pool)); onChainCreator = (st?.poolState || st)?.creator?.toBase58?.() || onChainCreator; } catch {}
  const claimedRaw = rows.reduce((a, x) => a + BigInt(Math.round(Number(x.claimed || 0) * 10 ** dec)), 0n);
  if (l.mode && l.mode !== 'split' && l.mode !== 'keep') { console.log(`  ${l.symbol.padEnd(10)} mode ${l.mode} · claimed ${Number(claimedRaw) / 10 ** dec} ${l.quoteTicker} · routed by module (see modes state)`); continue; }
  let plan; try { plan = computeDistribution({ claimedRaw, mode: l.mode || 'keep', holdersBps: l.holdersBps, splits: l.splits, onChainCreator }); } catch (e) { console.log(`  ${l.symbol.padEnd(10)} ✗ ${String(e.message).slice(0, 90)}`); continue; }
  const allowed = new Set(plan.recipients.map(r => r.wallet)); const okRecipient = w => allowed.has(w) && (!forbidden.has(w) || isPlatformWallet(w)); const paidValidRaw = rows.filter(x => x.kind === 'payout' && Number(x.amount || 0) > 0 && okRecipient(x.creator)).reduce((a, x) => a + BigInt(Math.round(Number(x.amount) * 10 ** dec)), 0n);
  const misdirectedRaw = rows.filter(x => x.kind === 'payout' && Number(x.amount || 0) > 0 && !okRecipient(x.creator)).reduce((a, x) => a + BigInt(Math.round(Number(x.amount) * 10 ** dec)), 0n);
  const owedRaw = BigInt(plan.creatorRaw) - paidValidRaw; const usd = await jupiterUsdPrice(l.quoteMint); totalOwedUsd += Number(owedRaw) / 10 ** dec * usd;
  console.log(`  ${l.symbol.padEnd(10)} claimed ${(Number(claimedRaw) / 10 ** dec).toFixed(4)} · creator side ${(Number(plan.creatorRaw) / 10 ** dec).toFixed(4)} · paid to valid ${(Number(paidValidRaw) / 10 ** dec).toFixed(4)}${misdirectedRaw > 0n ? ` · MISDIRECTED ${(Number(misdirectedRaw) / 10 ** dec).toFixed(4)}` : ''} · owed ${(Number(owedRaw) / 10 ** dec).toFixed(4)} ${l.quoteTicker} (≈ $${(Number(owedRaw) / 10 ** dec * usd).toFixed(2)}) → ${plan.recipients.map(r => `${r.wallet.slice(0, 6)}…`).join(', ')}`);
  if (settle && owedRaw > 0n) { const r = await routeShare(l, owedRaw.toString(), { dry: false, onChainCreator }); console.log(`    settled: ${r.results?.map(x => `${x.wallet.slice(0, 6)}… ${x.failed ? 'FAILED ' + x.failed : x.signature ? '✅ ' + x.signature : '✅ kept in place (creator is the platform wallet)'}`).join(' | ') || r.action}${r.action === 'waiting-interval' ? ' - parked; the keeper books it on its next tick' : ''}`); }
}
console.log(`\nTotal owed ≈ $${totalOwedUsd.toFixed(2)}${settle ? '' : ' · run with --settle to pay'}`);
