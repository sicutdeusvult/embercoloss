// DLMM Pro modules, the pure part (solana/pro-core.mjs): where a round places what, and how a confirmed transaction is written into a coin's book.
// No chain here. tests/pro.test.mjs runs the engine against Meteora's program binary.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../solana/pro-core.mjs';
import { room, tooSmall, notRunNotice, diedNotice, NEED_MB } from '../scripts/pro-room.mjs';

const rentOf = n => 8_600_000n + 1_500_000n * BigInt(n);
const sum = ticks => ticks.reduce((a, t) => a + BigInt(t.lamports), 0n);

test('ticks and prices: 1.0001 per tick, lamports per coin atom, usable ticks every spacing', () => {
  assert.equal(C.tickOfPrice(1), 0); assert.equal(C.tickOfPrice(1.0001), 1); assert.equal(C.tickOfPrice(0.99995), -1);
  for (const t of [-443636, -78300, -1, 0, 1, 250_000, 443636]) assert.equal(C.tickOfPrice(C.priceOfTick(t)), t, `round trip at ${t}`);
  assert.equal(C.tickOfSolPrice(0.0000004), -78245); assert.ok(Math.abs(C.solPerCoin(-78245) - 0.0000004) / 0.0000004 < 0.0001);
  assert.equal(C.alignDown(-78245, 100), -78300); assert.equal(C.alignDown(-78300, 100), -78300); assert.equal(C.alignDown(199, 100), 100); assert.equal(C.alignDown(-1, 100), -100);
  assert.ok(Math.abs(C.pctBetween(-78400, -78300) + 0.995) < 0.001); assert.throws(() => C.tickOfPrice(0)); assert.throws(() => C.tickOfPrice(NaN));
  assert.equal(C.tickOfPrice(1e-30), C.MIN_TICK); assert.equal(C.tickOfPrice(1e30), C.MAX_TICK);
});

test('🧱 new money: the top rung is under BOTH the market and the pool, one rung per spacing, every lamport placed', () => {
  const p = C.planWall({ fresh: 1_000_000_000n, poolTick: -78300, marketTick: -78245, rungs: 12, gap: 1 });
  assert.equal(p.ok, true); assert.equal(p.ticks.length, 12); assert.equal(p.top, -78400); assert.equal(p.bottom, -79500); assert.equal(sum(p.ticks), 1_000_000_000n); assert.equal(p.fresh, 1_000_000_000n); assert.equal(p.rest, 0n); assert.equal(p.freshRungs, 12);
  assert.deepEqual(p.ticks.map(t => t.id), Array.from({ length: 12 }, (_, i) => -79500 + i * 100), 'ascending, as the program wants them'); assert.equal(p.ticks.at(-1).lamports - p.ticks[0].lamports, 4n, 'the top rung takes the remainder');
  // the pool lags behind the market: a bid cannot stand above the pool's own price
  assert.equal(C.planWall({ fresh: 10n ** 9n, poolTick: -80000, marketTick: -78245, gap: 1 }).top, -80100);
  // the market fell under a stale pool price: new money stands under the MARKET
  assert.equal(C.planWall({ fresh: 10n ** 9n, poolTick: -75000, marketTick: -78245, gap: 1 }).top, -78400);
  assert.equal(C.planWall({ fresh: 10n ** 9n, poolTick: -78300, marketTick: -78300, gap: 0 }).top, -78300, 'gap 0: a bid may stand AT the current tick');
  // MONEY THAT WAITED is not placed above the lowest price a round acted on while it waited, whatever the price is now
  assert.equal(C.planWall({ fresh: 10n ** 9n, poolTick: -76000, marketTick: -76000, heldTick: -78245, gap: 1 }).top, -78400); assert.equal(C.planWall({ fresh: 10n ** 9n, poolTick: -76000, marketTick: -76000, heldTick: -70000, gap: 1 }).top, -76100, 'and a higher one changes nothing');
  for (const none of [null, undefined, NaN]) assert.equal(C.planWall({ fresh: 10n ** 9n, poolTick: -76000, marketTick: -76000, heldTick: none, gap: 1 }).top, -76100);
  // small money stands on fewer rungs, never on rungs smaller than the minimum
  const small = C.planWall({ fresh: 5_000_000n, poolTick: 0, marketTick: 0, rungs: 12 }); assert.equal(small.ticks.length, 2); assert.equal(sum(small.ticks), 5_000_000n);
  assert.equal(C.planWall({ fresh: 1_999_999n, poolTick: 0, marketTick: 0 }).ok, false); assert.equal(C.planWall({ fresh: 0n, poolTick: 0, marketTick: 0 }).ok, false);
  assert.ok(C.planWall({ fresh: 10n ** 12n, poolTick: 0, marketTick: 0, rungs: 99 }).ticks.length <= 25, 'an order holds 25 ticks');
  const edge = C.planWall({ fresh: 10n ** 9n, poolTick: C.MIN_TICK + 250, marketTick: C.MIN_TICK + 250, gap: 0, rungs: 12 }); assert.ok(edge.ok && edge.ticks.every(t => t.id >= C.MIN_TICK), 'never under the lowest tick'); assert.ok(edge.ticks.length < 12);
  assert.throws(() => C.planWall({ fresh: 1n, poolTick: undefined, marketTick: 0 }));
});

test('🧱 A BID NEVER MOVES UP: what stood goes back on its own ticks, whatever the price did; only new money stands under the new price', () => {
  const stood = C.planWall({ fresh: 600_000_000n, poolTick: -78300, marketTick: -78300, rungs: 6, gap: 1 }).ticks; assert.deepEqual(stood.map(t => t.id), [-78900, -78800, -78700, -78600, -78500, -78400]);
  // the price doubles (+6931 ticks). The six bids stay exactly where they were; 0.3 SOL of new fees stands under the new price
  const up = C.planWall({ rest: stood, fresh: 300_000_000n, poolTick: -71369, marketTick: -71369, rungs: 6, gap: 1 }); assert.equal(up.ticks.length, 12); assert.deepEqual(up.ticks.slice(0, 6), stood, 'to the tick and the lamport');
  assert.deepEqual(up.ticks.slice(6).map(t => t.id), [-72000, -71900, -71800, -71700, -71600, -71500]); assert.equal(up.rest, 600_000_000n); assert.equal(up.fresh, 300_000_000n); assert.equal(sum(up.ticks), 900_000_000n); assert.equal(up.top, -71500); assert.equal(up.bottom, -78900);
  // with nothing new, nothing moves at all: not one lamport stands higher than before
  const same = C.planWall({ rest: stood, fresh: 0n, poolTick: -71369, marketTick: -71369 }); assert.deepEqual(same.ticks, stood); assert.equal(same.fresh, 0n); assert.equal(same.freshRungs, 0);
  // the market comes back down into the range of the old bids (nobody has traded on the pool yet): new money falls on ticks that already hold some, and is added there
  const back = C.planWall({ rest: stood, fresh: 300_000_000n, poolTick: -78300, marketTick: -78500, rungs: 3, gap: 1 }); assert.deepEqual(back.ticks.map(t => [t.id, t.lamports]), [[-78900, 100_000_000n], [-78800, 200_000_000n], [-78700, 200_000_000n], [-78600, 200_000_000n], [-78500, 100_000_000n], [-78400, 100_000_000n]]);
  // for every rung of every plan above: its money stands no higher than it stood
  const highest = list => list.reduce((m, t) => Math.max(m, t.id), -Infinity); for (const plan of [up, same, back]) { let moved = 0n; for (const t of plan.ticks) if (t.id > highest(stood)) moved += t.lamports; assert.ok(moved <= plan.fresh, 'only new money can stand above the old top'); }
  // THE POOL'S OWN PRICE IS UNDER A BID THAT STOOD while the order was down. Anybody can move the price of a pool with no bids in it for a network fee, and the
  // program takes no bid above the pool's price. There is no plan then: the engine brings the price back up first. A bid is NOT put back lower because of
  // where the pool's price happens to be (it would stay there for good)
  const under = C.planWall({ rest: stood, fresh: 0n, poolTick: -78650, marketTick: -78650 }); assert.equal(under.ok, false); assert.equal(under.under, true); assert.deepEqual(under.ticks, []); assert.match(under.why, /not put back lower/);
  assert.equal(C.planWall({ rest: stood, fresh: 300_000_000n, poolTick: -81300, marketTick: -78300, rungs: 3, gap: 1 }).ok, false, 'not with new money either'); assert.equal(C.sizeWall({ have: 10n ** 9n, rest: stood, rentOf, poolTick: -81300, marketTick: -78300 }).ok, false);
  const atTop = C.planWall({ rest: stood, fresh: 0n, poolTick: -78400, marketTick: -90_000 }); assert.equal(atTop.ok, true, 'the pool\'s price at the highest bid is enough, wherever the market is'); assert.deepEqual(atTop.ticks, stood);
});

