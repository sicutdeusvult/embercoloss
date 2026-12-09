// After graduation a coin lives in a Meteora DAMM v2 (cp-amm) pool. This module: finds that pool for a launch, reads its price and
// vaults (indexer / market rows), and claims the trading fees accrued to the platform's permanently-locked liquidity position so
// the keeper can keep routing 80% by module forever. Fees are collected in the quote token (MigratedCollectFeeMode.QuoteToken).
// ⚙️ ui.327: under SOLANA_LP_LOCK_DAYS the position vests for N days instead, and releaseLockedLiquidity hands it to the creator afterwards.
import { PublicKey, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { CpAmm, getUnClaimLpFee, getPriceFromSqrtPrice, getBaseFeeModeFromPodAlignedData, decodePodAlignedFeeMarketCapScheduler, getFeeMarketCapBaseFeeNumerator, getFeeMarketCapMinBaseFeeNumerator, feeNumeratorToBps } from '@meteora-ag/cp-amm-sdk';
import BN from 'bn.js';
import { DAMM_V2_MIGRATION_FEE_ADDRESS, deriveDammV2PoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { solanaConnection, platformKeypair, platformPubkey, listLaunches, saveLaunches, withPriorityFee, sendRaw, SOLANA_ECON, tokenProgramFor, patchMarketRow, invalidateMarkets } from './dbc.mjs';
import { lpLockDue, lpLockReleasesAt, lpLockView } from './whitelabel.mjs'; /* ⚙️ ui.327: the timed LP lock */

let client; export const cpAmm = () => client || (client = new CpAmm(solanaConnection()));
const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
const poolCache = new Map(); // baseMint → { at, pool, state }

/** The DAMM v2 pool for a graduated launch: cached on the launch record after first discovery. An operator can PIN it (pinDammPool, ui.132):
 *  a pinned pool is never swapped back for the migration pool, even when it cannot be read for a moment. */
export async function dammPool(l, { refresh = false } = {}) {
  if (l?.engine === 'dlmm') return null; /* 🟣 a DLMM Pro coin graduates inside its own launch pool: it never has a DAMM v2 pool, and one somebody else opened for its mint is not its pool */
  const hit = poolCache.get(l.mint); if (!refresh && hit && Date.now() - hit.at < 15_000) return hit;
  let pool = l.dammPool ? new PublicKey(l.dammPool) : null; let state = null;
  if (pool) state = await cpAmm().fetchPoolState(pool).catch(() => null);
  if (!state && l.dammPoolPinned) return null;
  if (!state) {
    // DBC migrates into a DAMM v2 pool whose address is a PDA of (migration-fee config, base, quote): derive it, no program scan needed.
    const base = new PublicKey(l.mint), quote = new PublicKey(l.quoteMint); const candidates = [6, 0, 1, 2, 3, 4, 5].map(i => DAMM_V2_MIGRATION_FEE_ADDRESS[i]).filter(Boolean).map(c => deriveDammV2PoolAddress(c, base, quote));
    for (const cand of candidates) { const s = await cpAmm().fetchPoolState(cand).catch(() => null); if (s) { pool = cand; state = s; break; } }
    if (!state) { const found = await cpAmm().fetchPoolStatesByTokenAMint(base).catch(() => []); const match = found.filter(p => b58(p.account.tokenBMint) === l.quoteMint).sort((a, b) => Number(b.account.liquidity?.toString?.() || 0) - Number(a.account.liquidity?.toString?.() || 0))[0]; if (match) { pool = match.publicKey; state = match.account; } }
    if (!state) return null;
    if (b58(pool) !== l.dammPool) { const all = listLaunches(); const row = all.find(x => x.pool === l.pool); if (row) { row.migrationFeePending = true; row.dammPool = b58(pool); row.graduatedAt ||= Math.floor(Date.now() / 1000); if (Number(row.lpLock?.days) > 0 && !row.lpLock.releasesAt) row.lpLock.releasesAt = lpLockReleasesAt(row); /* ⚙️ ui.327: the handover date, from the graduation just seen */ saveLaunches(all); } l.dammPool = b58(pool); l.graduatedAt ||= Math.floor(Date.now() / 1000); if (Number(l.lpLock?.days) > 0 && !l.lpLock.releasesAt) l.lpLock.releasesAt = lpLockReleasesAt(l); }
  }
  const out = { at: Date.now(), pool: b58(pool), state, vaults: { base: b58(state.tokenAVault), quote: b58(state.tokenBVault) }, sqrtPrice: state.sqrtPrice };
  poolCache.set(l.mint, out); return out;
}
const posLiquidity = ps => BigInt(String(ps?.unlockedLiquidity || 0)) + BigInt(String(ps?.permanentLockedLiquidity || 0)) + BigInt(String(ps?.vestedLiquidity || 0));
const poolFeeBps = async pk => { try { const f = await cpAmm().fetchPoolFees(pk); return f?.cliffFeeNumerator ? Math.round(Number(f.cliffFeeNumerator.toString()) / 1e9 * 10_000) : 0; } catch { return 0; } };
/** ui.143 Gravity Fee, read from a DAMM v2 pool state: the market-cap scheduler's fee RIGHT NOW (cp-amm base_fee/fee_market_cap_scheduler.rs,
 *  the SDK's own arithmetic), the peak it started at, the floor it ends at, how many of its steps the price has climbed and when it expires.
 *  null when the pool runs no market-cap scheduler. Pure over the state and `now` (unix seconds; the migrated pool is timestamp-activated). */
export function gravityFeeNow(state, now = Math.floor(Date.now() / 1000)) {
  try {
    const data = Buffer.from(state?.poolFees?.baseFee?.baseFeeInfo?.data ?? state?.poolFees?.baseFee?.data ?? []); if (data.length < 32) return null;
    const mode = getBaseFeeModeFromPodAlignedData(data); if (mode !== 3 && mode !== 4) return null;
    const p = decodePodAlignedFeeMarketCapScheduler(data); const activation = new BN(String(state.activationPoint || 0)); const init = new BN(String(state.poolFees.initSqrtPrice || state.sqrtPrice)); const cur = new BN(String(state.sqrtPrice));
    const num = getFeeMarketCapBaseFeeNumerator(p.cliffFeeNumerator, p.numberOfPeriod, p.sqrtPriceStepBps, p.schedulerExpirationDuration, p.reductionFactor, mode, new BN(now), activation, init, cur);
    const min = getFeeMarketCapMinBaseFeeNumerator(p.cliffFeeNumerator, p.numberOfPeriod, p.reductionFactor, mode);
    const expiresAt = activation.toNumber() + Number(p.schedulerExpirationDuration); const expired = now > expiresAt;
    const climbed = cur.lte(init) ? 0 : Math.min(p.numberOfPeriod, cur.sub(init).muln(10_000).div(init).divn(p.sqrtPriceStepBps).toNumber());
    return { feeBps: feeNumeratorToBps(num), peakBps: feeNumeratorToBps(p.cliffFeeNumerator), floorBps: feeNumeratorToBps(min), period: expired ? p.numberOfPeriod : climbed, periods: p.numberOfPeriod, stepBps: p.sqrtPriceStepBps, expiresAt, expired, mode };
  } catch { return null; }
}

/** Why a pool cannot be the one the keeper works on for this coin, or '' when it can (ui.132). The keeper's zap adds to a platform position, its
 *  claims count token B as the pair token, so: the pool trades the coin (token A) against the launch's pair token (token B), and the platform
 *  wallet holds a position on it. Pure. */
export function pinRefusal(l, state, positions) {
  if (!state) return 'not a DAMM v2 pool (state unreadable)';
  const a = b58(state.tokenAMint), q = b58(state.tokenBMint);
  if (a === l.quoteMint && q === l.mint) return `that pool lists ${l.symbol} as token B; the keeper counts token B as the pair token, so it cannot claim there`;
  if (a !== l.mint || q !== l.quoteMint) return `pool trades ${a.slice(0, 6)}…/${q.slice(0, 6)}…, not ${l.symbol}/${l.quoteTicker}`;
  if (!positions?.length) return 'the platform wallet has no position on that pool: the zap adds to a platform position and the claims read one (add liquidity there from the platform wallet first)';
  return '';
}
/** ui.132: pin the DAMM v2 pool the keeper works on for a coin (Deep Pool zap, own-pool buys, fee claims, price, trade feed): the operator's choice
 *  over the migration pool the launch discovered. The pool it replaces is kept on `extraDammPools`, so the fees on the platform's position there
 *  are still claimed every tick (to the platform treasury pile). `addr` = 'auto' unpins: the launch goes back to discovery. Dry by default. */
export async function pinDammPool(l, addr, { by = 'operator', dry = true } = {}) {
  const all = listLaunches(); const row = all.find(x => x.pool === l.pool); if (!row) throw new Error('launch not on file');
  const apply = patch => { if (dry) return; Object.assign(row, patch); for (const k of Object.keys(patch)) if (patch[k] === undefined) delete row[k]; saveLaunches(all); Object.assign(l, patch); for (const k of Object.keys(patch)) if (patch[k] === undefined) delete l[k]; poolCache.delete(l.mint); };
  if (String(addr).toLowerCase() === 'auto') { const was = row.dammPool || ''; apply({ dammPoolPinned: undefined, dammPool: undefined }); return { unpinned: true, was, dry }; }
  const pk = new PublicKey(String(addr)); const state = await cpAmm().fetchPoolState(pk).catch(() => null);
  const positions = state ? await cpAmm().getUserPositionByPool(pk, platformPubkey()).catch(() => []) : [];
  const why = pinRefusal(l, state, positions); if (why) throw new Error(why);
  const pool = pk.toBase58(); const was = row.dammPool && row.dammPool !== pool ? row.dammPool : '';
  const extra = [...new Set([...(Array.isArray(row.extraDammPools) ? row.extraDammPools : []), ...(was ? [was] : [])])].filter(p => p !== pool);
  apply({ dammPool: pool, dammPoolPinned: { by, at: Math.floor(Date.now() / 1000), was }, extraDammPools: extra, graduatedAt: row.graduatedAt || Math.floor(Date.now() / 1000) });
  return { pool, was, positions: positions.length, extraDammPools: extra, bothTokens: Number(state.collectFeeMode ?? 0) === 0, dry };
}
/** Every DAMM v2 pool that trades this coin against its pair token, as Ember sees them (ui.132): the one in use (zap, claims), the migration
 *  pool(s), the pools others made, the extra official pools, each with its liquidity, fee, the platform's positions (share, locked part,
 *  unclaimed pair-token fees) and reward slot 0. The one in use comes first, then by liquidity. */
export async function dammPoolCandidates(l) {
  const base = new PublicKey(l.mint), quote = new PublicKey(l.quoteMint); const owner = platformPubkey(); const found = new Map();
  const add = (addr, state, how) => { const k = b58(addr); if (!k || !state) return; const cur = found.get(k); if (cur) { if (!cur.how.includes(how)) cur.how.push(how); return; } found.set(k, { pool: k, state, how: [how] }); };
  for (const [i, c] of DAMM_V2_MIGRATION_FEE_ADDRESS.entries()) { if (!c) continue; try { const cand = deriveDammV2PoolAddress(c, base, quote); const s = await cpAmm().fetchPoolState(cand).catch(() => null); if (s) add(cand, s, `migration pool (fee config ${i})`); } catch {} }
  for (const p of await cpAmm().fetchPoolStatesByTokenAMint(base).catch(() => [])) if (b58(p.account.tokenBMint) === l.quoteMint) add(p.publicKey, p.account, 'pool of the pair');
  for (const p of await cpAmm().fetchPoolStatesByTokenBMint(base).catch(() => [])) if (b58(p.account.tokenAMint) === l.quoteMint) add(p.publicKey, p.account, 'pool of the pair (coin as token B)');
  for (const addr of Array.isArray(l.extraDammPools) ? l.extraDammPools : []) { try { const pk = new PublicKey(String(addr)); add(pk, found.get(addr)?.state || await cpAmm().fetchPoolState(pk).catch(() => null), 'extra official pool'); } catch {} }
  if (l.dammPool) { try { const pk = new PublicKey(l.dammPool); add(pk, found.get(l.dammPool)?.state || await cpAmm().fetchPoolState(pk).catch(() => null), l.dammPoolPinned ? 'pinned by the operator' : 'on file'); } catch {} }
  const rows = [];
  for (const c of found.values()) {
    const st = c.state; const pk = new PublicKey(c.pool); const positions = await cpAmm().getUserPositionByPool(pk, owner).catch(() => []);
    const total = BigInt(String(st.liquidity || 0)); let mine = 0n, locked = 0n, fees = 0n;
    for (const p of positions) { mine += posLiquidity(p.positionState); locked += BigInt(String(p.positionState?.permanentLockedLiquidity || 0)); try { fees += BigInt(getUnClaimLpFee(st, p.positionState).feeTokenB.toString()); } catch {} }
    const ri = st.rewardInfos?.[0]; const slotOn = ri && !new PublicKey(ri.mint || PublicKey.default).equals(PublicKey.default) && Number(ri.initialized ?? 1) !== 0;
    rows.push({ pool: c.pool, how: c.how, inUse: c.pool === l.dammPool, pinned: Boolean(l.dammPoolPinned) && c.pool === l.dammPool, extra: (Array.isArray(l.extraDammPools) ? l.extraDammPools : []).includes(c.pool), aIsCoin: b58(st.tokenAMint) === l.mint, creator: b58(st.creator), platformIsCreator: b58(st.creator) === owner.toBase58(), feeBps: await poolFeeBps(pk), bothTokens: Number(st.collectFeeMode ?? 0) === 0, liquidity: total.toString(), platformPositions: positions.length, platformSharePct: total > 0n ? Number(mine * 10_000n / total) / 100 : 0, platformLockedPct: mine > 0n ? Number(locked * 10_000n / mine) / 100 : 0, unclaimedQuote: Number(fees) / 10 ** (l.quoteDecimals || 9), rewardSlot: slotOn ? { mint: b58(ri.mint), funder: b58(ri.funder), platformFunds: b58(ri.funder) === owner.toBase58() } : null, refusal: pinRefusal(l, st, positions), state: st, positions });
  }
  return rows.sort((a, b) => Number(b.inUse) - Number(a.inUse) || (BigInt(b.liquidity) > BigInt(a.liquidity) ? 1 : BigInt(b.liquidity) < BigInt(a.liquidity) ? -1 : 0));
}
/** Permanently lock the unlocked liquidity of the platform's positions on `pool` (ui.132): what the Deep Pool zap added stays in the book for good.
 *  Cannot be undone. Returns what would be / was locked per position. Dry by default (simulated). */
export async function lockPlatformLiquidity(pool, { dry = true } = {}) {
  const owner = platformKeypair(); const pk = new PublicKey(pool); const positions = await cpAmm().getUserPositionByPool(pk, owner.publicKey).catch(() => []); const conn = solanaConnection(); const out = [];
  for (const pos of positions) {
    const unlocked = BigInt(String(pos.positionState?.unlockedLiquidity || 0)); if (unlocked <= 0n) { out.push({ position: b58(pos.position), unlocked: '0', skipped: 'nothing unlocked' }); continue; }
    const BN = (await import('bn.js')).default; const mk = () => cpAmm().permanentLockPosition({ owner: owner.publicKey, position: pos.position, positionNftAccount: pos.positionNftAccount, pool: pk, unlockedLiquidity: new BN(unlocked.toString()) });
    const tx = await mk(); const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = owner.publicKey; tx.sign(owner);
    const sim = await conn.simulateTransaction(tx); if (sim.value.err) { out.push({ position: b58(pos.position), unlocked: unlocked.toString(), error: `simulation: ${JSON.stringify(sim.value.err)}` }); continue; }
    if (dry) { out.push({ position: b58(pos.position), unlocked: unlocked.toString(), dry: true }); continue; }
    const tx2 = await mk(); withPriorityFee(tx2); tx2.feePayer = owner.publicKey; const bh2 = await conn.getLatestBlockhash('confirmed'); tx2.recentBlockhash = bh2.blockhash; tx2.sign(owner);
    out.push({ position: b58(pos.position), unlocked: unlocked.toString(), signature: await sendRaw(tx2.serialize(), { lastValidBlockHeight: bh2.lastValidBlockHeight }) });
  }
  return out;
}
/** Spot price of the base token in quote units, from the pool's sqrtPrice. */
export function dammPriceInQuote(state, quoteDecimals) { try { return Number(getPriceFromSqrtPrice(state.sqrtPrice, SOLANA_ECON.baseDecimals, quoteDecimals).toString()); } catch { return 0; } }

/** Unclaimed quote fees across the platform's positions in the pool (ui units). */
export async function dammPendingFees(l, owner = platformPubkey()) {
  if (l?.lpLock?.released) return { pool: l.dammPool || '', positions: 0, quote: 0, base: 0, quoteRaw: 0n, released: true }; /* ⚙️ ui.327: the position went to the creator; nothing of the platform's is left to read */
  const p = await dammPool(l); if (!p) return { pool: '', positions: 0, quote: 0, base: 0 };
  const positions = await cpAmm().getUserPositionByPool(new PublicKey(p.pool), owner).catch(() => []);
  let quote = 0n, base = 0n; for (const pos of positions) { const f = getUnClaimLpFee(p.state, pos.positionState); base += BigInt(f.feeTokenA.toString()); quote += BigInt(f.feeTokenB.toString()); }
  return { pool: p.pool, positions: positions.length, quote: Number(quote) / 10 ** (l.quoteDecimals || 9), base: Number(base) / 10 ** SOLANA_ECON.baseDecimals, quoteRaw: quote };
}
/** Claim the platform's DAMM v2 position fees into the platform wallet. Returns raw quote claimed + signatures. */
/** The PublicKey fields cp-amm's claimPositionFee needs but never null-checks (it calls .toBuffer() on each). Returns the names of any that are missing, so a malformed
 *  position is skipped with a clear reason instead of throwing "reading 'toBuffer'" and killing the whole round. Pure. */
export function missingClaimFields(pos, st) {
  const need = { position: pos?.position, positionNftAccount: pos?.positionNftAccount, tokenAVault: st?.tokenAVault, tokenBVault: st?.tokenBVault };
  return Object.keys(need).filter(k => !need[k]);
}
/** A position-fee claim transaction that delivers BOTH sides into `owner`'s own associated token accounts (created idempotently).
 *  Built by hand instead of the SDK's claimPositionFee({ receiver }) helper, which has a wrapped-SOL path: when `receiver` is set and a
 *  side of the pool is SOL it routes that side to a `tempWSolAccount` we never passed, so for every SOL-paired pool it threw ("undefined"
 *  owner) before a single lamport moved. The keeper caught that as "DAMM v2 claim skipped this tick" and the coin's fees were never
 *  claimed (seen live: CONVICTION, 25h of fees untouched while MET-paired coins claimed fine). Even fixed, that helper always UNWRAPS SOL
 *  to native lamports, which the keeper cannot measure (it reads the wSOL token account). Delivering wSOL into the owner's ATA, exactly
 *  as the curve claim does, keeps SOL pairs identical to token pairs for everything downstream. Unsigned; the caller signs. */
export async function buildClaimTx({ owner, pool, st, pos, baseMint, quoteMint, tokenAProgram, tokenBProgram }) {
  const ataA = getAssociatedTokenAddressSync(baseMint, owner, false, tokenAProgram); const ataB = getAssociatedTokenAddressSync(quoteMint, owner, false, tokenBProgram);
  const claimIx = await cpAmm().buildClaimPositionFeeInstruction({ owner, poolAuthority: cpAmm().poolAuthority, pool, position: pos.position, positionNftAccount: pos.positionNftAccount, tokenAAccount: ataA, tokenBAccount: ataB, tokenAVault: st.tokenAVault, tokenBVault: st.tokenBVault, tokenAMint: baseMint, tokenBMint: quoteMint, tokenAProgram, tokenBProgram });
  return new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(owner, ataA, owner, baseMint, tokenAProgram),
    createAssociatedTokenAccountIdempotentInstruction(owner, ataB, owner, quoteMint, tokenBProgram),
    claimIx);
}
/** Claim the platform's position fees from ONE DAMM v2 pool `p` ({ pool, state }). The mints come from the POOL's own state, not from the
 *  launch record, so this works for a coin's migration pool (quoted in the launch's pair token) and for an extra official pool quoted in
 *  something else (the $EMBER/SOL and $EMBER/USDC pools live next to $EMBER's MET migration pool). Returns raw tokenB claimed, measured on
 *  the owner's tokenB ATA, plus which mint that is. */
export async function claimPoolFees(l, p, { dry = false, minQuoteRaw = 1n } = {}) {
  const owner = platformKeypair(); const conn = solanaConnection(); const st = p.state;
  const baseMint = new PublicKey(b58(st.tokenAMint) || l.mint); const quoteMint = new PublicKey(b58(st.tokenBMint) || l.quoteMint);
  const prog = flag => (Number(flag) === 1 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID); const tokenAProgram = prog(st.tokenAFlag), tokenBProgram = prog(st.tokenBFlag);
  const positions = await cpAmm().getUserPositionByPool(new PublicKey(p.pool), owner.publicKey).catch(() => []);
  const ata = getAssociatedTokenAddressSync(quoteMint, owner.publicKey, false, tokenBProgram);
  const before = await getAccount(conn, ata, 'confirmed', tokenBProgram).then(a => a.amount).catch(() => 0n);
  const signatures = []; let pendingRaw = 0n;
  const skipped = [];
  for (const pos of positions) {
    const f = getUnClaimLpFee(st, pos.positionState); const q = BigInt(f.feeTokenB.toString()); const b = BigInt(f.feeTokenA.toString()); if (q < minQuoteRaw && b === 0n) continue; pendingRaw += q;
    if (dry) continue;
    // Every PublicKey below is fed straight into the cp-amm SDK, which calls .toBuffer() on it with no guard. One undefined field (a malformed position, or a pool
    // state missing its vaults) used to throw "Cannot read properties of undefined (reading 'toBuffer')" and kill the WHOLE round, so the coin's pot never paid out.
    // Skip a position we cannot build a valid claim for, name the missing field, and let the other positions (and the payout round) proceed.
    const missing = missingClaimFields(pos, st);
    if (missing.length) { skipped.push({ position: pos.position ? b58(pos.position) : '?', missing }); console.warn(`[damm] ${l.symbol}: skipping a DAMM position, missing ${missing.join(', ')} (nothing claimed from it, nothing lost)`); continue; }
    const tx = await buildClaimTx({ owner: owner.publicKey, pool: new PublicKey(p.pool), st, pos, baseMint, quoteMint, tokenAProgram, tokenBProgram });
    withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner);
    signatures.push(await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }));
  }
  const quote = quoteMint.toBase58();
  if (dry) return { claimed: pendingRaw, signatures: [], dry: true, positions: positions.length, quoteMint: quote };
  const after = await getAccount(conn, ata, 'confirmed', tokenBProgram).then(a => a.amount).catch(() => 0n);
  return { claimed: after > before ? after - before : 0n, signatures, positions: positions.length, quoteMint: quote, ...(skipped.length ? { skipped } : {}) };
}
/** Claim the platform's fees from a coin's migration pool (quoted in the launch's pair token). Unchanged contract for the keeper. */
/** ⚙️ ui.327: after a timed lock's handover the platform holds no position on the pool: nothing to claim, no RPC spent, no line in the keeper's log. */
export async function claimDammFees(l, opts = {}) {
  if (l.lpLock?.released) return { claimed: 0n, signatures: [], positions: 0, released: true };
  const p = await dammPool(l); if (!p) return { claimed: 0n, signatures: [], reason: 'no-damm-pool' }; return claimPoolFees(l, p, opts);
}

