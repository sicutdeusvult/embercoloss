#!/usr/bin/env node
// 📈 ui.331 · solana/agent-perps.mjs without a network: the RPC and the Jupiter quote are faked through `_deps` with accounts encoded by
// the program's own IDL coder, so the LIVE paths run here: the markets view (oracle marks, fees, borrow rates), a wallet's positions with
// Jupiter's PnL and liquidation formula and its waiting orders, and every transaction the plugin proposes (open, take profit / stop loss,
// close, collateral, cancel), decoded back and checked field by field: the right instruction, the right accounts, one signer, within a
// packet. The oracle fallback (the aggregated Doves feed first, the single one when the program refuses it) runs too.
//   node scripts/agent-perps-test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, Transaction, ComputeBudgetProgram } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, NATIVE_MINT } from '@solana/spl-token';
import BN from 'bn.js';
import * as P from '../solana/agent-perps.mjs';
import { JUP, positionPda, requestPda } from '../solana/perp-jupiter.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url); const idl = require('../solana/vendor/jupiter-perps-idl.json');

let step = 0; const ok = (c, m) => { assert.ok(c, m); console.log(`  ✅ ${++step}. ${m}`); };
const prog = P.program(); const coder = prog.coder; const PROGRAM = new PublicKey(JUP.programId);
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', WSOL = 'So11111111111111111111111111111111111111112';

// ---- zero values from the IDL, then the fields that matter
const typeOf = name => idl.types.find(t => t.name === name) || idl.accounts.find(a => a.name === name);
function zero(t) {
  if (typeof t === 'string') { if (t === 'publicKey') return PublicKey.default; if (t === 'bool') return false; if (t === 'string') return ''; if (/^[iu](8|16|32)$/.test(t)) return 0; if (/^[iu](64|128)$/.test(t)) return new BN(0); if (t === 'f64' || t === 'f32') return 0; throw new Error(`zero of ${t}`); }
  if (t.defined) { const d = typeOf(t.defined); if (!d) throw new Error(`no type ${t.defined}`); if (d.type.kind === 'enum') return { [d.type.variants[0].name[0].toLowerCase() + d.type.variants[0].name.slice(1)]: {} }; return Object.fromEntries(d.type.fields.map(f => [f.name, zero(f.type)])); }
  if (t.option) return null; if (t.vec) return []; if (t.array) return Array.from({ length: t.array[1] }, () => zero(t.array[0])); if (t.coption) return null;
  throw new Error(`zero of ${JSON.stringify(t)}`);
}
const account = (name, over = {}) => { const base = zero({ defined: name }); const isEnum = v => v && typeof v === 'object' && Object.keys(v).length === 1 && typeof Object.values(v)[0] === 'object' && Object.values(v)[0] !== null && Object.keys(Object.values(v)[0]).length === 0; const merge = (a, b) => { for (const [k, v] of Object.entries(b)) a[k] = v && typeof v === 'object' && !(v instanceof BN) && !(v instanceof PublicKey) && !Array.isArray(v) && !isEnum(v) ? merge(a[k] || {}, v) : v; return a; }; return merge(base, over); };
const anchorMod = require('@coral-xyz/anchor'); const BorshAccountsCoder = (anchorMod.default || anchorMod).BorshAccountsCoder;
/* Anchor's own encoder allots 1,000 bytes; a custody is larger, so the layout is encoded into a roomier buffer with the same discriminator. */
const encode = async (name, obj) => { const layout = coder.accounts.accountLayouts.get(name); const buf = Buffer.alloc(16_384); const len = layout.encode(obj, buf); return { data: Buffer.concat([BorshAccountsCoder.accountDiscriminator(name), buf.subarray(0, len)]), owner: PROGRAM, lamports: 1e7, executable: false }; };
const usd6 = v => new BN(Math.round(v * 1e6));
const custody = (name, { mark, decimals, owned, locked, dbps = 100, impactScalar = 1_000_000_000, increase = 6, decrease = 6, maxLev = 5_000_000 }) => account('custody', {
  pool: new PublicKey(JUP.pool), mint: new PublicKey(JUP.mint[name]), decimals, isStable: name === 'USDC', oracle: { oracleAccount: Keypair.generate().publicKey, maxPriceAgeSec: 60 },
  pricing: { tradeImpactFeeScalar: usd6(impactScalar), maxLeverage: new BN(maxLev), maxGlobalLongSizes: usd6(1e8), maxGlobalShortSizes: usd6(1e8) },
  assets: { owned: new BN(Math.round(owned * 10 ** decimals)), locked: new BN(Math.round(locked * 10 ** decimals)) }, fundingRateState: { cumulativeInterestRate: new BN('4000200000'), lastUpdate: new BN(NOW - 3600), hourlyFundingDbps: new BN(dbps) },
  increasePositionBps: new BN(increase), decreasePositionBps: new BN(decrease), maxPositionSizeUsd: usd6(50_000_000), dovesOracle: Keypair.generate().publicKey, dovesAgOracle: Keypair.generate().publicKey, debt: new BN(0), borrowLendInterestsAccured: new BN(0), _mark: mark });
