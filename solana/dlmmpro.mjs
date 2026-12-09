// 🟣 Meteora DLMM Pro, the chain side: every account read and every unsigned transaction the Pro modules need, built with Meteora's own SDK
// (@meteora-ag/dlmm-pro-sdk, pinned: the program is in beta and its SDK says so). Nothing here decides anything; solana/pro.mjs does.
//
//   THE POOL      one LAUNCH pool per coin, the coin as token X and wrapped SOL as token Y. A launch pool needs no config and no permission from
//                 Meteora, its address is fixed by the two mints, and whoever creates it first sets its parameters for good. So a pool that
//                 already exists is INSPECTED, never trusted: Ember only puts money into one whose parameters cannot trap it (inspectPool).
//   SOL           the SDK wraps what a transaction pays in SOL and closes the wallet's wrapped-SOL account at the end, unwrapping whatever
//                 else was in it. So what a transaction cost is read as the change of the wallet's lamports PLUS the change of its
//                 wrapped-SOL account, from the confirmed transaction itself (meter): SOL another module left wrapped there cancels out.
//   NFTs          an order and a position are Token-2022 NFTs whose mint must sign once, at creation. Ember derives those mints from the
//                 platform key, the pool, a kind and a small number, so nothing new has to be stored: every order and position this key ever
//                 opened on a pool is found again by reading those few addresses (scanOrders, scanPositions), whatever a book remembers.
import { createHash } from 'node:crypto';
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createBurnCheckedInstruction, NATIVE_MINT, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import BN from 'bn.js';
import { PRO_POLICY, alignDown } from './pro-core.mjs';

export const DLMM_PRO_PROGRAM = 'dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n';
export const DLMM_PRO_SDK = '@meteora-ag/dlmm-pro-sdk@0.1.2';
export const WSOL = NATIVE_MINT.toBase58();
export const LEGACY_LIMIT = 1232;

/** What the tests replace: the connection, the platform key, the sender (modes.send: priority fee, blacklist, emergency guard, confirmation). */
export const _deps = { conn: null, platform: null, send: null, now: null, history: null, launchSigner: null };
export const D = {
  async conn() { return _deps.conn ? _deps.conn() : (await import('./dbc.mjs')).solanaConnection(); },
  async platform() { return _deps.platform ? _deps.platform() : (await import('./dbc.mjs')).platformKeypair(); },
  /** The wallet that co-signs a launch for indexers and terminals: SOLANA_LAUNCH_SIGNER_KEYPAIR, or the platform wallet without it (dbc.mjs launchSignerKeypair,
   *  the one a curve launch was signed with). A test that hands in its own platform gets that platform unless it names a signer too. */
  async launchSigner() { if (_deps.launchSigner) return _deps.launchSigner(); if (_deps.platform) return _deps.platform(); return (await import('./dbc.mjs')).launchSignerKeypair(); },
  async send(tx, signers, opts) { return _deps.send ? _deps.send(tx, signers, opts) : (await import('./modes.mjs')).send(tx, signers, opts); },
  now() { return _deps.now ? _deps.now() : Math.floor(Date.now() / 1000); },
  /** The nodes that keep history, one connection each (solana/reconcile.mjs historyUrls: SOLANA_HISTORY_RPC_URL, the pool's endpoints, the public endpoint). */
  async history() { if (_deps.history) return _deps.history(); const { Connection } = await import('@solana/web3.js'); const { historyUrls } = await import('./reconcile.mjs'); return historyUrls().map(url => new Connection(url, 'confirmed')); },
};
let sdkMod = null; export async function SDK() { return (sdkMod ||= await import('@meteora-ag/dlmm-pro-sdk')); }
const clients = new WeakMap();
export async function client() { const conn = await D.conn(); let c = clients.get(conn); if (!c) { const S = await SDK(); c = new S.DlmmProClient(conn, 'confirmed'); clients.set(conn, c); } return c; }
const pk = v => (v instanceof PublicKey ? v : new PublicKey(String(v)));
const b58 = v => (v?.toBase58 ? v.toBase58() : String(v || ''));
const bn = v => new BN(BigInt(v).toString());
export class ProError extends Error { constructor(code, message) { super(message); this.code = code; } }
const programs = new Map();
/** The token program that owns a mint, read from the chain once. */
export async function tokenProgramOf(mint) { const k = b58(mint); let p = programs.get(k); if (!p) { const info = await (await D.conn()).getAccountInfo(pk(mint), 'confirmed'); if (!info) throw new ProError('NO_MINT', `mint ${k} not found`); p = info.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; programs.set(k, p); } return p; }
export async function coinAta(coinMint, owner) { return getAssociatedTokenAddressSync(pk(coinMint), pk(owner), true, await tokenProgramOf(coinMint)); }
export const wsolAta = owner => getAssociatedTokenAddressSync(NATIVE_MINT, pk(owner), true);

