// 🌾 A coin's DLMM Pro pool, for the people who use it: the transactions a holder signs to provide liquidity around the price (what the Farm
// pays), to collect what a position earned, to take it out again, and to sell the coin into the pool (into the Wall's bids, when there is one).
// Nothing here holds or moves anybody's money: every transaction is built for the caller's own wallet, simulated as that wallet where it can
// be, and handed back unsigned (a new position's NFT mint has signed already, as the program requires of it).
//
//   A POSITION   one Token-2022 NFT in the holder's wallet with ONE range around the price: lower <= price < upper, both tokens inside in the
//                ratio the price dictates. While the price stays inside, it earns the pool's 0.5% fee on every trade through it and its share
//                of the Farm's daily SOL stream. Outside the range it earns nothing until the price comes back.
//   ITS PRICE    a position is deposited at the POOL's price, whatever the coin trades at on its own market. When the two are apart, the next
//                trader takes the difference out of the position. So Ember only builds a new position while the pool's price is within two
//                usable ticks (2%) of the market's, and says both prices when it is not (lpPriceCheck).
//   ITS NFT      the mint of a position a wallet opens through Ember is derived from the server's key, the pool, the wallet and a counter, so
//                a wallet's positions on a pool can be listed with one account read and no index. The mint only signs its own creation.
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import BN from 'bn.js';
import * as C from './pro-core.mjs';
import * as X from './dlmmpro.mjs';

export const LP = { maxPositions: 8, widths: [5, 10, 25], defaultWidth: 10, minLamports: 10_000_000n, maxLamports: 2_000_000_000_000n, bufferBps: 100, maxOffSpacings: 2 };
const pk = v => (v instanceof PublicKey ? v : new PublicKey(String(v)));
const b58 = v => (v?.toBase58 ? v.toBase58() : String(v || ''));
const bn = v => new BN(BigInt(v).toString());
const big = v => { try { return BigInt(v ?? 0); } catch { return 0n; } };
const bad = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const isKey = v => { try { return pk(v).toBase58().length >= 32; } catch { return false; } };
const DEC = 6;

/** The mint keypair of a wallet's n-th position on a pool. */
export async function lpNft(pool, owner, n) { const p = await X.D.platform(); return Keypair.fromSeed(createHash('sha256').update('ember/pro/lp/v1\n').update(Buffer.from(p.secretKey.slice(0, 32))).update(`\n${b58(pool)}\n${b58(owner)}\n${Number(n)}`).digest()); }
/** The range a new position gets: `widthPct` each side of the price, on usable ticks, the price inside. */
export function lpRange(tick, spacing, widthPct) {
  const w = LP.widths.includes(Number(widthPct)) ? Number(widthPct) : LP.defaultWidth; const half = Math.max(spacing, Math.round(Math.log(1 + w / 100) / Math.log(1.0001) / spacing) * spacing); const base = C.alignDown(tick, spacing);
  return { lower: base - half, upper: base + spacing + half, widthPct: w };
}
/** Whether a position may be opened now: the pool's price against the coin's price on its own market (`marketTick`, as solana/pro-route.mjs
 *  marketPrice reads it; null when it cannot be read). The keeper moves the pool's price at every round, but a round acts on a guarded price
 *  (it follows a rise slowly, on purpose) and an order in the way can hold it back, so a pool can lag its market. Liquidity deposited at a
 *  lagging price sells its coin too cheap, or buys it too dear, to whoever trades next. Pure. */
export function lpPriceCheck(poolTick, marketTick, spacing = C.PRO_POLICY.tickSpacing) {
  if (marketTick === null || marketTick === undefined || !Number.isFinite(Number(marketTick))) return { ok: false, known: false, tick: null, price: 0, offPct: null, why: 'the coin\'s market price cannot be read right now, so the pool\'s price cannot be checked against it: try again in a moment' };
  const off = Number(poolTick) - Number(marketTick); const offPct = Number(C.pctBetween(Number(poolTick), Number(marketTick)).toFixed(2)); const base = { known: true, tick: Number(marketTick), price: C.solPerCoin(Number(marketTick), DEC), offPct };
  if (Math.abs(off) <= LP.maxOffSpacings * Number(spacing)) return { ok: true, ...base, why: '' };
  return { ok: false, ...base, why: off < 0 ? `the pool's price is ${Math.abs(offPct).toFixed(1)}% under the coin's market price right now: a position opened here would sell its coins too cheap to the next trader. The keeper moves the pool's price at every round; try again when the two agree`
    : `the pool's price is ${Math.abs(offPct).toFixed(1)}% above the coin's market price right now: a position opened here would buy coins too dear from the next seller. The keeper moves the pool's price at every round; try again when the two agree` };
}
/** Unsigned, for `owner` to sign: payer and blockhash set, a compute budget from a simulation when the transaction can be simulated now. */
async function finish(tx, owner, { signers = [], coinMint = null, simulate = true } = {}) {
  const conn = await X.D.conn(); let sim = null; if (simulate) { sim = await X.simulate(tx, { payer: owner, coinMint }); X.withBudget(tx, sim.units); }
  tx.feePayer = pk(owner); tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash; if (X.legacySize(tx, owner) > X.LEGACY_LIMIT) throw bad('this would not fit one transaction');
  for (const s of signers) tx.partialSign(s); return { transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), sim };
}
const merged = list => { const t = new Transaction(); for (const x of list) t.add(...x.instructions); return t; };

