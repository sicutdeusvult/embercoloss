// ui.168 Curve Guard: a Token-2022 transfer hook that lives only while the coin is on its curve.
//
// The coin is launched through DBC's `create_config_with_transfer_hook` / `initialize_virtual_pool_with_token2022_transfer_hook`:
// the base mint is Token-2022 with the TransferHook extension pointing at the guard program (programs/curve-guard, deployed once by
// the operator, address in SOLANA_CURVE_GUARD_PROGRAM). Token-2022 calls the guard on EVERY transfer of the coin, and the guard
// enforces two rules until the curve completes:
//   1. max bag: a wallet cannot hold more than `maxBps` of the supply (1%, 2% or 5%) - a buy that would put the buyer over the cap fails
//      inside the token program itself, whatever route it came through;
//   2. wallet-locked: the coin only moves between the curve's vault and a wallet (buys and sells). Wallet-to-wallet transfers are refused,
//      so a sniper cannot spread one bag across ten wallets to dodge the cap.
// The swap that completes the curve revokes the hook (dynamic-bonding-curve process_swap.rs: `revoke_transfer_hook` when the curve is
// complete), so from graduation on the token is a plain Token-2022 token: free transfers, Jupiter, DAMM v2, no guard program in the path.
// Nothing here depends on the keeper: the token program enforces the rules, Ember only builds the right instructions and shows the cap.
//
// Program interface (programs/curve-guard/src/lib.rs), SPL transfer-hook interface discriminators:
//   InitializeExtraAccountMetaList  accounts: [extra-account-metas (w), mint, guard (w), payer (s, w), system]  data: disc(8) + max_bps u16 LE
//     permissionless, once per mint; it reads the mint's supply and writes guard = { version 1, max_raw, max_bps, bump }; the extra-account
//     meta list has one entry: the guard PDA (seeds "guard" + the mint). Ember puts it in the launch transaction right after the pool
//     initialization that creates the mint, so nobody else can ever set a coin's cap.
//   Execute  accounts: [source, mint, destination, owner, extra-account-metas, guard]  (what Token-2022 passes on every transfer)
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { TOKEN_2022_PROGRAM_ID, getExtraAccountMetaAddress, ExtraAccountMetaAccountDataLayout, unpackMint, getTransferHook } from '@solana/spl-token';
import { DBC_POOL_AUTHORITY } from './authorities.mjs';

export const GUARD_MAX_BPS = [100, 200, 500];
const parsePk = v => { try { return v ? new PublicKey(String(v).trim()) : null; } catch { return null; } };
/** The deployed guard program, from the environment. With no program the add-on is simply not offered (the launch form hides the card, the server refuses it). */
export const GUARD = {
  get program() { return process.env.SOLANA_CURVE_GUARD_PROGRAM ? String(process.env.SOLANA_CURVE_GUARD_PROGRAM).trim() : ''; },
  get programKey() { return parsePk(this.program); },
  get enabled() { return Boolean(this.programKey); },
};
export const DISC = {
  execute: createHash('sha256').update('spl-transfer-hook-interface:execute').digest().subarray(0, 8),
  initialize: createHash('sha256').update('spl-transfer-hook-interface:initialize-extra-account-metas').digest().subarray(0, 8),
};
export const GUARD_SEED = Buffer.from('guard');
export function guardPda(mint, program = GUARD.programKey) { if (!program) throw new Error('SOLANA_CURVE_GUARD_PROGRAM is not set'); return PublicKey.findProgramAddressSync([GUARD_SEED, new PublicKey(mint).toBuffer()], program); }
export function extraMetasPda(mint, program = GUARD.programKey) { if (!program) throw new Error('SOLANA_CURVE_GUARD_PROGRAM is not set'); return getExtraAccountMetaAddress(new PublicKey(mint), program); }
/** The instruction that arms the guard for one mint: creates the extra-account-meta list and the guard record (max_raw = supply × maxBps / 10000, read from the mint at that moment). */
export function initGuardInstruction({ payer, mint, maxBps, program = GUARD.programKey }) {
  if (!GUARD_MAX_BPS.includes(Number(maxBps))) throw new Error(`guard maxBps must be one of ${GUARD_MAX_BPS.join(', ')}`);
  const m = new PublicKey(mint); const [guard] = guardPda(m, program); const data = Buffer.alloc(10); DISC.initialize.copy(data, 0); data.writeUInt16LE(Number(maxBps), 8);
  return new TransactionInstruction({ programId: program, keys: [
    { pubkey: extraMetasPda(m, program), isSigner: false, isWritable: true }, { pubkey: m, isSigner: false, isWritable: false }, { pubkey: guard, isSigner: false, isWritable: true },
    { pubkey: new PublicKey(payer), isSigner: true, isWritable: true }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }], data });
}
/** The remaining accounts a DBC `swap2_with_transfer_hook` needs for the base transfer, in the order Token-2022 resolves them (the resolved
 *  extras, then the hook program, then the extra-account-meta list), with the slice descriptor the DBC program reads. Static for the guard:
 *  no chain read, so it also serves the first buy bundled into the launch, when the mint does not exist yet. */
