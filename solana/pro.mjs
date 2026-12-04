// ⛏ DLMM PRO modules, the engine: 🧱 The Wall, ⛰ Bedrock, 🌾 Farm and 🏰 Citadel on Meteora DLMM Pro (solana/pro-core.mjs says what each one
// is; solana/dlmmpro.mjs builds the transactions). This file moves the money, one confirmed transaction at a time.
//
// HOW A ROUND KEEPS ITS BOOKS. A coin's engines own SOL in the platform wallet (`book.budget`) and things on chain (an order, a position, a
// reward emission). Every transaction is a STEP:
//   1. it is simulated, which says what it will cost before anything is signed and refuses what the chain would refuse;
//   2. its signature is written into the book's journal BEFORE it is broadcast;
//   3. once it confirms, the transaction's own record says what it did to the wallet, and exactly that is written into the book.
// A crash between 2 and 3 loses nothing: the next round asks the chain what became of the signature and writes it down then. A step that
// cannot be confirmed in time stops the coin's round ("pending") until the chain answers. An order or a position the chain has and the book
// does not (a state file restored from a backup) is adopted, because its address can be derived again.
//
// WHAT THE PLATFORM HOLDS. The orders and positions are owned by the platform wallet: a wall's SOL comes back to the coin's budget when the
// wall is taken down, and to nobody else. Bedrock is locked permanently on chain, for the platform as for everyone. Nothing is ever paid to
// the creator by these modules.
//
// THE SWITCH. EMBER_DLMM_PRO=1 opens the four modules for launches and runs their rounds. Off (the default), a Pro coin's fees pay its holders
// in the pair token and nothing new is placed; what already stands stays where it is until `npm run pro:unwind` takes it down.
import * as C from './pro-core.mjs';
import * as X from './dlmmpro.mjs';
export { isProMode, PRO_MODES, PRO_LABELS, PRO_EMOJI, enginesOf, bookSummary, normalizeBook, emptyBook, budgetOf, audit, hasWork, leftovers, noteTick, guardedTick, SETUP_MIN } from './pro-core.mjs';

const on = v => /^(1|true|yes|on)$/i.test(String(v || ''));
export const PRO = {
  get on() { return on(process.env.EMBER_DLMM_PRO); },
  /** Open for launches and rounds: switched on, and this server has a chain to talk to. */
  get enabled() { return PRO.on && Boolean(String(process.env.SOLANA_RPC_URL || process.env.SOLANA_RPC_URLS || '').trim() || X._deps.conn); },
  /** The demo site (SOLANA_DEMO=1 on a server that holds no platform key) shows the four modules as open: it launches nothing and signs nothing. */
  get demo() { return on(process.env.SOLANA_DEMO) && !String(process.env.SOLANA_PLATFORM_KEYPAIR || '').trim(); },
  /** What the module list shows: open for real, or the demo. Never used to decide whether money moves. */
  get open() { return PRO.enabled || PRO.demo; },
  why() { return PRO.on ? (PRO.enabled ? '' : 'this server has no Solana RPC configured') : 'DLMM Pro modules are switched off on this server (EMBER_DLMM_PRO=1 opens them)'; },
  get intervalMin() { return Math.max(1, Math.round(Number(process.env.SOLANA_PRO_MINUTES || process.env.SOLANA_MODULE_MINUTES || 15))); },
  get minUsd() { const n = Number(process.env.SOLANA_PRO_MIN_USD); return Number.isFinite(n) && n > 0 ? n : 10; },
  program: X.DLMM_PRO_PROGRAM, sdk: X.DLMM_PRO_SDK,
  /** A journal entry that carries no last valid block height (a router's own transaction) is only called dead after this long, the wait solana/reconcile.mjs
   *  uses: a blockhash lives about 90 seconds. One that carries it is called dead once the chain is 150 blocks past it. Either way a node that keeps
   *  history has to say so. */
  journalGiveUpS: 900,
  /** A landed transaction whose record the RPC still does not serve after this long is written down from its simulation instead. */
  journalEstimateS: 3600,
};
const sol = v => (Number(BigInt(v)) / 1e9).toFixed(6);
const big = v => { try { return BigInt(v ?? 0); } catch { return 0n; } };
const short = s => `${String(s).slice(0, 4)}…${String(s).slice(-4)}`;
const msgOf = e => String(e?.message || e).replace(/\s+/g, ' ').slice(0, 220);

// ---- a step -----------------------------------------------------------------------------------------------------------------------------
/** Simulate, journal, send, meter, write down. `effect` is what the journal must carry for the step to be written down later (pro-core
 *  applyStep reads it). Returns { signature, lamports, coinRaw, estimated }. Throws ProError('PENDING') when the transaction was broadcast and
 *  not confirmed in time: the journal stays, and the round stops. */
async function step(ctx, { engine, kind, tx, signers = [], effect = {}, est = null }) {
  const { book, l } = ctx; const platform = await X.D.platform(); const raw = est || await X.simulate(tx, { coinMint: l.mint }); const sim = { ...raw, lamports: raw.lamports - X.withBudget(tx, raw.units) }; /* the simulation ran without a priority fee: the step pays one */
  if (sim.lamports < 0n && -sim.lamports > big(book.budget[engine]) + 20_000n && !ctx.overdraft) throw new X.ProError('BUDGET', `${kind} would cost ${sol(-sim.lamports)} SOL and the ${engine} budget holds ${sol(book.budget[engine])}`);
  const j = { engine, kind, at: X.D.now(), sig: '', est: { lamports: sim.lamports.toString(), coinRaw: sim.coinRaw.toString() }, ...effect }; let signature = '';
  try { signature = await X.D.send(tx, [platform, ...signers], { onSigned: async (sig, info) => { j.sig = sig; if (Number(info?.lastValidBlockHeight) > 0) j.lastValid = Number(info.lastValidBlockHeight); book.journal = j; await ctx.persist(); } }); }
  catch (e) {
    /* Once the signature is written down, only the CHAIN may say that the transaction never landed. Three things are believed at once: nothing was
       signed, the sender's own verdict from the chain (landed === false: it failed on chain, or its blockhash expired and a search of the history
       did not find it), and the outbound blacklist, which refuses before anything is sent. Everything else stays in the journal, a refusal at
       preflight included: the RPC transport sends a request again when an answer is lost (solana/rpc.mjs), and the second answer to a
       transaction that has already landed reads exactly like a refusal. The next visit asks the chain. */
    const never = !j.sig || e?.landed === false || /^BLOCKED/.test(String(e?.message || ''));
    if (!never) { ctx.log(`  ${ctx.tag} ${kind} was broadcast and is not confirmed yet (${short(j.sig)}): the next round asks the chain`); throw Object.assign(new X.ProError('PENDING', `${kind} is not confirmed yet`), { pending: true }); }
    let dirty = book.journal === j; if (dirty) book.journal = null;
    if (j.sig && e?.landed === false && /^transaction failed/i.test(String(e?.message || ''))) dirty = (await failedFee(ctx, j)) || dirty; /* refused ON CHAIN: its network fee was paid all the same */
    if (dirty) await ctx.persist(); throw e;
  }
  /* Confirmed. What it did is read from its own record, never guessed: between the simulation and the block somebody may have sold into the wall,
     and a simulation knows nothing of that. An RPC that does not serve the record yet leaves the step in the journal: the next visit reads it. */
  j.sig = j.sig || signature; if (book.journal !== j) { book.journal = j; await ctx.persist(); }
  const m = await X.meter(signature, { coinMint: l.mint, tries: 8, waitMs: 800 });
  if (!m.found) { j.seen = true; await ctx.persist(); /* it landed: this entry is never dropped, whatever a node says later */ ctx.log(`  ${ctx.tag} ${kind} confirmed (${short(signature)}) and the RPC does not serve its record yet: the next round writes it down`); throw Object.assign(new X.ProError('PENDING', `${kind} is confirmed and not written down yet`), { pending: true }); }
  C.applyStep(book, j, m, { now: X.D.now() }); await ctx.persist();
  return { signature, lamports: m.lamports, coinRaw: m.coinRaw, estimated: false };
}
/** A transaction the chain REFUSED after its simulation had passed (somebody moved the pool in between): nothing moved but its network fee, and the
 *  engine's budget pays that like every other cost, so the book keeps matching the wallet. The fee of a refused swap of the pot (no engine yet) is the
 *  platform's. Returns whether something was written down. */
function bookFailed(ctx, j, m) { if (!C.ENGINES.includes(j.engine) || !m?.found || !m.failed || !(m.lamports < 0n)) return false; C.applyStep(ctx.book, { engine: j.engine, kind: 'failed', was: j.kind, sig: j.sig, at: j.at }, { lamports: m.lamports, coinRaw: 0n }, { now: X.D.now() }); return true; }
async function failedFee(ctx, j) { try { return bookFailed(ctx, j, await X.meter(j.sig, { coinMint: ctx.l.mint, tries: 3, waitMs: 500 })); } catch { return false; } }
/** The transaction the last round left in flight, if any: 'none' | 'settled' | 'dropped' | 'pending'. */
export async function resolveJournal(ctx) {
  const { book, l } = ctx; const j = book.journal; if (!j) return 'none'; const drop = async (written = false) => { book.journal = null; if (!written) C.logLine(book, { at: X.D.now(), engine: j.engine, kind: `${j.kind}:dropped`, sig: j.sig, lamports: '0' }); await ctx.persist(); return 'dropped'; };
  if (!j.sig) return drop(); const age = X.D.now() - Number(j.at || 0); const f = await X.fate(j.sig);
  if (f === 'failed') return drop(await failedFee(ctx, j));
  if ((f === 'landed' || f === 'pending') && !j.seen) { j.seen = true; await ctx.persist(); } if (f === 'pending') return 'pending';
  let m = f === 'landed' ? await X.meter(j.sig, { coinMint: l.mint, tries: 2 }) : { found: false };
  if (!m.found) {
    /* The pool of RPC nodes does not have its record, or does not know the signature at all. That says nothing yet: a node without history answers
       "nothing" for a transaction that landed three minutes ago. The nodes that keep history are asked, and a "nothing" is only believed from one
       that could show a transaction known to have landed (the book's last written step). A transaction somebody SAW land is never dropped. */
    const control = [...(book.log || [])].reverse().find(x => x.sig && x.sig !== j.sig && !/:dropped$/.test(String(x.kind)))?.sig || '';
    const w = await X.whereabouts(j.sig, { control, coinMint: l.mint });
    if (w.found) m = w;
    else if (!j.seen && w.proven && (j.lastValid ? w.height > Number(j.lastValid) + 150 : age > PRO.journalGiveUpS) && age > 120) return drop();
    else { if (age > 1800) ctx.log(`  ${ctx.tag} ${j.kind} (${short(j.sig)}) has been waiting ${Math.round(age / 60)} minutes: ${j.seen ? 'it landed, and no node serves its record' : 'no node that keeps history can say whether it landed (SOLANA_HISTORY_RPC_URL)'}`);
      if (!(j.seen && age >= PRO.journalEstimateS)) return 'pending'; m = { found: true, lamports: big(j.est?.lamports), coinRaw: big(j.est?.coinRaw), estimated: true }; }
  }
  if (m.failed) return drop(bookFailed(ctx, j, m));
  C.applyStep(book, j, m, { now: X.D.now() }); await ctx.persist(); ctx.log(`  ${ctx.tag} ${j.kind} (${short(j.sig)}) had landed: written down${m.estimated ? ' from its simulation' : ''}`); return 'settled';
}