const NOW = 1_800_000_000; P._deps.now = () => NOW;
const C = { SOL: custody('SOL', { mark: 212.4, decimals: 9, owned: 100_000, locked: 40_000 }), ETH: custody('ETH', { mark: 3851.2, decimals: 8, owned: 5_000, locked: 1_000 }), BTC: custody('BTC', { mark: 102_340, decimals: 8, owned: 300, locked: 100 }), USDC: custody('USDC', { mark: 1, decimals: 6, owned: 50_000_000, locked: 20_000_000, dbps: 60 }) };
const DISC = name => createHash('sha256').update(`account:${name}`).digest().subarray(0, 8);
const agFeed = (usd) => { const b = Buffer.alloc(201); DISC('AgPriceFeed').copy(b, 0); b.writeBigUInt64LE(BigInt(Math.round(usd * 1e8)), 168); b.writeInt8(-8, 176); b.writeBigInt64LE(BigInt(NOW - 2), 177); return { data: b, owner: new PublicKey('DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e'), lamports: 1e6, executable: false }; };
const singleFeed = (usd) => { const b = Buffer.alloc(91); DISC('PriceFeed').copy(b, 0); b.writeBigUInt64LE(BigInt(Math.round(usd * 1e6)), 73); b.writeInt8(-6, 81); b.writeBigInt64LE(BigInt(NOW - 3), 82); return { data: b, owner: new PublicKey('DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e'), lamports: 1e6, executable: false }; };

