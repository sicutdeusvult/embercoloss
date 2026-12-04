// Smoke test for "pay holders in another token" (e.g. MET → $EMBER). Read-only safe: quotes on Jupiter, builds the exact swap
// transaction the keeper would send, and SIMULATES it on-chain via your RPC - no signature, nothing moves.
//   npm run smoke:pay -- --pool <pool-or-mint>            (uses the coin's pair, its pending holder share, its payMint or $EMBER)
//   npm run smoke:pay -- --in <mint> --out <mint> --amount <ui amount>
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey, VersionedTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { solanaConnection, platformPubkey, listLaunches, loadQuoteRegistry, prepareEntrySwap, jupiterUsdPrice } from '../solana/dbc.mjs';
import { readModeState } from '../solana/modes.mjs';
const args = process.argv.slice(2); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const EMBER = '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6'; const conn = solanaConnection(); const platform = platformPubkey(); const reg = loadQuoteRegistry().quotes; const q = m => reg.find(x => x.mint === m);
let inMint, outMint, amountUi, label = '';
const key = val('--pool', '');
if (key) { const l = listLaunches().find(x => x.pool === key || x.mint === key); if (!l) { console.error('not an Ember launch'); process.exit(1); } inMint = l.quoteMint; outMint = l.payMint || EMBER; const ps = readModeState()[l.pool] || {}; const pend = Number(ps.pendingRaw || 0) / 10 ** (l.quoteDecimals || 9); amountUi = Number(val('--amount', pend > 0 ? pend : 100)); label = `${l.symbol} · pair ${l.quoteTicker} · payMint ${l.payMint ? (q(l.payMint)?.ticker || l.payMint.slice(0, 6)) : '(none yet → testing $EMBER)'} · pending holder share ${pend.toFixed(4)} ${l.quoteTicker}`; }
else { inMint = val('--in', ''); outMint = val('--out', EMBER); amountUi = Number(val('--amount', 100)); if (!inMint) { console.error('usage: --pool <pool> | --in <mint> --out <mint> --amount <n>'); process.exit(1); } }
const inQ = q(inMint), outQ = q(outMint); const inDec = inQ?.decimals ?? 9, outDec = outQ?.decimals ?? 6; const amountRaw = BigInt(Math.round(amountUi * 10 ** inDec));
const ok = m => console.log(`  ✅ ${m}`), bad = m => console.log(`  ❌ ${m}`), warn = m => console.log(`  ⚠️  ${m}`);
console.log(`Smoke: ${inQ?.ticker || inMint.slice(0, 6)} → ${outQ?.ticker || outMint.slice(0, 6)} · ${amountUi} ${inQ?.ticker || ''} · signer ${platform.toBase58()}${label ? `\n  ${label}` : ''}\n`);
// 1) registry + prices
outQ ? ok(`${outQ.ticker} is a registered pair token (${outQ.decimals} dec, ${outQ.tokenProgram})`) : bad(`${outMint} is not in the pair registry - register it first (solana:memes)`);
const [inUsd, outUsd] = await Promise.all([jupiterUsdPrice(inMint).catch(() => 0), jupiterUsdPrice(outMint).catch(() => 0)]); (inUsd > 0 && outUsd > 0) ? ok(`prices: ${inQ?.ticker} $${inUsd.toPrecision(4)} · ${outQ?.ticker} $${outUsd.toPrecision(6)}`) : bad('price feed missing for one side');
// 2) platform ATAs
for (const [m, d, n] of [[inMint, inDec, inQ?.ticker], [outMint, outDec, outQ?.ticker]]) { try { const info = await conn.getAccountInfo(new PublicKey(m)); const prog = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const a = await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(m), platform, false, prog), 'confirmed', prog); ok(`platform ${n} account holds ${(Number(a.amount) / 10 ** d).toLocaleString()}`); } catch { warn(`platform has no ${n} token account yet (Jupiter creates it in the swap - fine)`); } }
// 3) quote + route
let e; try { e = await prepareEntrySwap({ owner: platform.toBase58(), inputMint: inMint, outputMint: outMint, amountIn: amountRaw.toString(), slippageBps: 300 }); } catch (err) { bad(`quote failed: ${String(err?.message || err).slice(0, 120)}`); process.exit(1); }
if (e.skip) { bad(`no Jupiter route ${inQ?.ticker} → ${outQ?.ticker} for this amount`); process.exit(1); }
const outUi = Number(e.outAmount || e.expectedOut || 0) / 10 ** outDec; const impact = Number(e.priceImpactPct || 0); const legs = (e.route || e.routePlan || []).map(r => r.label || r.swapInfo?.label || r).slice(0, 4);
ok(`route: ${legs.length ? legs.join(' › ') : 'found'} · expect ≈ ${outUi.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${outQ?.ticker} ($${(outUi * outUsd).toFixed(2)} for $${(amountUi * inUsd).toFixed(2)} in)`);
(impact < 5 ? ok : impact < 15 ? warn : bad)(`price impact ${impact.toFixed(2)}%${impact >= 5 ? ' - large rounds will move the $EMBER price; consider smaller rounds' : ''}`);
// 4) simulate the exact transaction (unsigned; sigVerify off)
try { const tx = VersionedTransaction.deserialize(Buffer.from(e.transaction, 'base64')); const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  if (sim.value.err) { bad(`simulation failed: ${JSON.stringify(sim.value.err)}`); for (const l of (sim.value.logs || []).slice(-8)) console.log('     ' + l); process.exit(1); }
  ok(`on-chain simulation OK · ${sim.value.unitsConsumed?.toLocaleString() || '?'} compute units · ${(sim.value.logs || []).length} log lines`);
} catch (err) { bad(`simulation error: ${String(err?.message || err).slice(0, 140)}`); process.exit(1); }
console.log('\nRoute is live. The keeper would: swap the holder share exactly like this, then distribute the received ' + (outQ?.ticker || 'tokens') + ' pro-rata.');
process.exit(0);