test('🧱 what the bids of a wall that is down still hold after their money bought an offer under them: the highest bid first, and the book writes it down with the trade', () => {
  const ticks = [{ id: -300, lamports: '1000000' }, { id: -100, lamports: '3000000' }, { id: -200, lamports: '2000000' }]; const all = [{ id: -300, lamports: 1_000_000n }, { id: -200, lamports: 2_000_000n }, { id: -100, lamports: 3_000_000n }];
  assert.deepEqual(C.spendFromTop(ticks, 0n), all, 'nothing spent: all of it, ascending'); assert.deepEqual(C.spendFromTop(ticks, -5n), all); assert.deepEqual(C.spendFromTop(null, 5n), []); assert.deepEqual(C.spendFromTop([], 5n), []);
  assert.deepEqual(C.spendFromTop(ticks, 1_000_000n), [all[0], all[1], { id: -100, lamports: 2_000_000n }]); assert.deepEqual(C.spendFromTop(ticks, 3_000_000n), [all[0], all[1]], 'a rung that is spent is gone');
  assert.deepEqual(C.spendFromTop(ticks, 3_500_000n), [all[0], { id: -200, lamports: 1_500_000n }]); assert.deepEqual(C.spendFromTop(ticks, 6_000_000n), []); assert.deepEqual(C.spendFromTop(ticks, 10n ** 15n), []);
  for (const q of [1n, 999_999n, 3_000_001n, 5_999_999n]) assert.equal(sum(C.spendFromTop(ticks, q)), 6_000_000n - q, 'what is left plus what was spent is what stood, to the lamport');
  // the trade and what the rungs still hold are one write: a crash after the trade landed cannot leave the old rungs in the book beside a budget that already paid
  const book = C.emptyBook(); C.moveBudget(book, 'wall', 10_000_000n); C.addStat(book, null, 'inLamports', 10_000_000n); book.wallRest = ticks; const left = C.spendFromTop(ticks, 3_500_000n).map(t => ({ id: t.id, lamports: t.lamports.toString() }));
  C.applyStep(book, { engine: 'wall', kind: 'wall-sweep', sig: 's1', rest: left }, { lamports: -3_505_000n, coinRaw: 777n }, { now: 5 }); assert.deepEqual(book.wallRest, [{ id: -300, lamports: '1000000' }, { id: -200, lamports: '1500000' }]);
  assert.equal(book.budget.wall, '6495000'); assert.equal(book.unburnedRaw, '777'); assert.equal(book.stats.wall.spentLamports, '3505000'); assert.equal(C.audit(book), 0n);
  // new money that buys an offer (no `rest` in the step) leaves what the rungs hold alone, and a bedrock's money that buys one is the bedrock's budget
  C.applyStep(book, { engine: 'wall', kind: 'wall-sweep', sig: 's2' }, { lamports: -1_000_000n, coinRaw: 5n }, { now: 6 }); assert.deepEqual(book.wallRest, [{ id: -300, lamports: '1000000' }, { id: -200, lamports: '1500000' }]);
  C.moveBudget(book, 'bedrock', 4_000_000n); C.addStat(book, null, 'inLamports', 4_000_000n); C.applyStep(book, { engine: 'bedrock', kind: 'wall-sweep', sig: 's3' }, { lamports: -2_000_000n, coinRaw: 9n }, { now: 7 }); assert.equal(book.budget.bedrock, '2000000'); assert.equal(book.budget.wall, '5495000'); assert.equal(book.unburnedRaw, '791'); assert.equal(C.audit(book), 0n);
});

test('🧱 what a wall still holds after a sale into it: the highest rung first, each at its own price', () => {
  const at = t => Math.exp(t * Math.log(1.0001)); const ticks = [{ id: -300, lamports: '1000000' }, { id: -100, lamports: '3000000' }, { id: -200, lamports: '2000000' }];
  assert.deepEqual(C.restAfter(ticks, 0n), [{ id: -300, lamports: 1_000_000n }, { id: -200, lamports: 2_000_000n }, { id: -100, lamports: 3_000_000n }], 'nothing sold: all of it, ascending'); assert.deepEqual(C.restAfter([], 5n), []); assert.deepEqual(C.restAfter(null, 5n), []);
  const top = 3_000_000 / at(-100); const half = C.restAfter(ticks, BigInt(Math.floor(top / 2))); assert.equal(half.length, 3); assert.ok(half[2].lamports > 1_499_990n && half[2].lamports <= 1_500_001n, `half of the top rung is left (${half[2].lamports})`); assert.equal(half[1].lamports, 2_000_000n);
  const two = top + 1_000_000 / at(-200); const r2 = C.restAfter(ticks, BigInt(Math.round(two))); assert.deepEqual(r2.map(t => t.id), [-300, -200]); assert.ok(r2[1].lamports > 999_990n && r2[1].lamports <= 1_000_001n);
  assert.deepEqual(C.restAfter(ticks, 10n ** 15n), [], 'sold out');
  // what is left plus what was paid is what stood, to within the rounding of one rung (never a lamport too many left)
  for (const q of [1n, 10_000n, BigInt(Math.floor(top)), BigInt(Math.floor(two)), BigInt(Math.floor(two * 1.3))]) { const left = sum(C.restAfter(ticks, q)); const paid = C.fillCost(ticks, q); assert.ok(left + paid <= 6_000_000n && 6_000_000n - left - paid <= 2n, `${q}: ${left} left, ${paid} paid`); }
});

test('🧱 one order holds 25 ticks: when the bids need more, the closest two become one, the deepest pair first, and money only moves down', () => {
  const grid = (from, n, step = 100) => Array.from({ length: n }, (_, i) => ({ id: from + i * step, lamports: 10_000_000n }));
  // 30 rungs a spacing apart: the five lowest pairs are merged, each into its lower rung
  const m = C.mergeTicks(grid(-3000, 30)); assert.equal(m.ticks.length, 25); assert.equal(m.spill, 0n); assert.equal(sum(m.ticks), 300_000_000n);
  assert.deepEqual(m.ticks.slice(0, 5).map(t => [t.id, t.lamports]), [[-3000, 20_000_000n], [-2800, 20_000_000n], [-2600, 20_000_000n], [-2400, 20_000_000n], [-2200, 20_000_000n]]); assert.deepEqual(m.ticks.slice(5).map(t => t.id), Array.from({ length: 20 }, (_, i) => -2000 + i * 100), 'the twenty highest are untouched');
  // a far outlier is left alone: the pair that is closest goes first, wherever a lonely old bid stands
  const far = C.mergeTicks([{ id: -90_000, lamports: 5_000_000n }, ...grid(-2500, 25)]); assert.equal(far.ticks.length, 25); assert.deepEqual([far.ticks[0].id, far.ticks[0].lamports], [-90_000, 5_000_000n]); assert.deepEqual([far.ticks[1].id, far.ticks[1].lamports], [-2500, 20_000_000n]);
  // every unit of money ends at or below where it began
  const before = grid(-3000, 30); const cum = (list, id) => list.filter(t => t.id <= id).reduce((a, t) => a + t.lamports, 0n); for (const t of before) assert.ok(cum(m.ticks, t.id) >= cum(before, t.id), `at ${t.id}: at least as much stands at or under it as before`);
  // rungs on the same tick are added up; a rung under the minimum is folded into the next one DOWN; a lowest rung too small to be an order is handed back
  assert.deepEqual(C.mergeTicks([{ id: 5, lamports: 3_000_000n }, { id: 5, lamports: '4000000' }]).ticks, [{ id: 5, lamports: 7_000_000n }]);
  assert.deepEqual(C.mergeTicks([{ id: 0, lamports: 3_000_000n }, { id: 100, lamports: 500_000n }, { id: 200, lamports: 3_000_000n }]).ticks, [{ id: 0, lamports: 3_500_000n }, { id: 200, lamports: 3_000_000n }]);
  assert.deepEqual(C.mergeTicks([{ id: 0, lamports: 50_000n }, { id: 100, lamports: 3_000_000n }]), { ticks: [{ id: 100, lamports: 3_000_000n }], spill: 50_000n }); assert.deepEqual(C.mergeTicks([{ id: 0, lamports: 500_000n }]).ticks, [{ id: 0, lamports: 500_000n }], 'a small lowest rung that is still an order stays');
  // nothing above what the program accepts: moved DOWN to it
  assert.deepEqual(C.mergeTicks(grid(0, 4), { maxBid: 100 }).ticks, [{ id: 0, lamports: 10_000_000n }, { id: 100, lamports: 30_000_000n }]); assert.deepEqual(C.mergeTicks([], {}), { ticks: [], spill: 0n }); assert.deepEqual(C.mergeTicks(null), { ticks: [], spill: 0n });
});