// ---------------------------------------------------------------- ⚙️ ui.327 · the timed LP lock's handover
/** The position NFTs the platform would hand over on a pool, as instructions: the creator's associated account for each NFT (idempotent, paid by the platform) and a
 *  checked transfer of the one token, with the NFT's own token program (DAMM v2 position NFTs are Token-2022, read from the mint, never guessed). The NFT account the
 *  position was created with is a cp-amm PDA; the creator's is an ordinary ATA (allowOwnerOffCurve: a smart-wallet creator still gets it), and the program checks a
 *  position's owner through whichever account holds the NFT. Pure over the positions. */
export function releaseInstructionsFor({ positions, platform, creator, programOf = () => TOKEN_2022_PROGRAM_ID }) {
  const to = new PublicKey(creator); const out = [];
  for (const pos of positions) {
    const nftMint = pos.positionState?.nftMint ? new PublicKey(pos.positionState.nftMint) : null; if (!nftMint || !pos.positionNftAccount) { out.push({ position: b58(pos.position), error: 'position state has no nftMint / positionNftAccount' }); continue; }
    const program = programOf(nftMint); const ata = getAssociatedTokenAddressSync(nftMint, to, true, program);
    out.push({ position: b58(pos.position), nftMint: nftMint.toBase58(), from: b58(pos.positionNftAccount), to: ata.toBase58(), program: program.toBase58(), liquidity: posLiquidity(pos.positionState).toString(), vested: String(pos.positionState?.vestedLiquidity || '0'), permanentLocked: String(pos.positionState?.permanentLockedLiquidity || '0'),
      instructions: [createAssociatedTokenAccountIdempotentInstruction(platform, ata, to, nftMint, program), createTransferCheckedInstruction(new PublicKey(pos.positionNftAccount), nftMint, ata, platform, 1n, 0, [], program)] });
  }
  return out;
}
/** The chain side of the handover, swappable for the suite: positions of a wallet on a pool, a mint's token program, simulate / send a transaction signed by the platform,
 *  the keeper's last claim-and-route visit of the coin before the position leaves, and the launch file. */