/** The mint of the n-th order or position NFT of a pool: a keypair only this platform key can derive. It signs once, when the NFT is minted. */
export async function nftFor(pool, kind, seq) { const p = await D.platform(); return Keypair.fromSeed(createHash('sha256').update('ember/pro/nft/v1\n').update(Buffer.from(p.secretKey.slice(0, 32))).update(`\n${b58(pool)}\n${kind}\n${Number(seq)}`).digest()); }

// ---- the pool -----------------------------------------------------------------------------------------------------------------------------
export async function launchPoolOf(coinMint) { const S = await SDK(); return S.deriveLaunchPool(pk(coinMint), NATIVE_MINT); }
/** The parameters of an Ember Pro pool at `tick0` (a usable tick). Fixed fee, volatility surcharge, fees in SOL, liquidity mining on, no activation gate. */
export async function poolSpec(tick0) {
  const S = await SDK(); const spacing = PRO_POLICY.tickSpacing; if (tick0 % spacing) throw new ProError('INPUT', `tick ${tick0} is not a multiple of ${spacing}`);
  return { poolFees: { baseFeeParameter: S.fixedBaseFeeParameters(PRO_POLICY.feeBps), dynamicFeeParameter: S.getDynamicFeeParams(PRO_POLICY.feeBps, 1) }, tickSpacing: spacing, collectFeeMode: S.CollectFeeMode.OnlyY, initialSqrtPrice: S.getSqrtPriceFromTickId(tick0), activationType: S.ActivationType.Timestamp, activationPoint: null, extensions: S.encodePoolExtensions([S.PoolExtension.LiquidityMining]), poolActivation: null };
}
/** Why a pool state is not one Ember will put money into, or '' when it is. A launch pool's first creator sets everything for good, and the `creator`
 *  field is just what that transaction said (the creator does not sign). So a pool Ember did not create is used only when it is EXACTLY the pool
 *  Ember would have created: the same orientation, a launch pool, no activation gate, fees in SOL, not paused, no partner, the same fixed fee, the
 *  same tick spacing and the same volatility surcharge (a surcharge can be set to climb to 99% after a 3% move: a wall behind it buys for nothing).
 *  Where its price starts is not checked here: a round only places anything where the pool's price and the market's agree (solana/pro.mjs).
 *  Pure, given the SDK's enums and Ember's own parameters (`spec`, poolSpec). */
export function poolRefusal(st, { coinMint, S, spec = null }) {
  if (!st) return 'no pool';
  if (b58(st.tokenXMint) !== b58(coinMint) || b58(st.tokenYMint) !== WSOL) return 'the pool was created with SOL as token X';
  if (Number(st.poolType) !== S.PoolType.LaunchPool) return 'not a launch pool';
  if (S.isSupportExtension(st.extensions, S.PoolExtension.ActivationAccess)) return 'the pool has an activation gate';
  if (Number(st.collectFeeMode) !== S.CollectFeeMode.OnlyY) return 'the pool takes its fees in the coin';
  if (Number(st.poolStatus) !== 0) return 'the pool is paused';
  if (Number(st.feeConfig?.baseFee?.baseFeeMode) !== S.BaseFeeMode.Fixed) return 'the pool has a scheduled fee';
  if (Number(st.partnerFeeBps) !== 0) return 'the pool has a partner';
  const want = spec || { tickSpacing: PRO_POLICY.tickSpacing, poolFees: { baseFeeParameter: S.fixedBaseFeeParameters(PRO_POLICY.feeBps), dynamicFeeParameter: S.getDynamicFeeParams(PRO_POLICY.feeBps, 1) } };
  const fee = Buffer.from(st.feeConfig.baseFee.data).readBigUInt64LE(0), mine = Buffer.from(want.poolFees.baseFeeParameter.data).readBigUInt64LE(0); if (fee !== mine) return `the pool's fee is ${(Number(fee) / 1e7).toFixed(2)}%, Ember's is ${(Number(mine) / 1e7).toFixed(2)}%`;
  const spacing = Number(st.tickSpacing); if (spacing !== Number(want.tickSpacing)) return `the pool's tick spacing is ${spacing}, Ember's is ${want.tickSpacing}`;
  const dyn = st.feeConfig?.dynamicFee || {}, d0 = want.poolFees.dynamicFeeParameter || {}; for (const k of Object.keys(d0)) if (Number(dyn[k]) !== Number(d0[k])) return 'the pool\'s volatility surcharge is not Ember\'s';
  return '';
}
const view = (address, st, S) => ({ address: b58(address), tick: Number(st.tickCurrentId), spacing: Number(st.tickSpacing), sqrtPrice: st.sqrtPrice.toString(), liquidity: st.liquidity.toString(), feeBps: Number(Buffer.from(st.feeConfig.baseFee.data).readBigUInt64LE(0)) / 100_000, creator: b58(st.creator), mining: S.isSupportExtension(st.extensions, S.PoolExtension.LiquidityMining), reserveX: b58(st.reserveX), reserveY: b58(st.reserveY) });
/** The coin's launch pool as it is on chain: { address, exists, usable, why, farmable, ...view }. `farmable`: liquidity mining is on and the pool's
 *  creator is this platform (only the creator can initialise the creator reward slot). */