const owner = Keypair.generate().publicKey; const OWNER = owner.toBase58(); const stranger = Keypair.generate().publicKey.toBase58();
const pdLong = positionPda(owner, 'SOL', 'long'), pdShort = positionPda(owner, 'ETH', 'short'), pdBtc = positionPda(owner, 'BTC', 'long');
const position = (pd, { side, size, collateral, entry }) => account('position', { owner, pool: new PublicKey(JUP.pool), custody: pd.custody, collateralCustody: pd.collateralCustody, openTime: new BN(NOW - 7200), updateTime: new BN(NOW - 7200), side: { [side]: {} }, price: usd6(entry), sizeUsd: usd6(size), collateralUsd: usd6(collateral), realisedPnlUsd: new BN(0), cumulativeInterestSnapshot: new BN('4000000000'), lockedAmount: new BN(0), bump: 255 });
const tpReq = requestPda(pdLong.position, 'decrease', new BN(4242)); const pendingReq = requestPda(pdBtc.position, 'increase', new BN(99));
const request = (pd, req, over) => account('positionRequest', { owner, pool: new PublicKey(JUP.pool), custody: pd.custody, position: pd.position, openTime: new BN(NOW - 1800), updateTime: new BN(NOW - 1800), executed: false, counter: req.counter, bump: 254, ...over });
const REQUESTS = new Map([
  [tpReq.positionRequest.toBase58(), request(pdLong, tpReq, { mint: new PublicKey(USDC), requestChange: { decrease: {} }, requestType: { trigger: {} }, side: { long: {} }, triggerPrice: usd6(240), triggerAboveThreshold: true, entirePosition: true, sizeUsdDelta: new BN(0) })],
  [pendingReq.positionRequest.toBase58(), request(pdBtc, pendingReq, { mint: NATIVE_MINT, requestChange: { increase: {} }, requestType: { market: {} }, side: { long: {} }, sizeUsdDelta: usd6(1000), collateralDelta: new BN(2e9), priceSlippage: usd6(103_000) })],
]);
const ACCOUNTS = new Map(); const put = (k, v) => ACCOUNTS.set(k.toBase58 ? k.toBase58() : k, v);
for (const k of ['SOL', 'ETH', 'BTC', 'USDC']) { put(JUP.custody[k], await encode('custody', C[k])); put(C[k].dovesAgOracle, agFeed(C[k]._mark)); put(C[k].dovesOracle, singleFeed(C[k]._mark * 0.999)); }
put(pdLong.position, await encode('position', position(pdLong, { side: 'long', size: 500, collateral: 100, entry: 200 })));
put(pdShort.position, await encode('position', position(pdShort, { side: 'short', size: 2000, collateral: 400, entry: 4000 })));
for (const [k, v] of REQUESTS) put(k, await encode('positionRequest', v));
const sims = []; let failFirstOracle = false;
P._deps.conn = async () => ({
  getMultipleAccountsInfo: async keys => keys.map(k => ACCOUNTS.get(k.toBase58()) || null),
  getAccountInfo: async k => ACCOUNTS.get(k.toBase58()) || null,
  getProgramAccounts: async (pid, cfg) => { assert.equal(pid.toBase58(), JUP.programId); const want = cfg.filters[0].memcmp.bytes; return [...REQUESTS.entries()].filter(([, v]) => v.owner.toBase58() === want).map(([k]) => ({ pubkey: new PublicKey(k), account: ACCOUNTS.get(k) })); },
  simulateTransaction: async (vtx) => { const keys = vtx.message.staticAccountKeys.map(k => k.toBase58()); sims.push(keys); if (failFirstOracle && keys.includes(C.SOL.dovesAgOracle.toBase58())) return { value: { err: { InstructionError: [3, { Custom: 6031 }] }, logs: ['Program log: AnchorError occurred. Error Code: InvalidOracleAccount. Error Number: 6031. Error Message: Invalid oracle account.'], unitsConsumed: 0 } }; return { value: { err: null, logs: [], unitsConsumed: 123_456 } }; },
});
const quotes = []; P._deps.quote = async args => { quotes.push(args); return { amountOut: '1000000', minimumAmountOut: '990000', priceImpactPct: 0.01, route: ['Orca'] }; };
const sizes = []; const decodeTx = b64 => { const bytes = Buffer.from(b64, 'base64'); assert.equal(bytes[0], 1, 'one signature slot'); assert.ok(bytes.length <= 1232, `${bytes.length} bytes fits a packet`); sizes.push(bytes.length); return Transaction.from(bytes); };
const ixsOf = tx => tx.instructions.filter(ix => ix.programId.equals(PROGRAM)).map(ix => ({ ix, ...coder.instruction.decode(ix.data) }));
const nameOf = (ixName, i) => idl.instructions.find(x => x.name === ixName).accounts[i].name; const acct = (d, name) => d.ix.keys[idl.instructions.find(x => x.name === d.name).accounts.findIndex(a => a.name === name)].pubkey;

// ---- the markets
const mk = await P.perpMarketsView();
ok(mk.markets.length === 3 && mk.markets[0].symbol === 'SOL' && mk.markets[0].markUsd === 212.4 && mk.markets[2].markUsd === 102340, `markets: ${mk.markets.map(m => `${m.symbol} ${m.markUsd}`).join(', ')} from the aggregated Doves feeds`);
ok(mk.markets[0].openFeeBps === 6 && mk.markets[0].closeFeeBps === 6 && mk.markets[0].availableLongUsd === Math.round(60_000 * 212.4) && mk.markets[0].availableShortUsd === 30_000_000, `fees and liquidity from the custodies: 6 bps, $${mk.markets[0].availableLongUsd.toLocaleString('en-US')} long, $${mk.markets[0].availableShortUsd.toLocaleString('en-US')} short`);
ok(mk.markets[0].borrowRateHourlyPct.long === 0.04 && mk.markets[0].borrowRateHourlyPct.short === 0.024, `borrow rates: linear on utilisation (SOL 40% × 100 dbps = ${mk.markets[0].borrowRateHourlyPct.long}%/h, USDC ${mk.markets[0].borrowRateHourlyPct.short}%/h)`);
const f = P.tradeFee(1000, C.SOL, 'open'); ok(f.usd === 0.7 && f.baseBps === 6 && f.impactBps === 1 && P.tradeFee(2_000_000, C.SOL, 'open').impactBps === 20, `the fee of a $1,000 open is $${f.usd} (6 bps base, the impact rounded up to 1 bps as the program does); $2M pays 20 bps of impact on a $1B scalar`);