export async function liveReleaseIo({ dry = true, log = () => {} } = {}) {
  const conn = solanaConnection(); const platform = platformKeypair();
  return {
    platform: platform.publicKey, launches: () => listLaunches(), save: all => saveLaunches(all),
    positionsOf: (pool, owner) => cpAmm().getUserPositionByPool(new PublicKey(pool), new PublicKey(owner)).catch(() => []),
    discover: async l => (await dammPool(l))?.pool || '', /* writes dammPool and graduatedAt on the row when it finds the pool */
    programOf: mint => tokenProgramFor(mint),
    forbidden: async () => { const { forbiddenRecipients } = await import('./policy.mjs'); return forbiddenRecipients(); },
    settle: async l => { const { runPool } = await import('./keeper.mjs'); return runPool(l, { dry, log }); },
    simulate: async ixs => { const tx = new Transaction().add(...ixs); tx.feePayer = platform.publicKey; tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash; tx.sign(platform); const sim = await conn.simulateTransaction(tx); return sim.value.err ? `simulation: ${JSON.stringify(sim.value.err)}${sim.value.logs?.length ? ` · ${sim.value.logs.slice(-3).join(' | ').slice(0, 300)}` : ''}` : ''; },
    send: async ixs => { const tx = new Transaction().add(...ixs); withPriorityFee(tx); tx.feePayer = platform.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(platform); return sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); },
  };
}
/** SOLANA_LP_LOCK_DAYS: hand the migrated liquidity to the creator once the lock has run. For every graduated launch whose `lpLock` is due (releasesAt passed, not released):
 *  the keeper visits the coin one last time (claims the position's fees and routes them by the module), then the platform's position NFT(s) on `l.dammPool` are transferred
 *  to the creator wallet: its associated account created idempotently, one checked transfer per position, simulated first, with the NFT's own token program. The liquidity
 *  itself is still vesting inside the position until the on-chain cliff (migration + N days + 1 s); the creator unlocks it with Meteora's refresh and withdraws, or keeps
 *  earning as the LP. On success the launch row is stamped `lpLock.released / signature / releasedAt / to` and saved, and the platform's claims on the pool stop. The platform
 *  wallet, a program and a pool authority are never recipients. Dry: the plan, nothing sent. Returns one row per coin considered. */
