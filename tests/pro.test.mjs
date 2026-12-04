// DLMM Pro modules, the engine (solana/pro.mjs) against Meteora's REAL program: every transaction in these tests is executed by dlmm-pro 0.1.0,
// the binary Meteora's SDK repository ships for its own tests, inside LiteSVM (tests/helpers/pro-svm.mjs). What is proved here is what a mock cannot prove: that the
// program ACCEPTS what the engine builds, that a wall really buys and its SOL really comes back, that locked liquidity really cannot leave,
// that a reward day really pays whoever is in range, and that the engine's books match the chain to the lamport.
//
// What it cannot prove: anything about mainnet's own state (fees a validator charges, a launch pool somebody already created for a real coin).
// `npm run pro:spike` is for that. Skipped where LiteSVM or the program binary is missing: `npm run pro:fixture` fetches both.
import test from 'node:test';
import assert from 'node:assert/strict';
import { svmMissing, proWorld, lpIn, lpOut, lpReward, Keypair, PublicKey, Transaction, LAMPORTS_PER_SOL, NATIVE_MINT, BN, getAssociatedTokenAddressSync } from './helpers/pro-svm.mjs';

const missing = svmMissing(); const skip = missing ? `LiteSVM world not available: ${missing}` : false;
process.env.EMBER_DLMM_PRO = '1';
const P = await import('../solana/pro.mjs'); const C = await import('../solana/pro-core.mjs');
const SOL = 1_000_000_000n; const quiet = () => {}; const big = v => BigInt(v ?? 0);
const lamportsInRungs = wall => wall.ticks.reduce((a, t) => a + big(t.lamports), 0n);
const X_RENT = n => 8_459_000n + 1_503_400n * BigInt(n); /* what an order of n bids holds beyond its bids, as measured (solana/dlmmpro.mjs) */
const round = (W, sh, mode, extra = {}) => P.runProRound(extra.l || W.l, mode, { book: sh.book, persist: sh.persist, marketTick: extra.tick ?? W.tick, log: extra.log || quiet, only: extra.only || null });
/** A BID NEVER MOVES UP, said exactly: above every price level, a wall holds no more SOL than it held there before plus the money that is new.
 *  (Money may stand lower than it did: merged downward, or moved down to the pool's own price. Never higher.) */
const assertNeverUp = (before, after, fresh, label = '') => { const sumAbove = (list, id) => list.filter(t => t.id > id).reduce((a, t) => a + big(t.lamports), 0n); for (const id of new Set([...before, ...after].flatMap(t => [t.id, t.id - 1]))) assert.ok(sumAbove(after, id) <= sumAbove(before, id) + big(fresh), `${label} above tick ${id}: ${sumAbove(after, id)} stands where ${sumAbove(before, id)} stood and ${fresh} is new`); };
/** Every legacy transaction the engine sent fits what PayBox and every wallet carry, priority fee included. */
const assertSizes = W => { for (const s of W.B.sent) assert.ok(s.bytes <= 1232, `a ${s.bytes}-byte transaction was sent`); };
/** The wallet (lamports plus wrapped SOL) changed by exactly what left the coin's budgets, and the book explains every lamport of it. */
const assertBooks = (W, book, w0, credited, label = '') => { assert.equal(w0 - W.worth(), credited - C.budgetOf(book), `${label} what left the wallet is what left the budgets`); assert.equal(C.audit(book), 0n, `${label} the book explains every lamport`); };

test('🧱 the wall, start to finish: a pool from nothing, bids under the price, a dump bought and burned, the wall stood up again', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL);
  let r = await round(W, sh, 'wall'); assert.equal(r.action, 'pro-round'); assert.equal(r.engines.wall.action, 'stood'); assert.deepEqual(r.errors, []);
  const book = sh.book; assert.ok(book.pool); assert.equal(book.spacing, 100); assert.equal(book.wall.ticks.length, 12); assert.equal(book.wall.top, C.alignDown(W.tick, 100) - 100, 'the top rung is one usable tick under the price');
  // the pool is what Ember says it creates: the coin against SOL, a launch pool, 0.5% in SOL, mining on, and ours
  const insp = await W.X.inspectPool(W.l.mint); assert.equal(insp.address, book.pool); assert.equal(insp.usable, true); assert.equal(insp.farmable, true); assert.equal(insp.feeBps, 50); assert.equal(insp.spacing, 100); assert.equal(insp.tick, C.alignDown(W.tick, 100));
  // the chain holds exactly the rungs the book says, and the books add up to the lamport
  const order = await W.X.readOrder(book.wall.nft); assert.deepEqual(order.ticks.map(x => [x.id, x.amount]), book.wall.ticks.map(x => [x.id, x.lamports])); assert.equal(order.pool, book.pool);
  assertBooks(W, book, w0, SOL, 'round 1:'); assert.equal(big(book.stats.setupLamports) + big(book.wall.costLamports) + big(book.budget.wall), SOL, 'the pool, the wall and what waits: nothing else was paid');
  assert.ok(lamportsInRungs(book.wall) > 950_000_000n, 'all but the rent and the fees is in the rungs');
  // nothing happens: the wall stands, nothing is sent
  const sentBefore = W.B.sent.length; r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'standing'); assert.equal(W.B.sent.length, sentBefore);
  // a holder dumps 1.5M coins into the pool: filled by the wall at the rungs' own prices, in the seller's own transaction
  const real1 = JSON.parse(JSON.stringify(book.wall)); const supply0 = big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); const sale = await W.trade(W.trader, book.pool, { sell: true, amountIn: 1_500_000_000_000n }); assert.ok(sale.out > 500_000_000n); assert.ok(sale.tick < book.wall.top);
  const dust0 = W.coins(W.platform); r = await round(W, sh, 'wall', { tick: sale.tick }); assert.equal(r.engines.wall.action, 'stood'); assert.equal(r.fills.length, 1); assert.equal(r.burns.length, 1);
  const supply1 = big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); const burned = supply0 - supply1; assert.ok(burned > 1_499_999_000_000n && burned <= 1_500_000_000_000n, `burned ${burned}`);
  assert.equal(big(book.stats.wall.burnedRaw), burned); assert.equal(big(book.stats.wall.boughtRaw), burned); assert.equal(book.unburnedRaw, '0'); assert.equal(W.coins(W.platform), dust0, 'only what the wall bought is burned, never what the wallet held');
  // the wall paid about what the seller got: it bought at the rungs' prices and earned the maker's half of the fee
  const spent = big(book.stats.wall.spentLamports); assert.ok(spent > sale.out && spent < sale.out * 102n / 100n, `the wall spent ${spent} for what sold at ${sale.out}`);
  // and what was left stands again exactly where it stood: the rungs the sale did not reach are on their ticks with their SOL, the one it stopped in holds what
  // it had left. The only new money is the rent of the seven rungs that are gone and the maker's fee, and that stands under the price, not above an old bid
  const stop = C.alignDown(sale.tick, 100); assert.equal(book.wall.top, stop, 'no bid stands higher than the sale stopped'); assert.ok(book.wall.ticks.every(x => real1.ticks.some(y => y.id === x.id)), 'no rung anywhere a rung did not stand');
  for (const x of book.wall.ticks.filter(x => x.id < stop)) assert.ok(big(x.lamports) >= big(real1.ticks.find(y => y.id === x.id).lamports), `the rung at ${x.id} holds what it held`); assert.ok(big(book.wall.ticks.at(-1).lamports) < big(real1.ticks.find(y => y.id === stop).lamports), 'the rung the sale stopped in holds less than it did');
  assert.ok(r.engines.wall.fresh < 20_000_000n, `${r.engines.wall.fresh} lamports of new money`); assertNeverUp(C.restAfter(real1.ticks, burned), book.wall.ticks, r.engines.wall.fresh); assert.equal(book.wallRest, null); assert.equal(book.stats.wall.stood, 2); assert.equal(book.stats.wall.fills, 1);
  assertBooks(W, book, w0, SOL, 'round 3:'); assert.equal(big(book.stats.setupLamports) + spent + big(book.wall.costLamports) + big(book.budget.wall) + big(book.stats.otherLamports), SOL, 'the pool + what it bought + what stands + what waits + the burn\'s network fee = what came in'); assert.ok(big(book.stats.otherLamports) < 1_500_000n, `network fees and, at most, the rent of the tick array the wall was the first to use: ${book.stats.otherLamports}`); assert.ok(spent <= C.fillCost(real1.ticks, burned), 'never more than its rungs paid, at their own prices');
  assert.equal(book.journal, null); assertSizes(W); assert.deepEqual([...W.B.unserved], []);
});

test('🧱 A BID NEVER MOVES UP: a rising market leaves every bid where it was, and new fees stand under the new price', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); P.credit(sh.book, 'wall', SOL); await round(W, sh, 'wall'); const book = sh.book; const first = JSON.parse(JSON.stringify(book.wall)); const w0 = W.worth(); const b0 = big(book.budget.wall); let credited = 0n;
  const fees = n => { P.credit(book, 'wall', n); credited += n; }; const paid = () => w0 - W.worth(); /* what left the wallet since the first wall stood */
  // the coin trades 6% higher on its own market. No new fees: the wall is not touched, the pool's price is not moved, not one transaction is sent
  const up = W.tick + 600; const sent0 = W.B.sent.length; let r = await round(W, sh, 'wall', { tick: up }); assert.equal(r.engines.wall.action, 'standing'); assert.equal(W.B.sent.length, sent0); assert.deepEqual(book.wall, first); assert.equal(C.alignDown((await W.X.readPool(book.pool)).tick, 100), C.alignDown(W.tick, 100));
  // 100% higher, an hour later: the same. A wall that does not follow cannot be led
  r = await round(W, sh, 'wall', { tick: W.tick + 6931 }); assert.equal(r.engines.wall.action, 'standing'); assert.equal(W.B.sent.length, sent0); assert.deepEqual(book.wall, first);
  // 0.2 SOL of new fees at the price 6% up: the pool's own price is brought into the market's usable tick (an order of the keeper's own and a trade into it), the
  // twelve old bids go back where they stood, and the new money stands under the new price
  fees(200_000_000n); r = await round(W, sh, 'wall', { tick: up }); assert.equal(r.engines.wall.action, 'stood'); assert.equal(C.alignDown((await W.X.readPool(book.pool)).tick, 100), C.alignDown(up, 100), 'the pool price is in the market\'s own usable tick');
  assert.equal(book.wall.top, C.alignDown(up, 100) - 100, 'the highest new bid is one usable tick under the new price'); assert.equal(r.engines.wall.rest, lamportsInRungs(first)); assert.ok(r.engines.wall.fresh > 170_000_000n && r.engines.wall.fresh < 200_000_000n, `${r.engines.wall.fresh} of the 0.2 SOL stands; the rest is the rent of the new rungs and the cost of moving the price`);
  for (const old of first.ticks) assert.ok(big(book.wall.ticks.find(x => x.id === old.id).lamports) >= big(old.lamports), `the bid at ${old.id} still holds what it held`); assertNeverUp(first.ticks, book.wall.ticks, r.engines.wall.fresh); assert.equal(book.wall.ticks.length, 18, 'six new rungs above the old top, six on rungs that stood already');
  assert.equal(book.sync, null); assert.ok(big(book.dustRaw) > 4_999_900n && big(book.dustRaw) <= 5_000_000n, 'the coin of the price order came back (the keeper bought its own)'); assert.equal(W.coins(W.platform), big(book.dustRaw), 'and the book says what the wallet holds');
  assert.equal(C.audit(book), 0n); assert.ok(big(book.stats.otherLamports) < 3_000_000n, `moving the price cost ${book.stats.otherLamports} lamports (a tick array's rent, the pool's fee on a few hundred lamports and the network fees)`);
  // the market is flat, or a few ticks higher inside the same usable tick, and nothing new came in: standing
  const sent1 = W.B.sent.length; r = await round(W, sh, 'wall', { tick: up + 30 }); assert.equal(r.engines.wall.action, 'standing'); assert.equal(W.B.sent.length, sent1);
  // NEW MONEY BUYS WHAT IS CHEAPER FIRST. Somebody's big offer (50,000,000 coins) now stands between the pool price and a market 15% higher, cheaper than that
  // market. The new fees do not stand under the stale price (they would stay there for good): they buy from that offer, at its price, and what they buy is burned
  const aligned = C.alignDown(up, 100); const nft = Keypair.generate(); const ask = await W.client.limitOrder.openLimitOrder({ pool: new PublicKey(book.pool), nftMint: nft.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: W.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN('50000000000000'), relativeTick: null, ticks: [{ id: aligned + 300, amount: new BN('50000000000000') }] } }); await W.B.send(ask.tx, [W.trader, nft]);
  const far = up + 1500; const before = JSON.parse(JSON.stringify(book.wall)); const supply0 = big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); const spent0 = big(book.stats.wall.spentLamports); fees(100_000_000n); r = await round(W, sh, 'wall', { tick: far });
  assert.equal(r.engines.wall.action, 'standing', 'the wall that stands is not touched'); assert.deepEqual(book.wall.ticks, before.ticks); assert.equal(book.wall.nft, before.nft); assert.equal((await W.X.readPool(book.pool)).tick, aligned + 299, 'the pool price is at the offer that stands in the way');
  const paidFor = big(book.stats.wall.spentLamports) - spent0; const burnedNow = supply0 - big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); assert.ok(paidFor > 90_000_000n && paidFor < 100_000_000n, `${paidFor} lamports of the new 0.1 SOL bought coin from that offer`);
  const paidPer = Number(paidFor) / Number(burnedNow); assert.ok(paidPer < C.priceOfTick(far) * 0.9 && paidPer > C.priceOfTick(aligned + 300), `at ${(paidPer / C.priceOfTick(far) * 100).toFixed(1)}% of the price the round acts on: his price and the pool's fee`); assert.equal(book.unburnedRaw, '0', 'and it is burned'); assert.equal(book.sync, null, 'the keeper\'s own order is always taken down again');
  assert.equal(C.audit(book), 0n); assert.equal(paid(), b0 + credited - big(book.budget.wall), 'what left the wallet is what left the budget, to the lamport');
  const sent = W.B.sent.length; r = await round(W, sh, 'wall', { tick: far }); assert.equal(r.engines.wall.action, 'standing', 'same market, nothing new: nothing is sent'); assert.equal(W.B.sent.length, sent); assertSizes(W);
});

