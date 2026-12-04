// DLMM Pro modules, the router's side (solana/pro-route.mjs): what a visit of the keeper does with a Pro coin's pot. The engine underneath is the
// real one and every transaction is executed by Meteora's real program in LiteSVM (tests/helpers/pro-svm.mjs); what stands in for the rest of
// Ember is small and explicit: the coin's market price, the router that swaps a pair token into SOL, the ledger and the event feed.
//
// Proved here: a pot only becomes SOL once the price has been watched; a pumped price does not lift a wall; a swap into SOL is never lost and
// never counted twice, whatever happens between the broadcast and the bookkeeping; a pool that cannot be used sends the pot to the holders
// with nothing stuck; two visits cannot work one book, and a script asks the keeper instead of working beside it; a coin that leaves its module gets
// every lamport back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transaction, SystemProgram } from '@solana/web3.js';
import { createTransferInstruction, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync as ataOf } from '@solana/spl-token';
import { svmMissing, proWorld, lpIn, lpOut, PublicKey, NATIVE_MINT } from './helpers/pro-svm.mjs';

const missing = svmMissing(); const skip = missing ? `LiteSVM world not available: ${missing}` : false;
process.env.EMBER_DLMM_PRO = '1';
const PR = await import('../solana/pro-route.mjs'); const P = await import('../solana/pro.mjs'); const C = await import('../solana/pro-core.mjs');
const SOL = 1_000_000_000n; const big = v => BigInt(v ?? 0); const quiet = () => {}; const SOL_USD = 150;

/** The rest of Ember, for one world: a market price the test moves, a ledger and a feed that are lists, a router that swaps at $150 a SOL. */
function wire(W, { pair = null, pairUsd = 1, slipBps = 0 } = {}) {
  const market = { tick: W.tick, quoteCutBps: 0 /* how far under the pot's worth the router quotes */, swaps: 0 }; const rows = [], events = [], bought = []; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-pro-')); /* where the coin locks and the wind-down requests live, beside the module state on a server */
  const lamportsFor = raw => BigInt(raw) * 1_000_000_000n * BigInt(Math.round(pairUsd * 1e6)) / 1_000_000n / 1_000_000n / BigInt(SOL_USD); /* 6-decimal pair token at `pairUsd` */
  Object.assign(PR._deps, { dataDir: dir, rowOnDisk: () => undefined, marketPrice: async () => ({ tick: market.tick, solPerCoin: C.solPerCoin(market.tick), source: 'test' }), platform: () => W.platform, now: () => W.B.now(), record: r => { rows.push(JSON.parse(JSON.stringify(r))); }, emit: e => { events.push(e); }, usd: async mint => (mint === PR.SOL_MINT ? SOL_USD : pairUsd),
    buyCoin: async (l, quoteRaw) => { const coinRaw = BigInt(Math.floor(Number(pair ? lamportsFor(quoteRaw) : BigInt(quoteRaw)) / C.priceOfTick(market.tick))); const coin = new PublicKey(l.mint); const tx = new Transaction();
      if (pair) tx.add(createTransferInstruction(ataOf(pair.publicKey, W.platform.publicKey), ataOf(pair.publicKey, W.trader.publicKey), W.platform.publicKey, BigInt(quoteRaw))); else tx.add(SystemProgram.transfer({ fromPubkey: W.platform.publicKey, toPubkey: W.trader.publicKey, lamports: BigInt(quoteRaw) }));
      tx.add(createAssociatedTokenAccountIdempotentInstruction(W.platform.publicKey, ataOf(coin, W.platform.publicKey), W.platform.publicKey, coin), createTransferInstruction(ataOf(coin, W.trader.publicKey), ataOf(coin, W.platform.publicKey), W.trader.publicKey, coinRaw));
      const signature = await W.B.send(tx, [W.platform, W.trader]); const h = W.B.history.get(signature); const i = h.keys.indexOf(W.platform.publicKey.toBase58());
      bought.push({ quoteRaw: BigInt(quoteRaw), coinRaw, lamports: BigInt(h.pre.lamports[i] - h.post.lamports[i]) /* what the buy took out of the wallet in SOL: the price on a SOL pair, the network fee, the token account's rent the first time */ }); return { boughtRaw: coinRaw, spentRaw: BigInt(quoteRaw), signature }; },
    swapTx: async (l, amount) => { market.swaps++; const out = lamportsFor(amount) * BigInt(10_000 - market.quoteCutBps) / 10_000n; return { tx: W.routerSwap(pair, amount, out - out * BigInt(slipBps) / 10_000n), quotedLamports: out, impactPct: 0.1 }; } });
  return { market, rows, events, bought, lamportsFor, dir, unwire: () => { for (const k of Object.keys(PR._deps)) PR._deps[k] = null; fs.rmSync(dir, { recursive: true, force: true }); } };
}
/** A coin's row in the module state and its `save`, as solana/modes.mjs makeSave gives them; every saved copy goes through JSON like the file does. */
function row(init = {}) { const ps = { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0, ...init }; const saved = []; const save = patch => { Object.assign(ps, patch); saved.push(JSON.parse(JSON.stringify(ps))); }; return { ps, save, saved }; }
/** One visit: new fees join the pot and are parked (what routeShare does before its branch), then the router's side runs. */
async function visit(W, l, mode, r, { fees = 0n, dec = 9, usd = SOL_USD, minUsd = 10 } = {}) {
  const pending = big(r.ps.pendingRaw) + BigInt(fees); r.save({ pendingRaw: pending.toString() });
  return PR.routePro(l, mode, { pending, pendingUsd: Number(pending) / 10 ** dec * usd, minUsd, ps: r.ps, save: r.save, now: W.B.now(), dec, usd, ledger: { mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd: usd }, log: quiet });
}
/** A price watched without a gap since before the window began: what a coin's row holds after an hour of keeper visits. */
const seasoned = (W, tick = W.tick) => [3300, 2400, 1500, 600].map(ago => ({ t: W.B.now() - ago, k: tick }));

