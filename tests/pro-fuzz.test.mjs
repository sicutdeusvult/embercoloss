// DLMM Pro modules against an adversary with a free hand in the pool, on Meteora's REAL program (LiteSVM, tests/helpers/pro-svm.mjs).
//
// The hand-written tests in tests/pro.test.mjs each prove one thing somebody thought of. This one is for what nobody thought of: a seeded random
// trader who, between the keeper's rounds AND in the moment a wall is down inside a round, sells into the wall (a few atoms or a lot), moves the
// empty pool's price down with an order of his own and a sale into it, moves it up the same way, leaves coins for sale at any tick (a few thousand
// lamports' worth or 0.04 SOL), rests a huge order far above the market, cancels his orders again, and provides liquidity around the price and takes
// it out again, while the market walks, fees arrive, and now and then a third of a day passes at once.
//
// After EVERY round:
//   the book explains every lamport (audit 0) and, with no transaction in flight, the wallet moved by exactly what left the budgets;
//   the book never relies on coins that are not in the wallet;
//   A BID NEVER MOVES UP: above every price level the wall holds no more than it held there before, plus the money that is new;
//   AND IS NOT PUT BACK LOWER: at or under every price level it holds no more than before plus the new money (what is left of a rung that was
//   sold into, when it is too small to stand alone, joins the bid below: under 0.002 SOL, once);
//   on a Citadel: what is locked stays locked, and no band is opened above the price the round acted on.
// And when he goes home, leaving his orders where they are: six quiet rounds later the wall stands with everything that stood back on it and
// nothing waiting. (Or there is no money for a wall: when he left more coins for sale under the market than the wall holds, its money bought
// them, at his price, and burned them. That is a sale into the wall at a worse price than its bids offered, and it is what a wall is for.)
//
// It earned its place: run against the engine as it stood before "a bid is not put back lower", every seed fails within fifteen rounds.
// More seeds, more rounds:  EMBER_PRO_FUZZ_SEEDS=1,2,3,4,5,6,7,8 EMBER_PRO_FUZZ_CITADEL_SEEDS=1,2,3,4 EMBER_PRO_FUZZ_ROUNDS=50 node --test tests/pro-fuzz.test.mjs
// (LiteSVM does not give back the memory of a bank it has run a few hundred transactions in: about 0.2 GB a seed at 50 rounds. Split a long campaign
// into several commands of a dozen seeds each.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { svmMissing, proWorld, lpIn, lpOut, Keypair, PublicKey, NATIVE_MINT, BN } from './helpers/pro-svm.mjs';

const missing = svmMissing(); const skip = missing ? `LiteSVM world not available: ${missing}` : false;
process.env.EMBER_DLMM_PRO = '1';
const P = await import('../solana/pro.mjs'); const C = await import('../solana/pro-core.mjs');
const SOL = 1_000_000_000n; const big = v => BigInt(v ?? 0); const show = list => JSON.stringify(list, (k, v) => (typeof v === 'bigint' ? String(v) : v));
const seedsOf = (name, d) => String(process.env[name] || d).split(',').map(Number).filter(Number.isFinite); const ROUNDS = Math.max(5, Number(process.env.EMBER_PRO_FUZZ_ROUNDS) || 30);
/** mulberry32: the same seed, the same adversary, on every machine. */
const rng = seed => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };

async function campaign(mode, seed) {
  const R = rng(seed); const pick = (a, b) => a + Math.floor(R() * (b - a + 1)); const W = await proWorld({ dust: 5_000_000_000n }); W.B.chainFails(true); /* a transaction the chain refuses lands, pays its fee and stays on record, as on a chain */
  const sh = W.shelf({ dustRaw: 5_000_000_000n }); const book = sh.book; const w0 = W.worth(); let credited = mode === 'wall' ? SOL : 3n * SOL; P.credit(book, mode, credited); let market = W.tick; const logs = [];
  const round = () => P.runProRound(W.l, mode, { book, persist: sh.persist, marketTick: market, log: m => logs.push(m) });
  let r = await round(); assert.equal(r.engines.wall.action, 'stood', `seed ${seed}: a first wall`); const pool = new PublicKey(book.pool); const real = W.X._deps.send; const mine = []; const positions = []; const acts = [];
  const tickNow = async () => (await W.X.readPool(book.pool)).tick;
  const order = async (ask, id, amount) => { const n = Keypair.generate(); const o = await W.client.limitOrder.openLimitOrder({ pool, nftMint: n.publicKey, owner: W.trader.publicKey, payer: W.trader.publicKey, tokenMint: ask ? W.mint.publicKey : NATIVE_MINT, parameters: { isAskSide: ask, maxAmount: new BN(String(amount)), relativeTick: null, ticks: [{ id, amount: new BN(String(amount)) }] } }); await W.B.send(o.tx, [W.trader, n]); mine.push(n); };
  /** One thing the adversary does. What the program refuses him (a sale with nothing to sell into, an order on the wrong side of the price) is simply not done. */
  const act = async which => { const pt = await tickNow(); const a = C.alignDown(pt, 100);
    try {
      if (which === 'sell') await W.trade(W.trader, book.pool, { sell: true, amountIn: BigInt(Math.max(1000, Math.floor([200, 50_000, 3_000_000, 30_000_000][pick(0, 3)] / C.priceOfTick(pt)))) });
      else if (which === 'down') { const low = a - 100 * pick(1, 50); await order(false, low, 3_000_000); await W.trade(W.trader, book.pool, { sell: true, amountIn: BigInt(Math.floor(pick(200_000, 2_500_000) / C.priceOfTick(low))) }); }
      else if (which === 'ask') { const id = a + 100 * pick(1, 40); await order(true, id, BigInt(Math.floor([5_000, 60_000, 700_000, 5_000_000, 40_000_000][pick(0, 4)] / C.priceOfTick(id)))); }
      else if (which === 'far') await order(true, a + 100 * pick(60, 90), 50_000_000_000_000n);
      else if (which === 'up') { const id = a + 100 * pick(5, 40); await order(true, id, BigInt(Math.floor(400_000 / C.priceOfTick(id)))); await W.trade(W.trader, book.pool, { sell: false, amountIn: BigInt(pick(50_000, 300_000)) }); }
      else if (which === 'lp') positions.push(await lpIn(W, book.pool, BigInt(pick(1, 50)) * 1_000_000n, [300, 500, 1000][pick(0, 2)]));
      else if (which === 'lpout' && positions.length) await lpOut(W, positions.splice(pick(0, positions.length - 1), 1)[0]);
      else if (which === 'cancel' && mine.length) { const n = mine.splice(pick(0, mine.length - 1), 1)[0]; const c = await W.client.limitOrder.cancelLimitOrder({ pool, nftMint: n.publicKey, owner: W.trader.publicKey, signer: W.trader.publicKey, tokenXMint: W.mint.publicKey, tokenYMint: NATIVE_MINT }); await W.B.send(c.tx, [W.trader]); }
      acts.push(which);
    } catch { acts.push(`${which}!`); } };
  const KIND = ['sell', 'down', 'ask', 'far', 'up', 'cancel', 'ask', 'down', 'lp', 'lpout', 'sell'];
  /** What the wall holds, tick by tick: standing, or written down to go back while it is down. */
  const levels = b => (b.wall && !b.wall.cancelled && b.wall.ticks.length ? b.wall.ticks : b.wallRest || []).map(x => ({ id: Number(x.id), lamports: big(x.lamports) }));
  const above = (list, id) => list.filter(x => x.id > id).reduce((s, x) => s + x.lamports, 0n); const atOrBelow = (list, id) => list.filter(x => x.id <= id).reduce((s, x) => s + x.lamports, 0n);
  const seen = { stood: 0, standing: 0, waiting: 0, error: 0, pending: 0, hooked: 0 };
  try {
    for (let i = 0; i < ROUNDS; i++) {
      for (let k = pick(0, 2); k > 0; k--) await act(KIND[pick(0, KIND.length - 1)]);
      if (R() < 0.5) { const add = BigInt(pick(5, 200)) * 1_000_000n; P.credit(book, mode, add); credited += add; }
      market += pick(-300, 300); const before = levels(book); const locked0 = big(book.stats.bedrock.lockedLamports); const bands0 = new Set((book.bedrock?.bands || []).map(b => `${b.lower}/${b.upper}`)); let hooked = 0;
      /* in the moment the book says the wall is down, before the keeper's next transaction leaves */
      if (R() < 0.6) W.X._deps.send = async (...a) => { if (!hooked && !book.wall && book.wallRest?.length) { hooked = 1; seen.hooked++; await act(['down', 'ask', 'up', 'down', 'far'][pick(0, 4)]); if (R() < 0.4) await act('ask'); } return real(...a); };
      W.B.advance(R() < 0.15 ? 30_000 : 900); logs.length = 0; try { r = await round(); } finally { W.X._deps.send = real; }
      const what = r.action === 'pro-pending' ? 'pending' : r.engines.wall?.action || 'none'; seen[what] = (seen[what] || 0) + 1; const after = levels(book); const fresh = big(r.engines.wall?.fresh || 0n);
      const at = `${mode} seed ${seed} round ${i} [${acts.slice(-5).join(',')}]${hooked ? ' (he acted while the wall was down)' : ''} ${what} ${r.engines.wall?.why || r.engines.wall?.error || ''}`;
      assert.equal(C.audit(book), 0n, `${at}: the book explains every lamport`); if (!book.journal) assert.equal(w0 - W.worth(), credited - C.budgetOf(book), `${at}: the wallet moved by what left the budgets`);
      assert.ok(W.coins(W.platform) >= big(book.dustRaw) + big(book.unburnedRaw), `${at}: the coins the book relies on are in the wallet`);
      if (!book.journal) for (const id of new Set([...before, ...after].flatMap(x => [x.id, x.id - 1]))) {
        assert.ok(above(after, id) <= above(before, id) + fresh, `${at}: A BID MOVED UP: ${above(after, id)} lamports stand above tick ${id} where ${above(before, id)} stood and ${fresh} is new\nbefore ${show(before)}\nafter  ${show(after)}`);
        if (after.length < 25) assert.ok(atOrBelow(after, id) <= atOrBelow(before, id) + fresh + 2_000_000n, `${at}: A BID WAS PUT BACK LOWER: ${atOrBelow(after, id)} lamports stand at or under tick ${id} where ${atOrBelow(before, id)} stood and ${fresh} is new\nbefore ${show(before)}\nafter  ${show(after)}`); }
      if (book.wall && !book.wall.cancelled) assert.ok(await W.X.readOrder(book.wall.nft), `${at}: the wall the book believes in is on chain`);
      if (mode !== 'wall') { assert.ok(big(book.stats.bedrock.lockedLamports) >= locked0, `${at}: what is locked stays locked`); for (const b of (book.bedrock?.bands || []).filter(b => !bands0.has(`${b.lower}/${b.upper}`))) assert.ok(b.upper <= C.alignDown(market, 100), `${at}: a band was opened at ${b.lower}..${b.upper}, above the price the round acted on (${market})`); }
    }
    // he goes home, and his orders stay where they are. A little money arrives, the market holds still, and six rounds pass
    P.credit(book, mode, 50_000_000n); credited += 50_000_000n; for (let i = 0; i < 6; i++) { W.B.advance(900); logs.length = 0; r = await round(); }
    const fin = r.engines.wall; const say = `${mode} seed ${seed} after six quiet rounds (${JSON.stringify(seen)}): ${fin?.action} ${fin?.why || fin?.error || ''}\n${logs.slice(-6).join('\n')}`;
    assert.equal(book.journal, null, say); assert.equal(C.audit(book), 0n, say); assert.equal(w0 - W.worth(), credited - C.budgetOf(book), say);
    const stands = Boolean(book.wall && !book.wall.cancelled && book.wall.ticks.length); assert.ok(!book.wallRest?.length, `everything that stood is back, or bought what he left for sale under it: ${say}`);
    if (stands) { assert.ok(!(fin?.waits > 0n), `nothing waits: ${say}`); assert.ok(C.alignDown(await tickNow(), 100) >= book.wall.top, `the pool's price is at or above the highest bid: ${say}`); }
    else { assert.ok(big(book.budget.wall) < 40_000_000n, `no wall stands and ${book.budget.wall} lamports sit in its budget: ${say}`); assert.ok(big(book.stats.wall.spentLamports) > credited / (mode === 'wall' ? 2n : 4n), `its money bought coins (${book.stats.wall.spentLamports} lamports' worth): ${say}`); }
    if (mode !== 'wall') assert.ok(big(book.budget.bedrock) < 30_000_000n, `the bedrock's money is locked or bought what stood in its way (${book.budget.bedrock} lamports left): ${say}`);
    assert.ok(seen.hooked >= 3, `seed ${seed}: the adversary acted while the wall was down ${seen.hooked} times`);
  } finally { W.X._deps.send = real; W.B.chainFails(false); W.cleanup(); /* at once, not when the test ends: a world holds a whole bank, and a long run walks through many */ }
}

test(`🧱 an adversary with a free hand in the pool, ${ROUNDS} rounds a seed: the books balance every round, no bid moves up, none is put back lower, and when he goes home the wall stands`, { skip }, async () => {
  for (const seed of seedsOf('EMBER_PRO_FUZZ_SEEDS', '1,2,3')) await campaign('wall', seed);
});

test(`🏰 the same adversary against a Citadel: the wall's rules hold beside a bedrock and a farm, what is locked stays locked, and no band is opened above the round's price`, { skip }, async () => {
  for (const seed of seedsOf('EMBER_PRO_FUZZ_CITADEL_SEEDS', '1,2')) await campaign('citadel', seed);
});
