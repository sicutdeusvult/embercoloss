// Claim ONLY the bonding-curve (DBC) partner trading fees, pool by pool, into the platform wallet - including on coins that
// already graduated (the fees from the last swaps before migration stay in the curve's partner bucket until claimed). No DAMM v2 claims, no
// payouts. Each claim is written to the ledger and the creator side (80%) is PARKED in that coin's module state, so the
// service keeper routes it at the next :00/:15/:30/:45 exactly as if it had claimed itself - the books stay consistent.
//   npm run solana:claim-dbc                 → claims every curve pool with ≥ $0.25 unclaimed
//   npm run solana:claim-dbc -- --dry        → lists what would be claimed
//   npm run solana:claim-dbc -- --min 1      → only pools with ≥ $1 unclaimed
//   npm run solana:claim-dbc -- --pool <pool-or-mint>
// Needs SOLANA_PLATFORM_KEYPAIR (run it in the Render shell, where the ledger lives).
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey } from '@solana/web3.js';
import BN from 'bn.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { dbcClient, claimPartnerFeeTx, listLaunches, platformKeypair, solanaConnection, jupiterUsdPrice, withPriorityFee, sendRaw, invalidateMarkets } from '../solana/dbc.mjs';
import { readModeState, writeModeState } from '../solana/modes.mjs';
import { shareBpsFor } from '../solana/policy.mjs';
import { claimedInTx } from '../solana/keeper.mjs';
import { recordPayout } from '../solana/ledger.mjs';
const args = process.argv.slice(2); const dry = args.includes('--dry'); const minUsd = Number(args.includes('--min') ? args[args.indexOf('--min') + 1] : process.env.SOLANA_MIN_CLAIM_USD || 0.25); const only = args.includes('--pool') ? args[args.indexOf('--pool') + 1] : '';
// the module's share of the claim comes from policy (shareBpsFor): 40% Keep it / Split, 60% holder modules, 95% Stock Basket
let owner; try { owner = platformKeypair(); } catch { console.error('SOLANA_PLATFORM_KEYPAIR missing - run this in the Render shell.'); process.exit(1); }
const conn = solanaConnection(); const c = dbcClient(); const launches = listLaunches().filter(l => l.engine !== 'dlmm' /* 🟣 a DLMM Pro coin's fees are claimed by the keeper from its positions: npm run dlmm -- status <pool> */ && (!only || l.pool === only || l.mint === only));
console.log(`${dry ? 'DRY · ' : ''}DBC partner fee claims for ${owner.publicKey.toBase58()} · ${launches.length} pool(s) · min $${minUsd}\n`);
let claimedUsd = 0, n = 0, skipped = 0, failed = 0; const state = readModeState();
for (const l of launches) {
  try {
    const pool = await c.state.getPool(new PublicKey(l.pool)); const ps = pool?.poolState || pool; if (!ps) continue;
    const dec = l.quoteDecimals || 9; const pending = BigInt(ps.partnerQuoteFee?.toString?.() || '0'); if (pending <= 0n) { skipped++; continue; }
    const usd = await jupiterUsdPrice(l.quoteMint).catch(() => 0); const pendUsd = Number(pending) / 10 ** dec * usd; if (pendUsd < minUsd) { skipped++; continue; }
    if (dry) { console.log(`  ${l.symbol.padEnd(10)} would claim ${Number(pending) / 10 ** dec} ${l.quoteTicker} ($${pendUsd.toFixed(2)})`); claimedUsd += pendUsd; n++; continue; }
    const mintInfo = await conn.getAccountInfo(new PublicKey(l.quoteMint)); const program = mintInfo?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const ata = getAssociatedTokenAddressSync(new PublicKey(l.quoteMint), owner.publicKey, false, program);
    const tx = await claimPartnerFeeTx(l, { feeClaimer: owner.publicKey, maxBaseAmount: new BN(0), maxQuoteAmount: new BN(pending.toString()), client: c }); /* ui.188: v2 claim for transfer-hook pools */
    withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner);
    const sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); let got = null; try { got = await claimedInTx(sig, ata); } catch {} if (!(got > 0n)) got = pending;
    const at = Math.floor(Date.now() / 1000); recordPayout({ kind: 'claim', mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: usd, claimed: Number(got) / 10 ** dec, amount: 0, signature: sig, at, source: 'manual-dbc' });
    const routed = got * BigInt((await import('../solana/policy.mjs')).routeBpsFor(l)) / 10_000n; const s = state[l.pool] ||= {}; s.pendingRaw = (BigInt(s.pendingRaw || '0') + routed).toString(); writeModeState(state); // park the creator side for the keeper's next slot
    claimedUsd += Number(got) / 10 ** dec * usd; n++; console.log(`  ${l.symbol.padEnd(10)} claimed ${Number(got) / 10 ** dec} ${l.quoteTicker} ($${(Number(got) / 10 ** dec * usd).toFixed(2)}) · parked ${Number(routed) / 10 ** dec} for ${l.mode} · ${sig}`);
  } catch (e) { failed++; console.log(`  ${l.symbol.padEnd(10)} ✗ ${String(e?.message || e).slice(0, 110)}`); }
}
invalidateMarkets();
console.log(`\n${dry ? 'would claim' : 'claimed'} ${n} pool(s) · $${claimedUsd.toFixed(2)} · ${skipped} skipped (below $${minUsd}) · ${failed} failed`);
if (!dry && n) console.log('The creator side of each claim is parked; the service keeper pays it out at the next :00/:15/:30/:45.');
process.exit(0);