test('🧱 MONEY THAT WAITED is not lifted by a later pump: it stands under the lowest price a round acted on while it waited', { skip }, async t => {
  // New fees cannot stand when the pool's own price is under the round's and the keeper cannot bring it up. Here: another module emptied the wallet's account of
  // the coin, so there is nothing to make a price order with. The fees wait, and while they wait somebody pushes the coin's market up 25% and holds it
  const W = await proWorld({ dust: 5_000_000_000n }); t.after(W.cleanup); const sh = W.shelf({ dustRaw: 5_000_000_000n }); P.credit(sh.book, 'wall', SOL); await round(W, sh, 'wall'); const book = sh.book; const first = JSON.parse(JSON.stringify(book.wall)); const w0 = W.worth(); const { createTransferInstruction } = await import('@solana/spl-token');
  const fee0 = W.worth(); await W.B.send(new Transaction().add(createTransferInstruction(W.ata(W.platform), W.ata(W.trader), W.platform.publicKey, W.coins(W.platform))), [W.platform]); const others = fee0 - W.worth(); assert.equal(W.coins(W.platform), 0n);
  // the market is 10% up and 0.3 SOL of fees arrive: no price order can be made, the pool's price stays where it was, and the fees do NOT stand under that stale price
  const up = W.tick + 1000; P.credit(book, 'wall', 300_000_000n); let r = await round(W, sh, 'wall', { tick: up }); assert.equal(r.engines.wall.action, 'standing'); assert.match(r.engines.wall.why, /new fees wait/); assert.ok(r.engines.wall.waits > 290_000_000n);
  assert.deepEqual(book.wall.ticks, first.ticks); assert.equal(book.wall.nft, first.nft, 'the wall that stands is not even taken down'); assert.equal(book.held.wall, up, 'the book remembers the price the money waits at'); assert.equal(C.alignDown((await W.X.readPool(book.pool)).tick, 100), C.alignDown(W.tick, 100));
  // a few atoms are sold into the top bid meanwhile, and six hours later the wall comes down to collect them. It goes back rung for rung WITHOUT the waiting
  // money: 50,000 atoms are not enough for a price order, so the keeper keeps them (it had none) and the money still waits. (A sale worth collecting would have
  // given the keeper what a price order needs, and the money would stand: tests further down)
  await W.trade(W.trader, book.pool, { sell: true, amountIn: 50_000n }); W.B.advance(21_600); r = await round(W, sh, 'wall', { tick: up }); assert.equal(r.engines.wall.action, 'stood'); assert.equal(r.engines.wall.fresh, 0n); assert.ok(r.engines.wall.waits > 290_000_000n, 'still waiting');
  assert.ok(book.wall.ticks.every(x => first.ticks.some(y => y.id === x.id && big(x.lamports) <= big(y.lamports))), 'what stood, less what was sold into'); assert.equal(book.held.wall, up); assert.ok(big(book.budget.wall) - big(book.wall.leftLamports) > 290_000_000n, 'and the book still counts it as money that has not stood');
  assert.ok(big(book.dustRaw) > 40_000n && big(book.dustRaw) <= 50_000n, `the few atoms it bought are kept, not burned (${book.dustRaw})`); assert.equal(book.stats.wall.burnedRaw, '0');
  // THE PUMP: +25% on top, held for as long as it takes. The rounds act on the pumped price; the waiting money keeps the price it waited at
  const pumped = up + 2231; for (let i = 0; i < 3; i++) { W.B.advance(900); r = await round(W, sh, 'wall', { tick: pumped }); assert.equal(r.engines.wall.action, 'standing'); assert.equal(book.held.wall, up, 'the lowest price since it began to wait'); }
  // the coin for a price order is there again (the router buys it with the next pot). Meanwhile somebody rests an offer between the price the money waited at and
  // the pumped one. The keeper brings the pool's price to the price the money WAITED at (the way there is empty), and there it stands, a quarter under the pump.
  // The offer above it is not bought with it, and not one lamport of it can be sold into above the old price
  await W.B.send(new Transaction().add(createTransferInstruction(W.ata(W.trader), W.ata(W.platform), W.trader.publicKey, 5_000_000_000n)), [W.trader]); book.dustRaw = String(W.coins(W.platform)); W.B.advance(900); const before = JSON.parse(JSON.stringify(book.wall.ticks));
  const offerTick = C.alignDown(up + 500, 100); const offerAtoms = BigInt(Math.floor(10_000_000 / C.priceOfTick(offerTick))); const onft = Keypair.generate(); const offer = await W.client.limitOrder.openLimitOrder({ pool: new PublicKey(book.pool), nftMint: onft.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: W.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN(String(offerAtoms)), relativeTick: null, ticks: [{ id: offerTick, amount: new BN(String(offerAtoms)) }] } }); await W.B.send(offer.tx, [W.trader, onft]);
  const spent0 = big(book.stats.wall.spentLamports); r = await round(W, sh, 'wall', { tick: pumped }); assert.equal(r.engines.wall.action, 'stood'); assert.equal(C.alignDown((await W.X.readPool(book.pool)).tick, 100), C.alignDown(up, 100), 'the pool\'s price is the price the money waited at, not the pumped one');
  assert.equal(book.wall.top, C.alignDown(up, 100) - 100, 'the money that waited stands under the price it waited at'); assert.ok(book.wall.top < C.alignDown(pumped, 100) - 2000, 'far under the pumped one'); assert.ok(r.engines.wall.fresh > 250_000_000n); assertNeverUp(before, book.wall.ticks, r.engines.wall.fresh);
  assert.equal(big(book.stats.wall.spentLamports), spent0, 'and it bought nothing above that price'); assert.equal((await W.X.readOrder(onft.publicKey)).ticks[0].amount, offerAtoms.toString());
  assert.equal(book.held.wall, null, 'nothing waits any more'); assert.equal(C.audit(book), 0n); assert.equal(w0 - W.worth() - others, 300_000_000n + big(first.leftLamports) - big(book.budget.wall), 'the wallet moved by what left the budget');
  // fees that arrive NOW, during the pump, are the only money a pumped price can reach: they buy the offer that stands under it, and the rest stands under it
  P.credit(book, 'wall', 100_000_000n); W.B.advance(900); r = await round(W, sh, 'wall', { tick: pumped }); assert.equal(r.engines.wall.action, 'stood'); assert.equal(book.wall.top, C.alignDown(pumped, 100) - 100); const boughtFor = big(book.stats.wall.spentLamports) - spent0; assert.ok(boughtFor > 9_000_000n && boughtFor < 10_200_000n, `the offer was bought for ${boughtFor}`);
  const high = book.wall.ticks.filter(x => x.id > C.alignDown(up, 100) - 100).reduce((a, x) => a + big(x.lamports), 0n); assert.ok(high + boughtFor <= 100_000_000n && high > 55_000_000n, `${high} lamports stand above the old top: what is left of the new 0.1 SOL and nothing else`); assert.equal(C.audit(book), 0n); assertSizes(W);
});

test('🧱 WHAT STOOD GOES BACK WHERE IT STOOD: somebody moves the pool\'s price while the wall is down for a moment, and no bid is put back lower', { skip }, async t => {
  // A wall comes down for a moment whenever it bought or takes new fees in, and a pool with no bids in it can be moved by anybody for a network fee: an order of
  // one's own far below, a sale into it. The program takes no bid above the pool's price, so a keeper that put the wall back "where the program allows" would put
  // it back wherever that somebody had just moved the price to, and a bid never moves up again. Proved here: it goes back where it stood, to the lamport
  const W = await proWorld({ dust: 5_000_000_000n }); t.after(W.cleanup); const sh = W.shelf({ dustRaw: 5_000_000_000n }); const w0 = W.worth(); let credited = SOL; P.credit(sh.book, 'wall', SOL); let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood');
  const book = sh.book; const pool = new PublicKey(book.pool); const aligned = C.alignDown(W.tick, 100); const real = W.X._deps.send; const tickOf = async () => C.alignDown((await W.X.readPool(book.pool)).tick, 100);
  /** his own bid of 0.003 SOL far under everything and a sale into it: the empty pool's price is now there */
  let pushedTo = null; const pushDown = async (low, worth = 1_000_000) => { const n = Keypair.generate(); const o = await W.client.limitOrder.openLimitOrder({ pool, nftMint: n.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: NATIVE_MINT, parameters: { isAskSide: false, maxAmount: new BN('3000000'), relativeTick: null, ticks: [{ id: low, amount: new BN('3000000') }] } }); await W.B.send(o.tx, [W.trader, n]);
    await W.trade(W.trader, book.pool, { sell: true, amountIn: BigInt(Math.floor(worth / C.priceOfTick(low))) }); pushedTo = await tickOf(); }; /* (what is left of his earlier bids is sold into on the way) */
  const offerAt = async (tick, atoms) => { const n = Keypair.generate(); const o = await W.client.limitOrder.openLimitOrder({ pool, nftMint: n.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: W.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN(String(atoms)), relativeTick: null, ticks: [{ id: tick, amount: new BN(String(atoms)) }] } }); await W.B.send(o.tx, [W.trader, n]); return n; };
  /** the engine's own sends, with somebody acting the moment the book says the wall is down (before its next transaction leaves) */
  const whileDown = what => { let done = 0; W.X._deps.send = async (...a) => { if (!done && !book.wall && book.wallRest?.length) { done = 1; await what(); } return real(...a); }; return () => { W.X._deps.send = real; return done; }; };
  /** rung for rung: the same ticks, the same lamports, except that network fees may have come off the lowest one */
  const sameRungs = (want, got, label) => { assert.deepEqual(got.map(x => x.id), want.map(x => x.id), `${label}: every bid on the tick it stood on`); want.forEach((x, i) => { const d = big(x.lamports) - big(got[i].lamports); assert.ok(i === 0 ? d >= -2n && d < 400_000n : d >= -2n && d <= 2n /* the atom a partly sold rung is rounded by */, `${label}: tick ${x.id} holds ${got[i].lamports}, it held ${x.lamports}`); }); };
  try {
    // 1. A seller sells 20,000 coins into the top bid. The next round takes the wall down to collect and burn them, and in that moment the pool's price is moved 26% down
    await W.trade(W.trader, book.pool, { sell: true, amountIn: 20_000_000_000n }); let want = C.restAfter(book.wall.ticks, 20_000_000_000n); let done = whileDown(() => pushDown(aligned - 3000)); W.B.advance(900); r = await round(W, sh, 'wall'); assert.equal(done(), 1, 'the price was moved while the wall was down'); assert.equal(pushedTo, aligned - 3000, 'a quarter under the market, for a network fee');
    assert.equal(r.engines.wall.action, 'stood'); sameRungs(want, book.wall.ticks, 'moved down'); assert.equal(await tickOf(), book.wall.top, 'the keeper brought the pool\'s price back up to the highest bid that stood'); assert.ok(book.wall.top > aligned - 300); assertBooks(W, book, w0, credited, 'moved down:');
    // 2. Again, and this time he also leaves coins for sale in the way, far under every bid: 0.02 SOL worth, too much for a price order to buy through. Had the bids
    //    been standing he would have sold those coins INTO them, at their price. So their money buys his offer, at HIS price, the highest bid first, and burns it
    await W.trade(W.trader, book.pool, { sell: true, amountIn: 20_000_000_000n }); const low = aligned - 4000; const offerTick = low + 500; const offer = BigInt(Math.floor(20_000_000 / C.priceOfTick(offerTick))); let nft = null;
    const before = C.restAfter(book.wall.ticks, 20_000_000_000n); const spent0 = big(book.stats.wall.spentLamports); const burned0 = big(book.stats.wall.burnedRaw);
    done = whileDown(async () => { await pushDown(low, 3_000_000); nft = await offerAt(offerTick, offer); }); W.B.advance(900); r = await round(W, sh, 'wall'); assert.equal(done(), 1); assert.equal(pushedTo, low); assert.deepEqual(r.errors, []); assert.equal(r.engines.wall.action, 'stood');
    const paid = big(book.stats.wall.spentLamports) - spent0 - BigInt(Math.round(20_000_000_000 * C.priceOfTick(before.at(-1).id))); /* what the sweep paid, beside what the seller's 20,000 coins cost at the top bid */
    assert.ok(paid > 19_000_000n && paid < 20_400_000n, `his offer was bought for ${paid} lamports: its own price, a third under the bids`); want = C.spendFromTop(before, paid > 20_000_000n ? paid : 20_000_000n); const got = book.wall.ticks;
    assert.deepEqual(got.map(x => x.id), before.map(x => x.id)); assert.ok(before.every((x, i) => (i === before.length - 1 ? big(x.lamports) - big(got[i].lamports) > 19_000_000n && big(x.lamports) - big(got[i].lamports) < 20_500_000n : i === 0 ? big(x.lamports) - big(got[i].lamports) < 400_000n && big(x.lamports) >= big(got[i].lamports) : x.lamports.toString() === got[i].lamports)), 'the money came off the highest bid, and every other bid is where it stood with what it held');
    assert.equal(await tickOf(), book.wall.top); const burnedNow = big(book.stats.wall.burnedRaw) - burned0; assert.ok(burnedNow >= offer * 98n / 100n + 19_999_000_000n && burnedNow <= offer + 20_000_000_000n, `his coins are burned with the seller's (${burnedNow} of ${offer + 20_000_000_000n})`); const c0 = W.coins(W.trader); const cancel = await W.client.limitOrder.cancelLimitOrder({ pool, nftMint: nft.publicKey, owner: W.trader.publicKey, signer: W.trader.publicKey, tokenXMint: W.mint.publicKey, tokenYMint: NATIVE_MINT }); await W.B.send(cancel.tx, [W.trader]); assert.ok(W.coins(W.trader) - c0 <= offer / 50n, `nothing to speak of is left of his offer (${W.coins(W.trader) - c0} atoms)`);
    assertBooks(W, book, w0, credited, 'an offer in the way:');
    // 3. New fees arrive, nothing was sold: the wall comes down to take them in and the very next transaction is the new order. He is a moment later this time, so
    //    the order that was already built is refused by the chain (a bid above the pool's price). It costs its network fee. Nothing is stood up lower: it waits
    P.credit(book, 'wall', 100_000_000n); credited += 100_000_000n; const stood = JSON.parse(JSON.stringify(book.wall.ticks)); W.B.chainFails(true); done = whileDown(() => pushDown(aligned - 5000, 3_500_000)); W.B.advance(900); r = await round(W, sh, 'wall'); assert.equal(done(), 1); assert.equal(pushedTo, aligned - 5000); W.B.chainFails(false);
    assert.equal(r.engines.wall.action, 'error'); assert.equal(book.wall, null, 'no wall stands for the moment'); assert.deepEqual(book.wallRest.map(x => [x.id, x.lamports]), stood.map(x => [x.id, String(x.lamports)]), 'and the book knows, tick by tick, what goes back'); assert.equal(await tickOf(), aligned - 5000);
    // the next round: the price is brought back, what stood goes back where it stood, and the new fees stand under the market
    W.B.advance(900); r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.ok(r.engines.wall.fresh > 60_000_000n); stood.forEach((x, i) => { const now = book.wall.ticks.find(y => y.id === x.id); assert.ok(now && big(now.lamports) >= big(x.lamports) - (i === 0 ? 400_000n : 2n), `after the refusal: tick ${x.id} holds ${now?.lamports}, it held ${x.lamports}`); });
    assertNeverUp(stood, book.wall.ticks, r.engines.wall.fresh, 'after the refusal'); assert.ok(Math.min(...book.wall.ticks.map(x => x.id)) >= stood[0].id, 'nothing stands lower than it did'); assert.equal(await tickOf(), C.alignDown(W.tick, 100), 'and the pool\'s price is the market\'s again');
    assertBooks(W, book, w0, credited, 'refused, then put back:');
    // 4. He leaves the pool's price ONE TICK short of the top bid: an offer of his own on that bid's tick, half of it bought by himself. "Within a usable tick" is
    //    not enough for a bid to go back on its tick, so the keeper's price order buys what is left of his offer on its way and the price is back
    const short = async (top, worth, own) => { await pushDown(aligned - (worth > 1_000_000 ? 7000 : 6000), worth > 1_000_000 ? 2_000_000 : 4_000_000); const n = await offerAt(top, BigInt(Math.floor(worth / C.priceOfTick(top)))); await W.trade(W.trader, book.pool, { sell: false, amountIn: BigInt(own) }); pushedTo = (await W.X.readPool(book.pool)).tick; return n; };
    await W.trade(W.trader, book.pool, { sell: true, amountIn: 20_000_000_000n }); want = C.restAfter(book.wall.ticks, 20_000_000_000n); let top = want.at(-1).id; done = whileDown(() => short(top, 200_000, 100_000)); W.B.advance(900); r = await round(W, sh, 'wall'); assert.equal(done(), 1); assert.equal(pushedTo, top - 1, 'one tick under the top bid');
    assert.deepEqual(r.errors, []); assert.equal(r.engines.wall.action, 'stood'); sameRungs(want, book.wall.ticks, 'one tick short'); assert.equal(await tickOf(), top); assertBooks(W, book, w0, credited, 'one tick short:');
    // 5. The same, with 0.02 SOL worth of coins for sale on the top bid's own tick: more than a price order buys. An offer on a bid's tick is at that bid's price,
    //    so the top bid's money buys it (he sold into the wall, as he could have at any time), and the rest of the wall is back where it stood
    await W.trade(W.trader, book.pool, { sell: true, amountIn: 20_000_000_000n }); want = C.restAfter(book.wall.ticks, 20_000_000_000n); top = want.at(-1).id; assert.ok(big(want.at(-1).lamports) > 30_000_000n, `the top bid holds ${want.at(-1).lamports}`); const spent5 = big(book.stats.wall.spentLamports);
    done = whileDown(async () => { nft = await short(top, 20_000_000, 1_000_000); }); W.B.advance(900); r = await round(W, sh, 'wall'); assert.equal(done(), 1); assert.equal(pushedTo, top - 1); assert.deepEqual(r.errors, []); assert.equal(r.engines.wall.action, 'stood'); assert.equal(await tickOf(), top);
    const got5 = book.wall.ticks; assert.deepEqual(got5.map(x => x.id), want.map(x => x.id)); const off = big(want.at(-1).lamports) - big(got5.at(-1).lamports); assert.ok(off > 16_000_000n && off < 19_200_000n, `${off} lamports of the top bid bought what he had left for sale at its price`);
    assert.ok(want.slice(0, -1).every((x, i) => { const d = big(x.lamports) - big(got5[i].lamports); return i === 0 ? d >= -2n && d < 400_000n : d === 0n; }), 'and no other bid moved'); assertBooks(W, book, w0, credited, 'an offer on the top bid\'s own tick:'); assertSizes(W);
  } finally { W.X._deps.send = real; W.B.chainFails(false); }
});
test('🧱 the coin a price order needs comes out of what the wall bought when the keeper has none: a wall that is down does not wait for the router\'s next pot', { skip }, async t => {
  // Bringing the pool's price back up to a bid takes a few thousand atoms of the coin. Another module can empty the wallet's account of it (a graduation airdrop
  // does), and somebody can buy the keeper's price order in the moment it stands. The router buys the coin again with the next pot; a wall that is down should not
  // have to wait for that when it has just bought coins itself
  const W = await proWorld({ dust: 5_000_000_000n }); t.after(W.cleanup); const sh = W.shelf({ dustRaw: 5_000_000_000n }); P.credit(sh.book, 'wall', SOL); let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); const book = sh.book; const pool = new PublicKey(book.pool);
  const { createTransferInstruction } = await import('@solana/spl-token'); const fee0 = W.worth(); await W.B.send(new Transaction().add(createTransferInstruction(W.ata(W.platform), W.ata(W.trader), W.platform.publicKey, W.coins(W.platform))), [W.platform]); const others = fee0 - W.worth(); assert.equal(W.coins(W.platform), 0n, 'the keeper holds none of the coin');
  const w0 = W.worth(); const b0 = C.budgetOf(book); const real = W.X._deps.send; const aligned = C.alignDown(W.tick, 100); const one = BigInt(Math.ceil(2_000_000 / C.priceOfTick(W.tick))); /* what one price order offers */
  // a seller sells 20,000 coins into the top bid, and in the moment the wall is down for them somebody moves the pool's price a quarter down
  await W.trade(W.trader, book.pool, { sell: true, amountIn: 20_000_000_000n }); const want = C.restAfter(book.wall.ticks, 20_000_000_000n); let done = 0;
  W.X._deps.send = async (...a) => { if (!done && !book.wall && book.wallRest?.length) { done = 1; const n = Keypair.generate(); const o = await W.client.limitOrder.openLimitOrder({ pool, nftMint: n.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: NATIVE_MINT, parameters: { isAskSide: false, maxAmount: new BN('3000000'), relativeTick: null, ticks: [{ id: aligned - 3000, amount: new BN('3000000') }] } }); await W.B.send(o.tx, [W.trader, n]); await W.trade(W.trader, book.pool, { sell: true, amountIn: BigInt(Math.floor(1_000_000 / C.priceOfTick(aligned - 3000))) }); } return real(...a); };
  try { W.B.advance(900); r = await round(W, sh, 'wall'); } finally { W.X._deps.send = real; } assert.equal(done, 1); assert.deepEqual(r.errors, []); assert.equal(r.engines.wall.action, 'stood', r.engines.wall.why || '');
  assert.deepEqual(book.wall.ticks.map(x => x.id), want.map(x => x.id), 'every bid on the tick it stood on'); assert.equal(C.alignDown((await W.X.readPool(book.pool)).tick, 100), book.wall.top, 'the pool\'s price is back at the highest bid');
  const dust = big(book.dustRaw); const burned = big(book.stats.wall.burnedRaw); assert.ok(dust >= one && dust <= one * 2n, `one and a half price orders' worth of what the wall bought was kept (${dust} atoms, an order offers ${one})`); assert.ok(burned > 20_000_000_000n - one * 2n - 2_000n && burned < 20_000_000_000n - one, `and the rest was burned (${burned})`);
  assert.equal(W.coins(W.platform), dust + big(book.unburnedRaw)); assert.equal(C.audit(book), 0n); assert.equal(w0 - W.worth(), b0 - C.budgetOf(book), 'the wallet moved by what left the budget'); assert.ok(others > 0n); assertSizes(W);
});

