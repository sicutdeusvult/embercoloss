// DLMM Pro modules, the holder's side (solana/pro-lp.mjs): the transactions a wallet signs to provide liquidity around the price, to collect
// what the Farm and the pool paid it, to take everything out again, and to sell into the Wall. Built by Ember, signed by the wallet alone,
// executed here by Meteora's real program (tests/helpers/pro-svm.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Transaction, Keypair, SystemProgram } from '@solana/web3.js';
import { createInitializeAccount3Instruction, TOKEN_PROGRAM_ID, ACCOUNT_SIZE } from '@solana/spl-token';
import { svmMissing, proWorld, NATIVE_MINT } from './helpers/pro-svm.mjs';

const missing = svmMissing(); const skip = missing ? `LiteSVM world not available: ${missing}` : false;
process.env.EMBER_DLMM_PRO = '1';
const LPM = await import('../solana/pro-lp.mjs'); const P = await import('../solana/pro.mjs'); const C = await import('../solana/pro-core.mjs');
const SOL = 1_000_000_000n; const big = v => BigInt(v ?? 0); const quiet = () => {};
/** What the wallet does with what Ember hands it: sign, send. Nothing else signs. Returns what each transaction did to the wallet's SOL. */
async function signAndSend(W, who, transactions) { const out = []; for (const b64 of transactions) { const tx = Transaction.from(Buffer.from(b64, 'base64')); assert.equal(tx.feePayer.toBase58(), who.publicKey.toBase58(), 'the wallet pays its own fee'); tx.partialSign(who); const bytes = tx.serialize(); assert.ok(bytes.length <= 1232, `${bytes.length} bytes`); const l0 = BigInt(W.B.lamports(who.publicKey)); const sig = await W.connection.sendRawTransaction(bytes, { skipPreflight: true }); out.push({ sig, bytes: bytes.length, lamports: BigInt(W.B.lamports(who.publicKey)) - l0 }); } return out; }
const round = (W, sh, mode, tick = W.tick) => P.runProRound(W.l, mode, { book: sh.book, persist: sh.persist, marketTick: tick, log: quiet });