test('🧱 the rent an order locks decides how many rungs new money stands on, and what stood is put back first', () => {
  const where = { poolTick: -78300, marketTick: -78300, gap: 1 };
  // a first wall: the rent may take a quarter of the money at most, so small money stands on few rungs
  let s = C.sizeWall({ have: 500_000_000n, rentOf, ...where }); assert.equal(s.ticks.length, 12); assert.equal(s.fresh, 500_000_000n - rentOf(12)); assert.equal(s.rent, rentOf(12)); assert.equal(sum(s.ticks), s.fresh); assert.equal(s.waits, 0n);
  s = C.sizeWall({ have: 66_000_000n, rentOf, extra: 3_000_000n, ...where }); assert.equal(s.ticks.length, 4); assert.equal(s.fresh, 66_000_000n - rentOf(4) - 3_000_000n); assert.ok(s.rent * 4n <= 63_000_000n);
  s = C.sizeWall({ have: 14_000_000n, rentOf, ...where }); assert.equal(s.ticks.length, 1, 'a first wall stands on one rung when it can'); s = C.sizeWall({ have: 5_000_000n, rentOf, ...where }); assert.equal(s.ok, false); assert.equal(s.fresh, 0n, 'never a negative bid');
  // a standing wall of six rungs came down; nothing new: the same six go back, and the rent of six is all it locks
  const stood = C.planWall({ fresh: 600_000_000n, rungs: 6, ...where }).ticks; s = C.sizeWall({ have: 600_000_000n + rentOf(6) + 3_000_000n, rest: stood, rentOf, extra: 3_000_000n, poolTick: -71369, marketTick: -71369, gap: 1 });
  assert.deepEqual(s.ticks, stood); assert.equal(s.fresh, 0n); assert.equal(s.rent, rentOf(6)); assert.equal(s.waits, 0n);
  // and it goes back WHOLE when the budget holds nothing beside it and its rent: the reserve for tick arrays (`extra`) is asked of new money, the ticks that stood are
  // paid for. Only a network fee paid in between comes off, and it comes off the lowest bid
  s = C.sizeWall({ have: 600_000_000n + rentOf(6), rest: stood, rentOf, extra: 3_000_000n, poolTick: -78300, marketTick: -78300, gap: 1 }); assert.deepEqual(s.ticks, stood); assert.equal(s.waits, 0n);
  s = C.sizeWall({ have: 600_000_000n + rentOf(6) - 30_000n, rest: stood, rentOf, extra: 3_000_000n, poolTick: -78300, marketTick: -78300, gap: 1 }); assert.deepEqual(s.ticks.slice(1), stood.slice(1)); assert.equal(s.ticks[0].lamports, stood[0].lamports - 30_000n); assert.equal(s.ticks[0].id, stood[0].id);
  // 0.2 SOL of new fees on top: they stand under the new price, on as many rungs as their own rent allows (the rent of what stood is not theirs to pay)
  s = C.sizeWall({ have: 600_000_000n + rentOf(6) + 200_000_000n, rest: stood, rentOf, poolTick: -71369, marketTick: -71369, gap: 1 }); assert.equal(s.ticks.length, 18); assert.deepEqual(s.ticks.slice(0, 6), stood); assert.equal(s.fresh, 200_000_000n - (rentOf(18) - rentOf(6))); assert.equal(s.rest, 600_000_000n); assert.equal(sum(s.ticks), 600_000_000n + s.fresh);
  // a small top-up stands on one rung; a very small one waits
  s = C.sizeWall({ have: 600_000_000n + rentOf(6) + 8_000_000n, rest: stood, rentOf, poolTick: -71369, marketTick: -71369, gap: 1 }); assert.equal(s.ticks.length, 7); assert.equal(s.fresh, 8_000_000n - 1_500_000n);
  s = C.sizeWall({ have: 600_000_000n + rentOf(6) + 3_000_000n, rest: stood, rentOf, poolTick: -71369, marketTick: -71369, gap: 1 }); assert.deepEqual(s.ticks, stood); assert.equal(s.fresh, 0n); assert.equal(s.waits, 3_000_000n);
  // new money that falls on ticks which already stand locks no rent of its own: all of it stands
  s = C.sizeWall({ have: 600_000_000n + rentOf(6) + 60_000_000n, rest: stood, rentOf, rungs: 3, poolTick: -78300, marketTick: -78500, gap: 1 }); assert.equal(s.ticks.length, 6); assert.equal(s.fresh, 60_000_000n); assert.equal(sum(s.ticks), 660_000_000n);
  // the budget no longer covers what stood (a network fee was paid in between): the LOWEST rung gives way, by exactly what is missing
  s = C.sizeWall({ have: 600_000_000n + rentOf(6) - 40_000n, rest: stood, rentOf, poolTick: -71369, marketTick: -71369, gap: 1 }); assert.equal(s.ticks.length, 6); assert.equal(s.ticks[0].lamports, 100_000_000n - 40_000n); assert.deepEqual(s.ticks.slice(1), stood.slice(1)); assert.equal(s.fresh, 0n);
});

test('🧱 when a standing wall is taken down and stood up again: it bought, or new fees arrived. Never because the price moved', () => {
  const wall = { top: -78400, at: 1_000_000, ticks: [{ id: -78500, lamports: '50000000' }, { id: -78400, lamports: '50000000' }] };
  assert.equal(C.wallMoves({ wall: null }).move, true);
  assert.deepEqual(C.wallMoves({ wall }), { move: false, why: 'standing' });
  // it bought: collected once what it bought is worth collecting (0.002 SOL), or after six hours. A few atoms sold into the top bid every round do not make it
  // pay for three transactions every round
  const worth = lamports => BigInt(Math.ceil(lamports / C.priceOfTick(Math.max(...wall.ticks.map(t => t.id))))); assert.equal(C.PRO_POLICY.wall.minCollectLamports, 2_000_000n); assert.equal(C.PRO_POLICY.wall.collectAfterS, 21_600);
  assert.equal(C.wallMoves({ wall, filledRaw: worth(2_100_000), now: wall.at + 60 }).why, 'the wall bought'); assert.equal(C.wallMoves({ wall, filledRaw: 1n, now: wall.at + 60 }).move, false, 'one atom waits');
  assert.equal(C.wallMoves({ wall, filledRaw: worth(1_900_000), now: wall.at + 21_599 }).move, false); assert.equal(C.wallMoves({ wall, filledRaw: 1n, now: wall.at + 21_600 }).why, 'the wall bought', 'and is collected in the end');
  assert.equal(C.wallMoves({ wall, filledRaw: 1n, fresh: 8_000_000n, now: wall.at + 60 }).why, 'new fees', 'or with the next new fees');
  assert.equal(C.wallMoves({ wall, fresh: 7_999_999n }).move, false); assert.equal(C.wallMoves({ wall, fresh: 8_000_000n }).why, 'new fees'); assert.equal(C.PRO_POLICY.wall.minTopUpLamports, 8_000_000n);
  assert.equal(C.wallMoves.length, 1); assert.equal(C.wallMoves({ wall, top: -70000, marketTick: -70000 }).move, false, 'it is not even asked where the price is');
});

test('⛰ bands: ten usable ticks wide, entirely under the price', () => {
  assert.deepEqual(C.bandUnder(-78300), { lower: -80000, upper: -79000 }); assert.deepEqual(C.bandUnder(-79000), { lower: -80000, upper: -79000 }, 'a price exactly on a boundary: the band ends AT it');
  assert.deepEqual(C.bandUnder(-79001), { lower: -81000, upper: -80000 }); assert.deepEqual(C.bandUnder(1500), { lower: 0, upper: 1000 }); assert.deepEqual(C.bandUnder(999, 500), { lower: 0, upper: 500 });
  assert.equal(C.sameBand({ lower: 1, upper: 2 }, { lower: 1, upper: 2 }), true); assert.equal(C.sameBand({ lower: 1, upper: 2 }, null), false); assert.throws(() => C.bandUnder(C.MIN_TICK));
});

