// OUTBOUND BLACKLIST - the platform wallet NEVER sends SOL or any token to these addresses, by any path: module payouts, sweeps,
// claims, swaps, refunds, ATA creation. Receiving from them is fine. Enforced in two places: before recipients are even built
// (payouts skip them), and in the low-level send() / sendRaw() by inspecting every instruction of every transaction we sign.
// The list lives in the environment: SOLANA_SEND_BLACKLIST=addr1,addr2,…  Empty = nothing blocked.
import { PublicKey, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';

const BUILT_IN = []; // no built-in entries: the list is SOLANA_SEND_BLACKLIST in the environment (comma-separated wallets)
const fromEnv = () => String(process.env.SOLANA_SEND_BLACKLIST || '').split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
/** Wallets we never send to. The platform wallet itself is on the list only as a "no self-transfer" guard; it is exempted as a signer. */
export function blockedWallets() { return new Set([...BUILT_IN, ...fromEnv()]); }
export const isBlocked = w => blockedWallets().has(String(w || ''));

const SYSTEM = SystemProgram.programId.toBase58(); const TOKEN = TOKEN_PROGRAM_ID.toBase58(); const TOKEN22 = TOKEN_2022_PROGRAM_ID.toBase58(); const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const ataCache = new Map(); // `${owner}:${mint}` → ata
const ataOf = (owner, mint, program) => { const k = `${owner}:${mint}:${program.toBase58()}`; let v = ataCache.get(k); if (!v) { v = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true, program).toBase58(); ataCache.set(k, v); } return v; };
const ownerCache = new Map(); // token account → owner (resolved on demand)
async function ownerOfTokenAccount(conn, acct) { if (ownerCache.has(acct)) return ownerCache.get(acct); try { const info = await conn.getAccountInfo(new PublicKey(acct)); const owner = info && info.data.length >= 64 ? new PublicKey(info.data.subarray(32, 64)).toBase58() : ''; ownerCache.set(acct, owner); return owner; } catch { return ''; } }

/** Throws if any instruction in the transaction would move value to a blocked wallet. `self` = the wallet that signs (exempt). */
export async function assertNotBlocked(tx, { self = '', conn = null } = {}) {
  const blocked = blockedWallets(); if (self) blocked.delete(self);
  if (!blocked.size) return;
  const hits = [];
  let keys = [], ixs = [];
  if (tx instanceof VersionedTransaction) { const msg = tx.message; keys = msg.staticAccountKeys.map(k => k.toBase58()); ixs = msg.compiledInstructions.map(ci => ({ programId: keys[ci.programIdIndex], keys: ci.accountKeyIndexes.map(i => keys[i]), data: Buffer.from(ci.data) })); }
  else if (tx instanceof Transaction) { ixs = tx.instructions.map(ix => ({ programId: ix.programId.toBase58(), keys: ix.keys.map(k => k.pubkey.toBase58()), data: Buffer.from(ix.data) })); keys = [...new Set(ixs.flatMap(i => i.keys))]; }
  else return;
  // 1) a blocked wallet appears as an account at all (system transfer destination, ATA owner, memo, anything)
  for (const k of keys) if (blocked.has(k)) hits.push(`account ${k}`);
  // 2) token transfers into a blocked wallet's token account (ATA for the mint, or any account they own)
  for (const ix of ixs) {
    if (ix.programId === SYSTEM && ix.data.length >= 4 && ix.data.readUInt32LE(0) === 2 && ix.keys[1] && blocked.has(ix.keys[1])) hits.push(`SOL transfer → ${ix.keys[1]}`);
    if (ix.programId === TOKEN || ix.programId === TOKEN22) { const tag = ix.data[0]; const program = ix.programId === TOKEN ? TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID;
      let dest = '', mint = ''; if (tag === 3) dest = ix.keys[1]; else if (tag === 12) { dest = ix.keys[2]; mint = ix.keys[1]; } else continue;
      if (!dest) continue; if (mint) { for (const w of blocked) if (ataOf(w, mint, program) === dest) hits.push(`token transfer → ${w} (${mint.slice(0, 6)}…)`); }
      if (conn) { const owner = await ownerOfTokenAccount(conn, dest); if (owner && blocked.has(owner)) hits.push(`token transfer → ${owner} (account ${dest.slice(0, 6)}…)`); } }
    if (ix.programId === ATA_PROGRAM && ix.keys[2] && blocked.has(ix.keys[2])) hits.push(`token account creation for ${ix.keys[2]}`);
  }
  if (hits.length) throw new Error(`BLOCKED: transaction would send to a blacklisted wallet: ${[...new Set(hits)].join(' · ')}`);
}
