// Prove the on-chain referral: build a real curve buy with a referral account for a given buyer, SIMULATE it on your RPC,
// and read the referral account's balance delta from the simulation - no signature, nothing moves.
//   npm run smoke:referral -- --pool <pool-or-mint> --buyer <wallet holding the pair token> --ref <referrer wallet> [--amount 1]
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey, Transaction } from '@solana/web3.js';
import { solanaConnection, listLaunches, prepareSwap, referralAccountFor, REFERRAL_SHARE_OF_TAX } from '../solana/dbc.mjs';
const args = process.argv.slice(2); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const key = val('--pool', ''), buyer = val('--buyer', ''), ref = val('--ref', ''); const amount = Number(val('--amount', 1));
if (!key || !buyer || !ref) { console.error('usage: --pool <pool-or-mint> --buyer <wallet> --ref <wallet> [--amount <pair units>]'); process.exit(1); }
const l = listLaunches().find(x => x.pool === key || x.mint === key); if (!l) { console.error('not an Ember launch'); process.exit(1); } if (l.graduated) { console.error('graduated - referral only applies on the curve'); process.exit(1); }
const conn = solanaConnection(); const dec = l.quoteDecimals || 9; const raw = BigInt(Math.round(amount * 10 ** dec)).toString();
const ok = m => console.log(`  ✅ ${m}`), bad = m => console.log(`  ❌ ${m}`);
console.log(`Smoke referral: buy ${amount} ${l.quoteTicker} of ${l.symbol} as ${buyer.slice(0, 6)}… referred by ${ref.slice(0, 6)}…\n`);
const r = await referralAccountFor(ref, buyer, l.quoteMint); if (!r) { bad('referral rejected (same as buyer, platform, or invalid)'); process.exit(1); } ok(`referral token account ${r.ata.toBase58().slice(0, 8)}… (${r.createIx ? 'will be created in the tx' : 'exists'})`);
const p = await prepareSwap({ owner: buyer, pool: l.pool, amountIn: raw, swapBaseForQuote: false, slippageBps: 500, config: l.config, referral: ref });
const tx = Transaction.from(Buffer.from(p.transaction, 'base64')); const hasRef = tx.instructions.some(ix => ix.keys.some(k => k.pubkey.equals(r.ata))); hasRef ? ok('swap instruction carries the referral account') : bad('referral account missing from the swap instruction');
const sim = await conn.simulateTransaction(tx, undefined, [r.ata]); if (sim.value.err) { bad(`simulation failed: ${JSON.stringify(sim.value.err)}`); for (const x of (sim.value.logs || []).slice(-8)) console.log('     ' + x); process.exit(1); }
const acct = sim.value.accounts?.[0]; let got = null; if (acct?.data) { try { const buf = Buffer.from(acct.data[0], 'base64'); got = Number(buf.readBigUInt64LE(64)) / 10 ** dec; } catch {} }
const expected = amount * ((l.feeBps || 200) / 10_000) * REFERRAL_SHARE_OF_TAX;
ok(`simulation OK · ${sim.value.unitsConsumed?.toLocaleString()} CU`); (got !== null ? ok : bad)(`referral account after the trade: ${got ?? '?'} ${l.quoteTicker} (expected ≈ +${expected.toFixed(6)} = 4% of the ${(l.feeBps || 200) / 100}% tax)`);
process.exit(0);
