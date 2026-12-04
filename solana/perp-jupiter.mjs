// Jupiter Perpetuals - LIVE venue adapter for the Conviction module (ui.74). Program PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu, the
// JLP pool: longs and shorts on SOL, ETH and wBTC against the pool at the oracle price (no orderbook slippage; a price-impact fee instead).
//
// HOW JUPITER WORKS (request fulfilment): the trader writes a PositionRequest on chain; Jupiter's keeper reads it and executes the trade a
// few seconds later. Every step here is therefore "send the request, then wait for the keeper": the adapter polls the request and the
// position for up to EMBER_PERP_JUP_WAIT_MS (45 s) and only reports success when the position on chain shows the change. A request the
// keeper never picked up is closed again by us (the tokens come back) and the step reports an error, so the engine keeps the money as a
// reserve and retries next tick. Nothing is ever booked on hope.
//
// ONE WALLET PER COIN. Jupiter allows one position per wallet per market and side, so two coins long SOL would share a position. Each coin
// therefore trades from its own keypair, DERIVED (HMAC-SHA512) from the master secret and the coin's pool address: nothing new is stored,
// the key is recoverable from EMBER_PERP_JUP_SEED (or EMBER_PERP_KEYPAIR, or the platform key) and the pool. Never rotate that secret
// while Jupiter coins are open. The coin wallet holds a little SOL for fees (funded from the platform wallet) and the USDC the module
// deposits until it is used as collateral; realised profit is swapped to USDC and moved back to the platform wallet on every harvest.
//
// Money path per action: open/top-up = USDC from the coin wallet into the request (the keeper swaps it to SOL/ETH/wBTC for a long);
// harvest/close = the collateral token comes back to the coin wallet (SOL / wETH / wBTC / USDC), is swapped to USDC on Jupiter and sent
// to the platform wallet. `withdrawn` is always what verifiably arrived in the platform wallet.
import { PublicKey, Transaction, SystemProgram, ComputeBudgetProgram, Keypair, VersionedTransaction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createCloseAccountInstruction, getAccount, TOKEN_PROGRAM_ID, NATIVE_MINT } from '@solana/spl-token';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import bs58 from 'bs58';
import BN from 'bn.js';
const require = createRequire(import.meta.url);

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const JUP = {
  programId: 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu', pool: '5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq', eventAuthority: '37hJBDnntwqhGbK7L6M1bLyvccj4u55CCUiLPdYkiqBN',
  custody: { SOL: '7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz', ETH: 'AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn', BTC: '5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm', USDC: 'G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa' },
  mint: { SOL: 'So11111111111111111111111111111111111111112', ETH: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', BTC: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', USDC },
  decimals: { SOL: 9, ETH: 8, BTC: 8, USDC: 6 },
  waitMs: Number(process.env.EMBER_PERP_JUP_WAIT_MS || 45_000), slippageBps: Math.min(1000, Math.max(10, Number(process.env.EMBER_PERP_JUP_SLIPPAGE_BPS || 150))),
  gasSol: Number(process.env.EMBER_PERP_GAS_SOL || 0.02), minGasSol: Number(process.env.EMBER_PERP_MIN_GAS_SOL || 0.006), computeUnits: Number(process.env.EMBER_PERP_JUP_CU || 600_000),
};
/** The markets a Jupiter Conviction coin can pick. Jupiter allows up to 250×; Ember keeps its own tiers (EMBER_PERP_TIERS). */
export const JUP_MARKETS = [{ symbol: 'SOL', name: 'Solana', kind: 'crypto', maxLev: 250 }, { symbol: 'ETH', name: 'Ethereum (wETH)', kind: 'crypto', maxLev: 250 }, { symbol: 'BTC', name: 'Bitcoin (wBTC)', kind: 'crypto', maxLev: 250 }];
const marketKey = symbol => { const s = String(symbol || '').toUpperCase().replace(/^W/, ''); if (!JUP.custody[s] || s === 'USDC') throw new Error(`Jupiter Perps has no market ${symbol} (SOL, ETH, BTC)`); return s; };