export async function inspectPool(coinMint) {
  const S = await SDK(); const c = await client(); const address = await launchPoolOf(coinMint); const info = await (await D.conn()).getAccountInfo(address, 'confirmed');
  if (!info) return { address: address.toBase58(), exists: false, usable: false, why: 'not created yet', farmable: false };
  if (!info.owner.equals(S.DLMM_PRO_PROGRAM_ID)) return { address: address.toBase58(), exists: true, usable: false, why: 'the address is not a DLMM Pro account', farmable: false };
  const st = await c.state.fetchPool(address); const why = poolRefusal(st, { coinMint, S }); const v = view(address, st, S); const platform = await D.platform();
  return { ...v, exists: true, usable: !why, why, farmable: !why && v.mining && v.creator === platform.publicKey.toBase58() };
}
export async function readPool(address) { const S = await SDK(); const c = await client(); return view(address, await c.state.fetchPool(pk(address)), S); }
/** Create the coin's launch pool at `tick0`. The platform must hold a balance of the coin (the program asks for proof of both tokens). */
export async function buildCreatePool({ coinMint, tick0 }) {
  const c = await client(); const platform = await D.platform(); const r = await c.pool.initializeLaunchPool({ tokenXMint: pk(coinMint), tokenYMint: NATIVE_MINT, creator: platform.publicKey, payer: platform.publicKey, parameters: await poolSpec(tick0) });
  return { tx: r.tx, pool: r.pool.toBase58() };
}

// ---- 🧱 orders ----------------------------------------------------------------------------------------------------------------------------
/** What an order of n ticks locks in rent while it stands (it comes back when the order is closed), plus the one tick array a first order may
 *  have to create. Measured against dlmm-pro 0.1.0; the round sizes the wall on the simulation, this only has to be close. Pure. */
/* Measured against dlmm-pro 0.1.0: an order of n ticks holds 8,459,000 + 1,503,400 n lamports beyond its bids while it stands (its NFT, its account, and
   192 bytes of rent in the tick array for every tick it is the first to use), all of it returned when the order is cancelled and closed. A tick array
   nobody had used yet costs 1,336,320 once more, and that part stays with the pool. */
export const orderRent = n => 8_600_000n + 1_510_000n * BigInt(n);
export const TICK_ARRAY_RENT = 1_400_000n;
/** A wall: one limit order of SOL bids at `ticks` ([{ id, lamports }], ascending). Absolute ticks: the program refuses it if the pool's price
 *  has fallen under a rung in the meantime, and the next round plans again. */
export async function buildOpenWall({ pool, nft, ticks }) {
  const c = await client(); const platform = await D.platform(); const total = ticks.reduce((a, t) => a + BigInt(t.lamports), 0n);
  const r = await c.limitOrder.openLimitOrder({ pool: pk(pool), nftMint: nft.publicKey, owner: platform.publicKey, payer: platform.publicKey, tokenMint: NATIVE_MINT, parameters: { isAskSide: false, maxAmount: bn(total), relativeTick: null, ticks: ticks.map(t => ({ id: Number(t.id), amount: bn(t.lamports) })) } });
  return { tx: r.tx, order: r.limitOrder.toBase58(), total };
}
/** The coin for sale at `ticks` ([{ id, atoms }], above the pool's price): the keeper's own order that a price sync buys into. */
export async function buildDustAsk({ pool, coinMint, nft, ticks }) {
  const c = await client(); const platform = await D.platform(); const total = ticks.reduce((a, t) => a + BigInt(t.atoms), 0n);
  const r = await c.limitOrder.openLimitOrder({ pool: pk(pool), nftMint: nft.publicKey, owner: platform.publicKey, payer: platform.publicKey, tokenMint: pk(coinMint), parameters: { isAskSide: true, maxAmount: bn(total), relativeTick: null, ticks: ticks.map(t => ({ id: Number(t.id), amount: bn(t.atoms) })) } });
  return { tx: r.tx, order: r.limitOrder.toBase58() };
}
/** Take an order down: cancel every tick it still has (the unfilled SOL, the coin it bought and its share of the fees come back) and close it
 *  (its rent comes back), in one transaction when that fits a legacy transaction, else `split` is true and the caller sends two. */
