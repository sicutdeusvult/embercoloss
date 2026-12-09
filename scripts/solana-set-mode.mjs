// Change a coin's fee module. Only allowed when the coin's creator IS the platform wallet (our own coins) - creators' modules
// are "set once, runs forever" and this script refuses to touch them without --force.
//   node scripts/solana-set-mode.mjs <pool-or-mint> --mode holders [--holders 10000] [--sol]     (holders share in bps; --sol pays SOL)
//   node scripts/solana-set-mode.mjs <pool-or-mint> --mode keep
//   --pay-mint <mint>    pay holders in that token instead of the pair token (swapped via Jupiter each round), e.g. $EMBER
//   --creator <wallet>   also transfer the pool's CREATOR on-chain (DBC transferPoolCreator, signed by the current creator = platform)
//                        so the non-holder remainder is paid to that wallet instead of being kept in the platform wallet.
// Takes effect at the next keeper tick; only fees claimed AFTER the switch follow the new module (reconcile respects this).
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey } from '@solana/web3.js';
import { listLaunches, saveLaunches, platformPubkey, platformKeypair, dbcClient, solanaConnection, withPriorityFee, sendRaw, invalidateMarkets } from '../solana/dbc.mjs';
import { recordPayout } from '../solana/ledger.mjs';
import { dlmmModeRule } from '../solana/pro-core.mjs';
const args = process.argv.slice(2); const key = args[0]; const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const mode = val('--mode', '') || (val('--creator', '') ? '__keep__' : ''); /* --creator alone keeps the current module */ const MODES = ['keep', 'holders', 'burn', 'lotto', 'split', 'dip', 'bounty', 'lp'];
if (!key || (mode !== '__keep__' && !MODES.includes(mode))) { console.error(`usage: node scripts/solana-set-mode.mjs <pool-or-mint> --mode ${MODES.join('|')} [--holders <bps>] [--sol] [--force]\n       node scripts/solana-set-mode.mjs <pool-or-mint> --creator <wallet> --force        (change the creator wallet only)`); process.exit(1); }
const all = listLaunches(); const l = all.find(x => x.pool === key || x.mint === key); if (!l) { console.error('not an Ember launch'); process.exit(1); }
const platform = platformPubkey().toBase58();
// ownership is decided by the ON-CHAIN creator of the pool, not by the record
let onchainCreator = ''; if (l.engine === 'dlmm') onchainCreator = String(l.dlmm?.creator || l.creatorWallet || ''); /* 🟣 a DLMM Pro pool's own creator field: the wallet that signed the launch */ else try { const st0 = await dbcClient().state.getPool(new PublicKey(l.pool)); onchainCreator = (st0?.poolState || st0)?.creator?.toBase58?.() || ''; } catch {}
if (onchainCreator !== platform && !args.includes('--force')) { console.error(`refused: ${l.symbol}'s on-chain creator is ${onchainCreator || 'unknown'}, not the platform. Creators' modules are immutable. (--force overrides - don't.)`); process.exit(1); }
const modeFinal = mode === '__keep__' ? l.mode : mode;
{ const why = modeFinal !== l.mode ? dlmmModeRule(l, modeFinal) : ''; if (why) { console.error(why); process.exit(1); } } /* 🟣 */
if (modeFinal === 'lotto' && (l.feeBps || 200) !== 300) { console.error('lotto needs the 3% tax, which is fixed on-chain for this coin'); process.exit(1); }
if (Number(l.toll?.bps) > 0 && modeFinal !== l.mode && !args.includes('--force')) { console.error(`${l.symbol} is a Toll coin (${l.toll.bps / 100}% on every transfer, in the mint): off its module the toll is still withheld and the keeper burns it. --force to do it anyway`); process.exit(1); } /* ui.257 */
const before = { mode: l.mode, holdersBps: l.holdersBps, payInQuote: l.payInQuote }; const at = Math.floor(Date.now() / 1000); const dry = args.includes('--dry');
const newCreator = val('--creator', '');
if (newCreator) {
  let nc; try { nc = new PublicKey(newCreator); } catch { console.error('bad --creator address'); process.exit(1); }
  if (l.engine === 'dlmm') { /* 🟣 a DLMM Pro pool has no creator role to hand over on chain: the creator on the record is the wallet the keeper pays */
    if (dry) console.log(`(dry) would set the creator on the record: ${l.creatorWallet} → ${nc.toBase58()} (nothing to sign: a DLMM Pro pool has no creator role on chain)`);
    else { const from = l.creatorWallet; l.creatorWallet = nc.toBase58(); l.creatorHistory = [...(l.creatorHistory || []), { at, from, to: nc.toBase58() }]; console.log(`creator on the record: ${from} → ${nc.toBase58()} (a DLMM Pro pool has no creator role on chain; the keeper pays the creator on the record)`); } }
  else if (nc.toBase58() === platform) { const c = dbcClient(); const st = await c.state.getPool(new PublicKey(l.pool)); const ps = st?.poolState || st; const onchain = ps?.creator?.toBase58?.(); if (l.creatorWallet !== onchain) { console.log(`record said creator ${l.creatorWallet}, on-chain it is ${onchain} - ${dry ? '(dry) would reset' : 'resetting'} the record to the on-chain creator`); if (!dry) l.creatorWallet = onchain; } else console.log('creator already is the platform wallet - nothing to transfer'); }
  else { const owner = platformKeypair(); const conn = solanaConnection(); const c = dbcClient(); const st = await c.state.getPool(new PublicKey(l.pool)); const ps = st?.poolState || st; const onchain = ps?.creator?.toBase58?.();
    if (onchain !== owner.publicKey.toBase58()) { console.error(`refused: on-chain creator is ${onchain}, not the platform keypair - only the current creator can transfer`); process.exit(1); }
    if (dry) console.log(`(dry) would transfer pool creator ${onchain} → ${nc.toBase58()}`);
    else { const tx = await c.creator.transferPoolCreator({ pool: new PublicKey(l.pool), creator: owner.publicKey, newCreator: nc }); withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner); const sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); console.log(`pool creator transferred on-chain → ${nc.toBase58()} · ${sig}`); }
    if (!dry) { l.creatorWallet = nc.toBase58(); l.creatorHistory = [...(l.creatorHistory || []), { at, from: onchain, to: nc.toBase58() }]; } }
}
if (dry) { console.log(`(dry) would set ${l.symbol}: ${before.mode} → ${modeFinal}${modeFinal === 'holders' ? ` · ${Number(val('--holders', 10000)) / 100}% to holders` : ''}. Nothing written.`); process.exit(0); }
l.mode = modeFinal; if (modeFinal === 'holders' || modeFinal === 'bounty') l.holdersBps = Math.max(1000, Math.min(10000, Number(val('--holders', 10000)))); l.payInQuote = !args.includes('--sol'); const pm = val('--pay-mint', ''); l.payMint = pm && pm !== l.quoteMint ? pm : null; l.modeChangedAt = at; l.modeHistory = [...(l.modeHistory || []), { at, from: before.mode, to: mode, holdersBps: l.holdersBps }];
saveLaunches(all); invalidateMarkets();
recordPayout({ kind: 'note', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, note: `module changed ${before.mode} → ${modeFinal}${modeFinal === 'holders' ? ` (${l.holdersBps / 100}% to holders, ${l.payInQuote ? l.quoteTicker : 'SOL'})` : ''}`, at });
console.log(`${l.symbol}: ${before.mode} → ${modeFinal}${newCreator ? ` · creator payouts → ${l.creatorWallet}` : ''}${modeFinal === 'holders' ? ` · ${l.holdersBps / 100}% to holders · paid in ${l.payInQuote ? (l.payMint ? `${l.payMint.slice(0, 6)}… (pay token)` : l.quoteTicker) : 'SOL'}` : ''}. Live from the next keeper tick (:00/:15/:30/:45). Fees claimed before ${new Date(at * 1000).toUTCString()} stay under the old rule.`);
process.exit(0);
