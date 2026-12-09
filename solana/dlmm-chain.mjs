// 🟣 Launches on Meteora DLMM Pro, the chain side: the parameters every Ember launch pool is created with, the instructions the platform
// key signs for it, what the chain says about a pool and its positions, quotes, swaps and fee claims. Built on Meteora's own SDK
// (@meteora-ag/dlmm-pro-sdk, the pin solana/dlmmpro.mjs carries; the program is in beta and its SDK says so). Nothing here decides anything:
// solana/dlmm-launch.mjs launches, solana/dlmm-engine.mjs trades, claims and graduates.
//
//   THE POOL       one LAUNCH pool per coin: the coin is token X, the pair token is token Y. Its address is fixed by the two mints, it needs no
//                  config and no permission, and whoever creates it sets its parameters for good. Ember creates it with the platform key, in
//                  the seconds after the creator's transaction mints the coin, so nobody can be there first; and a pool is CHECKED against
//                  its launch (checkPool) before the platform signs anything else for it.
//   THE GATE       every pool carries the ActivationAccess extension with two slots: a bonding curve (nobody adds or removes liquidity until
//                  the price has reached the graduation target; the flag never clears) and a time gate (nobody swaps before the opening
//                  point). The platform is the one whitelisted depositor: it seeds the curve and the reserve before trading opens. Nobody is
//                  whitelisted to withdraw or to swap, the platform included.
//                  The time gate also keeps everybody else's liquidity out for a while AFTER graduation (dlmm-launch.mjs lpPointFor: 30
//                  days from the launch by default, the most the program takes). In a pool of price ranges a narrow band around the
//                  price earns most of the fees for little money, and those fees are the coin's: its creator's, its module's.
//   FEES           always in the pair token (CollectFeeMode.OnlyY), on buys and on sells. Meteora keeps 20% of a launch pool's fee
//                  (MM_LAUNCH_POOL_PROTOCOL_FEE_BPS) and pays a fifth of that to a swap's referral account (HOST_FEE_BPS): the same 80 / 20
//                  and the same 4% referral a DBC curve had. The other 80% accrues to the liquidity, which is the platform's two positions:
//                  the keeper claims it and routes it by the coin's module, exactly as it routed the DBC partner fee.
//   WHERE A BUILDER HAS TO RUN BEFORE THE ACCOUNT IT WOULD READ EXISTS (a position on a pool created a moment earlier in the same transaction)
//                  the instruction is assembled from the SDK's Anchor program with the same accounts the SDK builder passes.
import { PublicKey } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import BN from 'bn.js';
import { D, SDK, client, nftFor, tokenProgramOf } from './dlmmpro.mjs';
import { toBN, toBig, targetSqrtFor } from './dlmm-curve.mjs';

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const WSOL_MINT = NATIVE_MINT.toBase58();
/** What a Block 0 coin charges in its opening block (solana/block0.mjs BLOCK0_FEE_BPS; repeated here so this file has no import cycle). */
export const OPENING_FEE_BPS = 9000;
const pk = v => (v instanceof PublicKey ? v : new PublicKey(String(v)));
const b58 = v => (v?.toBase58 ? v.toBase58() : String(v || ''));
const NO_HOOKS = { slices: [] };
const writable = keys => keys.map(pubkey => ({ pubkey, isSigner: false, isWritable: true }));
const rng = r => ({ tickLowerId: Number(r.lower ?? r.tickLowerId), tickUpperId: Number(r.upper ?? r.tickUpperId) });
const programOf = p => (p === 'token-2022' || p === TOKEN_2022_PROGRAM_ID || (p?.equals && p.equals(TOKEN_2022_PROGRAM_ID)) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);
export const ataOf = (mint, owner, program = TOKEN_PROGRAM_ID) => getAssociatedTokenAddressSync(pk(mint), pk(owner), true, programOf(program));
export class DlmmError extends Error { constructor(code, message) { super(message); this.code = code; } }

/** The token programs of a launch's two mints: the coin's from the record (a toll coin is Token-2022, every other coin classic SPL), the pair
 *  token's read from the chain once (dlmmpro.mjs caches it). */