export async function buildTakeDown({ pool, coinMint, nftMint }) {
  const c = await client(); const platform = await D.platform(); const base = { pool: pk(pool), nftMint: pk(nftMint), owner: platform.publicKey };
  const cancel = await c.limitOrder.cancelLimitOrder({ ...base, signer: platform.publicKey, tokenXMint: pk(coinMint), tokenYMint: NATIVE_MINT });
  const close = await c.limitOrder.closeLimitOrder({ ...base, rentReceiver: platform.publicKey });
  const both = new Transaction().add(...cancel.tx.instructions, ...close.tx.instructions); if (legacySize(both, platform.publicKey) <= LEGACY_LIMIT - 60) return { tx: both, split: false };
  return { tx: cancel.tx, closeTx: close.tx, split: true };
}
export async function buildCloseOrder({ pool, nftMint }) { const c = await client(); const platform = await D.platform(); return (await c.limitOrder.closeLimitOrder({ pool: pk(pool), nftMint: pk(nftMint), owner: platform.publicKey, rentReceiver: platform.publicKey })).tx; }
/** An order as the chain has it: null when it does not exist, else its ticks ({ id, lamports or atoms still placed }). */
export async function readOrder(nftMint) {
  const S = await SDK(); const c = await client(); const address = S.deriveLimitOrder(pk(nftMint)); const info = await (await D.conn()).getAccountInfo(address, 'confirmed'); if (!info) return null;
  const head = await c.state.fetchLimitOrder(address); const ticks = await c.state.decodeLimitOrderData(address);
  return { order: address.toBase58(), pool: b58(head.pool), ticks: ticks.map(t => ({ id: Number(t.tickId), amount: t.amount.toString(), ask: Number(t.isAsk) === 1 })) };
}
/** Every order of this key on a pool whose NFT sits on the ring of `n` addresses of a `kind`: [{ seq, nft, order, pool, ticks }]. One read for
 *  the ring, one for each order found. This is how an order the book has lost is found again, whatever the book remembers. */
export async function scanOrders(pool, kind, n) {
  const S = await SDK(); const nfts = await Promise.all(Array.from({ length: n }, (_, i) => nftFor(pool, kind, i))); const infos = await (await D.conn()).getMultipleAccountsInfo(nfts.map(k => S.deriveLimitOrder(k.publicKey)), 'confirmed'); const out = [];
  for (let i = 0; i < n; i++) { if (!infos[i]) continue; const o = await readOrder(nfts[i].publicKey); if (o && o.pool === b58(pool)) out.push({ seq: i, nft: nfts[i].publicKey.toBase58(), ...o }); } return out;
}
/** The same for positions, which are numbered on and never closed: the first `n` numbers. [{ seq, nft, position, pool, slots }]. */
export async function scanPositions(pool, kind, n, { mining = true } = {}) {
  const S = await SDK(); const nfts = await Promise.all(Array.from({ length: n }, (_, i) => nftFor(pool, kind, i))); const infos = await (await D.conn()).getMultipleAccountsInfo(nfts.map(k => S.derivePosition(k.publicKey)), 'confirmed'); const out = [];
  for (let i = 0; i < n; i++) { if (!infos[i]) continue; const p = await readPosition(nfts[i].publicKey, { mining }); if (p && p.pool === b58(pool)) out.push({ seq: i, nft: nfts[i].publicKey.toBase58(), ...p }); } return out;
}
/** What the platform wallet holds of the coin right now, in atoms (0n when it has no account of it). */
export async function coinBalance(coinMint) { const info = await (await D.conn()).getAccountInfo(await coinAta(coinMint, (await D.platform()).publicKey), 'confirmed'); return tokenAmount(info); }
/** The transactions that touched an address, oldest first, each as the meter reads it ({ sig, found, failed, lamports, coinRaw }), asked of the
 *  nodes that keep history; `whole` says the list reaches back to the address's first transaction. Empty when no node can list them. */