// ---------------------------------------------------------------- keys and money movement
let masterKp = null;
function masterKeypair() {
  if (masterKp) return masterKp; const s = String(process.env.EMBER_PERP_JUP_SEED || process.env.EMBER_PERP_KEYPAIR || '').trim();
  if (s) { masterKp = s.startsWith('[') ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s))) : Keypair.fromSecretKey(bs58.decode(s)); return masterKp; }
  return null; // the platform key, resolved lazily (dbc.mjs) so this module loads without one
}
async function masterSecret() { const kp = masterKeypair() || (await import('./dbc.mjs')).platformKeypair(); return Buffer.from(kp.secretKey.slice(0, 32)); }
/** The coin's own trading wallet: deterministic from the master secret and the pool, so nothing new is stored. Pure given the secret. */
export function deriveCoinKeypair(secret32, pool) { const seed = createHmac('sha512', secret32).update(`ember-perp-jupiter:${pool}`).digest().subarray(0, 32); return Keypair.fromSeed(seed); }
export async function coinKeypair(pool) { return deriveCoinKeypair(await masterSecret(), pool); }
const ata = (mint, owner) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true);
async function conn() { return (await import('./dbc.mjs')).solanaConnection(); }
async function sendTx(tx, signers) { const { send } = await import('./modes.mjs'); return send(tx, signers); }
export async function coinWalletUsdc(pool) { const kp = await coinKeypair(pool); return Number(await tokenBalance(USDC, kp.publicKey)) / 1e6; } /* ui.185: what the coin's trading wallet holds, for perp:rebook */
async function tokenBalance(mint, owner) { try { const a = await getAccount(await conn(), ata(mint, owner)); return a.amount; } catch { return 0n; } }
/** Fund the coin wallet with a little SOL for fees and rent when it runs low (from the platform wallet). */
async function ensureGas(kp) {
  const c = await conn(); const bal = await c.getBalance(kp.publicKey); if (bal >= JUP.minGasSol * LAMPORTS_PER_SOL) return { sig: '', lamports: bal };
  const { platformKeypair } = await import('./dbc.mjs'); const plat = platformKeypair(); const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: plat.publicKey, toPubkey: kp.publicKey, lamports: Math.round(JUP.gasSol * LAMPORTS_PER_SOL) }));
  const sig = await sendTx(tx, [plat]); return { sig, lamports: bal + Math.round(JUP.gasSol * LAMPORTS_PER_SOL) };
}
/** SPL transfer between two of our wallets (creates the destination ATA), amount in ui units. */
async function moveToken(mint, decimals, fromKp, toPubkey, ui) {
  const raw = BigInt(Math.round(ui * 10 ** decimals)); if (raw <= 0n) return { sig: '', raw: 0n }; const m = new PublicKey(mint); const from = ata(mint, fromKp.publicKey); const to = ata(mint, toPubkey);
  const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(fromKp.publicKey, to, new PublicKey(toPubkey), m), createTransferCheckedInstruction(from, m, to, fromKp.publicKey, raw, decimals));
  const sig = await sendTx(tx, [fromKp]); return { sig, raw };
}
/** Whatever of `mint` the coin wallet holds → USDC on Jupiter (swap API, signed by the coin wallet). Returns the USDC received (ui). */
async function toUsdc(kp, mint, decimals) {
  if (mint === USDC) return { usd: Number(await tokenBalance(USDC, kp.publicKey)) / 1e6, sig: '' };
  const c = await conn(); let raw;
  if (mint === JUP.mint.SOL) { // the position pays out wrapped SOL into the coin's wSOL account: unwrap it, then swap native SOL above the gas floor
    const w = ata(NATIVE_MINT.toBase58(), kp.publicKey); const have = await tokenBalance(NATIVE_MINT.toBase58(), kp.publicKey); if (have > 0n) { await sendTx(new Transaction().add(createCloseAccountInstruction(w, kp.publicKey, kp.publicKey)), [kp]); }
    const bal = await c.getBalance(kp.publicKey); const keep = Math.round(JUP.gasSol * LAMPORTS_PER_SOL); raw = BigInt(Math.max(0, bal - keep)); if (raw < 1_000_000n) return { usd: 0, sig: '' }; }
  else { raw = await tokenBalance(mint, kp.publicKey); if (raw <= 0n) return { usd: 0, sig: '' }; }
  const { prepareEntrySwap } = await import('./dbc.mjs'); const before = await tokenBalance(USDC, kp.publicKey);
  const e = await prepareEntrySwap({ owner: kp.publicKey.toBase58(), inputMint: mint, outputMint: USDC, amountIn: raw.toString(), slippageBps: 300 }); if (e.skip) throw new Error('no route to USDC');
  const sig = await sendTx(VersionedTransaction.deserialize(Buffer.from(e.transaction, 'base64')), [kp]); const after = await tokenBalance(USDC, kp.publicKey); return { usd: Number(after - before) / 1e6, sig };
}

