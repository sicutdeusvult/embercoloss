// The program addresses that must never receive money, DERIVED from the SDKs rather than typed in (ui.70).
// Why: for months the DBC pool authority was hard-coded as FhVo3mq…UNmGvUNqXQvN9, which is not an address that exists; the real one
// (deriveDbcPoolAuthority) is FhVo3mq…UwuGpH2hmHLuM. The exclusion never matched, so every holder round on a coin still on its curve
// counted the curve's own unsold supply (the base vault, owned by that authority) as the biggest holder and paid it its pro-rata
// share in SOL: money sent to a program PDA nobody can move. A typed address can be wrong and still pass a test that was typed by
// the same hand; a derived one cannot. Everything that excludes, refuses or parses by these addresses imports them from here.
import { PublicKey } from '@solana/web3.js';
import { deriveDbcPoolAuthority, DYNAMIC_BONDING_CURVE_PROGRAM_ID, DAMM_V2_PROGRAM_ID } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { derivePoolAuthority } from '@meteora-ag/cp-amm-sdk';
import { derivePoolAuthority as deriveDlmmProPoolAuthority, DLMM_PRO_PROGRAM_ID } from '@meteora-ag/dlmm-pro-sdk';

/** DBC pool authority: owns every bonding-curve pool's base and quote vaults. FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM */
export const DBC_POOL_AUTHORITY = deriveDbcPoolAuthority().toBase58();
/** DAMM v2 (cp-amm) pool authority: owns every graduated pool's vaults. HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC */
export const DAMM_V2_POOL_AUTHORITY = derivePoolAuthority().toBase58();
/** 🟣 DLMM Pro pool authority: owns the two reserves of every DLMM Pro pool, a launch pool's unsold coins included. FSUXyUKbTJ4A5Ccz5M6Uo4J2myc3RsDKTPU9vZwyeXru */
export const DLMM_PRO_POOL_AUTHORITY = deriveDlmmProPoolAuthority().toBase58();
export const DLMM_PRO_PROGRAM = DLMM_PRO_PROGRAM_ID.toBase58();
export const DBC_PROGRAM = DYNAMIC_BONDING_CURVE_PROGRAM_ID.toBase58();
export const DAMM_V2_PROGRAM = DAMM_V2_PROGRAM_ID.toBase58();
export const JUPITER_PROGRAM = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
/** The two vault owners: any token account they own is a pool vault, never a holder. */
export const POOL_AUTHORITIES = Object.freeze([DBC_POOL_AUTHORITY, DAMM_V2_POOL_AUTHORITY, DLMM_PRO_POOL_AUTHORITY]);
/** Everything that may never be a holder, a winner or a recipient. */
export const PROGRAM_ADDRESSES = Object.freeze([...POOL_AUTHORITIES, DBC_PROGRAM, DAMM_V2_PROGRAM, DLMM_PRO_PROGRAM, JUPITER_PROGRAM, SYSTEM_PROGRAM]);
/* 🟣 The supply a DLMM Pro launch reserves for its graduation (an airdrop, a gift, the finisher's bag) waits in an escrow account whose owner is an ordinary key, so
   the on-curve test below would take it for a holder: the biggest one. dbc.mjs hands in the test that knows every such escrow; nothing is ever paid to one. */
let escrowTest = () => false;
export function setEscrowTest(fn) { escrowTest = typeof fn === 'function' ? fn : () => false; }
export const isEscrow = owner => { try { return Boolean(escrowTest(String(owner || ''))); } catch { return false; } };

// A wallet a person controls is an ed25519 keypair, so its public key is ON the curve. A program-derived address (a pool vault owner, a
// DEX or lending vault, a multisig vault) is OFF the curve by construction. Paying an off-curve owner is paying a program: the money
// is gone unless that program has an instruction to move it, and pool vaults do not. So a holder is an on-curve owner, full stop.
// Operators who really want to pay a specific off-curve address (a Squads vault of a known holder, say) list it in SOLANA_PDA_RECIPIENTS_ALLOW.
const curveCache = new Map();
export function isRealWallet(owner) {
  const k = String(owner || ''); if (!k) return false; const hit = curveCache.get(k); if (hit !== undefined) return hit;
  let ok = false; try { ok = PublicKey.isOnCurve(new PublicKey(k).toBytes()); } catch { ok = false; }
  if (curveCache.size > 50_000) curveCache.clear(); curveCache.set(k, ok); return ok;
}
export const pdaAllowlist = () => new Set(String(process.env.SOLANA_PDA_RECIPIENTS_ALLOW || '').split(',').map(s => s.trim()).filter(Boolean));
/** True when `owner` may be paid: a real wallet (on-curve) that is not a program address, or an explicitly allowed PDA. */
export function payable(owner) { const k = String(owner || ''); if (!k || PROGRAM_ADDRESSES.includes(k) || isEscrow(k)) return false; return isRealWallet(k) || pdaAllowlist().has(k); }
/** Aggregate token accounts into holders by owner, dropping excluded and unpayable owners. Pure: used by every holder snapshot. */
export function aggregateHolders(accounts, exclude = new Set()) {
  const byOwner = new Map();
  for (const a of accounts || []) { const owner = String(a?.owner || ''); let amt = 0n; try { amt = BigInt(a?.amount ?? 0); } catch { amt = 0n; } if (!owner || amt <= 0n || exclude.has(owner) || !payable(owner)) continue; byOwner.set(owner, (byOwner.get(owner) || 0n) + amt); }
  return [...byOwner.entries()].map(([owner, amount]) => ({ owner, amount })).sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
}
