// 👻 Ghost (ui.187): holder rewards paid to ONE-TIME addresses, so the chain never shows which wallet a reward went to.
//
// Stealth addresses on plain ed25519, nothing exotic: a holder "goes ghost" once by signing a fixed message with their wallet. From that signature
// the client derives two keys that never leave the browser: a SPEND scalar a (public A = a·G on the ed25519 curve) and a SCAN key s (x25519 pair).
// The holder registers the META-ADDRESS (A ‖ scanPub, 64 bytes, base58) with Ember; the server keeps that and nothing else.
//
// At payout time the keeper, for each ghost holder, draws a fresh ephemeral x25519 key r, computes shared = x25519(r, scanPub), the tweak
// t = H("ember-ghost-v1" ‖ shared) mod L, and the one-time address P = A + t·G. It pays P (SPL rewards: P's ATA, plus a few thousand lamports so P
// can pay its own fees later), and writes R = x25519(r) in a memo on the same transaction and in the public ghost log. Anyone can see "the platform
// paid some address P"; nobody can tell whose P is. The holder's client scans the log: for each R it computes t with its scan key, checks
// A + t·G against the destination, and for its own payouts derives the one-time scalar (a + t) mod L, with which it can sign a transfer out of P
// (a SWEEP) to any address, paying the fee from P's own lamports, so the sweep links P to nothing it did not choose.
//
// Server side this module is pure except for two files: the registry (.data/solana-ghost.json: wallet → meta) and the public log
// (.data/solana-ghost-payouts.json: R, destination, mint, amount, signature, when; NEVER the wallet). The same derivation lives in src/lib/ghost.ts.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import { ed25519, x25519 } from '@noble/curves/ed25519';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';

const L = ed25519.CURVE.n; const G = ed25519.ExtendedPoint.BASE;
const sha512 = (...parts) => { const h = createHash('sha512'); for (const p of parts) h.update(p); return h.digest(); };
const toScalar = buf => { let x = 0n; for (let i = buf.length - 1; i >= 0; i--) x = (x << 8n) + BigInt(buf[i]); return x % L; }; /* little-endian, like RFC 8032 */
const fromScalar = x => { const out = Buffer.alloc(32); let v = x; for (let i = 0; i < 32; i++) { out[i] = Number(v & 0xffn); v >>= 8n; } return out; };
const clamp = b => { const c = Buffer.from(b); c[0] &= 248; c[31] &= 127; c[31] |= 64; return c; };
export const GHOST_DOMAIN = 'ember-ghost-v1';
export const GHOST_MESSAGE = wallet => `Ember · ghost · v1 · ${wallet}`;
export const GHOST_REGISTER_MESSAGE = (wallet, meta) => `Ember · ghost · register · ${wallet} · ${meta}`;
/** Lamports sent along with every SPL ghost payout so the one-time address can pay its own sweep (fee + a margin). */
export const GHOST_DUST_LAMPORTS = BigInt(process.env.SOLANA_GHOST_DUST_LAMPORTS || 2_500_000);