test('the market price, as a tick: the curve\'s own price, crossed into SOL when the pair is something else (pure)', () => {
  // 0.0000004 SOL a coin is 0.0004 lamports per atom of a 6-decimal coin: sqrt price 0.02 in Q64.64
  const sqrt = BigInt(Math.round(0.02 * 2 ** 32)) << 32n; const inSol = PR.curvePriceInQuote(sqrt, 9); assert.ok(Math.abs(inSol / 4e-7 - 1) < 1e-6); assert.equal(PR.tickOfMarket(inSol), C.tickOfSolPrice(4e-7)); assert.equal(PR.tickOfMarket(4e-7), -78245);
  // a USDC pair: $0.00006 a coin with SOL at $150 is the same 0.0000004 SOL
  const sqrtU = BigInt(Math.round(Math.sqrt(0.00006) * 2 ** 32)) << 32n; const inUsdc = PR.curvePriceInQuote(sqrtU, 6); assert.ok(Math.abs(inUsdc / 0.00006 - 1) < 1e-6); assert.ok(Math.abs(PR.crossToSol(inUsdc, 1, 150) / 4e-7 - 1) < 1e-6);
  assert.equal(PR.curvePriceInQuote('0', 9), 0); for (const bad of [[1, 0, 150], [1, 1, 0], [1, NaN, 150]]) assert.throws(() => PR.crossToSol(...bad), e => e.code === 'NO_PRICE'); for (const bad of [0, -1, NaN, Infinity]) assert.throws(() => PR.tickOfMarket(bad), e => e.code === 'NO_PRICE');
  assert.deepEqual(PR.proObligations({ A: { pro: { budget: { wall: '5', bedrock: '6', farm: '7' }, handBack: '2' } }, 'A#holders': { pro: { budget: { wall: '9' } } }, B: { pendingRaw: '4' }, D: { pro: { budget: {} } } }), [{ pool: 'A', lamports: 20n }]);
  assert.equal(PR.proDue({ pro: { pool: 'P' } }, true), true); assert.equal(PR.proDue({ pro: { pool: 'P' } }, false), false); assert.equal(PR.proDue({}, true), false);
});

test('a coin\'s first rounds: the price is watched first, then the pot becomes a pool and a wall, and every row adds up', { skip }, async t => {
  const W = await proWorld({ dust: 0n }); const R = wire(W); t.after(() => { R.unwire(); W.cleanup(); }); const r = row(); const w0 = W.worth(); const sent0 = W.B.sent.length;
  // the first fees: $12. Nothing is bought, swapped or placed on a price that has been watched for a second
  let v = await visit(W, W.l, 'wall', r, { fees: 80_000_000n }); assert.equal(v.action, 'pro-watching'); assert.equal(r.ps.pendingRaw, '80000000'); assert.equal(r.ps.proTicks.length, 1); assert.equal(W.B.sent.length, sent0); assert.equal(PR.lockHolder(W.l.pool, W.B.now()), null); assert.equal(r.ps.lastRunAt, W.B.now());
  W.B.advance(600); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-watching', 'ten minutes is not a window'); assert.match(v.why, /10 of 45 minutes/);
  W.B.advance(900); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-watching'); assert.match(v.why, /25 of 45 minutes/); W.B.advance(900); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-watching'); assert.match(v.why, /40 of 45 minutes/); assert.equal(W.B.sent.length, sent0, 'forty minutes, and still not a transaction');
  // the whole window is on record: a few cents of the pot buy the coin the pool needs, the rest becomes SOL in the book, the pool is created, the wall stands
  W.B.advance(320); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-round'); assert.deepEqual(v.engines, { wall: 'stood' }); const book = r.ps.pro; const dust = BigInt(Math.floor(1_666_667 / C.priceOfTick(W.tick)));
  assert.equal(R.bought.length, 1); assert.equal(R.bought[0].quoteRaw, 1_666_667n, '$0.25 of the pot at $150 a SOL'); assert.equal(book.dustRaw, String(dust)); assert.ok(dust > 4_000_000_000n, 'about four thousand coins: what a price order of 0.002 SOL needs'); assert.equal(r.ps.pendingRaw, '0'); assert.equal(book.stats.inLamports, '78333333');
  assert.ok(book.pool && book.wall.ticks.length >= 4, `${book.wall?.ticks.length} rungs`); assert.equal(book.lastTick, W.tick); assert.equal(PR.lockHolder(W.l.pool, W.B.now()), null, 'the lock is given back'); assert.equal(r.ps.proBusy, undefined); assert.equal(r.ps.rounds, 1); assert.equal(r.ps.lastError, ''); assert.equal(r.ps.proSolUsd, 150);
  assert.equal(C.audit(book), 0n); assert.ok(R.bought[0].lamports > 1_666_667n + 2_039_280n && R.bought[0].lamports < 1_666_667n + 2_039_280n + 100_000n, 'the buy: its price, the rent of the wallet\'s token account for the coin, a network fee'); assert.equal(w0 - W.worth(), R.bought[0].lamports + 78_333_333n - C.budgetOf(book), 'the wallet moved by the buy and by what left the budgets, to the lamport');
  // the ledger: the pot is valued once, when it comes in; the wall is a row with no value of its own
  assert.deepEqual(R.rows.map(x => [x.kind, x.step, x.amount > 0]), [['pro', 'in', true], ['pro', 'wall', false]]); assert.equal(R.rows[0].amount, 0.078333333); assert.equal(R.rows[0].sol, 0.078333); assert.equal(R.rows[1].rungs, book.wall.ticks.length); assert.ok(R.rows[1].signature && R.rows[1].sol > 0.04); assert.match(R.rows[1].note, /bids/);
  // nothing new, a slot later: the wall stands, nothing is sent, no row
  const sent = W.B.sent.length; W.B.advance(900); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-standing'); assert.equal(W.B.sent.length, sent); assert.equal(R.rows.length, 2); assert.equal(r.ps.rounds, 1);
  // a pot under the minimum waits as a pot while the book is looked after
  v = await visit(W, W.l, 'wall', r, { fees: 20_000_000n }); assert.equal(v.action, 'pro-standing'); assert.equal(r.ps.pendingRaw, '20000000'); assert.ok(Math.abs(v.pendingUsd - 3) < 1e-9); assert.equal(r.ps.pro.stats.inLamports, '78333333', 'not converted');
  // somebody sells into the wall: the next visit burns what it bought and stands the wall up again, and says so in the ledger and the feed
  const supply0 = big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); const sale = await W.trade(W.trader, r.ps.pro.pool, { sell: true, amountIn: 60_000_000_000n }); R.market.tick = sale.tick; W.B.advance(900);
  v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-round'); const burned = supply0 - big((await W.connection.getTokenSupply(W.mint.publicKey)).value.amount); assert.equal(big(v.burned), burned); assert.ok(burned > 59_999_000_000n);
  const burnRow = R.rows.find(x => x.kind === 'burn'); assert.ok(burnRow); assert.equal(burnRow.amount, 0, 'the pot was valued when it came in, not again when it burns'); assert.equal(burnRow.burned, Number(burned) / 1e6); assert.ok(burnRow.sol > 0 && Math.abs(burnRow.sol - Number(sale.out) / 1e9) / burnRow.sol < 0.02, `the wall paid ${burnRow.sol} SOL for what sold at ${Number(sale.out) / 1e9}`);
  assert.equal(R.events.length, 1); assert.equal(R.events[0].kind, 'burn'); assert.match(R.events[0].text, /wall bought .* TEST from sellers and burned it/); assert.equal(r.ps.pro.spentMark, r.ps.pro.stats.wall.spentLamports); assert.equal(C.audit(r.ps.pro), 0n);
  for (const s of W.B.sent) assert.ok(s.bytes <= 1232); assert.deepEqual([...W.B.unserved], []);
});