export async function programsOf(l) { return { x: l.baseProgram ? programOf(l.baseProgram) : (l.toll ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID), y: l.quoteProgram ? programOf(l.quoteProgram) : await tokenProgramOf(l.quoteMint) }; }
/** Every fixed address of a launch: the pool, its two reserves, the platform's two accounts, the two position NFTs (derived from the platform key,
 *  the pool and a name, so nothing has to be stored to find them again: dlmmpro.mjs nftFor). */
export async function addressesOf(l) {
  const S = await SDK(); const x = pk(l.mint), y = pk(l.quoteMint); const pool = S.deriveLaunchPool(x, y); const p = await programsOf(l); const out = { pool, x, y, xProgram: p.x, yProgram: p.y, reserveX: S.deriveReserve(x, pool), reserveY: S.deriveReserve(y, pool), platform: null, platformX: null, platformY: null, curveNft: null, lockNft: null };
  /* a quote or a trader's swap needs none of the platform's own: a read-only server (no platform key on the machine) still trades. The NFT mints are then the ones the launch recorded. */
  let key = null; try { key = await D.platform(); } catch {}
  if (key) { out.platform = key.publicKey; out.platformX = ataOf(x, key.publicKey, p.x); out.platformY = ataOf(y, key.publicKey, p.y); out.curveNft = await nftFor(pool, 'launch-curve', 0); out.lockNft = await nftFor(pool, 'launch-lock', 0); }
  else { if (l.dlmm?.curveNft) out.curveNft = { publicKey: pk(l.dlmm.curveNft) }; if (l.dlmm?.lockNft) out.lockNft = { publicKey: pk(l.dlmm.lockNft) }; }
  return out;
}
export async function launchPoolAddress(mint, quoteMint) { const S = await SDK(); return S.deriveLaunchPool(pk(mint), pk(quoteMint)); }

// ---- which pair tokens can carry a launch -----------------------------------------------------------------------------------------------------
const pairCache = new Map();
/** Can a launch pool that takes its fees in `quoteMint` be opened? The program allows fees in token Y only when Y is wrapped SOL or USDC, or when
 *  Meteora has created a TOKEN BADGE for the mint (an account of its access registry, theirs to create). Anything else answers 6005
 *  InvalidTokenBadge. { open, why, badge } with the badge address to pass when there is one. Cached: a yes for ten minutes, a no for two. */
export async function pairSupport(quoteMint, { fresh = false } = {}) {
  const key = b58(quoteMint); const hit = pairCache.get(key); if (!fresh && hit && Date.now() - hit.at < (hit.v.open ? 600_000 : 120_000)) return hit.v;
  let v;
  if (key === WSOL_MINT || key === USDC_MINT) v = { open: true, why: '', badge: null, native: true };
  else { const S = await SDK(); const badge = S.deriveTokenBadge(pk(key)); const info = await (await D.conn()).getAccountInfo(badge, 'confirmed');
    v = info && info.owner.equals(S.ACCESS_REGISTRY_PROGRAM_ID) ? { open: true, why: '', badge, native: false } : { open: false, why: 'Meteora has not whitelisted this token for DLMM Pro launch pools yet (it has no token badge; the badge is theirs to create). SOL and USDC need none.', badge: null, native: false }; }
  pairCache.set(key, { at: Date.now(), v }); return v;
}
/** The same for many mints at once (the pair picker): one read per hundred badges. Map(mint → { open, why }). */
export async function pairSupportMany(mints) {
  const out = new Map(); const todo = [];
  for (const m of mints) { const key = b58(m); const hit = pairCache.get(key); if (key === WSOL_MINT || key === USDC_MINT) out.set(key, { open: true, why: '', badge: null, native: true }); else if (hit && Date.now() - hit.at < (hit.v.open ? 600_000 : 120_000)) out.set(key, hit.v); else todo.push(key); }
  if (todo.length) { const S = await SDK(); const conn = await D.conn(); const no = 'Meteora has not whitelisted this token for DLMM Pro launch pools yet (it has no token badge; the badge is theirs to create). SOL and USDC need none.';
    for (let i = 0; i < todo.length; i += 100) { const chunk = todo.slice(i, i + 100); let badges; try { badges = chunk.map(k => S.deriveTokenBadge(pk(k))); } catch { continue; } let infos = []; try { infos = await conn.getMultipleAccountsInfo(badges, 'confirmed'); } catch { continue; }
      chunk.forEach((key, j) => { const info = infos[j]; const v = info && info.owner.equals(S.ACCESS_REGISTRY_PROGRAM_ID) ? { open: true, why: '', badge: badges[j], native: false } : { open: false, why: no, badge: null, native: false }; pairCache.set(key, { at: Date.now(), v }); out.set(key, v); }); } }
  return out;
}
export function forgetPairSupport(quoteMint = '') { if (quoteMint) pairCache.delete(b58(quoteMint)); else pairCache.clear(); }