test('THE PRICE SYNC cannot be milked or blocked: an order rested far above the market is never bought, and never keeps the pool\'s price down', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); const book = sh.book; const pool = new PublicKey(book.pool); const other0 = big(book.stats.otherLamports);
  let credited = SOL; const fees = n => { P.credit(book, 'wall', n); credited += n; }; /* the pool's price is only moved when there is new money to stand under it: every round here brings 0.02 SOL of fees */
  const rest = async (tick, atoms) => { const nft = Keypair.generate(); const o = await W.client.limitOrder.openLimitOrder({ pool, nftMint: nft.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: W.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN(String(atoms)), relativeTick: null, ticks: [{ id: tick, amount: new BN(String(atoms)) }] } }); await W.B.send(o.tx, [W.trader, nft]); return nft; };
  // 1. THE MILKING. Every round a stranger sells a little into the wall (the pool's price drops to the top bid) and rests coins worth just under 0.002 SOL at
  //    a hundred times the market. A sync that bought "whatever it takes to move the price" bought them, every round. This one never reaches them.
  const high = C.alignDown(W.tick, 100) + 46_000; const atoms = BigInt(Math.floor(1_900_000 / C.priceOfTick(high))); const asks = [];
  for (let i = 0; i < 3; i++) { await W.trade(W.trader, book.pool, { sell: true, amountIn: 100_000n }); asks.push(await rest(high, atoms)); W.B.advance(900); fees(20_000_000n);
    r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); const st = await W.X.readPool(book.pool); assert.equal(C.alignDown(st.tick, 100), C.alignDown(W.tick, 100), `round ${i + 2}: the pool's price is back in the market's tick, not a hundred times above it`);
    for (const a of asks) assert.equal((await W.X.readOrder(a.publicKey)).ticks[0].amount, atoms.toString(), 'his order is untouched'); }
  // what three rounds of that cost the coin: the fills it bought (a few lamports of coin), the pool's fee on its own price orders and the network fees. Nowhere near 0.002 SOL a round
  const spent = big(book.stats.otherLamports) - other0; assert.ok(spent < 2_000_000n, `three rounds of milking cost ${spent} lamports in all (a tick array's rent once, the pool's fee on the keeper's own trades, the network fees): the old sync paid 1,921,724 to the stranger every round`); assertBooks(W, book, w0, credited, 'milked:');
  // 2. THE BLOCKADE. The market doubles over four rounds while resting orders stay above it. A sync that gave up when "something is for sale up there"
  //    never moved the pool again, and a wall and a bedrock stayed half the price down. This one moves every time: an order above the target is not in the way
  for (let i = 1; i <= 4; i++) { const tick = W.tick + i * 1800; await rest(C.alignDown(W.tick + 4 * 1800, 100) + 2000 + i * 100, 6_000_000_000n); W.B.advance(900); fees(20_000_000n); const before = JSON.parse(JSON.stringify(book.wall.ticks)); r = await round(W, sh, 'wall', { tick }); assert.equal(r.engines.wall.action, 'stood'); const st = await W.X.readPool(book.pool);
    assert.equal(C.alignDown(st.tick, 100), C.alignDown(tick, 100), `step ${i}: the pool follows`); assert.equal(book.wall.top, C.alignDown(tick, 100) - 100, 'and the new fees stand right under the market'); assertNeverUp(before, book.wall.ticks, r.engines.wall.fresh, `step ${i}:`); }
  assert.ok(book.wall.ticks.length <= 25); assert.equal(book.wall.ticks[0].id, C.alignDown(W.tick, 100) - 1200, 'the first bids of all still stand where they were stood, half the price down by now');
  assertBooks(W, book, w0, credited, 'blockaded:'); assertSizes(W);
});

test('an offer that IS in the way, cheaper than the market: the round\'s new fees buy it at its own price, burn it, and then stand right under the market', { skip }, async t => {
  const W = await proWorld({ dust: 5_000_000_000n }); t.after(W.cleanup); const sh = W.shelf({ dustRaw: 5_000_000_000n }); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); const book = sh.book; const pool = new PublicKey(book.pool);
  // the market is 12% up; a holder's offer of 8,000 coins rests 4% over the pool's price, cheaper than the market
  const aligned = C.alignDown(W.tick, 100); const tick = W.tick + 1200; const target = C.alignDown(tick, 100); const nft = Keypair.generate(); const offer = 8_000_000_000n; const first = JSON.parse(JSON.stringify(book.wall.ticks));
  const o = await W.client.limitOrder.openLimitOrder({ pool, nftMint: nft.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: W.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN(String(offer)), relativeTick: null, ticks: [{ id: aligned + 400, amount: new BN(String(offer)) }] } }); await W.B.send(o.tx, [W.trader, nft]);
  const worthAtOffer = BigInt(Math.floor(Number(offer) * C.priceOfTick(aligned + 400))); assert.ok(worthAtOffer > 3_000_000n && worthAtOffer < 6_000_000n); const burned0 = big(book.stats.wall.burnedRaw); const spent0 = big(book.stats.wall.spentLamports); let credited = SOL;
  // with nothing new to place the pool's price is left alone, and so is his offer
  const sent0 = W.B.sent.length; r = await round(W, sh, 'wall', { tick }); assert.equal(r.engines.wall.action, 'standing'); assert.equal(W.B.sent.length, sent0);
  // 0.05 SOL of fees: the price order buys the first of his coins, the new money the rest, the price order finishes the move, and what is left of the fees stands
  W.B.advance(900); P.credit(book, 'wall', 50_000_000n); credited += 50_000_000n; r = await round(W, sh, 'wall', { tick }); assert.equal(r.engines.wall.action, 'stood'); const st = await W.X.readPool(book.pool); assert.equal(C.alignDown(st.tick, 100), target, 'the pool\'s price is the market\'s, in the same round');
  assert.equal(book.wall.top, target - 100, 'and the new fees stand right under the market'); assertNeverUp(first, book.wall.ticks, r.engines.wall.fresh);
  // the holder sold all 8,000 coins at his own price; the keeper paid that and no more, and what it bought beyond the coin its price orders need is burned
  const cancel = await W.client.limitOrder.cancelLimitOrder({ pool, nftMint: nft.publicKey, owner: W.trader.publicKey, signer: W.trader.publicKey, tokenXMint: W.mint.publicKey, tokenYMint: NATIVE_MINT }); const c0 = W.coins(W.trader); await W.B.send(cancel.tx, [W.trader]); assert.equal(W.coins(W.trader), c0, 'nothing of his offer is left');
  const paidFor = big(book.stats.wall.spentLamports) - spent0; assert.ok(paidFor > worthAtOffer * 6n / 10n && paidFor < worthAtOffer * 102n / 100n + 100_000n, `the new money paid ${paidFor} for what was worth ${worthAtOffer} at his price (the price order had bought the first of it)`);
  assert.ok(big(book.stats.wall.burnedRaw) - burned0 > offer / 2n, `${big(book.stats.wall.burnedRaw) - burned0} atoms bought under the market were burned`); assert.ok(big(book.dustRaw) + big(book.unburnedRaw) <= 15_000_000_000n, 'the book does not pile coin up'); assert.equal(W.coins(W.platform), big(book.dustRaw) + big(book.unburnedRaw)); assertBooks(W, book, w0, credited, 'swept:'); assertSizes(W);
});

test('a small offer in the way AND a big order rested far above the market: the new fees buy exactly what stands under the price, and the big order hides nothing', { skip }, async t => {
  // Resting coins far above the market costs nothing. With such an order in the book, every purchase larger than the small offer in the way ends inside it,
  // far above the price: a keeper that only tried its money, half of it, a quarter ... would find no size that fits, and the small offer would stand for good
  const W = await proWorld({ dust: 5_000_000_000n }); t.after(W.cleanup); const sh = W.shelf({ dustRaw: 5_000_000_000n }); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); const book = sh.book; const pool = new PublicKey(book.pool);
  const aligned = C.alignDown(W.tick, 100); const tick = W.tick + 1200; const target = C.alignDown(tick, 100); const first = JSON.parse(JSON.stringify(book.wall.ticks));
  const offerAt = async (id, atoms) => { const n = Keypair.generate(); const o = await W.client.limitOrder.openLimitOrder({ pool, nftMint: n.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: W.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN(String(atoms)), relativeTick: null, ticks: [{ id, amount: new BN(String(atoms)) }] } }); await W.B.send(o.tx, [W.trader, n]); return n; };
  const small = BigInt(Math.floor(500_000 / C.priceOfTick(aligned + 400))); const nSmall = await offerAt(aligned + 400, small); const big0 = 100_000_000_000_000n; const nBig = await offerAt(aligned + 3000, big0); /* 0.0005 SOL worth 4% over the pool's price, and 50 SOL worth 35% over it */
  // the market is 12% up and 0.3 SOL of fees arrive
  const spent0 = big(book.stats.wall.spentLamports); P.credit(book, 'wall', 300_000_000n); W.B.advance(900); r = await round(W, sh, 'wall', { tick }); assert.deepEqual(r.errors, []); assert.equal(r.engines.wall.action, 'stood', r.engines.wall.why || '');
  assert.equal(C.alignDown((await W.X.readPool(book.pool)).tick, 100), target, 'the pool\'s price is the market\'s, in the same round'); assert.equal(book.wall.top, target - 100, 'and the new fees stand right under it'); assertNeverUp(first, book.wall.ticks, r.engines.wall.fresh);
  const paid = big(book.stats.wall.spentLamports) - spent0; assert.ok(paid > 480_000n && paid < 520_000n, `the small offer was bought for ${paid} lamports: what it asked, and not a lamport of the big one`);
  assert.equal((await W.X.readOrder(nBig.publicKey)).ticks[0].amount, big0.toString(), 'the order far above the market is untouched'); const c0 = W.coins(W.trader); const cancel = await W.client.limitOrder.cancelLimitOrder({ pool, nftMint: nSmall.publicKey, owner: W.trader.publicKey, signer: W.trader.publicKey, tokenXMint: W.mint.publicKey, tokenYMint: NATIVE_MINT }); await W.B.send(cancel.tx, [W.trader]);
  assert.ok(W.coins(W.trader) - c0 <= small / 100n, `nothing to speak of is left of the small one (${W.coins(W.trader) - c0} of ${small} atoms)`); assertBooks(W, book, w0, SOL + 300_000_000n, 'small and big:'); assertSizes(W);
});

test('🧱 a few atoms sold into the top bid every round do not make the wall pay for three transactions a round: what it bought is collected when it is worth collecting', { skip }, async t => {
  // Taking a wall down, burning and putting it back costs network fees, and they come off its lowest bid. Anybody can sell one coin into the top bid for a fee
  // of his own. So what a wall bought is collected once it is worth 0.002 SOL, with the next new fees, or after six hours
  const W = await proWorld({ dust: 5_000_000_000n }); t.after(W.cleanup); const sh = W.shelf({ dustRaw: 5_000_000_000n }); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); let r = await round(W, sh, 'wall'); const book = sh.book; const nft = book.wall.nft; const stood = JSON.parse(JSON.stringify(book.wall.ticks));
  for (let i = 0; i < 4; i++) { await W.trade(W.trader, book.pool, { sell: true, amountIn: 1_000_000n }); W.B.advance(900); const sent = W.B.sent.length; r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'standing', `round ${i + 1}`); assert.equal(W.B.sent.length, sent, 'not one transaction'); assert.equal(book.wall.nft, nft); }
  assert.equal(book.stats.wall.burnedRaw, '0'); assertBooks(W, book, w0, SOL, 'crumbs:');
  // six hours after the wall was stood up the crumbs are collected and burned all the same, and every bid goes back where it stood
  W.B.advance(21_600); r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.notEqual(book.wall.nft, nft); const crumbs = big(book.stats.wall.burnedRaw); assert.ok(crumbs > 3_990_000n && crumbs <= 4_000_000n, `the four coins are burned (${crumbs})`);
  assert.deepEqual(book.wall.ticks.map(x => x.id), stood.map(x => x.id)); assert.ok(stood.every((x, i) => big(x.lamports) - big(book.wall.ticks[i].lamports) < (i === 0 ? 400_000n : i === stood.length - 1 ? 2_000n : 1n)), 'less the 1,600 lamports the top bid paid for them, and the network fees off the lowest');
  // a sale that is worth collecting is collected by the next round, as before
  await W.trade(W.trader, book.pool, { sell: true, amountIn: 10_000_000_000n }); W.B.advance(900); r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.ok(big(book.stats.wall.burnedRaw) - crumbs > 9_999_000_000n); assertBooks(W, book, w0, SOL, 'collected:'); assertSizes(W);
});