/** What `lamports` of SOL needs beside it to sit around the price right now, whether the wallet has it, and whether the pool's price agrees with
 *  the coin's market (`market`, from lpPriceCheck: a quote is always given, a position is only built when it says ok). */
export async function lpQuote({ pool, coinMint, owner, lamports, widthPct, marketTick }) {
  if (!isKey(owner)) throw bad('invalid wallet'); const want = big(lamports); if (want < LP.minLamports || want > LP.maxLamports) throw bad(`amount must be between ${Number(LP.minLamports) / 1e9} and ${Number(LP.maxLamports) / 1e9} SOL`);
  const S = await X.SDK(); const conn = await X.D.conn(); const st = await X.readPool(pool); const r = lpRange(st.tick, st.spacing, widthPct); const sqrt = new BN(String(st.sqrtPrice));
  const liquidity = S.getLiquidityFromAmounts({ maxTokenX: new BN('18446744073709551615'), maxTokenY: bn(want), tickLowerId: r.lower, tickUpperId: r.upper, tickCurrentId: st.tick, currentSqrtPrice: sqrt });
  const need = await X.amountsOf({ liquidity: liquidity.toString(), band: r, tick: st.tick, sqrtPrice: st.sqrtPrice }); const ata = await X.coinAta(coinMint, owner);
  const [bal, acc] = await Promise.all([conn.getBalance(pk(owner), 'confirmed'), conn.getTokenAccountBalance(ata, 'confirmed').then(v => big(v.value.amount)).catch(() => 0n)]);
  const solNeeded = need.lamports + 20_000_000n; /* the position's accounts (about 0.014 SOL, returned when it is closed) and the network fees */
  return { ...r, tick: st.tick, market: lpPriceCheck(st.tick, marketTick, st.spacing), priceLow: C.solPerCoin(r.lower, DEC), priceHigh: C.solPerCoin(r.upper, DEC), price: C.solPerCoin(st.tick, DEC), lamports: need.lamports.toString(), coinRaw: need.coinRaw.toString(), liquidity: liquidity.toString(), have: { lamports: String(bal), coinRaw: acc.toString() }, short: { lamports: big(bal) < solNeeded ? (solNeeded - big(bal)).toString() : '0', coinRaw: acc < need.coinRaw ? (need.coinRaw - acc).toString() : '0' }, rentLamports: '14000000' };
}
/** The wallet's positions on the pool that were opened through Ember: range, what is inside at the present price, what can be collected. */
export async function lpPositions({ pool, coinMint, owner }) {
  if (!isKey(owner)) throw bad('invalid wallet'); const S = await X.SDK(); const conn = await X.D.conn(); const c = await X.client(); const st = await X.readPool(pool);
  const nfts = await Promise.all(Array.from({ length: LP.maxPositions }, (_, n) => lpNft(pool, owner, n))); const infos = await conn.getMultipleAccountsInfo(nfts.map(k => S.derivePosition(k.publicKey)), 'confirmed'); const out = [];
  for (let n = 0; n < nfts.length; n++) { if (!infos[n]) continue; const mint = nfts[n].publicKey;
    try {
      const held = await conn.getTokenAccountBalance(S.findNftAccount(mint, pk(owner)), 'confirmed').then(v => v.value.amount === '1').catch(() => false); if (!held) continue; /* given away: no longer this wallet's */
      const pos = await X.readPosition(mint, { mining: st.mining }); if (!pos || pos.pool !== b58(pool) || !pos.slots.length) continue; const s = pos.slots[0]; const a = await X.amountsOf({ liquidity: s.liquidity, band: s, tick: st.tick, sqrtPrice: st.sqrtPrice });
      let feeSol = 0n, feeCoin = 0n, rewardSol = 0n;
      if (big(s.liquidity) > 0n) { try { const cf = await c.position.getClaimableFees({ pool: pk(pool), nftMint: mint }); feeSol = big(cf.feeY.toString()); feeCoin = big(cf.feeX.toString());
        if (st.mining) { const farm = await X.readFarm(pool); if (farm.initialized && farm.mint === X.WSOL) { const claim = await claimTx({ pool, coinMint, owner, mint, band: s, mining: true, fees: false }); const sim = await X.simulate(claim, { payer: owner, coinMint }).catch(() => null); if (sim) rewardSol = sim.lamports + 5000n > 0n ? sim.lamports + 5000n : 0n; } } } catch { /* a position that cannot be refreshed right now is still listed */ } }
      out.push({ position: mint.toBase58(), n, lower: s.lower, upper: s.upper, priceLow: C.solPerCoin(s.lower, DEC), priceHigh: C.solPerCoin(s.upper, DEC), inRange: st.tick >= s.lower && st.tick < s.upper, empty: big(s.liquidity) === 0n, lamports: a.lamports.toString(), coinRaw: a.coinRaw.toString(), feeLamports: feeSol.toString(), feeCoinRaw: feeCoin.toString(), rewardLamports: rewardSol.toString() });
    } catch { /* one unreadable position does not hide the others */ }
  }
  return { pool: b58(pool), tick: st.tick, price: C.solPerCoin(st.tick, DEC), positions: out, free: nfts.findIndex((_, n) => !infos[n]) };
}
/** Open a position around the price and put `lamports` of SOL and the coin that goes with it inside: one transaction when it fits, else two
 *  (the second is only valid once the first has landed). */
