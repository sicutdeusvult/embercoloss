// 🎰 ui.271 · The YOLO coin wallet: one Solana keypair per coin, derived (HMAC-SHA512) from the platform key and the pool address, the way the
// Conviction and Paper Mill wallets are: nothing new is stored, the key is recoverable from the platform key and the pool, and
// `npm run yolo -- keys <coin> --reveal` prints it (use a private shell). The wallet holds the coin's JupUSD bank and a little SOL for fees and
// the payout queue's claim rent; the platform wallet funds both. Every move between the two is a plain SPL transfer, signed by the sender.
import { PublicKey, Transaction, SystemProgram, Keypair, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAccount, getMint, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { createHmac } from 'node:crypto';
import bs58 from 'bs58';
import { JUPUSD_MINT } from './yolo-venue.mjs';

export const TAG = 'ember-yolo:';
/** Pure given the secret: the coin's keypair. */
export function deriveCoinKeypair(secret32, pool) { const seed = createHmac('sha512', secret32).update(`${TAG}${pool}`).digest().subarray(0, 32); return Keypair.fromSeed(seed); }
async function platformSecret() { const { platformKeypair } = await import('./dbc.mjs'); return Buffer.from(platformKeypair().secretKey.slice(0, 32)); }
export async function coinKeypair(pool) { return deriveCoinKeypair(await platformSecret(), pool); }
/** The address and (with reveal) the private key of a coin's wallet, for the operator. */
export async function keysOf(pool, { reveal = false } = {}) { const kp = await coinKeypair(pool); return { account: kp.publicKey.toBase58(), ...(reveal ? { secretKey: bs58.encode(kp.secretKey), secretKeyJson: JSON.stringify([...kp.secretKey]) } : {}) }; }
async function conn() { return (await import('./dbc.mjs')).solanaConnection(); }
let mintInfo = null;
/** JupUSD's mint as the chain has it (program, decimals); read once. 6 decimals is what the docs' rounding implies; the chain is the authority. */
export async function jupUsdMint() {
  if (mintInfo) return mintInfo; const c = await conn(); const pk = new PublicKey(JUPUSD_MINT); const info = await c.getAccountInfo(pk); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  let decimals = 6; try { decimals = (await getMint(c, pk, 'confirmed', program)).decimals; } catch {} mintInfo = { mint: pk, program, decimals }; return mintInfo;
}
const ata = (mint, owner, program) => getAssociatedTokenAddressSync(mint, new PublicKey(owner), true, program);
export async function jupUsdBalance(owner) { const m = await jupUsdMint(); try { const a = await getAccount(await conn(), ata(m.mint, owner, m.program), 'confirmed', m.program); return Number(a.amount) / 10 ** m.decimals; } catch { return 0; } }
/** Any SPL token's balance of a wallet, in units (the mint's decimals read once per mint). */
const mintCache = new Map();
export async function tokenBalance(owner, mint) {
  const c = await conn(); let m = mintCache.get(mint); if (!m) { const pk = new PublicKey(mint); const info = await c.getAccountInfo(pk); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; let decimals = 6; try { decimals = (await getMint(c, pk, 'confirmed', program)).decimals; } catch {} m = { mint: pk, program, decimals }; mintCache.set(mint, m); }
  try { const a = await getAccount(c, ata(m.mint, owner, m.program), 'confirmed', m.program); return Number(a.amount) / 10 ** m.decimals; } catch { return 0; }
}
export async function solBalance(owner) { return (await (await conn()).getBalance(new PublicKey(owner))) / LAMPORTS_PER_SOL; }
async function sendTx(tx, signers) { const { send } = await import('./modes.mjs'); return send(tx, signers); }
/** JupUSD from one of our wallets to another (creates the destination account), amount in dollars. */
export async function moveJupUsd(fromKp, toPubkey, usd) {
  const m = await jupUsdMint(); const raw = BigInt(Math.round(Number(usd) * 10 ** m.decimals)); if (raw <= 0n) return { sig: '', raw: 0n }; const to = new PublicKey(toPubkey);
  const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(fromKp.publicKey, ata(m.mint, to, m.program), to, m.mint, m.program), createTransferCheckedInstruction(ata(m.mint, fromKp.publicKey, m.program), m.mint, ata(m.mint, to, m.program), fromKp.publicKey, raw, m.decimals, [], m.program));
  const sig = await sendTx(tx, [fromKp]); return { sig, raw, usd: Number(raw) / 10 ** m.decimals };
}
/** SOL for fees and claim rent, from the platform wallet, when the coin wallet is under the floor. */
export async function ensureGas(kp, { floor = 0.01, topUp = 0.02 } = {}) {
  const c = await conn(); const bal = await c.getBalance(kp.publicKey); if (bal >= floor * LAMPORTS_PER_SOL) return { sig: '', sol: bal / LAMPORTS_PER_SOL };
  const { platformKeypair } = await import('./dbc.mjs'); const plat = platformKeypair(); const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: plat.publicKey, toPubkey: kp.publicKey, lamports: Math.round(topUp * LAMPORTS_PER_SOL) }));
  const sig = await sendTx(tx, [plat]); return { sig, sol: (bal + Math.round(topUp * LAMPORTS_PER_SOL)) / LAMPORTS_PER_SOL };
}
/** A signed transaction's bytes to the RPC (the venue's co-signed open or close). Returns the signature once confirmed. */
export async function sendRaw(bytes, opts = {}) { const D = await import('./dbc.mjs'); return D.sendRaw(bytes, opts); }
/** The RPC's word on a signature the service submitted for us: true once confirmed, false when it expired or failed. */
export async function confirmSig(sig, { lastValidBlockHeight, timeoutMs = 60_000 } = {}) { const D = await import('./dbc.mjs'); try { await D.confirmSignature(sig, { lastValidBlockHeight, timeoutMs }); return true; } catch { return false; } }