export async function txsOf(address, { coinMint = null, limit = 20 } = {}) {
  for (const conn of await D.history()) { let infos; try { infos = await conn.getSignaturesForAddress(pk(address), { limit }, 'confirmed'); } catch { continue; } if (!infos?.length) continue;
    const list = []; for (const i of [...infos].reverse()) { const m = await meterOn(conn, i.signature, { coinMint, tries: 1 }).catch(() => ({ found: false })); list.push({ sig: i.signature, ...m }); } return { list, whole: infos.length < limit }; }
  return { list: [], whole: false };
}
/** The transaction that created an address, as the meter reads it: { found, lamports, coinRaw, sig }. Not found when no node that keeps history
 *  can list the address back to its beginning. */
export async function firstTxOf(address, { coinMint = null } = {}) {
  for (const conn of await D.history()) { let infos; try { infos = await conn.getSignaturesForAddress(pk(address), { limit: 1000 }, 'confirmed'); } catch { continue; } if (!infos?.length || infos.length >= 1000) continue;
    const sig = infos[infos.length - 1].signature; const m = await meterOn(conn, sig, { coinMint, tries: 1 }).catch(() => ({ found: false })); if (m.found && !m.failed) return { ...m, sig }; }
  return { found: false, lamports: 0n, coinRaw: 0n, sig: '' };
}
export async function buildBurn({ coinMint, raw, decimals = 6 }) { const platform = await D.platform(); const program = await tokenProgramOf(coinMint); return new Transaction().add(createBurnCheckedInstruction(await coinAta(coinMint, platform.publicKey), pk(coinMint), platform.publicKey, BigInt(raw), decimals, [], program)); }

// ---- swaps --------------------------------------------------------------------------------------------------------------------------------
/** Quote an exact-in swap on the pool. `sell`: the coin for SOL. Returns the SDK's quote and the accounts the swap needs. */
export async function quote({ pool, amountIn, sell, swapper, referral = false, maxTickArrays = 4 }) { const c = await client(); return c.pool.quoteExactIn({ pool: pk(pool), inputAmount: bn(amountIn), swapForY: Boolean(sell), swapper: swapper ? pk(swapper) : null, hasReferral: Boolean(referral), maxTickArrays }); }
export async function buildSwap({ pool, coinMint, user, amountIn, minOut, sell, quoted, referral = null }) {
  const c = await client(); const r = await c.pool.swap({ pool: pk(pool), tokenXMint: pk(coinMint), tokenYMint: NATIVE_MINT, user: pk(user), swapForY: Boolean(sell), tickArrays: quoted.tickArrays, tickArrayBitmapExtension: quoted.tickArrayBitmapExtension, parameters: { inputAmount: bn(amountIn), minimumOutputAmount: bn(minOut) }, ...(referral ? { referral: pk(referral) } : {}) });
  return r.tx;
}

