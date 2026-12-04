// The PayBox transaction contract, as the plugin developer guide states it: a tool that proposes a transaction declares
// `io.paybox/transactionProposal` in its output schema and returns it under `structuredContent`. PayBox reads the bytes,
// supplies a fresh blockhash, simulates, shows the user the transaction, asks for the passkey, signs and broadcasts.
// The plugin never sees a key, never signs, never sends. Expiry: whole-second UTC RFC3339, within five minutes.
import * as z from "zod/v4";

export const PROPOSAL_KEY = "io.paybox/transactionProposal" as const;

export const solanaProposalSchema = z.object({
  version: z.literal("1"),
  kind: z.literal("solana"),
  chain: z.literal("solana:mainnet"),
  expiresAt: z.string(),
  transaction: z.object({ transactionBase64: z.string() }),
});
export type SolanaProposal = z.infer<typeof solanaProposalSchema>;

/** A whole-second UTC timestamp `minutes` from now (at most 4, the guide's margin under the five-minute limit). */
export function expiresIn(minutes = 4, notAfterUnix = 0): string {
  const cap = Math.min(minutes, 4) * 60_000;
  let at = Date.now() + cap;
  if (notAfterUnix > 0) at = Math.min(at, notAfterUnix * 1000 - 5_000);
  return new Date(Math.max(at, Date.now() + 30_000)).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Build a Solana proposal from an unsigned legacy/v0 transaction (canonical base64, at most 1,232 decoded bytes, one signer: the user). */
export function proposeSolana({ transactionBase64, minutes = 4, notAfterUnix = 0 }: { transactionBase64: string; minutes?: number; notAfterUnix?: number }): SolanaProposal {
  const b64 = String(transactionBase64 || "").trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) throw new Error("the transaction is not canonical base64");
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length === 0 || bytes.length > 1232) throw new Error(`the transaction is ${bytes.length} bytes; a Solana packet holds at most 1,232`);
  const signers = bytes[0];
  if (signers !== 1) throw new Error(`the transaction needs ${signers} signatures; PayBox signs exactly one`);
  return solanaProposalSchema.parse({ version: "1", kind: "solana", chain: "solana:mainnet", expiresAt: expiresIn(minutes, notAfterUnix), transaction: { transactionBase64: b64 } });
}