test('🌾 one day of emission never takes more than it was given', () => {
  for (const lamports of [50_000_000n, 1_000_000_000n, 999_999_999n, 86_400n, 123_456_789_012n]) {
    const p = C.planEmission({ lamports, now: 1_000_000 }); assert.equal(p.openTime, 1_000_120); assert.equal(p.endTime - p.openTime, 86_400); assert.ok(p.maxAmount <= lamports, `${lamports}`); assert.ok(lamports - p.maxAmount < 2n);
    assert.equal(p.maxAmount, (p.emissionPerSecond * 86_400n + C.Q64 - 1n) / C.Q64, 'what the program computes, rounded up');
  }
  assert.throws(() => C.planEmission({ lamports: 0n, now: 0 })); assert.equal(C.farmIdle(null, 5), true); assert.equal(C.farmIdle({ endTime: 10 }, 10), false); assert.equal(C.farmIdle({ endTime: 10 }, 11), true);
});

test('🏰 the split: half, three tenths, a fifth, and nothing lost to rounding', () => {
  assert.deepEqual(C.splitBudget('wall', 7n), { wall: 7n, bedrock: 0n, farm: 0n }); assert.deepEqual(C.splitBudget('farm', 7n), { wall: 0n, bedrock: 0n, farm: 7n });
  for (const n of [1n, 3n, 7n, 1_000_000_001n, 999n]) { const s = C.splitBudget('citadel', n); assert.equal(s.wall + s.bedrock + s.farm, n); assert.equal(s.wall, n / 2n); assert.equal(s.bedrock, n * 3n / 10n); }
  assert.deepEqual(C.splitBudget('holders', 100n), { wall: 0n, bedrock: 0n, farm: 0n }); assert.deepEqual(C.splitBudget('wall', 0n), { wall: 0n, bedrock: 0n, farm: 0n });
  assert.deepEqual(C.enginesOf('citadel'), ['wall', 'bedrock', 'farm']); assert.deepEqual(C.enginesOf('bedrock'), ['bedrock']); assert.deepEqual(C.enginesOf('burn'), []);
  assert.equal(C.isProMode('wall'), true); assert.equal(C.isProMode('deep'), false); assert.equal(C.isProMode(undefined), false);
});

test('the book: budgets never go under zero by more than a network fee, and a confirmed step is written down exactly', () => {
  const b = C.emptyBook(); C.moveBudget(b, 'wall', 1_000_000_000n); assert.equal(C.budgetOf(b), 1_000_000_000n); assert.throws(() => C.moveBudget(b, 'wall', -1_000_020_001n)); assert.throws(() => C.moveBudget(b, 'nope', 1n)); C.moveBudget(b, 'wall', -1_000_010_000n); assert.equal(b.budget.wall, '-10000'); C.moveBudget(b, 'wall', 1_000_010_000n);
  // the pool
  C.applyStep(b, { engine: 'wall', kind: 'pool-create', sig: 's1', pool: 'POOL', spacing: 100 }, { lamports: -13_400_000n }, { now: 10 }); assert.equal(b.pool, 'POOL'); assert.equal(b.spacing, 100); assert.equal(b.stats.setupLamports, '13400000'); assert.equal(b.budget.wall, '986600000');
  // a wall goes up
  b.journal = { sig: 's2' }; C.applyStep(b, { engine: 'wall', kind: 'wall-open', sig: 's2', seq: 0, nft: 'NFT0', order: 'ORD0', ticks: [{ id: -100, lamports: '900000000' }], top: -100, want: -100 }, { lamports: -930_000_000n }, { now: 20 });
  assert.equal(b.journal, null, 'the journal entry is closed by the step that it described'); assert.deepEqual(b.seqs, { wall: 1, bedrock: 0, sync: 0 }, 'each kind of NFT has its own number'); assert.equal(b.wall.costLamports, '930000000'); assert.equal(b.wall.leftLamports, '56600000'); assert.equal(b.stats.wall.stood, 1);
  // it comes down having bought: what came back, what was bought, what it cost
  C.applyStep(b, { engine: 'wall', kind: 'wall-down', sig: 's3' }, { lamports: 430_000_000n, coinRaw: 1_234_000_000n }, { now: 30 });
  assert.equal(b.wall, null); assert.equal(b.unburnedRaw, '1234000000'); assert.equal(b.stats.wall.boughtRaw, '1234000000'); assert.equal(b.stats.wall.fills, 1); assert.equal(b.stats.wall.lastFillAt, 30); assert.equal(b.stats.wall.spentLamports, '500000000'); assert.equal(b.budget.wall, '486600000');
  C.applyStep(b, { engine: 'wall', kind: 'wall-burn', sig: 's4', raw: '1234000000' }, { lamports: -5000n, coinRaw: -1_234_000_000n }, { now: 31 }); assert.equal(b.unburnedRaw, '0'); assert.equal(b.stats.wall.burnedRaw, '1234000000');
  // a takedown in two transactions gives the same books as one
  const two = C.emptyBook(); C.moveBudget(two, 'wall', 10n ** 9n); C.applyStep(two, { engine: 'wall', kind: 'wall-open', sig: 'a', seq: 3, nft: 'N', order: 'O', ticks: [{ id: 0, lamports: '900000000' }], top: 0 }, { lamports: -930_000_000n });
  C.applyStep(two, { engine: 'wall', kind: 'wall-cancel', sig: 'b' }, { lamports: 400_000_000n, coinRaw: 600_000_000n }); assert.equal(two.wall.cancelled, true); assert.deepEqual(two.wall.ticks, []); assert.equal(two.wall.paidLamports, '600000000', 'what its rung paid is worked out before the rungs are cleared'); assert.equal(two.unburnedRaw, '600000000'); C.applyStep(two, { engine: 'wall', kind: 'wall-close', sig: 'c' }, { lamports: 30_000_000n });
  assert.equal(two.wall, null); assert.equal(two.stats.wall.spentLamports, '500000000'); assert.equal(two.seqs.wall, 4);
  assert.equal(two.stats.otherLamports, '0', 'the rung paid 0.6 and 0.5 is gone for good: all of it bought the coin');
  // a wall that bought nothing costs its network fees and nothing else, and that is not money "spent on the coin"
  const quiet = C.emptyBook(); C.moveBudget(quiet, 'wall', 10n ** 9n); C.applyStep(quiet, { engine: 'wall', kind: 'wall-open', sig: 'a', seq: 0, nft: 'N', order: 'O', ticks: [], top: 0 }, { lamports: -900_005_000n }); C.applyStep(quiet, { engine: 'wall', kind: 'wall-down', sig: 'b' }, { lamports: 899_995_000n });
  assert.equal(quiet.stats.wall.spentLamports, '0'); assert.equal(quiet.stats.otherLamports, '10000'); assert.equal(quiet.stats.wall.fills, 0); assert.equal(quiet.unburnedRaw, '0'); assert.equal(quiet.budget.wall, '999990000');
  // the audit: a book whose money came in through `inLamports` explains every lamport, whatever happened to it
  for (const bk of [two, quiet]) { bk.stats.inLamports = String(10n ** 9n); assert.equal(C.audit(bk), 0n); } quiet.budget.wall = '999989999'; assert.equal(C.audit(quiet), 1n, 'one lamport the book cannot explain');
  // what the book KNOWS it cannot explain is written down, and the audit stays an alarm for the rest
  C.addStat(quiet, null, 'unexplainedLamports', 1n); assert.equal(C.audit(quiet), 0n);
  // a transaction the chain refused moved nothing but its fee: the budget pays it, nothing else changes, and its number is not used up
  const f = C.emptyBook(); C.moveBudget(f, 'wall', 10n ** 9n); f.stats.inLamports = String(10n ** 9n); f.journal = { sig: 'x' }; C.applyStep(f, { engine: 'wall', kind: 'failed', was: 'wall-open', sig: 'x' }, { lamports: -12_000n }); assert.equal(f.budget.wall, '999988000'); assert.equal(f.stats.otherLamports, '12000'); assert.equal(f.wall, null); assert.equal(f.journal, null); assert.equal(f.log.at(-1).kind, 'wall-open:failed'); assert.equal(f.seqs.wall, 0); assert.equal(C.audit(f), 0n);
  // NFT numbers: an order's walks a ring (a closed order frees its address, and every order ever opened is found by reading the ring); a position's counts on
  assert.equal(C.seqAfter('wall', C.PRO_POLICY.ring.wall - 1), 0); assert.equal(C.seqAfter('sync', 0), 1); assert.equal(C.seqAfter('bedrock', 41), 42); assert.equal(C.seqOf({ seqs: { wall: C.PRO_POLICY.ring.wall + 3 } }, 'wall'), 3); assert.equal(C.seqOf({}, 'sync'), 0);
  const ring = C.emptyBook(); C.moveBudget(ring, 'wall', 10n ** 9n); C.applyStep(ring, { engine: 'wall', kind: 'wall-open', sig: 'a', seq: C.PRO_POLICY.ring.wall - 1, nft: 'N', order: 'O', ticks: [], top: 0 }, { lamports: -1n }); assert.equal(ring.seqs.wall, 0, 'round the ring'); C.applyStep(ring, { engine: 'wall', kind: 'sync-ask', sig: 'b', seq: 2, nft: 'S', tick: 1 }, { lamports: -1n }); assert.deepEqual(ring.seqs, { wall: 0, bedrock: 0, sync: 3 }, 'a price order does not move the wall\'s number');
  assert.deepEqual(C.normalizeBook({ seq: 5 }).seqs, { wall: 5, bedrock: 5, sync: 5 }, 'a book that kept one number for every kind');
});