// ---- the positions
const pv = await P.perpPositionsView(OWNER);
ok(pv.positions.length === 2 && pv.positions[0].market === 'SOL' && pv.positions[0].side === 'long' && pv.positions[1].market === 'ETH' && pv.positions[1].side === 'short', `positions: ${pv.positions.map(p => `${p.side} ${p.market}`).join(', ')}`);
const L = pv.positions[0]; ok(L.sizeUsd === 500 && L.collateralUsd === 100 && L.leverage === 5 && L.entryUsd === 200 && L.markUsd === 212.4 && L.pnlUsd === 31 && L.pnlPct === 31, `SOL long: $500 at 5x from $200, mark $212.4, PnL +$31 (+31%)`);
const S = pv.positions[1]; ok(S.pnlUsd === 74.4 && S.leverage === 5, `ETH short: $2,000 from $4,000, mark $3,851.2, PnL +$74.4`);
// the liquidation formula by hand: maxLoss = size/500x + close fee + borrow fee; borrow = (cumulative − snapshot) × size / 1e9 with the hour since lastUpdate accrued
const rate = P.hourlyBorrowRate(C.SOL); const cum = C.SOL.fundingRateState.cumulativeInterestRate.add(rate); /* one hour accrued since lastUpdate */ const borrow = cum.sub(new BN('4000000000')).mul(usd6(500)).div(new BN(1e9));
const maxLoss = usd6(500).mul(new BN(10_000)).div(new BN(5_000_000)).add(usd6(500).muln(7).divn(10_000)).add(borrow); /* 6 bps base + 1 bps impact */ const diff = maxLoss.sub(usd6(100)).abs().mul(usd6(200)).div(usd6(500)); const liq = usd6(200).sub(diff);
ok(L.liquidationUsd === Math.round(Number(liq) / 1e6 * 1e4) / 1e4 && L.liquidationUsd > 160 && L.liquidationUsd < 162, `liquidation price $${L.liquidationUsd}: Jupiter's formula with the fees (borrow $${L.borrowFeeUsd}, close $${L.closeFeeUsd})`);
ok(L.orders.length === 1 && L.orders[0].kind === 'take_profit' && L.orders[0].triggerUsd === 240 && L.takeProfit === 240 && L.stopLoss === null && L.orders[0].request === tpReq.positionRequest.toBase58(), `the long carries its take profit at $240 (request ${L.orders[0].request.slice(0, 6)}…)`);
ok(pv.pending.length === 1 && pv.pending[0].market === 'BTC' && pv.pending[0].side === 'long' && /waiting for the keeper/.test(pv.pending[0].kind) && pv.pending[0].sizeUsd === 1000, `a market request without a position yet is listed under pending: ${pv.pending[0].kind} on BTC`);
await assert.rejects(P.perpPositionsView('nope'), /wallet/); ok(true, 'a bad wallet is refused in words');