// ---- the pot comes in -------------------------------------------------------------------------------------------------------------------
/** The coin's pot, swapped into SOL by a router's transaction (`tx`, a versioned Jupiter swap of `potRaw` of the pair token, quoted at
 *  `quotedLamports`), as a journaled step like every other: the signature is written down before the broadcast, and what the swap really paid
 *  into the wallet, read from its record, is what the budgets get. The book then carries `potSpentRaw`, which the router takes off the pot in
 *  the same write that clears it, so a crash between the swap and the bookkeeping can neither lose the pot nor swap it twice.
 *  Returns { lamports, signature }; throws PENDING like any step. */
export async function feesIn(l, mode, { book, persist, tx, potRaw, quotedLamports, log = () => {} }) {
  if (!C.isProMode(mode)) throw new Error(`not a DLMM Pro module: ${mode}`); if (book.journal) throw new X.ProError('BUSY', 'a transaction of this coin is still in flight');
  const ctx = { l, mode, book, persist: async () => persist(book), log, marketTick: 0, coinDecimals: 6, tag: `${C.PRO_EMOJI[mode]} ${l.symbol}:`, fills: [], burns: [] };
  const r = await step(ctx, { engine: 'in', kind: 'fees-in', tx, est: { lamports: BigInt(quotedLamports), coinRaw: 0n, units: 0 }, effect: { mode, potRaw: BigInt(potRaw).toString() } });
  return { lamports: r.lamports > 0n ? r.lamports : 0n, signature: r.signature };
}
/** Settle whatever the last visit left in flight, outside a round: 'none' | 'settled' | 'dropped' | 'pending'. */
export async function settle(l, mode, { book, persist, log = () => {} }) { return resolveJournal({ l, mode, book, persist: async () => persist(book), log, marketTick: 0, coinDecimals: 6, tag: `${C.PRO_EMOJI[mode] || '⛏'} ${l.symbol}:`, fills: [], burns: [] }); }

// ---- the pool ---------------------------------------------------------------------------------------------------------------------------
const kindOf = (book, kind) => `${book.ns || ''}${kind}`; /* a rehearsal's book (scripts/pro-spike.mjs) mints under a name of its own, beside the keeper's */
const nftOf = (book, kind, seq) => X.nftFor(book.pool, kindOf(book, kind), seq);
const SLACK = { slack: 1n << 62n }; /* what the chain already did is written down whatever it says */
/** The coin's pool: the one in the book, else the launch pool the chain has (if it is exactly the pool Ember would have made), else a new one at the market's tick. */
async function ensurePool(ctx, engine) {
  const { book, l } = ctx; if (book.pool) return;
  const insp = await X.inspectPool(l.mint);
  if (insp.exists) { if (!insp.usable) throw new X.ProError('POOL_TAKEN', `the coin's launch pool on DLMM Pro already exists with parameters Ember does not put money into (${insp.why})`); book.pool = insp.address; book.spacing = insp.spacing; book.poolAt = X.D.now(); book.adopted = true; await ctx.persist(); ctx.log(`  ${ctx.tag} pool ${short(insp.address)} was already there and is safe to use`); return; }
  /* the pool is every engine's: when the first one's own budget does not cover it (Citadel's wall has half the pot), the others chip in, the biggest first */
  { const short = () => SETUP_MIN - big(book.budget[engine]); for (const e of C.ENGINES.filter(x => x !== engine).sort((a, b) => (big(book.budget[b]) > big(book.budget[a]) ? 1 : -1))) { if (short() <= 0n) break; const give = big(book.budget[e]) < short() ? big(book.budget[e]) : short(); if (give > 0n) { C.moveBudget(book, e, -give); C.moveBudget(book, engine, give); } } }
  const tick0 = C.alignDown(ctx.marketTick, C.PRO_POLICY.tickSpacing); const { tx, pool } = await X.buildCreatePool({ coinMint: l.mint, tick0 });
  const r = await step(ctx, { engine, kind: 'pool-create', tx, effect: { pool, spacing: C.PRO_POLICY.tickSpacing } }); ctx.log(`  ${ctx.tag} launch pool created at ${C.solPerCoin(tick0).toExponential(4)} SOL · ${short(pool)} · ${sol(-r.lamports)} SOL · ${r.signature}`);
}
/** Whether a coin's pool can be created or used at all, before any of its pot is converted: { ok, why, farmable, exists }. One account read. */
export async function poolCheck(l, book) {
  if (book?.pool && !book.adopted) return { ok: true, why: '', exists: true, farmable: true }; const insp = await X.inspectPool(l.mint);
  if (book?.pool) return { ok: true, why: '', exists: true, farmable: Boolean(insp.farmable) }; /* a pool somebody else created and the book took over: its reward slot may not be ours */
  return { ok: !insp.exists || insp.usable, why: insp.exists && !insp.usable ? insp.why : '', exists: insp.exists, farmable: !insp.exists || insp.farmable };
}

// ---- what the wallet really holds --------------------------------------------------------------------------------------------------------
/** The book's coins (the dust for price orders, what a wall bought and has not burned yet) sit in the platform wallet's own account of the coin,
 *  and other modules use that account too (a graduation airdrop hands out whatever is in it). So before a round relies on them it looks: what is
 *  not there is written off, never assumed, and a burn can never ask for more than the account holds. Once a round. */
async function trueCoins(ctx) {
  if (ctx.coins !== undefined) return ctx.coins; const { book, l } = ctx; const have = await X.coinBalance(l.mint); let unburned = big(book.unburnedRaw); const dust = big(book.dustRaw); let changed = false;
  if (unburned > have) { ctx.log(`  ${ctx.tag} the wallet holds ${have} atoms of the coin and the book says ${unburned} wait to be burned: another module used them, they are written off`); book.unburnedRaw = have.toString(); unburned = have; changed = true; }
  if (dust > have - unburned) { book.dustRaw = (have - unburned).toString(); changed = true; }
  if (changed) await ctx.persist(); ctx.coins = have; return have;
}
/** What opening an order or a position cost the wallet: read from the transaction that created it, an estimate when no node shows that one. */
async function creationCost(address, { coinMint, estimate }) {
  const f = await X.firstTxOf(address, { coinMint }).catch(() => ({ found: false })); return f.found ? { lamports: f.lamports, coinRaw: f.coinRaw, sig: f.sig, exact: true } : { lamports: -big(estimate), coinRaw: 0n, sig: '', exact: false };
}

// ---- the price ----------------------------------------------------------------------------------------------------------------------------
/** Take down every price order of this key on the pool: the one in the book, and any the book does not know (its opening was sent and never
 *  written down). An unknown one is charged what its opening cost before its rent comes back, so the budget is not credited with SOL it never paid. */
async function syncClear(ctx, engine) {
  const { book, l } = ctx; const found = await X.scanOrders(book.pool, kindOf(book, 'sync'), C.PRO_POLICY.ring.sync);
  if (book.sync && !found.some(o => o.nft === book.sync.nft)) { book.sync = null; await ctx.persist(); }
  for (const o of found) {
    if (!book.sync || book.sync.nft !== o.nft) { const c = await creationCost(o.order, { coinMint: l.mint, estimate: X.orderRent(1) + o.ticks.filter(t => !t.ask).reduce((a, t) => a + big(t.amount), 0n) });
      C.moveBudget(book, engine, c.lamports, SLACK); C.addStat(book, null, 'otherLamports', -c.lamports); book.dustRaw = (big(book.dustRaw) + c.coinRaw > 0n ? big(book.dustRaw) + c.coinRaw : 0n).toString(); book.sync = { nft: o.nft, seq: o.seq, tick: o.ticks[0]?.id ?? 0, adopted: true }; book.seqs.sync = C.seqAfter('sync', o.seq);
      C.logLine(book, { at: X.D.now(), engine, kind: 'sync-adopted', sig: c.sig, lamports: c.lamports.toString(), ...(c.exact ? {} : { estimated: true }) }); await ctx.persist(); }
    const d = await X.buildTakeDown({ pool: book.pool, coinMint: l.mint, nftMint: o.nft });
    if (d.split) { await step(ctx, { engine, kind: 'sync-buy', tx: d.tx }); await step(ctx, { engine, kind: 'sync-down', tx: d.closeTx }); } else await step(ctx, { engine, kind: 'sync-down', tx: d.tx });
  }
}
/** Bring the pool's own price to the price the round acts on, when it is off by a usable tick or more. A pool's price only moves when somebody
 *  trades, a bid cannot stand above it, and a band can only be SOL alone under it: without this a wall and a bedrock would be left behind by a
 *  rising market, and a provider would deposit at a stale price.
 *
 *  IT MOVES THE PRICE THROUGH AN EMPTY STRETCH OF THE BOOK ONLY. What stands for sale between the pool's price and the target, a usable tick or
 *  more under it, is somebody's offer or liquidity: a wall's new money buys that (sweepUnder), no other budget does, and the price order waits.
 *  And bids that stand above the target (the coin's own wall, after the market fell under it) are there for sellers: the keeper does not sell
 *  into them to move a price.
 *
 *  UP: an order of the keeper's own, coins for sale one usable tick above the target, then a buy that is smaller than that order, so the buy can
 *  only ever end inside that order: an order somebody rests far above the market is never touched, and the trade carries a minimum that the
 *  order's price implies. DOWN (`down`, for the farm's providers): the mirror image, a bid of the keeper's own at the target and a sale into it.
 *  Costs the pool's fee on a few thousand lamports and three network fees; spends `syncMaxLamports` at most. Returns { moved, why }. */