// ---------------------------------------------------------------- 🕶 1.3: private balances (Solana Privacy Rings)
// The private tools propose transactions Ember's server builds around a zero-knowledge proof, so this file reads every one of them before it
// becomes a proposal, and refuses anything that is not what the tool's answer says. Everything a Ring transaction states in the clear is read:
//   the envelope   legacy, at most 1,232 bytes, unsigned, paid and signed by the sender alone
//   the programs   the Ring, its registry, the compute budget (a capped priority fee), the memo program, the associated token program for a
//                  token withdrawal, and the System program for ONE transfer of exactly the declared fee
//   a join         the registry's `register` and `setMergeEncryption` for the sender, nothing else
//   a deposit      one deposit, from the sender, of exactly the amount asked for, in the token named
//   a send         no public settlement at all, and every output owned by the sender (change) or by the recipient named
//   a withdrawal   one public settlement: a withdrawal of exactly the stated amount, in the stated token, to the stated recipient; every
//                  output is change to the sender
// What it cannot read is what the proof hides: how a private send's value is split between the recipient and the change, and which shielded
// owner a deposit is credited to. For those two the plugin trusts Ember's server, as every other tool here trusts it for the transaction it builds.
export const RING_PROGRAM = "ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW";
export const REGISTRY_PROGRAM = "regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ";
/** The Ring's SOL vault: where a SOL deposit goes and a SOL withdrawal comes from. */
const RING_SOL_INTERFACE = "CiNmas621VuyofiDSrEPfTXHKrdZuB6jMKECyNiMpLXE";
const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
/** Ember's flat fee on a private transaction can never be more than this (the server caps it at the same figure). */
export const MAX_PRIVATE_FEE_LAMPORTS = 5_000_000;
const MAX_PRIORITY_FEE_LAMPORTS = 10_000_000n;
/** What the runtime allows a transaction when it sets no unit limit of its own: the figure a missing limit is priced at here. */
const MAX_COMPUTE_UNITS = 1_400_000n;
/** The Ring program's instruction tags this plugin lets through (privacy-rings: interface/program, `InstructionTag`). */
const RING_TAG = { createSplInterface: 7, deposit: 15, transact: 16, mergeTransact: 17 } as const;
/** A `transact`'s public settlement kinds (interface/codecs, `writeInterfaceTransfer`). */
const LEG = { solDeposit: 0, solWithdrawal: 1, splDeposit: 2, splWithdrawal: 3 } as const;
export const SESSION_MEMO_PREFIX = "ember:private:session:";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Encode(bytes: Uint8Array): string {
  let x = 0n; for (const b of bytes) x = (x << 8n) | BigInt(b);
  let out = ""; while (x > 0n) { out = B58[Number(x % 58n)] + out; x /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = `1${out}`; }
  return out;
}
/** A base58 public key as its 32 bytes; throws on anything else. */
export function base58Key(s: string): Uint8Array {
  let x = 0n; for (const ch of String(s)) { const i = B58.indexOf(ch); if (i < 0) throw new Error("not base58"); x = x * 58n + BigInt(i); }
  const out = new Uint8Array(32); for (let i = 31; i >= 0; i--) { out[i] = Number(x & 255n); x >>= 8n; }
  if (x !== 0n || base58Encode(out) !== s) throw new Error("not a 32-byte base58 key");
  return out;
}
export const isBase58Key = (s: string) => { try { base58Key(s); return true; } catch { return false; } };

export type LegacyInstruction = { program: string; accounts: string[]; data: Uint8Array };
export type LegacyTransaction = { bytes: number; feePayer: string; signers: string[]; keys: string[]; instructions: LegacyInstruction[] };
/** Read an unsigned LEGACY wire transaction: its keys and its instructions. Throws on a versioned message, a trailing byte or a short read. */
export function parseLegacy(transactionBase64: string): LegacyTransaction {
  const raw = Buffer.from(transactionBase64, "base64"); let o = 0;
  const need = (n: number) => { if (o + n > raw.length) throw new Error("the transaction is cut short"); };
  const u8 = () => { need(1); return raw[o++]; };
  const shortvec = () => { let v = 0; for (let shift = 0; shift < 21; shift += 7) { const b = u8(); v |= (b & 0x7f) << shift; if (!(b & 0x80)) return v; } throw new Error("a length in the transaction is malformed"); };
  const take = (n: number) => { need(n); const s = raw.subarray(o, o + n); o += n; return s; };
  const signatures = shortvec(); if (signatures !== 1) throw new Error(`the transaction needs ${signatures} signatures; PayBox signs exactly one`);
  if (!take(64).every((b) => b === 0)) throw new Error("the transaction arrives already signed");
  const first = u8(); if (first & 0x80) throw new Error("the transaction is versioned; a private-balance transaction is always a legacy one");
  const required = first; const readonlySigned = u8(); u8();
  if (required !== 1 || readonlySigned !== 0) throw new Error(`the transaction requires ${required} signer(s); only the wallet may sign and pay`);
  const keys: string[] = []; const n = shortvec(); for (let i = 0; i < n; i++) keys.push(base58Encode(take(32)));
  take(32); /* the blockhash: PayBox supplies a fresh one */
  const instructions: LegacyInstruction[] = []; const count = shortvec();
  for (let i = 0; i < count; i++) {
    const program = keys[u8()]; const accounts: string[] = []; const na = shortvec(); for (let j = 0; j < na; j++) { const k = keys[u8()]; if (k === undefined) throw new Error("an instruction names an account that is not in the transaction"); accounts.push(k); }
    const data = Uint8Array.from(take(shortvec())); if (program === undefined) throw new Error("an instruction names a program that is not in the transaction"); instructions.push({ program, accounts, data });
  }
  if (o !== raw.length) throw new Error("the transaction has trailing bytes");
  if (!keys.length) throw new Error("the transaction has no fee payer");
  return { bytes: raw.length, feePayer: keys[0], signers: keys.slice(0, required), keys, instructions };
}