export function transferHookAccountsFor(mint, program = GUARD.programKey) {
  const m = new PublicKey(mint); const [guard] = guardPda(m, program); const metas = extraMetasPda(m, program);
  const accounts = [{ pubkey: guard, isSigner: false, isWritable: false }, { pubkey: program, isSigner: false, isWritable: false }, { pubkey: metas, isSigner: false, isWritable: false }];
  return { info: { slices: [{ accountsType: { transferHookBase: {} }, length: accounts.length }] }, accounts };
}
/** The extra-account-meta list the program writes for a mint, byte for byte (used by the tests and by anyone verifying a deployed guard). */
export function expectedExtraMetasData() {
  const seeds = Buffer.alloc(32); let o = 0; seeds[o++] = 1; seeds[o++] = GUARD_SEED.length; GUARD_SEED.copy(seeds, o); o += GUARD_SEED.length; seeds[o++] = 3; seeds[o++] = 1; // Seed::Literal("guard") = [1, len, bytes], Seed::AccountKey(index 1 = the mint) = [3, index]
  const extra = [{ discriminator: 1, addressConfig: seeds, isSigner: false, isWritable: false }]; const listLen = 4 + 35 * extra.length;
  const buf = Buffer.alloc(8 + 4 + listLen); ExtraAccountMetaAccountDataLayout.encode({ instructionDiscriminator: BigInt('0x' + Buffer.from(DISC.execute).reverse().toString('hex')), length: listLen, extraAccountsList: { count: extra.length, extraAccounts: extra } }, buf);
  return buf;
}
/** Decode a guard record: { version, maxRaw, maxBps, bump } or null. */
export function decodeGuard(data) { if (!data || data.length < 12 || data[0] !== 1) return null; return { version: 1, maxRaw: data.readBigUInt64LE(1), maxBps: data.readUInt16LE(9), bump: data[11] }; }
const cache = new Map();
/** The guard of a mint as the chain has it: { maxRaw, maxBps, armed } (armed = the mint's transfer hook still points at the program; false once the completing swap revoked it), or null for a coin without a guard. Cached 60 s. */
export async function guardStateOf(mint, { connection, maxAgeMs = 60_000 } = {}) {
  if (!GUARD.enabled) return null; const key = String(mint); const hit = cache.get(key); if (hit && Date.now() - hit.at < maxAgeMs) return hit.v;
  const conn = connection || (await import('./dbc.mjs')).solanaConnection(); const m = new PublicKey(mint); const [guard] = guardPda(m);
  const [gi, mi] = await conn.getMultipleAccountsInfo([guard, m]); let v = null;
  if (gi?.data) { const g = decodeGuard(gi.data); if (g) { let armed = false; try { if (mi?.owner?.equals(TOKEN_2022_PROGRAM_ID)) { const hook = getTransferHook(unpackMint(m, mi, TOKEN_2022_PROGRAM_ID)); armed = Boolean(hook && hook.programId.equals(GUARD.programKey)); } } catch {} v = { maxRaw: g.maxRaw, maxBps: g.maxBps, armed }; } }
  cache.set(key, { at: Date.now(), v }); return v;
}
export const _resetGuardCacheForTest = () => cache.clear();
/** How much more of the coin a wallet may receive under the cap: max(0, maxRaw − held). Pure, BigInt. */
export function roomFor(maxRaw, held) { const m = BigInt(maxRaw || 0), h = BigInt(held || 0); return m > h ? m - h : 0n; }
/** Is this mint a Token-2022 mint whose transfer hook is the guard? (Other hooked mints are still refused as pairs; the guard is Ember's own.) */
export function hookIsGuard(mintState) { try { const h = getTransferHook(mintState); return Boolean(h && GUARD.programKey && h.programId.equals(GUARD.programKey)); } catch { return false; } }
export { DBC_POOL_AUTHORITY };