export async function lpPrepareOpen({ pool, coinMint, owner, lamports, widthPct, marketTick }) {
  const q = await lpQuote({ pool, coinMint, owner, lamports, widthPct, marketTick }); if (!q.market.ok) throw bad(q.market.why, 409); if (big(q.short.coinRaw) > 0n) throw bad(`this range needs ${(Number(q.coinRaw) / 10 ** DEC).toLocaleString('en-US')} of the coin beside the SOL, and the wallet is ${(Number(q.short.coinRaw) / 10 ** DEC).toLocaleString('en-US')} short`); if (big(q.short.lamports) > 0n) throw bad(`the wallet is ${(Number(q.short.lamports) / 1e9).toFixed(4)} SOL short (the amount, about 0.014 SOL for the position's accounts, and fees)`);
  const S = await X.SDK(); const c = await X.client(); const conn = await X.D.conn(); let n = -1; const nfts = await Promise.all(Array.from({ length: LP.maxPositions }, (_, i) => lpNft(pool, owner, i))); const infos = await conn.getMultipleAccountsInfo(nfts.flatMap(k => [k.publicKey, S.derivePosition(k.publicKey)]), 'confirmed');
  for (let i = 0; i < nfts.length; i++) if (!infos[2 * i] && !infos[2 * i + 1]) { n = i; break; } if (n < 0) throw bad(`a wallet holds ${LP.maxPositions} positions on a pool at most: close one first`);
  const nft = nfts[n]; const range = { tickLowerId: q.lower, tickUpperId: q.upper }; const up = v => big(v) + big(v) * BigInt(LP.bufferBps) / 10_000n + 1n;
  const open = await c.position.openPosition({ pool: pk(pool), owner: pk(owner), payer: pk(owner), nftMint: nft.publicKey, tickRanges: [range] });
  const add = await c.position.addLiquidity({ pool: pk(pool), nftMint: nft.publicKey, owner: pk(owner), signer: pk(owner), tokenXMint: pk(coinMint), tokenYMint: NATIVE_MINT, tickRanges: [range], parameters: { maxAmountX: bn(up(q.coinRaw)), maxAmountY: bn(up(q.lamports)), expectedLayoutVersion: null, bitmap: S.liquidityBitmap([0]), liquidities: [new BN(q.liquidity)] } });
  const one = merged([open.tx, add.tx]); const base = { position: nft.publicKey.toBase58(), range: { lower: q.lower, upper: q.upper, priceLow: q.priceLow, priceHigh: q.priceHigh, widthPct: q.widthPct }, lamports: q.lamports, coinRaw: q.coinRaw };
  if (X.legacySize(one, owner) <= X.LEGACY_LIMIT - 60) { const f = await finish(one, owner, { signers: [nft], coinMint }); return { ...base, transactions: [f.transaction] }; }
  const a = await finish(open.tx, owner, { signers: [nft], coinMint }); const b = await finish(add.tx, owner, { coinMint, simulate: false }); return { ...base, transactions: [a.transaction, b.transaction] };
}
async function mine({ pool, owner, position }) {
  if (!isKey(owner) || !isKey(position)) throw bad('invalid wallet or position'); const S = await X.SDK(); const conn = await X.D.conn(); const st = await X.readPool(pool); const pos = await X.readPosition(position, { mining: st.mining });
  if (!pos || pos.pool !== b58(pool)) throw bad('no such position on this pool', 404); const held = await conn.getTokenAccountBalance(S.findNftAccount(pk(position), pk(owner)), 'confirmed').then(v => v.value.amount === '1').catch(() => false); if (!held) throw bad('this wallet does not hold that position', 403);
  if (pos.slots.some(s => big(s.locked) > 0n)) throw bad('this position holds permanently locked liquidity'); return { st, pos };
}
/** Collect a slot's pool fees and (when the pool has a farm in SOL) its reward. */
async function claimTx({ pool, coinMint, owner, mint, band, mining, fees = true }) {
  const S = await X.SDK(); const c = await X.client(); const range = { tickLowerId: Number(band.lower), tickUpperId: Number(band.upper) }; const bitmap = S.liquidityBitmap([0]); const parts = [];
  if (fees) parts.push((await c.position.claimFee({ pool: pk(pool), nftMint: pk(mint), owner: pk(owner), signer: pk(owner), tokenXMint: pk(coinMint), tokenYMint: NATIVE_MINT, bitmap, tickRanges: [range] })).tx);
  if (mining) parts.push((await c.reward.claimReward({ pool: pk(pool), nftMint: pk(mint), owner: pk(owner), signer: pk(owner), rewardMint: NATIVE_MINT, rewardIndex: S.CREATOR_REWARD_INDEX, bitmap, tickRanges: [range] })).tx);
  return merged(parts);
}
const farmInSol = async (pool, st) => { if (!st.mining) return false; const f = await X.readFarm(pool); return f.initialized && f.mint === X.WSOL; };
export async function lpPrepareClaim({ pool, coinMint, owner, position }) {
  const { st, pos } = await mine({ pool, owner, position }); const s = pos.slots[0]; if (big(s.liquidity) === 0n) throw bad('this position is empty');
  const tx = await claimTx({ pool, coinMint, owner, mint: position, band: s, mining: await farmInSol(pool, st) }); const f = await finish(tx, owner, { coinMint });
  return { transactions: [f.transaction], lamports: (f.sim.lamports + 5000n).toString(), coinRaw: f.sim.coinRaw.toString() };
}
/** Everything out: the liquidity, the fees, the reward, then the position itself (its accounts' SOL comes back). */
export async function lpPrepareClose({ pool, coinMint, owner, position }) {
  const { st, pos } = await mine({ pool, owner, position }); const c = await X.client(); const s = pos.slots[0]; const range = { tickLowerId: s.lower, tickUpperId: s.upper }; const mining = await farmInSol(pool, st); const parts = [];
  if (big(s.liquidity) > 0n) parts.push((await c.position.removeLiquidityByBps({ pool: pk(pool), nftMint: pk(position), owner: pk(owner), signer: pk(owner), tokenXMint: pk(coinMint), tokenYMint: NATIVE_MINT, tickRanges: [range], parameters: { minAmountX: new BN(0), minAmountY: new BN(0), expectedLayoutVersion: null, bps: 10_000, bitmap: null } })).tx);
  parts.push(await claimTx({ pool, coinMint, owner, mint: position, band: s, mining }));
  parts.push((await c.position.closePosition({ pool: pk(pool), owner: pk(owner), nftMint: pk(position), rentReceiver: pk(owner), tickRanges: pos.slots.map(x => ({ tickLowerId: x.lower, tickUpperId: x.upper })) })).tx);
  const one = merged(parts); if (X.legacySize(one, owner) <= X.LEGACY_LIMIT - 60) { const f = await finish(one, owner, { coinMint }); return { transactions: [f.transaction], lamports: (f.sim.lamports + 5000n).toString(), coinRaw: f.sim.coinRaw.toString() }; }
  /* too big for one: the withdrawal and the claims first (simulated), then the close, which is only valid once they landed */
  const first = merged(parts.slice(0, -1)); if (X.legacySize(first, owner) > X.LEGACY_LIMIT - 60) { const out = []; let got = null; for (let i = 0; i < parts.length; i++) { const f = await finish(parts[i], owner, { coinMint, simulate: i === 0 }); out.push(f.transaction); got ||= f.sim; } return { transactions: out, lamports: got ? (got.lamports + 5000n).toString() : '0', coinRaw: got ? got.coinRaw.toString() : '0' }; }
  const a = await finish(first, owner, { coinMint }); const b = await finish(parts.at(-1), owner, { coinMint, simulate: false }); return { transactions: [a.transaction, b.transaction], lamports: (a.sim.lamports + 5000n).toString(), coinRaw: a.sim.coinRaw.toString() };
}