test('🧱 small money waits, and a budget stands on as many rungs as its rent allows', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); P.credit(sh.book, 'wall', 10_000_000n); const sent0 = W.B.sent.length;
  let r = await round(W, sh, 'wall'); assert.equal(r.action, 'pro-waiting'); assert.equal(sh.book.pool, '', 'no pool is paid for before there is money for one'); assert.equal(W.B.sent.length, sent0);
  P.credit(sh.book, 'wall', 15_000_000n); r = await round(W, sh, 'wall'); assert.ok(sh.book.pool, 'the pool is created'); assert.equal(r.engines.wall.action, 'waiting'); assert.match(r.engines.wall.why, /a wall needs/); assert.equal(sh.book.wall, null);
  P.credit(sh.book, 'wall', 55_000_000n); r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.ok(r.engines.wall.rungs < 12 && r.engines.wall.rungs >= 2, `${r.engines.wall.rungs} rungs`); assert.ok(big(sh.book.budget.wall) >= 0n);
  assert.ok(lamportsInRungs(sh.book.wall) * 100n / big(sh.book.wall.costLamports) >= 65n, 'most of a small budget still goes into the rungs');
  // new fees: under four rungs' worth the wall is left alone, above it the wall is rebuilt with them
  P.credit(sh.book, 'wall', 7_000_000n); r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'standing'); P.credit(sh.book, 'wall', 400_000_000n); const before = lamportsInRungs(sh.book.wall);
  r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.equal(r.engines.wall.rungs, 12); assert.ok(lamportsInRungs(sh.book.wall) > before + 380_000_000n); assert.equal(r.fills.length, 0); assert.equal(sh.book.stats.wall.fills, 0);
});

test('🧱 a wall of 25 bids, the most an order holds, still fits one transaction up and one down', { skip }, async t => {
  const W = await proWorld(); t.after(() => { W.cleanup(); delete process.env.SOLANA_PRO_WALL_RUNGS; }); process.env.SOLANA_PRO_WALL_RUNGS = '25'; const sh = W.shelf(); P.credit(sh.book, 'wall', 3n * SOL);
  let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.equal(sh.book.wall.ticks.length, 25); assert.equal(sh.book.wall.ticks.at(-1).id - sh.book.wall.ticks[0].id, 2400); const up = W.B.sent.at(-1); assert.ok(up.bytes <= 1232 && up.bytes > 1100, `${up.bytes} bytes`);
  await W.trade(W.trader, sh.book.pool, { sell: true, amountIn: 2_000_000_000_000n }); const n0 = W.B.sent.length; r = await round(W, sh, 'wall', { tick: (await W.X.readPool(sh.book.pool)).tick }); assert.equal(r.engines.wall.action, 'stood'); assert.equal(r.burns.length, 1);
  const kinds = sh.book.log.slice(-4).map(x => x.kind); assert.ok(kinds.includes('wall-down') || (kinds.includes('wall-cancel') && kinds.includes('wall-close')), `taken down in ${kinds.includes('wall-down') ? 'one transaction' : 'two'}`); assertSizes(W); assert.ok(W.B.sent.length - n0 >= 3); assert.equal(C.audit(sh.book), 0n);
});

test('a transaction that was sent and not confirmed is never forgotten and never counted twice', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); P.credit(sh.book, 'wall', SOL); const w0 = W.worth();
  // 1. the pool creation lands, but this server only sees a timeout: the round stops, the journal keeps the signature
  W.B.failNextSend('landed'); let r = await round(W, sh, 'wall'); assert.equal(r.action, 'pro-pending'); assert.equal(sh.book.journal.kind, 'pool-create'); assert.ok(sh.book.journal.sig); assert.equal(sh.book.pool, '', 'not written down yet');
  assert.equal(sh.last().journal.sig, sh.book.journal.sig, 'the signature was saved BEFORE the broadcast');
  // a restart: the book is read back from disk. The next round asks the chain and writes down what the transaction did
  let disk = W.shelf(); Object.assign(disk.book, sh.last()); r = await round(W, disk, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.ok(disk.book.pool); assert.equal(disk.book.journal, null);
  assert.equal(w0 - W.worth(), SOL - big(disk.book.budget.wall), 'counted once'); assert.equal(C.audit(disk.book), 0n);
  // 2. an RPC that stops answering while confirming (no "landed" flag at all) is treated the same way
  W.B.failNextSend('rpc'); P.credit(disk.book, 'wall', 500_000_000n); r = await round(W, disk, 'wall'); assert.equal(r.action, 'pro-pending'); assert.equal(disk.book.journal.kind, 'wall-down'); assert.ok(disk.book.wall, 'the book still shows the wall');
  r = await round(W, disk, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.equal(disk.book.stats.wall.stood, 2); assert.equal(w0 - W.worth(), SOL + 500_000_000n - big(disk.book.budget.wall));
  // 3. a transaction that never reached the chain: the coin waits, then the journal is dropped and the round runs again
  W.B.setNow(W.B.now()); P.credit(disk.book, 'wall', 500_000_000n); W.B.failNextSend('lost'); r = await round(W, disk, 'wall'); assert.equal(r.action, 'pro-pending'); const stuck = disk.book.journal.sig;
  r = await round(W, disk, 'wall'); assert.equal(r.action, 'pro-pending', 'still inside the time a blockhash lives'); assert.equal(disk.book.journal.sig, stuck);
  W.B.advance(P.PRO.journalGiveUpS + 1); r = await round(W, disk, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.ok(disk.book.log.some(x => x.kind === 'wall-down:dropped'));
  assert.equal(w0 - W.worth(), SOL + 1_000_000_000n - big(disk.book.budget.wall)); assert.equal(C.audit(disk.book), 0n); assert.equal(disk.book.journal, null);
  // 4. landed, but the RPC cannot serve the transaction's record: after an hour it is written down from its simulation, marked as such
  P.credit(disk.book, 'wall', 500_000_000n); W.B.failNextSend('landed'); r = await round(W, disk, 'wall'); assert.equal(r.action, 'pro-pending'); W.B.hideTransaction(disk.book.journal.sig);
  r = await round(W, disk, 'wall'); assert.equal(r.action, 'pro-pending'); W.B.advance(P.PRO.journalEstimateS + 1); r = await round(W, disk, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.ok(disk.book.log.some(x => x.estimated));
  const off = (w0 - W.worth()) - (SOL + 1_500_000_000n - big(disk.book.budget.wall)); assert.ok(off < 20_000n && off > -20_000n, `an estimate is within a network fee of the truth (off by ${off})`); assert.equal(C.audit(disk.book), 0n);
});

test('an answer lost on the way: the transport sends the request again, the second answer reads like a refusal, and the transaction that landed is not forgotten', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup);
  // the wall comes down, and the only answer this server ever gets is the re-sent request's "simulation failed"
  { const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); const nft = sh.book.wall.nft; await W.trade(W.trader, sh.book.pool, { sell: true, amountIn: 300_000_000_000n }); const tick = (await W.X.readPool(sh.book.pool)).tick;
    W.B.failNextSend('resent'); r = await round(W, sh, 'wall', { tick }); assert.equal(r.action, 'pro-pending', 'a refusal at preflight is not believed once the signature is written down'); assert.equal(sh.book.journal.kind, 'wall-down'); assert.ok(sh.book.wall, 'the book still shows the wall'); assert.equal(await W.X.readOrder(nft), null, 'on chain it is already gone');
    r = await round(W, sh, 'wall', { tick }); assert.equal(r.engines.wall.action, 'stood'); assert.equal(r.burns.length, 1); assertBooks(W, sh.book, w0, SOL, 'wall:'); }
  // the deposit that locks for good: sent once, locked once, written down once
  { const coin = await W.newCoin({ symbol: 'LOCK' }); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'bedrock', 2n * SOL); const real = W.X._deps.send; let n = 0; W.X._deps.send = async (tx, s, o) => { if (++n === 3) W.B.failNextSend('resent'); return real(tx, s, o); };
    let r; try { r = await round(W, sh, 'bedrock', { l: coin.l }); } finally { W.X._deps.send = real; } assert.equal(r.action, 'pro-pending'); assert.equal(sh.book.journal.kind, 'bed-add'); const locked = (await W.X.readPosition(sh.book.bedrock.nft)).slots[0].locked; assert.ok(big(locked) > 0n, 'it did lock');
    r = await round(W, sh, 'bedrock', { l: coin.l }); assert.equal(r.engines.bedrock.action, 'waiting', 'written down from its record: nothing is left to lock'); assert.equal((await W.X.readPosition(sh.book.bedrock.nft)).slots[0].locked, locked, 'locked once'); assert.equal(sh.book.stats.bedrock.deposits, 1); assertBooks(W, sh.book, w0, 2n * SOL, 'bedrock:'); }
});

test('a node that keeps no history proves nothing: an entry is dropped only when a node that can show a known transaction says it never landed', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); const book = sh.book;
  // 1. a transaction that LANDED, and nodes that answer "nothing" for every signature and serve no record: hours later it is neither dropped nor guessed
  P.credit(book, 'wall', 500_000_000n); W.B.failNextSend('landed'); r = await round(W, sh, 'wall'); assert.equal(r.action, 'pro-pending'); const sig = book.journal.sig; assert.equal(book.journal.kind, 'wall-down'); assert.ok(book.journal.lastValid > 0, 'the journal knows the height its blockhash dies at'); W.B.nullStatuses(true); W.B.hideAll(true);
  for (const more of [301, 901, 7200]) { W.B.advance(more); r = await round(W, sh, 'wall'); assert.equal(r.action, 'pro-pending', `${more} s later`); assert.equal(book.journal.sig, sig); }
  // a node that keeps history answers again: the record is read from it and written down exactly, however late
  W.B.hideAll(false); r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.ok(!book.log.some(x => /dropped|failed/.test(x.kind)) && !book.log.some(x => x.estimated)); assertBooks(W, book, w0, SOL + 500_000_000n, 'landed:');
  // 2. a transaction that never reached the chain, same nodes: it waits while its blockhash could still land, and while nobody can prove anything
  P.credit(book, 'wall', 500_000_000n); W.B.failNextSend('lost'); r = await round(W, sh, 'wall'); assert.equal(r.action, 'pro-pending'); const lost = book.journal.sig;
  r = await round(W, sh, 'wall'); assert.equal(r.action, 'pro-pending', 'its blockhash is still alive'); W.B.hideAll(true); W.B.advance(3600); r = await round(W, sh, 'wall'); assert.equal(r.action, 'pro-pending', 'no node can show anything: an hour proves nothing'); assert.equal(book.journal.sig, lost);
  // the history node is back and shows the book's last step but not this one, and the chain is far past the blockhash: now it is known to be dead
  W.B.hideAll(false); r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); assert.ok(book.log.some(x => x.kind === 'wall-down:dropped' && x.sig === lost)); assertBooks(W, book, w0, SOL + 1_000_000_000n, 'lost:');
});

test('🧱 a wall sold into down to its last bid: every lamport of the bids became coins, the coins are burned, the rent and the maker\'s fee come home', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL / 2n); let r = await round(W, sh, 'wall'); assert.equal(r.engines.wall.action, 'stood'); const book = sh.book; const stood = lamportsInRungs(book.wall);
  // everything the pool can take, to the atom: the quote says how much that is
  const ask = 900_000_000_000_000n; const q = await W.client.pool.quoteExactIn({ pool: new PublicKey(book.pool), inputAmount: new BN(String(ask)), swapForY: true, swapper: W.trader.publicKey, maxTickArrays: 5 }); const sellable = ask - big(q.quote.amountLeft.toString()); assert.ok(sellable > 0n && sellable < ask);
  const supply0 = big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); const sale = await W.trade(W.trader, book.pool, { sell: true, amountIn: sellable }); assert.ok(sale.tick < book.wall.ticks[0].id, 'the price is under the lowest bid');
  r = await round(W, sh, 'wall', { tick: sale.tick }); assert.deepEqual(r.errors, []); assert.equal(r.fills.length, 1); assert.equal(r.burns.length, 1); assert.equal(book.wall, null); assert.equal(r.engines.wall.action, 'waiting', 'what is left is the rent and the fee the wall earned: under a wall\'s minimum');
  assert.equal(big(book.stats.wall.spentLamports), stood, 'every lamport that stood in the bids bought the coin'); const burned = supply0 - big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); assert.equal(big(book.stats.wall.burnedRaw), burned); assert.ok(burned > sellable - 1000n && burned <= sellable, `burned ${burned} of ${sellable} sold`);
  assert.ok(big(book.budget.wall) > X_RENT(12), 'the order\'s rent and the maker\'s half of the fee are back in the budget'); assertBooks(W, book, w0, SOL / 2n, 'filled:'); assertSizes(W);
});

test('🧱 coins another module took out of the wallet are never burned twice and never asked for: the book looks before it relies on them', { skip }, async t => {
  // The platform wallet has ONE account of the coin, and other modules use it: a graduation airdrop hands out whatever is in it. So what a wall
  // bought, and the few coins kept for price orders, can be gone when the next round comes
  const W = await proWorld({ dust: 5_000_000_000n }); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); await round(W, sh, 'wall'); const book = sh.book; const { createTransferInstruction } = await import('@solana/spl-token');
  const sale = await W.trade(W.trader, book.pool, { sell: true, amountIn: 400_000_000_000n }); const supply0 = big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount);
  // the wall is taken down by a round that is cut short right after (its burn never happens): the book now says 400,000 coins wait to be burned
  const real = W.X._deps.send; let n = 0; W.X._deps.send = async (tx, signers, opts) => { if (++n === 2) throw Object.assign(new Error('preflight: the node is restarting'), { name: 'SendTransactionError' }); return real(tx, signers, opts); };
  let r = await round(W, sh, 'wall', { tick: sale.tick }); W.X._deps.send = real; const bought = big(book.unburnedRaw); assert.ok(bought > 399_999_000_000n && bought <= 400_000_000_000n, `${bought}`); assert.equal(book.wall, null); assert.equal(W.coins(W.platform), bought + 5_000_000_000n);
  // another module empties the account (its transaction pays its own network fee out of the same wallet: that is not the book's)
  const take = async raw => { const was = W.worth(); await W.B.send(new Transaction().add(createTransferInstruction(W.ata(W.platform), W.ata(W.trader), W.platform.publicKey, raw)), [W.platform]); return was - W.worth(); };
  let others = await take(W.coins(W.platform)); assert.equal(W.coins(W.platform), 0n); const lines = [];
  r = await P.runProRound(W.l, 'wall', { book, persist: sh.persist, marketTick: sale.tick, log: x => lines.push(x) }); assert.deepEqual(r.errors, [], 'no burn is asked of an empty account'); assert.equal(book.unburnedRaw, '0'); assert.equal(book.dustRaw, '0'); assert.ok(lines.some(x => /another module used them, they are written off/.test(x)));
  assert.equal(big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount), supply0, 'nothing was burned: there was nothing of the book\'s left to burn'); assert.equal(r.burns.length, 0);
  // the wall stands again all the same, on the money it has, and the book adds up to the lamport
  assert.equal(r.engines.wall.action, 'stood'); assert.equal(C.audit(book), 0n); assertBooks(W, book, w0 - others, SOL, 'after the coins were taken:');
  // half of it gone: what is there is burned, the rest written off
  const sale2 = await W.trade(W.trader, book.pool, { sell: true, amountIn: 200_000_000_000n }); n = 0; W.X._deps.send = async (tx, signers, opts) => { if (++n === 2) throw Object.assign(new Error('preflight: the node is restarting'), { name: 'SendTransactionError' }); return real(tx, signers, opts); };
  await round(W, sh, 'wall', { tick: sale2.tick }); W.X._deps.send = real; const bought2 = big(book.unburnedRaw) + big(book.dustRaw) /* the keeper had none of the coin left: a price order's worth of the 200,000 is set aside before the burn is even tried */; assert.ok(bought2 > 199_999_000_000n && bought2 <= 200_000_000_000n, `${bought2}`); others += await take(150_000_000_000n);
  const s1 = big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); r = await round(W, sh, 'wall', { tick: sale2.tick }); assert.deepEqual(r.errors, []); const kept = big(book.dustRaw); const one = BigInt(Math.ceil(2_000_000 / C.priceOfTick(sale2.tick)));
  assert.equal(s1 - big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount) + kept, bought2 - 150_000_000_000n, 'the 50,000 coins that were still there are burned, less what the keeper keeps for a price order (it had none left)'); assert.ok(kept >= one && kept <= one * 2n, `${kept} atoms kept, a price order offers ${one}`); assert.equal(book.unburnedRaw, '0'); assert.equal(W.coins(W.platform), kept); assertBooks(W, book, w0 - others, SOL, 'after half was taken:');
});