// ---- open: SOL long paid in SOL
const o = await P.preparePerpOpen({ sender: OWNER, market: 'sol', side: 'long', collateral: '0.5', payWith: 'SOL', leverage: 3 });
let tx = decodeTx(o.transactionBase64); let d = ixsOf(tx);
ok(tx.instructions.length === 7 && tx.instructions[0].programId.equals(ComputeBudgetProgram.programId) && tx.instructions[2].programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) && tx.instructions[6].programId.equals(TOKEN_PROGRAM_ID), 'open paid in SOL: compute budget, wrap (create ATA, transfer, sync), the request, unwrap');
ok(d.length === 1 && d[0].name === 'createIncreasePositionMarketRequest' && d[0].data.params.sizeUsdDelta.toString() === String(Math.round(0.5 * 212.4 * 3 * 1e6)) && d[0].data.params.collateralTokenDelta.toString() === '500000000' && d[0].data.params.side.long && d[0].data.params.jupiterMinimumOut === null && d[0].data.params.priceSlippage.toString() === String(Math.round(212.4 * 1.01 * 1e6)), `createIncreasePositionMarketRequest: size $${o.sizeUsd} (0.5 SOL × 3x), 0.5 SOL of collateral, no swap, ceiling ${o.priceSlippageBps} bps over the mark`);
ok(acct(d[0], 'fundingAccount').equals(getAssociatedTokenAddressSync(NATIVE_MINT, owner)) && acct(d[0], 'position').equals(pdLong.position) && acct(d[0], 'custody').equals(pdLong.custody) && acct(d[0], 'collateralCustody').equals(pdLong.custody) && acct(d[0], 'inputMint').equals(NATIVE_MINT) && acct(d[0], 'positionRequest').toBase58() === o.request && acct(d[0], 'positionRequestAta').equals(getAssociatedTokenAddressSync(NATIVE_MINT, new PublicKey(o.request), true)) && tx.feePayer.equals(owner), 'the accounts: the wallet\'s wSOL account funds it, the SOL long PDA, the SOL custody twice, the request and its token account');
ok(o.fee.openUsd === 0.22 && o.estimatedLiquidationUsd > 140 && o.estimatedLiquidationUsd < 145 && o.simulated === true && o.next.tool === 'ember_perp_positions' && o.next.ifStillPending.tool === 'ember_perp_cancel' && o.next.ifStillPending.args.request === o.request && o.next.then === null, `the answer: fee $${o.fee.openUsd}, liquidation about $${o.estimatedLiquidationUsd}, simulated, then read the position (cancel ${o.request.slice(0, 6)}… if it never fills)`);
const o2 = await P.preparePerpOpen({ sender: OWNER, market: 'ETH', side: 'long', collateral: '100', payWith: 'USDC', leverage: 10, takeProfit: 4200, stopLoss: 3700 });
tx = decodeTx(o2.transactionBase64); d = ixsOf(tx);
ok(tx.instructions.length === 3 && d[0].data.params.jupiterMinimumOut.toString() === '990000' && quotes.at(-1).inputMint === USDC && quotes.at(-1).outputMint === JUP.mint.ETH && quotes.at(-1).amountIn === '100000000' && acct(d[0], 'collateralCustody').toBase58() === JUP.custody.ETH && o2.swap.minimumOut === '0.0099', 'an ETH long paid in USDC: no wrapping, a Jupiter quote USDC → wETH sets jupiterMinimumOut, the keeper swaps');
ok(o2.next.then?.tool === 'ember_perp_tpsl' && o2.next.then.args.take_profit === 4200 && o2.next.then.args.stop_loss === 3700 && o2.sizeUsd === 1000, 'take profit and stop loss given at the open come back as the next call, once the position is filled');
const o3 = await P.preparePerpOpen({ sender: OWNER, market: 'BTC', side: 'short', collateral: '25', payWith: 'USDC', leverage: 4 });
d = ixsOf(decodeTx(o3.transactionBase64)); ok(d[0].data.params.side.short && d[0].data.params.jupiterMinimumOut === null && acct(d[0], 'collateralCustody').toBase58() === JUP.custody.USDC && d[0].data.params.priceSlippage.toString() === String(Math.round(102_340 * 0.99 * 1e6)) && o3.collateralToken === 'USDC', 'a BTC short paid in USDC: USDC is the collateral, no swap, a floor 1% under the mark');
const o4 = await P.preparePerpOpen({ sender: OWNER, market: 'SOL', side: 'short', collateral: '1', payWith: 'SOL', leverage: 2 }); ok(quotes.at(-1).inputMint === WSOL && quotes.at(-1).outputMint === USDC && ixsOf(decodeTx(o4.transactionBase64))[0].data.params.jupiterMinimumOut.toString() === '990000', 'a SOL short paid in SOL: the keeper swaps SOL to USDC with the quoted minimum');
await assert.rejects(P.preparePerpOpen({ sender: OWNER, market: 'SOL', side: 'long', collateral: '0.01', payWith: 'SOL' }), /at least \$10/); await assert.rejects(P.preparePerpOpen({ sender: OWNER, market: 'SOL', side: 'long', collateral: '1', leverage: 500 }), /leverage/); await assert.rejects(P.preparePerpOpen({ sender: OWNER, market: 'JUP', side: 'long', collateral: '1' }), /Beta markets/); await assert.rejects(P.preparePerpOpen({ sender: 'nope', market: 'SOL', side: 'long', collateral: '1' }), /sender/); await assert.rejects(P.preparePerpOpen({ sender: OWNER, market: 'SOL', side: 'long', collateral: '1', takeProfit: 150 }), /wrong side/);
ok(true, 'refused in words: $2 of collateral, 500x, a Beta market, a bad sender, a take profit under the mark on a long');
const big = await P.preparePerpOpen({ sender: OWNER, market: 'SOL', side: 'long', collateral: '1', leverage: 50 }); ok(big.warnings.some(w => /50x/.test(w)), `high leverage carries a warning: ${big.warnings[0]}`);