const sumAbove = (ticks, id) => ticks.filter(t => t.id > id).reduce((a, t) => a + big(t.lamports), 0n);

test('THE PUMP: a lifted price lifts nothing. A bid never moves up, and new fees only stand under a price that has held', { skip }, async t => {
  const W = await proWorld(); const R = wire(W); t.after(() => { R.unwire(); W.cleanup(); }); const r = row({ proTicks: seasoned(W), pro: { ...C.emptyBook(), dustRaw: '5000000' } });
  let v = await visit(W, W.l, 'wall', r, { fees: SOL }); assert.equal(v.action, 'pro-round'); const first = JSON.parse(JSON.stringify(r.ps.pro.wall)); const pool0 = (await W.X.readPool(r.ps.pro.pool)).tick; const sent = W.B.sent.length;
  // +50% on the coin's market, one block before the round: the round still acts on the old price, and the wall is not asked anyway
  R.market.tick = W.tick + 4055; W.B.advance(900); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-standing'); assert.deepEqual(v.guard, { tick: W.tick, now: W.tick + 4055, held: true });
  assert.deepEqual(r.ps.pro.wall, first); assert.equal((await W.X.readPool(r.ps.pro.pool)).tick, pool0, 'the pool price was not moved either'); assert.equal(W.B.sent.length, sent, 'not one transaction');
  // the pump is HELD, for the whole window and beyond. The price the round acts on climbs a step a round, as the guard allows; the wall does not move, because a
  // wall does not follow the price at all. Two hours of a held pump: the same order, the same bids, not one transaction
  const acted = []; for (let i = 0; i < 8; i++) { W.B.advance(900); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-standing', `${15 * (i + 2)} minutes into the pump`); acted.push(v.guard.tick); }
  assert.deepEqual(acted.slice(0, 3), [W.tick, W.tick, W.tick], 'as long as one price from before it is inside the 45 minutes, or is the price the 45 minutes began with, the round acts on the old price');
  assert.equal(acted[3], W.tick + 2231, 'then one step (25%), not the whole 50%'); assert.equal(acted[4], W.tick + 4055, 'and the next round reaches it'); assert.deepEqual(r.ps.pro.wall, first, 'the wall: to the tick, the lamport and the order'); assert.equal(W.B.sent.length, sent);
  // new fees arrive while the price is up there. THEY stand under the price that has held; nothing that stood is moved to make room or to follow
  v = await visit(W, W.l, 'wall', r, { fees: 200_000_000n }); assert.equal(v.action, 'pro-round'); const w = r.ps.pro.wall; assert.equal(w.top, C.alignDown(W.tick + 4055, 100) - 100); for (const old of first.ticks) assert.equal(w.ticks.find(x => x.id === old.id).lamports, old.lamports, `the bid at ${old.id} is the bid it was`);
  const fresh = w.ticks.filter(x => x.id > first.top).reduce((a, x) => a + big(x.lamports), 0n); assert.ok(fresh > 150_000_000n && fresh < 200_000_000n, `${fresh} of the new 0.2 SOL stands above the old top`); assert.equal(w.ticks.length, 24);
  // down, a bid stays where it is too: the market falls under the new bids, and whoever sells into them is paid their price. That is what they are there for
  R.market.tick = W.tick - 3000; const sent2 = W.B.sent.length; W.B.advance(900); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-standing'); assert.equal(v.guard.tick, W.tick - 3000, 'the round follows the price down at once'); assert.equal(W.B.sent.length, sent2); assert.deepEqual(r.ps.pro.wall, w);
  // and fees that arrive down there stand under the lower price
  W.B.advance(900); v = await visit(W, W.l, 'wall', r, { fees: 100_000_000n }); assert.equal(v.action, 'pro-round'); const low = r.ps.pro.wall.ticks.filter(x => x.id <= C.alignDown(W.tick - 3000, 100) - 100 && !first.ticks.some(y => y.id === x.id)); assert.ok(low.length >= 6, 'new bids under the lower price');
  for (const id of [first.top, w.top - 1200, w.top - 1]) assert.ok(sumAbove(r.ps.pro.wall.ticks, id) <= sumAbove(w.ticks, id), 'and still nothing stands higher than it stood'); assert.equal(C.audit(r.ps.pro), 0n); for (const x of W.B.sent) assert.ok(x.bytes <= 1232, `${x.bytes} bytes`);
});

test('🧱 THE DRAIN: a pump held for hours while the attacker sells into everything above the fair price takes nothing out of a wall', { skip }, async t => {
  // What a wall that FOLLOWED the price lost here, measured on the version before this one: a wall of 4.94 SOL, the coin's market pushed up 25% and held, the
  // attacker selling into every bid above the old price, every round for three hours: he was paid 0.532 SOL more than his coins were worth, for a pump that
  // costs 0.068 SOL in fees, and it would have gone on until the wall was empty. Every round the wall had been put back under the pumped price.
  const W = await proWorld(); const R = wire(W); t.after(() => { R.unwire(); W.cleanup(); }); const r = row({ proTicks: seasoned(W), pro: { ...C.emptyBook(), dustRaw: '5000000' } }); const fair = C.priceOfTick(W.tick);
  let v = await visit(W, W.l, 'wall', r, { fees: 5n * SOL }); assert.equal(v.action, 'pro-round'); const first = JSON.parse(JSON.stringify(r.ps.pro.wall)); const standing0 = first.ticks.reduce((a, x) => a + big(x.lamports), 0n); assert.ok(standing0 > 4_900_000_000n);
  R.market.tick = W.tick + 2231; for (let i = 0; i < 5; i++) { W.B.advance(900); v = await visit(W, W.l, 'wall', r); } assert.equal(v.guard.tick, W.tick + 2231, 'the pump has held: the round acts on the pumped price');
  // twelve rounds, three hours. Every round he looks for a bid above the fair price to sell into
  let paid = 0n, coins = 0n; const above = () => r.ps.pro.wall.ticks.filter(x => C.priceOfTick(x.id) > fair);
  for (let round = 0; round < 12; round++) { const lam = above().reduce((a, x) => a + big(x.lamports), 0n); assert.equal(lam, 0n, `round ${round + 1}: not a lamport stands above the fair price`); W.B.advance(900); v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-standing'); }
  assert.deepEqual(r.ps.pro.wall, first, 'the wall he was aiming at: the same order, the same bids');
  // THE ONLY MONEY A PUMP CAN REACH is the money that arrives while it lasts. 0.08 SOL of fees a round for four rounds (in a market that is being held up, most of
  // that is the attacker's own trading fee): it stands under the pumped price, and he sells into all of it that stands above the fair price
  const arrived = 320_000_000n; for (let round = 0; round < 4; round++) { W.B.advance(900); v = await visit(W, W.l, 'wall', r, { fees: 80_000_000n }); assert.equal(v.action, 'pro-round');
    const hit = above(); const atoms = BigInt(Math.floor(hit.reduce((a, x) => a + Number(x.lamports) / C.priceOfTick(x.id), 0) * 0.999)); if (atoms > 0n) { const sale = await W.trade(W.trader, r.ps.pro.pool, { sell: true, amountIn: atoms }); paid += sale.out; coins += atoms; assert.ok(sale.tick > first.top, 'he is filled by the new bids, far above the old ones'); } }
  W.B.advance(900); v = await visit(W, W.l, 'wall', r); const worth = BigInt(Math.floor(Number(coins) * fair)); const over = paid - worth;
  assert.ok(paid > 200_000_000n, `he sold into ${paid} lamports of new bids`); assert.ok(over > 0n && over < arrived / 5n, `and was paid ${over} lamports more than his coins were worth: under a fifth of the ${arrived} that arrived during the pump, and nothing else`);
  // the 4.94 SOL that stood before the pump: every bid still there, with every lamport, where it was
  let grew = 0n; for (const old of first.ticks) { const now = big(r.ps.pro.wall.ticks.find(x => x.id === old.id)?.lamports); assert.ok(now >= big(old.lamports), `the bid at ${old.id} holds what it held`); grew += now - big(old.lamports); }
  assert.ok(grew < 1_000_000n, `what the old bids gained (${grew} lamports) is the last crumbs of the new bids he sold into, folded DOWN into the bid beneath them`); assert.equal(C.audit(r.ps.pro), 0n);
  // the pump ends. Nothing has to come back down: the wall is where it always was
  R.market.tick = W.tick; W.B.advance(900); v = await visit(W, W.l, 'wall', r); assert.equal(sumAbove(r.ps.pro.wall.ticks, first.top - 1) >= big(first.ticks.at(-1).lamports), true); for (const x of W.B.sent) assert.ok(x.bytes <= 1232, `${x.bytes} bytes`);
});

test('a pair that is not SOL: the swap into SOL is a journaled step, credited from its own record, the pot taken off exactly once', { skip }, async t => {
  const W = await proWorld({ dust: 0n }); const pair = await W.newPair({ amount: 500_000_000n }); const R = wire(W, { pair, slipBps: 40 }); t.after(() => { R.unwire(); W.cleanup(); });
  const l = { ...W.l, quoteMint: pair.publicKey.toBase58(), quoteTicker: 'USDX', quoteDecimals: 6 }; const r = row({ proTicks: seasoned(W) }); const o = { dec: 6, usd: 1 }; const held = () => W.B.tokenOf(ataOf(pair.publicKey, W.platform.publicKey)).amount; const h0 = held(); const w0 = W.worth();
  // $40 of USDX: 25 cents buy the coin, the rest is swapped. The router quoted 0.265 SOL and paid 0.4% less: the book gets what arrived
  let v = await visit(W, l, 'wall', r, { fees: 40_000_000n, ...o }); assert.equal(v.action, 'pro-round'); const book = r.ps.pro; const quoted = R.lamportsFor(39_750_000n); assert.equal(quoted, 265_000_000n);
  assert.equal(h0 - held(), 40_000_000n, 'the whole pot left the wallet in the pair token, once'); assert.equal(r.ps.pendingRaw, '0'); assert.equal(book.potSpentRaw, '0'); const got = big(book.stats.inLamports);
  assert.ok(got < quoted - quoted * 40n / 10_000n && got > quoted - quoted * 40n / 10_000n - 30_000n, `${got} lamports: the quote less the slippage and the network fee`); assert.equal(C.audit(book), 0n); assert.equal(W.worth() - w0, C.budgetOf(book) - R.bought[0].lamports, 'the wallet holds exactly what the budgets say (less what buying the coin cost it in SOL: a network fee and a token account)');
  const inRow = R.rows.find(x => x.step === 'in'); assert.equal(inRow.amount, 39.75); assert.equal(inRow.quoteTicker, 'USDX'); assert.equal(inRow.sol, Number((Number(got) / 1e9).toFixed(6))); assert.ok(inRow.signature);
  assert.equal(book.log.filter(x => x.kind === 'fees-in').length, 1); assert.equal(book.log.find(x => x.kind === 'fees-in').potRaw, '39750000');

  // THE CRASH WINDOW 1: the swap lands and this server only sees a timeout. The pot is NOT taken off yet, the signature is in the journal
  W.B.advance(900); W.B.failNextSend('landed'); const h1 = held(); const in1 = big(r.ps.pro.stats.inLamports);
  v = await visit(W, l, 'wall', r, { fees: 30_000_000n, ...o }); assert.equal(v.action, 'pro-pending'); assert.equal(r.ps.pro.journal.kind, 'fees-in'); assert.equal(r.ps.pro.journal.potRaw, '30000000'); assert.equal(r.ps.pendingRaw, '30000000'); assert.equal(h1 - held(), 30_000_000n, 'the tokens did leave'); assert.equal(PR.lockHolder(l.pool, W.B.now()), null, 'a visit that ends with a transaction in flight still gives the lock back: the journal is what keeps the next visit from sending');
  assert.notEqual(r.ps.lastRunAt, W.B.now(), 'the slot is not marked as run: the keeper comes back on its next tick'); const before = JSON.parse(JSON.stringify(r.ps));
  // the process restarts and reads its state file; new fees arrive in the meantime. The next visit asks the chain, credits the swap, takes the old pot off
  const r2 = row(before); v = await visit(W, l, 'wall', r2, { fees: 2_000_000n, ...o }); assert.notEqual(v.action, 'pro-pending'); assert.equal(r2.ps.pro.journal, null); assert.equal(r2.ps.pendingRaw, '2000000', 'only the fees that arrived after the swap are still the pot');
  const in2 = big(r2.ps.pro.stats.inLamports) - in1; assert.ok(in2 > 198_000_000n && in2 < 200_000_000n, `the second swap credited ${in2}`); assert.equal(h1 - held(), 30_000_000n, 'and it was not swapped again'); assert.equal(C.audit(r2.ps.pro), 0n);

  // THE CRASH WINDOW 2: the swap never reaches the chain. The pot stays the pot; once the blockhash is long dead the swap is made again
  W.B.advance(900); W.B.failNextSend('lost'); const h2 = held(); const in3 = big(r2.ps.pro.stats.inLamports);
  v = await visit(W, l, 'wall', r2, { fees: 28_000_000n, ...o }); assert.equal(v.action, 'pro-pending'); assert.equal(held(), h2, 'nothing left'); assert.equal(r2.ps.pendingRaw, '30000000');
  v = await visit(W, l, 'wall', r2, o); assert.equal(v.action, 'pro-pending', 'still inside the life of a blockhash'); W.B.advance(P.PRO.journalGiveUpS + 1);
  v = await visit(W, l, 'wall', r2, o); assert.notEqual(v.action, 'pro-pending'); assert.equal(h2 - held(), 30_000_000n); assert.equal(r2.ps.pendingRaw, '0'); assert.ok(big(r2.ps.pro.stats.inLamports) - in3 > 198_000_000n); assert.equal(C.audit(r2.ps.pro), 0n);

  // THE CRASH WINDOW 3: the swap is confirmed and the RPC does not serve its record. Nothing is guessed: the visit waits for the record
  W.B.advance(900); W.B.hideAll(true); const h3 = held(); const in4 = big(r2.ps.pro.stats.inLamports);
  v = await visit(W, l, 'wall', r2, { fees: 15_000_000n, ...o }); assert.equal(v.action, 'pro-pending'); assert.equal(h3 - held(), 15_000_000n); assert.equal(r2.ps.pro.journal.kind, 'fees-in'); assert.equal(big(r2.ps.pro.stats.inLamports), in4, 'not credited from the quote');
  W.B.showTransactions(); v = await visit(W, l, 'wall', r2, o); assert.notEqual(v.action, 'pro-pending'); assert.equal(r2.ps.pendingRaw, '0'); const in5 = big(r2.ps.pro.stats.inLamports) - in4; assert.ok(in5 > 99_000_000n && in5 < 100_000_000n); assert.equal(h3 - held(), 15_000_000n); assert.equal(C.audit(r2.ps.pro), 0n);
  // THE CRASH WINDOW 4: the swap lands, its answer is lost, and the RPC transport sends the request again: what comes back reads "simulation failed".
  // It is not believed: the pot is neither halved and swapped again in this visit, nor swapped again on the next
  W.B.advance(900); W.B.failNextSend('resent'); const h4 = held(); const in6 = big(r2.ps.pro.stats.inLamports);
  v = await visit(W, l, 'wall', r2, { fees: 20_000_000n, ...o }); assert.equal(v.action, 'pro-pending'); assert.equal(h4 - held(), 20_000_000n, 'the swap did land, once'); assert.equal(r2.ps.pro.journal.kind, 'fees-in'); assert.equal(r2.ps.pendingRaw, '20000000');
  v = await visit(W, l, 'wall', r2, o); assert.notEqual(v.action, 'pro-pending'); assert.equal(h4 - held(), 20_000_000n, 'and only once'); assert.equal(r2.ps.pendingRaw, '0'); const in7 = big(r2.ps.pro.stats.inLamports) - in6; assert.ok(in7 > 132_000_000n && in7 < 133_400_000n, `credited ${in7} for $20`); assert.equal(C.audit(r2.ps.pro), 0n);

  // A ROUTE THAT PAYS TOO LITTLE. The router says its own price impact, and here it says 0.1% while quoting 6% under what the pot is worth by the
  // two dollar prices. It is not taken: halved three times, asked four times, and the pot is still the pot, to the atom
  W.B.advance(900); R.market.quoteCutBps = 600; R.market.swaps = 0; const h5 = held(); const in8 = big(r2.ps.pro.stats.inLamports); const sent5 = W.B.sent.length;
  await assert.rejects(() => visit(W, l, 'wall', r2, { fees: 40_000_000n, ...o }), /the route pays 6\.0% less SOL than the pot is worth/); assert.equal(R.market.swaps, 4); assert.equal(held(), h5); assert.equal(r2.ps.pendingRaw, '40000000'); assert.equal(big(r2.ps.pro.stats.inLamports), in8); assert.equal(W.B.sent.length, sent5, 'not a transaction'); assert.equal(r2.ps.pro.journal, null);
  // 3% under is a route's fee and a moving market: taken, and the book gets what arrived
  R.market.quoteCutBps = 300; W.B.advance(900); v = await visit(W, l, 'wall', r2, o); assert.equal(v.action, 'pro-round'); assert.equal(r2.ps.pendingRaw, '0'); assert.equal(h5 - held(), 40_000_000n); const in9 = big(r2.ps.pro.stats.inLamports) - in8; assert.ok(in9 > 256_000_000n && in9 < 258_700_000n, `credited ${in9} for $40 at 3% and 0.4% under`);
  // with no dollar price for SOL the pot is not swapped at all: a round never guesses what a pot is worth
  R.market.quoteCutBps = 0; PR._deps.usd = async mint => (mint === PR.SOL_MINT ? 0 : 1); W.B.advance(900); const sent6 = W.B.sent.length; await assert.rejects(() => visit(W, l, 'wall', r2, { fees: 40_000_000n, ...o }), e => e.code === 'NO_PRICE'); assert.equal(r2.ps.pendingRaw, '40000000'); assert.equal(W.B.sent.length, sent6); assert.equal(C.audit(r2.ps.pro), 0n);
});

test('a pool that cannot be used, a switch that is off, a mint the program refuses: the pot is the holders\', and nothing is stuck', { skip }, async t => {
  const W = await proWorld(); const R = wire(W); t.after(() => { R.unwire(); W.cleanup(); process.env.EMBER_DLMM_PRO = '1'; }); const S = W.S;
  // switched off: a holder round instead, and what stands is left alone
  process.env.EMBER_DLMM_PRO = '0'; let r = row({ proTicks: seasoned(W) }); let v = await visit(W, W.l, 'wall', r, { fees: SOL }); assert.match(v.fallback, /switched off/); assert.equal(v.pendingRaw, String(SOL)); assert.match(r.ps.proFallback.why, /switched off/); assert.equal(PR.lockHolder(W.l.pool, W.B.now()), null); process.env.EMBER_DLMM_PRO = '1';
  // somebody created the coin's launch pool first, with a 9% fee
  const bad = await W.newCoin({ symbol: 'TRAP' }); const base = await W.X.poolSpec(C.alignDown(W.tick, 100)); const mk = async (coin, parameters) => { const x = await W.client.pool.initializeLaunchPool({ tokenXMint: coin.mint.publicKey, tokenYMint: NATIVE_MINT, creator: W.trader.publicKey, payer: W.trader.publicKey, parameters }); await W.B.send(x.tx, [W.trader]); };
  await mk(bad, { ...base, poolFees: { baseFeeParameter: S.fixedBaseFeeParameters(900), dynamicFeeParameter: null } }); const sent = W.B.sent.length;
  r = row({ proTicks: seasoned(W) }); v = await visit(W, bad.l, 'citadel', r, { fees: SOL }); assert.match(v.fallback, /parameters Ember does not put money into \(.*fee is 9\.00%/); assert.equal(v.pendingRaw, String(SOL), 'the whole pot is still the pot'); assert.equal(W.B.sent.length, sent, 'nothing was bought, swapped or placed');
  // SOL that was already in the book of such a coin (converted before the pool appeared) goes back into the pot, in the same visit
  const book = C.emptyBook(); P.credit(book, 'citadel', 300_000_000n); r = row({ proTicks: seasoned(W), pro: book }); v = await visit(W, bad.l, 'citadel', r, { fees: SOL });
  assert.equal(v.pendingRaw, String(SOL + 300_000_000n)); assert.equal(r.ps.pendingRaw, String(SOL + 300_000_000n)); assert.equal(C.budgetOf(r.ps.pro), 0n); assert.equal(r.ps.pro.handBack, '0'); assert.equal(C.audit(r.ps.pro), 0n); assert.equal(r.ps.pro.stats.outLamports, '300000000');
  // a Farm coin whose pool a stranger created with safe parameters: usable, but its reward slot is not Ember's to open
  const far = await W.newCoin({ symbol: 'FARM' }); await mk(far, base); r = row({ proTicks: seasoned(W) }); v = await visit(W, far.l, 'farm', r, { fees: SOL }); assert.match(v.fallback, /reward slot/); assert.equal(v.pendingRaw, String(SOL));
  r = row({ proTicks: seasoned(W), pro: { ...C.emptyBook(), dustRaw: '5000000' } }); v = await visit(W, far.l, 'citadel', r, { fees: SOL }); assert.equal(v.action, 'pro-round', 'Citadel uses it: the farm\'s fifth joins the wall'); assert.equal(r.ps.pro.adopted, true); assert.equal(r.ps.pro.budget.farm, '0');
  // the program refuses to create a pool for the mint: asked before the pot is turned into SOL, remembered for a day
  const odd = await W.newCoin({ symbol: 'ODD', dust: 0n }); PR._deps.pro = { ...P, poolDryRun: async () => ({ ok: false, why: 'the chain would refuse it: UnsupportedMint' }) }; r = row({ proTicks: seasoned(W) }); const bought0 = R.bought.length;
  v = await visit(W, odd.l, 'wall', r, { fees: SOL }); assert.match(v.fallback, /refused a pool for this coin \(.*UnsupportedMint/); assert.equal(R.bought.length, bought0 + 1); assert.equal(v.pendingRaw, String(SOL - 1_666_667n), 'the pot less the few cents of coin'); assert.equal(r.ps.proRefused.why, 'the chain would refuse it: UnsupportedMint'); assert.equal(C.budgetOf(r.ps.pro), 0n);
  W.B.advance(900); v = await visit(W, odd.l, 'wall', r); assert.match(v.fallback, /asked again once a day/); assert.equal(R.bought.length, bought0 + 1, 'not bought again');
  W.B.advance(86_400); PR._deps.pro = null; r.ps.proTicks = seasoned(W); v = await visit(W, odd.l, 'wall', r); assert.equal(v.action, 'pro-round', 'a day later it is asked again, and this time the program takes it'); assert.equal(r.ps.proRefused, null); assert.equal(r.ps.proFallback, null);
});

test('one writer: a book another visit is working on is left alone, a dead lock does not hold it for ever, and a copy that went stale is not worked from', { skip }, async t => {
  const W = await proWorld(); const R = wire(W); t.after(() => { R.unwire(); W.cleanup(); }); const r = row({ proTicks: seasoned(W), pro: { ...C.emptyBook(), dustRaw: '5000000' } }); const sent = W.B.sent.length;
  // another process holds the coin's lock. The lock is a file: the operating system lets one process create it, so two can never both hold it
  const file = path.join(R.dir, 'pro-locks', `${W.l.pool}.lock`); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ id: 'the-keeper-in-another-process', pid: 1, at: W.B.now() - 30 }));
  const snap = JSON.stringify(r.ps); let v = await visit(W, W.l, 'wall', r, { fees: SOL }); assert.equal(v.action, 'pro-busy'); assert.equal(W.B.sent.length, sent); assert.equal(JSON.stringify({ ...r.ps, pendingRaw: '0' }), snap, 'nothing but the parked pot changed');
  assert.equal(PR.lockHolder(W.l.pool, W.B.now()).id, 'the-keeper-in-another-process'); assert.equal(PR.takeLock(W.l.pool, W.B.now()), false); assert.equal((await PR.unwindBook({ ...W.l, mode: 'burn' }, r.ps, r.save)).action, 'busy'); assert.ok(fs.existsSync(file), 'a living lock that is not ours is never touched');
  // three minutes without a renewal: its holder is dead. The lock is taken over, held while the visit sends, and given back at the end
  W.B.advance(181); assert.equal(PR.lockHolder(W.l.pool, W.B.now()), null); let during = null; const real = W.X._deps.send; W.X._deps.send = async (tx, signers, opts) => { during ||= PR.lockHolder(W.l.pool, W.B.now()); return real(tx, signers, opts); };
  v = await visit(W, W.l, 'wall', r); W.X._deps.send = real; assert.equal(v.action, 'pro-round'); assert.equal(during?.mine, true, 'while a transaction is sent the lock is this visit\'s'); assert.equal(fs.existsSync(file), false, 'given back'); assert.equal(r.ps.proBusy, undefined, 'nothing about the lock is kept in the coin\'s row');
  // one visit at a time inside this process too
  assert.equal(PR.takeLock(W.l.pool, W.B.now()), true); assert.equal((await visit(W, W.l, 'wall', r)).action, 'pro-busy'); assert.equal((await PR.unwindBook({ ...W.l, mode: 'burn' }, r.ps, r.save)).action, 'busy'); PR.dropLock(W.l.pool);
  // the book on disk is no longer the one this visit read (another keeper wrote it, a deploy that overlapped): the visit steps back and the next one reads again
  PR._deps.rowOnDisk = () => ({ ...r.ps, pro: { ...r.ps.pro, seq: Number(r.ps.pro.seq) + 1 } }); const sent2 = W.B.sent.length; const book2 = JSON.stringify(r.ps.pro);
  v = await visit(W, W.l, 'wall', r); assert.equal(v.action, 'pro-busy'); assert.match(v.why, /written by another process/); assert.equal(W.B.sent.length, sent2); assert.equal(JSON.stringify(r.ps.pro), book2); assert.equal(fs.existsSync(file), false); assert.equal((await PR.unwindBook({ ...W.l, mode: 'burn' }, r.ps, r.save)).action, 'busy');
  PR._deps.rowOnDisk = () => JSON.parse(JSON.stringify(r.ps)); assert.equal((await visit(W, W.l, 'wall', r)).action, 'pro-standing', 'the same book on disk, read again: the visit goes ahead');
});

test('a wind-down an operator asks for is done by the keeper, switched on or off; switched off, nothing else moves', { skip }, async t => {
  const W = await proWorld(); const R = wire(W); t.after(() => { process.env.EMBER_DLMM_PRO = '1'; R.unwire(); W.cleanup(); });
  const r = row({ proTicks: seasoned(W), pro: { ...C.emptyBook(), dustRaw: '5000000' } }); await visit(W, W.l, 'wall', r, { fees: SOL }); assert.ok(r.ps.pro.wall);
  const other = await W.newCoin({ symbol: 'LEFT' }); const r2 = row({ proTicks: seasoned(W), pro: { ...C.emptyBook(), dustRaw: '5000000' } }); await visit(W, other.l, 'wall', r2, { fees: SOL }); assert.ok(r2.ps.pro.wall); const left = { ...other.l, mode: 'burn' }; /* a Council moved this one to another module */
  const rows = new Map([[W.l.pool, r], [left.pool, r2]]); PR._deps.coins = () => [W.l, left]; PR._deps.rowOf = pool => rows.get(pool);
  // switched off and nothing asked: the lane sends nothing, for either coin
  process.env.EMBER_DLMM_PRO = '0'; const sent = W.B.sent.length; let u = await PR.proUpkeep({ log: quiet }); assert.deepEqual(u, { visited: 0, unwound: 0 }); assert.equal(W.B.sent.length, sent);
  // the operator asks for one coin by name (what `npm run pro:unwind -- SYMBOL --yes` writes): the keeper serves that one and only that one
  PR.requestUnwind(W.l.pool, { by: 'test' }); assert.deepEqual(PR.unwindRequests(W.B.now()).map(x => [x.pool, x.by]), [[W.l.pool, 'test']]); assert.ok(fs.existsSync(path.join(R.dir, 'pro-unwind.json')));
  u = await PR.proUpkeep({ log: quiet, busy: pool => pool === W.l.pool }); assert.deepEqual(u, { visited: 0, unwound: 0 }, 'a coin the keeper is on right now waits'); assert.equal(PR.unwindRequests(W.B.now()).length, 1, 'and its request stays');
  const w0 = W.worth(); u = await PR.proUpkeep({ log: quiet }); assert.deepEqual(u, { visited: 1, unwound: 1 }); assert.equal(r.ps.pro.wall, null); assert.ok(big(r.ps.pendingRaw) > 950_000_000n, 'the wall\'s SOL is the coin\'s pot again'); assert.ok(W.worth() > w0, 'it came off the chain');
  assert.equal(C.audit(r.ps.pro), 0n); assert.ok(r2.ps.pro.wall, 'the coin nobody asked about still stands'); assert.deepEqual(PR.unwindRequests(W.B.now()), [], 'served once');
  // a request for a coin this Ember does not have is dropped, and one nobody served for a day is forgotten
  PR.requestUnwind('NoSuchPool1111111111111111111111111111111111'); u = await PR.proUpkeep({ log: quiet }); assert.deepEqual(u, { visited: 0, unwound: 0 }); assert.deepEqual(PR.unwindRequests(W.B.now()), []);
  PR.requestUnwind(left.pool, { now: W.B.now() - 86_401 }); assert.deepEqual(PR.unwindRequests(W.B.now()), []); PR.clearUnwindRequest(left.pool);
  // switched on again: the coin that left its module is settled without anybody asking, and the one still on its module is left alone
  process.env.EMBER_DLMM_PRO = '1'; const before = JSON.stringify(r.ps.pro); u = await PR.proUpkeep({ log: quiet }); assert.deepEqual(u, { visited: 1, unwound: 1 }); assert.equal(r2.ps.pro.wall, null); assert.equal(C.audit(r2.ps.pro), 0n); assert.equal(JSON.stringify(r.ps.pro), before);
});

test('a coin that left its module: the wall comes down, the SOL goes back to the coin, and only then is the book quiet', { skip }, async t => {
  const W = await proWorld(); const R = wire(W); t.after(() => { R.unwire(); W.cleanup(); }); const r = row({ proTicks: seasoned(W), pro: { ...C.emptyBook(), dustRaw: '5000000' } });
  let v = await visit(W, W.l, 'citadel', r, { fees: 2n * SOL }); assert.deepEqual(v.engines, { wall: 'stood', bedrock: 'locked', farm: 'waiting' });
  // a provider comes, the next visit funds a first day of the farm for him, and he leaves again before it starts
  const a = await lpIn(W, r.ps.pro.pool, SOL); W.B.advance(900); v = await visit(W, W.l, 'citadel', r); assert.equal(v.engines.farm, 'funded'); await lpOut(W, a);
  await W.trade(W.trader, r.ps.pro.pool, { sell: true, amountIn: 300_000_000_000n }); const w0 = W.worth(); const b0 = C.budgetOf(r.ps.pro); assert.equal(C.leftovers(r.ps.pro, W.B.now()), true);
  // a Council vote moved the coin to Buyback & burn. The keeper's upkeep finds the leftovers
  const left = { ...W.l, mode: 'burn' }; const u = await PR.unwindBook(left, r.ps, r.save, { log: quiet }); assert.equal(u.action, 'unwound'); assert.ok(u.burned > 299_000_000_000n); assert.ok(u.lamports > b0, 'the wall\'s SOL came back on top of the budgets');
  assert.equal(r.ps.pro.wall, null); assert.equal(C.budgetOf(r.ps.pro), 0n); assert.equal(r.ps.pro.handBack, '0'); assert.equal(big(r.ps.pendingRaw), u.lamports, 'a SOL pair: straight into the pot of whatever module the coin runs now'); assert.equal(r.ps.carryLamports, undefined);
  assert.equal(W.worth() - w0, u.lamports - b0, 'what came off the chain is what was handed back beyond the budgets'); assert.equal(C.audit(r.ps.pro), 0n); assert.ok(r.ps.pro.unwoundAt > 0); assert.equal(PR.lockHolder(W.l.pool, W.B.now()), null);
  assert.deepEqual(R.rows.slice(-2).map(x => x.kind), ['burn', 'note']); assert.match(R.rows.at(-1).note, /came back from the coin's DLMM Pro book into its pot/); assert.equal(u.left.length, 2, 'the farm day still runs, the bedrock is locked');
  // quiet until the farm day ends; then what nobody earned is collected too (the provider left before the day began and the price stayed above the
  // bedrock's band, so nobody was in range: all of it comes back from the reward vault)
  assert.equal(C.leftovers(r.ps.pro, W.B.now()), false); assert.equal((await PR.unwindBook(left, r.ps, r.save)).lamports, 0n); const day = big(r.ps.pro.farm.lamports); W.B.advance(86_400 + 400); assert.equal(C.leftovers(r.ps.pro, W.B.now()), true);
  const pot0 = big(r.ps.pendingRaw); const u2 = await PR.unwindBook(left, r.ps, r.save, { log: quiet }); assert.ok(u2.lamports > day - 200_000n && u2.lamports <= day, `${u2.lamports} of ${day} came back`); assert.equal(big(r.ps.pendingRaw) - pot0, u2.lamports); assert.equal(r.ps.pro.farm.returned, true); assert.equal(C.audit(r.ps.pro), 0n);
  assert.deepEqual(r.ps.pro.log.slice(-2).map(x => x.kind), ['farm-return', 'unwound']); assert.equal(C.leftovers(r.ps.pro, W.B.now()), false, 'and now the book is quiet for good');
  // a pair that is not SOL gets its SOL back as the coin's SOL carry
  const r3 = row({ pro: (() => { const b = C.emptyBook(); P.credit(b, 'wall', 70_000_000n); return b; })() }); const u3 = await PR.unwindBook({ ...W.l, mode: 'holders', quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', quoteTicker: 'USDC', quoteDecimals: 6 }, r3.ps, r3.save);
  assert.equal(u3.lamports, 70_000_000n); assert.equal(r3.ps.carryLamports, '70000000'); assert.equal(r3.ps.pendingRaw, '0'); assert.match(R.rows.at(-1).note, /SOL carry/); assert.equal((await PR.unwindBook(W.l, {}, quiet)).action, 'nothing');
});
