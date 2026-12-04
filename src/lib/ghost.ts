// 👻 Ghost (ui.187), the holder's side. Mirrors solana/ghost.mjs exactly: the same hashes, the same curve arithmetic, so a one-time address the keeper
// derives is one the holder's browser finds and can spend. Nothing here leaves the browser except the META-ADDRESS (two public keys) at registration.
import { ed25519, x25519 } from '@noble/curves/ed25519'
import { sha512 } from '@noble/hashes/sha512'
import bs58 from 'bs58'

const L = ed25519.CURVE.n; const G = ed25519.ExtendedPoint.BASE
export const GHOST_DOMAIN = 'ember-ghost-v1'
export const GHOST_MESSAGE = (wallet: string) => `Ember · ghost · v1 · ${wallet}`
export const GHOST_REGISTER_MESSAGE = (wallet: string, meta: string) => `Ember · ghost · register · ${wallet} · ${meta}`
export const GHOST_LEAVE_MESSAGE = (wallet: string) => `Ember · ghost · leave · ${wallet}`
const enc = (s: string) => new TextEncoder().encode(s)
const cat = (...parts: Uint8Array[]) => { const n = parts.reduce((a, p) => a + p.length, 0); const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length } return out }
const H = (...parts: Uint8Array[]) => sha512(cat(...parts))
const toScalar = (b: Uint8Array) => { let x = 0n; for (let i = b.length - 1; i >= 0; i--) x = (x << 8n) + BigInt(b[i]); return x % L }
const fromScalar = (x: bigint) => { const out = new Uint8Array(32); let v = x; for (let i = 0; i < 32; i++) { out[i] = Number(v & 0xffn); v >>= 8n } return out }
const clamp = (b: Uint8Array) => { const c = new Uint8Array(b); c[0] &= 248; c[31] &= 127; c[31] |= 64; return c }

export interface GhostKeys { spend: bigint; spendPub: Uint8Array; scanPriv: Uint8Array; scanPub: Uint8Array; meta: string }
/** The keys from the wallet's signature of GHOST_MESSAGE(wallet). Deterministic per wallet; kept in memory only. */
export function deriveGhostKeys(signature: Uint8Array): GhostKeys {
  if (signature.length !== 64) throw new Error('a 64-byte signature is needed')
  const spend = toScalar(clamp(H(enc(`${GHOST_DOMAIN}:spend`), signature).subarray(0, 32))); const scanPriv = clamp(H(enc(`${GHOST_DOMAIN}:scan`), signature).subarray(0, 32))
  const spendPub = G.multiply(spend).toRawBytes(); const scanPub = x25519.getPublicKey(scanPriv)
  return { spend, spendPub, scanPriv, scanPub, meta: bs58.encode(cat(spendPub, scanPub)) }
}
const tweakOf = (shared: Uint8Array) => toScalar(H(enc(GHOST_DOMAIN), shared))
/** Is this logged payout mine? The one-time scalar when it is (it signs the sweep), null otherwise. */
export function detect(keys: GhostKeys, ephemeral: string, destination: string): bigint | null {
  let R: Uint8Array; try { R = bs58.decode(ephemeral) } catch { return null } if (R.length !== 32) return null
  const t = tweakOf(x25519.getSharedSecret(keys.scanPriv, R)); const P = ed25519.ExtendedPoint.fromHex(keys.spendPub).add(G.multiply(t))
  return bs58.encode(P.toRawBytes()) === destination ? (keys.spend + t) % L : null
}
export const scalarAddress = (scalar: bigint) => bs58.encode(G.multiply(scalar % L).toRawBytes())
/** RFC 8032 with a raw scalar: the signature any ed25519 verifier (Solana's included) accepts for the one-time address. */
export function signWithScalar(message: Uint8Array, scalar: bigint): Uint8Array {
  const a = scalar % L; const A = G.multiply(a).toRawBytes(); const prefix = H(enc(`${GHOST_DOMAIN}:nonce`), fromScalar(a))
  const r = toScalar(H(prefix, message)); const Rp = G.multiply(r).toRawBytes(); const k = toScalar(H(Rp, A, message)); const S = (r + k * a) % L
  return cat(Rp, fromScalar(S))
}
/** Sign a server-built sweep (base64 legacy transaction whose fee payer is the one-time address) and return it base64 for submission. */
export async function signSweep(transactionB64: string, scalar: bigint): Promise<string> {
  const { Transaction, PublicKey } = await import('@solana/web3.js')
  const bytes = Uint8Array.from(atob(transactionB64), c => c.charCodeAt(0)); const tx = Transaction.from(bytes); const P = new PublicKey(scalarAddress(scalar)); const msg = tx.serializeMessage()
  tx.addSignature(P, signWithScalar(new Uint8Array(msg), scalar) as unknown as Buffer); if (!tx.verifySignatures()) throw new Error('the sweep signature did not verify'); return btoa(String.fromCharCode(...tx.serialize()))
}
export interface GhostLogRow { id: number; at: number; R: string; to: string; mint: string; raw: string; symbol: string; pool: string; sig: string }
export interface GhostHit extends GhostLogRow { scalar: bigint }
/** Scan the public log with the holder's keys: the rows that are theirs, newest first. */
export function scanLog(keys: GhostKeys, rows: GhostLogRow[]): GhostHit[] { const out: GhostHit[] = []; for (const r of rows) { const s = detect(keys, r.R, r.to); if (s !== null) out.push({ ...r, scalar: s }) } return out }
