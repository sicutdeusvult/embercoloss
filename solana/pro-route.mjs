// ⛏ DLMM PRO modules inside the fee router: what a Pro coin's pot becomes, visit by visit. solana/modes.mjs routeShare calls routePro() for a coin
// on 🧱 The Wall, ⛰ Bedrock, 🌾 Farm or 🏰 Citadel; the keeper's upkeep calls proUpkeep() for the coins that left one. The engine is solana/pro.mjs.
//
//   THE POT       the module side of a coin's fees, in its pair token, exactly as for every other module. Once it is worth a round it is turned
//                 into SOL (a SOL pair is SOL already) and joins the coin's BOOK (ps.pro): budgets per engine, lamports in the platform wallet.
//                 A swap into SOL is a journaled step: its signature is written down before the broadcast, what it really paid is read from
//                 its own record, and the pot is taken off in the same write that says so.
//   THE PRICE     a round never acts on the price of the moment. Every visit of the keeper writes the coin's price down (ps.proTicks), and a
//                 round acts on the LOWEST price of the last 45 minutes, the present one included, and never more than one step above what the
//                 previous round acted on. A wall under a price that was pumped for one block would be a gift to whoever pumped it.
//   WHAT STANDS   does not follow that price anywhere. A bid stays at its tick until somebody sells into it, so the price a round acts on only
//                 decides where NEW money stands; a price that is pushed up and held there has nothing above the fair price to sell into but
//                 the fees that arrived meanwhile (solana/pro-core.mjs, "A BID NEVER MOVES UP").
//   NO POOL       a launch pool that already exists with parameters Ember does not put money into, a mint the program refuses, or the switch
//                 being off: the pot pays the coin's holders in the pair token instead, like a holder round, and the coin page says why.
//   ONE WRITER    a coin's book is worked by one visit at a time: a visit takes the coin's LOCK, a file beside the module state that the operating
//                 system lets one process create, and then checks that the book it read is still the one on disk. Two keepers on one disk (a
//                 deploy that overlaps) cannot both turn the same pot into SOL. A script does not work a book at all while a keeper runs: it
//                 ASKS (pro-unwind.json) and the keeper, the one process that writes a coin's row, does it on its next tick.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount } from '@solana/spl-token';
import * as C from './pro-core.mjs';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
const ME = randomUUID(); const LEASE_S = 180; const COIN_DECIMALS = 6;
const big = v => { try { return BigInt(v ?? 0); } catch { return 0n; } };
const nowS = () => Math.floor(Date.now() / 1000);
const msgOf = e => String(e?.message || e).replace(/\s+/g, ' ').slice(0, 200);
const solUi = v => Number((Number(big(v)) / 1e9).toFixed(6));
/** What the tests replace. Every entry is optional; the defaults are Ember's own modules. */
export const _deps = { pro: null, marketPrice: null, buyCoin: null, swapTx: null, record: null, emit: null, platform: null, usd: null, now: null, dataDir: null, rowOnDisk: null, coins: null, rowOf: null };
const pro = async () => _deps.pro || import('./pro.mjs');
const clock = () => (_deps.now ? _deps.now() : nowS());
const record = async row => { if (_deps.record) return _deps.record(row); (await import('./ledger.mjs')).recordPayout(row); };
const emit = async ev => { if (_deps.emit) return _deps.emit(ev); (await import('./events.mjs')).emit(ev); };
const usdOf = async mint => (_deps.usd ? _deps.usd(mint) : (await import('./dbc.mjs')).jupiterUsdPrice(mint).catch(() => 0));
const platformKey = async () => (_deps.platform ? _deps.platform() : (await import('./dbc.mjs')).platformKeypair());

// ---- the price ----------------------------------------------------------------------------------------------------------------------------
/** The coin's price on its own market, as a DLMM Pro tick (lamports per coin atom): the bonding curve's own price while the coin is on it, its
 *  DAMM v2 pool's after graduation (a coin launched on DLMM Pro: its launch pool's, before and after), read from the chain; a pair that is not SOL is crossed through Jupiter's prices of the pair token and
 *  of SOL. `fresh` reads the chain again instead of taking what the keeper read a moment ago. Throws when there is no price to be had. */
