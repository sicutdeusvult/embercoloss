// 💵 X Money off-ramp (ui.119): move the USDC the keeper reserved for the handles from the platform wallet to the exchange deposit address,
// and record the move in the ledger so the reserve stays right. The sale for USD, the bank withdrawal and the X Money top-up happen on the
// exchange and in X Money; record them with --record when they are done by hand. Dry by default: nothing moves without --go.
//   npm run xmoney:offramp                              what is reserved, what has moved, what a batch would send
//   npm run xmoney:offramp -- --usd 250 --go            send $250 USDC to XMONEY_OFFRAMP_ADDRESS (the exchange's USDC-on-Solana deposit) and record it
//   npm run xmoney:offramp -- --all --go                send everything reserved (up to --max-usd, default 2,000)
//   npm run xmoney:offramp -- --record 100 --sig <tx> --note "Kraken batch 2" --go   record a move made by hand (nothing is sent)
// Env: XMONEY_OFFRAMP_ADDRESS (the deposit address; the platform wallet, program addresses and an address with no USDC account are refused),
//      XMONEY_OFFRAMP_MAX_USD (default 2000 per run). The exchange side (sell USDC → USD, ACH out) is not automated here: exchanges want
//      their own API keys with withdrawal rights, and those never belong in this repository or the server env.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { flag, opt } = parseArgs(process.argv, ['usd', 'record', 'sig', 'note', 'max-usd']);
const go = flag('go'); const by = `shell:${process.env.USER || process.env.RENDER_SERVICE_NAME || 'operator'}`;
const XM = await import('../solana/xmoney.mjs');
const usd = n => `$${Number(n || 0).toFixed(2)}`;
const reserved = Number(XM.reservedUsdcRaw()) / 1e6; const moved = XM.adminView().movedUsd;
console.log(`reserved for the handles in the platform wallet: ${usd(reserved)} USDC · moved to the exchange so far: ${usd(moved)} · sender @${XM.XMONEY.sender}`);

if (opt('record')) {
  const amt = Number(opt('record')); if (!(amt > 0)) { console.error('--record <usd>'); process.exit(1); }
  console.log(`record ${usd(amt)} moved by hand${opt('sig') ? ` (${opt('sig')})` : ''}${opt('note') ? ` · ${opt('note')}` : ''}`);
  if (!go) { console.log('(dry: add --go)'); process.exit(0); }
  const r = XM.offramped(BigInt(Math.round(amt * 1e6)), { sig: opt('sig'), by, note: opt('note') || 'recorded by hand' }); console.log(`recorded · reserved now ${usd(r.reservedUsd)}`); process.exit(0);
}

const to = String(process.env.XMONEY_OFFRAMP_ADDRESS || '').trim();
const maxUsd = Number(opt('max-usd') || process.env.XMONEY_OFFRAMP_MAX_USD || 2000);
const want = flag('all') ? Math.min(reserved, maxUsd) : Math.min(Number(opt('usd') || 0), maxUsd);
if (!(want > 0)) { console.log(`\nnothing to send: give --usd <amount> or --all (max ${usd(maxUsd)} per run, XMONEY_OFFRAMP_MAX_USD)`); process.exit(0); }
if (want > reserved + 1e-6) { console.error(`only ${usd(reserved)} is reserved; refusing to move ${usd(want)} (the rest of the wallet's USDC belongs to other modules)`); process.exit(1); }
if (!to) { console.error('XMONEY_OFFRAMP_ADDRESS is not set: the exchange\'s USDC (Solana) deposit address. Set it in the server env, never in the repository.'); process.exit(1); }

const D = await import('../solana/dbc.mjs'); const { PublicKey, Transaction } = await import('@solana/web3.js');
const { getAssociatedTokenAddressSync, createTransferCheckedInstruction, getAccount, TOKEN_PROGRAM_ID } = await import('@solana/spl-token');
const platform = D.platformKeypair(); const conn = D.solanaConnection(); const USDC = new PublicKey(D.USDC_MINT); const dest = new PublicKey(to);
if (dest.equals(platform.publicKey)) { console.error('refused: the destination is the platform wallet'); process.exit(1); }
const fromAta = getAssociatedTokenAddressSync(USDC, platform.publicKey, false, TOKEN_PROGRAM_ID); const toAta = getAssociatedTokenAddressSync(USDC, dest, true, TOKEN_PROGRAM_ID);
const have = Number((await getAccount(conn, fromAta, 'confirmed', TOKEN_PROGRAM_ID)).amount) / 1e6;
let destOk = false; try { await getAccount(conn, toAta, 'confirmed', TOKEN_PROGRAM_ID); destOk = true; } catch {}
console.log(`platform wallet holds ${usd(have)} USDC · destination ${to} ${destOk ? 'has a USDC account' : 'has NO USDC account (exchange deposit addresses always do: check the address)'}`);
if (!destOk) process.exit(1);
if (have + 1e-6 < want) { console.error(`the wallet holds ${usd(have)} USDC, less than the ${usd(want)} reserved: a round was spent elsewhere. Move what is there (--usd ${Math.floor(have * 100) / 100}) and look at the keeper log.`); process.exit(1); }
console.log(`\nsend ${usd(want)} USDC → ${to}`);
if (!go) { console.log('(dry: add --go)'); process.exit(0); }
const raw = BigInt(Math.round(want * 1e6)); const tx = new Transaction(); tx.add(createTransferCheckedInstruction(fromAta, USDC, toAta, platform.publicKey, raw, 6, [], TOKEN_PROGRAM_ID));
D.withPriorityFee?.(tx); tx.feePayer = platform.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(platform);
const sig = await D.sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight });
const r = XM.offramped(raw, { sig, by, note: opt('note') || `off-ramp batch → ${to.slice(0, 6)}…` });
console.log(`sent: https://solscan.io/tx/${sig}\nrecorded · reserved now ${usd(r.reservedUsd)}\nnext: sell it for USD on the exchange, withdraw to the bank behind @${XM.XMONEY.sender}'s X Money, then pay what is due (npm run xmoney:queue).`);