// ---------------------------------------------------------------- the program
let prog = null;
async function program() {
  if (prog) return prog; const anchorMod = await import('@coral-xyz/anchor'); const A = anchorMod.default || anchorMod; const idl = require('./vendor/jupiter-perps-idl.json');
  const c = await conn(); prog = new A.Program(idl, new PublicKey(JUP.programId), new A.AnchorProvider(c, new A.Wallet(Keypair.generate()), { commitment: 'confirmed' })); return prog;
}
export const perpetualsPda = () => PublicKey.findProgramAddressSync([Buffer.from('perpetuals')], new PublicKey(JUP.programId))[0];
/** Position PDA: one per (wallet, market, side). Pure. */
export function positionPda(owner, market, side) { const m = marketKey(market); const custody = new PublicKey(JUP.custody[m]); const coll = side === 'long' ? custody : new PublicKey(JUP.custody.USDC); return { position: PublicKey.findProgramAddressSync([Buffer.from('position'), new PublicKey(owner).toBuffer(), new PublicKey(JUP.pool).toBuffer(), custody.toBuffer(), coll.toBuffer(), Buffer.from([side === 'long' ? 1 : 2])], new PublicKey(JUP.programId))[0], custody, collateralCustody: coll, collateralMint: side === 'long' ? JUP.mint[m] : USDC, collateralDecimals: side === 'long' ? JUP.decimals[m] : 6 }; }
/** PositionRequest PDA, a fresh counter per request. Pure. */
export function requestPda(position, change, counter = new BN(Math.floor(Math.random() * 1_000_000_000))) { return { positionRequest: PublicKey.findProgramAddressSync([Buffer.from('position_request'), new PublicKey(position).toBuffer(), counter.toArrayLike(Buffer, 'le', 8), Buffer.from([change === 'increase' ? 1 : 2])], new PublicKey(JUP.programId))[0], counter }; }
const usd6 = n => new BN(Math.round(Number(n) * 1e6)); const fromUsd6 = bn => Number(bn?.toString?.() || 0) / 1e6;
export const fetchPosition = async pk => { try { return await (await program()).account.position.fetch(pk); } catch { return null; } };
const fetchRequest = async pk => { try { return await (await program()).account.positionRequest.fetch(pk); } catch { return null; } };
const fetchCustody = async pk => (await program()).account.custody.fetch(pk);
/** The chain's view of a coin's position: size, collateral, entry, side, liquidation price (Jupiter's own formula). null when none. */
export async function livePositionOf(owner, market, side) {
  const { position } = positionPda(owner, market, side); const p = await fetchPosition(position); if (!p || !p.sizeUsd || p.sizeUsd.isZero()) return null;
  const [custody, coll] = await Promise.all([fetchCustody(p.custody), fetchCustody(p.collateralCustody)]);
  const BPS = new BN(10_000), RATE = new BN(1_000_000_000); const divCeil = (a, b) => { const dm = a.divmod(b); return dm.mod.isZero() ? dm.div : dm.div.ltn(0) ? dm.div.isubn(1) : dm.div.iaddn(1); };
  const impactBps = divCeil(p.sizeUsd.mul(BPS), custody.pricing.tradeImpactFeeScalar); const closeFee = p.sizeUsd.mul(custody.decreasePositionBps.add(impactBps)).div(BPS); const borrowFee = coll.fundingRateState.cumulativeInterestRate.sub(p.cumulativeInterestSnapshot).mul(p.sizeUsd).div(RATE);
  const maxLoss = p.sizeUsd.mul(BPS).div(custody.pricing.maxLeverage).add(closeFee.add(borrowFee)); let diff = maxLoss.sub(p.collateralUsd).abs().mul(p.price).div(p.sizeUsd);
  const liq = p.side.long ? (maxLoss.gt(p.collateralUsd) ? p.price.add(diff) : p.price.sub(diff)) : (maxLoss.gt(p.collateralUsd) ? p.price.sub(diff) : p.price.add(diff));
  return { address: position.toBase58(), sizeUsd: fromUsd6(p.sizeUsd), collateralUsd: fromUsd6(p.collateralUsd), entry: fromUsd6(p.price), liq: fromUsd6(liq), side: p.side.long ? 'long' : 'short', borrowFeeUsd: fromUsd6(borrowFee), closeFeeUsd: fromUsd6(closeFee), updateTime: Number(p.updateTime?.toString?.() || 0), raw: p };
}
/** Wait for Jupiter's keeper: the request is gone or executed AND the position shows the change. Returns the position or null on timeout. */
async function awaitFulfilment(requestPk, positionPk, changed, waitMs = JUP.waitMs) {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < waitMs) { await new Promise(r => setTimeout(r, 2500)); const req = await fetchRequest(requestPk); const pos = await fetchPosition(positionPk); last = pos; if ((!req || req.executed) && changed(pos)) return pos; }
  return changed(last) ? last : null;
}
/** Take back a request the keeper never executed: the input tokens and the rent return to the coin wallet. */
async function cancelRequest(kp, requestPk) {
  const req = await fetchRequest(requestPk); if (!req) return { sig: '', gone: true }; const p = await program(); const isSol = req.mint.equals(NATIVE_MINT);
  const ix = await p.methods.closePositionRequest({}).accounts({ keeper: null, owner: kp.publicKey, ownerAta: isSol ? null : ata(req.mint.toBase58(), kp.publicKey), pool: new PublicKey(JUP.pool), positionRequest: requestPk, positionRequestAta: getAssociatedTokenAddressSync(req.mint, requestPk, true), position: req.position }).instruction();
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: JUP.computeUnits })); if (!isSol) tx.add(createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, ata(req.mint.toBase58(), kp.publicKey), kp.publicKey, req.mint)); tx.add(ix);
  const sig = await sendTx(tx, [kp]); return { sig, gone: false };
}
/** Increase (open or top-up): USDC from the coin wallet; a long is swapped to the asset by the keeper (jupiterMinimumOut from a quote). */
async function increase(kp, coin, { collateralUsd, sizeUsd, mark }) {
  const m = marketKey(coin.market); const side = coin.side === 'long' ? 'long' : 'short'; const pd = positionPda(kp.publicKey, m, side); const { positionRequest, counter } = requestPda(pd.position, 'increase');
  const collateralRaw = usd6(collateralUsd); let minOut = null;
  if (side === 'long' && collateralRaw.gtn(0)) { const { jupiterQuote } = await import('./dbc.mjs'); const q = await jupiterQuote({ inputMint: USDC, outputMint: JUP.mint[m], amountIn: collateralRaw.toString(), slippageBps: JUP.slippageBps }); minOut = new BN(q.minimumAmountOut); }
  const priceSlippage = usd6(side === 'long' ? mark * (1 + JUP.slippageBps / 10_000) : mark * (1 - JUP.slippageBps / 10_000));
  const p = await program(); const ix = await p.methods.createIncreasePositionMarketRequest({ counter, collateralTokenDelta: collateralRaw, jupiterMinimumOut: minOut, priceSlippage, side: side === 'long' ? { long: {} } : { short: {} }, sizeUsdDelta: usd6(sizeUsd) })
    .accounts({ owner: kp.publicKey, fundingAccount: ata(USDC, kp.publicKey), perpetuals: perpetualsPda(), pool: new PublicKey(JUP.pool), position: pd.position, positionRequest, positionRequestAta: getAssociatedTokenAddressSync(new PublicKey(USDC), positionRequest, true), custody: pd.custody, collateralCustody: pd.collateralCustody, inputMint: new PublicKey(USDC), referral: null }).instruction();
  const before = await fetchPosition(pd.position); const sizeBefore = before ? fromUsd6(before.sizeUsd) : 0, collBefore = before ? fromUsd6(before.collateralUsd) : 0;
  const sig = await sendTx(new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: JUP.computeUnits }), ix), [kp]);
  const pos = await awaitFulfilment(positionRequest, pd.position, pos => pos && (fromUsd6(pos.sizeUsd) > sizeBefore + 0.01 || fromUsd6(pos.collateralUsd) > collBefore + 0.01));
  if (!pos) { const c = await cancelRequest(kp, positionRequest).catch(e => ({ sig: '', error: String(e?.message || e) })); const again = await fetchPosition(pd.position); if (again && (fromUsd6(again.sizeUsd) > sizeBefore + 0.01 || fromUsd6(again.collateralUsd) > collBefore + 0.01)) return { sig, position: again, pd }; throw new Error(`Jupiter's keeper did not fill the ${sizeBefore ? 'top-up' : 'open'} within ${Math.round(JUP.waitMs / 1000)} s (request ${sig.slice(0, 12)}…${c.gone ? ', already gone' : c.sig ? `, taken back ${c.sig.slice(0, 12)}…` : `, could not be taken back: ${c.error || ''}`})`); }
  return { sig, position: pos, pd };
}
/** Decrease (harvest or close): the collateral token returns to the coin wallet, is swapped to USDC and sent to the platform wallet. */
async function decrease(kp, coin, { pct = 1, entire = false, mark }) {
  const m = marketKey(coin.market); const side = coin.side === 'long' ? 'long' : 'short'; const pd = positionPda(kp.publicKey, m, side); const before = await fetchPosition(pd.position); if (!before || before.sizeUsd.isZero()) return { sig: '', none: true, pd };
  const { positionRequest, counter } = requestPda(pd.position, 'decrease'); const desired = new PublicKey(pd.collateralMint); const receiving = ata(pd.collateralMint, kp.publicKey);
  const sizeDelta = entire ? new BN(0) : before.sizeUsd.muln(Math.round(pct * 10_000)).divn(10_000); const collDelta = entire ? new BN(0) : before.collateralUsd.muln(Math.round(pct * 10_000)).divn(10_000);
  const priceSlippage = usd6(side === 'long' ? mark * (1 - JUP.slippageBps / 10_000) : mark * (1 + JUP.slippageBps / 10_000));
  const p = await program(); const ix = await p.methods.createDecreasePositionMarketRequest({ collateralUsdDelta: collDelta, sizeUsdDelta: sizeDelta, priceSlippage, jupiterMinimumOut: null, counter, entirePosition: Boolean(entire) })
    .accounts({ owner: kp.publicKey, receivingAccount: receiving, perpetuals: perpetualsPda(), pool: new PublicKey(JUP.pool), position: pd.position, positionRequest, positionRequestAta: getAssociatedTokenAddressSync(desired, positionRequest, true), custody: pd.custody, collateralCustody: pd.collateralCustody, desiredMint: desired, referral: null }).instruction();
  const sizeBefore = fromUsd6(before.sizeUsd); const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: JUP.computeUnits }), createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, receiving, kp.publicKey, desired), ix);
  const sig = await sendTx(tx, [kp]);
  const reduced = p => !p || fromUsd6(p.sizeUsd) < sizeBefore - 0.01; let pos = await awaitFulfilment(positionRequest, pd.position, reduced);
  if (!reduced(pos)) { const c = await cancelRequest(kp, positionRequest).catch(e => ({ sig: '', error: String(e?.message || e) })); const again = await fetchPosition(pd.position); if (reduced(again)) pos = again; /* filled while we were taking it back: carry on */
    else throw new Error(`Jupiter's keeper did not fill the ${entire ? 'close' : 'harvest'} within ${Math.round(JUP.waitMs / 1000)} s (request ${sig.slice(0, 12)}…${c.gone ? ', already gone' : c.sig ? ', taken back' : `, could not be taken back: ${c.error || ''}`})`); }
  // sweep: whatever came back → USDC → platform wallet
  const { platformKeypair } = await import('./dbc.mjs'); const plat = platformKeypair(); const sw = await toUsdc(kp, pd.collateralMint, pd.collateralDecimals).catch(e => ({ usd: 0, sig: '', error: String(e?.message || e) }));
  const have = Number(await tokenBalance(USDC, kp.publicKey)) / 1e6; let moved = 0, moveSig = '';
  if (have > 0.5) { const r = await moveToken(USDC, 6, kp, plat.publicKey, have).catch(() => ({ sig: '', raw: 0n })); moved = Number(r.raw) / 1e6; moveSig = r.sig; }
  return { sig, position: pos, pd, swapSig: sw.sig, swapError: sw.error || '', withdrawn: moved, moveSig };
}