export async function marketPrice(l, { fresh = false } = {}) {
  if (_deps.marketPrice) return _deps.marketPrice(l, { fresh });
  const dbc = await import('./dbc.mjs'); const qd = Number(l.quoteDecimals || 9); let inQuote = 0, source = 'curve', graduated = Boolean(l.dammPool || l.graduatedAt);
  if (l.engine === 'dlmm') { const st = await dbc.poolState(l.pool, l.config, { maxAgeMs: fresh ? 0 : 60_000 }); inQuote = curvePriceInQuote(st.sqrtPrice, qd); source = 'dlmm'; graduated = false; } /* 🟣 a coin launched on DLMM Pro has one market for life, its launch pool, with the same Q64.64 square-root price: graduated, it has no DAMM v2 pool to ask, and a round would find no price */
  else if (!graduated) { const st = await dbc.poolState(l.pool, l.config, { maxAgeMs: fresh ? 0 : 60_000 }); if (st.isMigrated) graduated = true; else inQuote = curvePriceInQuote(st.sqrtPrice, qd); }
  if (graduated) { const damm = await import('./damm.mjs'); const dp = await damm.dammPool(l, { refresh: fresh }); if (dp?.state) { inQuote = damm.dammPriceInQuote(dp.state, qd); source = 'damm'; } }
  const sol = l.quoteMint === SOL_MINT ? 1 : null; const [quoteUsd, solUsd] = sol ? [1, 1] : await Promise.all([usdOf(l.quoteMint), usdOf(SOL_MINT)]); const price = sol ? inQuote : crossToSol(inQuote, quoteUsd, solUsd, l.quoteTicker);
  return { tick: tickOfMarket(price), solPerCoin: price, source };
}
/** A bonding curve's price in whole pair tokens per whole coin, from its Q64.64 square-root price (atoms of the pair token per atom of the coin). Pure. */
export function curvePriceInQuote(sqrtPrice, quoteDecimals) { const sq = big(sqrtPrice); return sq > 0n ? Number(sq * sq) / 2 ** 128 * 10 ** (COIN_DECIMALS - Number(quoteDecimals)) : 0; }
/** A price in a pair token crossed into SOL through the two dollar prices. Throws when either is missing: a round never guesses a price. Pure. */
export function crossToSol(inQuote, quoteUsd, solUsd, ticker = 'the pair token') { if (!(Number(quoteUsd) > 0) || !(Number(solUsd) > 0)) throw Object.assign(new Error(`no price for ${ticker || 'the pair token'} against SOL`), { code: 'NO_PRICE' }); return Number(inQuote) * Number(quoteUsd) / Number(solUsd); }
/** SOL per whole coin as a DLMM Pro tick. Throws on anything that is not a positive, finite price. Pure. */
export function tickOfMarket(solPerCoin) { if (!(Number(solPerCoin) > 0) || !Number.isFinite(Number(solPerCoin))) throw Object.assign(new Error('no market price for the coin'), { code: 'NO_PRICE' }); return C.tickOfSolPrice(Number(solPerCoin), COIN_DECIMALS); }
/** Write the coin's price down for the guard (at most one sample every two minutes; a lower price inside that time replaces the sample).
 *  Mutates `ps.proTicks`; true when it changed and the row should be saved. Never throws: a price that cannot be read is simply not noted. */
export async function noteMarket(l, ps, { now = clock() } = {}) {
  try { const P = await pro(); if (!P.PRO.enabled) return false; const mk = await marketPrice(l, { fresh: false }); const r = C.noteTick(ps.proTicks, { now, tick: mk.tick }); if (r.changed) ps.proTicks = r.samples; return r.changed; } catch { return false; }
}
/** Whether a coin's row holds Pro work a visit must look after even with an empty pot. Sync, pure over the row and the switch. */
export function proDue(ps, enabled) { return Boolean(enabled) && C.hasWork(ps?.pro); }

// ---- one writer -------------------------------------------------------------------------------------------------------------------------------
/** The folder Ember keeps its module state in. The coin locks and the wind-down requests live beside it, so every process that shares the state
 *  shares them (the same two variables solana/modes.mjs reads for the state file). */