async function syncPrice(ctx, engine, { down = false, tick = null, to = null } = {}) {
  const { book, l } = ctx; const P = C.PRO_POLICY; const platform = await X.D.platform(); if (book.sync) await syncClear(ctx, engine);
  /* `tick`: the price to bring the pool to when it is lower than the round's (money that waited stands under the price it waited at, and that is where its pool has to be).
     `to`: a usable tick to bring the pool UP to whatever the round's price is: the highest bid of a wall that came down, which goes back where it stood */
  const pool = await X.readPool(book.pool); const fixed = to !== null && to !== undefined && Number.isFinite(Number(to));
  const target = fixed ? C.alignDown(Number(to), pool.spacing) : C.alignDown(Math.min(ctx.marketTick, tick === null || tick === undefined || !Number.isFinite(Number(tick)) ? Infinity : Number(tick)), pool.spacing); const up = fixed ? C.alignDown(pool.tick, pool.spacing) < target /* a bid goes back on its tick only when the pool's price is in that usable tick or above it: one tick short is short */ : target - pool.tick >= P.syncTicks * pool.spacing; const dn = down && !fixed && pool.tick - target >= (P.syncTicks + 1) * pool.spacing;
  if (!up && !dn) return { moved: false, why: 'in line' };
  /* what is the first thing a small trade would meet on the way? (null: nothing at all, the stretch is empty) */
  const meets = async sell => { try { const q = await X.quote({ pool: book.pool, amountIn: sell ? BigInt(Math.max(10, Math.ceil(10_000 / C.priceOfTick(pool.tick)))) : 10_000n, sell, swapper: platform.publicKey }); return q.quote.amountLeft.isZero() ? Number(q.quote.nextTickId) : null; } catch { return null; } };
  if (up) { const first = await meets(false); if (first !== null && first < target - pool.spacing) return { moved: false, why: 'offers stand between the pool\'s price and the price the round acts on' }; }
  else { const first = await meets(true); if (first !== null && first >= target + pool.spacing) return { moved: false, why: 'bids stand above the price the round acts on: they wait for sellers' }; }
  await trueCoins(ctx); await syncClear(ctx, engine); const price = C.priceOfTick(target); const dust = big(book.dustRaw); const seq = C.seqOf(book, 'sync'); const nft = await nftOf(book, 'sync', seq); let moved = false, why = '';
  if (up) {
    /* The keeper's order is the coin for sale one usable tick ABOVE the target, and the buy is six tenths of what that order is worth. So the buy
       ends inside the keeper's own order whatever else is in the book: the pool's tick is then in the target's own usable tick (a buy that ends
       inside an ask at a tick leaves the pool one tick under it), and no order above the keeper's own is ever reached. */
    const above = C.priceOfTick(target + pool.spacing); let atoms = BigInt(Math.ceil(Number(P.syncMaxLamports) / above)); if (atoms > dust) atoms = dust; const buy = BigInt(Math.floor(Number(atoms) * above * 0.6));
    if (buy < 20n) return { moved: false, why: 'no coin for the price order' }; if (big(book.budget[engine]) < X.orderRent(1) + buy + 300_000n) return { moved: false, why: 'the budget does not cover a price order' };
    const ask = await X.buildDustAsk({ pool: book.pool, coinMint: l.mint, nft, ticks: [{ id: target + pool.spacing, atoms }] });
    await step(ctx, { engine, kind: 'sync-ask', tx: ask.tx, signers: [nft], effect: { nft: nft.publicKey.toBase58(), seq, tick: target + pool.spacing } });
    try { const q = await X.quote({ pool: book.pool, amountIn: buy, sell: false, swapper: platform.publicKey }); const out = big(q.quote.transferFeeExcludedOutAmount.toString()); const minOut = BigInt(Math.floor(Number(buy) / above * 0.95)); /* every atom at the upper ask's price or better, less the pool's fee */
      if (!q.quote.amountLeft.isZero()) why = 'the keeper\'s own order could not take the whole trade';
      else if (Number(q.quote.nextTickId) >= target + 2 * pool.spacing) why = 'the trade would end above the price the round acts on';
      else if (out < minOut || minOut < 1n) why = 'the trade would pay more than the price the round acts on';
      else { await step(ctx, { engine, kind: 'sync-buy', tx: await X.buildSwap({ pool: book.pool, coinMint: l.mint, user: platform.publicKey, amountIn: buy, minOut, sell: false, quoted: q }) }); moved = Number(q.quote.nextTickId) >= target; if (!moved) why = 'cheaper offers stood in the way and were bought first'; }
    } catch (e) { if (e?.pending) throw e; why = msgOf(e); }
  } else {
    let lamports = P.syncMaxLamports; let atoms = BigInt(Math.floor(Number(lamports) * 0.9 / price)); if (atoms > dust) { atoms = dust; lamports = BigInt(Math.ceil(Number(atoms) * price / 0.9)); }
    if (atoms < 10n || lamports < 10n) return { moved: false, why: 'no coin for the price order' }; if (big(book.budget[engine]) < X.orderRent(1) + lamports + 300_000n) return { moved: false, why: 'the budget does not cover a price order' };
    const bid = await X.buildOpenWall({ pool: book.pool, nft, ticks: [{ id: target, lamports }] });
    await step(ctx, { engine, kind: 'sync-ask', tx: bid.tx, signers: [nft], effect: { nft: nft.publicKey.toBase58(), seq, tick: target } });
    try { const q = await X.quote({ pool: book.pool, amountIn: atoms, sell: true, swapper: platform.publicKey }); const out = big(q.quote.transferFeeExcludedOutAmount.toString()); const minOut = BigInt(Math.floor(Number(atoms) * price * 0.9));
      if (!q.quote.amountLeft.isZero()) why = 'the keeper\'s own order could not take the whole trade';
      else if (Number(q.quote.nextTickId) < target) why = 'the trade would end under the price the round acts on';
      else if (out < minOut || minOut < 1n) why = 'the trade would be paid less than the price the round acts on';
      else { await step(ctx, { engine, kind: 'sync-buy', tx: await X.buildSwap({ pool: book.pool, coinMint: l.mint, user: platform.publicKey, amountIn: atoms, minOut, sell: true, quoted: q }) }); moved = Number(q.quote.nextTickId) < target + pool.spacing; if (!moved) why = 'higher bids stood in the way and were sold into first'; }
    } catch (e) { if (e?.pending) throw e; why = msgOf(e); }
  }
  await syncClear(ctx, engine);
  /* what the sync bought from other people's offers beyond the dust a price order needs is burned with whatever a wall bought */
  { const one = BigInt(Math.ceil(Number(P.syncMaxLamports) / price)); const have = big(book.dustRaw); if (have > one * 5n / 2n) { const keep = one * 3n / 2n; book.dustRaw = keep.toString(); book.unburnedRaw = (big(book.unburnedRaw) + have - keep).toString(); await ctx.persist(); } } /* a price order needs `one`; one and a half are kept, and the rest goes once there is a whole order's worth too much */
  if (moved) ctx.log(`  ${ctx.tag} pool price brought ${up ? 'up' : 'down'} to ${fixed ? 'the highest bid that stood' : 'the price the round acts on'} (${C.solPerCoin(target).toExponential(4)} SOL)`); return { moved, why };
}

// ---- 🧱 the wall --------------------------------------------------------------------------------------------------------------------------
/** A wall of this key on the pool that the book does not know (its opening was sent and never written down, or the book is an older copy): the
 *  ring of addresses a wall can have is read, and what is found is written into the book with what its opening really cost. */
async function adoptWall(ctx) {
  const { book, l } = ctx; const found = await X.scanOrders(book.pool, kindOf(book, 'wall'), C.PRO_POLICY.ring.wall); if (!found.length) return false; const o = found[0];
  const ticks = o.ticks.filter(t => !t.ask && big(t.amount) > 0n).map(t => ({ id: t.id, lamports: t.amount })); const c = await creationCost(o.order, { coinMint: l.mint, estimate: ticks.reduce((a, t) => a + big(t.lamports), 0n) + X.orderRent(o.ticks.length) }); const cost = -c.lamports;
  C.moveBudget(book, 'wall', -cost, SLACK); book.wall = { nft: o.nft, order: o.order, seq: o.seq, ticks, top: ticks.length ? Math.max(...ticks.map(t => t.id)) : 0, at: X.D.now(), costLamports: cost.toString(), returnedLamports: '0', leftLamports: book.budget.wall, sig: c.sig, adopted: true, ...(ticks.length ? {} : { cancelled: true }) }; book.wallRest = null; /* what the book meant to stand again is what stands there */
  book.seqs.wall = C.seqAfter('wall', o.seq); C.logLine(book, { at: X.D.now(), engine: 'wall', kind: 'wall-adopted', sig: c.sig, lamports: (-cost).toString(), ...(c.exact ? {} : { estimated: true }) }); await ctx.persist();
  ctx.log(`  ${ctx.tag} a wall the book did not know was found on chain and adopted (${ticks.length} rungs, ${sol(cost)} SOL${c.exact ? '' : ', estimated'})${found.length > 1 ? ` · ${found.length - 1} more on the ring, taken next` : ''}`); return true;
}
/** The book's wall is not on chain any more (its taking down was sent and never written down). The order's own history says what closed it and
 *  what came back, and exactly that is written down. When no node shows it, the round says so for a day and then writes the wall off as
 *  unexplained: the SOL is in the wallet or it bought coins, and the book does not pretend to know which. */