export type PrivateKind = "join" | "unlock" | "deposit" | "send" | "withdraw" | "consolidate";
const PRIVATE_PROGRAMS: Record<PrivateKind, readonly string[]> = {
  join: [COMPUTE_BUDGET_PROGRAM, REGISTRY_PROGRAM, MEMO_PROGRAM],
  unlock: [MEMO_PROGRAM],
  deposit: [COMPUTE_BUDGET_PROGRAM, RING_PROGRAM, MEMO_PROGRAM],
  send: [COMPUTE_BUDGET_PROGRAM, RING_PROGRAM, SYSTEM_PROGRAM],
  withdraw: [COMPUTE_BUDGET_PROGRAM, RING_PROGRAM, ATA_PROGRAM, SYSTEM_PROGRAM],
  consolidate: [COMPUTE_BUDGET_PROGRAM, RING_PROGRAM],
};
const short = (d: Uint8Array, at: number, n: number) => { if (at < 0 || at + n > d.length) throw new Error("an instruction is cut short"); };
const u64le = (d: Uint8Array, at: number) => { short(d, at, 8); let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(d[at + i]); return v; };
const u32le = (d: Uint8Array, at: number) => { short(d, at, 4); return (d[at] | (d[at + 1] << 8) | (d[at + 2] << 16) | (d[at + 3] << 24)) >>> 0; };
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The single deposit of a Ring `deposit` instruction: [15][assets][kind (+bump)][deposits][asset index][view tag 32][owner hash 32][amount u64]… */
function depositAmount(data: Uint8Array): { raw: bigint; sol: boolean } {
  let o = 1; if (data[o++] !== 1) throw new Error("the deposit names more than one asset"); const kind = data[o++]; if (kind !== 0 && kind !== 1) throw new Error("the deposit names an unknown asset kind"); if (kind === 1) o++;
  if (data[o++] !== 1) throw new Error("the transaction makes more than one deposit"); if (data[o++] !== 0) throw new Error("the deposit points at an asset that is not listed");
  return { raw: u64le(data, o + 64), sol: kind === 0 };
}
type Owner = { inline: string } | { account: number };
/**
 * What a Ring `transact` says in the clear, before its proof (interface/codecs, `writeTransactExternalData`): [16][expiry u64][viewing key 33][salt 16]
 * [n][n settlement legs: kind u8, amount u64, (bump u8 for a token)][option data hash][option ring data hash][n][n outputs: hash 32, owner tag (0 + key 32,
 * or 1 + account index u8), option sealed note]. A leg is money crossing between the public and the private side; an owner tag is who an output belongs
 * to; the two hashes are set only when a transaction carries attached data or runs under another Ring's rules (`custom`).
 */