test('🌾 a holder provides liquidity around the price, is paid by the Farm and the pool, and takes everything out again', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); P.credit(sh.book, 'farm', 2n * SOL); const r0 = await round(W, sh, 'farm'); assert.equal(r0.engines.farm.action, 'waiting', 'no day is streamed to nobody'); const pool = sh.book.pool;
  /* `marketTick`: the coin's price on its own market, which the HTTP layer reads from the chain for every quote and every new position */
  const a = { pool, coinMint: W.l.mint, owner: W.lp.publicKey.toBase58(), marketTick: W.tick }; const FIVE = 5n * SOL;
  // the quote: 5 SOL in a 10% range needs this much of the coin beside it
  const q = await LPM.lpQuote({ ...a, lamports: FIVE, widthPct: 10 }); assert.equal(q.widthPct, 10); assert.ok(q.lower < q.tick && q.tick < q.upper); assert.equal((q.upper - q.lower) % 100, 0); assert.ok(Math.abs(C.pctBetween(q.lower, q.tick) + 9.5) < 1.2 && Math.abs(C.pctBetween(q.upper, q.tick) - 10.5) < 1.2, `${C.pctBetween(q.lower, q.tick)} to ${C.pctBetween(q.upper, q.tick)}`);
  assert.ok(big(q.lamports) > FIVE * 99n / 100n && big(q.lamports) <= FIVE); const worthCoin = Number(q.coinRaw) / 1e6 * q.price; assert.ok(worthCoin > 3.5 && worthCoin < 7, `the coin beside 5 SOL is worth ${worthCoin} SOL`); assert.deepEqual(q.short, { lamports: '0', coinRaw: '0' });
  assert.equal(q.market.ok, true); assert.ok(Math.abs(q.market.offPct) < 1, `the pool's price is the market's (${q.market.offPct}%)`); assert.ok(Math.abs(q.market.price / C.solPerCoin(W.tick) - 1) < 1e-9);
  await assert.rejects(() => LPM.lpQuote({ ...a, lamports: 1000n }), /between/); await assert.rejects(() => LPM.lpQuote({ ...a, owner: 'nope', lamports: SOL }), /invalid wallet/);
  const poor = Keypair.generate(); W.B.fund(poor.publicKey, 5); const qp = await LPM.lpQuote({ ...a, owner: poor.publicKey.toBase58(), lamports: SOL }); assert.equal(qp.short.coinRaw, qp.coinRaw); await assert.rejects(() => LPM.lpPrepareOpen({ ...a, owner: poor.publicKey.toBase58(), lamports: SOL }), /short/);
  // THE PRICE OF A NEW POSITION. It is deposited at the pool's price. When the coin trades 5% higher on its own market (a pool lags a rise on
  // purpose), the next buyer would take the position's coins 5% too cheap: the quote says so and no transaction is built. The same the other way
  const lag = await LPM.lpQuote({ ...a, lamports: FIVE, marketTick: W.tick + 500 }); assert.equal(lag.market.ok, false); assert.ok(lag.market.offPct < -4.5 && lag.market.offPct > -5.5, `${lag.market.offPct}%`); assert.match(lag.market.why, /under the coin's market price/);
  await assert.rejects(() => LPM.lpPrepareOpen({ ...a, lamports: FIVE, marketTick: W.tick + 500 }), e => e.statusCode === 409 && /% under the coin's market price right now: a position opened here would sell its coins too cheap/.test(e.message));
  await assert.rejects(() => LPM.lpPrepareOpen({ ...a, lamports: FIVE, marketTick: W.tick - 500 }), e => e.statusCode === 409 && /% above the coin's market price right now: a position opened here would buy coins too dear/.test(e.message));
  for (const none of [null, undefined, NaN]) await assert.rejects(() => LPM.lpPrepareOpen({ ...a, lamports: FIVE, marketTick: none }), e => e.statusCode === 409 && /market price cannot be read/.test(e.message), 'no market price, no position');
  assert.deepEqual([0, 200, -200, 201, -201].map(d => LPM.lpPriceCheck(-78_300, -78_300 + d, 100).ok), [true, true, true, false, false], 'two usable ticks either way, and not one tick more');
  // open: built by Ember, signed by the NFT's mint already, completed by the wallet
  const c0 = W.coins(W.lp), l0 = BigInt(W.B.lamports(W.lp.publicKey)); const prep = await LPM.lpPrepareOpen({ ...a, lamports: FIVE, widthPct: 10 }); const sent = await signAndSend(W, W.lp, prep.transactions);
  assert.ok(c0 - W.coins(W.lp) > 0n && c0 - W.coins(W.lp) <= big(q.coinRaw) * 101n / 100n + 2n); const paid = l0 - BigInt(W.B.lamports(W.lp.publicKey)); assert.ok(paid > big(q.lamports) && paid < big(q.lamports) + 16_000_000n, `the SOL, the position's accounts and a fee: ${paid}`);
  let mine = await LPM.lpPositions(a); assert.equal(mine.positions.length, 1); let p = mine.positions[0]; assert.equal(p.position, prep.position); assert.equal(p.inRange, true); assert.equal(p.empty, false); assert.deepEqual([p.lower, p.upper], [q.lower, q.upper]); assert.ok(Math.abs(Number(p.lamports) - Number(q.lamports)) < 10 && Math.abs(Number(p.coinRaw) - Number(q.coinRaw)) < 10); assert.equal(mine.free, 1);
  assert.deepEqual((await LPM.lpPositions({ ...a, owner: poor.publicKey.toBase58() })).positions, [], 'another wallet sees none of it');
  // the keeper's next round finds liquidity around the price and funds a day for it: a first day, a small one
  const r1 = await round(W, sh, 'farm'); assert.equal(r1.engines.farm.action, 'funded'); assert.equal(r1.engines.farm.probe, true); const day = big(sh.book.farm.lamports); assert.ok(day >= C.PRO_POLICY.farm.minLamports && day <= C.PRO_POLICY.farm.probeLamports, `a day of ${day}`);
  // half a day on, with a trade through the range: the Farm's stream and the pool's fee are there to collect
  W.B.advance(43_200 + 200); await W.trade(W.trader, pool, { sell: false, amountIn: 20_000_000n }); mine = await LPM.lpPositions(a); p = mine.positions[0];
  assert.ok(big(p.rewardLamports) > day * 49n / 100n && big(p.rewardLamports) < day * 51n / 100n, `half of the day's ${day}: ${p.rewardLamports}`); assert.ok(big(p.feeLamports) > 50_000n, `0.5% of the trade, less Meteora's part: ${p.feeLamports}`); assert.equal(p.feeCoinRaw, '0');
  const cl = await LPM.lpPrepareClaim({ ...a, position: p.position }); assert.equal(cl.transactions.length, 1); const got = (await signAndSend(W, W.lp, cl.transactions))[0].lamports; assert.ok(got > big(p.rewardLamports) + big(p.feeLamports) - 100_000n && got < big(p.rewardLamports) + big(p.feeLamports) + 100_000n, `claimed ${got}`);
  assert.ok(Math.abs(Number(big(cl.lamports) - got)) < 60_000, 'and the page had said so before the signature'); mine = await LPM.lpPositions(a); assert.ok(big(mine.positions[0].rewardLamports) < 1_000_000n && big(mine.positions[0].feeLamports) === 0n);
  // nobody else can touch it, and the platform's own locked bedrock is not something this API closes
  await assert.rejects(() => LPM.lpPrepareClose({ ...a, owner: poor.publicKey.toBase58(), position: p.position }), e => e.statusCode === 403); await assert.rejects(() => LPM.lpPrepareClaim({ ...a, position: Keypair.generate().publicKey.toBase58() }), e => e.statusCode === 404);
  // out: the liquidity, what it earned since, and the SOL of the position's accounts
  W.B.advance(3600); const c1 = W.coins(W.lp); const out = await LPM.lpPrepareClose({ ...a, position: p.position }); const back = (await signAndSend(W, W.lp, out.transactions)).reduce((n, x) => n + x.lamports, 0n);
  assert.ok(back > FIVE + 13_000_000n, `5 SOL of liquidity (a little more: the buy left SOL in the range), an hour of the stream and the rent: ${back}`); assert.ok(W.coins(W.lp) > c1); assert.equal(out.transactions.length <= 2, true);
  mine = await LPM.lpPositions(a); assert.deepEqual(mine.positions, []); assert.equal(mine.free, 0, 'the slot is free again'); assert.equal(await W.X.readPosition(p.position), null, 'the position and its NFT are gone');
  // the wallet ends about where it started in the coin, and up in SOL by what it was paid
  assert.ok(BigInt(W.B.lamports(W.lp.publicKey)) > l0 + day * 50n / 100n, 'half a day of the Farm, in the wallet'); for (const s of sent) assert.ok(s.bytes <= 1232);
});

test('🧱 selling into the Wall from the coin page: the bid\'s price, the pool\'s fee, and Meteora\'s host fee to Ember when it is set up', { skip }, async t => {
  const W = await proWorld(); t.after(() => { W.cleanup(); delete process.env.EMBER_PRO_REFERRAL_TOKEN; }); const sh = W.shelf(); P.credit(sh.book, 'wall', 2n * SOL); await round(W, sh, 'wall'); const pool = sh.book.pool; const a = { pool, coinMint: W.l.mint, owner: W.lp.publicKey.toBase58() }; const top = sh.book.wall.top;
  // a small sale lands on the top rung: its price less the 0.5% fee
  let q = await LPM.sellQuote({ ...a, coinRaw: 100_000_000_000n }); assert.equal(q.full, true); assert.equal(q.leftRaw, '0'); const net = q.price / C.solPerCoin(top); assert.ok(net > 0.992 && net < 0.9951, `the top bid less the fee: ${net}`); assert.equal(q._q !== undefined, true);
  const l0 = BigInt(W.B.lamports(W.lp.publicKey)), c0 = W.coins(W.lp); const prep = await LPM.sellPrepare({ ...a, coinRaw: 100_000_000_000n }); assert.equal(prep.transactions.length, 1); assert.equal(prep.soldRaw, '100000000000'); const r = await signAndSend(W, W.lp, prep.transactions);
  assert.equal(c0 - W.coins(W.lp), 100_000_000_000n); assert.ok(r[0].lamports > big(prep.minLamports) - 50_000n && r[0].lamports <= big(prep.lamports), `${r[0].lamports} for a quote of ${prep.lamports}`); assert.equal(BigInt(W.B.lamports(W.lp.publicKey)) - l0, r[0].lamports);
  // more than the wall holds: only what it can take is sold, the rest stays in the wallet
  q = await LPM.sellQuote({ ...a, coinRaw: 90_000_000_000_000n }); assert.equal(q.full, false); assert.ok(big(q.leftRaw) > 0n && big(q.soldRaw) > 0n); const all = await LPM.sellPrepare({ ...a, coinRaw: 90_000_000_000_000n }); assert.equal(all.soldRaw, q.soldRaw); assert.equal(big(all.leftRaw), 90_000_000_000_000n - big(q.soldRaw));
  // the host fee: a wrapped-SOL account of Ember's that is never closed gets a fifth of Meteora's part of the fee
  const treasury = Keypair.generate(), acct = Keypair.generate(); W.B.fund(treasury.publicKey, 1); const mk = new Transaction().add(SystemProgram.createAccount({ fromPubkey: treasury.publicKey, newAccountPubkey: acct.publicKey, space: ACCOUNT_SIZE, lamports: await W.connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE), programId: TOKEN_PROGRAM_ID }), createInitializeAccount3Instruction(acct.publicKey, NATIVE_MINT, treasury.publicKey));
  mk.feePayer = treasury.publicKey; mk.recentBlockhash = W.B.svm.latestBlockhash(); mk.sign(treasury, acct); await W.connection.sendRawTransaction(mk.serialize(), { skipPreflight: true });
  process.env.EMBER_PRO_REFERRAL_TOKEN = acct.publicKey.toBase58(); assert.equal((await LPM.referralAccount()).toBase58(), acct.publicKey.toBase58()); const before = W.B.tokenOf(acct.publicKey).amount;
  const again = await LPM.sellPrepare({ ...a, coinRaw: 200_000_000_000n }); await signAndSend(W, W.lp, again.transactions); const host = W.B.tokenOf(acct.publicKey).amount - before; const fee = big(again.lamports) * 5n / 995n;
  assert.ok(host > 0n && host <= fee / 5n, `Ember's host fee: ${host} lamports of a ${fee} fee`);
  // nothing under the price: said, not sent
  const W2 = await W.newCoin({ symbol: 'BARE' }); const sh2 = W.shelf(); P.credit(sh2.book, 'bedrock', 30_000_000n); await P.runProRound(W2.l, 'bedrock', { book: sh2.book, persist: sh2.persist, marketTick: W.tick, log: quiet }); assert.ok(sh2.book.pool && sh2.book.pool !== pool, 'a pool and nothing in it');
  await assert.rejects(() => LPM.sellPrepare({ pool: sh2.book.pool, coinMint: W2.l.mint, owner: W.lp.publicKey.toBase58(), coinRaw: 1_000_000n }), e => e.statusCode === 400 && /nothing stands under the price/.test(e.message)); await assert.rejects(() => LPM.sellQuote({ pool, owner: a.owner, coinRaw: 0n }), /above zero/);
});