test('the book: bedrock, farm, the dust of a price sync, and the summary a market row carries', () => {
  const b = C.emptyBook(); for (const e of C.ENGINES) C.moveBudget(b, e, 10n ** 9n); b.dustRaw = '5000';
  C.applyStep(b, { engine: 'wall', kind: 'sync-ask', sig: '1', seq: 0, nft: 'S', tick: 300 }, { lamports: -11_000_000n, coinRaw: -1000n }); assert.deepEqual(b.sync, { nft: 'S', seq: 0, tick: 300 }); assert.equal(b.dustRaw, '4000');
  C.applyStep(b, { engine: 'wall', kind: 'sync-buy', sig: '2' }, { lamports: -5002n, coinRaw: 1000n }); C.applyStep(b, { engine: 'wall', kind: 'sync-down', sig: '3' }, { lamports: 9_900_000n, coinRaw: 0n }); assert.equal(b.sync, null); assert.equal(b.dustRaw, '5000', 'the dust comes back');
  C.applyStep(b, { engine: 'bedrock', kind: 'bed-open', sig: '4', seq: 1, nft: 'P', position: 'POS', bands: [{ lower: -1000, upper: 0 }] }, { lamports: -13_800_000n }); assert.deepEqual(b.bedrock.bands, [{ liq: '0', lower: -1000, upper: 0 }], 'a band is opened holding nothing');
  C.applyStep(b, { engine: 'bedrock', kind: 'bed-add', sig: '5', lamports: '900000000', band: { lower: -1000, upper: 0 }, liq: '777' }, { lamports: -900_005_000n }, { now: 7 });
  assert.equal(b.stats.bedrock.lockedLamports, '900000000'); assert.equal(b.stats.bedrock.deposits, 1); assert.equal(b.bedrock.lastAt, 7); assert.equal(b.bedrock.bands[0].liq, '777', 'the liquidity a deposit minted is kept: the chain is compared with it before the next one');
  C.applyStep(b, { engine: 'bedrock', kind: 'bed-expand', sig: '6', band: { lower: -2000, upper: -1000 } }, { lamports: -4_000_000n }); assert.equal(b.bedrock.bands.length, 2);
  C.applyStep(b, { engine: 'bedrock', kind: 'bed-claim', sig: '7' }, { lamports: 17_000_000n, coinRaw: 3n }); assert.equal(b.stats.bedrock.feesLamports, '17000000'); assert.equal(b.dustRaw, '5003');
  C.applyStep(b, { engine: 'bedrock', kind: 'bed-open', sig: '8', seq: 2, nft: 'P2', position: 'POS2', bands: [{ lower: -9000, upper: -8000 }] }, { lamports: -13_800_000n }); assert.equal(b.bedrockOld.length, 1, 'a full position is kept, its fees still claimed'); assert.equal(b.bedrock.nft, 'P2');
  C.applyStep(b, { engine: 'farm', kind: 'farm-init', sig: '9' }, { lamports: -2_044_000n }); C.applyStep(b, { engine: 'farm', kind: 'farm-fund', sig: '10', openTime: 100, endTime: 86_500, lamports: '500000000' }, { lamports: -500_005_000n });
  assert.deepEqual(b.farm, { init: true, openTime: 100, endTime: 86_500, lamports: '500000000', returned: false, rate: '0', growth0: null, ref: '0', probe: false }); assert.equal(b.stats.farm.days, 1);
  C.applyStep(b, { engine: 'farm', kind: 'farm-return', sig: '11' }, { lamports: 124_995_000n }); assert.equal(b.farm.returned, true); assert.equal(b.farm.backLamports, '124995000'); assert.equal(b.stats.farm.returnedLamports, '124995000');
  // the stream the coin's own locked bedrock earned comes back to the FARM's budget
  { const f0 = b.budget.farm; C.applyStep(b, { engine: 'farm', kind: 'bed-reward', sig: '12' }, { lamports: 30_000_000n }); assert.equal(BigInt(b.budget.farm) - BigInt(f0), 30_000_000n); assert.equal(b.stats.farm.returnedLamports, '154995000'); }
  b.stats.inLamports = String(3n * 10n ** 9n); assert.equal(C.audit(b), 0n, 'syncs, a position, a claim, a second position, a farm day and its return: all explained'); assert.equal(b.stats.otherLamports, String(11_000_000n + 5002n - 9_900_000n + 13_800_000n + 5000n + 4_000_000n + 13_800_000n + 2_044_000n + 5000n));
  assert.equal(b.log.length, 12); assert.equal(b.log.at(-1).kind, 'bed-reward'); for (let i = 0; i < 40; i++) C.logLine(b, { at: i }); assert.equal(b.log.length, C.PRO_POLICY.logKeep);
  b.wall = { ticks: [{ id: -200, lamports: '300000000' }, { id: -100, lamports: '200000000' }], top: -100, at: 5 };
  const s = C.bookSummary(b, 'citadel', { now: 200, solUsd: 150 }); assert.equal(s.wall.standingSol, 0.5); assert.equal(s.wall.rungs, 2); assert.equal(s.bedrock.lockedSol, 0.9); assert.equal(s.farm.live, true); assert.equal(s.farm.daySol, 0.5); assert.equal(s.farm.returnedSol, 0.154995); assert.equal(s.ready, false);
  assert.equal(C.bookSummary(b, 'citadel', { now: 90_000 }).farm.live, false); assert.equal('farm' in C.bookSummary(C.emptyBook(), 'wall'), false); assert.equal('wall' in C.bookSummary(C.emptyBook(), 'wall'), true);
  const lv = C.wallLevels(b.wall, { tick: 0 }); assert.deepEqual(lv.map(x => x.tick), [-100, -200], 'the rung nearest the price first'); assert.ok(lv[0].underPct < 0 && lv[1].underPct < lv[0].underPct); assert.deepEqual(C.wallLevels(null), []);
  // a book read back from an old state file keeps what it has and gets what it lacks
  const old = C.normalizeBook({ pool: 'X', budget: { wall: '5' }, stats: { wall: { fills: 2 } } }); assert.equal(old.pool, 'X'); assert.equal(old.budget.farm, '0'); assert.equal(old.stats.wall.fills, 2); assert.equal(old.stats.farm.days, 0); assert.deepEqual(C.normalizeBook(null), C.emptyBook());
});