async function wallLost(ctx) {
  const { book, l } = ctx; const now = X.D.now(); const known = new Set([book.wall.sig, ...(book.log || []).map(x => x.sig)].filter(Boolean));
  const h = await X.txsOf(book.wall.order, { coinMint: l.mint }).catch(() => ({ list: [], whole: false })); const fresh = h.list.filter((x, i) => x.found && !x.failed && !known.has(x.sig) && !(h.whole && i === 0)); /* the first transaction of an order is its opening */
  if (fresh.length) { let coins = 0n, lamports = 0n;
    fresh.forEach((x, i) => { coins += x.coinRaw > 0n ? x.coinRaw : 0n; lamports += x.lamports; C.applyStep(book, { engine: 'wall', kind: fresh.length === 1 ? 'wall-down' : i === fresh.length - 1 ? 'wall-close' : 'wall-cancel', sig: x.sig, at: now }, x, { now }); });
    /* a round the book forgot may have burned what that wall bought already: only what the wallet still holds beyond its dust waits to be burned */
    const have = await X.coinBalance(l.mint); const room = have > big(book.dustRaw) ? have - big(book.dustRaw) : 0n; if (big(book.unburnedRaw) > room) book.unburnedRaw = room.toString(); ctx.coins = undefined;
    await ctx.persist(); ctx.log(`  ${ctx.tag} the wall had been taken down and the book did not know: written down from the order's own history (${fresh.map(x => short(x.sig)).join(', ')})`); return { coins, lamports, signature: fresh[fresh.length - 1].sig }; }
  book.wall.missingSince = Number(book.wall.missingSince || now);
  if (now - book.wall.missingSince < 86_400) { await ctx.persist(); throw new X.ProError('WALL_LOST', 'the wall\'s order is no longer on chain and no node that keeps history shows the transaction that closed it: asked again next round'); }
  const standing = big(book.wall.costLamports) - big(book.wall.returnedLamports); C.addStat(book, null, 'unexplainedLamports', standing); C.logLine(book, { at: now, engine: 'wall', kind: 'wall-lost', sig: '', lamports: '0' }); book.wall = null; book.wallRest = null; await ctx.persist();
  ctx.log(`  ${ctx.tag} the wall's order has been gone for a day and nobody can show what closed it: ${sol(standing)} SOL written off as unexplained (npm run pro:status)`); return { coins: 0n, lamports: 0n, signature: '' };
}
/** Take the standing wall down (cancel, close), whatever it bought joining `unburnedRaw`. */
async function wallDown(ctx) {
  const { book, l } = ctx; if (!book.wall) return null; let coins = 0n, lamports = 0n; if (!(await X.readOrder(book.wall.nft))) return wallLost(ctx);
  if (!book.wall.cancelled) { const down = await X.buildTakeDown({ pool: book.pool, coinMint: l.mint, nftMint: book.wall.nft });
    if (down.split) { const a = await step(ctx, { engine: 'wall', kind: 'wall-cancel', tx: down.tx }); coins += a.coinRaw; lamports += a.lamports; }
    else { const a = await step(ctx, { engine: 'wall', kind: 'wall-down', tx: down.tx }); return { coins: a.coinRaw, lamports: a.lamports, signature: a.signature }; } }
  const b = await step(ctx, { engine: 'wall', kind: 'wall-close', tx: await X.buildCloseOrder({ pool: book.pool, nftMint: book.wall.nft }) }); return { coins, lamports: lamports + b.lamports, signature: b.signature };
}
/** Burn what the walls bought (and what a price sync bought from other people's offers). Never more than the wallet holds. */
async function burnBought(ctx, engine = 'wall') {
  const { book, l } = ctx; await trueCoins(ctx);
  /* THE COIN A PRICE ORDER NEEDS. A wall that is down goes back only once the pool's price is back at its highest bid, and that takes a price order:
     a few thousand atoms of the coin. When the keeper has NONE (another module emptied the account, or somebody bought the keeper's price order in the
     moment it stood), one and a half orders' worth of what was just bought is kept instead of burned, so a wall does not wait for the router's next pot.
     "None" is what syncPrice calls none: not enough for the smallest order it places */
  if (!ctx.overdraft && ctx.marketTick && big(book.unburnedRaw) > 0n) { const price = C.priceOfTick(ctx.marketTick); const dust = big(book.dustRaw);
    if (Math.floor(Number(dust) * price * 0.6) < 20) { const want = BigInt(Math.ceil(Number(C.PRO_POLICY.syncMaxLamports) / price)) * 3n / 2n - dust; const keep = want < big(book.unburnedRaw) ? want : big(book.unburnedRaw); if (keep > 0n) { book.dustRaw = (dust + keep).toString(); book.unburnedRaw = (big(book.unburnedRaw) - keep).toString(); await ctx.persist(); } } }
  const raw = big(book.unburnedRaw); if (raw <= 0n) return null;
  const r = await step(ctx, { engine, kind: 'wall-burn', tx: await X.buildBurn({ coinMint: l.mint, raw, decimals: ctx.coinDecimals }), effect: { raw: raw.toString() } });
  ctx.burns.push({ raw, signature: r.signature }); ctx.log(`  ${ctx.tag} 🧱 burned ${(Number(raw) / 10 ** ctx.coinDecimals).toLocaleString('en-US')} ${l.symbol} bought under the price · ${r.signature}`); return r;
}
/** What a wall that came down still held, tick by tick (the book keeps it from the moment the order is taken down until a new one stands). */
const restOf = book => (Array.isArray(book.wallRest) ? book.wallRest : []).map(t => ({ id: Number(t.id), lamports: big(t.lamports) })).filter(t => t.lamports > 0n);
const sumOf = list => list.reduce((a, t) => a + big(t.lamports), 0n);
/** THE SWEEP. The pool's own price is under the price the round acts on, and the keeper's price order could not bring it up: somebody's offers or
 *  liquidity stand in between. Money that was going to stand under the price buys them instead, cheapest first, up to one usable tick under the
 *  price the round acts on (and never above the price that money has been waiting at), and what it buys is burned: that is what a wall is for,
 *  at a better price than any bid of its own, and a bedrock's money does the same rather than wait behind an offer for ever. `limit`: the tick
 *  nothing is bought above (the default is that usable tick under the price). `rest`: the rungs of a wall that is down, when it is THEIR money
 *  that buys (sweepRest): what is spent comes off the highest rungs, in the same write that books the trade. THE SIZE is the most that can be
 *  spent without the trade ending above the limit, found by asking the pool: all of `spendable` when that stays under it, everything that is
 *  for sale when that is less, and otherwise by halving (where a trade ends only rises with its size). A handful of sizes tried in turn is not
 *  enough: with a big order rested far above the market, which costs nothing, every size larger than the small offer in the way ends inside
 *  that order, and the small offer would stand for good. The trade itself carries a minimum that the limit's price implies, so a book that
 *  changed between the question and the trade costs a network fee and nothing else. Returns what was spent. */
async function sweepUnder(ctx, spendable, { engine = 'wall', limit = null, rest = null } = {}) {
  const { book, l } = ctx; const pool = await X.readPool(book.pool); const lim = limit === null || limit === undefined ? Math.min(ctx.marketTick, ctx.held[engine] ?? Infinity) - pool.spacing : Number(limit); if (!(pool.tick < lim)) return 0n; const platform = await X.D.platform();
  const ask = async B => { try { const q = await X.quote({ pool: book.pool, amountIn: B, sell: false, swapper: platform.publicKey }); return { q, left: big(q.quote.amountLeft.toString()), end: Number(q.quote.nextTickId), out: big(q.quote.transferFeeExcludedOutAmount.toString()) }; } catch { return null; } };
  const fits = a => Boolean(a) && a.left === 0n && a.end <= lim; let lo = 0n, hi = big(spendable), best = null; const first = await ask(hi);
  if (fits(first)) { lo = hi; best = first; }
  else { if (first && first.left > 0n && hi - first.left >= 10_000n) { hi -= first.left; const a = await ask(hi); if (fits(a)) { lo = hi; best = a; } } /* everything that is for sale, when that is less than the money */
    for (let i = 0; i < 22 && lo < hi && hi - lo > 2_000n; i++) { const mid = (lo + hi) / 2n; const a = await ask(mid); if (fits(a)) { lo = mid; best = a; } else hi = mid; } }
  if (!best || lo < 10_000n) return 0n; const size = lo; const minOut = BigInt(Math.floor(Number(size) * 0.99 / C.priceOfTick(lim))); if (best.out < minOut || minOut < 1n) return 0n; /* the pool's fee included, never dearer than the limit */
  const effect = rest ? { rest: C.spendFromTop(rest, size).map(t => ({ id: t.id, lamports: t.lamports.toString() })) } : {};
  const r = await step(ctx, { engine, kind: 'wall-sweep', tx: await X.buildSwap({ pool: book.pool, coinMint: l.mint, user: platform.publicKey, amountIn: size, minOut, sell: false, quoted: best.q }), effect });
  if (r.coinRaw > 0n) ctx.fills.push({ raw: r.coinRaw, signature: r.signature }); ctx.log(`  ${ctx.tag} ${C.PRO_EMOJI[engine] || C.PRO_EMOJI.wall} ${sol(size)} SOL ${rest ? 'of the bids that stood' : engine === 'bedrock' ? 'of the bedrock\'s money' : 'of new fees'} bought ${(Number(r.coinRaw) / 10 ** ctx.coinDecimals).toLocaleString('en-US')} ${l.symbol} offered under ${rest ? 'their own price' : 'the price'} · ${r.signature}`); return size;
}
/** WHAT STOOD BUYS WHAT IS OFFERED UNDER IT. A wall is down (it bought, or it is taking new fees in) and somebody's offer stands under one of
 *  its bids, between the pool's price and where that bid goes back. Had the bid been standing, that seller would have sold into it, at the
 *  bid's own higher price. So the money of the bids at or above the offer buys it, the highest bid first, never above the lowest of them. */
async function sweepRest(ctx) {
  const { book } = ctx; const rest = restOf(book); if (!rest.length) return 0n; const platform = await X.D.platform(); let first = null;
  try { const q = await X.quote({ pool: book.pool, amountIn: 10_000n, sell: false, swapper: platform.publicKey }); if (q.quote.amountLeft.isZero()) first = Number(q.quote.nextTickId); } catch { first = null; }
  if (first === null) return 0n; const group = rest.filter(t => t.id >= first + 1); if (!group.length) return 0n; /* the offer stands above every bid: none of them would have bought it (a buy that ends inside an offer on tick U leaves the pool on U - 1) */
  return sweepUnder(ctx, sumOf(group), { limit: Math.min(...group.map(t => t.id)), rest }); /* nothing above the lowest of them: an offer on that bid's own tick is at its price */
}
/** THE WALL. A bid never moves up (solana/pro-core.mjs, the policy): what stands stays on its ticks until somebody sells into it, and new fees
 *  add bids under the price the round acts on. So a round touches a standing wall for two reasons only: it bought (the coins are collected and
 *  burned, and what is left goes back on the same ticks), or enough new money arrived to be worth two transactions. Never because the price moved. */