// ---- the pool's parameters --------------------------------------------------------------------------------------------------------------------
/** The clock a launch's pool counts on: slots when the opening block alone pays 90% (one period of one slot is exactly that block), the
 *  timestamp when a Sniper Shield decays over minutes or nothing is scheduled at all. */
export const clockOf = addons => (addons?.block0 && !addons?.shield ? 'slot' : 'timestamp');
/** The fee block of a launch pool. Fixed tax; or 90% for the opening block and the tax after (Block 0); or a Sniper Shield decaying from its peak
 *  to the tax over its minutes (from 90% on a Block 0 coin: what a Shield starts at is what the opening block pays). The Volatility fee is
 *  Meteora's dynamic fee on top, at most a fifth of the tax, as it was on a curve. */
export async function feeParameters(feeBps, addons = {}) {
  const S = await SDK(); const tax = Number(feeBps);
  const baseFeeParameter = addons.shield
    ? S.timeSchedulerBaseFeeParameters({ baseFeeMode: S.BaseFeeMode.TimeSchedulerExponential, startingBaseFeeBps: Number(addons.shield.peakBps), endingBaseFeeBps: tax, numberOfPeriod: Number(addons.shield.minutes), totalDuration: Number(addons.shield.minutes) * 60 })
    : addons.block0 ? S.timeSchedulerBaseFeeParameters({ baseFeeMode: S.BaseFeeMode.TimeSchedulerLinear, startingBaseFeeBps: OPENING_FEE_BPS, endingBaseFeeBps: tax, numberOfPeriod: 1, totalDuration: 1 })
    : S.fixedBaseFeeParameters(tax);
  return { baseFeeParameter, dynamicFeeParameter: addons.volatilityFee ? S.getDynamicFeeParams(tax, 1) : null };
}
/** The parameters of an Ember launch pool. `openPoint`: the slot (or the second, on the timestamp clock) trading opens at: the pool's activation
 *  point, where its fee schedule starts counting, and the point of its time gate. `lpPoint`: the point from which anybody may add liquidity once
 *  the coin has graduated (the platform, the whitelisted depositor, is never held by it); without one it is the opening point, which is a plain
 *  launch pool: open to all from graduation. */
export async function launchParameters({ plan, feeBps, addons = {}, authority, openPoint, lpPoint = null }) {
  const S = await SDK(); const point = toBN(openPoint); const lp = lpPoint === null || lpPoint === undefined || BigInt(lpPoint) < BigInt(openPoint) ? point : toBN(lpPoint);
  return {
    poolFees: await feeParameters(feeBps, addons), tickSpacing: plan.tickSpacing, collectFeeMode: S.CollectFeeMode.OnlyY, initialSqrtPrice: toBN(plan.initSqrtPrice),
    activationType: clockOf(addons) === 'slot' ? S.ActivationType.Slot : S.ActivationType.Timestamp, activationPoint: point,
    extensions: S.encodePoolExtensions([S.PoolExtension.ActivationAccess]),
    poolActivation: { whitelistedSwap: PublicKey.default, whitelistedAddLiquidity: pk(authority), whitelistedRemoveLiquidity: PublicKey.default,
      activations: [S.bondingCurveActivationParameters({ targetIncreaseBps: plan.targetIncreaseBps }), S.timeBasedActivationParameters({ swapPoint: point, addLiquidityPoint: lp, removeLiquidityPoint: point })] },
  };
}