/** The holder's keys from their wallet signature of GHOST_MESSAGE(wallet) (64 bytes). Deterministic: the same wallet derives the same keys on any device. */
export function deriveGhostKeys(signature) {
  const sig = Buffer.from(signature); if (sig.length !== 64) throw new Error('a 64-byte ed25519 signature is needed');
  const spendSeed = clamp(sha512(Buffer.from(`${GHOST_DOMAIN}:spend`), sig).subarray(0, 32)); const spend = toScalar(spendSeed); /* clamped like an ed25519 secret, then reduced */
  const scanPriv = clamp(sha512(Buffer.from(`${GHOST_DOMAIN}:scan`), sig).subarray(0, 32));
  const A = G.multiply(spend).toRawBytes(); const scanPub = x25519.getPublicKey(scanPriv);
  return { spend, spendPub: Buffer.from(A), scanPriv, scanPub: Buffer.from(scanPub), meta: bs58.encode(Buffer.concat([Buffer.from(A), Buffer.from(scanPub)])) };
}
export function parseMeta(meta) { let b; try { b = Buffer.from(bs58.decode(String(meta || ''))); } catch { return null; } if (b.length !== 64) return null; try { ed25519.ExtendedPoint.fromHex(b.subarray(0, 32)); } catch { return null; } return { spendPub: b.subarray(0, 32), scanPub: b.subarray(32, 64) }; }
const tweakOf = shared => toScalar(sha512(Buffer.from(GHOST_DOMAIN), Buffer.from(shared)));
/** A fresh one-time address for a meta-address: { address (base58 Solana key), ephemeral (base58 R) }. Each call draws a new r. */
export function oneTimeAddress(meta, ephemeralPriv = randomBytes(32)) {
  const m = typeof meta === 'string' ? parseMeta(meta) : meta; if (!m) throw new Error('bad ghost meta-address');
  const r = clamp(ephemeralPriv); const R = x25519.getPublicKey(r); const shared = x25519.getSharedSecret(r, m.scanPub); const t = tweakOf(shared);
  const P = ed25519.ExtendedPoint.fromHex(m.spendPub).add(G.multiply(t)); return { address: bs58.encode(Buffer.from(P.toRawBytes())), ephemeral: bs58.encode(Buffer.from(R)) };
}
/** Holder side: is this payout mine? Returns the one-time scalar when it is (the key that signs a sweep), else null. */
export function detect(keys, ephemeral, destination) {
  let R; try { R = bs58.decode(String(ephemeral)); } catch { return null; } if (R.length !== 32) return null;
  const shared = x25519.getSharedSecret(keys.scanPriv, R); const t = tweakOf(shared); const P = ed25519.ExtendedPoint.fromHex(keys.spendPub).add(G.multiply(t));
  if (bs58.encode(Buffer.from(P.toRawBytes())) !== String(destination)) return null; return (keys.spend + t) % L;
}
export const scalarPublicKey = scalar => new PublicKey(Buffer.from(G.multiply(scalar).toRawBytes()));
/** RFC 8032 signing with a raw scalar (the one-time key is a + t, which has no seed). Verifies with any ed25519 verifier, nacl included. */
export function signWithScalar(message, scalar) {
  const a = BigInt(scalar) % L; const A = Buffer.from(G.multiply(a).toRawBytes()); const prefix = sha512(Buffer.from(`${GHOST_DOMAIN}:nonce`), fromScalar(a));
  const r = toScalar(sha512(prefix, Buffer.from(message))); const Rp = Buffer.from(G.multiply(r).toRawBytes()); const k = toScalar(sha512(Rp, A, Buffer.from(message))); const S = (r + k * a) % L;
  return Buffer.concat([Rp, fromScalar(S)]);
}
export const verify = (message, signature, pubkey) => { try { return nacl.sign.detached.verify(Buffer.from(message), Buffer.from(signature), new PublicKey(pubkey).toBytes()); } catch { return false; } };
export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const ghostMemo = (ephemeral, signer) => new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: signer ? [{ pubkey: signer, isSigner: true, isWritable: false }] : [], data: Buffer.from(`ghost:${ephemeral}`, 'utf8') });