// ---- ⛰ positions --------------------------------------------------------------------------------------------------------------------------
const range = b => ({ tickLowerId: Number(b.lower), tickUpperId: Number(b.upper) });
export async function buildOpenPosition({ pool, nft, bands, owner = null, payer = null }) { const c = await client(); const platform = await D.platform(); const r = await c.position.openPosition({ pool: pk(pool), owner: pk(owner || platform.publicKey), payer: pk(payer || owner || platform.publicKey), nftMint: nft.publicKey, tickRanges: bands.map(range) }); return { tx: r.tx, position: r.position.toBase58() }; }
export async function buildExpand({ pool, nftMint, band }) { const c = await client(); const platform = await D.platform(); return (await c.position.expandPosition({ pool: pk(pool), signer: platform.publicKey, payer: platform.publicKey, nftMint: pk(nftMint), owner: platform.publicKey, tickRanges: [range(band)] })).tx; }
/** SOL only into slot `index` (a band entirely under the price), then lock everything the position has unlocked, in one transaction. */
export async function buildAddAndLock({ pool, coinMint, nftMint, band, index, lamports }) {
  const c = await client(); const platform = await D.platform(); const acc = { pool: pk(pool), nftMint: pk(nftMint), owner: platform.publicKey, signer: platform.publicKey, tokenXMint: pk(coinMint), tokenYMint: NATIVE_MINT };
  const add = await c.position.addLiquidityImbalance({ ...acc, tickRanges: [range(band)], parameters: { maxAmountX: null, maxAmountY: bn(lamports), slippage: { sqrtPriceSlippage: null, minLiquidity: null }, expectedLayoutVersion: null, index } });
  const lock = await c.position.lockPermanentPosition({ pool: pk(pool), nftMint: pk(nftMint), owner: platform.publicKey, bps: 10_000 });
  return new Transaction().add(...add.tx.instructions, ...lock.tx.instructions);
}
/** The liquidity `lamports` of SOL mints in a band that lies under the pool's price, by the SDK's own arithmetic (the program's). */
export async function liquidityFor({ lamports, band, tick, sqrtPrice }) { const S = await SDK(); return BigInt(S.getLiquidityFromAmounts({ maxTokenX: new BN(0), maxTokenY: bn(lamports), tickLowerId: Number(band.lower), tickUpperId: Number(band.upper), tickCurrentId: Number(tick), currentSqrtPrice: new BN(String(sqrtPrice)) }).toString()); }
/** Collect what the pool's creator reward slot owes some slots of a position of the platform's (their indexes in `indexes`, their ranges in `bands`). */
export async function buildClaimRewards({ pool, nftMint, indexes, bands }) {
  const S = await SDK(); const c = await client(); const platform = await D.platform();
  return (await c.reward.claimReward({ pool: pk(pool), nftMint: pk(nftMint), owner: platform.publicKey, signer: platform.publicKey, rewardMint: NATIVE_MINT, rewardIndex: S.CREATOR_REWARD_INDEX, bitmap: S.liquidityBitmap(indexes), tickRanges: bands.map(range) })).tx;
}
/** What a position could claim right now, and the transaction that claims it (null when nothing). */
export async function buildClaimFees({ pool, coinMint, nftMint, owner = null }) {
  const c = await client(); const platform = await D.platform(); const who = pk(owner || platform.publicKey); const cf = await c.position.getClaimableFees({ pool: pk(pool), nftMint: pk(nftMint) }); const feeX = BigInt(cf.feeX.toString()), feeY = BigInt(cf.feeY.toString());
  if (feeX <= 0n && feeY <= 0n) return { tx: null, feeX, feeY, claimable: cf };
  const r = await c.position.claimFee({ pool: pk(pool), nftMint: pk(nftMint), owner: who, signer: who, tokenXMint: pk(coinMint), tokenYMint: NATIVE_MINT, bitmap: cf.bitmap, tickRanges: cf.tickRanges }); return { tx: r.tx, feeX, feeY, claimable: cf };
}
/** A position as the chain has it: null when it does not exist, else its slots. */
export async function readPosition(nftMint, { mining = true } = {}) {
  const S = await SDK(); const c = await client(); const address = S.derivePosition(pk(nftMint)); const info = await (await D.conn()).getAccountInfo(address, 'confirmed'); if (!info) return null;
  const p = await c.state.fetchPositionArrayWithPositions(address, { withReward: mining });
  return { position: address.toBase58(), pool: b58(p.positionArray.pool), layout: Number(p.positionArray.layoutVersion), slots: p.positions.map((s, i) => ({ index: i, lower: Number(s.tickLowerId), upper: Number(s.tickUpperId), unlocked: s.unlockedLiquidity.toString(), locked: s.permanentLockedLiquidity.toString(), liquidity: S.positionTotalLiquidity(s).toString(), reward: s.rewards?.[0]?.pendingAmount?.toString?.() || '0' })) };
}
/** The SOL and the coin a liquidity amount in a band is worth at the pool's price. */
export async function amountsOf({ liquidity, band, tick, sqrtPrice }) { if (BigInt(liquidity) <= 0n) return { coinRaw: 0n, lamports: 0n }; const S = await SDK(); const a = S.getAmountsFromLiquidity({ tickCurrentId: Number(tick), tickLowerId: Number(band.lower), tickUpperId: Number(band.upper), currentSqrtPrice: new BN(String(sqrtPrice)), liquidity: bn(liquidity).neg() }); const abs = v => { const n = BigInt(v.toString()); return n < 0n ? -n : n; }; return { coinRaw: abs(a.amountX), lamports: abs(a.amountY) }; }