// ---- instructions the platform signs ----------------------------------------------------------------------------------------------------------
async function program() { return (await client()).program; }
const liquidityAccounts = (S, a, nftMint, owner) => ({ pool: a.pool, position: S.derivePosition(nftMint), nftAccount: S.findNftAccount(nftMint, owner), tickArrayBitmapExtension: null, userTokenX: ataOf(a.x, owner, a.xProgram), userTokenY: ataOf(a.y, owner, a.yProgram), reserveX: a.reserveX, reserveY: a.reserveY, tokenXMint: a.x, tokenYMint: a.y, signer: owner, tokenXProgram: a.xProgram, tokenYProgram: a.yProgram });
/** Pool creation, as the SDK builds it: `creator` is recorded and does not sign; `payer` (the platform) signs, pays the rent and must hold a
 *  balance of both tokens (for SOL the SDK wraps one lamport as that proof). */
export async function initPoolInstructions({ a, creator, parameters, badge = null }) {
  const c = await client(); const built = await c.pool.initializeLaunchPool({ tokenXMint: a.x, tokenYMint: a.y, creator: pk(creator), payer: a.platform, parameters, tokenXProgram: a.xProgram, tokenYProgram: a.yProgram, ...(badge ? { tokenBadgeY: pk(badge) } : {}) });
  if (!built.pool.equals(a.pool)) throw new DlmmError('POOL', 'the SDK derived another pool address'); return built.tx.instructions;
}
/** Mint a position NFT to `owner` with these ranges; the NFT's mint co-signs. */
export async function openPositionInstruction({ a, nftMint, owner, payer, ranges, spacing }) {
  const S = await SDK(); const p = await program(); const tickRanges = ranges.map(rng);
  return p.methods.openPosition({ tickRanges }).accountsPartial({ pool: a.pool, nftMint, nftAccount: S.findNftAccount(nftMint, owner), position: S.derivePosition(nftMint), owner, payer }).remainingAccounts(writable(S.tickArraysForRanges(a.pool, tickRanges, spacing))).instruction();
}
export async function expandPositionInstruction({ a, nftMint, owner, payer, ranges, spacing }) {
  const S = await SDK(); const p = await program(); const tickRanges = ranges.map(rng);
  return p.methods.expandPosition({ tickRanges }).accountsPartial({ pool: a.pool, position: S.derivePosition(nftMint), nftAccount: S.findNftAccount(nftMint, owner), signer: owner, payer }).remainingAccounts(writable(S.tickArraysForRanges(a.pool, tickRanges, spacing))).instruction();
}
/** Deposit explicit liquidity into chosen slots. `maxX` / `maxY` are hard caps on what leaves the wallet (gross of a transfer fee): when the
 *  pool's price moved so that a slot needs another mix, the program refuses the whole instruction.
 *  @param deposits [{ slot, range: { lower, upper }, liquidity }] */