// ---------------------------------------------------------------- the registry and the public log
const dataDir = () => path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json'));
const regFile = () => path.resolve(process.env.SOLANA_GHOST_FILE || path.join(dataDir(), 'solana-ghost.json'));
const logFile = () => path.resolve(process.env.SOLANA_GHOST_LOG_FILE || path.join(dataDir(), 'solana-ghost-payouts.json'));
let regMem = null, regMtime = 0, logMem = null, logMtime = 0; const mtime = f => { try { return fs.statSync(f).mtimeMs || 0; } catch { return 0; } };
const loadReg = () => { const m = mtime(regFile()); if (!regMem || regMtime !== m) { regMem = readJsonSafe(regFile(), null) || { wallets: {} }; regMtime = m; } return regMem; };
const saveReg = () => { atomicWrite(regFile(), JSON.stringify(regMem)); regMtime = mtime(regFile()); };
const loadLog = () => { const m = mtime(logFile()); if (!logMem || logMtime !== m) { logMem = readJsonSafe(logFile(), null) || { next: 1, rows: [] }; logMtime = m; } return logMem; };
const saveLog = () => { atomicWrite(logFile(), JSON.stringify(logMem)); logMtime = mtime(logFile()); };
export const _resetGhostForTest = () => { regMem = null; logMem = null; regMtime = 0; logMtime = 0; };
/** Register (or refresh) a wallet's meta-address. The wallet signs GHOST_REGISTER_MESSAGE(wallet, meta), so only its owner can point rewards elsewhere. */
export function registerGhost({ wallet, meta, signature }) {
  let pk; try { pk = new PublicKey(String(wallet)); } catch { throw new Error('bad wallet'); } if (!PublicKey.isOnCurve(pk.toBytes())) throw new Error('a program-derived address cannot go ghost');
  if (!parseMeta(meta)) throw new Error('bad meta-address'); let sig; try { sig = bs58.decode(String(signature || '')); } catch { throw new Error('bad signature'); }
  if (!verify(GHOST_REGISTER_MESSAGE(pk.toBase58(), meta), sig, pk.toBase58())) throw new Error('the signature does not verify for this wallet');
  const reg = loadReg(); const prev = reg.wallets[pk.toBase58()]; const now = Math.floor(Date.now() / 1000); reg.wallets[pk.toBase58()] = { meta: String(meta), at: prev?.at || now, updatedAt: now }; saveReg(); return { wallet: pk.toBase58(), meta: String(meta), since: reg.wallets[pk.toBase58()].at, refreshed: Boolean(prev) };
}
export function unregisterGhost({ wallet, signature }) { let pk; try { pk = new PublicKey(String(wallet)); } catch { throw new Error('bad wallet'); } let sig; try { sig = bs58.decode(String(signature || '')); } catch { throw new Error('bad signature'); } if (!verify(`Ember · ghost · leave · ${pk.toBase58()}`, sig, pk.toBase58())) throw new Error('the signature does not verify for this wallet'); const reg = loadReg(); const had = Boolean(reg.wallets[pk.toBase58()]); delete reg.wallets[pk.toBase58()]; saveReg(); return { wallet: pk.toBase58(), removed: had }; }
export const ghostMetaOf = wallet => loadReg().wallets[String(wallet)]?.meta || '';
export const ghostStatus = wallet => { const r = loadReg().wallets[String(wallet)]; return r ? { ghost: true, since: r.at, meta: r.meta } : { ghost: false }; };
export const ghostCount = () => Object.keys(loadReg().wallets).length;
/** The public log: one row per ghost payout, newest first. `since` = the id to continue from. Never carries the wallet. */
export function ghostLog({ since = 0, limit = 500 } = {}) { const l = loadLog(); const rows = l.rows.filter(r => r.id > since); return { next: l.next, rows: rows.slice(-Math.max(1, Math.min(2000, limit))).reverse() }; }
export function recordGhostPayouts(rows) { const l = loadLog(); for (const r of rows) { l.rows.push({ id: l.next++, at: r.at, R: r.ephemeral, to: r.address, mint: r.mint, raw: String(r.raw), symbol: r.symbol || '', pool: r.pool || '', sig: r.signature || '' }); } if (l.rows.length > 50_000) l.rows = l.rows.slice(-50_000); saveLog(); return rows.length; }

/** The sweep (ui.187): an UNSIGNED transaction that moves everything a one-time address holds (the reward, and its lamports) to `to`, fee paid by the
 *  one-time address itself, so the sweep links it to nothing it did not choose. The client signs with the one-time scalar (signWithScalar) and submits.
 *  `mint` '' = SOL only. Returns { transaction (base64), lamports, tokenRaw, blockhash, lastValidBlockHeight }. */