export async function releaseLockedLiquidity({ dry = true, log = () => {}, now = Math.floor(Date.now() / 1000), io = null } = {}) {
  const due = (io ? io.launches() : listLaunches()).filter(l => lpLockDue(l, now)); if (!due.length) return []; /* nothing due: no connection, no key, no line (Ember never has a lock) */
  const x = io || await liveReleaseIo({ dry, log }); const out = [];
  for (const l of due) {
    const row = { pool: l.pool, symbol: l.symbol, dammPool: l.dammPool || '', creator: String(l.creatorWallet || ''), releasesAt: lpLockReleasesAt(l), dry };
    try {
      if (l.stopped) { out.push({ ...row, skipped: 'coin stopped by an operator (coins:stop --resume)' }); continue; }
      if (!l.dammPool && x.discover) { try { row.dammPool = (await x.discover(l)) || ''; } catch {} } /* graduation stamped by the migrator, the pool not discovered yet */
      if (!l.dammPool) { out.push({ ...row, skipped: 'no DAMM v2 pool on file yet' }); continue; }
      let creator; try { creator = new PublicKey(String(l.creatorWallet || '')); } catch { out.push({ ...row, skipped: 'the creator wallet is not a Solana address' }); continue; }
      if (creator.equals(new PublicKey(x.platform))) { out.push({ ...row, skipped: 'the creator is the platform wallet: nothing to hand over' }); continue; }
      const forbidden = await x.forbidden(); if (forbidden.has(creator.toBase58())) { out.push({ ...row, skipped: 'the creator wallet is a program or pool authority' }); continue; }
      const mine = await x.positionsOf(l.dammPool, x.platform);
      if (!mine.length) { const theirs = await x.positionsOf(l.dammPool, creator); if (theirs.length) { stampRelease(x, l, { signature: '', note: 'the position was already with the creator', positions: theirs.length, to: creator.toBase58(), now, dry }); out.push({ ...row, released: true, note: 'already with the creator', positions: theirs.length }); } else out.push({ ...row, skipped: 'the platform wallet holds no position on the pool (nothing to hand over, nothing stamped)' }); continue; }
      const programs = new Map(); for (const p of mine) { const m = b58(p.positionState?.nftMint); if (m && !programs.has(m)) programs.set(m, await x.programOf(m)); }
      const plan = releaseInstructionsFor({ positions: mine, platform: new PublicKey(x.platform), creator, programOf: mint => programs.get(mint.toBase58()) || TOKEN_2022_PROGRAM_ID });
      const bad = plan.find(p => p.error); if (bad) { out.push({ ...row, error: bad.error, plan: plan.map(({ instructions: _i, ...p }) => p) }); continue; }
      const settled = await x.settle(l); if (settled?.skipped) { out.push({ ...row, skipped: `the keeper's last visit was skipped (${settled.skipped}); next pass` }); continue; } /* the fees still on the position are claimed and routed by the module before the position leaves */
      const sims = []; for (const p of plan) sims.push(await x.simulate(p.instructions)); const simErr = sims.find(Boolean); if (simErr) { out.push({ ...row, error: simErr, plan: plan.map(({ instructions: _i, ...p }) => p) }); log(`  ${l.symbol}: LP handover refused in simulation · ${simErr.slice(0, 160)}`); continue; }
      if (dry) { out.push({ ...row, plan: plan.map(({ instructions: _i, ...p }) => p), positions: plan.length, claimed: String(settled?.claimed || '0') }); log(`  ${l.symbol}: (dry) would hand ${plan.length} DAMM v2 position(s) to ${creator.toBase58()}`); continue; }
      const signatures = []; for (const p of plan) signatures.push(await x.send(p.instructions));
      stampRelease(x, l, { signature: signatures[0], signatures, positions: plan.length, to: creator.toBase58(), now, dry });
      log(`  ${l.symbol}: LP lock released · ${plan.length} position(s) → ${creator.toBase58()} · ${signatures.join(', ')}`);
      out.push({ ...row, released: true, signatures, positions: plan.length, plan: plan.map(({ instructions: _i, ...p }) => p) });
    } catch (e) { const msg = String(e?.message || e).slice(0, 200); log(`  ${l.symbol}: LP handover failed · ${msg}`); out.push({ ...row, error: msg }); }
  }
  return out;
}
/** Write the handover on the launch row (and the cached market row). Nothing is written on a dry run. */
function stampRelease(x, l, { signature = '', signatures = [], positions = 0, to = '', note = '', now = Math.floor(Date.now() / 1000), dry = false }) {
  if (dry) return; const all = x.launches(); const row = all.find(r => r.pool === l.pool) || l;
  const lock = { ...(row.lpLock || {}), released: true, releasedAt: now, signature, ...(signatures.length > 1 ? { signatures } : {}), positions, to, ...(note ? { note } : {}) }; if (!lock.releasesAt) lock.releasesAt = lpLockReleasesAt(row) || now;
  row.lpLock = lock; l.lpLock = lock; x.save(all); try { patchMarketRow(l.pool, { lpLock: lpLockView(row) }); invalidateMarkets(); } catch {}
}

