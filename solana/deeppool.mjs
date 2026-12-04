// 🌊 DEEP POOL - after graduation, the creator side becomes the coin's own liquidity and its own LP farm.
//   • ZAP (70%): buy the coin with half, then add both sides as liquidity to the platform's position on the coin's DAMM v2 pool.
//     Platform-owned + permanently locked → the fees on that depth flow to holders forever; the book gets deeper every round.
//   • REWARDS (30%): fund DAMM v2 reward slot 0 (pair token) - Meteora streams it to EVERY LP in the pool pro-rata over the
//     reward window. Outside liquidity earns a visible APR for sitting next to the coin's own depth.
//   On the curve the module pays holders (there is no pool yet). Every transaction is simulated before it is sent; a refusal
//   leaves the pot untouched for the next round. $EMBER is never sold (global guard). Policy numbers are fixed in code.
import { PublicKey, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import BN from 'bn.js';
import { getUnClaimLpFee, getPriceFromSqrtPrice } from '@meteora-ag/cp-amm-sdk';
import { solanaConnection, platformKeypair, jupiterUsdPrice, listLaunches, saveLaunches, neverSellEmber, deepEmberZap, SOLANA_ECON } from './dbc.mjs';
import { EMBER_MINT } from './modes.mjs';
import { cpAmm, dammPool } from './damm.mjs';
import { recordPayout } from './ledger.mjs';

export const DEEP = {
  zapBps: 7000,                                  // 70% → liquidity, 30% → rewards (fixed policy)
  rewardIndex: 0,                                // slot 0 = the pair token; slot 1 reserved for $EMBER (v2)
  rewardDays: Number(process.env.SOLANA_DEEP_REWARD_DAYS || 7),
  minUsd: Number(process.env.SOLANA_DEEP_MIN_USD || 20),
  depthTargetPct: 50,                            // once fees make up 50% of the pool, everything goes to rewards
  maxImpactPct: Number(process.env.SOLANA_DEEP_MAX_IMPACT_PCT || 15), // an own-pool buy is halved until its quoted price impact is under this; the rest waits for the next round
  lockZap: process.env.SOLANA_DEEP_LOCK === '1',   // ui.132: permanently lock what each zap adds (the migration position is locked; what addLiquidity adds is not, unless this is on)
};
const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
const programOf = async mint => (await import('./dbc.mjs')).tokenProgramFor(mint); /* ui.198: never guessed */
async function balanceOf(mint, owner) { const pk = new PublicKey(mint); const prog = await programOf(mint); return (await getAccount(solanaConnection(), getAssociatedTokenAddressSync(pk, owner, false, prog), 'confirmed', prog).catch(() => ({ amount: 0n }))).amount; }
async function simulate(tx, signer) { const conn = solanaConnection(); const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = signer.publicKey; tx.sign(signer); const sim = await conn.simulateTransaction(tx); if (sim.value.err) throw new Error(`simulation: ${JSON.stringify(sim.value.err)} ${(sim.value.logs || []).filter(l => /Error|failed|require/i.test(l)).slice(-2).join(' | ').slice(0, 200)}`); return true; }

/** The coin's DAMM v2 pool, its state, and the platform's position on it. */
export async function deepTarget(l) {
  const p = await dammPool(l); if (!p) return null; const owner = platformKeypair(); const poolPk = new PublicKey(p.pool);
  const st = await cpAmm().fetchPoolState(poolPk); const positions = await cpAmm().getUserPositionByPool(poolPk, owner.publicKey).catch(() => []);
  return { poolPk, st, pos: positions[0] || null, owner, aIsCoin: b58(st.tokenAMint) === l.mint };
}

/** Add coin + quote to the platform's position (deposit-quoted so both legs fit the price). `dry` simulates only. */
export async function zapIntoPool(l, { coinRaw, quoteRaw, dry = false }) {
  const tgt = await deepTarget(l); if (!tgt) throw new Error('no DAMM v2 pool'); if (!tgt.pos) throw new Error('platform has no position on this pool');
  const { poolPk, st, pos, owner, aIsCoin } = tgt; const amountA = aIsCoin ? coinRaw : quoteRaw, amountB = aIsCoin ? quoteRaw : coinRaw;
  const cpd = { collectFeeMode: Number(st.collectFeeMode ?? 0), tokenAAmount: st.tokenAAmount, tokenBAmount: st.tokenBAmount, liquidity: st.liquidity }; // ui.143: a COMPOUNDING pool (Self-deepening) has no price range; its liquidity delta is pro-rata to the reserves, which the SDK only does when told the mode
  const qA = cpAmm().getDepositQuote({ inAmount: new BN(amountA.toString()), isTokenA: true, minSqrtPrice: st.sqrtMinPrice, maxSqrtPrice: st.sqrtMaxPrice, sqrtPrice: st.sqrtPrice, ...cpd });
  let liq = qA.liquidityDelta, useA = amountA, useB = BigInt(qA.outputAmount.toString());
  if (useB > amountB) { const qB = cpAmm().getDepositQuote({ inAmount: new BN(amountB.toString()), isTokenA: false, minSqrtPrice: st.sqrtMinPrice, maxSqrtPrice: st.sqrtMaxPrice, sqrtPrice: st.sqrtPrice, ...cpd }); liq = qB.liquidityDelta; useB = amountB; useA = BigInt(qB.outputAmount.toString()); }
  if (liq.isZero()) return { skipped: 'nothing to add' };
  const tokenAProgram = await programOf(b58(st.tokenAMint)), tokenBProgram = await programOf(b58(st.tokenBMint));
  const tx = await cpAmm().addLiquidity({ owner: owner.publicKey, position: pos.position, pool: poolPk, positionNftAccount: pos.positionNftAccount, liquidityDelta: liq, maxAmountTokenA: new BN(useA.toString()), maxAmountTokenB: new BN(useB.toString()), tokenAAmountThreshold: new BN(useA.toString()), tokenBAmountThreshold: new BN(useB.toString()), tokenAMint: st.tokenAMint, tokenBMint: st.tokenBMint, tokenAVault: st.tokenAVault, tokenBVault: st.tokenBVault, tokenAProgram, tokenBProgram });
  await simulate(tx, owner); if (dry) return { dry: true, coin: aIsCoin ? useA : useB, quote: aIsCoin ? useB : useA, liquidity: liq.toString() };
  const { send } = await import('./modes.mjs'); const tx2 = await cpAmm().addLiquidity({ owner: owner.publicKey, position: pos.position, pool: poolPk, positionNftAccount: pos.positionNftAccount, liquidityDelta: liq, maxAmountTokenA: new BN(useA.toString()), maxAmountTokenB: new BN(useB.toString()), tokenAAmountThreshold: new BN(useA.toString()), tokenBAmountThreshold: new BN(useB.toString()), tokenAMint: st.tokenAMint, tokenBMint: st.tokenBMint, tokenAVault: st.tokenAVault, tokenBVault: st.tokenBVault, tokenAProgram, tokenBProgram });
  const sig = await send(tx2, [owner]); const out = { sig, coin: aIsCoin ? useA : useB, quote: aIsCoin ? useB : useA, liquidity: liq.toString() };
  if (DEEP.lockZap) { try { out.lockSig = await lockZapped({ poolPk, pos, owner }); } catch (e) { out.lockError = String(e?.message || e).slice(0, 160); } } // the zap stands either way; a failed lock is caught up by the next zap's lock
  return out;
}
/** Permanently lock the unlocked liquidity of the platform's position after a zap: what the zap just added, plus whatever an earlier lock left
 *  behind (a position seeded by hand from the platform wallet included: with SOLANA_DEEP_LOCK on, nothing of the platform's stays withdrawable
 *  on that pool). Re-read from the chain, simulated first. Returns the signature, '' when nothing was unlocked. */
async function lockZapped({ poolPk, pos, owner }) {
  const fresh = (await cpAmm().getUserPositionByPool(poolPk, owner.publicKey).catch(() => [])).find(p => b58(p.position) === b58(pos.position)); const unlocked = BigInt(String(fresh?.positionState?.unlockedLiquidity || 0)); if (unlocked <= 0n) return '';
  const mk = () => cpAmm().permanentLockPosition({ owner: owner.publicKey, position: pos.position, positionNftAccount: pos.positionNftAccount, pool: poolPk, unlockedLiquidity: new BN(unlocked.toString()) });
  await simulate(await mk(), owner); const { send } = await import('./modes.mjs'); return send(await mk(), [owner]);
}

/** Buy the coin with `quoteRaw` of the pair token INSIDE the coin's own DAMM v2 pool: no router, no other market. This is the only way the platform
 *  ever parts with $EMBER (SOLANA_DEEP_EMBER_ZAP): the $EMBER goes into this pool's vault and, with the coin it bought, is locked there as depth.
 *  The buy is halved until its quoted price impact is under DEEP.maxImpactPct (what is not bought stays in the pot). Simulated first. */
export async function buyInOwnPool(l, { quoteRaw, slippageBps = 300, dry = false }) {
  const tgt = await deepTarget(l); if (!tgt) throw new Error('no DAMM v2 pool'); const { poolPk, st, owner, aIsCoin } = tgt; const conn = solanaConnection(); const dec = l.quoteDecimals || 9;
  const inMint = new PublicKey(l.quoteMint), outMint = new PublicKey(l.mint); const tokenAProgram = await programOf(b58(st.tokenAMint)), tokenBProgram = await programOf(b58(st.tokenBMint));
  const currentSlot = await conn.getSlot(); const currentTime = Math.floor(Date.now() / 1000); let amount = BigInt(quoteRaw); let q = null;
  for (let i = 0; i < 6 && amount > 0n; i++) { q = cpAmm().getQuote({ inAmount: new BN(amount.toString()), inputTokenMint: inMint, slippage: slippageBps, poolState: st, currentTime, currentSlot, tokenADecimal: aIsCoin ? SOLANA_ECON.baseDecimals : dec, tokenBDecimal: aIsCoin ? dec : SOLANA_ECON.baseDecimals }); if (Number(q.priceImpact?.toString?.() ?? q.priceImpact ?? 0) <= DEEP.maxImpactPct) break; amount /= 2n; q = null; }
  if (!q || amount <= 0n) return { skipped: `price impact above ${DEEP.maxImpactPct}% even for a small buy`, quoteRaw: 0n, coinRaw: 0n };
  const minOut = new BN(q.minSwapOutAmount.toString()); const mk = () => cpAmm().swap({ payer: owner.publicKey, pool: poolPk, inputTokenMint: inMint, outputTokenMint: outMint, amountIn: new BN(amount.toString()), minimumAmountOut: minOut, tokenAVault: st.tokenAVault, tokenBVault: st.tokenBVault, tokenAMint: st.tokenAMint, tokenBMint: st.tokenBMint, tokenAProgram, tokenBProgram, referralTokenAccount: null });
  await simulate(await mk(), owner); if (dry) return { dry: true, quoteRaw: amount, quoted: BigInt(q.swapOutAmount.toString()), impactPct: Number(q.priceImpact?.toString?.() ?? q.priceImpact ?? 0) };
  const c0 = await balanceOf(l.mint, owner.publicKey); const { send } = await import('./modes.mjs'); const sig = await send(await mk(), [owner]); const c1 = await balanceOf(l.mint, owner.publicKey);
  return { sig, quoteRaw: amount, coinRaw: c1 > c0 ? c1 - c0 : 0n, quoted: BigInt(q.swapOutAmount.toString()) };
}
/** Which way a Deep Pool round buys the coin: inside its own pool on an $EMBER pair (never through a router), Jupiter otherwise. Pure. */
export const ownPoolBuy = l => l.quoteMint === EMBER_MINT && neverSellEmber();

/** Reward slot 0 must exist once (initialised by the pool creator, funder = platform). Returns the state of the slot. */
export async function rewardSlot(l) { const tgt = await deepTarget(l); return tgt ? slotOf(tgt) : null; }
/** The reward slot as read from an already fetched target. Pure. */
export function slotOf(tgt) {
  const ri = tgt.st.rewardInfos?.[DEEP.rewardIndex]; const init = ri && !new PublicKey(ri.mint || PublicKey.default).equals(PublicKey.default) && Number(ri.initialized ?? 1) !== 0;
  return { initialized: Boolean(init), mint: init ? b58(ri.mint) : '', funder: init ? b58(ri.funder) : '', durationEnd: init ? Number(ri.rewardDurationEnd?.toString?.() || 0) : 0, rewardRate: init ? String(ri.rewardRate || '0') : '0', poolCreator: b58(tgt.st.creator), platformIsCreator: b58(tgt.st.creator) === tgt.owner.publicKey.toBase58(), pool: tgt.poolPk.toBase58() };
}
/** Build the one-time initialise transaction. `creator` = the DAMM v2 pool creator (the launch creator, or the platform). */
export async function buildInitRewardTx(l, creatorPubkey) {
  const tgt = await deepTarget(l); if (!tgt) throw new Error('no DAMM v2 pool'); const owner = tgt.owner; const rewardMint = new PublicKey(l.quoteMint);
  const tx = await cpAmm().initializeReward({ rewardIndex: DEEP.rewardIndex, rewardDuration: new BN(DEEP.rewardDays * 86400), pool: tgt.poolPk, rewardMint, funder: owner.publicKey, payer: new PublicKey(creatorPubkey), creator: new PublicKey(creatorPubkey), rewardMintProgram: await programOf(l.quoteMint) });
  return tx;
}
/** Fund slot 0 with `quoteRaw` of the pair token (platform is the funder). `dry` simulates only. */
export async function fundRewards(l, { quoteRaw, dry = false }) {
  const tgt = await deepTarget(l); if (!tgt) throw new Error('no DAMM v2 pool'); const slot = await rewardSlot(l); if (!slot?.initialized) return { skipped: 'reward slot not initialised yet' }; if (slot.funder !== tgt.owner.publicKey.toBase58()) return { skipped: `reward funder is ${slot.funder.slice(0, 6)}…, not the platform` };
  const ri = tgt.st.rewardInfos[DEEP.rewardIndex]; const mk = () => cpAmm().fundReward({ funder: tgt.owner.publicKey, rewardIndex: DEEP.rewardIndex, pool: tgt.poolPk, carryForward: true, amount: new BN(quoteRaw.toString()), rewardMint: ri.mint, rewardVault: ri.vault, rewardMintProgram: TOKEN_PROGRAM_ID });
  const tx = await mk(); await simulate(tx, tgt.owner); if (dry) return { dry: true, amount: quoteRaw };
  const { send } = await import('./modes.mjs'); const sig = await send(await mk(), [tgt.owner]); return { sig, amount: quoteRaw };
}

/** One Deep Pool round. Called by routeShare with the creator side already in the wallet (pair token). */
export async function runDeepRound(l, pendingRaw, { dry = false, log = () => {} } = {}) {
  if (ownPoolBuy(l) && !deepEmberZap()) return { action: 'waiting', reason: '$EMBER pair: the zap is off (SOLANA_DEEP_EMBER_ZAP)', spentRaw: 0n }; /* the router pays holders in $EMBER in this case; this is only reached by hand */
  const platform = platformKeypair(); const dec = l.quoteDecimals || 9; const usd = await jupiterUsdPrice(l.quoteMint).catch(() => 0); const pending = BigInt(pendingRaw); const potUsd = Number(pending) / 10 ** dec * usd;
  if (potUsd < DEEP.minUsd) return { action: 'waiting', reason: `pot $${potUsd.toFixed(2)} < $${DEEP.minUsd}`, spentRaw: 0n };
  const tgt = await deepTarget(l); if (!tgt || !tgt.pos) return { action: 'waiting', reason: 'pool or platform position not found', spentRaw: 0n };
  const depth = depthOf(tgt); const slot = slotOf(tgt); const canFund = Boolean(slot?.initialized && slot.funder === tgt.owner.publicKey.toBase58());
  // no fundable reward slot (migrated pools are created by Meteora's migrator, so the slot needs their signature) → 100% depth, target or not
  const zapShare = !canFund ? pending : depth >= DEEP.depthTargetPct ? 0n : pending * BigInt(DEEP.zapBps) / 10_000n; const rewardShare = pending - zapShare;
  if (dry) return { action: 'dry', zapUsd: Number(zapShare) / 10 ** dec * usd, rewardUsd: Number(rewardShare) / 10 ** dec * usd, depthPct: depth, spentRaw: 0n };
  const { swapResilient } = await import('./modes.mjs'); let spent = 0n; const out = { zap: null, fund: null };
  if (zapShare > 0n) { // half → the coin (a buy), then both sides into the pool
    const half = zapShare / 2n; let coinRaw = 0n, spentBuy = 0n;
    if (ownPoolBuy(l)) { const b = await buyInOwnPool(l, { quoteRaw: half, slippageBps: 300 }); if (b.skipped) { log(`  🌊 ${l.symbol}: own-pool buy skipped: ${b.skipped}`); out.buySkipped = b.skipped; } else { coinRaw = b.coinRaw; spentBuy = b.quoteRaw; log(`  🌊 ${l.symbol}: bought ${Number(b.coinRaw) / 10 ** 6} ${l.symbol} with ${Number(b.quoteRaw) / 10 ** dec} ${l.quoteTicker} inside its own pool · ${b.sig}`); } }
    else { const c0 = await balanceOf(l.mint, platform.publicKey); const r = await swapResilient({ inputMint: l.quoteMint, outputMint: l.mint, amountRaw: half, platform, slippageBps: 300 }); const c1 = await balanceOf(l.mint, platform.publicKey); coinRaw = c1 > c0 ? c1 - c0 : 0n; spentBuy = r.spentRaw; }
    if (coinRaw > 0n) { const z = await zapIntoPool(l, { coinRaw, quoteRaw: spentBuy < half ? spentBuy : zapShare - half }); out.zap = z; spent += spentBuy + (z.quote || 0n); if (z.sig) log(`  🌊 ${l.symbol}: zapped ${Number(z.coin) / 10 ** 6} ${l.symbol} + ${Number(z.quote) / 10 ** dec} ${l.quoteTicker} into the pool · ${z.sig}${z.lockSig ? ` · locked forever · ${z.lockSig}` : z.lockError ? ` · lock failed: ${z.lockError}` : ''}`); }
  }
  if (rewardShare > 0n) { const f = await fundRewards(l, { quoteRaw: rewardShare }); out.fund = f; if (f.sig) { spent += rewardShare; log(`  🌊 ${l.symbol}: funded LP rewards ${Number(rewardShare) / 10 ** dec} ${l.quoteTicker} · ${f.sig}`); } else log(`  🌊 ${l.symbol}: rewards not funded: ${f.skipped}`); }
  return { action: out.zap?.sig || out.fund?.sig ? 'deep-round' : 'waiting', reason: out.fund?.skipped || out.buySkipped || '', zap: out.zap, fund: out.fund, spentRaw: spent, potUsd };
}

/** Share of the pool's liquidity that the platform's position holds (percent). */
export async function depthShare(l) { const tgt = await deepTarget(l); return tgt ? depthOf(tgt) : 0; }
/** A position's liquidity: unlocked + vested + permanently locked. Pure. */
export const positionLiquidity = ps => BigInt(String(ps?.unlockedLiquidity || 0)) + BigInt(String(ps?.permanentLockedLiquidity || 0)) + BigInt(String(ps?.vestedLiquidity || 0));
/** Percent of the pool's liquidity a set of positions holds. Pure. */
export function shareOf(st, positions) { const total = BigInt(String(st.liquidity || 0)); const mine = positions.reduce((a, p) => a + positionLiquidity(p.positionState), 0n); return total > 0n ? Number(mine * 10_000n / total) / 100 : 0; }
export const depthOf = tgt => (tgt?.pos ? shareOf(tgt.st, [tgt.pos]) : 0);
/** What `liquidity` of the pool is worth right now: both legs, in UI units, plus USD at `quoteUsd`. Pure. */
export function liquidityValue(st, liquidity, { aIsCoin, quoteDecimals, quoteUsd = 0 }) {
  const liq = BigInt(String(liquidity || 0)); if (liq <= 0n) return { coinUi: 0, quoteUi: 0, valueUsd: 0 };
  let a = 0n, b = 0n; try { const q = cpAmm().getWithdrawQuote({ liquidityDelta: new BN(liq.toString()), sqrtPrice: st.sqrtPrice, maxSqrtPrice: st.sqrtMaxPrice, minSqrtPrice: st.sqrtMinPrice, collectFeeMode: st.collectFeeMode, liquidity: st.liquidity }); a = BigInt(q.outAmountA.toString()); b = BigInt(q.outAmountB.toString()); } catch { return { coinUi: 0, quoteUi: 0, valueUsd: 0 }; }
  const coinRaw = aIsCoin ? a : b, quoteRaw = aIsCoin ? b : a; const coinUi = Number(coinRaw) / 10 ** SOLANA_ECON.baseDecimals, quoteUi = Number(quoteRaw) / 10 ** quoteDecimals;
  let coinInQuote = 0; try { coinInQuote = Number(getPriceFromSqrtPrice(st.sqrtPrice, aIsCoin ? SOLANA_ECON.baseDecimals : quoteDecimals, aIsCoin ? quoteDecimals : SOLANA_ECON.baseDecimals).toString()); if (!aIsCoin && coinInQuote > 0) coinInQuote = 1 / coinInQuote; } catch {}
  return { coinUi, quoteUi, valueUsd: (quoteUi + coinUi * coinInQuote) * quoteUsd };
}
/** One wallet's liquidity in the coin's pool: positions, both legs, value, share, unclaimed fees. `positions` as the SDK returns them. Pure. */
export function walletDepth(st, positions, { aIsCoin, quoteDecimals, quoteUsd = 0 }) {
  const liq = positions.reduce((a, p) => a + positionLiquidity(p.positionState), 0n); const v = liquidityValue(st, liq, { aIsCoin, quoteDecimals, quoteUsd });
  let feeCoin = 0n, feeQuote = 0n, locked = false; for (const p of positions) { try { const f = getUnClaimLpFee(st, p.positionState); const fa = BigInt(f.feeTokenA.toString()), fb = BigInt(f.feeTokenB.toString()); feeCoin += aIsCoin ? fa : fb; feeQuote += aIsCoin ? fb : fa; } catch {} if (BigInt(String(p.positionState?.permanentLockedLiquidity || 0)) > 0n) locked = true; }
  return { positions: positions.length, liquidity: liq.toString(), ...v, sharePct: shareOf(st, positions), feesCoinUi: Number(feeCoin) / 10 ** SOLANA_ECON.baseDecimals, feesQuoteUi: Number(feeQuote) / 10 ** quoteDecimals, locked };
}

/** Public view for the coin card. */
export async function deepView(l, ps = {}, { wallet = '' } = {}) {
  const emberPair = l.quoteMint === EMBER_MINT && neverSellEmber(); const emberZap = emberPair && deepEmberZap(); const tgt = await deepTarget(l).catch(() => null); const slot = tgt ? slotOf(tgt) : null; const depth = tgt ? depthOf(tgt) : 0; const now = Math.floor(Date.now() / 1000);
  const rateRaw = Number(slot?.rewardRate || 0); const dec = l.quoteDecimals || 9; const perSecUi = rateRaw > 0 ? rateRaw / 2 ** 64 / 10 ** dec : 0; let usd = Number(ps.lastUsd || 0); if (!usd && tgt) { try { usd = await jupiterUsdPrice(l.quoteMint); } catch {} }
  // the pool's depth, the platform's slice of it and the viewer's own position (ui.96): a holder who added liquidity on Meteora sees it here
  const opts = tgt ? { aIsCoin: tgt.aIsCoin, quoteDecimals: dec, quoteUsd: usd } : null;
  const pool = tgt ? { address: tgt.poolPk.toBase58(), pinned: Boolean(l.dammPoolPinned), liquidity: String(tgt.st.liquidity || 0), ...liquidityValue(tgt.st, tgt.st.liquidity, opts), quoteUsd: usd } : null;
  const platform = tgt ? walletDepth(tgt.st, tgt.pos ? [tgt.pos] : [], opts) : null;
  let yours = null; if (tgt && wallet) { let positions = []; try { positions = await cpAmm().getUserPositionByPool(tgt.poolPk, new PublicKey(wallet)); } catch {} yours = walletDepth(tgt.st, positions, opts); }
  return { graduated: Boolean(slot), emberPair, emberZap, platformPosition: Boolean(tgt?.pos), paysHolders: (emberPair && !emberZap) || (Boolean(tgt) && !tgt.pos) || !slot, lastError: String(ps.lastError || ''), depthPct: depth, depthTargetPct: DEEP.depthTargetPct, zapBps: DEEP.zapBps, rewardDays: DEEP.rewardDays, slot: slot ? { initialized: slot.initialized, funder: slot.funder, platformIsCreator: slot.platformIsCreator, poolCreator: slot.poolCreator, active: slot.durationEnd > now, endsAt: slot.durationEnd, perMinuteUi: perSecUi * 60, perMinuteUsd: perSecUi * 60 * usd } : null, zappedUsd: Number(ps.deepZappedUsd || 0), zaps: Number(ps.deepZaps || 0), rewardsUsd: Number(ps.deepRewardsUsd || 0), lastRoundAt: Number(ps.lastRunAt || 0), pool, platform, yours, wallet: wallet || '' };
}