test('the price guard: a round acts on the lowest price of the window, never on the price of the moment', () => {
  const W = 2700, now = 1_000_000; let log = [];
  // one sample every two minutes at most; inside that time only a LOWER price replaces the sample
  let r = C.noteTick(log, { now, tick: -78_000, windowS: W }); assert.equal(r.changed, true); log = r.samples; assert.deepEqual(log, [{ t: now, k: -78_000 }]);
  r = C.noteTick(log, { now: now + 30, tick: -77_000, windowS: W }); assert.equal(r.changed, false, 'a spike a moment later is not written over the sample'); assert.equal(r.samples[0].k, -78_000);
  r = C.noteTick(log, { now: now + 60, tick: -79_000, windowS: W }); assert.equal(r.changed, true); assert.deepEqual(r.samples, [{ t: now, k: -79_000 }], 'a dip is'); log = r.samples;
  r = C.noteTick(log, { now: now + 120, tick: -78_500, windowS: W }); log = r.samples; assert.equal(log.length, 2);
  r = C.noteTick(log, { now: now + 3 * W, tick: -78_500, windowS: W }); assert.deepEqual(r.samples, [{ t: now + 3 * W, k: -78_500 }], 'samples older than two windows are dropped'); assert.equal(C.noteTick(log, { now: now + 200, tick: NaN, windowS: W }).changed, false, 'a price that is not a number is not written down');
  assert.equal(C.noteTick([{ t: 'x', k: 1 }, null, { t: now - 10, k: 5 }], { now, tick: 7, windowS: W }).samples.length, 1, 'junk in the list is dropped, the sample inside two minutes stays');
  // A coin's first round waits until the watch covers a whole window: it began before the window did and was never silent for longer than `gapS`
  const G = 1500; const every5 = (from, to, k) => { const out = []; for (let d = from; d <= to; d += 300) out.push({ t: now + d, k }); return out; };
  let g = C.guardedTick([{ t: now, k: -78_000 }], { now: now + 60, tick: -78_000, windowS: W, gapS: G }); assert.deepEqual([g.ok, g.covered], [false, false], 'a minute is not a watch');
  g = C.guardedTick(every5(0, 1200, -78_000), { now: now + 1260, tick: -78_000, windowS: W, gapS: G }); assert.deepEqual([g.ok, g.covered], [false, false], 'twenty minutes are not a window');
  const flat = every5(0, 3000, -78_000); const T = now + 3060; /* fifty minutes of prices: the first ones are older than the window, so the price when it began is on record */
  g = C.guardedTick(flat, { now: T, tick: -78_000, windowS: W, gapS: G }); assert.deepEqual([g.ok, g.covered, g.tick, g.held], [true, true, -78_000, false]);
  // THE ATTACK: the price is pumped 50% (4,055 ticks) right before the round. The round acts on the price before the pump.
  g = C.guardedTick(flat, { now: T, tick: -78_000 + 4055, windowS: W, gapS: G }); assert.equal(g.tick, -78_000); assert.equal(g.held, true); assert.equal(g.now, -73_945);
  // the pump has to be held for the WHOLE window before a round follows it: while one price from before it is on record for the window, nothing moves
  const pumped = [...flat, ...every5(3300, 6600, -73_945)];
  g = C.guardedTick(pumped, { now: now + 4500, tick: -73_945, last: -78_000, windowS: W, gapS: G, maxRiseTicks: 2231 }); assert.equal(g.tick, -78_000, 'a price from before the pump is still inside the window');
  g = C.guardedTick(pumped, { now: now + 3000 + W + 60, tick: -73_945, last: -78_000, windowS: W, gapS: G, maxRiseTicks: 2231 }); assert.equal(g.tick, -78_000, 'the price when the window began counts too: it was the last one before the pump');
  g = C.guardedTick(pumped, { now: now + 6600, tick: -73_945, last: -78_000, windowS: W, gapS: G, maxRiseTicks: 2231 }); assert.equal(g.low, -73_945); assert.equal(g.covered, true); assert.equal(g.tick, -78_000 + 2231, 'held for the whole window: one step (25%) a round, however high the price');
  g = C.guardedTick(pumped, { now: now + 6600, tick: -73_945, last: -74_500, windowS: W, gapS: G, maxRiseTicks: 2231 }); assert.equal(g.tick, -73_945);
  // down, a round follows at once
  g = C.guardedTick(flat, { now: T, tick: -90_000, last: -78_000, windowS: W, gapS: G }); assert.equal(g.tick, -90_000);
  // A SILENCE in the watch (a restart, a parked coin): prices on record before and after it, all high, and the round still does not go up until a whole
  // window has been watched without one. Fifteen minutes of high prices after an hour of nothing are not a window.
  const holed = [...every5(0, 600, -73_945), ...every5(4500, 5400, -73_945)]; g = C.guardedTick(holed, { now: now + 5460, tick: -73_945, last: -78_000, windowS: W, gapS: G, maxRiseTicks: 2231 });
  assert.deepEqual([g.ok, g.covered, g.tick], [true, false, -78_000], 'never up across a silence'); assert.ok(g.gapS > G); assert.equal(C.guardedTick(holed, { now: now + 5460, tick: -80_000, last: -78_000, windowS: W, gapS: G }).tick, -80_000, 'down at once, as always');
  assert.equal(C.guardedTick(holed, { now: now + 5460, tick: -73_945, windowS: W, gapS: G }).ok, false, 'and a coin that never had a round waits');
  // after a long outage with nothing on record at all, the same
  g = C.guardedTick([], { now: now + 99_999, tick: -70_000, last: -78_000, windowS: W, gapS: G }); assert.deepEqual([g.ok, g.covered, g.tick], [true, false, -78_000]);
  g = C.guardedTick([], { now: now + 99_999, tick: -80_000, last: -78_000, windowS: W, gapS: G }); assert.equal(g.tick, -80_000); assert.equal(C.guardedTick([], { now, tick: -80_000, windowS: W, gapS: G }).ok, false);
  // the policy's own numbers
  assert.equal(C.PRO_POLICY.guard.windowS, 2700); assert.equal(C.PRO_POLICY.guard.gapS, 1500, 'a slot and ten minutes'); assert.equal(C.PRO_POLICY.guard.maxRiseTicks, 2231, '25%');
});

test('🌾 the size of a day: what the chain says was in range, and never more than a tenth of what that holds in the price\'s tick', () => {
  // 2 SOL each side, 5% wide each side, at 4e-7 SOL a coin: about 0.4 SOL sits in the price's own 1% tick
  const L = 4_061_689_226_700n, tick = -78_245; const v = C.tickValue(L, tick, 100); assert.ok(v > 400_000_000n && v < 412_000_000n, `${v}`); assert.equal(C.tickValue(0n, tick), 0n); assert.equal(C.tickValue('junk', tick), 0n);
  // the day's truth, from the pool's own reward counter (numbers measured against the program: six empty hours, six hours of that liquidity, twelve of dust)
  const dust = 81_233_784n; const rate = 209_792_400_496_162_950_157_726n; const truth = C.harmonicLiquidity({ rate, openTime: 1_794_600_120, endTime: 1_794_686_520, growth0: 0n, growth1: 111_568_387_996_681_996_494n, returnedLamports: 245_653_966n });
  const expected = 64_800n * L * dust / (21_600n * dust + 43_200n * L); assert.ok(truth > expected - expected / 1000n && truth < expected + expected / 1000n, `${truth} against ${expected}`); assert.ok(truth < dust * 2n, 'liquidity that left after six hours barely counts: the dust that stayed took most of the stream');
  assert.equal(C.harmonicLiquidity({ rate, openTime: 0, endTime: 86_400, growth0: 5n, growth1: 5n }), 0n, 'nobody in range'); assert.equal(C.harmonicLiquidity({ rate: 0n, openTime: 0, endTime: 86_400, growth0: 0n, growth1: 9n }), 0n);
  assert.equal(C.harmonicLiquidity({ rate, openTime: 0, endTime: 86_400, growth0: (1n << 128n) - 10n, growth1: rate * 86_400n / L - 10n }), L, 'the counter wraps, the difference does not');
  // A FIRST DAY is a small one, whatever stands in range: a liquidity that leaves again can take that much and no more
  const B = 5_000_000_000n; let d = C.planFarmDay({ budget: B, now: 1000, liquidity: L * 100n, tick }); assert.deepEqual([d.ok, d.probe, d.lamports], [true, true, C.PRO_POLICY.farm.probeLamports]);
  d = C.planFarmDay({ budget: B, now: 1000, liquidity: L, tick }); assert.deepEqual([d.ok, d.probe], [true, true]); assert.equal(d.lamports, v / 10n, 'a tenth of what the liquidity holds in the tick, when that is less than a first day');
  // THE DUST: a position of a few lamports gets a day of nothing
  d = C.planFarmDay({ budget: B, now: 1000, liquidity: dust, tick }); assert.equal(d.ok, false); assert.match(d.why, /thin/); assert.equal(C.planFarmDay({ budget: B, now: 1000, liquidity: 0n, tick }).ok, false); assert.match(C.planFarmDay({ budget: B, now: 1000, liquidity: 0n, tick }).why, /nobody provides liquidity/);
  // after a day the chain reports on: the next is sized on the LOWER of what was really there and what is there now
  d = C.planFarmDay({ budget: B, now: 90_000, liquidity: L * 100n, tick, truth: { at: 86_400, liquidity: (L * 100n).toString() } }); assert.deepEqual([d.ok, d.probe], [true, false]); assert.equal(d.lamports, C.tickValue(L * 100n, tick) / 10n, 'no longer a first day');
  d = C.planFarmDay({ budget: B, now: 90_000, liquidity: L * 100n, tick, truth: { at: 86_400, liquidity: dust.toString() } }); assert.equal(d.ok, false, 'a crowd that shows up for the sizing does not count: yesterday says dust'); assert.equal(d.ref, dust);
  d = C.planFarmDay({ budget: B, now: 90_000, liquidity: L, tick, truth: { at: 86_400, liquidity: (L * 100n).toString() } }); assert.equal(d.ref, L, 'and liquidity that left since does not count either');
  d = C.planFarmDay({ budget: 20_000_000n, now: 90_000, liquidity: L * 100n, tick, truth: { at: 86_400, liquidity: (L * 100n).toString() } }); assert.equal(d.lamports, 20_000_000n, 'never more than the budget'); assert.equal(C.planFarmDay({ budget: 1_000_000n, now: 1000, liquidity: L, tick }).ok, false);
  // a truth that is old, or a day nobody was in range for, says nothing: the next day is a first day again
  assert.equal(C.planFarmDay({ budget: B, now: 86_400 + C.PRO_POLICY.farm.truthMaxAgeS + 1, liquidity: L * 100n, tick, truth: { at: 86_400, liquidity: (L * 100n).toString() } }).probe, true); assert.equal(C.planFarmDay({ budget: B, now: 90_000, liquidity: L, tick, truth: { at: 86_400, liquidity: '0' } }).probe, true);
  // THE VERDICT on a finished day: under a quarter of the liquidity it was sized on really stayed, so somebody took the stream and left. First days pause, twice as long each time
  let tr = C.farmVerdict({ truthLiquidity: dust, ref: L, trust: null, now: 100_000 }); assert.deepEqual(tr, { strikes: 1, until: 100_000 + 86_400, betrayed: true }); tr = C.farmVerdict({ truthLiquidity: dust, ref: L, trust: tr, now: 300_000 }); assert.deepEqual([tr.strikes, tr.until], [2, 300_000 + 2 * 86_400]);
  d = C.planFarmDay({ budget: B, now: 300_100, liquidity: L, tick, trust: tr }); assert.equal(d.ok, false); assert.match(d.why, /did not stay/); assert.equal(C.planFarmDay({ budget: B, now: tr.until + 1, liquidity: L, tick, trust: tr }).ok, true);
  assert.deepEqual(C.farmVerdict({ truthLiquidity: L / 3n, ref: L, trust: tr, now: 1 }), { strikes: 0, until: 0, betrayed: false }, 'a day that held: the slate is clean'); assert.equal(C.farmVerdict({ truthLiquidity: 0n, ref: L, trust: tr, now: 1 }).betrayed, false, 'a day nobody was in range for came back whole: nothing was taken');
  for (let i = 0; i < 9; i++) tr = C.farmVerdict({ truthLiquidity: 1n, ref: L, trust: tr, now: 0 }); assert.equal(tr.until, 32 * 86_400, 'a month at most');
  assert.equal(C.PRO_POLICY.farm.dayCapPct, 10); assert.equal(C.PRO_POLICY.farm.probeLamports, 50_000_000n); assert.equal(C.PRO_POLICY.farm.minLamports, 10_000_000n);
});