// ---- take profit / stop loss
const t = await P.preparePerpTpsl({ sender: OWNER, market: 'SOL', side: 'long', takeProfit: 250, stopLoss: 180 });
tx = decodeTx(t.transactionBase64); d = ixsOf(tx);
ok(d.length === 3 && d[0].name === 'closePositionRequest' && d[1].name === 'createDecreasePositionRequest2' && d[2].name === 'createDecreasePositionRequest2', 'tpsl: the existing take profit is cancelled, two trigger requests are created, in one transaction');
const tp = d[1].data.params, sl = d[2].data.params;
ok(tp.requestType.trigger && tp.triggerPrice.toString() === '250000000' && tp.triggerAboveThreshold === true && tp.entirePosition === true && tp.sizeUsdDelta.isZero() && tp.priceSlippage === null && sl.triggerPrice.toString() === '180000000' && sl.triggerAboveThreshold === false, 'a long: the take profit triggers at or above $250, the stop loss at or below $180, both close the whole position');
ok(acct(d[1], 'custodyDovesPriceAccount').equals(C.SOL.dovesAgOracle) && acct(d[1], 'custodyPythnetPriceAccount').equals(C.SOL.oracle.oracleAccount) && acct(d[1], 'desiredMint').toBase58() === USDC && acct(d[1], 'receivingAccount').equals(getAssociatedTokenAddressSync(new PublicKey(USDC), owner, true)) && acct(d[0], 'positionRequest').equals(tpReq.positionRequest), 'the oracle accounts come from the custody (aggregated Doves, pythnet); proceeds in USDC; the old order\'s address is the one cancelled');
ok(t.orders.length === 2 && t.orders[0].kind === 'take_profit' && t.orders[0].estimatedPnlUsd === 125 && t.orders[1].kind === 'stop_loss' && t.orders[1].estimatedPnlUsd === -50 && t.replaced[0] === tpReq.positionRequest.toBase58() && t.oracle === C.SOL.dovesAgOracle.toBase58(), `the answer: +$125 at the take profit, -$50 at the stop, one order replaced, oracle ${t.oracle.slice(0, 6)}…`);
failFirstOracle = true; const t2 = await P.preparePerpTpsl({ sender: OWNER, market: 'SOL', side: 'long', stopLoss: 185, replace: false }); failFirstOracle = false;
d = ixsOf(decodeTx(t2.transactionBase64)); ok(d.length === 1 && acct(d[0], 'custodyDovesPriceAccount').equals(C.SOL.dovesOracle) && t2.oracle === C.SOL.dovesOracle.toBase58() && d[0].data.params.triggerAboveThreshold === false, 'when the program refuses the aggregated feed in simulation, the single Doves feed is used instead; replace false leaves the old orders');
const t3 = await P.preparePerpTpsl({ sender: OWNER, market: 'ETH', side: 'short', takeProfit: 3500, stopLoss: 4100, sizePct: 50 }); d = ixsOf(decodeTx(t3.transactionBase64));
ok(d[0].data.params.triggerAboveThreshold === false && d[1].data.params.triggerAboveThreshold === true && d[0].data.params.entirePosition === false && d[0].data.params.sizeUsdDelta.toString() === '1000000000', 'a short: the take profit triggers at or below, the stop at or above; 50% closes $1,000 of the $2,000');
await assert.rejects(P.preparePerpTpsl({ sender: OWNER, market: 'SOL', side: 'long', stopLoss: 150 }), /liquidation price/); await assert.rejects(P.preparePerpTpsl({ sender: OWNER, market: 'SOL', side: 'long', takeProfit: 200 }), /above the mark/); await assert.rejects(P.preparePerpTpsl({ sender: OWNER, market: 'BTC', side: 'long', takeProfit: 120000 }), /no open long on BTC/); await assert.rejects(P.preparePerpTpsl({ sender: OWNER, market: 'SOL', side: 'long' }), /take_profit, stop_loss/);
ok(true, 'refused in words: a stop under the liquidation price, a take profit under the mark, no position, no level');