// ---------------------------------------------------------------- the adapter (the contract perp.mjs expects)
export const jupiterAdapter = {
  name: 'jupiter',
  /** The coin's derived wallet; funded with a little SOL when low. */
  async ensureAccount(coin) { const kp = await coinKeypair(coin.pool); const gas = await ensureGas(kp); coin.account = kp.publicKey.toBase58(); return { account: coin.account, gasSig: gas.sig }; },
  /** USDC (already swapped by the module) → the coin's wallet, where the next open / top-up takes it from. */
  async deposit(coin, usd) { const kp = await coinKeypair(coin.pool); await ensureGas(kp); const { platformKeypair } = await import('./dbc.mjs'); const r = await moveToken(USDC, 6, platformKeypair(), kp.publicKey, usd); coin.account = kp.publicKey.toBase58(); return { sig: r.sig }; },
  async execute(actions, coin) {
    const kp = await coinKeypair(coin.pool); coin.account = kp.publicKey.toBase58(); const out = [];
    for (const a of actions) {
      if (a.type === 'reserve') { out.push({ ...a, sig: '' }); continue; }
      if (a.type === 'withdraw') { // USDC that never became collateral (a coin that left Conviction): back to the platform wallet
        const want = Math.max(0, Number(a.usd || 0)); const have = Number(await tokenBalance(USDC, kp.publicKey)) / 1e6; const take = Math.min(want, have); let sig = '', took = 0;
        if (take > 0.5) { const { platformKeypair } = await import('./dbc.mjs'); const r = await moveToken(USDC, 6, kp, platformKeypair().publicKey, take); sig = r.sig; took = Number(r.raw) / 1e6; }
        out.push({ ...a, sig, withdrawn: took }); continue; }
      if (a.type === 'open') { // adopt a position the chain already has (a request that was filled after we gave up on it), else open
        const live = await livePositionOf(kp.publicKey, coin.market, coin.side).catch(() => null);
        if (live && live.sizeUsd > 0 && !coin.position) { out.push({ ...a, sig: '', adopted: true, collateral: live.collateralUsd, lev: Math.max(1, Math.round(live.sizeUsd / Math.max(0.01, live.collateralUsd))), mark: live.entry, account: coin.account, note: 'position already on chain, adopted' }); continue; }
        const have = Number(await tokenBalance(USDC, kp.publicKey)) / 1e6; const collateral = Math.min(a.collateral, have); if (collateral < 1) throw new Error(`the coin wallet holds $${have.toFixed(2)} USDC, not enough to open`);
        const r = await increase(kp, coin, { collateralUsd: collateral, sizeUsd: collateral * a.lev, mark: a.mark }); const entry = fromUsd6(r.position.price) || a.mark;
        out.push({ ...a, collateral, sig: r.sig, mark: entry, account: coin.account, request: r.pd.position.toBase58() }); continue; }
      if (a.type === 'topup') { const have = Number(await tokenBalance(USDC, kp.publicKey)) / 1e6; const collateral = Math.min(a.collateral, have); if (collateral < 0.5) { out.push({ ...a, sig: '', collateral: 0, notionalAdd: 0, note: 'no USDC in the coin wallet to add' }); continue; }
        const r = await increase(kp, coin, { collateralUsd: collateral, sizeUsd: a.notionalAdd > 0 ? a.notionalAdd : 0, mark: a.mark }); out.push({ ...a, collateral, sig: r.sig, mark: a.notionalAdd > 0 ? (fromUsd6(r.position.price) || a.mark) : a.mark }); continue; }
      if (a.type === 'harvest' || a.type === 'close') {
        const r = await decrease(kp, coin, { pct: a.type === 'close' ? 1 : a.closePct, entire: a.type === 'close', mark: a.mark }); if (r.none) { out.push({ ...a, sig: '', realized: 0, withdrawn: 0, note: 'no position on chain' }); continue; }
        const asked = Math.max(0, Number(a.type === 'harvest' ? a.realized : (a.realized ?? a.equity ?? 0)));
        out.push({ ...a, sig: r.sig, withdrawSig: r.moveSig, swapSig: r.swapSig, realized: a.type === 'harvest' ? asked : Math.max(asked, r.withdrawn), withdrawn: r.withdrawn, ...(r.swapError ? { note: `swap to USDC failed, tokens stay in the coin wallet: ${r.swapError.slice(0, 80)}` } : {}) }); continue; }
      out.push({ ...a, sig: '' });
    }
    return out;
  },
  /** The chain's own numbers for the coin's position (Jupiter's liquidation formula, its entry, its collateral). */
  async livePosition(coin) { try { const kp = await coinKeypair(coin.pool); const lp = await livePositionOf(kp.publicKey, coin.market, coin.side); if (!lp) return null; const mark = Number(coin.lastMark || 0); const pnl = mark > 0 ? (lp.side === 'long' ? (mark - lp.entry) / lp.entry : (lp.entry - mark) / lp.entry) * lp.sizeUsd - lp.borrowFeeUsd : 0; return { liq: lp.liq, entry: lp.entry, pnl, value: lp.sizeUsd, collateral: lp.collateralUsd }; } catch { return null; } },
  /** Liquidated = Ember books a position but the chain shows none (size 0). Only our derived key can close it, so no other explanation. */
  async checkLiquidated(coin) { if (!coin.position) return false; const kp = await coinKeypair(coin.pool); const { position } = positionPda(kp.publicKey, coin.market, coin.side); const p = await fetchPosition(position); if (p === null && !(await conn()).getAccountInfo(position)) return false; /* never opened on chain: not a liquidation */ return !p || p.sizeUsd.isZero(); },
  explorer(coin) { return coin.account ? `https://solscan.io/account/${coin.account}` : ''; },
};