const dataDir = () => _deps.dataDir || path.dirname(path.resolve(process.env.SOLANA_MODES_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-modes.json')));
const lockFile = pool => path.join(dataDir(), 'pro-locks', `${String(pool).replace(/[^A-Za-z0-9]/g, '').slice(0, 64) || 'coin'}.lock`);
const readLock = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
/** Who holds a coin's lock right now ({ id, pid, at }, `mine` when it is this process), or null when nobody does or its holder is dead. */
export function lockHolder(pool, now = clock()) { const cur = readLock(lockFile(pool)); return cur && now - Number(cur.at || 0) < LEASE_S ? { ...cur, mine: cur.id === ME } : null; }
/** Take a coin's lock: a file created with O_EXCL, which the operating system grants to one process and one call only. A lock nobody has renewed
 *  for three minutes belongs to a visit that died: it is moved aside (a rename, granted once as well) and taken. False when a living visit, of
 *  another process or of this one, holds it. */
export function takeLock(pool, now = clock()) {
  const file = lockFile(pool); const mine = JSON.stringify({ id: ME, pid: process.pid, at: now });
  const create = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, mine, { flag: 'wx' }); return true; } catch (e) { if (e?.code === 'EEXIST') return false; throw e; } };
  if (create()) return true;
  const cur = readLock(file); let age = Infinity; /* a file with nothing readable in it is being written this instant: its age is the file's own */
  try { age = cur ? now - Number(cur.at || 0) : (Date.now() - fs.statSync(file).mtimeMs) / 1000; } catch { /* released between the two calls */ }
  if (age < LEASE_S) return false;
  if (age !== Infinity) { const aside = `${file}.${ME}.dead`; try { fs.renameSync(file, aside); fs.rmSync(aside, { force: true }); } catch { return false; } }
  return create() && readLock(file)?.id === ME;
}
/** Every write of the book says the visit is alive. */
export function renewLock(pool, now = clock()) { const file = lockFile(pool); try { if (readLock(file)?.id === ME) fs.writeFileSync(file, JSON.stringify({ id: ME, pid: process.pid, at: now })); } catch { /* the next write renews it */ } }
export function dropLock(pool) { const file = lockFile(pool); try { if (readLock(file)?.id === ME) fs.rmSync(file, { force: true }); } catch { /* it expires */ } }
/** Whether the coin's book on disk is no longer the one this visit read: asked once the lock is held, so that a visit never works from a copy
 *  another process has written over since (two keepers on one disk during a deploy). A row that is not on disk yet has nothing to differ from. */
async function movedOn(pool, ps) {
  const fresh = _deps.rowOnDisk ? await _deps.rowOnDisk(pool) : (await import('./modes.mjs')).readModeState()[pool];
  return Boolean(fresh) && fresh !== ps && JSON.stringify(fresh.pro ?? null) !== JSON.stringify(ps?.pro ?? null);
}
const BUSY = 'another visit is working on this coin\'s book';