// ---- close
const c1 = await P.preparePerpClose({ sender: OWNER, market: 'SOL', side: 'long' }); tx = decodeTx(c1.transactionBase64); d = ixsOf(tx); let p = d[0].data.params;
ok(d[0].name === 'createDecreasePositionMarketRequest' && p.entirePosition === true && p.sizeUsdDelta.isZero() && p.collateralUsdDelta.isZero() && acct(d[0], 'desiredMint').toBase58() === USDC && p.jupiterMinimumOut && Number(p.jupiterMinimumOut.toString()) === Math.floor(130.35 * (1 - (0.01 * 5 + 0.015)) * 1e6) && p.priceSlippage.toString() === String(Math.round(212.4 * 0.99 * 1e6)), `close all: the whole position, paid in USDC with a floor of ${c1.minimumOut} USDC (expected $${c1.expectedUsd} less 1% × 5x of slippage and the pool's 1.5%), price floor 1% under the mark`);
ok(c1.closes === 'the whole position' && c1.pnlUsd === 31 && c1.fee.closeUsd === 0.35 && c1.warnings.some(w => /swapped to USDC/.test(w)), 'the answer says what comes back and warns that the collateral is swapped inside the pool');
const c2 = await P.preparePerpClose({ sender: OWNER, market: 'SOL', side: 'long', pct: 50, receive: 'asset' }); d = ixsOf(decodeTx(c2.transactionBase64)); p = d[0].data.params;
ok(p.entirePosition === false && p.sizeUsdDelta.toString() === '250000000' && p.collateralUsdDelta.toString() === '50000000' && p.jupiterMinimumOut === null && acct(d[0], 'desiredMint').equals(NATIVE_MINT) && c2.warnings.some(w => /wrapped SOL/.test(w)), 'close half, keeping SOL: $250 of size and $50 of collateral, no swap, the wrapped-SOL note');
const c3 = await P.preparePerpClose({ sender: OWNER, market: 'ETH', side: 'short', sizeUsd: 500 }); d = ixsOf(decodeTx(c3.transactionBase64)); p = d[0].data.params;
ok(p.sizeUsdDelta.toString() === '500000000' && p.collateralUsdDelta.toString() === '100000000' && p.jupiterMinimumOut === null && p.priceSlippage.toString() === String(Math.round(3851.2 * 1.01 * 1e6)), 'a short closed by size: $500 of $2,000 with its quarter of the collateral, USDC straight back, a ceiling 1% over the mark');
await assert.rejects(P.preparePerpClose({ sender: OWNER, market: 'BTC', side: 'short' }), /no open short/); ok(true, 'closing what is not open is refused in words');

// ---- collateral
const a1 = await P.preparePerpCollateral({ sender: OWNER, market: 'SOL', side: 'long', add: '0.1', payWith: 'SOL' }); tx = decodeTx(a1.transactionBase64); d = ixsOf(tx); p = d[0].data.params;
ok(d[0].name === 'createIncreasePositionMarketRequest' && p.sizeUsdDelta.isZero() && p.collateralTokenDelta.toString() === '100000000' && tx.instructions.length === 7 && a1.leverage.before === 5 && a1.leverage.after === Math.round(500 / 121.24 * 100) / 100, `add 0.1 SOL of collateral: an increase with no size, leverage ${a1.leverage.before}x → ${a1.leverage.after}x`);
const r1 = await P.preparePerpCollateral({ sender: OWNER, market: 'SOL', side: 'long', remove: 40 }); d = ixsOf(decodeTx(r1.transactionBase64)); p = d[0].data.params;
ok(d[0].name === 'createDecreasePositionMarketRequest' && p.collateralUsdDelta.toString() === '40000000' && p.sizeUsdDelta.isZero() && p.entirePosition === false && acct(d[0], 'desiredMint').equals(NATIVE_MINT) && p.jupiterMinimumOut === null && r1.leverage.after === 8.33, 'withdraw $40: a decrease of collateral only, back in the collateral token (SOL), leverage 8.33x after');
const r2 = await P.preparePerpCollateral({ sender: OWNER, market: 'SOL', side: 'long', remove: 20, receive: 'USDC' }); d = ixsOf(decodeTx(r2.transactionBase64)); ok(acct(d[0], 'desiredMint').toBase58() === USDC && d[0].data.params.jupiterMinimumOut && Number(d[0].data.params.jupiterMinimumOut.toString()) > 19e6, 'withdraw to USDC: the keeper swaps, with a floor');
await assert.rejects(P.preparePerpCollateral({ sender: OWNER, market: 'SOL', side: 'long', remove: 95 }), /keep at least/); await assert.rejects(P.preparePerpCollateral({ sender: OWNER, market: 'SOL', side: 'long' }), /add .* or remove/); ok(true, 'refused in words: a withdrawal that leaves too little, no amount');