// ---- selling into the pool ----------------------------------------------------------------------------------------------------------------
/** Ember's wrapped-SOL token account for Meteora's host fee (a fifth of the protocol's share of a swap's fee), when the operator set one.
 *  It must be a token account that is never closed, so NOT the platform wallet's own associated account. Checked on chain once per ten minutes. */
let ref = { at: 0, key: null };
export async function referralAccount() {
  const v = String(process.env.EMBER_PRO_REFERRAL_TOKEN || '').trim(); if (!v || !isKey(v)) return null; if (Date.now() - ref.at < 600_000 && ref.v === v) return ref.key;
  let key = null; try { const info = await (await X.D.conn()).getAccountInfo(pk(v), 'confirmed'); const d = info?.data; /* a classic token account: the mint at 0, the state byte at 108 (1 = initialized) */ if (info && info.owner.equals(TOKEN_PROGRAM_ID) && d?.length === 165 && new PublicKey(d.subarray(0, 32)).equals(NATIVE_MINT) && d[108] === 1) key = pk(v); } catch { key = null; }
  ref = { at: Date.now(), key, v }; return key;
}
/** What selling `coinRaw` of the coin on its Pro pool pays right now: into the Wall's bids and whatever other liquidity stands under the price. */
export async function sellQuote({ pool, owner, coinRaw }) {
  const amount = big(coinRaw); if (amount <= 0n) throw bad('amount must be above zero'); if (amount > 18_446_744_073_709_551_615n) throw bad('amount is larger than any balance can be'); const referral = await referralAccount();
  let q; try { q = await X.quote({ pool, amountIn: amount, sell: true, swapper: owner && isKey(owner) ? owner : null, referral: Boolean(referral), maxTickArrays: 5 }); } catch (e) { if (Number(e?.code) === 6023 || /liquidity is zero/i.test(String(e?.message))) throw bad('nothing stands under the price on this pool right now'); throw e; }
  const left = big(q.quote.amountLeft.toString()); const out = big(q.quote.transferFeeExcludedOutAmount.toString()); const sold = amount - left;
  return { coinRaw: amount.toString(), soldRaw: sold.toString(), leftRaw: left.toString(), lamports: out.toString(), price: sold > 0n ? Number(out) / 1e9 / (Number(sold) / 10 ** DEC) : 0, tickAfter: Number(q.quote.nextTickId), full: left === 0n, _q: q, _referral: referral };
}
export async function sellPrepare({ pool, coinMint, owner, coinRaw, slippageBps = 100 }) {
  if (!isKey(owner)) throw bad('invalid wallet'); const q = await sellQuote({ pool, owner, coinRaw }); if (big(q.soldRaw) <= 0n) throw bad('nothing stands under the price on this pool right now');
  const sell = big(q.soldRaw); const quoted = sell === big(q.coinRaw) ? q : await sellQuote({ pool, owner, coinRaw: sell }); /* only what the pool can take: the rest stays in the wallet */
  const minOut = big(quoted.lamports) * BigInt(10_000 - Math.max(10, Math.min(1000, Math.round(Number(slippageBps) || 100)))) / 10_000n; if (minOut <= 0n) throw bad('too small to sell');
  const tx = await X.buildSwap({ pool, coinMint, user: owner, amountIn: sell, minOut, sell: true, quoted: quoted._q, referral: quoted._referral }); const f = await finish(tx, owner, { coinMint });
  return { transactions: [f.transaction], soldRaw: sell.toString(), lamports: quoted.lamports, minLamports: minOut.toString(), leftRaw: (big(q.coinRaw) - sell).toString() };
}