export async function buildSweep({ from, to, mint = '' }, { connection, tokenProgramOf }) {
  const { Transaction, SystemProgram } = await import('@solana/web3.js'); const T = await import('@solana/spl-token');
  const fromPk = new PublicKey(from), toPk = new PublicKey(to); if (!PublicKey.isOnCurve(toPk.toBytes())) throw new Error('sweep to a wallet, not a program address');
  const info = await connection.getAccountInfo(fromPk); const lamports = BigInt(info?.lamports || 0); const tx = new Transaction({ feePayer: fromPk }); let tokenRaw = 0n; let keep = 5_000n; let rentBack = 0n;
  if (mint) { const mintPk = new PublicKey(mint); const program = await tokenProgramOf(mint); const fromAta = T.getAssociatedTokenAddressSync(mintPk, fromPk, false, program); const toAta = T.getAssociatedTokenAddressSync(mintPk, toPk, true, program);
    const acc = await T.getAccount(connection, fromAta, 'confirmed', program).catch(() => null); tokenRaw = acc ? BigInt(acc.amount) : 0n; const dec = (await T.getMint(connection, mintPk, 'confirmed', program)).decimals;
    const ataRent = BigInt(await connection.getMinimumBalanceForRentExemption(T.ACCOUNT_SIZE));
    if (tokenRaw > 0n) { const toInfo = await connection.getAccountInfo(toAta); if (!toInfo) { tx.add(T.createAssociatedTokenAccountIdempotentInstruction(fromPk, toAta, toPk, mintPk, program)); keep += ataRent; } tx.add(T.createTransferCheckedInstruction(fromAta, mintPk, toAta, fromPk, tokenRaw, dec, [], program)); }
    if (acc) { tx.add(T.createCloseAccountInstruction(fromAta, fromPk, fromPk, [], program)); rentBack = ataRent; } /* the ATA's rent comes back to the one-time address in the same transaction, before the lamports go out */ }
  const out = lamports - keep + rentBack; if (out > 0n) tx.add(SystemProgram.transfer({ fromPubkey: fromPk, toPubkey: toPk, lamports: out }));
  if (!tx.instructions.length) throw new Error('nothing to sweep: the address holds nothing');
  const bh = await connection.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; return { transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), lamports: lamports.toString(), tokenRaw: tokenRaw.toString(), out: (out > 0n ? out : 0n).toString(), blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight };
}
/** Swap registered ghost holders' recipients for fresh one-time addresses. Pure given the registry: each row keeps `ghostOf` (the real wallet, for the
 *  carry books) and `ephemeral` (R, for the memo and the log); unregistered holders pass through untouched. `only` = pay ghosts alone (Veil). */
export function ghostify(recipients, { only = false, metaOf = ghostMetaOf, draw = undefined } = {}) {
  const out = [], held = [];
  for (const r of recipients) { const meta = metaOf(r.owner); if (!meta) { if (only) held.push({ ...r, reason: 'not-ghost' }); else out.push(r); continue; } const one = oneTimeAddress(meta, draw ? draw() : undefined); out.push({ ...r, owner: one.address, ghostOf: r.owner, ephemeral: one.ephemeral, memo: `ghost:${one.ephemeral}`, dustLamports: GHOST_DUST_LAMPORTS }); }
  return { recipients: out, held };
}
/** After the payer answered: the real wallet back on every row for the carry books, the ghost rows logged (R, address, amount, signature) without the wallet. */
export function unghostify(paid, carried, { l, now, record = recordGhostPayouts } = {}) {
  const log = []; const back = rows => rows.map(r => { if (!r.ghostOf) return r; if (r.signature) log.push({ at: now, ephemeral: r.ephemeral, address: r.owner, mint: l?.quoteMint || '', raw: r.raw, symbol: l?.symbol || '', pool: l?.pool || '', signature: r.signature }); return { ...r, owner: r.ghostOf, ghost: true }; });
  const p = back(paid), c = back(carried); if (log.length) record(log); return { paid: p, carried: c, ghostPaid: log.length };
}