// ---- cancel
const x1 = await P.preparePerpCancel({ sender: OWNER, request: tpReq.positionRequest.toBase58() }); tx = decodeTx(x1.transactionBase64); d = ixsOf(tx);
ok(d[0].name === 'closePositionRequest' && acct(d[0], 'ownerAta').equals(getAssociatedTokenAddressSync(new PublicKey(USDC), owner, true)) && acct(d[0], 'position').equals(pdLong.position) && acct(d[0], 'keeper').equals(PROGRAM) && x1.cancels.kind === 'take_profit' && x1.cancels.triggerUsd === 240, 'cancel the take profit: closePositionRequest by the owner (no keeper), the USDC account named for the refund');
const x2 = await P.preparePerpCancel({ sender: OWNER, request: pendingReq.positionRequest.toBase58() }); tx = decodeTx(x2.transactionBase64); d = ixsOf(tx);
ok(acct(d[0], 'ownerAta').equals(PROGRAM) && tx.instructions.length === 3 && /waiting for the keeper/.test(x2.cancels.kind), 'cancel a waiting SOL request: no owner token account (SOL comes back as lamports), nothing to create');
await assert.rejects(P.preparePerpCancel({ sender: stranger, request: tpReq.positionRequest.toBase58() }), /another wallet/); await assert.rejects(P.preparePerpCancel({ sender: OWNER, request: Keypair.generate().publicKey.toBase58() }), /no longer on chain/); ok(true, 'refused in words: another wallet\'s request, a request that is gone');

// ---- a failing simulation is the program's words, not a signed surprise
P._deps.conn = async () => ({ getMultipleAccountsInfo: async keys => keys.map(k => ACCOUNTS.get(k.toBase58()) || null), getAccountInfo: async k => ACCOUNTS.get(k.toBase58()) || null, getProgramAccounts: async () => [], simulateTransaction: async () => ({ value: { err: { InstructionError: [5, { Custom: 6007 }] }, logs: ['Program log: AnchorError occurred. Error Code: MaxLeverage. Error Number: 6007. Error Message: Max leverage exceeded.'], unitsConsumed: 0 } }) });
P._resetCache(); await assert.rejects(P.preparePerpOpen({ sender: OWNER, market: 'SOL', side: 'long', collateral: '0.5', leverage: 3 }), /Jupiter would refuse this transaction: Max leverage exceeded/); ok(true, 'a transaction the program would refuse is answered with the program\'s own error before anyone signs');

// ---- the demo
const dm = P.demoPerpMarkets(), dp = P.demoPerpPositions(OWNER), dop = P.demoPerpOpen({ sender: OWNER, market: 'SOL', side: 'long', collateral: '0.5', leverage: 3, takeProfit: 250 }), dt = P.demoPerpTpsl({ sender: OWNER, market: 'SOL', side: 'long', takeProfit: 250, stopLoss: 180 }), dc = P.demoPerpClose({ sender: OWNER, market: 'SOL', side: 'long', pct: 50 }), dcol = P.demoPerpCollateral({ sender: OWNER, market: 'SOL', side: 'long', add: '0.1' }), dx = P.demoPerpCancel({ sender: OWNER, request: dp.positions[0].orders[0].request });
ok(dm.markets.length === 3 && dm.demo && dp.positions.length === 1 && dp.positions[0].takeProfit === 240 && dop.demo && dop.next.then.tool === 'ember_perp_tpsl' && dt.orders.length === 2 && dc.closes === '50% of the position' && dcol.action === 'add_collateral' && dx.action === 'cancel', 'the demo answers every tool with the same shapes, memo transactions');
for (const r of [dop, dt, dc, dcol, dx]) decodeTx(r.transactionBase64); ok(true, 'every demo transaction is one signer and fits a packet');
console.log(`\nagent-perps: ${step} checks passed · transactions of ${Math.min(...sizes)} to ${Math.max(...sizes)} bytes (1,232 is the packet)`);