export async function addLiquidityInstruction({ a, nftMint, owner, spacing, deposits, maxX, maxY, expectedLayoutVersion = null }) {
  const S = await SDK(); const p = await program(); const sorted = [...deposits].sort((m, n) => m.slot - n.slot);
  return p.methods.addLiquidity({ maxAmountX: toBN(maxX), maxAmountY: toBN(maxY), expectedLayoutVersion, bitmap: S.liquidityBitmap(sorted.map(d => d.slot)), liquidities: sorted.map(d => toBN(d.liquidity)) }, NO_HOOKS)
    .accountsPartial(liquidityAccounts(S, a, nftMint, owner)).remainingAccounts(writable(S.tickArraysForRanges(a.pool, sorted.map(d => rng(d.range)), spacing))).instruction();
}
/** Withdraw all the unlocked liquidity of every slot; refused unless at least `minX` / `minY` come out (net of a transfer fee). */
export async function removeAllInstruction({ a, nftMint, owner, spacing, ranges, minX, minY, expectedLayoutVersion = null }) {
  const S = await SDK(); const p = await program();
  return p.methods.removeLiquidityByBps({ minAmountX: toBN(minX), minAmountY: toBN(minY), expectedLayoutVersion, bps: 10_000, bitmap: null }, NO_HOOKS)
    .accountsPartial(liquidityAccounts(S, a, nftMint, owner)).remainingAccounts(writable(S.tickArraysForRanges(a.pool, ranges.map(rng), spacing))).instruction();
}
/** Lock everything the position has unlocked, for good. Locked liquidity still earns fees. */
export async function lockInstruction({ a, nftMint, owner, expectedLayoutVersion = null }) {
  const S = await SDK(); const p = await program();
  return p.methods.lockPermanentPosition({ bps: 10_000, expectedLayoutVersion }).accountsPartial({ pool: a.pool, position: S.derivePosition(nftMint), nftAccount: S.findNftAccount(nftMint, owner), signer: owner }).instruction();
}
export async function closePositionInstructions({ a, nftMint, owner, rentReceiver, ranges }) { const c = await client(); return (await c.position.closePosition({ pool: a.pool, owner, nftMint, rentReceiver: pk(rentReceiver), tickRanges: ranges.map(rng) })).tx.instructions; }

// ---- what the chain says ----------------------------------------------------------------------------------------------------------------------
/** `is_reach_target` and `target_increase_bps` of the pool's bonding-curve slot, and the points of its time gate. */
export function readActivation(S, activation) {
  const out = { reachedTarget: false, targetIncreaseBps: 0, swapPoint: 0n, addPoint: 0n, removePoint: 0n, hasCurve: false, hasGate: false };
  for (const slot of activation?.activations || []) { const data = Buffer.from(slot.data);
    if (slot.activationMode === S.ActivationMode.BondingCurve) { out.hasCurve = true; out.reachedTarget = data.readUInt8(0) === 1; out.targetIncreaseBps = Number(data.readBigUInt64LE(7)); }
    else if (slot.activationMode === S.ActivationMode.TimeBased) { out.hasGate = true; out.swapPoint = BigInt(data.readUIntLE(0, 5)); out.addPoint = BigInt(data.readUIntLE(5, 5)); out.removePoint = BigInt(data.readUIntLE(10, 5)); /* three 40-bit points: swap, add liquidity, remove liquidity */ } }
  return out;
}
export async function decodePool(data) { const S = await SDK(); const p = await program(); const pool = p.coder.accounts.decode('pool', data); const { activation } = S.decodePoolExtensionsFromData(data); return { pool, activation: activation ?? null, gate: readActivation(S, activation) }; }
/** Pools as they are on chain, 100 per round trip: [{ address, exists, slot, pool, activation, gate }]. */
export async function readPools(addresses, commitment = 'confirmed') {
  const S = await SDK(); const conn = await D.conn(); const out = [];
  for (let i = 0; i < addresses.length; i += 100) { const chunk = addresses.slice(i, i + 100).map(pk); const { context, value } = await conn.getMultipleAccountsInfoAndContext(chunk, commitment);
    for (let j = 0; j < chunk.length; j++) { const info = value[j]; if (!info || !info.owner.equals(S.DLMM_PRO_PROGRAM_ID)) out.push({ address: chunk[j], exists: false, slot: context.slot }); else out.push({ address: chunk[j], exists: true, slot: context.slot, ...(await decodePool(info.data)) }); } }
  return out;
}
export const readPool = async (address, commitment) => (await readPools([address], commitment))[0];
/** A position as the chain has it: { exists, layoutVersion, slots: [{ index, lower, upper, unlocked, locked, vesting }] }. */
export async function readPosition(nftMint, commitment = 'confirmed') {
  const S = await SDK(); const p = await program(); const address = S.derivePosition(pk(nftMint)); const info = await (await D.conn()).getAccountInfo(address, commitment);
  if (!info || !info.owner.equals(S.DLMM_PRO_PROGRAM_ID)) return { address, exists: false, layoutVersion: 0, slots: [] };
  const header = p.coder.accounts.decode('positionArray', info.data);
  const slots = S.decodePositionsFromData(info.data, false).map((s, index) => ({ index, lower: Number(s.tickLowerId), upper: Number(s.tickUpperId), unlocked: toBig(s.unlockedLiquidity), locked: toBig(s.permanentLockedLiquidity), vesting: toBig(s.vestingLiquidity) }));
  return { address, exists: true, layoutVersion: Number(header.layoutVersion), pool: header.pool, slots };
}
/** The chain's clock: what the program checks an opening point against. */
export async function chainClock() { const S = await SDK(); const c = await S.readClock(await D.conn()); return { slot: BigInt(c.slot.toString()), timestamp: BigInt(c.timestamp.toString()), epoch: BigInt(c.epoch) }; }