async function wallRound(ctx) {
  const { book, l } = ctx; const P = C.PRO_POLICY; await trueCoins(ctx); if (!book.wall) await adoptWall(ctx); let pool = await X.readPool(book.pool); let up = Boolean(book.wall) && !book.wall.cancelled;
  if (up) {
    if (!(await X.readOrder(book.wall.nft))) { const d = await wallLost(ctx); if (d?.coins > 0n) ctx.fills.push({ raw: d.coins, signature: d.signature }); up = false;
      /* the round the book forgot may have stood a wall up again: found on chain before a second one is placed beside it */
      if (!book.wall) { await adoptWall(ctx); if (book.wall) { if (big(book.unburnedRaw) > 0n) await burnBought(ctx); return { action: 'standing', rungs: book.wall.ticks.length, top: book.wall.top }; } } }
    else {
      const down = await X.buildTakeDown({ pool: book.pool, coinMint: l.mint, nftMint: book.wall.nft }); const preview = await X.simulate(down.tx, { coinMint: l.mint }); const fresh = big(book.budget.wall) - big(book.wall.leftLamports); /* what arrived since the wall was stood up */
      const mv = C.wallMoves({ wall: book.wall, filledRaw: preview.coinRaw > 0n ? preview.coinRaw : 0n, fresh: fresh > 0n ? fresh : 0n, now: X.D.now() });
      if (!mv.move) { if (big(book.unburnedRaw) > 0n) await burnBought(ctx); return { action: 'standing', rungs: book.wall.ticks.length, top: book.wall.top }; }
      if (mv.why === 'the wall bought') { ctx.log(`  ${ctx.tag} 🧱 wall comes down: ${mv.why}`); const d = await wallDown(ctx); if (d?.coins > 0n) ctx.fills.push({ raw: d.coins, signature: d.signature }); up = false; }
    }
  } else if (book.wall?.cancelled) { await wallDown(ctx); }
  await burnBought(ctx);
  /* money that has not stood yet: the budget, less what a wall that came down still held (it goes back where it stood) or what a standing wall left over */
  const novel = () => big(book.budget.wall) - (up ? big(book.wall.leftLamports) : sumOf(restOf(book)) + (restOf(book).length ? X.orderRent(restOf(book).length) : 0n));
  if (!up && !restOf(book).length && big(book.budget.wall) < P.wall.minLamports) return { action: 'waiting', why: `the wall budget holds ${sol(big(book.budget.wall))} SOL, a wall needs ${sol(P.wall.minLamports)}` };
  /* the price the new money stands under: the round's, or the one it has been waiting at when that is lower. The pool's price has to agree with THAT one */
  const target = C.alignDown(Math.min(ctx.marketTick, ctx.held.wall ?? Infinity), pool.spacing); let inLine = true;
  if (novel() >= P.wall.minTopUpLamports) {
    /* the pool's own price is brought to the price the round acts on, for the new money's sake: bids that already stand are not waiting for it */
    try { await syncPrice(ctx, 'wall', { tick: ctx.held.wall }); } catch (e) { if (e?.pending) throw e; ctx.log(`  ${ctx.tag} price sync skipped: ${msgOf(e)}`); }
    pool = await X.readPool(book.pool);
    if (pool.tick < target - pool.spacing) { /* something stands in the way: the new money buys it */ const spend = novel() - 3_000_000n; let swept = 0n; if (spend >= 1_000_000n) { try { swept = await sweepUnder(ctx, spend); } catch (e) { if (e?.pending) throw e; ctx.log(`  ${ctx.tag} nothing bought under the price: ${msgOf(e)}`); } }
      pool = await X.readPool(book.pool); /* what stood in the way is bought: the price order can do the rest */ if (swept > 0n && pool.tick < target - pool.spacing && novel() >= P.wall.minTopUpLamports) { try { await syncPrice(ctx, 'wall', { tick: ctx.held.wall }); } catch (e) { if (e?.pending) throw e; } pool = await X.readPool(book.pool); } }
    if (big(book.unburnedRaw) > 0n) await burnBought(ctx);
  }
  pool = await X.readPool(book.pool); inLine = pool.tick >= target - pool.spacing; /* new money stands only where the pool's price agrees with the round's: a bid never moves up, so it is not stood under a stale price */
  if (up) { /* nothing was sold into it: it only comes down to take new money in */
    if (!inLine) return { action: 'standing', rungs: book.wall.ticks.length, top: book.wall.top, why: 'new fees wait: the pool\'s own price is under the price the round acts on and offers stand in the way', waits: novel() };
    if (novel() < P.wall.minTopUpLamports) return { action: 'standing', rungs: book.wall.ticks.length, top: book.wall.top };
    ctx.log(`  ${ctx.tag} 🧱 wall comes down: new fees`); await wallDown(ctx); up = false; }
  /* WHAT STOOD GOES BACK WHERE IT STOOD, OR IT WAITS. The wall is down at this point, and a pool with no bids in it can be moved by anybody for a
     network fee. The program takes no bid above the pool's own price: so the keeper brings that price back up to the highest bid that stood (an
     empty stretch costs it a price order), what is offered on the way at or under a bid's own price is bought by the bids above it, and when
     neither is enough this round nothing is stood up at all. A bid is never put back lower because of where somebody moved the pool's price. */
  let back = '';
  for (let i = 0; i < 3; i++) { const rest = restOf(book); if (!rest.length) break; const top = Math.max(...rest.map(t => t.id)); pool = await X.readPool(book.pool); if (C.alignDown(pool.tick, pool.spacing) >= top) break;
    try { back = (await syncPrice(ctx, 'wall', { to: top })).why; } catch (e) { if (e?.pending) throw e; back = msgOf(e); }
    pool = await X.readPool(book.pool); if (C.alignDown(pool.tick, pool.spacing) >= top) break;
    let swept = 0n; try { swept = await sweepRest(ctx); } catch (e) { if (e?.pending) throw e; back = msgOf(e); } if (!(swept > 0n)) break; }
  /* what was bought on the way is burned AFTER the wall stands again (or once it is clear that it waits): nothing of the keeper's goes out between
     the last look at the pool's price and the order, so the moment in which somebody can move that price is as short as it can be made */
  const leave = async out => { if (big(book.unburnedRaw) > 0n) { try { await burnBought(ctx); } catch (e) { if (e?.pending) throw e; ctx.log(`  ${ctx.tag} burn postponed: ${msgOf(e)}`); } } return out; };
  pool = await X.readPool(book.pool); { const rest = restOf(book); const top = rest.length ? Math.max(...rest.map(t => t.id)) : null;
    if (top !== null && C.alignDown(pool.tick, pool.spacing) < top) { const why = `the pool's own price is under a bid that stood${back && back !== 'in line' ? ` (${back})` : ''}: what stood is not put back lower, it waits for the price`; ctx.log(`  ${ctx.tag} 🧱 ${why}`); return leave({ action: 'waiting', why, waits: novel() > 0n ? novel() : 0n }); } }
  inLine = pool.tick >= target - pool.spacing; let shave = 0n;
  for (let attempt = 0; attempt < 3; attempt++) {
    const rest = restOf(book); const have = big(book.budget.wall) - shave;
    const plan = C.sizeWall({ have, rest, rentOf: X.orderRent, extra: X.TICK_ARRAY_RENT * 2n + 60_000n, maxFresh: inLine ? null : 0n, poolTick: pool.tick, marketTick: ctx.marketTick, heldTick: ctx.held.wall, spacing: pool.spacing, rungs: P.wall.rungs, gap: P.wall.gap });
    if (!plan.ok) return leave({ action: 'waiting', why: inLine || plan.under ? plan.why : 'the pool\'s own price is under the price the round acts on and offers stand in the way: new fees buy them first, and stand once the price agrees', waits: plan.waits });
    const seq = C.seqOf(book, 'wall'); const nft = await nftOf(book, 'wall', seq); const built = await X.buildOpenWall({ pool: book.pool, nft, ticks: plan.ticks }); const est = await X.simulate(built.tx, { coinMint: l.mint });
    const cost = -est.lamports + X.budgetFor(est.units).fee; if (cost > big(book.budget.wall)) { shave += cost - big(book.budget.wall) + 20_000n; continue; }
    const r = await step(ctx, { engine: 'wall', kind: 'wall-open', tx: built.tx, signers: [nft], est, effect: { nft: nft.publicKey.toBase58(), order: built.order, seq, ticks: plan.ticks.map(t => ({ id: t.id, lamports: t.lamports.toString() })), top: plan.top, waits: (inLine ? 0n : plan.waits).toString() } });
    ctx.log(`  ${ctx.tag} 🧱 wall stands: ${sol(plan.total)} SOL on ${plan.ticks.length} rungs, ${C.solPerCoin(plan.bottom).toExponential(3)} to ${C.solPerCoin(plan.top).toExponential(3)} SOL${plan.rest > 0n ? ` (${sol(plan.rest)} back where it stood${plan.fresh > 0n ? `, ${sol(plan.fresh)} new under the price` : ''})` : ''} · ${r.signature}`);
    return leave({ action: 'stood', rungs: plan.ticks.length, lamports: plan.total, top: plan.top, bottom: plan.bottom, signature: r.signature, fresh: plan.fresh, rest: plan.rest, waits: inLine ? 0n : plan.waits });
  }
  return leave({ action: 'waiting', why: 'the wall could not be sized to the budget' });
}

// ---- ⛰ bedrock ----------------------------------------------------------------------------------------------------------------------------
const positionsOf = book => [...(book.bedrockOld || []), ...(book.bedrock ? [book.bedrock] : [])];
/** What `liquidity` in a band under the price is in SOL: L * (sqrt(P_upper) - sqrt(P_lower)). */
const bandLamports = (liquidity, band) => { const v = Number(big(liquidity)) * (Math.sqrt(C.priceOfTick(band.upper)) - Math.sqrt(C.priceOfTick(band.lower))); return Number.isFinite(v) && v > 0 ? BigInt(Math.floor(v)) : 0n; };
/** Positions of this key on the pool that the book does not know: the first few numbers are read, and every one found is written into the book
 *  with what its opening cost. What it HOLDS is settled by reconcileBedrock, which runs right after. */
