// Transfer a DBC pool's on-chain creator, signed by the CURRENT creator's key (not the platform key).
//   CREATOR_KEYPAIR=<base58 secret of the current creator> npm run solana:transfer-creator -- <pool-or-mint> --to <new creator wallet> [--dry]
// Afterwards run:  npm run solana:set-mode -- <pool-or-mint> --mode <current mode> [--holders N] --creator <new creator>   (updates the record)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { listLaunches, dbcClient, solanaConnection, withPriorityFee, sendRaw } from '../solana/dbc.mjs';
const args = process.argv.slice(2); const key = args.find(a => !a.startsWith('--')); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; }; const dry = args.includes('--dry');
const to = val('--to', ''); const secret = process.env.CREATOR_KEYPAIR || ''; if (!key || !to || !secret) { console.error('usage: CREATOR_KEYPAIR=<base58> npm run solana:transfer-creator -- <pool-or-mint> --to <wallet> [--dry]'); process.exit(1); }
const l = listLaunches().find(x => x.pool === key || x.mint === key); if (!l) { console.error('not an Ember launch'); process.exit(1); }
if (l.engine === 'dlmm') { console.error(`${l.symbol} lives in a Meteora DLMM Pro launch pool, which has no creator role to transfer on chain. The creator the keeper pays is the one on the record: npm run council:set -- ${l.mint} --creator ${to} --go  (or a Council CTO vote)`); process.exit(1); } /* 🟣 */
let signer; try { signer = Keypair.fromSecretKey(bs58.decode(secret)); } catch { console.error('CREATOR_KEYPAIR is not a valid base58 secret key'); process.exit(1); }
const c = dbcClient(); const conn = solanaConnection(); const st = await c.state.getPool(new PublicKey(l.pool)); const onchain = (st?.poolState || st)?.creator?.toBase58?.() || '';
if (onchain !== signer.publicKey.toBase58()) { console.error(`refused: on-chain creator is ${onchain}; the key you provided is ${signer.publicKey.toBase58()}`); process.exit(1); }
console.log(`${l.symbol}: creator ${onchain} → ${to}${dry ? ' (dry)' : ''}`); if (dry) process.exit(0);
const tx = await c.creator.transferPoolCreator({ pool: new PublicKey(l.pool), creator: signer.publicKey, newCreator: new PublicKey(to) }); withPriorityFee(tx); tx.feePayer = signer.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(signer);
const sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); console.log(`transferred · ${sig}\nnow update the record: npm run solana:set-mode -- ${l.mint} --mode ${l.mode}${l.mode === 'holders' ? ` --holders ${l.holdersBps || 10000}` : ''} --creator ${to}`); process.exit(0);