test('a transaction the chain refuses after its simulation passed: its network fee is the budget\'s, once, and nothing else is written down', { skip }, async t => {
  // Between the engine's simulation and its broadcast a seller pushes the price into the band: the program refuses a SOL-only deposit there
  // (ExceededSlippage), on chain, and the transaction pays its fee all the same. Seen at once, and seen only after a restart.
  for (const how of ['at once', 'after a restart']) {
    const W = await proWorld(); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'bedrock', 2n * SOL); let r = await round(W, sh, 'bedrock'); assert.equal(r.engines.bedrock.action, 'locked'); const book = sh.book; P.credit(book, 'bedrock', SOL);
    const real = W.X._deps.send; let hit = false; W.B.chainFails(true); const locked0 = book.stats.bedrock.lockedLamports, other0 = big(book.stats.otherLamports), b0 = big(book.budget.bedrock);
    W.X._deps.send = async (tx, signers, opts) => { if (!hit) { hit = true; await W.trade(W.trader, book.pool, { sell: true, amountIn: 2_000_000_000_000n }); if (how === 'after a restart') W.B.failNextSend('landed'); } return real(tx, signers, opts); };
    try {
      r = await round(W, sh, 'bedrock');
      if (how === 'at once') { assert.equal(r.engines.bedrock.action, 'error'); assert.match(r.errors[0], /transaction failed/); }
      else { assert.equal(r.action, 'pro-pending', 'the caller only saw a timeout: the journal keeps the signature'); assert.ok(book.journal?.sig); assert.equal(big(book.budget.bedrock), b0, 'nothing is guessed while it is not known'); const again = JSON.parse(JSON.stringify(sh.last())); assert.equal(await P.settle(W.l, 'bedrock', { book: again, persist: async () => {} }), 'dropped'); assert.equal(again.log.at(-1).kind, 'bed-add:failed');
        W.X._deps.send = real; W.B.chainFails(false); r = await round(W, sh, 'bedrock', { only: 'none' }); assert.equal(r.action, 'pro-round'); }
      assert.equal(book.journal, null); assert.equal(book.stats.bedrock.lockedLamports, locked0, 'nothing was locked'); const fee = b0 - big(book.budget.bedrock); assert.ok(fee > 5_000n && fee < 100_000n, `${how}: the refused transaction's network fee (${fee}) left the budget`);
      assert.equal(big(book.stats.otherLamports) - other0, fee); assert.equal(book.log.filter(x => x.kind === 'bed-add:failed').length, 1, 'written down once'); assertBooks(W, book, w0, 3n * SOL, `${how}:`);
    } finally { W.X._deps.send = real; W.B.chainFails(false); W.cleanup(); }
  }
});

test('a wall the book lost is found again on chain, and its SOL is not counted twice', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); P.credit(sh.book, 'wall', SOL); await round(W, sh, 'wall'); const real = JSON.parse(JSON.stringify(sh.book));
  // the state file is restored from just before the wall went up: the budget is back, the wall is unknown
  const old = sh.saved.find(b => b.pool && !b.wall && !b.journal); assert.ok(old, 'a saved copy with the pool and no wall'); const disk = W.shelf(); Object.assign(disk.book, JSON.parse(JSON.stringify(old)));
  const r = await round(W, disk, 'wall'); assert.equal(r.engines.wall.action, 'standing'); assert.equal(disk.book.wall.adopted, true); assert.equal(disk.book.wall.nft, real.wall.nft); assert.equal(disk.book.wall.ticks.length, 12); assert.equal(disk.book.seq, real.seq);
  assert.ok(big(disk.book.budget.wall) - big(real.budget.wall) < 3_000_000n && big(real.budget.wall) - big(disk.book.budget.wall) < 3_000_000n, 'the budget was charged for the wall it found');
  // and it works from there: the market moves and the adopted wall does not. New fees arrive: it comes down and goes back up with them, bid for bid where it stood
  let r2 = await round(W, disk, 'wall', { tick: W.tick - 400 }); assert.equal(r2.engines.wall.action, 'standing'); assert.equal(disk.book.wall.adopted, true); const stood = JSON.parse(JSON.stringify(disk.book.wall.ticks));
  P.credit(disk.book, 'wall', 50_000_000n); r2 = await round(W, disk, 'wall', { tick: W.tick - 400 }); assert.equal(r2.engines.wall.action, 'stood'); assert.equal(disk.book.wall.adopted, undefined); assert.equal(await W.X.readOrder(real.wall.nft), null, 'the old order is closed'); assert.equal(r2.engines.wall.rest, lamportsInRungs({ ticks: stood })); assertNeverUp(stood, disk.book.wall.ticks, r2.engines.wall.fresh);
});

test('🧱 a wall taken down behind the book\'s back: written down from the order\'s own history, and never guessed when no node can show it', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); await round(W, sh, 'wall'); const first = sh.book.wall.nft; const before = JSON.parse(JSON.stringify(sh.book));
  // a seller takes the top bids, the market falls 4%: the wall comes down, what it bought is burned, a new wall stands lower. Then the state file is
  // restored from before that round: the book says the first wall stands, and the chain has closed its order
  await W.trade(W.trader, sh.book.pool, { sell: true, amountIn: 300_000_000_000n }); await round(W, sh, 'wall', { tick: W.tick - 400 }); const truth = JSON.parse(JSON.stringify(sh.book)); assert.notEqual(truth.wall.nft, first); assert.equal(await W.X.readOrder(first), null);
  const disk = W.shelf(); Object.assign(disk.book, JSON.parse(JSON.stringify(before))); assert.equal(disk.book.wall.nft, first);
  let r = await round(W, disk, 'wall', { tick: W.tick - 400 }); assert.deepEqual(r.errors, []); const down = truth.log.filter(x => /^wall-(down|cancel|close)$/.test(x.kind)).map(x => x.sig); assert.ok(down.length >= 1);
  assert.deepEqual(disk.book.log.filter(x => /^wall-(down|cancel|close)$/.test(x.kind)).map(x => x.sig), down, 'the take-down is written down from the transactions the order itself shows');
  assert.equal(disk.book.wall.nft, truth.wall.nft, 'and the wall that stands now is found on chain'); assert.equal(disk.book.wall.adopted, true); assert.equal(r.engines.wall.action, 'standing');
  // what the first wall bought had been burned already by the round the book forgot: the book does not burn it twice, and does not owe it
  assert.equal(disk.book.unburnedRaw, '0'); assert.equal(W.coins(W.platform), big(disk.book.dustRaw), 'the wallet holds the dust and nothing to burn'); assert.equal(C.audit(disk.book), 0n);
  const off = W.worth() - (w0 - SOL) - C.budgetOf(disk.book); assert.ok(off > -3_000_000n && off < 3_000_000n, `the wallet and the book agree to within what the forgotten round paid in fees and for moving the price (${off})`);

  // NO NODE KEEPS HISTORY. The order is gone and nobody can show what closed it: nothing is guessed, the other engines go on, and it is asked again
  const sh2 = W.shelf(); const coin = await W.newCoin({ symbol: 'DARK' }); P.credit(sh2.book, 'citadel', 2n * SOL); await round(W, sh2, 'citadel', { l: coin.l }); const snap = JSON.parse(JSON.stringify(sh2.book)); const standing = big(snap.wall.costLamports);
  await W.trade(W.trader, snap.pool, { sell: true, amountIn: 200_000_000_000n, coin: coin.mint }); await round(W, sh2, 'citadel', { l: coin.l, tick: W.tick - 400 }); assert.equal(await W.X.readOrder(snap.wall.nft), null); const disk2 = W.shelf(); Object.assign(disk2.book, JSON.parse(JSON.stringify(snap)));
  const hist = W.X._deps.history; W.X._deps.history = () => []; t.after(() => { W.X._deps.history = hist; });
  r = await round(W, disk2, 'citadel', { l: coin.l, tick: W.tick - 400 }); assert.equal(r.engines.wall.action, 'error'); assert.equal(r.engines.wall.code, 'WALL_LOST'); assert.match(r.errors.join(' '), /no node that keeps history shows the transaction that closed it/);
  assert.ok(disk2.book.wall && disk2.book.wall.missingSince > 0, 'the wall stays in the book'); assert.equal(disk2.book.stats.unexplainedLamports ?? '0', '0'); assert.notEqual(r.engines.bedrock.action, 'error', 'the bedrock goes on'); const b1 = big(disk2.book.budget.wall);
  W.B.advance(3600); r = await round(W, disk2, 'citadel', { l: coin.l, tick: W.tick - 400 }); assert.equal(r.engines.wall.code, 'WALL_LOST'); assert.equal(big(disk2.book.budget.wall), b1, 'an hour later: still nothing guessed, nothing spent');
  // a node with history comes back: the next round reads what closed the order and the book is whole again
  W.X._deps.history = hist; r = await round(W, disk2, 'citadel', { l: coin.l, tick: W.tick - 400 }); assert.deepEqual(r.errors, []); assert.ok(disk2.book.wall && !disk2.book.wall.missingSince); assert.equal(C.audit(disk2.book), 0n); assert.equal(disk2.book.stats.unexplainedLamports ?? '0', '0');

  // and when no node EVER shows it, a day is the limit: the wall is written off as unexplained, said loudly, and the coin goes on with a new one.
  // The SOL is not lost: it came back to the wallet when the order closed. It is the book that no longer claims it
  const sh3 = W.shelf(); const c3 = await W.newCoin({ symbol: 'GONE' }); P.credit(sh3.book, 'wall', SOL); await round(W, sh3, 'wall', { l: c3.l }); const snap3 = JSON.parse(JSON.stringify(sh3.book)); const cost3 = big(snap3.wall.costLamports) - big(snap3.wall.returnedLamports);
  await W.trade(W.trader, snap3.pool, { sell: true, amountIn: 200_000_000_000n, coin: c3.mint }); await round(W, sh3, 'wall', { l: c3.l, tick: W.tick - 400 }); const disk3 = W.shelf(); Object.assign(disk3.book, JSON.parse(JSON.stringify(snap3))); W.X._deps.history = () => [];
  r = await round(W, disk3, 'wall', { l: c3.l, tick: W.tick - 400 }); assert.equal(r.engines.wall.code, 'WALL_LOST'); W.B.advance(86_400 + 60); const lines = [];
  r = await P.runProRound(c3.l, 'wall', { book: disk3.book, persist: disk3.persist, marketTick: W.tick - 400, log: x => lines.push(x) }); assert.equal(big(disk3.book.stats.unexplainedLamports), cost3, 'what the wall held is written off, to the lamport'); assert.ok(lines.some(x => /written off as unexplained/.test(x)));
  assert.equal(disk3.book.log.some(x => x.kind === 'wall-lost'), true); assert.equal(C.audit(disk3.book), 0n, 'the audit still closes: the write-off is a line of its own'); assert.ok(big(disk3.book.budget.wall) < 30_000_000n, 'the written-off SOL is not put back into a budget by guesswork');
});

test('⛰ bedrock: SOL locked under the price buys the dip and sells it back, its fees go under the price again, and it can never leave', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'bedrock', 2n * SOL);
  let r = await round(W, sh, 'bedrock'); assert.equal(r.engines.bedrock.action, 'locked'); const book = sh.book; const band = C.bandUnder(C.alignDown(W.tick, 100), 1000); assert.deepEqual(book.bedrock.bands.map(b => ({ lower: b.lower, upper: b.upper })), [band]);
  let pos = await W.X.readPosition(book.bedrock.nft); assert.equal(pos.slots.length, 1); assert.equal(pos.slots[0].unlocked, '0'); assert.ok(big(pos.slots[0].locked) > 0n, 'everything deposited is permanently locked');
  assertBooks(W, book, w0, 2n * SOL); assert.ok(big(book.stats.bedrock.lockedLamports) > 1_950_000_000n);
  // the owner itself cannot take it out, by any door the program has: each one is refused, and nothing moves
  const acc = { pool: new PublicKey(book.pool), nftMint: new PublicKey(book.bedrock.nft), owner: W.platform.publicKey, signer: W.platform.publicKey, tokenXMint: W.mint.publicKey, tokenYMint: NATIVE_MINT };
  const ranges = [{ tickLowerId: band.lower, tickUpperId: band.upper }]; const out = { minAmountX: new BN(0), minAmountY: new BN(0), expectedLayoutVersion: null }; const slot0 = W.S.liquidityBitmap([0]); const c0 = W.coins(W.platform), s0 = W.worth();
  const doors = [
    ['all of it, by share', 6037, () => W.client.position.removeLiquidityByBps({ ...acc, tickRanges: ranges, parameters: { ...out, bps: 10_000, bitmap: null } })],
    ['one ten-thousandth, by share', 6037, () => W.client.position.removeLiquidityByBps({ ...acc, tickRanges: ranges, parameters: { ...out, bps: 1, bitmap: slot0 } })],
    ['all of it, by amount', 6000, () => W.client.position.removeLiquidity({ ...acc, tickRanges: ranges, parameters: { ...out, bitmap: slot0, liquidities: [new BN(pos.slots[0].locked)] } })],
    ['one unit, by amount', 6000, () => W.client.position.removeLiquidity({ ...acc, tickRanges: ranges, parameters: { ...out, bitmap: slot0, liquidities: [new BN(1)] } })],
    ['closing the position', 6033, () => W.client.position.closePosition({ pool: acc.pool, owner: acc.owner, nftMint: acc.nftMint, rentReceiver: acc.owner, tickRanges: ranges })],
    ['removing its band', 6037, () => W.client.position.removePosition({ pool: acc.pool, owner: acc.owner, signer: acc.owner, nftMint: acc.nftMint, rentReceiver: acc.owner, tickRanges: ranges, parameters: { bitmap: slot0, expectedLayoutVersion: null } })],
  ];
  for (const [door, code, build] of doors) { const b = await build(); await assert.rejects(() => W.B.send(b.tx, [W.platform]), new RegExp(`Custom\\(${code}\\)`), door); assert.equal(W.coins(W.platform), c0, door); assert.ok(W.worth() <= s0, `${door}: nothing came out`); assert.equal((await W.X.readPosition(book.bedrock.nft)).slots[0].locked, pos.slots[0].locked, door); }
  const failed = s0 - W.worth(); assert.ok(failed < 500_000n, 'the refused attempts cost their network fees and nothing else');
  // the control: the very same call takes the money out of a position that is NOT locked (another wallet's, in the same band)
  { const nft = Keypair.generate(); const mine = { ...acc, nftMint: nft.publicKey, owner: W.lp.publicKey, signer: W.lp.publicKey }; const o = await W.client.position.openPosition({ pool: acc.pool, owner: W.lp.publicKey, payer: W.lp.publicKey, nftMint: nft.publicKey, tickRanges: ranges }); await W.B.send(o.tx, [W.lp, nft]);
    const a = await W.client.position.addLiquidityImbalance({ ...mine, tickRanges: ranges, parameters: { maxAmountX: null, maxAmountY: new BN('500000000'), slippage: { sqrtPriceSlippage: null, minLiquidity: null }, expectedLayoutVersion: null, index: 0 } }); await W.B.send(a.tx, [W.lp]);
    const before = BigInt(W.B.lamports(W.lp.publicKey)); const rm = await W.client.position.removeLiquidityByBps({ ...mine, tickRanges: ranges, parameters: { ...out, bps: 10_000, bitmap: null } }); await W.B.send(rm.tx, [W.lp]); assert.ok(BigInt(W.B.lamports(W.lp.publicKey)) - before > 499_000_000n, 'unlocked liquidity does come out through the first door'); }
  // a dump goes through the band (the bedrock buys), then the price comes back (it sells again): fees both ways, in SOL
  const dump = await W.trade(W.trader, book.pool, { sell: true, amountIn: 3_000_000_000_000n }); assert.ok(dump.tick < band.upper && dump.tick >= band.lower, 'the price is inside the band'); await W.trade(W.trader, book.pool, { sell: false, amountIn: 900_000_000n });
  const fees = await W.X.buildClaimFees({ pool: book.pool, coinMint: W.l.mint, nftMint: book.bedrock.nft }); assert.ok(fees.feeY > 5_000_000n, `the band earned ${fees.feeY} lamports`); assert.equal(fees.feeX, 0n, 'fees are taken in SOL only');
  // the next round claims them. Alone they are under a deposit's minimum, so they wait in the budget; with the next fees they go under the price
  // again, locked. The band under the new price is a new slot of the same position.
  const now = (await W.X.readPool(book.pool)).tick; r = await round(W, sh, 'bedrock', { tick: now }); assert.equal(r.engines.bedrock.action, 'waiting'); assert.ok(big(book.stats.bedrock.feesLamports) >= fees.feeY - 30_000n && big(book.stats.bedrock.feesLamports) <= fees.feeY, 'claimed, less the network fee');
  assert.ok(big(book.budget.bedrock) >= fees.feeY, 'the fees are in the budget'); const b1 = big(book.budget.bedrock); P.credit(book, 'bedrock', 50_000_000n); r = await round(W, sh, 'bedrock', { tick: now }); assert.equal(r.engines.bedrock.action, 'locked'); assert.ok(r.engines.bedrock.lamports > b1 + 40_000_000n - 12_000_000n, 'the fees went back under the price with the new money');
  pos = await W.X.readPosition(book.bedrock.nft); assert.equal(pos.slots.length, book.bedrock.bands.length); assert.ok(pos.slots.every(s => s.unlocked === '0'), 'what was compounded is locked too');
  const under = C.bandUnder(Math.min(now, now), 1000); assert.ok(book.bedrock.bands.some(b => C.sameBand(b, under))); assert.equal(book.stats.bedrock.deposits, 2);
  assert.equal(w0 - W.worth() - failed, 2n * SOL + 50_000_000n - big(book.budget.bedrock), 'the wallet and the book agree (the refused withdrawal above paid its own network fee)'); assert.equal(C.audit(book), 0n); assertSizes(W);
  // with nothing new and no fee worth a transaction, it waits
  const sent = W.B.sent.length; r = await round(W, sh, 'bedrock', { tick: now }); assert.equal(r.engines.bedrock.action, 'waiting'); assert.equal(W.B.sent.length, sent);
});