// ---- 🌾 rewards ---------------------------------------------------------------------------------------------------------------------------
/** The pool's creator reward slot: { initialized, mint, authority, openTime, endTime, perDayLamports, vault, emptySeconds }. */
export async function readFarm(pool) {
  const S = await SDK(); const c = await client(); const { extensions } = await c.state.fetchPoolWithExtensions(pk(pool)); const r = extensions.rewards?.[S.CREATOR_REWARD_INDEX];
  if (!r || r.mint.equals(PublicKey.default)) return { initialized: false, mint: '', authority: '', openTime: 0, endTime: 0, perDayLamports: 0n, vault: '', emptySeconds: 0, rate: '0', growth: '0', lastUpdate: 0 };
  return { initialized: true, mint: b58(r.mint), authority: b58(r.authority), openTime: Number(r.openTime), endTime: Number(r.endTime), perDayLamports: BigInt(r.emissionPerSecond.toString()) * 86_400n >> 64n, vault: b58(r.vault), emptySeconds: Number(r.cumulativeSecondsWithEmptyLiquidityReward),
    rate: r.emissionPerSecond.toString(), growth: r.rewardGrowthGlobal.toString(), lastUpdate: Number(r.lastUpdateTime) }; /* rate: lamports a second, Q64.64; growth: what one unit of liquidity in range has earned since the slot was opened, Q64.64 */
}
export async function buildInitFarm({ pool }) { const c = await client(); const platform = await D.platform(); return (await c.reward.initializeReward({ pool: pk(pool), rewardMint: NATIVE_MINT, rewardAuthority: platform.publicKey, creator: platform.publicKey, payer: platform.publicKey })).tx; }
export async function buildFundFarm({ pool, plan }) {
  const S = await SDK(); const c = await client(); const platform = await D.platform();
  return (await c.reward.setRewardEmission({ pool: pk(pool), rewardMint: NATIVE_MINT, funder: platform.publicKey, authority: platform.publicKey, parameters: { index: S.CREATOR_REWARD_INDEX, openTime: new BN(plan.openTime), endTime: new BN(plan.endTime), emissionPerSecond: bn(plan.emissionPerSecond), maxAmount: bn(plan.maxAmount) } })).tx;
}
/** Take back what the last emission paid out while nobody was in range. Also brings the slot up to its end, which the next funding needs. */
export async function buildFarmReturn({ pool }) { const S = await SDK(); const c = await client(); const platform = await D.platform(); return (await c.reward.withdrawIneligibleRewards({ pool: pk(pool), rewardMint: NATIVE_MINT, authority: platform.publicKey, rewardIndex: S.CREATOR_REWARD_INDEX })).tx; }
/** The chain's own clock (the reward window is checked against it, not against this server's). */
export async function chainNow() { const S = await SDK(); return Number((await S.readClock(await D.conn())).timestamp); }

/** The compute budget of a step: a limit a quarter above what its simulation used, at the server's priority price. Without a limit a transaction
 *  pays the price on 200,000 units per instruction whatever it uses, five to ten times more than these do. Returns { limit, price, fee }. */
export function budgetFor(units) { const price = Math.max(0, Math.round(Number(process.env.SOLANA_PRIORITY_FEE_MICROLAMPORTS || 100_000)) || 0); /* read the way dbc.mjs reads it: unset or empty is 100,000, "0" is none */ const u = Number(units || 0); /* an RPC that says nothing about the units a simulation used gets a roomy limit, never a limit of nothing */ const limit = u > 0 ? Math.min(1_400_000, Math.ceil(u * 1.25) + 15_000) : 400_000; return { limit, price, fee: BigInt(Math.ceil(limit * price / 1_000_000)) }; }
/** Put that budget at the front of a transaction (once). Returns the priority fee it will pay, in lamports. */
export function withBudget(tx, units) { if (!(tx instanceof Transaction)) return 0n; /* a router's versioned swap carries its own budget */ if (tx.instructions.some(ix => ix.programId.equals(ComputeBudgetProgram.programId))) return 0n; const b = budgetFor(units); if (!b.price) return 0n; tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: b.limit }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: b.price })); return b.fee; }

// ---- sizes, simulation, the meter ---------------------------------------------------------------------------------------------------------
export function legacySize(tx, feePayer) { const t = new Transaction().add(...tx.instructions); t.feePayer = pk(feePayer); t.recentBlockhash = '11111111111111111111111111111111'; return t.serialize({ requireAllSignatures: false, verifySignatures: false }).length; }
const lamportsOf = a => (a ? BigInt(a.lamports) : 0n);
const tokenAmount = a => { if (!a) return 0n; const d = Buffer.isBuffer(a.data) ? a.data : Buffer.from(a.data[0], 'base64'); return d.length >= 72 ? d.readBigUInt64LE(64) : 0n; };
/** Simulate a transaction as `payer` would send it and say what it would do to the payer: { lamports (wallet + its wrapped-SOL account), coinRaw,
 *  units }. Throws ProError('SIMULATION') with the program's last lines when the chain would refuse it. */
