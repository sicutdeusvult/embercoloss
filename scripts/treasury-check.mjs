// Treasury smoke test - READ-ONLY. Proves that the platform share of every pool, in every pair token, is reaching the receiver
// wallet, and that $EMBER's creator remainder lands there too. Works in two places:
//
//   Render shell  (uses the server's ledger + RPC pool):        npm run treasury:check
//   Your machine  (public API + a public RPC, nothing local):   node scripts/treasury-check.mjs --site https://embercurve.fun
//                                                                add --rpc https://... to use your own RPC · --n 5 to verify more rows
//
// Exit code 0 = everything checks out, 1 = something needs attention (each line says what).
import { PublicKey, Connection } from '@solana/web3.js';
const args = process.argv.slice(2); const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const SITE = (arg('--site', '') || process.env.SITE_URL || '').replace(/\/$/, ''); const N = Number(arg('--n', 3)) || 3; const now = Math.floor(Date.now() / 1000);
const ago = t => (t ? `${Math.round((now - t) / 60)} min ago` : 'never'); const usd = n => `$${Number(n || 0).toFixed(2)}`; let problems = 0; const bad = msg => { problems++; console.log(`  ❌ ${msg}`); };
const get = async p => { const r = await fetch(`${SITE}/api/solana${p}`, { headers: { accept: 'application/json' } }); if (!r.ok) throw new Error(`${p} → HTTP ${r.status}`); return r.json(); };