test('⛰ NEVER LOCKED AT A STALE PRICE: a pool somebody made at a tenth of the market, and an offer parked in the way', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const stranger = W.trader; const market = W.tick; const low = C.alignDown(market - 23_000, 100); /* a tenth of the market's price */
  // 1. A stranger creates the coin's launch pool first: Ember's own parameters to the letter, the platform named as creator (a creator does not sign), and a
  //    starting price a tenth of the market's. It passes the inspection, as it must: it IS the pool Ember would have made. What matters is where things are put
  const mk = await W.client.pool.initializeLaunchPool({ tokenXMint: W.mint.publicKey, tokenYMint: NATIVE_MINT, creator: W.platform.publicKey, payer: stranger.publicKey, parameters: await W.X.poolSpec(low) }); await W.B.send(mk.tx, [stranger]);
  const insp = await W.X.inspectPool(W.l.mint); assert.deepEqual([insp.usable, insp.farmable, insp.tick], [true, true, low]); const pool = new PublicKey(insp.address);
  const rest = async (tick, atoms) => { const nft = Keypair.generate(); const o = await W.client.limitOrder.openLimitOrder({ pool, nftMint: nft.publicKey, owner: stranger.publicKey, payer: stranger.publicKey, tokenMint: W.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN(String(atoms)), relativeTick: null, ticks: [{ id: tick, amount: new BN(String(atoms)) }] } }); await W.B.send(o.tx, [stranger, nft]); return nft; };
  await rest(C.alignDown(market, 100) + 1800, BigInt(Math.ceil(3_000_000 / C.priceOfTick(market + 1800)))); /* and an order 20% over the market, the kind that used to keep the pool's price down for good */
  const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'citadel', 10n * SOL); let r = await round(W, sh, 'citadel'); const book = sh.book; assert.equal(book.adopted, true); assert.deepEqual(r.errors, []);
  let st = await W.X.readPool(book.pool); assert.equal(C.alignDown(st.tick, 100), C.alignDown(market, 100), 'the keeper brought the pool\'s price up to the market: ten times, for the pool\'s fee on a few hundred lamports');
  assert.equal(r.engines.wall.action, 'stood'); assert.equal(book.wall.top, C.alignDown(market, 100) - 100, 'the wall stands right under the market'); assert.equal(r.engines.bedrock.action, 'locked'); assert.deepEqual([book.bedrock.bands[0].lower, book.bedrock.bands[0].upper], [-80_000, -79_000], 'and the bedrock is locked in the band under the MARKET, not under the price the stranger chose');
  assertBooks(W, book, w0, 10n * SOL, 'made by a stranger:');
  // 2. The same stranger on a BEDROCK coin, and this time an offer of 3,000,000 coins parked UNDER the market, 60% down: too big for a price order to buy through.
  //    A bedrock that waited behind it would wait for good (an offer of a few cents is enough). So its money buys the offer out, at the stranger's own price, burns
  //    what it bought, and the rest is locked under the MARKET in the same round. The trap is a gift here too
  const two = await W.newCoin({ symbol: 'PIN' }); const pool2 = new PublicKey((await W.X.inspectPool(two.l.mint)).address); const low2 = C.alignDown(market - 23_000, 100);
  const mk2 = await W.client.pool.initializeLaunchPool({ tokenXMint: two.mint.publicKey, tokenYMint: NATIVE_MINT, creator: W.platform.publicKey, payer: stranger.publicKey, parameters: await W.X.poolSpec(low2) }); await W.B.send(mk2.tx, [stranger]);
  const parked = C.alignDown(market - 9_200, 100); const park = async (pool, coin) => { const n = Keypair.generate(); const offer = await W.client.limitOrder.openLimitOrder({ pool, nftMint: n.publicKey, owner: stranger.publicKey, payer: stranger.publicKey, tokenMint: coin.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN('3000000000000'), relativeTick: null, ticks: [{ id: parked, amount: new BN('3000000000000') }] } }); await W.B.send(offer.tx, [stranger, n]); return n; };
  const nft2 = await park(pool2, two); const sh2 = W.shelf(); const w1 = W.worth(); P.credit(sh2.book, 'bedrock', 3n * SOL); const logs = []; const supply2 = big((await W.connection.getTokenSupply(two.mint.publicKey)).value.amount); const fair = BigInt(Math.floor(3_000_000_000_000 * C.priceOfTick(market)));
  r = await round(W, sh2, 'bedrock', { l: two.l, log: m => logs.push(m) }); const b2 = sh2.book; assert.deepEqual(r.errors, []); assert.equal(r.engines.bedrock.action, 'locked'); st = await W.X.readPool(b2.pool); assert.equal(C.alignDown(st.tick, 100), C.alignDown(market, 100), 'the pool\'s price is the market\'s, in the first round');
  const burned2 = supply2 - big((await W.connection.getTokenSupply(two.mint.publicKey)).value.amount); assert.ok(burned2 > 2_999_000_000_000n && burned2 <= 3_000_000_000_000n, `all 3,000,000 of his coins were bought and burned (${burned2})`); const paid2 = big(b2.stats.wall.spentLamports);
  assert.ok(paid2 > fair * 38n / 100n && paid2 < fair * 42n / 100n, `for ${paid2} lamports: 40% of what they are worth at the market (${fair})`); assert.deepEqual([b2.bedrock.bands[0].lower, b2.bedrock.bands[0].upper], [-80_000, -79_000], 'and the rest is locked in the band under the MARKET');
  assert.ok(big(b2.stats.bedrock.lockedLamports) > 3n * SOL - paid2 - 40_000_000n, 'everything the offer did not take'); assert.equal(b2.held.bedrock, null); assert.ok(logs.some(m => /of the bedrock's money bought .* offered under the price/.test(m))); assert.equal((await W.X.readOrder(nft2.publicKey)).ticks.length, 1, 'his order is still his to close: it holds SOL now, not coins'); assertBooks(W, b2, w1, 3n * SOL, 'pinned, bought out:');
  // MONEY THAT WAITS, AND A PUMP. Another bedrock coin on a pool the stranger made at a tenth of the market, and this time the keeper has no coin for a price order
  // (another module emptied the wallet's account): the pool's price cannot be brought up, and nothing is locked 90% under the market. The money waits
  const four = await W.newCoin({ symbol: 'WAIT', dust: 0n }); const pool4 = new PublicKey((await W.X.inspectPool(four.l.mint)).address); const mk4 = await W.client.pool.initializeLaunchPool({ tokenXMint: four.mint.publicKey, tokenYMint: NATIVE_MINT, creator: W.platform.publicKey, payer: stranger.publicKey, parameters: await W.X.poolSpec(low2) }); await W.B.send(mk4.tx, [stranger]);
  const sh4 = W.shelf({ dustRaw: 0n }); const w4 = W.worth(); P.credit(sh4.book, 'bedrock', 3n * SOL); const logs4 = [];
  for (let i = 0; i < 3; i++) { r = await round(W, sh4, 'bedrock', { l: four.l, log: m => logs4.push(m) }); W.B.advance(900); assert.equal(r.engines.bedrock.action, 'waiting', `round ${i + 1}`); assert.match(r.engines.bedrock.why, /nothing is locked at a stale price/); }
  const b4 = sh4.book; assert.equal(b4.stats.bedrock.lockedLamports, '0', 'NOTHING was locked 90% under the market'); assert.equal(b4.bedrock, null, 'not even a position was paid for'); assert.ok(big(b4.budget.bedrock) > 2_985_000_000n, 'the money waits in its budget');
  st = await W.X.readPool(b4.pool); assert.equal(st.tick, low2, 'the pool\'s price is where the stranger put it'); assert.equal(b4.held.bedrock, market, 'and the book remembers the price the money has been waiting at'); assert.ok(logs4.some(m => /no coin for the price order/.test(m))); assertBooks(W, b4, w4, 3n * SOL, 'waiting:');
  // WHILE IT WAITS the coin's own market is pushed up 25% and held, and the stranger rests coins for sale between the price the money waited at and the pumped one.
  // The coin for a price order is back (the router buys it with the next pot). The money that waited is locked under the price it waited at, not under the pumped
  // one, and it buys nothing above that price: a pump staged while money waits lifts nothing
  const { createTransferInstruction, createAssociatedTokenAccountIdempotentInstruction } = await import('@solana/spl-token'); const ata4 = getAssociatedTokenAddressSync(four.mint.publicKey, W.platform.publicKey);
  await W.B.send(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(stranger.publicKey, ata4, W.platform.publicKey, four.mint.publicKey), createTransferInstruction(getAssociatedTokenAddressSync(four.mint.publicKey, stranger.publicKey), ata4, stranger.publicKey, 5_000_000_000n)), [stranger]); b4.dustRaw = '5000000000';
  const above = C.alignDown(market + 1000, 100); const an = Keypair.generate(); const atoms4 = BigInt(Math.floor(50_000_000 / C.priceOfTick(above))); const ao = await W.client.limitOrder.openLimitOrder({ pool: pool4, nftMint: an.publicKey, owner: stranger.publicKey, payer: stranger.publicKey, tokenMint: four.mint.publicKey, parameters: { isAskSide: true, maxAmount: new BN(String(atoms4)), relativeTick: null, ticks: [{ id: above, amount: new BN(String(atoms4)) }] } }); await W.B.send(ao.tx, [stranger, an]);
  W.B.advance(3600); r = await round(W, sh4, 'bedrock', { l: four.l, tick: market + 2231 }); st = await W.X.readPool(b4.pool); assert.equal(C.alignDown(st.tick, 100), C.alignDown(market, 100), 'the keeper brings the pool\'s price to the price the money waited at: that is where it is locked, and no further for its sake'); assert.equal(r.engines.bedrock.action, 'locked');
  assert.deepEqual([b4.bedrock.bands[0].lower, b4.bedrock.bands[0].upper], [-80_000, -79_000], 'the band under the price the money waited at, where it would have been locked had nobody stood in the way'); assert.equal(b4.held.bedrock, null, 'nothing waits any more');
  assert.equal(b4.stats.wall.spentLamports, '0', 'and it bought nothing: his offer stands above the price that money waited at'); assert.equal((await W.X.readOrder(an.publicKey)).ticks[0].amount, atoms4.toString()); assertBooks(W, b4, w4, 3n * SOL, 'unpinned:');
  // 3. The same trap on a coin with a WALL. Its new money buys the parked offer out, at the stranger's own price, 60% under the market, and burns it; the price
  //    order then brings the pool to the market, and everything stands where it should, in the first round. The trap is a gift
  const three = await W.newCoin({ symbol: 'GIFT' }); const pool3 = new PublicKey((await W.X.inspectPool(three.l.mint)).address); const mk3 = await W.client.pool.initializeLaunchPool({ tokenXMint: three.mint.publicKey, tokenYMint: NATIVE_MINT, creator: W.platform.publicKey, payer: stranger.publicKey, parameters: await W.X.poolSpec(low2) }); await W.B.send(mk3.tx, [stranger]);
  const nft3 = await park(pool3, three); const sh3 = W.shelf(); const w2 = W.worth(); P.credit(sh3.book, 'citadel', 10n * SOL); const supply0 = big((await W.connection.getTokenSupply(three.mint.publicKey)).value.amount); const s0 = BigInt(W.B.lamports(stranger.publicKey));
  r = await round(W, sh3, 'citadel', { l: three.l }); const b3 = sh3.book; assert.deepEqual(r.errors, []); st = await W.X.readPool(b3.pool); assert.equal(C.alignDown(st.tick, 100), C.alignDown(market, 100), 'the pool\'s price is the market\'s');
  const burned = supply0 - big((await W.connection.getTokenSupply(three.mint.publicKey)).value.amount); assert.ok(burned > 2_999_000_000_000n && burned <= 3_000_000_000_000n, `all 3,000,000 of his coins were bought and burned (${burned})`); const paidFor = big(b3.stats.wall.spentLamports); const fairWorth = BigInt(Math.floor(3_000_000_000_000 * C.priceOfTick(market)));
  assert.ok(paidFor > fairWorth * 38n / 100n && paidFor < fairWorth * 42n / 100n, `for ${paidFor} lamports: 40% of what they are worth at the market (${fairWorth})`); assert.equal(r.engines.wall.action, 'stood'); assert.equal(b3.wall.top, C.alignDown(market, 100) - 100, 'what is left of the wall\'s half stands right under the market');
  assert.equal(r.engines.bedrock.action, 'locked'); assert.deepEqual([b3.bedrock.bands[0].lower, b3.bedrock.bands[0].upper], [-80_000, -79_000]); assert.equal((await W.X.readOrder(nft3.publicKey)).ticks.length, 1, 'his order is still his to close: it holds SOL now, not coins'); assertBooks(W, b3, w2, 10n * SOL, 'the trap:'); assertSizes(W);
});

test('⛰ a deposit or a position the book lost is found on chain and charged: the same SOL is never locked twice', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'bedrock', 2n * SOL); let r = await round(W, sh, 'bedrock'); assert.equal(r.engines.bedrock.action, 'locked'); const truth = JSON.parse(JSON.stringify(sh.book)); const liq = (await W.X.readPosition(truth.bedrock.nft)).slots[0].liquidity; assert.equal(truth.bedrock.bands[0].liq, liq, 'the book keeps what the chain says the band holds');
  // 1. the book is an older copy: it knows the position and not the deposit (its 2 SOL are still in its budget)
  const before = sh.saved.findLast(b => b.bedrock && b.stats.bedrock.deposits === 0 && !b.journal); assert.ok(before && big(before.budget.bedrock) > 1_900_000_000n); const old = W.shelf(); Object.assign(old.book, JSON.parse(JSON.stringify(before)));
  r = await round(W, old, 'bedrock'); assert.equal(r.engines.bedrock.action, 'waiting', 'the deposit is found and charged; nothing is left to lock'); assert.equal((await W.X.readPosition(truth.bedrock.nft)).slots[0].liquidity, liq, 'locked ONCE');
  const found = old.book.log.find(x => x.kind === 'bed-found'); assert.ok(found && found.estimated); const off = big(old.book.stats.bedrock.lockedLamports) - big(truth.stats.bedrock.lockedLamports); assert.ok(off > -2_000n && off < 2_000n, `charged what was locked, to ${off} lamports`); assert.equal(old.book.bedrock.bands[0].liq, liq);
  assert.ok(big(old.book.budget.bedrock) < 30_000_000n); const gap = (w0 - W.worth()) - (2n * SOL - C.budgetOf(old.book)); assert.ok(gap > -30_000n && gap < 30_000n, `the older book and the wallet agree again, to ${gap} lamports`);
  // 2. the book is older still: it knows the pool and nothing else. The position is found by reading the first numbers a position of this key can have
  const bare = sh.saved.findLast(b => b.pool && !b.bedrock && !b.journal); assert.ok(bare); const older = W.shelf(); Object.assign(older.book, JSON.parse(JSON.stringify(bare))); const sent = W.B.sent.length;
  r = await round(W, older, 'bedrock'); assert.equal(r.engines.bedrock.action, 'waiting'); assert.equal(older.book.bedrock.nft, truth.bedrock.nft, 'adopted, not opened a second time'); assert.equal(older.book.bedrock.adopted, true); assert.equal(W.B.sent.length, sent, 'and nothing was sent');
  const adopted = older.book.log.find(x => x.kind === 'bed-adopted'); assert.ok(adopted.sig && !adopted.estimated, 'what opening it cost is read from the transaction that opened it'); assert.equal(older.book.seqs.bedrock, 1); assert.equal((await W.X.scanPositions(truth.pool, 'bedrock', 16)).length, 1);
  const gap2 = (w0 - W.worth()) - (2n * SOL - C.budgetOf(older.book)); assert.ok(gap2 > -30_000n && gap2 < 30_000n, `to ${gap2} lamports`); assert.equal(C.audit(older.book), 0n);
});