export async function simulate(tx, { payer, coinMint = null } = {}) {
  const conn = await D.conn(); const who = pk(payer || (await D.platform()).publicKey); const t = new Transaction().add(...tx.instructions); t.feePayer = who; t.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  const watch = [who, wsolAta(who), ...(coinMint ? [await coinAta(coinMint, who)] : [])]; const before = await conn.getMultipleAccountsInfo(watch, 'confirmed');
  const r = await conn.simulateTransaction(new VersionedTransaction(t.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: watch.map(b58) } });
  if (r.value.err) { const logs = (r.value.logs || []).filter(l => /error|failed|custom|insufficient/i.test(l)).slice(-3).join(' | ').slice(0, 300); const code = Number(JSON.stringify(r.value.err).match(/"Custom":(\d+)/)?.[1] ?? NaN); const S = await SDK(); throw Object.assign(new ProError('SIMULATION', `the chain would refuse it: ${Number.isFinite(code) && S.PoolErrorCode[code] ? S.PoolErrorCode[code] : JSON.stringify(r.value.err)}${logs ? ` · ${logs}` : ''}`), { custom: code, logs: r.value.logs || [] }); }
  const after = r.value.accounts || [];
  return { lamports: lamportsOf(after[0]) + lamportsOf(after[1]) - lamportsOf(before[0]) - lamportsOf(before[1]), coinRaw: coinMint ? tokenAmount(after[2]) - tokenAmount(before[2]) : 0n, units: Number(r.value.unitsConsumed || 0) };
}
/** What a confirmed transaction did to the platform wallet: { found, lamports, coinRaw }. lamports is the change of the wallet's own balance plus
 *  the change of its wrapped-SOL account (see the header); coinRaw the change of its balance of the coin. Read from the transaction's own
 *  record, so nothing another transaction did at the same moment is counted. `found: false` when the RPC does not have it yet. */
export async function meter(signature, opts = {}) { return meterOn(await D.conn(), signature, opts); }
async function meterOn(conn, signature, { coinMint = null, tries = 6, waitMs = 700 } = {}) {
  const platform = (await D.platform()).publicKey.toBase58(); const wsol = wsolAta(platform).toBase58(); let tx = null;
  for (let i = 0; i < tries && !tx; i++) { tx = await conn.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null); if (!tx && i < tries - 1) await new Promise(r => setTimeout(r, waitMs)); }
  if (!tx?.meta) return { found: false, lamports: 0n, coinRaw: 0n, failed: false };
  /* the balances are listed over the static keys, then the addresses a versioned transaction loaded from its lookup tables, in this order */
  const keys = [...(tx.transaction.message.staticAccountKeys || tx.transaction.message.accountKeys || []), ...(tx.meta.loadedAddresses?.writable || []), ...(tx.meta.loadedAddresses?.readonly || [])].map(k => b58(k?.pubkey ?? k)); let lamports = 0n;
  for (const a of [platform, wsol]) { const i = keys.indexOf(a); if (i >= 0) lamports += BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]); }
  const coin = b58(coinMint || ''); const sum = rows => (rows || []).filter(r => r.owner === platform && r.mint === coin).reduce((a, r) => a + BigInt(r.uiTokenAmount.amount), 0n);
  return { found: true, failed: Boolean(tx.meta.err), lamports, coinRaw: coin ? sum(tx.meta.postTokenBalances) - sum(tx.meta.preTokenBalances) : 0n, slot: tx.slot };
}
/** What became of a signature that was written down before it was broadcast: 'landed', 'failed' (on chain, nothing moved), 'pending' or 'unknown'
 *  (the RPC has never seen it). */
export async function fate(signature) { const st = (await (await D.conn()).getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0]; if (!st) return 'unknown'; if (st.err) return 'failed'; return st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized' ? 'landed' : 'pending'; }
/** Where a signature is, asked of every node that keeps history: its record when one of them has it ({ found: true, ...what meter returns }), else
 *  { found: false, proven, height }. `proven`: a node that DID show a transaction known to have landed (`control`, or the wallet's latest when the
 *  caller has none) did not have this one; `height` is that node's block height. Many RPC plans keep no history and answer "nothing" for every
 *  signature, landed or not: their silence proves nothing, and is not counted. */
export async function whereabouts(signature, { control = '', coinMint = null } = {}) {
  let proven = false, height = 0; const opt = { commitment: 'confirmed', maxSupportedTransactionVersion: 0 };
  for (const conn of await D.history()) {
    try { const m = await meterOn(conn, signature, { coinMint, tries: 1 }); if (m.found) return m; } catch { continue; }
    if (proven) continue;
    try { let c = control && control !== signature ? control : ''; if (!c) c = (await conn.getSignaturesForAddress((await D.platform()).publicKey, { limit: 5 }, 'confirmed')).map(x => x.signature).find(x => x !== signature) || '';
      if (c && await conn.getTransaction(c, opt)) { proven = true; height = Number(await conn.getBlockHeight('confirmed')) || 0; } } catch { /* a node that cannot answer proves nothing */ }
  }
  return { found: false, proven, height };
}
export { alignDown };