/** Check a pool on chain against the launch it belongs to. Anything in the answer means the platform must not sign for it: a launch pool's first
 *  creator sets everything for good, and `creator` is only what that transaction said. Pure, given the SDK and the platform's address. */
export function checkPool(S, { pool, activation, gate }, l, { platform }) {
  const problems = []; const expect = (ok, what) => { if (!ok) problems.push(what); }; const d = l.dlmm || {};
  expect(Number(pool.poolType) === S.PoolType.LaunchPool, 'not a launch pool');
  expect(b58(pool.tokenXMint) === l.mint, 'token X is not the launched coin');
  expect(b58(pool.tokenYMint) === l.quoteMint, 'token Y is not the pair token');
  expect(Number(pool.tickSpacing) === Number(d.tickSpacing), 'the tick spacing differs');
  expect(Number(pool.collectFeeMode) === S.CollectFeeMode.OnlyY, 'fees are not collected in the pair token only');
  expect(Number(pool.partnerFeeBps) === 0, 'a partner fee is configured');
  expect(Number(pool.poolStatus) === 0, 'pool actions are disabled');
  expect(toBig(pool.initSqrtPrice) === BigInt(d.initSqrtPrice || 0), 'the opening price differs');
  expect(Number(pool.extensions) === S.encodePoolExtensions([S.PoolExtension.ActivationAccess]), 'the pool extensions differ');
  if (!activation || !gate?.hasCurve) problems.push('the bonding-curve gate is missing');
  else { expect(b58(activation.whitelistedAddLiquidity) === b58(platform), 'the whitelisted depositor is not the platform');
    expect(activation.whitelistedRemoveLiquidity.equals(PublicKey.default), 'a wallet is whitelisted to withdraw before graduation');
    expect(activation.whitelistedSwap.equals(PublicKey.default), 'a wallet is whitelisted to swap before the opening');
    expect(gate.targetIncreaseBps === Number(d.targetBps), 'the graduation target differs'); }
  /* the fee the pool settles at, long after its schedule: the coin's tax (an exponential schedule settles a hair above it, never below, never 5% over) */
  try { const from = new BN(String(pool.activationPoint ?? 0)); const settled = toBig(S.getBaseFeeNumerator(pool.feeConfig.baseFee, from.add(new BN(1_000_000_000)), from, pool.initSqrtPrice, pool.initSqrtPrice)); const want = toBig(S.bpsToFeeNumerator(Number(l.feeBps))); expect(settled >= want && settled <= want + want / 20n, `the settled fee is not ${Number(l.feeBps) / 100}%`); } catch (e) { problems.push(`the fee schedule cannot be read (${String(e?.message || e).slice(0, 60)})`); }
  return problems;
}

// ---- quotes, swaps, claims --------------------------------------------------------------------------------------------------------------------
/** An exact-in quote from the pool as it is now. When the pool cannot take the whole input the quote is redone for the part it can, and
 *  `capped` says so. `sell`: the coin for the pair token. Amounts in base units, as BigInt. */
