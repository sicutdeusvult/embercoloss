// Transfer the on-chain creator of EVERY pool whose current creator is a key you provide, to one wallet.
//   CREATOR_KEYPAIRS=<base58>,<base58>,... node scripts/solana-transfer-creator-all.mjs --to <wallet> [--dry]
//   CREATOR_KEYPAIRS=<base58 of the wallet they were moved to> node scripts/solana-transfer-creator-all.mjs --revert [--dry]   → undo: each pool goes back to its previous creator (from creatorHistory)
// Pools created by other people are listed as "skipped (creator not ours)" - the program will not accept a transfer for them.
// Afterwards the launch records are updated in bulk (creatorWallet = new wallet) so the keeper pays the right place.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { listLaunches, saveLaunches, dbcClient, solanaConnection, withPriorityFee, sendRaw, platformKeypair } from '../solana/dbc.mjs';
const args = process.argv.slice(2); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; }; const dry = args.includes('--dry'); const revert = args.includes('--revert'); const to = val('--to', '');
if (!to && !revert) { console.error('usage: CREATOR_KEYPAIRS=<base58>[,<base58>…] node scripts/solana-transfer-creator-all.mjs --to <wallet> [--dry]'); process.exit(1); }
const keys = new Map(); try { keys.set(platformKeypair().publicKey.toBase58(), platformKeypair()); } catch {}
for (const s of String(process.env.CREATOR_KEYPAIRS || '').split(',').map(x => x.trim()).filter(Boolean)) { try { const k = Keypair.fromSecretKey(bs58.decode(s)); keys.set(k.publicKey.toBase58(), k); } catch { console.error('a CREATOR_KEYPAIRS entry is not valid base58'); process.exit(1); } }
console.log(`signing keys: ${[...keys.keys()].join(', ')}\n${revert ? 'REVERT: each pool back to its previous creator' : `target creator: ${to}`}${dry ? ' · DRY' : ''}\n`);
const c = dbcClient(); const conn = solanaConnection(); const all = listLaunches(); let moved = 0, already = 0, skipped = 0, failed = 0;
for (const l of all) {
  let onchain = ''; try { const st = await c.state.getPool(new PublicKey(l.pool)); onchain = (st?.poolState || st)?.creator?.toBase58?.() || ''; } catch { skipped++; continue; }
  // where should this pool go? --to: the target; --revert: the `from` of the last transfer we made (only if the pool is still where we moved it)
  let dest = to; if (revert) { const last = (l.creatorHistory || []).slice(-1)[0]; if (!last || last.to !== onchain) { skipped++; continue; } dest = last.from; }
  if (onchain === dest) { already++; if (l.creatorWallet !== dest) l.creatorWallet = dest; continue; }
  const signer = keys.get(onchain); if (!signer) { skipped++; continue; }
  if (dry) { console.log(`  would transfer ${l.symbol.padEnd(10)} ${l.pool} · ${onchain.slice(0, 6)}… → ${dest.slice(0, 6)}…`); moved++; continue; }
  try { const tx = await c.creator.transferPoolCreator({ pool: new PublicKey(l.pool), creator: signer.publicKey, newCreator: new PublicKey(dest) }); withPriorityFee(tx); tx.feePayer = signer.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(signer); const sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); l.creatorWallet = dest; l.creatorHistory = [...(l.creatorHistory || []), { at: Math.floor(Date.now() / 1000), from: onchain, to: dest, sig, revert }]; moved++; console.log(`  ✅ ${l.symbol.padEnd(10)} ${onchain.slice(0, 6)}… → ${dest.slice(0, 6)}… · ${sig}`); }
  catch (e) { failed++; console.log(`  ✗ ${l.symbol.padEnd(10)} ${String(e?.message || e).slice(0, 120)}`); }
}
if (!dry && (moved || already)) saveLaunches(all);
console.log(`\n${moved} transferred · ${already} already in place · ${skipped} skipped (creator not ours / nothing to revert) · ${failed} failed`); process.exit(0);