test('the pot comes in: a swap into SOL is shared the way the module shares it, and the pot is marked spent', () => {
  const b = C.emptyBook(); b.journal = { sig: 'sw1' };
  C.applyStep(b, { engine: 'in', kind: 'fees-in', sig: 'sw1', mode: 'citadel', potRaw: '25000000' }, { lamports: 1_000_000_001n }, { now: 5 });
  assert.deepEqual(b.budget, { wall: '500000000', bedrock: '300000000', farm: '200000001' }); assert.equal(b.stats.inLamports, '1000000001'); assert.equal(b.potSpentRaw, '25000000'); assert.equal(b.journal, null); assert.equal(C.audit(b), 0n);
  assert.deepEqual(b.log.at(-1), { at: 5, engine: 'in', kind: 'fees-in', sig: 'sw1', lamports: '1000000001', potRaw: '25000000' });
  // a second swap before the router took the first one off the pot adds up
  C.applyStep(b, { engine: 'in', kind: 'fees-in', sig: 'sw2', mode: 'wall', potRaw: '5' }, { lamports: 7n }); assert.equal(b.potSpentRaw, '25000005'); assert.equal(b.budget.wall, '500000007'); assert.equal(C.audit(b), 0n);
  // a swap that paid nothing in still spent the pot: nothing is credited, nothing goes under zero
  C.applyStep(b, { engine: 'in', kind: 'fees-in', sig: 'sw3', mode: 'wall', potRaw: '9' }, { lamports: -5000n }); assert.equal(b.budget.wall, '500000007'); assert.equal(b.potSpentRaw, '25000014');
});

test('what the keeper looks after, and what a coin that left still has to settle', () => {
  const e = C.emptyBook(); assert.equal(C.hasWork(e), false); assert.equal(C.hasWork(null), false); assert.equal(C.hasWork('x'), false); assert.equal(C.leftovers(e, 100), false);
  const with_ = patch => ({ ...C.emptyBook(), ...patch });
  for (const patch of [{ journal: { sig: 's' } }, { wall: { ticks: [] } }, { sync: { nft: 'n' } }, { pool: 'P' }, { unburnedRaw: '1' }, { potSpentRaw: '1' }, { handBack: '1' }, { budget: { wall: '20000000', bedrock: '0', farm: '0' } }, { budget: { wall: '10000000', bedrock: '6000000', farm: '4000000' } }]) assert.equal(C.hasWork(with_(patch)), true, JSON.stringify(patch));
  assert.equal(C.hasWork(with_({ budget: { wall: '19999999', bedrock: '0', farm: '0' } })), false, 'a few lamports and no pool: nothing to do until more fees arrive');
  // a coin that left: a pool and a locked band are not leftovers, a budget of one lamport is
  assert.equal(C.leftovers(with_({ pool: 'P' }), 100), false); assert.equal(C.leftovers(with_({ pool: 'P', budget: { wall: '1', bedrock: '0', farm: '0' } }), 100), true);
  assert.equal(C.leftovers(with_({ pool: 'P', farm: { endTime: 500, returned: false } }), 400), false, 'a day that still runs is left alone'); assert.equal(C.leftovers(with_({ pool: 'P', farm: { endTime: 500, returned: false } }), 501), true); assert.equal(C.leftovers(with_({ pool: 'P', farm: { endTime: 500, returned: true } }), 501), false);
  assert.equal(C.leftovers(with_({ pool: 'P', bedrock: { nft: 'B' }, bedCheckedAt: 1000 }), 1000 + 21_600), false); assert.equal(C.leftovers(with_({ pool: 'P', bedrock: { nft: 'B' }, bedCheckedAt: 1000 }), 1000 + 21_601), true, 'its fees are collected four times a day');
  // A BOOK THAT WAS WOUND DOWN is not visited every round for ever because it has a pool: what it left on chain is the upkeep lane's (leftovers).
  // Anything that needs a hand still brings the keeper, and a round that works the book again makes it a live one
  assert.equal(C.hasWork(with_({ pool: 'P', unwoundAt: 1000 })), false); assert.equal(C.hasWork(with_({ pool: 'P', unwoundAt: 0 })), true); for (const patch of [{ wall: { ticks: [] } }, { journal: { sig: 's' } }, { handBack: '1' }, { unburnedRaw: '1' }]) assert.equal(C.hasWork(with_({ pool: 'P', unwoundAt: 1000, ...patch })), true, JSON.stringify(patch));
});

test('the keeper\'s own copy of "a Pro book with work" says what the engine\'s says, book for book', async () => {
  // solana/keeper-select.mjs imports nothing, so it repeats the rule; this is what keeps the two from drifting apart
  const KS = await import('../solana/keeper-select.mjs'); const with_ = patch => ({ ...C.emptyBook(), ...patch });
  const books = [null, {}, C.emptyBook(), with_({ pool: 'P' }), with_({ pool: 'P', unwoundAt: 5 }), with_({ pool: 'P', unwoundAt: 5, wall: { ticks: [] } }), with_({ journal: { sig: 's' } }), with_({ sync: { nft: 'n' } }), with_({ unburnedRaw: '1' }), with_({ potSpentRaw: '1' }), with_({ handBack: '1' }),
    with_({ budget: { wall: '20000000', bedrock: '0', farm: '0' } }), with_({ budget: { wall: '19999999', bedrock: '0', farm: '0' } }), with_({ budget: { wall: '10000000', bedrock: '6000000', farm: '4000000' } }), with_({ pool: 'P', unwoundAt: 5, budget: { wall: '1', bedrock: '0', farm: '0' } })];
  for (const b of books) assert.equal(KS.proHeld({ pro: b }), C.hasWork(b), JSON.stringify(b)); assert.equal(KS.proHeld({}), false); assert.equal(KS.proHeld(null), false);
  // and the retire policy never takes a coin whose book is live: SOL in a book or in bids is not a pot of the pair token, it is never "dust"
  const R = await import('../solana/retire.mjs'); const N = 2_000_000_000; const l = { createdAt: N - 10 * 86_400, quoteDecimals: 9, mode: 'wall' }; const metrics = { volumeUsd: 100, quoteUsd: 150 }; const cfg = { ...R.RETIRE, afterDays: 3, maxVolumeUsd: 500, sweepMaxUsd: 10 };
  assert.equal(R.keepReason(l, { now: N, metrics, modeRow: {}, cfg }), '', 'a dead coin with no book goes'); assert.match(R.keepReason(l, { now: N, metrics, modeRow: { pro: with_({ pool: 'P' }) }, cfg }), /DLMM Pro book/); assert.match(R.keepReason(l, { now: N, metrics, modeRow: { pro: with_({ wall: { ticks: [] } }) }, cfg }), /DLMM Pro book/);
  assert.equal(R.keepReason(l, { now: N, metrics, modeRow: { pro: with_({ pool: 'P', unwoundAt: 5 }) }, cfg }), '', 'a book that was wound down does not keep a coin'); assert.equal(R.keepReason(l, { now: N, metrics, modeRow: { pro: with_({ pool: 'P' }) }, cfg, force: true }), '', 'by hand, with --force, an operator may');
});