export async function quoteExactIn({ pool, amount, sell, swapper = null, referral = false, maxTickArrays = 4 }) {
  const amountIn0 = BigInt(amount); if (amountIn0 <= 0n) throw new DlmmError('INPUT', 'the amount must be positive'); const c = await client();
  const run = n => c.pool.quoteExactIn({ pool: pk(pool), inputAmount: toBN(n), swapForY: Boolean(sell), swapper: swapper ? pk(swapper) : null, hasReferral: Boolean(referral), maxTickArrays });
  let amountIn = amountIn0; let r = await run(amountIn); let capped = false;
  if (!r.quote.amountLeft.isZero()) { capped = true; amountIn = amountIn0 - toBig(r.quote.amountLeft); if (amountIn <= 0n) throw new DlmmError('NO_LIQUIDITY', 'there is no liquidity in that direction right now'); r = await run(amountIn); if (!r.quote.amountLeft.isZero()) throw new DlmmError('NO_LIQUIDITY', 'not enough liquidity for that size'); }
  const q = r.quote; const fee = toBig(q.mmFee) + toBig(q.protocolFee) + toBig(q.hostFee) + toBig(q.partnerFee) + toBig(q.limitOrderFee);
  return { capped, amountIn, amountOut: toBig(q.transferFeeExcludedOutAmount), fee, lpFee: toBig(q.mmFee), protocolFee: toBig(q.protocolFee), hostFee: toBig(q.hostFee), nextSqrtPrice: toBig(q.nextSqrtPrice), tickArrays: r.tickArrays, tickArrayBitmapExtension: r.tickArrayBitmapExtension };
}
/** The swap's instructions for `user`, from a quote: the SDK creates the accounts that are missing and wraps and unwraps SOL inside the
 *  transaction. `referral`: the token account (of the pair token) Meteora pays the host fee to; it may be the swapper's own. */
export async function swapInstructions({ a, user, sell, amountIn, minimumOut, quoted, referral = null }) {
  const c = await client();
  const { tx } = await c.pool.swap({ pool: a.pool, tokenXMint: a.x, tokenYMint: a.y, user: pk(user), swapForY: Boolean(sell), tickArrays: quoted.tickArrays, tickArrayBitmapExtension: quoted.tickArrayBitmapExtension ?? null, tokenXProgram: a.xProgram, tokenYProgram: a.yProgram,
    transferHookX: [], transferHookY: [], transferHookReferral: [] /* no Ember coin on DLMM Pro carries a transfer hook, and a pair token with one is refused at launch */, ...(referral ? { referral: pk(referral) } : {}), parameters: { inputAmount: toBN(amountIn), minimumOutputAmount: toBN(minimumOut) } });
  return tx.instructions;
}
/** What a position can claim now and the instructions that claim it into `owner`'s own token accounts, WITHOUT unwrapping: a SOL pair's fees
 *  arrive as wrapped SOL in the platform's account, where the keeper has always found a claim. `guard`: the claim carries the pair-token amount
 *  read here as its minimum, so a second copy of it (or one that lands after the fees went another way) fails as a whole instead of paying on
 *  money that never came in. */
export async function claimFeeInstructions({ a, nftMint, owner, guard = false }) {
  const S = await SDK(); const c = await client(); const who = pk(owner); const claimable = await c.position.getClaimableFees({ pool: a.pool, nftMint: pk(nftMint) });
  const feeX = toBig(claimable.feeX), feeY = toBig(claimable.feeY); if (feeX === 0n && feeY === 0n) return { feeX, feeY, instructions: [] };
  const { tx } = await c.position.claimFee({ pool: a.pool, nftMint: pk(nftMint), owner: who, signer: who, tokenXMint: a.x, tokenYMint: a.y, tokenXProgram: a.xProgram, tokenYProgram: a.yProgram, transferHookX: [], transferHookY: [], bitmap: claimable.bitmap, tickRanges: claimable.tickRanges, ...(guard ? { minAmountY: toBN(feeY) } : {}) });
  const own = tx.instructions.filter(i => i.programId.equals(S.DLMM_PRO_PROGRAM_ID)); /* the program's own two instructions (refresh, claim): the accounts are made here, and nothing is unwrapped */
  return { feeX, feeY, instructions: [createAssociatedTokenAccountIdempotentInstruction(who, ataOf(a.x, who, a.xProgram), who, a.x, a.xProgram), createAssociatedTokenAccountIdempotentInstruction(who, ataOf(a.y, who, a.yProgram), who, a.y, a.yProgram), ...own] };
}
export { targetSqrtFor };