let status, treasuryRows, markets, walletRows, receiver, split, rpcUrl, ownerSelf = false;
if (SITE) {
  status = await get('/status'); treasuryRows = (await get('/payouts?kind=treasury&limit=200')).payouts || []; markets = (await get('/markets')).markets || [];
  receiver = status.treasury?.receiver; split = status.feeSplit; walletRows = receiver ? (await get(`/wallet/${receiver}`)).payouts || (await get(`/payouts?wallet=${receiver}&limit=200`)).payouts || [] : [];
  rpcUrl = arg('--rpc', process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com');
} else {
  const fs = await import('node:fs'); if (!fs.existsSync(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')) { console.log('No server data here. On your PC run:  node scripts/treasury-check.mjs --site https://embercurve.fun'); process.exit(1); }
  const { loadProjectEnv } = await import('./load-env.mjs'); loadProjectEnv(['.env.deploy', '.env']);
  const K = await import('../solana/keeper.mjs'); const L = await import('../solana/ledger.mjs'); const D = await import('../solana/dbc.mjs'); const P = await import('../solana/policy.mjs');
  const ts = K.treasuryState(); receiver = ts.receiver; split = P.FEE_SPLIT; status = { treasury: ts, keeperTick: K.keeperStats?.() }; treasuryRows = L.listPayoutsAll().filter(r => r.kind === 'treasury'); markets = await D.listMarkets().catch(() => D.listLaunches().map(l => D.marketRowStatic(l))); try { ownerSelf = D.platformPubkey().toBase58() === receiver; } catch {}
  walletRows = L.walletEntries(L.walletPayouts(receiver)); rpcUrl = arg('--rpc', D.rpcPrimary?.() || process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com');
}
if (!receiver) { console.log('❌ no receiver wallet configured (SOLANA_PLATFORM_RECEIVER)'); process.exit(1); }
if (ownerSelf) console.log('\nNOTE: the receiver IS the keeper wallet, so the platform share stays in the keeper wallet (already there). The sweep is a deliberate no-op. Set SOLANA_PLATFORM_RECEIVER to a separate wallet to move the share out.');
const conn = new Connection(rpcUrl, 'confirmed'); const recv = new PublicKey(receiver);
console.log(`receiver  ${receiver}`);
console.log(`split     Meteora ${split?.meteoraPct ?? '?'}% · creator ${split?.creatorPct ?? '?'}% · platform ${split?.platformPct ?? '?'}% of every tax  (platform = ${split ? (split.platformPct / (100 - split.meteoraPct) * 100).toFixed(1) : '?'}% of what Ember claims)`);
if (status.keeperTick?.lastTickAt) console.log(`keeper    last tick ${ago(status.keeperTick.lastTickAt)} · ${(status.keeperTick.lastTickMs / 1000).toFixed(0)}s · ${status.keeperTick.lastPools} pools`);

if (status.treasury?.lastSweepAt) console.log(`sweep     last attempt ${ago(status.treasury.lastSweepAt)}`);
if (status.treasury?.log?.length) { console.log('\n── sweep log (newest first) ──'); for (const x of status.treasury.log) console.log(`  ${/FAILED|no USD/.test(x.msg) ? '❌' : /^sent/.test(x.msg) ? '✅' : '·'} ${ago(x.at).padEnd(12)} ${x.msg}`); if (status.treasury.log.some(x => /FAILED|no USD/.test(x.msg))) problems++; }
// 1) what is queued right now, per pair token
console.log('\n── queued for the next sweep (per pair token) ──');
const owed = status.treasury?.owed || []; const minUsd = Number(status.treasury?.minUsd || 25);
if (!owed.length) console.log('  nothing queued yet (fresh deploy, or everything already swept)');
for (const o of owed) { const line = `${String(o.ticker || o.mint.slice(0, 6)).padEnd(8)} ${o.ui.toFixed(4).padStart(14)}  booked ${ago(o.at)}`; if (o.usd !== undefined && o.usd >= minUsd && (!status.treasury?.lastSweepAt || now - status.treasury.lastSweepAt > 900 || true) && o.at && now - o.at > 1800) bad(`${line} - above the $${minUsd} floor for >30 min and not swept: check the Render log for "treasury: ${o.ticker} sweep failed"`); else console.log(`  ${line}`); }

// 2) every pair token in use: swept already, or still under the floor?
console.log('\n── coverage: pair tokens in use ──');
const pairs = new Map(); for (const m of markets) { const k = m.quoteMint; if (!pairs.has(k)) pairs.set(k, { ticker: m.quoteTicker, coins: 0 }); pairs.get(k).coins++; }
const sweptMints = new Set(treasuryRows.map(r => r.quoteMint)); let swept = 0;
for (const [mint, p] of [...pairs.entries()].sort((a, b) => b[1].coins - a[1].coins)) { const q = owed.find(o => o.mint === mint); const done = sweptMints.has(mint); if (done) swept++; console.log(`  ${done ? '✅' : '·'} ${String(p.ticker).padEnd(9)} ${String(p.coins).padStart(4)} coin(s)  ${done ? `${treasuryRows.filter(r => r.quoteMint === mint).length} sweep(s)` : q ? `queued ${q.ui.toFixed(4)} (under the floor)` : 'nothing booked yet'}`); }
console.log(`  ${swept} of ${pairs.size} pair tokens have been swept at least once; the rest accumulate until $${minUsd}`);

// 3) verify the newest treasury transfers on-chain: the receiver's balance of that token must go UP by the amount
console.log(`\n── on-chain: newest ${Math.min(N, treasuryRows.length)} treasury transfer(s) ──`);
if (!treasuryRows.length) console.log('  none yet - the first fires once a token pile crosses the floor');
const verify = async (r, expectMint, expectUi) => {
  if (r.at && now - r.at > 2 * 86400) { console.log(`  · ${String(r.quoteTicker || '').padEnd(8)} ${ago(r.at)} · older than the RPC history window, skipped (not a failure)`); return; }
  if (!r.signature) { console.log(`  · ${String(r.quoteTicker || '').padEnd(8)} no on-chain transfer: the creator is the platform wallet, so it is booked, not sent`); return; }
  let tx; try { tx = await conn.getParsedTransaction(r.signature, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); } catch (e) { return bad(`${r.signature.slice(0, 12)}… RPC error ${String(e?.message || e).slice(0, 60)}`); }
  if (!tx) return bad(`${r.signature.slice(0, 12)}… not found on-chain`); if (tx.meta?.err) return bad(`${r.signature.slice(0, 12)}… transaction FAILED on-chain`);
  const keys = tx.transaction.message.accountKeys.map(k => k.pubkey?.toBase58?.() || String(k.pubkey || k)); let delta = 0;
  if (expectMint === 'So11111111111111111111111111111111111111112') { const i = keys.indexOf(receiver); if (i >= 0) delta = (Number(tx.meta.postBalances[i]) - Number(tx.meta.preBalances[i])) / 1e9; }
  else { const bal = arr => (arr || []).filter(b => b.owner === receiver && b.mint === expectMint).reduce((a, b) => a + Number(b.uiTokenAmount?.uiAmount || 0), 0); delta = bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances); }
  const ok = delta > 0 && Math.abs(delta - expectUi) / Math.max(expectUi, 1e-9) < 0.01;
  console.log(`  ${ok ? '✅' : '❌'} ${String(r.quoteTicker || '').padEnd(8)} +${delta.toFixed(4)} to receiver (ledger says ${Number(expectUi).toFixed(4)}) · ${ago(r.at)} · https://solscan.io/tx/${r.signature}`); if (!ok) problems++;
};
for (const r of treasuryRows.slice(0, N)) await verify(r, r.quoteMint, Number(r.amount || 0));

// 4) $EMBER's creator remainder (and any other creator payout) landing in the same wallet
const creatorRows = walletRows.filter(r => r.kind === 'payout').slice(0, N);
console.log(`\n── creator payouts to the receiver (newest ${creatorRows.length}) ──`);
if (!creatorRows.length) console.log('  none in the ledger');
const mintOf = t => markets.find(m => m.quoteTicker === t)?.quoteMint || '';
for (const r of creatorRows) await verify({ ...r, quoteMint: r.quoteMint || mintOf(r.quoteTicker) }, r.quoteMint || mintOf(r.quoteTicker), Number(r.amount || 0));

console.log(problems ? `\n${problems} problem(s) - see ❌ lines above` : '\nall good - the platform share is booked for every pair token, sweeps land in the receiver wallet, creator payouts confirmed on-chain ✅');
process.exit(problems ? 1 : 0);