test('🌾 the farm: no day for nobody, a small first day, then days sized on the liquidity the chain says stayed', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'farm', 5n * SOL);
  // nobody provides liquidity: no day, and the reward slot is not even paid for
  let r = await round(W, sh, 'farm'); const book = sh.book; assert.equal(r.engines.farm.action, 'waiting'); assert.match(r.engines.farm.why, /nobody provides liquidity/); assert.equal((await W.X.readFarm(book.pool)).initialized, false); assert.equal(book.farm, null);
  // a provider comes: 20 SOL and the coin beside it, 5% each side. About 4 SOL of that sits in the price's own tick, so a day may pay 0.4 SOL. The FIRST day is a small one all the same
  const a = await lpIn(W, book.pool, 20n * SOL); const st = await W.X.readPool(book.pool); assert.equal(big(st.liquidity), a.liq); const inTick = C.tickValue(a.liq, st.tick, 100); assert.ok(inTick > 3_900_000_000n && inTick < 4_200_000_000n, `${inTick}`);
  r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'funded'); assert.equal(r.engines.farm.probe, true); const day1 = big(book.farm.lamports); assert.ok(day1 <= C.PRO_POLICY.farm.probeLamports && day1 > C.PRO_POLICY.farm.probeLamports - 5n, `a first day of ${day1}`);
  let farm = await W.X.readFarm(book.pool); assert.equal(farm.initialized, true); assert.equal(farm.mint, NATIVE_MINT.toBase58()); assert.equal(farm.authority, W.platform.publicKey.toBase58()); assert.equal(farm.endTime - farm.openTime, 86_400); assert.equal(farm.endTime, book.farm.endTime);
  assert.equal(big(W.B.tokenOf(farm.vault).amount), day1, 'the day is in the reward vault'); assert.equal(big(book.farm.ref), a.liq, 'sized on the liquidity in range'); assert.equal(book.farm.growth0, '0'); assertBooks(W, book, w0, 5n * SOL);
  // while the day runs nothing more is funded: the budget waits
  W.B.advance(600); const sent = W.B.sent.length; r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'streaming'); assert.equal(W.B.sent.length, sent);
  // six hours in, the provider steps out for six hours, then comes back for the rest of the day
  W.B.advance(6 * 3600 - 600 + 120); await lpOut(W, a); W.B.advance(6 * 3600); const b = await lpIn(W, book.pool, 20n * SOL); assert.ok(b.liq > a.liq * 99n / 100n && b.liq < a.liq * 101n / 100n); W.B.advance(12 * 3600 + 300); // the day is over
  const earned = await lpReward(W, a) + await lpReward(W, b); assert.ok(earned > day1 * 74n / 100n && earned < day1 * 76n / 100n, `the provider earned ${earned} of ${day1}: eighteen hours of twenty-four`);
  // the next round: the six empty hours come back, the chain says what was in range over the day (the provider's liquidity: the hours nobody was there do not
  // count against it), and the next day is sized on that. It is no longer a first day: a tenth of what that liquidity holds in the price's tick
  r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'funded'); assert.equal(r.engines.farm.probe, undefined); const back = big(book.stats.farm.returnedLamports); assert.ok(back > day1 * 24n / 100n && back < day1 * 26n / 100n, `${back} came back`);
  const truth = big(book.farmTruth.liquidity); assert.ok(truth > a.liq * 99n / 100n && truth < a.liq * 101n / 100n, `the chain reports ${truth} against the provider's ${a.liq}`); assert.deepEqual(book.farmTrust, { strikes: 0, until: 0 });
  const day2 = big(book.farm.lamports); const cap = C.tickValue(b.liq < truth ? b.liq : truth, (await W.X.readPool(book.pool)).tick, 100) / 10n; assert.ok(day2 > cap - 5n && day2 <= cap, `day two is ${day2}, the cap ${cap}`); assert.ok(day2 > 390_000_000n && day2 < 420_000_000n);
  assert.equal(book.stats.farm.days, 2); farm = await W.X.readFarm(book.pool); assert.equal(farm.endTime, book.farm.endTime); assert.ok(farm.openTime > W.B.now()); assert.equal(book.farm.growth0, farm.growth); assertBooks(W, book, w0, 5n * SOL, 'day 2:'); assertSizes(W);
  // a budget under a day's minimum waits, and so does the slot
  const W2 = await W.newCoin({ symbol: 'TWO' }); const sh2 = W.shelf(); P.credit(sh2.book, 'farm', 25_000_000n); const r2 = await round(W, sh2, 'farm', { l: W2.l }); assert.equal(r2.engines.farm.action, 'waiting'); assert.equal((await W.X.readFarm(sh2.book.pool)).initialized, false);
});

test('🌾 THE DUST: a position of a few lamports gets no day, and liquidity that shows up for the first day and leaves takes that small day and nothing after', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'farm', 5n * SOL); let r = await round(W, sh, 'farm'); const book = sh.book;
  // 0.00004 SOL of liquidity in the price's own tick, the whole of the coin's fees waiting: this position used to take 4.98 of a 4.98 SOL day
  const dust = await lpIn(W, book.pool, 20_000n, 100, W.trader); assert.ok(dust.liq < 1_000_000_000n, `a dust position (${dust.liq})`); r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'waiting'); assert.match(r.engines.farm.why, /thin/); assert.equal((await W.X.readFarm(book.pool)).initialized, false); assert.equal(big(book.budget.farm) > 4_980_000_000n, true);
  // a crowd shows up for the sizing: a first day is funded, a small one. The crowd leaves the same minute; the dust stays and takes the day
  const crowd = await lpIn(W, book.pool, 20n * SOL); r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'funded'); assert.equal(r.engines.farm.probe, true); const day1 = big(book.farm.lamports); assert.ok(day1 <= C.PRO_POLICY.farm.probeLamports); await lpOut(W, crowd);
  W.B.advance(86_400 + 600); const took = await lpReward(W, dust); assert.ok(took > day1 - 200_000n && took <= day1, `the dust took ${took} of ${day1}`);
  // the chain says what was in range over that day: the dust. The next day is not funded, and first days pause
  r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'waiting'); const truth = big(book.farmTruth.liquidity); assert.ok(truth < dust.liq * 2n && truth >= dust.liq, `the chain reports ${truth}: the dust (${dust.liq}), not the crowd (${crowd.liq})`);
  assert.equal(book.farmTrust.strikes, 1); assert.ok(book.farmTrust.until > W.B.now() + 86_000); assert.equal(book.stats.farm.days, 1);
  // the crowd comes back the next hour: still nothing while the pause runs (yesterday says dust, and that is what counts)
  const again = await lpIn(W, book.pool, 20n * SOL); W.B.advance(3600); r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'waiting'); assert.match(r.engines.farm.why, /thin|did not stay/);
  // two days later the truth of that day is old: a first day is tried again, small again. Had the crowd stayed, the day after would be a real one
  W.B.advance(2 * 86_400); r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'funded'); assert.equal(r.engines.farm.probe, true); assert.ok(big(book.farm.lamports) <= C.PRO_POLICY.farm.probeLamports);
  W.B.advance(86_400 + 600); r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'funded'); assert.equal(r.engines.farm.probe, undefined, 'the liquidity stayed: a real day'); assert.ok(big(book.farm.lamports) > 390_000_000n); assert.equal(book.farmTrust.strikes, 0);
  // what the trick took out of 5 SOL of the coin's fees: one small day
  const paidOut = big(book.stats.farm.fundedLamports) - big(book.stats.farm.returnedLamports) - big(book.farm.lamports); assert.ok(took <= C.PRO_POLICY.farm.probeLamports && paidOut < 2n * C.PRO_POLICY.farm.probeLamports + 1000n, `${took} taken by the dust`); assertBooks(W, book, w0, 5n * SOL, 'after the trick:'); await lpOut(W, again);
});

test('🌾 a day somebody earned in full: nothing comes back, the next day is funded all the same, and a provider who collects late loses nothing', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'farm', SOL); let r = await round(W, sh, 'farm'); const book = sh.book;
  // a provider is in range before the day is funded and stays the whole day
  const a = await lpIn(W, book.pool, 20n * SOL); r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'funded'); const day = big(book.farm.lamports); W.B.advance(86_400 + 900);
  // the day is over and the provider has not collected. The round's collection finds nothing to take back and costs its network fee; day two follows
  r = await round(W, sh, 'farm'); assert.equal(r.engines.farm.action, 'funded'); assert.deepEqual(r.errors, []); assert.equal(book.stats.farm.returnedLamports, '0'); assert.equal(book.stats.farm.days, 2); assert.deepEqual(book.log.slice(-2).map(x => x.kind), ['farm-return', 'farm-fund']); assertBooks(W, book, w0, SOL, 'day 2:');
  // collecting day one after day two was funded: all of it is still the provider's, and the vault keeps exactly day two
  const got = await lpReward(W, a); assert.ok(got > day - 100_000n && got <= day, `the provider collected ${got} of ${day} (less the network fee of collecting)`); const farm = await W.X.readFarm(book.pool); const vault = big(W.B.tokenOf(farm.vault).amount); assert.ok(vault >= big(book.farm.lamports) && vault - big(book.farm.lamports) < 100_000n, 'day two is whole');
});

test('🏰 citadel: half to the wall, three tenths to the bedrock, a fifth to the farm, each on its own budget', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); const s = P.credit(sh.book, 'citadel', 2n * SOL); assert.deepEqual(s, { wall: SOL, bedrock: 600_000_000n, farm: 400_000_000n });
  const r = await round(W, sh, 'citadel'); assert.equal(r.engines.wall.action, 'stood'); assert.equal(r.engines.bedrock.action, 'locked'); assert.equal(r.engines.farm.action, 'waiting', 'the farm\'s fifth waits for somebody to provide liquidity: a day is never streamed to nobody'); assert.deepEqual(r.errors, []); const book = sh.book;
  assert.ok(lamportsInRungs(book.wall) > 930_000_000n); assert.ok(big(book.stats.bedrock.lockedLamports) > 570_000_000n); assert.equal(big(book.budget.farm), 400_000_000n); assertBooks(W, book, w0, 2n * SOL);
  // the bedrock band lies under the wall's reach or beside it, both on the same pool; one engine's trouble leaves the others alone
  assert.equal((await W.X.readPosition(book.bedrock.nft)).pool, book.pool); assert.equal((await W.X.readOrder(book.wall.nft)).pool, book.pool);
  const sum = P.bookSummary(book, 'citadel', { now: W.B.now() + 200, solUsd: 150 }); assert.ok(sum.wall.standingSol > 0.93 && sum.bedrock.lockedSol > 0.57 && sum.farm.live === false && sum.waitingSol > 0.4); assertSizes(W);
  // a Citadel whose first pot is small: the pool is every engine's, so the bedrock and the farm chip in when the wall's half does not cover it
  { const small = await W.newCoin({ symbol: 'SMALL' }); const s2 = W.shelf(); P.credit(s2.book, 'citadel', 21_000_000n); assert.equal(s2.book.budget.wall, '10500000'); const r2 = await round(W, s2, 'citadel', { l: small.l }); assert.deepEqual(r2.errors, []); assert.ok(s2.book.pool, 'the pool is created, not refused for a wall budget of half the pot'); assert.equal(r2.engines.wall.action, 'waiting'); assert.equal(C.audit(s2.book), 0n); assert.ok(C.budgetOf(s2.book) > 7_000_000n && C.ENGINES.every(e => big(s2.book.budget[e]) >= 0n)); }
});

test('🏰 the stream the coin\'s own locked bedrock earns comes back to the farm: nobody else can collect it, and it is not left lying', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'citadel', 20n * SOL); let r = await round(W, sh, 'citadel'); const book = sh.book; assert.equal(r.engines.farm.action, 'waiting'); const band = book.bedrock.bands[0];
  // the market falls: sellers go through the wall's upper bids and into the bedrock's band. Locked liquidity is liquidity in range like any other while the price is inside it
  const sale = await W.trade(W.trader, book.pool, { sell: true, amountIn: 20_000_000_000_000n }); assert.ok(sale.tick < band.upper && sale.tick >= band.lower, `the price (${sale.tick}) is inside the band`); W.B.advance(900);
  r = await round(W, sh, 'citadel', { tick: sale.tick }); assert.equal(r.engines.wall.action, 'stood'); assert.equal(r.engines.farm.action, 'funded', 'the bedrock is in range: a first, small day'); assert.equal(r.engines.farm.probe, true); const day = big(book.farm.lamports); const f0 = big(book.budget.farm);
  // the day passes with nobody but the bedrock in range. All of the stream went to the platform's own locked position, which no engine used to collect from
  W.B.advance(86_400 + 600); r = await round(W, sh, 'citadel', { tick: (await W.X.readPool(book.pool)).tick }); assert.deepEqual(r.errors, []);
  const back = book.log.filter(x => x.kind === 'bed-reward'); assert.equal(back.length, 1); assert.ok(big(back[0].lamports) > day - 200_000n && big(back[0].lamports) <= day, `${back[0].lamports} of a day of ${day} came back from the bedrock`); assert.equal(back[0].engine, 'farm');
  assert.ok(big(book.stats.farm.returnedLamports) > day - 200_000n); assert.equal(r.engines.farm.action, 'funded'); assert.equal(r.engines.farm.probe, undefined); assert.equal(book.stats.farm.days, 2); assert.ok(big(book.budget.farm) + big(book.farm.lamports) > f0 + day - 400_000n, 'the farm has its money again, less the network fees');
  assert.equal(big(book.farmTruth.liquidity) > 0n, true); assert.equal(book.farmTrust.strikes, 0); assertBooks(W, book, w0, 20n * SOL, 'after the bedrock\'s day:'); assertSizes(W);
  // a coin leaving its module collects it too
  W.B.advance(86_400 + 600); const u = await P.unwind(W.l, { book, persist: sh.persist, log: quiet }); assert.equal(book.log.filter(x => x.kind === 'bed-reward').length, 2); assert.equal(C.budgetOf(book), 0n); assert.equal(C.audit(book), 0n); assert.ok(u.lamports > 0n);
});