async function adoptBedrock(ctx, pool) {
  const { book, l } = ctx; const known = new Set(positionsOf(book).map(p => p.nft)); const found = (await X.scanPositions(book.pool, kindOf(book, 'bedrock'), C.PRO_POLICY.positionsScan, { mining: pool.mining })).filter(p => !known.has(p.nft)); if (!found.length) return false;
  for (const p of found.sort((a, b) => a.seq - b.seq)) { const c = await creationCost(p.position, { coinMint: l.mint, estimate: 14_000_000n });
    const pos = { nft: p.nft, position: p.position, seq: p.seq, bands: p.slots.map(s => ({ lower: s.lower, upper: s.upper, liq: '0' })), at: X.D.now(), adopted: true };
    C.moveBudget(book, 'bedrock', c.lamports, SLACK); C.addStat(book, null, 'otherLamports', -c.lamports);
    if (book.bedrock && Number(book.bedrock.seq) > p.seq) book.bedrockOld = [...(book.bedrockOld || []), pos]; else { if (book.bedrock) book.bedrockOld = [...(book.bedrockOld || []), book.bedrock]; book.bedrock = pos; }
    book.seqs.bedrock = Math.max(C.seqOf(book, 'bedrock'), p.seq + 1); C.logLine(book, { at: X.D.now(), engine: 'bedrock', kind: 'bed-adopted', sig: c.sig, lamports: c.lamports.toString(), ...(c.exact ? {} : { estimated: true }) });
    ctx.log(`  ${ctx.tag} a position the book did not know was found on chain and adopted (${p.slots.length} bands)`); }
  await ctx.persist(); return true;
}
/** Before a deposit the chain is asked what the positions really hold. Liquidity the book did not put there (a deposit that landed and was never
 *  written down, a book restored from an older copy) was locked with this coin's SOL: the budget is charged for it now, so that the same SOL is
 *  never locked a second time. */
async function reconcileBedrock(ctx, pool) {
  const { book } = ctx; let changed = false;
  for (const pos of positionsOf(book)) { const on = await X.readPosition(pos.nft, { mining: pool.mining }); if (!on) continue;
    for (const s of on.slots) { let b = pos.bands.find(x => C.sameBand(x, s)); if (!b) { b = { lower: s.lower, upper: s.upper, liq: '0' }; pos.bands = [...pos.bands, b]; changed = true; } /* a band whose opening was never written down */
      const chain = big(s.liquidity); if (b.liq === undefined) { b.liq = chain.toString(); changed = true; continue; } /* a book from before the liquidity was kept */
      const mine = big(b.liq); if (chain > mine + mine / 1000n + 16n) { const lamports = bandLamports(chain - mine, b); C.moveBudget(book, 'bedrock', -lamports, SLACK); C.addStat(book, 'bedrock', 'lockedLamports', lamports); b.liq = chain.toString(); changed = true;
        C.logLine(book, { at: X.D.now(), engine: 'bedrock', kind: 'bed-found', sig: '', lamports: (-lamports).toString(), estimated: true }); ctx.log(`  ${ctx.tag} ⛰ the chain holds ${sol(lamports)} SOL of locked liquidity the book did not know: charged to the bedrock budget`); }
      else if (chain !== mine) { b.liq = chain.toString(); changed = true; } } }
  if (changed) await ctx.persist();
}
const BED_KEEP = 6_000_000n; /* stays in the budget for the next band's rent and the network fees */
async function bedrockRound(ctx) {
  const { book, l } = ctx; const P = C.PRO_POLICY;
  for (const pos of positionsOf(book)) { /* the fees the locked liquidity earned come back into the budget and go under the price again */
    const cl = await X.buildClaimFees({ pool: book.pool, coinMint: l.mint, nftMint: pos.nft }); if (!cl.tx || cl.feeY + cl.feeX < 1_000_000n) continue;
    const r = await step(ctx, { engine: 'bedrock', kind: 'bed-claim', tx: cl.tx }); ctx.log(`  ${ctx.tag} ⛰ bedrock earned ${sol(r.lamports > 0n ? r.lamports : 0n)} SOL in fees · ${r.signature}`); }
  let have = big(book.budget.bedrock); if (have < P.bedrock.minLamports) return { action: 'waiting', why: `the bedrock budget holds ${sol(have)} SOL, a deposit needs ${sol(P.bedrock.minLamports)}` };
  let pool = await X.readPool(book.pool); await adoptBedrock(ctx, pool); await reconcileBedrock(ctx, pool);
  have = big(book.budget.bedrock); if (have < P.bedrock.minLamports) return { action: 'waiting', why: `the bedrock budget holds ${sol(have)} SOL, a deposit needs ${sol(P.bedrock.minLamports)}` };
  let sync = { moved: false, why: '' }; try { sync = await syncPrice(ctx, 'bedrock', { tick: ctx.held.bedrock }); if (big(book.unburnedRaw) > 0n) await burnBought(ctx, 'bedrock'); } catch (e) { if (e?.pending) throw e; sync = { moved: false, why: msgOf(e) }; ctx.log(`  ${ctx.tag} price sync skipped: ${msgOf(e)}`); }
  pool = await X.readPool(book.pool); const target = C.alignDown(Math.min(ctx.marketTick, ctx.held.bedrock ?? Infinity), pool.spacing); /* the price this money is locked under: the round's, or the one it has been waiting at when that is lower */
  /* NEVER LOCKED AT A STALE PRICE. What is locked can never be moved. So when the pool's own price is more than a usable tick under the price the
     round acts on, and the sync above could not bring it up (somebody's offers stand in the way, or there is no coin for the price order),
     nothing is locked: the budget waits. A wall can stand under a stale price and come back; a locked band cannot. */
  if (pool.tick < target - pool.spacing) {
    /* somebody's offers stand between the pool's price and the price this money is locked under. It does not wait behind them for ever (an offer of a few
       cents would stop a bedrock for good): it buys them, at their price, a usable tick or more under the price the round acts on and never above the
       price it has been waiting at, and what it buys is burned. What is left is locked once the pool's price agrees. */
    let swept = 0n; const spend = big(book.budget.bedrock) - BED_KEEP - 3_000_000n; if (spend >= 1_000_000n) { try { swept = await sweepUnder(ctx, spend, { engine: 'bedrock' }); } catch (e) { if (e?.pending) throw e; ctx.log(`  ${ctx.tag} nothing bought under the price: ${msgOf(e)}`); } }
    if (swept > 0n) { if (big(book.unburnedRaw) > 0n) await burnBought(ctx, 'bedrock'); try { sync = await syncPrice(ctx, 'bedrock', { tick: ctx.held.bedrock }); if (big(book.unburnedRaw) > 0n) await burnBought(ctx, 'bedrock'); } catch (e) { if (e?.pending) throw e; sync = { moved: false, why: msgOf(e) }; } pool = await X.readPool(book.pool); }
  }
  if (pool.tick < target - pool.spacing) { const why = `the pool's own price is ${Math.abs(C.pctBetween(pool.tick, target)).toFixed(1)}% under the price the round acts on${sync.why && sync.why !== 'in line' ? ` (${sync.why})` : ''}: nothing is locked at a stale price`; ctx.log(`  ${ctx.tag} ⛰ ${why}`); return { action: 'waiting', why }; }
  have = big(book.budget.bedrock); if (have < P.bedrock.minLamports) return { action: 'waiting', why: `the bedrock budget holds ${sol(have)} SOL now (what was offered under the price was bought first), a deposit needs ${sol(P.bedrock.minLamports)}` };
  const band = C.bandUnder(Math.min(pool.tick, ctx.marketTick, ctx.held.bedrock ?? Infinity), pool.spacing * 10); /* money that had to wait is not locked above the lowest price a round acted on since */
  let index = book.bedrock ? book.bedrock.bands.findIndex(b => C.sameBand(b, band)) : -1;
  if (!book.bedrock || (index < 0 && book.bedrock.bands.length >= P.bedrock.maxSlots)) {
    const seq = C.seqOf(book, 'bedrock'); const nft = await nftOf(book, 'bedrock', seq); const o = await X.buildOpenPosition({ pool: book.pool, nft, bands: [band] });
    await step(ctx, { engine: 'bedrock', kind: 'bed-open', tx: o.tx, signers: [nft], effect: { nft: nft.publicKey.toBase58(), position: o.position, seq, bands: [{ ...band, liq: '0' }] } }); index = 0;
  } else if (index < 0) { await step(ctx, { engine: 'bedrock', kind: 'bed-expand', tx: await X.buildExpand({ pool: book.pool, nftMint: book.bedrock.nft, band }), effect: { band: { ...band, liq: '0' } } }); index = book.bedrock.bands.length - 1; }
  have = big(book.budget.bedrock); let amount = have - BED_KEEP; if (amount < 2_000_000n) return { action: 'waiting', why: 'the budget covers the position and not yet a deposit' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const tx = await X.buildAddAndLock({ pool: book.pool, coinMint: l.mint, nftMint: book.bedrock.nft, band, index, lamports: amount }); const est = await X.simulate(tx, { coinMint: l.mint });
    const cost = -est.lamports + X.budgetFor(est.units).fee; if (cost > have) { amount -= cost - have + 20_000n; if (amount < 2_000_000n) return { action: 'waiting', why: 'the budget does not cover a deposit yet' }; continue; }
    const liq = await X.liquidityFor({ lamports: amount, band, tick: pool.tick, sqrtPrice: pool.sqrtPrice }).catch(() => 0n);
    const r = await step(ctx, { engine: 'bedrock', kind: 'bed-add', tx, est, effect: { lamports: amount.toString(), band, liq: liq.toString() } });
    try { const on = await X.readPosition(book.bedrock.nft, { mining: pool.mining }); const s = on?.slots.find(x => C.sameBand(x, band)); const b = book.bedrock.bands.find(x => C.sameBand(x, band)); if (s && b && b.liq !== s.liquidity) { b.liq = s.liquidity; await ctx.persist(); } } catch { /* the next round compares again */ }
    ctx.log(`  ${ctx.tag} ⛰ bedrock: ${sol(amount)} SOL locked between ${C.solPerCoin(band.lower).toExponential(3)} and ${C.solPerCoin(band.upper).toExponential(3)} SOL · ${r.signature}`);
    return { action: 'locked', lamports: amount, band, signature: r.signature };
  }
  return { action: 'waiting', why: 'the deposit could not be sized to the budget' };
}
/** The farm's stream that the coin's own locked bedrock earned comes back into the farm's budget: locked liquidity is liquidity in range like any
 *  other while the price is inside its band, and nobody else can collect for it. Every band, four to a transaction, and only where it is worth one. */