// ---- a wind-down on request -----------------------------------------------------------------------------------------------------------------------
const requestFile = () => path.join(dataDir(), 'pro-unwind.json');
const readRequests = () => { try { const j = JSON.parse(fs.readFileSync(requestFile(), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const writeRequests = j => { const f = requestFile(); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = `${f}.${ME}.tmp`; fs.writeFileSync(tmp, JSON.stringify(j, null, 2)); fs.renameSync(tmp, f); };
/** Ask the keeper to wind a coin's book down on its next tick (what `npm run pro:unwind` does while a keeper runs). The keeper is the one process
 *  that writes a coin's row; a script that worked the book beside it could write over fees the keeper had just parked, or be written over. */
export function requestUnwind(pool, { by = 'cli', now = clock() } = {}) { const j = readRequests(); j[String(pool)] = { at: now, by: String(by).slice(0, 40) }; writeRequests(j); return j[String(pool)]; }
/** The wind-downs asked for and not done yet (one that nobody served for a day is forgotten): [{ pool, at, by }]. */
export function unwindRequests(now = clock()) { return Object.entries(readRequests()).filter(([, v]) => now - Number(v?.at || 0) < 86_400).map(([pool, v]) => ({ pool, at: Number(v.at || 0), by: String(v.by || '') })); }
export function clearUnwindRequest(pool) { const j = readRequests(); if (String(pool) in j) { delete j[String(pool)]; writeRequests(j); } }

// ---- the coin the pool needs ----------------------------------------------------------------------------------------------------------------
/** Buy a few cents of the coin with the pair token (the curve before graduation, the router after): a launch pool can only be created by a wallet
 *  that holds the coin, and moving an empty pool's price takes a few atoms of it. Returns { boughtRaw, spentRaw, signature }. */
export async function buyCoin(l, quoteRaw, platform) {
  if (_deps.buyCoin) return _deps.buyCoin(l, quoteRaw, platform);
  const dbc = await import('./dbc.mjs'); const md = await import('./modes.mjs'); const conn = dbc.solanaConnection(); const program = await dbc.tokenProgramFor(l.mint); const ata = getAssociatedTokenAddressSync(new PublicKey(l.mint), platform.publicKey, false, program);
  const bal = async () => getAccount(conn, ata, 'confirmed', program).then(a => a.amount).catch(() => 0n); const before = await bal(); const st = await dbc.poolState(l.pool, l.config); let spent = 0n, signature = '';
  if (!st.isMigrated) { const sw = await dbc.prepareSwap({ owner: platform.publicKey.toBase58(), pool: l.pool, amountIn: quoteRaw.toString(), swapBaseForQuote: false, slippageBps: 500, config: l.config }); signature = await md.send(Transaction.from(Buffer.from(sw.transaction, 'base64')), [platform]); spent = BigInt(quoteRaw); }
  else { const r = await md.swapResilient({ inputMint: l.quoteMint, outputMint: l.mint, amountRaw: quoteRaw, platform, slippageBps: 500 }); spent = r.spentRaw; signature = r.sig; }
  const after = await bal(); return { boughtRaw: after > before ? after - before : 0n, spentRaw: spent, signature };
}
/** The router's transaction that swaps `amount` of the coin's pair token into SOL: { tx (versioned, unsigned), quotedLamports, impactPct }. */
async function swapTx(l, amount, platform) {
  if (_deps.swapTx) return _deps.swapTx(l, amount, platform);
  const dbc = await import('./dbc.mjs'); const e = await dbc.prepareEntrySwap({ owner: platform.publicKey.toBase58(), inputMint: l.quoteMint, outputMint: SOL_MINT, amountIn: amount.toString(), slippageBps: SWAP_SLIPPAGE_BPS }); if (e.skip) throw new Error('no route');
  return { tx: VersionedTransaction.deserialize(Buffer.from(e.transaction, 'base64')), quotedLamports: BigInt(e.outAmount || '0'), impactPct: Number(e.priceImpactPct || 0) };
}
const MAX_IMPACT_PCT = 5; /* a pot too big for the route is swapped in halves, round after round, never through a book it would move this much */
/** ...and never for a quote this far under what the pot is worth by the two dollar prices: a route says its own price impact, and a thin or a
 *  rigged one can say a small number. What the chain may then pay under the quote is the slippage, 2%. */
const MAX_SHORT_PCT = 4, SWAP_SLIPPAGE_BPS = 200;
/** Turn the pot (or as much of it as one route takes) into SOL in the book. `worthOf(raw)`: what that much of the pair token is worth in lamports
 *  by the dollar prices of the pair token and of SOL. Returns { lamports, potRaw, signature }; throws PENDING like a step. */
async function potToSol(l, mode, { book, persist, pending, platform, log, worthOf }) {
  const P = await pro(); let amt = BigInt(pending), last = null;
  for (let i = 0; i < 4 && amt > 0n; i++) {
    let s; try { s = await swapTx(l, amt, platform); } catch (e) { last = e; if (amt > 1_000_000n && /no route|quote failed|could not find/i.test(msgOf(e))) { amt /= 2n; continue; } throw e; }
    if (s.impactPct > MAX_IMPACT_PCT && amt > 1_000_000n) { last = new Error(`the route would move the price ${s.impactPct.toFixed(1)}%`); amt /= 2n; continue; }
    const worth = worthOf(amt); if (!(worth > 0n)) throw Object.assign(new Error(`no price for ${l.quoteTicker || 'the pair token'} against SOL`), { code: 'NO_PRICE' });
    if (big(s.quotedLamports) * 100n < worth * BigInt(100 - MAX_SHORT_PCT)) { last = new Error(`the route pays ${(100 - Number(big(s.quotedLamports) * 10_000n / worth) / 100).toFixed(1)}% less SOL than the pot is worth`); if (amt > 1_000_000n) { amt /= 2n; continue; } throw last; }
    try { const r = await P.feesIn(l, mode, { book, persist, tx: s.tx, potRaw: amt, quotedLamports: s.quotedLamports, log }); return { lamports: r.lamports, potRaw: amt, signature: r.signature }; }
    catch (e) { if (e?.pending) throw e; last = e; /* only a swap the CHAIN refused (it landed and failed: nothing moved) is tried again smaller; one whose fate is not known is pending, above */ if (amt > 1_000_000n && e?.landed === false && /^transaction failed/i.test(msgOf(e))) { amt /= 2n; continue; } throw e; }
  }
  throw last || new Error('the pot could not be swapped into SOL');
}

// ---- a visit ----------------------------------------------------------------------------------------------------------------------------------
/** What a settled swap spent of the pot, and what an unwind handed back: both are written by the engine INTO the book, and taken out here in
 *  the one write that moves them, so neither can be lost or applied twice. Returns the pot after it. */
function settleBook(l, book, ps, save, pending) {
  let pot = BigInt(pending); const spent = big(book.potSpentRaw), back = big(book.handBack); if (spent <= 0n && back <= 0n) return pot;
  if (spent > 0n) { pot = pot > spent ? pot - spent : 0n; book.potSpentRaw = '0'; }
  if (back > 0n) { book.handBack = '0'; if (l.quoteMint === SOL_MINT) { pot += back; save({ pendingRaw: pot.toString(), pro: book }); return pot; } save({ pendingRaw: pot.toString(), carryLamports: (big(ps.carryLamports) + back).toString(), pro: book }); return pot; }
  save({ pendingRaw: pot.toString(), pro: book }); return pot;
}
const STEP_NOTE = { wall: 'the wall', bedrock: 'the bedrock', farm: 'the farm' };
/** One visit of a Pro coin by the fee router. `a`: { pending (raw pair token, already parked in ps.pendingRaw), pendingUsd, minUsd, ps, save, now,
 *  dec, usd, ledger (the row every ledger entry starts from), log }. Returns { fallback: why } when the pot must pay the holders instead, else
 *  the round's result for the keeper's log ({ action, pendingUsd, error?, … }). Throws only what the caller should record as a failed round. */
export async function routePro(l, mode, a) {
  if (!takeLock(l.pool, Number(a.now || clock()))) return { action: 'pro-busy', pendingUsd: a.pendingUsd, why: BUSY };
  try { if (await movedOn(l.pool, a.ps)) return { action: 'pro-busy', pendingUsd: a.pendingUsd, why: 'this coin\'s book was written by another process since this visit read it' }; return await routeLocked(l, mode, a); } finally { dropLock(l.pool); }
}
async function routeLocked(l, mode, a) {
  const { ps, save, dec, usd, ledger, log = () => {} } = a; const now = Number(a.now || clock()); const P = await pro(); const emoji = C.PRO_EMOJI[mode] || '⛏'; const tag = `${emoji} ${l.symbol}:`;
  const book = C.normalizeBook(ps.pro); const persist = async b => { renewLock(l.pool); save({ pro: b }); }; const release = patch => save({ ...patch, pro: book });
  const toUsd = raw => Number(raw) / 10 ** dec * usd; let pending = BigInt(a.pending);
  try {
    if (book.journal) { const st = await P.settle(l, mode, { book, persist, log }); if (st === 'pending') { release({}); return { action: 'pro-pending', pendingUsd: toUsd(pending) }; } }
    pending = settleBook(l, book, ps, save, pending);
    if (book.unwoundAt) book.unwoundAt = 0; /* a book that was wound down and is worked again (the coin came back to a Pro module): looked after every round from here on */
    // 1. the switch, and a pool that cannot be used: the pot pays the holders
    const giveBack = async why => { /* SOL already in the book of a coin that cannot have a pool goes back to the coin, then the pot is the holders' */
      if (!book.pool && C.budgetOf(book) > 0n) { await P.unwind(l, { book, persist, log }); pending = settleBook(l, book, ps, save, pending); }
      release({ proFallback: { at: now, why: String(why).slice(0, 200) } }); return { fallback: why, pendingRaw: pending.toString() }; };
    if (!P.PRO.enabled) return giveBack(P.PRO.why());
    const chk = await P.poolCheck(l, book);
    if (!chk.ok) return giveBack(`the coin's launch pool on DLMM Pro already exists with parameters Ember does not put money into (${chk.why})`);
    if (mode === 'farm' && !chk.farmable) return giveBack('the reward slot of the coin\'s DLMM Pro pool can only be opened by the wallet that created the pool, and another wallet did');
    if (ps.proRefused && now - Number(ps.proRefused.at || 0) < 86_400 && !book.pool && !chk.exists) return giveBack(`the DLMM Pro program refused a pool for this coin (${ps.proRefused.why}); asked again once a day`);
    // 2. the price: read now, then guarded
    const mk = await marketPrice(l, { fresh: true }); const noted = C.noteTick(ps.proTicks, { now, tick: mk.tick }); ps.proTicks = noted.samples;
    const g = C.guardedTick(ps.proTicks, { now, tick: mk.tick, last: typeof book.lastTick === 'number' && Number.isFinite(book.lastTick) && book.pool ? book.lastTick : null });
    if (!g.ok) { release({ pendingRaw: pending.toString(), lastRunAt: now, proTicks: ps.proTicks }); return { action: 'pro-watching', pendingUsd: toUsd(pending), why: g.gapS > C.PRO_POLICY.guard.gapS ? 'the watch of the price was interrupted: a first round waits for a whole window without a gap' : `the price has been watched for ${Math.min(Math.round(g.watchedS / 60), Math.round(C.PRO_POLICY.guard.windowS / 60))} of ${Math.round(C.PRO_POLICY.guard.windowS / 60)} minutes` }; }
    // 3. the pot, once it is worth a round, becomes SOL in the book
    const worth = pending > 0n && toUsd(pending) >= Number(a.minUsd || 0); let creditedLamports = 0n, potIn = 0n, inSig = '';
    if (worth) {
      const platform = await platformKey();
      if (BigInt(Math.floor(Number(big(book.dustRaw)) * C.priceOfTick(mk.tick))) < C.PRO_POLICY.syncMaxLamports / 10n) { /* the coin a price order needs: bought once, and again only if it is gone */
        const want = usd > 0 ? BigInt(Math.ceil(C.PRO_POLICY.dustUsd / usd * 10 ** dec)) : 0n; const spend = want > 0n && want < pending / 4n ? want : pending / 10n;
        if (spend <= 0n) throw new Error('the pot is too small to buy the coin the pool needs');
        renewLock(l.pool); /* a buy through the router can take its time: the lock is fresh when it starts */ const d = await buyCoin(l, spend, platform); if (!(d.boughtRaw > 0n)) throw new Error('the coin the pool needs could not be bought');
        book.dustRaw = (big(book.dustRaw) + d.boughtRaw).toString(); pending = pending > d.spentRaw ? pending - d.spentRaw : 0n; renewLock(l.pool); save({ pendingRaw: pending.toString(), pro: book });
        log(`  ${tag} bought ${(Number(d.boughtRaw) / 10 ** COIN_DECIMALS).toLocaleString('en-US')} ${l.symbol} for the pool (${(Number(d.spentRaw) / 10 ** dec).toFixed(6)} ${l.quoteTicker})`);
      }
      if (!book.pool && !chk.exists) { const dr = await P.poolDryRun(l, { marketTick: g.tick }); if (!dr.ok) { save({ proRefused: { at: now, why: dr.why.slice(0, 160) } }); return giveBack(`the DLMM Pro program refused a pool for this coin (${dr.why})`); } if (ps.proRefused) save({ proRefused: null }); }
      if (l.quoteMint === SOL_MINT) { P.credit(book, mode, pending); creditedLamports = pending; potIn = pending; pending = 0n; renewLock(l.pool); save({ pendingRaw: '0', pro: book }); }
      else { const solNow = await usdOf(SOL_MINT); /* a round never guesses a price: with either dollar price missing nothing is swapped */ const worthOf = raw => (usd > 0 && solNow > 0 ? BigInt(Math.floor(Number(raw) / 10 ** dec * usd / solNow * 1e9)) : 0n);
        const r = await potToSol(l, mode, { book, persist, pending, platform, log, worthOf }); creditedLamports = r.lamports; potIn = r.potRaw; inSig = r.signature; pending = settleBook(l, book, ps, save, pending); }
      if (potIn > 0n) { await record({ ...ledger, kind: 'pro', step: 'in', amount: Number(potIn) / 10 ** dec, claimed: 0, sol: solUi(creditedLamports), signature: inSig, at: now, note: `${solUi(creditedLamports)} SOL of fees joined ${mode === 'citadel' ? 'the wall, the bedrock and the farm' : STEP_NOTE[mode]}` }); log(`  ${tag} ${solUi(creditedLamports)} SOL of fees in`); }
    }
    // 4. the round
    const r = await P.runProRound(l, mode, { book, persist, marketTick: g.tick, log, coinDecimals: COIN_DECIMALS });
    if (r.action === 'pro-pending') { release({ pendingRaw: pending.toString(), proTicks: ps.proTicks }); return { action: 'pro-pending', pendingUsd: toUsd(pending) }; }
    book.lastTick = g.tick;
    // 5. what happened, for the coin page and the ledger
    const solUsd = await usdOf(SOL_MINT); const e = r.engines || {}; let did = potIn > 0n;
    if (e.wall?.action === 'stood') { did = true; await record({ ...ledger, kind: 'pro', step: 'wall', amount: 0, claimed: 0, sol: solUi(e.wall.lamports), solUsd, rungs: e.wall.rungs, signature: e.wall.signature, at: now, note: `${e.wall.rungs} bids, ${C.solPerCoin(e.wall.bottom).toExponential(3)} to ${C.solPerCoin(e.wall.top).toExponential(3)} SOL` }); }
    for (const b of r.burns || []) { did = true; const total = big(book.stats.wall.spentLamports); const spent = total - big(book.spentMark); book.spentMark = total.toString(); /* what the walls paid for the coins since the last burn that was written down */ const burned = Number(b.raw) / 10 ** COIN_DECIMALS;
      await record({ ...ledger, kind: 'burn', amount: 0, claimed: 0, burned, sol: solUi(spent > 0n ? spent : 0n), solUsd, signature: b.signature, at: now, note: 'bought by the wall at its bids, burned' });
      await emit({ kind: 'burn', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: solUi(spent > 0n ? spent : 0n) * solUsd, text: `🧱 ${l.symbol}'s wall bought ${burned.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${l.symbol} from sellers and burned it` }); }
    if (e.bedrock?.action === 'locked') { did = true; await record({ ...ledger, kind: 'pro', step: 'bedrock', amount: 0, claimed: 0, sol: solUi(e.bedrock.lamports), solUsd, signature: e.bedrock.signature, at: now, note: `locked between ${C.solPerCoin(e.bedrock.band.lower).toExponential(3)} and ${C.solPerCoin(e.bedrock.band.upper).toExponential(3)} SOL` }); }
    if (e.farm?.action === 'funded') { did = true; await record({ ...ledger, kind: 'pro', step: 'farm', amount: 0, claimed: 0, sol: solUi(e.farm.lamports), solUsd, signature: e.farm.signature, at: now, note: 'streams for 24 hours to liquidity in range' }); await emit({ kind: 'pro', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: solUi(e.farm.lamports) * solUsd, text: `🌾 ${l.symbol} is paying ${solUi(e.farm.lamports)} SOL over 24 hours to liquidity on its DLMM Pro pool` }); }
    /* a farm coin whose pool turned out not to be farmable after all (its reward slot was taken): its budget goes back to the coin */
    if (mode === 'farm' && e.farm?.code === 'NO_FARM') { await P.unwind(l, { book, persist, log }); pending = settleBook(l, book, ps, save, pending); }
    const errors = r.errors || []; const quiet = r.action === 'pro-waiting' || Object.values(e).every(x => ['standing', 'waiting', 'streaming'].includes(x?.action));
    release({ pendingRaw: pending.toString(), lastRunAt: now, emptyRounds: 0, rounds: Number(ps.rounds || 0) + (did ? 1 : 0), lastUsd: usd, proSolUsd: solUsd, proTicks: ps.proTicks, proFallback: null, lastError: errors.join(' · ').slice(0, 200), lastErrorAt: errors.length ? now : 0 });
    return { action: errors.length && !did ? 'error' : quiet && !did ? 'pro-standing' : 'pro-round', pendingUsd: toUsd(pending), ...(errors.length ? { error: errors.join(' · ').slice(0, 200) } : {}), ...(r.burns?.length ? { burned: r.burns.reduce((n, b) => n + b.raw, 0n).toString() } : {}), engines: Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v?.action || ''])), guard: { tick: g.tick, now: g.now, held: g.held } };
  } catch (e) {
    if (e?.pending) { try { release({ pendingRaw: pending.toString() }); } catch {} return { action: 'pro-pending', pendingUsd: toUsd(pending) }; }
    try { release({ pendingRaw: pending.toString() }); } catch {} throw e;
  }
}

// ---- coins that left ----------------------------------------------------------------------------------------------------------------------------
/** Take down what a coin still has standing from a Pro module it no longer runs (or on an operator's word, `force`): the wall comes down, what it
 *  bought is burned, a finished farm day's unearned part comes back, the bedrock's fees are collected, and every lamport left in the book goes
 *  back to the coin: into its pot when the pair is SOL, into its SOL carry otherwise. Bedrock itself stays, locked for good. */
export async function unwindCoin(l, { log = () => {} } = {}) {
  if (_deps.rowOf) { const r = await _deps.rowOf(l.pool); return r?.ps?.pro ? unwindBook(l, r.ps, r.save, { log }) : { action: 'nothing' }; }
  const md = await import('./modes.mjs'); const st = md.readModeState(); const ps = st[l.pool]; if (!ps?.pro) return { action: 'nothing' };
  return unwindBook(l, ps, md.makeSave(st, l.pool, ps), { log });
}
/** The same, over a coin's row and its `save` (what unwindCoin does once it has read the module state). */
export async function unwindBook(l, ps, save, { log = () => {} } = {}) {
  if (!ps?.pro) return { action: 'nothing' }; if (!takeLock(l.pool, clock())) return { action: 'busy' };
  try { if (await movedOn(l.pool, ps)) return { action: 'busy' }; return await unwindLocked(l, ps, save, { log }); } finally { dropLock(l.pool); }
}
async function unwindLocked(l, ps, save, { log }) {
  const P = await pro(); const now = clock(); const book = C.normalizeBook(ps.pro); const persist = async b => { renewLock(l.pool); save({ pro: b }); }; const mode = C.isProMode(l.mode) ? l.mode : 'wall';
  try {
    const r = await P.unwind(l, { book, persist, log }); if (r.pending) { save({ pro: book }); return { action: 'pending' }; }
    const back = big(book.handBack); settleBook(l, book, ps, save, big(ps.pendingRaw)); const dec = Number(l.quoteDecimals || 9); const usd = await usdOf(l.quoteMint); const solUsd = await usdOf(SOL_MINT);
    const ledger = { mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd: usd };
    if (r.burned > 0n) { const total = big(book.stats.wall.spentLamports); const spent = total - big(book.spentMark); book.spentMark = total.toString(); await record({ ...ledger, kind: 'burn', amount: 0, claimed: 0, burned: Number(r.burned) / 10 ** COIN_DECIMALS, sol: solUi(spent > 0n ? spent : 0n), solUsd, at: now, note: 'bought by the wall at its bids, burned as the wall came down' }); }
    if (back > 0n) await record({ ...ledger, kind: 'note', amount: 0, claimed: 0, sol: solUi(back), at: now, note: `${solUi(back)} SOL came back from the coin's DLMM Pro book into its ${l.quoteMint === SOL_MINT ? 'pot' : 'SOL carry'}` });
    book.unwoundAt = now; save({ pro: book });
    return { action: 'unwound', lamports: back, burned: r.burned, left: r.left };
  } catch (e) { try { save({ pro: book }); } catch {} throw e; }
}
/** The keeper's upkeep lane: every coin whose wind-down an operator asked for (`npm run pro:unwind`), and, while the modules are switched on, every
 *  coin that is no longer on a Pro module and still has something of one to settle. A few per tick. Switched off, nothing moves unless it was asked
 *  for by name. */
export async function proUpkeep({ log = () => {}, limit = 5, busy = () => false, enter = () => {}, leave = () => {} } = {}) {
  const P = await pro(); const now = clock(); const out = { visited: 0, unwound: 0 }; const asked = new Map(unwindRequests(now).map(r => [r.pool, r])); if (!P.PRO.enabled && !asked.size) return out;
  const coins = _deps.coins ? await _deps.coins() : (await import('./dbc.mjs')).listLaunches(); const st = _deps.rowOf ? null : (await import('./modes.mjs')).readModeState(); const bookOf = async pool => (_deps.rowOf ? (await _deps.rowOf(pool))?.ps?.pro : st[pool]?.pro);
  for (const pool of asked.keys()) if (!coins.some(l => l.pool === pool) || !(await bookOf(pool))) clearUnwindRequest(pool); /* a coin this Ember does not have, or one with no book: nothing to do, ever */
  const due = []; for (const l of coins) { if (due.length >= limit) break; if (busy(l.pool)) continue; const b = await bookOf(l.pool); if (!b) continue; if (asked.has(l.pool) || (P.PRO.enabled && !l.stopped && (!C.isProMode(l.mode) || l.retired) /* a retired coin gets no rounds any more: its wall comes down like one that left */ && C.leftovers(b, now))) due.push(l); }
  for (const l of due) { out.visited++; enter(l.pool);
    try { const r = await unwindCoin(l, { log }); if (asked.has(l.pool) && ['unwound', 'nothing'].includes(r.action)) clearUnwindRequest(l.pool);
      if (r.action === 'unwound') { out.unwound++; if (r.lamports > 0n || r.burned > 0n || asked.has(l.pool)) log(`  ⛏ ${l.symbol}: ${asked.has(l.pool) ? 'wound down as asked' : 'left its DLMM Pro module'} · ${solUi(r.lamports)} SOL back to the coin${r.burned > 0n ? ` · ${(Number(r.burned) / 10 ** COIN_DECIMALS).toLocaleString('en-US')} ${l.symbol} burned` : ''}${r.left?.length ? ` · stays: ${r.left.join('; ')}` : ''}`); } }
    catch (e) { log(`  ⛏ ${l.symbol}: wind-down · ${msgOf(e)}`); } finally { leave(l.pool); } }
  return out;
}
/** SOL the platform wallet holds for Pro books, coin by coin, for the keeper's obligations: [{ pool, lamports }]. Budgets not placed yet and
 *  what an unwind handed back and the router has not moved yet. Pure over the mode state. */
export function proObligations(state) {
  const rows = []; for (const [key, v] of Object.entries(state || {})) { if (key.includes('#') || !v?.pro) continue; const n = C.budgetOf(v.pro) + big(v.pro.handBack); if (n > 0n) rows.push({ pool: key, lamports: n }); } return rows;
}
