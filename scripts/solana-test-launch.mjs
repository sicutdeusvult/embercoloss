// End-to-end launch smoke on mainnet with a throwaway creator keypair: prepare → sign → submit → first buy → read state.
// node scripts/solana-test-launch.mjs --quote <mint> [--name "Test" --symbol TEST --mode holders --holders 5000 --grad 25000 --fee 200 --buy 0.01] [--shield 7500:20] [--dyn] [--airdrop 10] [--shape rocket] [--dry|--simulate]
// --shape classic|steady|rocket|wall (ui.65) launches on a shaped 16-segment curve. NOTE: prepareLaunch creates a never-seen config ON CHAIN (platform pays the
// rent, about 0.01 SOL) before anything is signed, so --dry / --simulate with a new shape+pair+cap combination still creates that config (it is then reused by
// every later launch with the same parameters). To ask the program's verdict without creating anything, use: npm run config:probe -- --quote <mint> --shape all
// env: SOLANA_RPC_URL, SOLANA_PLATFORM_KEYPAIR, SOLANA_TEST_CREATOR_KEYPAIR (base58 or JSON array; funded with the quote + SOL for rent)
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { loadProjectEnv } from './load-env.mjs';
import { solanaConnection, loadQuoteRegistry, prepareLaunch, submitLaunch, poolState, prepareSwap, quoteSwap, submitSigned } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; }; const dry = args.includes('--dry'), simulate = args.includes('--simulate');
const rawKp = String(process.env.SOLANA_TEST_CREATOR_KEYPAIR || '').trim(); if (!rawKp) throw new Error('SOLANA_TEST_CREATOR_KEYPAIR missing');
const creator = rawKp.startsWith('[') ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(rawKp))) : Keypair.fromSecretKey(bs58.decode(rawKp));
const quoteMint = val('--quote', ''); const q = loadQuoteRegistry().quotes.find(x => x.mint === quoteMint); if (!q) throw new Error('quote not registered - run npm run solana:stocks first');
const body = { creatorWallet: creator.publicKey.toBase58(), name: val('--name', 'Ember Test'), symbol: val('--symbol', 'EMBT'), uri: val('--uri', 'https://example.com/ember-test.json'), quoteMint, feeBps: Number(val('--fee', 200)), graduateUsd: Number(val('--grad', 35000)), mode: val('--mode', 'keep'), holdersBps: Number(val('--holders', 10000)), payInQuote: !args.includes('--pay-sol') };
console.log(`creator ${creator.publicKey.toBase58()} · quote ${q.ticker} (${q.decimals} dec) · ${JSON.stringify({ ...body, creatorWallet: undefined })}`);
const sh = val('--shield', ''); body.addons = { shield: sh ? { peakBps: Number(sh.split(':')[0]), minutes: Number(sh.split(':')[1] || 20) } : null, volatilityFee: args.includes('--dyn'), airdropPct: Number(val('--airdrop', 0)), curveShape: val('--shape', 'classic') };
const prep = await prepareLaunch(body); console.log(`prepared pool ${prep.pool} · mint ${prep.mint} · opens at ${prep.openQuote.toFixed(6)} ${q.ticker} · graduates at ${prep.graduateQuote.toFixed(4)} ${q.ticker} ($${prep.graduateUsd}) · tax ${prep.feeBps / 100}% · module ${prep.mode} · shape ${body.addons.curveShape} · config ${prep.config}`);
if (dry) process.exit(0);
const conn = solanaConnection(); const tx = Transaction.from(Buffer.from(prep.transaction, 'base64')); tx.partialSign(creator);
if (simulate) { const sim = await conn.simulateTransaction(tx); console.log(sim.value.err ? `simulation FAILED ${JSON.stringify(sim.value.err)}\n${(sim.value.logs || []).slice(-12).join('\n')}` : `simulation OK · ${sim.value.unitsConsumed} CU`); process.exit(sim.value.err ? 1 : 0); }
const launched = await submitLaunch({ launchId: prep.launchId, signedTransaction: tx.serialize({ requireAllSignatures: false }).toString('base64') }); console.log(`launched ✅ ${launched.signature}`);
/* 🟣 a DLMM Pro launch: the platform has opened the pool by now, and trading opens for everyone a few seconds on; the first buy below waits for that (and for the block after it, which pays the normal tax) */
if (launched.engine === 'dlmm') { const o = launched.opening || {}; console.log(`DLMM Pro · cost ${prep.launchCost?.sol?.toFixed(4)} SOL · pool ${o.stage}${o.error ? ` (${o.error})` : ''}${o.opensAt ? ` · trading opens ${new Date(o.opensAt * 1000).toISOString()}` : ''}${o.missedOpening ? ' · the liquidity landed after the opening point' : ''}`);
  { /* 🟣 the launchpad's mark, for a look on an explorer: the launch signer signs the transaction that made the coin and the one that made the pool, with the memo ember-launchpad:<SYMBOL> */
    const D = await import('../solana/dbc.mjs'); const rec = D.listLaunches().find(x => x.pool === launched.pool); let signer = ''; try { signer = D.launchSignerKeypair().publicKey.toBase58(); } catch {}
    console.log(`launch signer ${signer || '?'} · signed the coin's transaction ${launched.signature}${rec?.dlmm?.poolSig ? ` and the pool's ${rec.dlmm.poolSig}${rec.dlmm.launchSigner && rec.dlmm.launchSigner !== signer ? ` (as ${rec.dlmm.launchSigner})` : ''}` : ' · the pool\'s transaction is not on record yet'} · memo ember-launchpad:${rec?.symbol || body.symbol}`); }
  if (o.stage !== 'live') { console.log('the opening is not finished: npm run dlmm -- resume, then npm run dlmm -- status'); process.exit(1); } for (let left = o.opensAt + 3 - Math.floor(Date.now() / 1000); left > 0; left = o.opensAt + 3 - Math.floor(Date.now() / 1000)) await new Promise(r => setTimeout(r, Math.min(left, 5) * 1000)); }
const st = await poolState(launched.pool, prep.config); console.log(`pool · quoteReserve ${st.quoteReserve} · threshold ${st.migrationThreshold} · migrated ${st.isMigrated}`);
const buy = Number(val('--buy', 0)); if (buy > 0) { const amountIn = String(Math.floor(buy * 10 ** q.decimals)); const quote = await quoteSwap({ pool: launched.pool, amountIn, swapBaseForQuote: false, config: prep.config }); console.log(`buy ${buy} ${q.ticker} → ${Number(quote.amountOut) / 1e6} ${body.symbol} (min ${Number(quote.minimumAmountOut) / 1e6})`); const sw = await prepareSwap({ owner: creator.publicKey.toBase58(), pool: launched.pool, amountIn, swapBaseForQuote: false, config: prep.config }); const stx = Transaction.from(Buffer.from(sw.transaction, 'base64')); stx.partialSign(creator); const r = await submitSigned(stx.serialize().toString('base64')); console.log(`bought ✅ ${r.signature}`); }
console.log(`open http://localhost:4173/t/${launched.pool}`);