async function claimBedrockRewards(ctx) {
  const { book } = ctx; if (!positionsOf(book).length) return 0n; const pool = await X.readPool(book.pool); if (!pool.mining) return 0n; const farm = await X.readFarm(book.pool); const platform = (await X.D.platform()).publicKey.toBase58();
  if (!farm.initialized || farm.mint !== X.WSOL || farm.authority !== platform) return 0n; let got = 0n;
  for (const pos of positionsOf(book)) { const on = await X.readPosition(pos.nft, { mining: true }); if (!on) continue;
    for (let i = 0; i < on.slots.length; i += 4) { const part = on.slots.slice(i, i + 4).filter(s => big(s.liquidity) > 0n); if (!part.length) continue;
      const tx = await X.buildClaimRewards({ pool: book.pool, nftMint: pos.nft, indexes: part.map(s => s.index), bands: part }); const sim = await X.simulate(tx, {}).catch(() => null); if (!sim || sim.lamports < 100_000n) continue;
      const r = await step(ctx, { engine: 'farm', kind: 'bed-reward', tx, est: sim }); if (r.lamports > 0n) got += r.lamports; } }
  if (got > 0n) ctx.log(`  ${ctx.tag} 🌾 ${sol(got)} SOL of the stream had gone to the coin's own locked bedrock: back in the farm's budget`); return got;
}

// ---- 🌾 the farm --------------------------------------------------------------------------------------------------------------------------
const FARM_KEEP = 2_000_000n;
/** A day is over and collected: the bedrock's share comes back, and the chain says what liquidity was really in range (the next day is sized on it). */
async function closeFarmDay(ctx) {
  const { book } = ctx; const f = book.farm; if (!f || f.judged) return; const now = X.D.now();
  try { await claimBedrockRewards(ctx); } catch (e) { if (e?.pending) throw e; ctx.log(`  ${ctx.tag} bedrock rewards not collected: ${msgOf(e)}`); }
  if (f.growth0 !== null && f.growth0 !== undefined && big(f.rate) > 0n) { const on = await X.readFarm(book.pool); /* after the collection the slot stands at the day's end */
    const liq = C.harmonicLiquidity({ rate: f.rate, openTime: f.openTime, endTime: f.endTime, growth0: f.growth0, growth1: on.growth, returnedLamports: big(f.backLamports) });
    book.farmTruth = { at: Number(f.endTime), liquidity: liq.toString(), ref: String(f.ref || '0') }; const v = C.farmVerdict({ truthLiquidity: liq, ref: f.ref, trust: book.farmTrust, now }); book.farmTrust = { strikes: v.strikes, until: v.until };
    if (v.betrayed) ctx.log(`  ${ctx.tag} 🌾 the day was sized on liquidity that did not stay (a quarter of it or less was there over the day): the next small day is tried on ${new Date(v.until * 1000).toISOString().slice(0, 16)}Z`); }
  f.judged = true; await ctx.persist();
}
async function farmRound(ctx) {
  const { book, l } = ctx; const P = C.PRO_POLICY; const platform = (await X.D.platform()).publicKey.toBase58(); let farm = await X.readFarm(book.pool);
  if (farm.initialized && (farm.authority !== platform || farm.mint !== X.WSOL)) throw new X.ProError('NO_FARM', 'the pool\'s reward slot belongs to another wallet or another token');
  /* a pool somebody else created and the book took over: only its creator can open its reward slot. Said at once, so that a Citadel's fifth joins its wall and a Farm coin pays its holders, instead of waiting for providers who would then be paid nothing */
  if (!farm.initialized && book.adopted && !(await X.inspectPool(l.mint)).farmable) throw new X.ProError('NO_FARM', 'only the wallet that created the pool can open its reward slot, and this pool was created by another one');
  const now = await X.chainNow();
  /* An emission the chain has and the book does not: its funding left this wallet and was never written down. The budget pays for it now, so the same SOL does not fund the next day too. */
  if (farm.initialized && farm.endTime && Number(book.farm?.endTime || 0) !== farm.endTime) { const day = farm.perDayLamports; C.moveBudget(book, 'farm', -day, SLACK); C.addStat(book, 'farm', 'fundedLamports', day); book.stats.farm.days = Number(book.stats.farm.days || 0) + 1;
    book.farm = { init: true, openTime: farm.openTime, endTime: farm.endTime, lamports: day.toString(), returned: false, rate: farm.rate, growth0: null, ref: '0', adopted: true }; C.logLine(book, { at: X.D.now(), engine: 'farm', kind: 'farm-adopted', sig: '', lamports: (-day).toString(), estimated: true }); await ctx.persist();
    ctx.log(`  ${ctx.tag} 🌾 a day of ${sol(day)} SOL is streaming that the book did not know: charged to the farm budget`); }
  if (farm.endTime && now <= farm.endTime) return { action: 'streaming', endsAt: farm.endTime, perDayLamports: farm.perDayLamports };
  if (farm.endTime && book.farm && !book.farm.returned) { /* the day is over: what it paid out while nobody was in range comes back */
    const r = await step(ctx, { engine: 'farm', kind: 'farm-return', tx: await X.buildFarmReturn({ pool: book.pool }) }); if (r.lamports > 100_000n) ctx.log(`  ${ctx.tag} 🌾 ${sol(r.lamports)} SOL of the last day found nobody in range and came back · ${r.signature}`); }
  if (book.farm?.returned && !book.farm.judged) await closeFarmDay(ctx);
  if (big(book.budget.farm) >= X.orderRent(1) + P.syncMaxLamports + 5_000_000n) { try { await syncPrice(ctx, 'farm', { down: true }); if (big(book.unburnedRaw) > 0n) await burnBought(ctx, 'farm'); } catch (e) { if (e?.pending) throw e; ctx.log(`  ${ctx.tag} price sync skipped: ${msgOf(e)}`); } }
  const pool = await X.readPool(book.pool); const target = C.alignDown(ctx.marketTick, pool.spacing);
  if (Math.abs(pool.tick - target) > 2 * pool.spacing) return { action: 'waiting', why: `the pool's own price is ${Math.abs(C.pctBetween(pool.tick, target)).toFixed(1)}% ${pool.tick < target ? 'under' : 'over'} the price the round acts on: no day is streamed to liquidity at a stale price` };
  const plan = C.planFarmDay({ budget: big(book.budget.farm) - FARM_KEEP, now, liquidity: pool.liquidity, tick: pool.tick, spacing: pool.spacing, truth: book.farmTruth || null, trust: book.farmTrust || null });
  if (!plan.ok) return { action: 'waiting', why: plan.why };
  if (!farm.initialized) { const insp = await X.inspectPool(l.mint); if (!insp.farmable) throw new X.ProError('NO_FARM', 'only the wallet that created the pool can open its reward slot, and this pool was created by another one');
    await step(ctx, { engine: 'farm', kind: 'farm-init', tx: await X.buildInitFarm({ pool: book.pool }) }); }
  farm = await X.readFarm(book.pool); const day = C.planEmission({ lamports: plan.lamports, now });
  const r = await step(ctx, { engine: 'farm', kind: 'farm-fund', tx: await X.buildFundFarm({ pool: book.pool, plan: day }), effect: { openTime: day.openTime, endTime: day.endTime, lamports: day.maxAmount.toString(), rate: day.emissionPerSecond.toString(), growth0: farm.growth, ref: plan.ref.toString(), probe: plan.probe } });
  ctx.log(`  ${ctx.tag} 🌾 farm funded: ${sol(day.maxAmount)} SOL over the next 24 hours for liquidity in range${plan.probe ? ' (a first, small day: the next one is sized on the liquidity that stays)' : ''} · ${r.signature}`); return { action: 'funded', lamports: day.maxAmount, endsAt: day.endTime, signature: r.signature, ...(plan.probe ? { probe: true } : {}) };
}
const ROUND = { wall: wallRound, bedrock: bedrockRound, farm: farmRound };
/** After a round: which engine has money that could not be placed, and at what price it has been waiting. A wall that stood and a deposit that was
 *  locked have nothing waiting. An engine that ended waiting or in an error with a round's worth of money in its budget keeps the LOWEST price a
 *  round acted on since the wait began. Returns whether the book changed. */
function noteHeld(book, engines, marketTick) {
  const P = C.PRO_POLICY; const was = JSON.stringify(book.held || null); const held = { wall: null, bedrock: null, ...(book.held || {}) }; const k = Number(marketTick); const low = v => (v === null || v === undefined || !Number.isFinite(Number(v)) ? k : Math.min(Number(v), k));
  const waiting = { wall: big(book.budget.wall) - sumOf(restOf(book)) - (book.wall ? big(book.wall.leftLamports) : 0n) >= P.wall.minLamports, bedrock: big(book.budget.bedrock) >= P.bedrock.minLamports + BED_KEEP };
  for (const e of ['wall', 'bedrock']) { const r = engines[e]; if (!r) continue; const placedAll = (r.action === 'stood' || r.action === 'locked') && !(r.waits > 0n); if (placedAll || !waiting[e]) held[e] = null; else if (['waiting', 'error', 'standing', 'stood'].includes(r.action)) held[e] = low(held[e]); }
  book.held = held; return JSON.stringify(held) !== was;
}
const SETUP_MIN = C.SETUP_MIN;

// ---- a round ------------------------------------------------------------------------------------------------------------------------------
/** Add new lamports to a book's budgets the way its module splits them. Mutates the book. Pure. */
export function credit(book, mode, lamports) { const s = C.splitBudget(mode, lamports); for (const e of C.ENGINES) if (s[e] > 0n) C.moveBudget(book, e, s[e]); if (BigInt(lamports) > 0n) C.addStat(book, null, 'inLamports', BigInt(lamports)); return s; }
/** One round of a coin's Pro module. `book` is the coin's book (mutated, saved through `persist`), `marketTick` the price the round acts on as a
 *  DLMM Pro tick (the router hands over the GUARDED price, never the price of the moment). Each engine runs on its own budget; an engine that
 *  fails leaves the others alone. MONEY THAT WAITS: when a wall or a bedrock deposit could not be placed (the pool's price lags and offers stand in
 *  the way, an RPC failed), the book remembers the lowest price a round acted on while it waited (`book.held`), and that money is not placed above
 *  it later: a pump staged while money waits cannot lift it. Returns
 *  { action, engines: { wall, bedrock, farm }, errors, fills, burns, pending }. */