/** EXTRA official pools for a coin, beyond its migration pool: DAMM v2 pools the platform created by hand and locked, listed on the launch
 *  record as `extraDammPools` (the $EMBER/SOL and $EMBER/USDC pools, made with `npm run ember:pool`). Each comes back with its live state so
 *  the caller can claim from it; one that cannot be read is skipped, never fatal. */
export async function extraOfficialPools(l) {
  const out = []; for (const addr of Array.isArray(l?.extraDammPools) ? l.extraDammPools : []) { try { const pk = new PublicKey(String(addr)); const state = await cpAmm().fetchPoolState(pk).catch(() => null); if (state) out.push({ pool: pk.toBase58(), state }); } catch {} }
  return out;
}
/** Unclaimed platform fees on each extra official pool, in that pool's OWN quote token (raw + mint), for coin:fees and the keeper. */
export async function extraPoolsPending(l, owner = platformPubkey()) {
  const rows = []; for (const p of await extraOfficialPools(l)) { const positions = await cpAmm().getUserPositionByPool(new PublicKey(p.pool), owner).catch(() => []); let quote = 0n; for (const pos of positions) { const f = getUnClaimLpFee(p.state, pos.positionState); quote += BigInt(f.feeTokenB.toString()); } rows.push({ pool: p.pool, quoteMint: b58(p.state.tokenBMint), positions: positions.length, quoteRaw: quote }); }
  return rows;
}