test('a new position\'s price: the pool against the coin\'s own market, two usable ticks either way', async () => {
  const LPM = await import('../solana/pro-lp.mjs'); const ok = (pool, market) => LPM.lpPriceCheck(pool, market, 100);
  assert.deepEqual([0, 1, 200, -200].map(d => ok(-78_300, -78_300 + d).ok), [true, true, true, true]); assert.deepEqual([201, -201, 2231, -5000].map(d => ok(-78_300, -78_300 + d).ok), [false, false, false, false]);
  const under = ok(-78_300, -77_800); assert.equal(under.known, true); assert.equal(under.tick, -77_800); assert.ok(under.offPct < -4.8 && under.offPct > -5); assert.match(under.why, /4\.9% under the coin's market price right now: a position opened here would sell its coins too cheap/); assert.ok(Math.abs(under.price / C.solPerCoin(-77_800) - 1) < 1e-12);
  const above = ok(-78_300, -78_800); assert.ok(above.offPct > 5 && above.offPct < 5.2); assert.match(above.why, /5\.1% above the coin's market price right now: a position opened here would buy coins too dear/);
  for (const none of [null, undefined, NaN, 'x', Infinity]) { const r = LPM.lpPriceCheck(-78_300, none, 100); assert.equal(r.ok, false, String(none)); assert.equal(r.known, false); assert.match(r.why, /market price cannot be read/); }
  assert.equal(LPM.LP.maxOffSpacings, 2); assert.equal(LPM.lpPriceCheck(0, 20, 10).ok, true, 'two spacings of the pool it is asked about'); assert.equal(LPM.lpPriceCheck(0, 21, 10).ok, false);
});

test('what the coin page is told about a wall and a farm\'s first day', () => {
  const book = C.emptyBook(); book.pool = 'P'; book.wall = { ticks: [{ id: -5000, lamports: '300000000' }, { id: -4700, lamports: '300000000' }, { id: -1200, lamports: '50000000' }, { id: -1100, lamports: '50000000' }], top: -1100 }; book.farm = { openTime: 100, endTime: 86_500, lamports: '50000000', probe: true };
  const s = C.bookSummary(book, 'citadel', { now: 200 }); assert.equal(s.wall.standingSol, 0.7); assert.equal(s.wall.rungs, 4); assert.equal(s.wall.top, -1100); assert.equal(s.wall.bottom, -5000); assert.equal(s.farm.probe, true); assert.equal(s.farm.live, true);
  const lv = C.wallLevels(book.wall, { tick: -1000 }); assert.deepEqual(lv.map(x => [x.tick, x.sol]), [[-1100, 0.05], [-1200, 0.05], [-4700, 0.3], [-5000, 0.3]], 'highest first'); assert.ok(lv[0].underPct < -0.9 && lv[0].underPct > -1.1 && lv[3].underPct < -32);
  assert.equal(C.bookSummary(C.emptyBook(), 'farm', { now: 200 }).farm.probe, false); assert.deepEqual(C.emptyBook().held, { wall: null, bedrock: null }); assert.equal(C.emptyBook().wallRest, null);
});

test('🧱 what a wall paid for what it bought: the highest rung first, each at its own price', () => {
  const at = t => Math.exp(t * Math.log(1.0001)); const ticks = [{ id: -300, lamports: '1000000' }, { id: -100, lamports: '3000000' }, { id: -200, lamports: '2000000' }]; // given in any order
  assert.equal(C.fillCost(ticks, 0n), 0n); assert.equal(C.fillCost([], 5n), 0n); assert.equal(C.fillCost(null, 5n), 0n);
  const top = 3_000_000 / at(-100); assert.equal(C.fillCost(ticks, BigInt(Math.floor(top / 2))), BigInt(Math.round(Math.floor(top / 2) * at(-100))), 'half of the top rung, at the top rung\'s price');
  const two = top + 1_000_000 / at(-200); assert.equal(C.fillCost(ticks, BigInt(Math.round(two))), 4_000_000n, 'the top rung in full and half of the next');
  assert.equal(C.fillCost(ticks, 10n ** 15n), 6_000_000n, 'never more than the rungs hold');
  // a rung with nothing on it is skipped
  assert.equal(C.fillCost([{ id: 0, lamports: '0' }, { id: -10_000, lamports: '100' }], 10n ** 6n), 100n);
});

// `npm run test:pro` on a 512 MB server: the four files that start a simulator died at once with `std::bad_alloc`, beside the live keeper,
// and nothing said that the machine was the matter. The runner (scripts/pro-test.mjs) asks this first.
test('the runner looks at the machine first: a small server is told in words, a busy one too, and a Mac is not turned away for memory it only lends', () => {
  const GB = 1024 ** 3, MB = 1024 ** 2; const no = { force: false };
  const laptop = room({ platform: 'linux', total: 8 * GB, free: 6 * GB, limit: 0, avail: 6 * GB }); assert.deepEqual(laptop, { limitMb: 8192, freeMb: 6144 }); assert.equal(tooSmall(laptop, no), '');
  // a container's limit counts, not the host's memory: 512 MB with the service already in it
  const server = room({ platform: 'linux', total: 64 * GB, free: 40 * GB, limit: 512 * MB, avail: 190 * MB }); assert.deepEqual(server, { limitMb: 512, freeMb: 190 });
  assert.equal(tooSmall(server, no), 'this machine has 512 MB of memory in all');
  // enough in all, not enough left
  const busy = room({ platform: 'linux', total: 16 * GB, free: 300 * MB, limit: 0, avail: 300 * MB }); assert.equal(tooSmall(busy, no), 'this machine has 300 MB free of 16384 MB');
  // a limit the system reports as "none" in its own way is no limit
  for (const none of [0, 2 ** 62, NaN]) assert.equal(room({ platform: 'linux', total: 8 * GB, free: 6 * GB, limit: none, avail: 6 * GB }).limitMb, 8192);
  // macOS counts memory it would hand over at once as used: what is "free" there is not a number to act on
  const mac = room({ platform: 'darwin', total: 16 * GB, free: 120 * MB, limit: 0, avail: 120 * MB }); assert.equal(mac.freeMb, null); assert.equal(tooSmall(mac, no), '');
  assert.match(tooSmall(room({ platform: 'darwin', total: 1 * GB, free: 1 * GB, limit: 0, avail: 0 }), no), /1024 MB of memory in all/);
  // right at what is needed runs; the operator can insist; and the real machine answers with numbers
  assert.equal(tooSmall({ limitMb: NEED_MB, freeMb: NEED_MB }, no), ''); assert.notEqual(tooSmall({ limitMb: 8192, freeMb: NEED_MB - 1 }, no), ''); assert.equal(tooSmall(server, { force: true }), '');
  const here = room(); assert.ok(Number.isInteger(here.limitMb) && here.limitMb > 0 && (here.freeMb === null || (Number.isInteger(here.freeMb) && here.freeMb <= here.limitMb)));
  // what is said: where to run them, why not here, and that nothing failed
  const said = notRunNotice(tooSmall(server, no)); for (const w of ['NOT RUN', '512 MB of memory in all', 'your own computer or in CI', 'shares its memory with the service', 'EMBER_PRO_TEST_FORCE=1']) assert.ok(said.includes(w), w);
  const died = diedNotice(['tests/pro.test.mjs'], server, { saidMemory: true, arch: 'x64' }); for (const w of ['tests/pro.test.mjs', 'not an assertion failing', 'the lines above say so', '190 MB free of 512 MB']) assert.ok(died.includes(w), w); assert.ok(!died.includes('x86_64'));
  // memory to spare and nothing in the output about memory, on x86_64: the simulator's own trouble there is named, and only there
  assert.ok(diedNotice(['tests/pro.test.mjs'], laptop, { saidMemory: false, arch: 'x64' }).includes('x86_64')); assert.ok(!diedNotice(['tests/pro.test.mjs'], laptop, { saidMemory: false, arch: 'arm64' }).includes('x86_64'));
  for (const text of [said, died]) assert.ok(!text.includes('\u2014'));
});