export async function runProRound(l, mode, { book, persist, marketTick, log = () => {}, coinDecimals = 6, only = null } = {}) {
  if (!C.isProMode(mode)) throw new Error(`not a DLMM Pro module: ${mode}`); if (!Number.isFinite(Number(marketTick))) throw new X.ProError('NO_PRICE', 'no market price for the coin');
  const heldOf = e => { const v = book.held?.[e]; return v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v); };
  const ctx = { l, mode, book, persist: async () => persist(book), log, marketTick: Number(marketTick), coinDecimals, tag: `${C.PRO_EMOJI[mode]} ${l.symbol}:`, fills: [], burns: [], held: { wall: heldOf('wall'), bedrock: heldOf('bedrock') } }; const out = { action: 'pro-round', engines: {}, errors: [], fills: ctx.fills, burns: ctx.burns, pending: false };
  book.seqs = { wall: 0, bedrock: 0, sync: 0, ...(book.seqs || {}) };
  if (await resolveJournal(ctx) === 'pending') return { ...out, action: 'pro-pending', pending: true };
  const engines = C.enginesOf(mode).filter(e => !only || e === only);
  if (!book.pool && C.budgetOf(book) < SETUP_MIN) return { ...out, action: 'pro-waiting', why: `a first round needs ${sol(SETUP_MIN)} SOL for the pool` };
  try { await ensurePool(ctx, engines[0]); } catch (e) { if (e?.pending) return { ...out, action: 'pro-pending', pending: true }; throw e; }
  for (const e of engines) {
    try { out.engines[e] = await ROUND[e](ctx); }
    catch (err) { if (err?.pending) { out.pending = true; out.action = 'pro-pending'; break; } out.engines[e] = { action: 'error', error: msgOf(err), code: err?.code || '' }; out.errors.push(`${C.PRO_LABELS[e]}: ${msgOf(err)}`); log(`  ${ctx.tag} ${e} · ${msgOf(err)}`); }
  }
  if (!out.pending && noteHeld(book, out.engines, ctx.marketTick)) await ctx.persist();
  /* Citadel on a pool whose reward slot cannot be opened: the farm's fifth joins the wall instead of waiting for ever */
  if (mode === 'citadel' && out.engines.farm?.code === 'NO_FARM' && big(book.budget.farm) > 0n) { const f = big(book.budget.farm); C.moveBudget(book, 'farm', -f); C.moveBudget(book, 'wall', f); await ctx.persist(); }
  return out;
}

// ---- taking a coin out -------------------------------------------------------------------------------------------------------------------
/** Take down what can be taken down for a coin that left its Pro module (or on an operator's word): the wall comes down and what it bought is
 *  burned, a finished farm day's unearned part and the bedrock's share of the stream come back, the bedrock's fees are collected, and every
 *  budget is handed back as `lamports` for the caller to book. Bedrock stays: it is locked on chain for good. A day that is still streaming stays
 *  too. Each part is tried on its own: one that cannot be done is listed in `left` and tried again on the next visit, and the hand-back happens
 *  all the same. */
export async function unwind(l, { book, persist, log = () => {}, coinDecimals = 6 } = {}) {
  const ctx = { l, mode: 'wall', book, persist: async () => persist(book), log, marketTick: 0, coinDecimals, tag: `⛏ ${l.symbol}:`, fills: [], burns: [], overdraft: true, held: { wall: null, bedrock: null } }; const out = { lamports: 0n, burned: 0n, left: [] }; book.seqs = { wall: 0, bedrock: 0, sync: 0, ...(book.seqs || {}) };
  /* The budgets leave the book as `handBack`, in the same write that empties them: the caller moves that into the coin's pot (or its SOL carry) and
     clears it in one write of its own, so a crash in between loses nothing. A budget the wind-down overdrew (its last network fees) is the
     platform's cost: written down as such, so the book still adds up. */
  const handBack = async () => { let all = 0n; book.wallRest = null; book.held = { wall: null, bedrock: null }; /* the budgets go back to the coin: nothing is left to stand again, and nothing waits */ for (const e of C.ENGINES) { const b = big(book.budget[e]); if (b > 0n) all += b; else if (b < 0n) C.addStat(book, null, 'unexplainedLamports', b); book.budget[e] = '0'; }
    if (all > 0n) { C.addStat(book, null, 'outLamports', all); book.handBack = (big(book.handBack) + all).toString(); C.logLine(book, { at: X.D.now(), engine: 'wall', kind: 'unwound', sig: '', lamports: (-all).toString() }); } await ctx.persist(); return all; };
  if (await resolveJournal(ctx) === 'pending') return { ...out, pending: true }; if (!book.pool) return { ...out, lamports: await handBack() };
  const part = async (what, fn) => { try { await fn(); } catch (e) { if (e?.pending) throw e; out.left.push(`${what}: ${msgOf(e)}`); log(`  ${ctx.tag} ${what} · ${msgOf(e)}`); } };
  try {
    await part('the price order', () => syncClear(ctx, 'wall'));
    await part('the wall', async () => { if (!book.wall) await adoptWall(ctx); if (book.wall) await wallDown(ctx); });
    await part('the burn', () => burnBought(ctx)); out.burned = ctx.burns.reduce((a, b) => a + b.raw, 0n);
    await part('the farm day', async () => { if (!book.farm?.endTime || book.farm.returned) return; const farm = await X.readFarm(book.pool); const now = await X.chainNow();
      if (farm.initialized && now > farm.endTime) { await step(ctx, { engine: 'farm', kind: 'farm-return', tx: await X.buildFarmReturn({ pool: book.pool }) }); await closeFarmDay(ctx); } else out.left.push(`a farm day runs until ${new Date(Number(book.farm.endTime) * 1000).toISOString()}`); });
    if (positionsOf(book).length) { /* locked for good; the fees and the stream it keeps earning are still the coin's */
      await part('the bedrock\'s share of the stream', () => claimBedrockRewards(ctx));
      for (const pos of positionsOf(book)) await part('the bedrock\'s fees', async () => { const cl = await X.buildClaimFees({ pool: book.pool, coinMint: l.mint, nftMint: pos.nft }); if (cl.tx && cl.feeY >= 1_000_000n) await step(ctx, { engine: 'bedrock', kind: 'bed-claim', tx: cl.tx }); });
      book.bedCheckedAt = X.D.now(); out.left.push('the bedrock position is locked on chain for good'); }
  } catch (e) { if (e?.pending) return { ...out, pending: true }; throw e; }
  return { ...out, lamports: await handBack() };
}
/** Whether the chain would let this server create the coin's launch pool at `marketTick`, without sending anything: { ok, why }. Asked before a
 *  coin's first pot is turned into SOL, so that a mint the program refuses (an extension it does not take) costs nothing but the question. */
export async function poolDryRun(l, { marketTick }) {
  try { const tick0 = C.alignDown(marketTick, C.PRO_POLICY.tickSpacing); const { tx } = await X.buildCreatePool({ coinMint: l.mint, tick0 }); await X.simulate(tx, { coinMint: l.mint }); return { ok: true, why: '' }; }
  catch (e) { /* only the chain saying no is a refusal: an RPC that did not answer, or a wallet short of SOL for the moment, is a round to try again */ if (e?.code !== 'SIMULATION' || /insufficient (lamports|funds)/i.test(String(e?.message))) throw e; return { ok: false, why: msgOf(e) }; }
}

// ---- what the site shows ------------------------------------------------------------------------------------------------------------------
const viewCache = new Map(); const VIEW_MS = 15_000;
/** The coin's Pro card: the book's summary plus the pool as the chain has it right now (price, the wall's rungs, the bedrock's bands, the farm's
 *  day). Chain reads are cached for a quarter of a minute per pool. Never throws: a chain that cannot be reached leaves `live` null. */
export async function proView(l, book0, mode, { solUsd = 0, coinDecimals = 6, fresh = false } = {}) {
  const book = C.normalizeBook(book0); const now = X.D.now(); const base = { mode, label: C.PRO_LABELS[mode] || '', enabled: PRO.enabled, program: PRO.program, policy: { tickSpacing: C.PRO_POLICY.tickSpacing, feeBps: C.PRO_POLICY.feeBps, rungs: C.PRO_POLICY.wall.rungs, split: C.PRO_POLICY.citadel }, ...C.bookSummary(book, mode, { now, solUsd }), journal: book.journal ? { kind: book.journal.kind, at: book.journal.at } : null, log: (book.log || []).slice(-12).reverse().map(x => ({ at: x.at, engine: x.engine, kind: x.kind, sig: x.sig, sol: Number(x.lamports) / 1e9, ...(x.coinRaw ? { coin: Number(x.coinRaw) / 10 ** coinDecimals } : {}) })) };
  const levels = tick => (base.wall ? { wall: { ...base.wall, levels: C.wallLevels(book.wall, { tick, coinDecimals }) } } : {}); /* a wall module always carries `levels`, empty before the first wall */
  if (!book.pool) return { ...base, ...levels(null), live: null };
  const hit = viewCache.get(book.pool); if (!fresh && hit && Date.now() - hit.at < VIEW_MS) return { ...base, live: hit.live, ...levels(hit.live?.tick) };
  let live = null;
  try { const pool = await X.readPool(book.pool); const farm = pool.mining ? await X.readFarm(book.pool).catch(() => null) : null; let bands = [];
    if (book.bedrock) { const pos = await X.readPosition(book.bedrock.nft, { mining: pool.mining }).catch(() => null); if (pos) { for (const s of pos.slots) { const a = await X.amountsOf({ liquidity: s.liquidity, band: s, tick: pool.tick, sqrtPrice: pool.sqrtPrice }).catch(() => ({ coinRaw: 0n, lamports: 0n })); bands.push({ lower: s.lower, upper: s.upper, priceLow: C.solPerCoin(s.lower, coinDecimals), priceHigh: C.solPerCoin(s.upper, coinDecimals), sol: Number(a.lamports) / 1e9, coin: Number(a.coinRaw) / 10 ** coinDecimals, locked: big(s.locked) > 0n && big(s.unlocked) === 0n }); } } }
    live = { tick: pool.tick, price: C.solPerCoin(pool.tick, coinDecimals), spacing: pool.spacing, feeBps: pool.feeBps, liquidity: pool.liquidity, bands: bands.sort((a, b) => b.upper - a.upper), farm: farm ? { initialized: farm.initialized, opensAt: farm.openTime, endsAt: farm.endTime, daySol: Number(farm.perDayLamports) / 1e9, running: farm.initialized && farm.openTime <= now && now <= farm.endTime } : null, at: now };
  } catch { live = hit?.live || null; }
  if (live) viewCache.set(book.pool, { at: Date.now(), live });
  return { ...base, live, ...levels(live?.tick) };
}
export const _resetProCaches = () => viewCache.clear();