/** Positions + unclaimed fees for ANY wallet in a launch's DAMM pool (creators with their own locked position use this). */
export async function walletDammFees(l, walletStr) {
  const p = await dammPool(l); if (!p) return { pool: '', positions: [], quote: 0, base: 0 };
  const owner = new PublicKey(walletStr); const positions = await cpAmm().getUserPositionByPool(new PublicKey(p.pool), owner).catch(() => []);
  const rows = positions.map(pos => { const f = getUnClaimLpFee(p.state, pos.positionState); return { position: b58(pos.position), quote: Number(f.feeTokenB.toString()) / 10 ** (l.quoteDecimals || 9), base: Number(f.feeTokenA.toString()) / 10 ** SOLANA_ECON.baseDecimals, locked: String(pos.positionState.permanentLockedLiquidity?.toString?.() || '0') }; });
  let keeperManaged = false; try { keeperManaged = walletStr === platformPubkey().toBase58(); } catch {}
  return { pool: p.pool, positions: rows, quote: rows.reduce((a, r) => a + r.quote, 0), base: rows.reduce((a, r) => a + r.base, 0), keeperManaged };
}
/** Unsigned claim transaction(s) for a wallet's own positions - the wallet signs in the browser. */
export async function prepareWalletClaim(l, walletStr) {
  const p = await dammPool(l); if (!p) throw new Error('no DAMM v2 pool for this coin yet');
  const owner = new PublicKey(walletStr); const st = p.state; const prog = flag => (Number(flag) === 1 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);
  const positions = await cpAmm().getUserPositionByPool(new PublicKey(p.pool), owner).catch(() => []); if (!positions.length) throw new Error('this wallet has no position in the pool');
  const conn = solanaConnection(); const txs = [];
  for (const pos of positions) { const f = getUnClaimLpFee(st, pos.positionState); if (BigInt(f.feeTokenB.toString()) === 0n && BigInt(f.feeTokenA.toString()) === 0n) continue;
    const tx = await buildClaimTx({ owner, pool: new PublicKey(p.pool), st, pos, baseMint: new PublicKey(l.mint), quoteMint: new PublicKey(l.quoteMint), tokenAProgram: prog(st.tokenAFlag), tokenBProgram: prog(st.tokenBFlag) });
    withPriorityFee(tx); tx.feePayer = owner; tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash; txs.push(tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64')); }
  if (!txs.length) throw new Error('nothing to claim yet'); return { transactions: txs, pool: p.pool };
}

/** All liquidity providers of a coin's DAMM v2 pool: owner of each position NFT and the position's total liquidity
 *  (unlocked + vested + permanently locked). Platform positions are excluded. */
export async function dammLiquidityProviders(l, { excludeOwners = [platformPubkey().toBase58()] } = {}) {
  const p = await dammPool(l); if (!p) return { pool: '', lps: [], totalLiquidity: 0n }; const conn = solanaConnection(); const all = await cpAmm().getAllPositionsByPool(new PublicKey(p.pool)).catch(() => []);
  const lps = new Map();
  for (const { account } of all) { const liq = BigInt(account.unlockedLiquidity?.toString?.() || 0) + BigInt(account.vestedLiquidity?.toString?.() || 0) + BigInt(account.permanentLockedLiquidity?.toString?.() || 0); if (liq <= 0n) continue;
    let owner = ''; try { const nft = account.nftMint; const largest = await conn.getTokenLargestAccounts(nft); const acct = largest.value.find(a => Number(a.uiAmount) === 1); if (acct) { const info = await conn.getParsedAccountInfo(acct.address); owner = info.value?.data?.parsed?.info?.owner || ''; } } catch {}
    if (!owner || excludeOwners.includes(owner)) continue; lps.set(owner, (lps.get(owner) || 0n) + liq); }
  const totalLiquidity = [...lps.values()].reduce((a, b) => a + b, 0n);
  return { pool: p.pool, lps: [...lps.entries()].map(([owner, liquidity]) => ({ owner, liquidity })), totalLiquidity };
}