function transactPublic(data: Uint8Array): { legs: Array<{ kind: number; amount: bigint }>; owners: Owner[]; custom: boolean } {
  let o = 1 + 8 + 33 + 16; const u8 = () => { short(data, o, 1); return data[o++]; }; const skip = (n: number) => { short(data, o, n); o += n; }; const flag = () => { const f = u8(); if (f > 1) throw new Error("a Ring instruction is malformed"); return f === 1; };
  const legs: Array<{ kind: number; amount: bigint }> = []; const nl = u8(); if (nl > 4) throw new Error("a Ring instruction carries too many settlements");
  for (let i = 0; i < nl; i++) { const kind = u8(); if (kind > 3) throw new Error("a Ring instruction carries an unknown settlement"); const amount = u64le(data, o); o += 8; if (kind >= 2) skip(1); legs.push({ kind, amount }); }
  let custom = false; if (flag()) { custom = true; skip(32); } if (flag()) { custom = true; skip(32); }
  const owners: Owner[] = []; const no = u8(); if (no < 1 || no > 8) throw new Error("a Ring instruction carries an unexpected number of outputs");
  for (let i = 0; i < no; i++) { skip(32); const tag = u8(); if (tag === 0) { short(data, o, 32); owners.push({ inline: base58Encode(data.subarray(o, o + 32)) }); o += 32; } else if (tag === 1) owners.push({ account: u8() }); else throw new Error("a Ring instruction names an owner in an unknown way"); if (flag()) { short(data, o, 2); skip(2 + (data[o] | (data[o + 1] << 8))); /* the output's sealed note: the recipient's copy of what it holds */ } }
  return { legs, owners, custom };
}
export type PrivateCheck = {
  kind: PrivateKind; sender: string; demo?: boolean;
  /** send, withdraw: the wallet the answer names as the recipient. */
  to?: string;
  /** deposit, withdraw: the public amount in raw units, whether it is SOL, and for a token its mint. The instruction must carry exactly that. */
  amount?: { raw: bigint; sol: boolean; mint?: string };
  /** Ember's fee as the answer declares it: at most one System transfer, of exactly this, from the sender to this wallet. */
  fee?: { lamports: number; to: string };
};
/** Refuse (throw) anything that is not the private-balance transaction the answer describes. Returns what was read. */
export function checkPrivate(transactionBase64: string, c: PrivateCheck): LegacyTransaction {
  const tx = parseLegacy(transactionBase64);
  if (tx.feePayer !== c.sender || tx.signers.length !== 1 || tx.signers[0] !== c.sender) throw new Error("the transaction is not paid and signed by the sender alone");
  const allowed = c.demo ? [MEMO_PROGRAM] : PRIVATE_PROGRAMS[c.kind]; const ring: LegacyInstruction[] = [], registry: LegacyInstruction[] = [], ata: LegacyInstruction[] = []; let limit = -1n, price = -1n, fees = 0, memos = 0;
  for (const ix of tx.instructions) {
    if (!allowed.includes(ix.program)) throw new Error(`it calls ${ix.program}, which a ${c.demo ? "demo" : c.kind} transaction never does`);
    if (ix.program === COMPUTE_BUDGET_PROGRAM) {
      if (ix.data[0] === 2 && ix.data.length === 5 && limit < 0n) limit = BigInt(u32le(ix.data, 1)); else if (ix.data[0] === 3 && ix.data.length === 9 && price < 0n) price = u64le(ix.data, 1);
      else throw new Error("it carries a compute-budget instruction other than one unit limit and one unit price");
    }
    else if (ix.program === SYSTEM_PROGRAM) {
      const fee = c.fee; if (!fee || !(fee.lamports > 0)) throw new Error("it moves SOL with the System program, and the answer declares no fee");
      if (++fees > 1 || ix.data.length !== 12 || u32le(ix.data, 0) !== 2) throw new Error("its System instruction is not one plain transfer");
      const lamports = u64le(ix.data, 4); if (lamports !== BigInt(fee.lamports) || lamports > BigInt(MAX_PRIVATE_FEE_LAMPORTS)) throw new Error(`its fee transfer is ${lamports} lamports; the answer declares ${fee.lamports} (never more than ${MAX_PRIVATE_FEE_LAMPORTS})`);
      if (!same(ix.accounts, [c.sender, fee.to])) throw new Error("its fee transfer does not go from the sender to the declared fee wallet");
    }
    else if (ix.program === MEMO_PROGRAM) { memos++; const text = Buffer.from(ix.data).toString("utf8"); if (!(c.demo ? /^ember(:private:session:| demo: )/.test(text) : text.startsWith(SESSION_MEMO_PREFIX))) throw new Error("its memo is not a session memo"); }
    else if (ix.program === RING_PROGRAM) ring.push(ix);
    else if (ix.program === REGISTRY_PROGRAM) registry.push(ix);
    else if (ix.program === ATA_PROGRAM) ata.push(ix);
  }
  // a price with no limit is charged on the runtime's own limit, so that is what it is priced at here; rounded up, as the runtime does
  const priority = price > 0n ? ((limit >= 0n ? limit : MAX_COMPUTE_UNITS) * price + 999_999n) / 1_000_000n : 0n;
  if (priority > MAX_PRIORITY_FEE_LAMPORTS || limit > MAX_COMPUTE_UNITS) throw new Error("its priority fee is over 0.01 SOL");
  if (c.demo) { if (memos !== 1 || tx.instructions.length !== 1) throw new Error("a demo transaction is one memo"); return tx; }
  const tags = ring.map((ix) => ix.data[0]); const only = (tag: number) => tags.length === 1 && tags[0] === tag;
  if (c.kind === "join") {
    // [register: tag 0, the two public Ring keys; record, owner, payer, System][setMergeEncryption: tag 1, scheme 1; record, owner]: for the sender, in that order, and nothing else of the registry's
    const [reg, merge] = registry; if (registry.length !== 2 || memos !== 1 || reg.data.length !== 66 || reg.data[0] !== 0 || merge.data.length !== 2 || merge.data[0] !== 1 || merge.data[1] !== 1) throw new Error("a join is the registry's register and its merge setting, with one session memo, and nothing else");
    if (reg.accounts.length !== 4 || reg.accounts[1] !== c.sender || reg.accounts[2] !== c.sender || reg.accounts[3] !== SYSTEM_PROGRAM || !same(merge.accounts, [reg.accounts[0], c.sender])) throw new Error("the join does not write the sender's own Ring record");
  }
  if (c.kind === "unlock" && (memos !== 1 || tx.instructions.length !== 1)) throw new Error("an unlock is one session memo and nothing else");
  if (c.kind === "deposit") {
    const deposits = ring.filter((ix) => ix.data[0] === RING_TAG.deposit); if (deposits.length !== 1 || tags.filter((t) => t === RING_TAG.createSplInterface).length > 1 || tags.some((t) => t !== RING_TAG.deposit && t !== RING_TAG.createSplInterface) || memos !== 1) throw new Error("a deposit is one Ring deposit (after the token's vault, when it is the first) and one session memo");
    const want = c.amount; const d = depositAmount(deposits[0].data); const acc = deposits[0].accounts; if (!want || d.raw !== want.raw || d.sol !== want.sol) throw new Error(`it deposits ${d.raw} raw units of ${d.sol ? "SOL" : "a token"}; ${want ? `${want.raw} of ${want.sol ? "SOL" : "a token"} was asked for` : "the answer states no amount"}`);
    if (acc[1] !== c.sender) throw new Error("the deposit is not taken from the sender");
    // [tree, depositor, pool][System, the SOL vault] or [token program, mint, the sender's token account, the token's vault]
    if (d.sol ? !(acc.length === 5 && acc[3] === SYSTEM_PROGRAM && acc[4] === RING_SOL_INTERFACE) : !(acc.length === 7 && TOKEN_PROGRAMS.includes(acc[3]) && Boolean(want.mint) && acc[4] === want.mint)) throw new Error(d.sol ? "the SOL deposit does not go into the Ring's SOL vault" : `the deposit is of the token ${acc[4] ?? "?"}, not of ${want.mint ?? "the token asked for"}`);
    if (!d.sol && ring.some((ix) => ix.data[0] === RING_TAG.createSplInterface && !ix.accounts.includes(want.mint as string))) throw new Error("the vault it creates is for another token");
  }
  if (c.kind === "consolidate" && !only(RING_TAG.mergeTransact)) throw new Error("a consolidation is exactly one Ring merge");
  if (c.kind === "send" || c.kind === "withdraw") {
    if (!only(RING_TAG.transact)) throw new Error(`a ${c.kind} is exactly one Ring transaction`);
    if (!c.to || !isBase58Key(c.to)) throw new Error("the answer names no recipient"); const t = ring[0]; const pub = transactPublic(t.data);
    if (pub.custom) throw new Error("it carries attached data or another Ring's rules, which a plain private payment never does");
    const mine = (o: Owner) => "account" in o && t.accounts[o.account] === c.sender; const theirs = (o: Owner) => "inline" in o && o.inline === c.to;
    if (c.kind === "send") {
      if (pub.legs.length) throw new Error(`it moves ${pub.legs[0].amount} raw units between the public and the private side, which a private send never does`);
      if (!pub.owners.every((o) => mine(o) || theirs(o)) || !pub.owners.some(theirs)) throw new Error(`its outputs do not all belong to the sender or to the recipient ${c.to}`);
      if (ata.length) throw new Error("a private send creates no token account");
    } else {
      const want = c.amount; const leg = pub.legs[0]; if (!want || pub.legs.length !== 1 || leg.kind !== (want.sol ? LEG.solWithdrawal : LEG.splWithdrawal) || leg.amount !== want.raw) throw new Error(`its public settlement is not one withdrawal of ${want?.raw ?? "?"} raw units of ${want?.sol ? "SOL" : "the token"}`);
      if (!pub.owners.every(mine)) throw new Error("a withdrawal's outputs are change to the sender, and one of these is not");
      const n = t.accounts.length;
      if (want.sol) { if (n < 2 || t.accounts[n - 2] !== RING_SOL_INTERFACE || t.accounts[n - 1] !== c.to || ata.length) throw new Error(`the SOL is not withdrawn to ${c.to}`); }
      else {
        // …[the pool's authority, mint, the token's vault, the recipient's token account, token program], and ONE idempotent create of that very account for the recipient
        const mint = t.accounts[n - 4], account = t.accounts[n - 2], program = t.accounts[n - 1]; if (n < 5 || !want.mint || mint !== want.mint || !TOKEN_PROGRAMS.includes(program)) throw new Error(`the withdrawal is of the token ${mint ?? "?"}, not of ${want.mint ?? "the token stated"}`);
        if (ata.length !== 1 || ata[0].data.length !== 1 || ata[0].data[0] !== 1 || !same(ata[0].accounts, [c.sender, account, c.to, mint, SYSTEM_PROGRAM, program])) throw new Error(`the tokens are not withdrawn to the token account of ${c.to}`);
      }
    }
  }
  return tx;
}
/** A decimal amount in human units as raw units (exact: no floating point). */
export function toRawUnits(amount: string, decimals: number): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(amount).trim()); if (!m || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error("the amount is not a plain decimal");
  const frac = m[2] || ""; if (frac.length > decimals && /[1-9]/.test(frac.slice(decimals))) throw new Error("the amount has more decimals than the token");
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((frac.slice(0, decimals) || "0").padEnd(decimals, "0") || "0");
}
/** A checked private-balance proposal: the transaction is read and refused unless it is what `check` describes. */
export function proposePrivate({ transactionBase64, notAfterUnix = 0, check }: { transactionBase64: string; notAfterUnix?: number; check: PrivateCheck }): SolanaProposal {
  try { const proposal = proposeSolana({ transactionBase64, notAfterUnix }); checkPrivate(proposal.transaction.transactionBase64, check); return proposal; }
  catch (e) { throw new Error(`the transaction Ember returned failed this plugin's check (${String((e as Error)?.message || e)}); nothing was proposed`); }
}