test('a launch pool somebody else created is inspected, never trusted', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const S = W.S; const griefer = W.trader; const tick0 = C.alignDown(W.tick, 100); const base = await W.X.poolSpec(tick0);
  const make = async (coin, parameters, { x = coin.mint.publicKey, y = NATIVE_MINT, creator = griefer.publicKey } = {}) => { const r = await W.client.pool.initializeLaunchPool({ tokenXMint: x, tokenYMint: y, creator, payer: griefer.publicKey, parameters }); await W.B.send(r.tx, [griefer]); return r.pool.toBase58(); };
  const now = new BN(W.B.now());
  const cases = [
    ['SOL as token X', async c => make(c, { ...base, initialSqrtPrice: S.getSqrtPriceFromTickId(-tick0), collectFeeMode: S.CollectFeeMode.OutputToken }, { x: NATIVE_MINT, y: c.mint.publicKey }), /SOL as token X/],
    ['an activation gate', async c => make(c, { ...base, activationPoint: now.addn(3600), extensions: S.encodePoolExtensions([S.PoolExtension.LiquidityMining, S.PoolExtension.ActivationAccess]), poolActivation: { whitelistedSwap: PublicKey.default, whitelistedAddLiquidity: griefer.publicKey, whitelistedRemoveLiquidity: griefer.publicKey, activations: [S.openActivationParameters(), S.timeBasedActivationParameters({ swapPoint: now.addn(3600), addLiquidityPoint: now.addn(600), removeLiquidityPoint: now.addn(2_000_000) })] } }), /activation gate/],
    ['a 5% fee', async c => make(c, { ...base, poolFees: { baseFeeParameter: S.fixedBaseFeeParameters(500), dynamicFeeParameter: null } }), /fee is 5\.00%/],
    ['a scheduled fee', async c => make(c, { ...base, poolFees: { baseFeeParameter: S.timeSchedulerBaseFeeParameters({ baseFeeMode: S.BaseFeeMode.TimeSchedulerLinear, startingBaseFeeBps: 9000, endingBaseFeeBps: 50, numberOfPeriod: 10, totalDuration: 86_400 }), dynamicFeeParameter: null } }), /scheduled fee/],
    ['fees in the coin', async c => make(c, { ...base, collectFeeMode: S.CollectFeeMode.OutputToken }), /fees in the coin/],
    /* Ember's own fee, and a volatility surcharge that climbs to 99% once the price has moved 3%: a wall behind it would buy for nothing */
    ['a 99% surcharge', async c => make(c, { ...base, poolFees: { baseFeeParameter: S.fixedBaseFeeParameters(50), dynamicFeeParameter: { maxVolatilityAccumulator: 3_000_000, variableFeeControl: 11_000_000, filterPeriod: 1, decayPeriod: 3600, reductionFactor: 10_000, minDeltaTickForSignificantSwap: 1 } } }), /volatility surcharge/],
    ['no surcharge at all', async c => make(c, { ...base, poolFees: { baseFeeParameter: S.fixedBaseFeeParameters(50), dynamicFeeParameter: null } }), /volatility surcharge/],
    ['ten ticks a step', async c => make(c, { ...base, tickSpacing: 10 }), /tick spacing is 10/],
    ['a 2% fee', async c => make(c, { ...base, poolFees: { baseFeeParameter: S.fixedBaseFeeParameters(200), dynamicFeeParameter: base.poolFees.dynamicFeeParameter } }), /fee is 2\.00%, Ember's is 0\.50%/],
  ];
  for (const [name, build, why] of cases) {
    const coin = await W.newCoin({ symbol: name }); const pool = await build(coin); const insp = await W.X.inspectPool(coin.l.mint); assert.equal(insp.address, pool, `${name}: one launch pool per pair, whoever came first`); assert.equal(insp.exists, true); assert.equal(insp.usable, false, name); assert.match(insp.why, why, name);
    assert.deepEqual(await P.poolCheck(coin.l, C.emptyBook()), { ok: false, why: insp.why, exists: true, farmable: false }, name);
    const sh = W.shelf(); P.credit(sh.book, 'wall', SOL); const w0 = W.worth(); await assert.rejects(() => round(W, sh, 'wall', { l: coin.l }), e => e.code === 'POOL_TAKEN' && why.test(e.message), name); assert.equal(sh.book.pool, ''); assert.equal(W.worth(), w0, `${name}: not a lamport went near it`);
  }
  // a pool created by a stranger with EXACTLY Ember's parameters is the pool Ember would have made: usable. Its reward slot is its creator's, not ours to open
  const ok = await W.newCoin({ symbol: 'SAFE' }); const pool = await make(ok, base); const insp = await W.X.inspectPool(ok.l.mint); assert.equal(insp.usable, true); assert.equal(insp.farmable, false);
  const sh = W.shelf(); P.credit(sh.book, 'citadel', 2n * SOL); const r = await round(W, sh, 'citadel', { l: ok.l }); assert.equal(sh.book.pool, pool); assert.equal(sh.book.adopted, true); assert.equal(r.engines.wall.action, 'stood'); assert.equal(r.engines.bedrock.action, 'locked'); assert.equal(r.engines.farm.code, 'NO_FARM');
  assert.equal(sh.book.budget.farm, '0', 'the farm\'s fifth joined the wall instead of waiting for ever'); assert.ok(big(sh.book.budget.wall) >= 400_000_000n); assert.deepEqual(await P.poolCheck(ok.l, sh.book), { ok: true, why: '', exists: true, farmable: false }, 'a pool the book took over keeps being asked whose reward slot it is');
  const shF = W.shelf(); const far = await W.newCoin({ symbol: 'FARM' }); await make(far, base); P.credit(shF.book, 'farm', SOL); const rf = await round(W, shF, 'farm', { l: far.l }); assert.equal(rf.engines.farm.code, 'NO_FARM'); assert.equal(shF.book.budget.farm, String(SOL), 'a farm coin\'s money is untouched: the caller pays its holders instead');
  // a stranger who NAMES the platform as creator gets no power from it: the parameters are what is checked, and safe ones make the pool ours to farm
  const named = await W.newCoin({ symbol: 'NAMED' }); await make(named, base, { creator: W.platform.publicKey }); const shN = W.shelf(); P.credit(shN.book, 'farm', SOL); let rn = await round(W, shN, 'farm', { l: named.l }); assert.equal(rn.engines.farm.action, 'waiting'); assert.equal(rn.engines.farm.code, undefined, 'not refused: it waits for providers like any farm');
  await lpIn(W, shN.book.pool, 20n * SOL, 500, W.lp, named.mint.publicKey);
  rn = await round(W, shN, 'farm', { l: named.l }); assert.equal(rn.engines.farm.action, 'funded', 'the slot is opened by the platform, the creator the pool names');
  await make(await W.newCoin({ symbol: 'NAMED2' }), { ...base, poolFees: { baseFeeParameter: S.fixedBaseFeeParameters(900), dynamicFeeParameter: null } }, { creator: W.platform.publicKey }).then(async () => { const all = [...W.B.known]; assert.ok(all.length > 0); });
});

test('the refusal rules, one by one (pure)', { skip }, async () => {
  const X = await import('../solana/dlmmpro.mjs'); const S = await X.SDK(); const coin = Keypair.generate().publicKey; const fee = n => { const d = Buffer.alloc(31); d.writeBigUInt64LE(BigInt(n)); return [...d]; };
  const good = { tokenXMint: coin, tokenYMint: NATIVE_MINT, poolType: S.PoolType.LaunchPool, extensions: S.encodePoolExtensions([S.PoolExtension.LiquidityMining]), collectFeeMode: S.CollectFeeMode.OnlyY, poolStatus: 0, feeConfig: { baseFee: { baseFeeMode: S.BaseFeeMode.Fixed, data: fee(5_000_000) }, dynamicFee: { ...S.getDynamicFeeParams(50, 1), initialized: 1 } }, partnerFeeBps: 0, tickSpacing: 100 };
  const why = patch => X.poolRefusal({ ...good, ...patch }, { coinMint: coin, S }); assert.equal(why({}), '', 'the pool Ember would have made'); assert.equal(why({ extensions: 0 }), '', 'no mining is safe, only not farmable');
  assert.match(why({ tokenXMint: NATIVE_MINT, tokenYMint: coin }), /token X/); assert.match(why({ tokenYMint: Keypair.generate().publicKey }), /token X/); assert.match(why({ poolType: S.PoolType.Static }), /not a launch pool/);
  assert.match(why({ extensions: S.encodePoolExtensions([S.PoolExtension.ActivationAccess]) }), /activation gate/); assert.match(why({ collectFeeMode: S.CollectFeeMode.OutputToken }), /in the coin/); assert.match(why({ poolStatus: 1 }), /paused/); assert.match(why({ poolStatus: 2 }), /paused/);
  const fc = patch => ({ feeConfig: { ...good.feeConfig, ...patch } }); assert.match(why(fc({ baseFee: { baseFeeMode: S.BaseFeeMode.MarketCapSchedulerLinear, data: fee(5_000_000) } })), /scheduled/);
  // the fee, the tick spacing and the volatility surcharge have to be Ember's own, to the number: "close enough" is how a 99% surcharge got in
  assert.match(why(fc({ baseFee: { baseFeeMode: S.BaseFeeMode.Fixed, data: fee(20_000_000) } })), /fee is 2\.00%, Ember's is 0\.50%/); assert.match(why(fc({ baseFee: { baseFeeMode: S.BaseFeeMode.Fixed, data: fee(5_000_001) } })), /fee is/); assert.match(why(fc({ baseFee: { baseFeeMode: S.BaseFeeMode.Fixed, data: fee(0) } })), /fee is 0\.00%/);
  assert.match(why({ partnerFeeBps: 1 }), /partner/); assert.match(why({ tickSpacing: 1 }), /tick spacing/); assert.match(why({ tickSpacing: 10 }), /tick spacing is 10, Ember's is 100/); assert.match(why({ tickSpacing: 200 }), /tick spacing/);
  for (const k of Object.keys(S.getDynamicFeeParams(50, 1))) assert.match(why(fc({ dynamicFee: { ...good.feeConfig.dynamicFee, [k]: Number(good.feeConfig.dynamicFee[k]) + 1 } })), /volatility surcharge/, k); assert.match(why(fc({ dynamicFee: { maxVolatilityAccumulator: 3_000_000, variableFeeControl: 11_000_000, filterPeriod: 1, decayPeriod: 3600, reductionFactor: 10_000, minDeltaTickForSignificantSwap: 1, initialized: 1 } })), /volatility surcharge/);
  assert.match(why(fc({ dynamicFee: undefined })), /volatility surcharge/); assert.equal(X.poolRefusal(null, { coinMint: coin, S }), 'no pool');
});

test('a coin that leaves its module: the wall comes down, what it bought is burned, the budgets are handed back, the bedrock stays', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'citadel', 2n * SOL); await round(W, sh, 'citadel'); const book = sh.book;
  await W.trade(W.trader, book.pool, { sell: true, amountIn: 800_000_000_000n }); const supply0 = big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); const nft = book.wall.nft;
  const u = await P.unwind(W.l, { book, persist: sh.persist, log: quiet }); assert.equal(book.wall, null); assert.equal(await W.X.readOrder(nft), null); assert.ok(u.burned > 799_000_000_000n); assert.equal(supply0 - big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount), u.burned);
  assert.equal(C.budgetOf(book), 0n, 'nothing is left in the book for the wallet to owe'); assert.ok(u.lamports > 400_000_000n, 'the farm\'s fifth, which never found a provider, is handed back with the rest'); assert.deepEqual(u.left, ['the bedrock position is locked on chain for good']);
  assert.equal(W.worth() - (w0 - 2n * SOL), u.lamports, 'what is handed back is exactly what the wallet holds for the coin'); assert.equal(C.audit(book), 0n); assert.equal(big(book.stats.outLamports), u.lamports);
  assert.ok(big((await W.X.readPosition(book.bedrock.nft)).slots[0].locked) > 0n); const again = await P.unwind(W.l, { book, persist: sh.persist, log: quiet }); assert.equal(again.lamports, 0n); assert.equal(again.burned, 0n);
  // a coin that never got a pool just hands its money back
  const sh2 = W.shelf(); P.credit(sh2.book, 'wall', 123n); assert.equal((await P.unwind(W.l, { book: sh2.book, persist: sh2.persist })).lamports, 123n); assert.equal(C.budgetOf(sh2.book), 0n);
  // ONE PART FAILS, THE REST GOES ON. The node refuses the take-down: what waited in the budgets is handed back all the same, the wall stays in the
  // book as a leftover, and the next wind-down finishes the job
  const half = await W.newCoin({ symbol: 'HALF' }); const sh3 = W.shelf(); P.credit(sh3.book, 'citadel', 2n * SOL); await round(W, sh3, 'citadel', { l: half.l }); const b3 = sh3.book; const waiting = C.budgetOf(b3); assert.ok(waiting > 400_000_000n, 'the farm\'s fifth waits for a provider');
  const real = W.X._deps.send; W.X._deps.send = async () => { throw Object.assign(new Error('preflight: the node is restarting'), { name: 'SendTransactionError' }); }; t.after(() => { W.X._deps.send = real; });
  const u3 = await P.unwind(half.l, { book: b3, persist: sh3.persist, log: quiet }); W.X._deps.send = real; assert.equal(u3.lamports, waiting, 'what waited in the budgets goes back'); assert.ok(u3.left.some(x => /^the wall: preflight/.test(x)), u3.left.join(' | '));
  assert.ok(b3.wall, 'the wall is still the book\'s'); assert.equal(b3.journal, null); assert.equal(C.leftovers(b3, W.B.now()), true, 'and the keeper comes back for it'); assert.equal(C.audit(b3), 0n);
  const u4 = await P.unwind(half.l, { book: b3, persist: sh3.persist, log: quiet }); assert.equal(b3.wall, null); assert.ok(u4.lamports > 950_000_000n, `the wall's SOL follows (${u4.lamports})`); assert.equal(C.budgetOf(b3), 0n); assert.equal(big(b3.handBack), u3.lamports + u4.lamports); assert.equal(C.audit(b3), 0n);
});

test('SOL another module left wrapped in the platform wallet is never booked to a coin', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); const { createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction } = await import('@solana/spl-token'); const { SystemProgram } = await import('@solana/web3.js');
  // half a SOL sits wrapped in the platform's own wSOL account: somebody else's money as far as this coin is concerned
  const wsol = W.X.wsolAta(W.platform.publicKey); await W.B.send(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(W.platform.publicKey, wsol, W.platform.publicKey, NATIVE_MINT), SystemProgram.transfer({ fromPubkey: W.platform.publicKey, toPubkey: wsol, lamports: 500_000_000 }), createSyncNativeInstruction(wsol)), [W.platform]);
  assert.equal(big(W.B.tokenOf(wsol).amount), 500_000_000n); const sh = W.shelf(); const w0 = W.worth(); P.credit(sh.book, 'wall', SOL); await round(W, sh, 'wall');
  assertBooks(W, sh.book, w0, SOL, 'wallet plus wrapped account: the coin paid for its wall and nothing else ·');
  assert.equal(W.B.tokenOf(wsol), null, 'the SDK unwrapped the account, as it does'); await W.trade(W.trader, sh.book.pool, { sell: true, amountIn: 500_000_000_000n }); const tick = (await W.X.readPool(sh.book.pool)).tick; await round(W, sh, 'wall', { tick });
  assertBooks(W, sh.book, w0, SOL, 'after a fill:');
});

test('the coin page: rungs with their prices, bands with what they hold, the day of the farm', { skip }, async t => {
  const W = await proWorld(); t.after(W.cleanup); P._resetProCaches(); const sh = W.shelf(); P.credit(sh.book, 'citadel', 2n * SOL); await round(W, sh, 'citadel');
  const v = await P.proView(W.l, sh.book, 'citadel', { solUsd: 150 }); assert.equal(v.mode, 'citadel'); assert.equal(v.pool, sh.book.pool); assert.equal(v.ready, true); assert.equal(v.live.tick, C.alignDown(W.tick, 100)); assert.equal(v.live.feeBps, 50); assert.ok(Math.abs(v.live.price - C.solPerCoin(v.live.tick)) < 1e-15);
  assert.equal(v.wall.levels.length, 12); assert.ok(v.wall.levels[0].underPct < 0 && v.wall.levels[0].underPct > -1.1, `top rung ${v.wall.levels[0].underPct}% under`); assert.ok(v.wall.levels.at(-1).underPct < -11); assert.ok(Math.abs(v.wall.levels.reduce((a, x) => a + x.sol, 0) - v.wall.standingSol) < 1e-4);
  assert.equal(v.live.bands.length, 1); assert.ok(v.live.bands[0].sol > 0.57 && v.live.bands[0].coin === 0 && v.live.bands[0].locked === true); assert.equal(v.live.farm.initialized, false, 'no day yet: nobody provides liquidity'); assert.equal(v.farm.live, false); assert.ok(v.waitingSol > 0.4);
  assert.ok(v.log.length >= 4 && v.log[0].at >= v.log.at(-1).at, 'newest first'); assert.equal(v.journal, null); assert.equal(JSON.stringify(v).includes('"nft"'), false, 'no key material is involved, and no internal field leaks either');
  const cold = await P.proView(W.l, C.emptyBook(), 'wall'); assert.equal(cold.live, null); assert.equal(cold.ready, false); assert.deepEqual(cold.wall.levels, []);
  assert.equal(P.hasWork(sh.book), true); assert.equal(P.hasWork(C.emptyBook()), false); assert.equal(P.hasWork(null), false);
});
