// The keeper wallet's $EMBER scan (solana/emberwallet.mjs): it never stops looking at the head of the wallet's history. `npm run test:scan`.
// A fake chain and fake nodes; no RPC, no keys. The first two tests are the state the live server was in from 2026-11-02 to 2026-11-18: once
// from the state file the release that froze wrote itself (tests/fixtures), once at the size of the real gap.
// (tests/emberwallet.test.mjs, next to this file, is about solana/emberwallet-core.mjs, which the server does not use.)
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Keypair } from '@solana/web3.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-ew-test-')); process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
process.env.EMBER_WALLET_FILE = path.join(dir, 'ew.json'); process.env.SOLANA_LAUNCHES_FILE = path.join(dir, 'launches.json'); process.env.SOLANA_PAYOUTS_FILE = path.join(dir, 'payouts.json'); /* an operator's ledger is never read here */ process.env.SOLANA_RPC_URL ||= 'https://x.invalid';
for (const k of ['EMBER_WALLET_SINCE', 'EMBER_MINT', 'EMBER_WALLET_AUDIT_WALLET', 'EMBER_WALLET_RPC_URLS', 'EMBER_WALLET_FALLBACK_URL']) delete process.env[k]; process.env.EMBER_WALLET_SWEEP_HOURS = '24'; process.env.EMBER_TRANSPARENCY_SINCE = '2026-09-09T00:00:00Z'; /* the transparency fold starts where the fake chain does */
const EWm = await import('../solana/emberwallet.mjs'); const TR = await import('../solana/transparency.mjs');
const E = EWm.EW.mint, W = EWm.EW.wallet, SINCE = EWm.EW.since, DAY = 86_400; const ATA = Keypair.generate().publicKey.toBase58(); const MAIN = ATA;

/** A wallet's history, newest first, a transaction a minute. It BEGINS A DAY AFTER `since`, as the live wallet's does: nothing is older. */
function chain(n = 2500, ATA = MAIN) {
  const hist = []; let t = SINCE + DAY; const put = (signature, o = {}) => { if (!o.same) t += 60; hist.unshift({ signature, blockTime: o.noTime ? null : t, err: null, at: t, noTime: Boolean(o.noTime) }); };
  for (let i = 1; i <= n; i++) put(`s${i}`);
  const row = sig => hist.find(h => h.signature === sig);
  /** one $EMBER burned from our account */
  const tx = sig => ({ blockTime: row(sig).noTime ? null : row(sig).at, transaction: { message: { accountKeys: [{ pubkey: W }, { pubkey: ATA }], instructions: [{ program: 'spl-token', parsed: { type: 'burnChecked', info: { account: ATA, mint: E, tokenAmount: { uiAmount: 1, decimals: 6 } } } }] } }, meta: { err: null, fee: 5000, preBalances: [1e9, 0], postBalances: [1e9 - 5000, 0], preTokenBalances: [{ accountIndex: 1, mint: E, owner: W, uiTokenAmount: { uiAmount: 10, decimals: 6 } }], postTokenBalances: [{ accountIndex: 1, mint: E, owner: W, uiTokenAmount: { uiAmount: 9, decimals: 6 } }], innerInstructions: [] } });
  return { hist, tx, row, now: () => t, wait: s => { t += s; }, land: (k, tag, o) => { for (let i = 0; i < k; i++) put(`${tag}${i}`, o); } };
}
/** A node. `retainS`: it lists only that much history. `blind`: it lists nothing at all. `empty`: accounts it has no history for. `strict`: a `before`
 *  it does not know is an error, as on some providers (else an empty page, as on a validator). `balance`: what the wallet holds, when the node is the keeper's.
 *  `freeze()`: it stays up and stops following the chain. `k.lose`: `before` cursors it will say it does not know, once each. `k.stormBefore`: that many
 *  `before` pages answer 429. `k.fail`: that many pages fail outright. */
function node(c, { retainS = 0, blind = false, host = 'scan', empty = [], strict = false, balance = null, lim = null } = {}) {
  const k = { pages: 0, reads: 0, untils: 0, nulls: 0, lose: new Set(), frozenAt: 0, stormBefore: 0, fail: 0, onBalance: null };
  const listed = () => { let rows = c.hist; if (retainS) rows = rows.filter(r => r.at >= c.now() - retainS); if (k.frozenAt) rows = rows.filter(r => r.at <= k.frozenAt); return rows; };
  const has = sig => !k.frozenAt || c.row(sig).at <= k.frozenAt;
  const conn = {
    async getSignaturesForAddress(pk, { until, before, limit = 1000 } = {}) { k.pages++; if (until) k.untils++;
      if (k.fail > 0) { k.fail--; throw new Error('fetch failed'); }
      if (before && k.stormBefore > 0) { k.stormBefore--; throw new Error('429 Too Many Requests'); }
      if (blind || empty.includes(pk.toBase58())) return []; let rows = listed();
      if (before) { if (k.lose.has(before)) { k.lose.delete(before); throw new Error(`Signature not found: ${before}`); } const i = rows.findIndex(r => r.signature === before); if (i < 0 && strict) throw new Error(`Invalid param: before signature ${before} not found`); rows = i >= 0 ? rows.slice(i + 1) : []; }
      return rows.slice(0, limit).map(({ signature, blockTime, err, at }) => ({ signature, slot: Math.floor(at * 2.5), blockTime, err })); },
    async getParsedTransactions(sigs) { k.reads += sigs.length; if (k.nulls > 0) { k.nulls--; return sigs.map(() => null); } return sigs.map(s => (has(s) ? c.tx(s) : null)); },
    async getParsedTransaction(sig) { k.reads++; if (k.nulls > 0) { k.nulls--; return null; } return has(sig) ? c.tx(sig) : null; },
    async getTokenAccountBalance(pk) { if (k.onBalance) k.onBalance(); return { value: { uiAmount: empty.includes(pk.toBase58()) ? 0 : balance ? balance() : 136215.607277 } }; } };
  return { k, conn, lane: { url: `https://${host}`, host, conn, lim: lim || EWm.makeLimiter(1e6) }, freeze: (at = c.now()) => { k.frozenAt = at; }, thaw: () => { k.frozenAt = 0; } };
}
/** A limiter that never waits, for the tests of a rate-limit storm. */
const quick = () => ({ rps: 1e6, async take() {}, rest: () => Date.now(), calm() {}, get ready() { return 1; }, get resting() { return false; } });
const fresh = () => { try { fs.rmSync(process.env.EMBER_WALLET_FILE, { force: true }); } catch {} EWm._resetForTest(); };
const disk = () => JSON.parse(fs.readFileSync(process.env.EMBER_WALLET_FILE, 'utf8')); const cursor = (a = ATA) => disk().cursor[a];
/** Put a state file in place, the way another release (or an operator's editor) would have left it; the module reloads a file whose time changed. */
let planted = 0; const plant = st => { fs.writeFileSync(process.env.EMBER_WALLET_FILE, JSON.stringify(st)); const t = new Date(Date.now() + 5000 * ++planted); fs.utimesSync(process.env.EMBER_WALLET_FILE, t, t); };
const rewrite = fn => { const st = disk(); fn(st); plant(st); };
const pass = (deps, o = {}) => EWm.refreshEmberWallet({ budgetMs: 60_000, ...o, deps });
const onRecord = () => Object.values(disk().entries).filter(e => e && !e.skip).length;

test('the state file of the release that froze, as that release itself wrote it (tests/fixtures/emberwallet-frozen.json: 69 transactions on chain, 65 on record, every pass a success). This release reads on from it', async () => {
  fresh(); const FIX = 'US517G5965aydkZ46HS38QLi7UQiSojurfbQfKCELFx'; /* thirty-two bytes of seven: nobody's account */ const raw = JSON.parse(fs.readFileSync(new URL('./fixtures/emberwallet-frozen.json', import.meta.url), 'utf8'));
  assert.deepEqual(raw.cursor[FIX], { newest: '', oldest: 's1', done: true, oldestAt: SINCE + DAY + 60 }, 'the frozen cursor: empty at the head, the far end reached, and that end after `since`'); assert.equal(Object.keys(raw.entries).length, 65); assert.equal(raw.lastError, '');
  // the chain the fixture was made on (tests/fixtures/make-emberwallet-frozen.mjs, run from a checkout of that release), and twelve hundred more transactions on top
  const c = chain(60, FIX); c.land(3, 'a'); c.land(2, 'b'); const recordEnds = c.now(); c.land(4, 'c'); assert.equal(raw.entries.b1.at, recordEnds, 'this test stands on the chain of the fixture'); assert.equal(raw.entries.c0, undefined); c.land(1200, 'g');
  plant({ ...raw, wallet: W, mint: E, since: SINCE }); /* the three fields that say whose file it is; everything else as it was written */
  const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [FIX], fallback: null };
  let s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 1065, 'the first pass reads the newest thousand'); assert.equal(s.catchingUpFrom, recordEnds, 'and knows where the record ends'); assert.equal(cursor(FIX).newest, '');
  s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 1269, 'the second reads the rest, the four the old release never looked at among them'); assert.equal(disk().entries.c0.burned, 1); assert.equal(s.catchingUpFrom, 0); assert.equal(cursor(FIX).newest, 'g1199'); assert.equal(s.lastError, ''); assert.equal(s.unread, 0);
  c.land(1, 'h'); s = await pass(deps); assert.equal(s.txs, 1270); { const v = await EWm.emberWalletView({ nowPrices: new Map() }); assert.equal(v.totals.burned, c.hist.length); assert.equal(v.newestAt, c.now()); assert.equal(n.k.untils, 0); }
});

test('the state the live server was in: an empty head cursor on a wallet whose history begins after `since`. Every pass now reads from the head down to the record, over as many passes as it takes, and steps over nothing', async () => {
  fresh(); const c = chain(2500); const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA], fallback: null };
  let s = await pass(deps, { full: true }); assert.equal(s.txs, 2500); assert.equal(s.complete, false, 'the history begins after `since`: "complete" stays false, as the live server reported');
  // 2026-11-02: the old forward walk emptied the cursor in a pass that was then cut short. This is what it left on disk (no floor, no time for the cursor)
  rewrite(st => { const cur = st.cursor[ATA]; cur.newest = ''; delete cur.newestAt; delete cur.floorAt; cur.done = true; });
  const frozenAt = c.now(); c.land(3400, 'gap'); /* sixteen days of buying and burning that no pass looked at */
  // one page a pass (a budget of nothing), with more landing between the passes
  s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 3500, 'the first pass reads the newest thousand'); assert.equal(cursor().newest, '', 'the cursor is not moved before the walk has reached the record'); assert.equal(cursor().floorAt, frozenAt, 'where the record ended is remembered'); assert.equal(s.catchingUpFrom, frozenAt); assert.equal(cursor().walk.top, 'gap3399'); assert.equal(cursor().walk.before, 'gap2400');
  { const v = await EWm.emberWalletView({ nowPrices: new Map() }); const gapDays = v.days.filter(d => Date.parse(d.day + 'T00:00:00Z') / 1000 + DAY > frozenAt); assert.ok(gapDays.length > 0 && gapDays.every(d => d.partial), 'while it catches up, the days from the gap on are marked as not whole');
    const unreadDay = new Date((frozenAt + DAY) * 1000).toISOString().slice(0, 10); assert.equal(v.days.find(d => d.day === unreadDay), undefined, 'the middle of the gap has not been read: the scan has no row for that day');
    const fold = TR.foldTransparency([{ kind: 'claim', at: frozenAt + DAY, claimed: 1, quoteUsd: 10, shareBps: 5000, pool: 'p' }], v.days, { since: SINCE, now: c.now(), chainBehindFrom: v.catchingUpFrom });
    const noRowYet = fold.days.find(d => d.day === unreadDay); assert.equal(noRowYet.emberBurned, 0); assert.equal(noRowYet.chainPartial, true, 'and the day table marks that day too: a nought the scan has not looked for is not shown as a nought');
    assert.equal(TR.foldTransparency([{ kind: 'claim', at: frozenAt + DAY, claimed: 1, quoteUsd: 10, shareBps: 5000, pool: 'p' }], v.days, { since: SINCE, now: c.now() }).days.find(d => d.day === unreadDay).chainPartial, undefined, 'with the scan up to date nothing is marked');
    // what /api/solana/transparency answers at this moment (the route's own function, an empty ledger): today has no row from the scan, and is marked
    TR._resetForTest(); const tv = await TR.transparencyView({ maxAgeMs: 0 }); assert.equal(tv.wallet.catchingUpFrom, frozenAt); assert.equal(tv.wallet.newestAt, c.now()); const todayRow = tv.days.find(d => d.open); assert.equal(todayRow.emberBurned, 0); assert.equal(todayRow.chainPartial, true); }
  let passes = 1; for (; passes < 12 && cursor().floorAt; passes++) { c.land(4, `live${passes}_`); s = await pass(deps, { budgetMs: -1 }); assert.equal(disk().entries[`live${passes}_3`].burned, 1, 'what lands while it catches up is on record at once'); assert.equal(s.txs, Math.min(c.hist.length, 3500 + passes * 1004), 'and the old walk goes a page further every pass, whatever the budget'); }
  assert.equal(passes, 4, 'the gap is four pages: four passes'); assert.equal(s.txs, c.hist.length, 'every transaction on the chain is on record'); assert.equal(onRecord(), c.hist.length); assert.equal(s.unread, 0); assert.equal(s.catchingUpFrom, 0);
  assert.equal(cursor().newest, 'live3_3', 'the cursor is the newest head below which everything is read'); assert.equal(cursor().floorAt, undefined); assert.equal(cursor().walk, undefined); assert.equal(cursor().newestAt, c.now());
  { const v = await EWm.emberWalletView({ nowPrices: new Map() }); assert.equal(v.totals.burned, c.hist.length, 'and the day table adds up to the chain'); assert.equal(v.days.filter(d => d.partial && Date.parse(d.day + 'T00:00:00Z') / 1000 + DAY > frozenAt).length, 0, 'no day from the gap on is marked any more'); assert.equal(v.newestAt, c.now());
    TR._resetForTest(); const tv = await TR.transparencyView({ maxAgeMs: 0 }); assert.equal(tv.wallet.catchingUpFrom, 0); assert.equal(tv.days.filter(d => d.chainPartial && Date.parse(d.day + 'T00:00:00Z') / 1000 + DAY > frozenAt).length, 0, 'and the route marks no day from the gap on'); assert.equal(tv.totals.emberBurned, c.hist.length); }
  // the daily sweep was due all along (the frozen branch held it too): it runs now, over the whole history, and finds nothing left to read
  assert.equal(disk().sweptAt, undefined); n.k.reads = 0; s = await pass(deps); assert.ok(disk().sweptAt > 0, 'the sweep reached the end of the history'); assert.equal(n.k.reads, 0, 'and there was no hole for it to read'); assert.equal(s.txs, c.hist.length);
  // an idle pass afterwards is two small requests: the head, and the one the backfill's resume rule costs on a history that begins after `since`
  n.k.pages = 0; n.k.reads = 0; s = await pass(deps); assert.equal(n.k.pages, 2); assert.equal(n.k.reads, 0); assert.equal(n.k.untils, 0, 'no node was asked for `until` at any point');
});

test('a walk cut short is not ended by a quiet page: the next passes go on down to the cursor even when nothing new has landed', async () => {
  fresh(); const c = chain(1200); const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA], fallback: null };
  await pass(deps, { full: true }); await pass(deps); /* the first sweep, so that none is due below */ const head0 = cursor().newest; assert.equal(head0, 's1200');
  c.land(2600, 'n'); let s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 2200); assert.equal(cursor().newest, head0);
  s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 3200, 'the newest page held nothing new, and the walk went on below it (it used to stop there and step over 1,600)'); assert.equal(cursor().newest, head0);
  s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 3800); assert.equal(cursor().newest, 'n2599'); assert.equal(onRecord(), c.hist.length);
});

test('transactions that share the second the record ends on are not stepped over: the walk goes strictly below that second before it stops', async () => {
  fresh(); const c = chain(1200); const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA], fallback: null };
  await pass(deps, { full: true }); await pass(deps);
  rewrite(st => { const cur = st.cursor[ATA]; cur.newest = ''; delete cur.newestAt; }); /* no cursor to end on: the time of the newest transaction on record is all there is */
  c.land(2, 'twin', { same: true }); assert.equal(c.row('twin1').at, c.row('s1200').at, 'two more transactions in the block of the last one on record'); c.land(999, 'g');
  let s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 2200, 'the newest thousand end on the second twin, in the very second the record ends on'); assert.equal(disk().entries.twin1.burned, 1); assert.equal(disk().entries.twin0, undefined); assert.ok(cursor().walk, 'so the walk is not over');
  s = await pass(deps, { budgetMs: -1 }); assert.equal(disk().entries.twin0.burned, 1, 'the first twin is on the next page'); assert.equal(s.txs, 2201); assert.equal(onRecord(), c.hist.length); assert.equal(cursor().newest, 'g998'); assert.equal(cursor().walk, undefined);
});

test('a node that falls back in time in the middle of a walk (a provider that answers from a server further behind): its old list moves nothing, the walk goes on below and ends on the head it started from', async () => {
  fresh(); const c = chain(1200); const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA], fallback: null };
  await pass(deps, { full: true }); await pass(deps);
  c.land(2600, 'n'); let s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 2200); assert.equal(cursor().walk.top, 'n2599');
  n.freeze(c.row('n2000').at); s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 3200, 'the walk went a page further down'); assert.equal(cursor().walk.top, 'n2599', 'and its head did not move back to the old list\'s');
  s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 3800); assert.equal(cursor().newest, 'n2599'); assert.equal(cursor().newestAt, c.row('n2599').at); assert.equal(onRecord(), c.hist.length);
  s = await pass(deps); assert.equal(cursor().newest, 'n2599', 'while the node is behind the record nothing is concluded from it'); assert.match(s.lastError, /behind the record/);
  n.thaw(); c.land(1, 'z'); s = await pass(deps); assert.equal(cursor().newest, 'z0'); assert.equal(s.lastError, ''); assert.equal(onRecord(), c.hist.length);
});

test('a node that does not know a place in the history stops the walk for that pass and no more: no cursor is emptied, and the next pass reads it all', async () => {
  fresh(); const c = chain(1500); const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA], fallback: null };
  await pass(deps, { full: true }); await pass(deps); const head0 = cursor().newest;
  c.land(1800, 'n'); n.k.lose.add('n800'); /* the last row of the first page: the node will not know it when the second page is asked from there */
  let s = await pass(deps); assert.equal(s.txs, 2500, 'one page was read before the node lost its place'); assert.equal(cursor().newest, head0, 'the cursor stays'); assert.notEqual(cursor().oldest, '', 'and the backfill is not sent back to the head for a place it never asked for'); assert.match(s.lastError, /no lane knows/);
  s = await pass(deps); assert.equal(s.txs, 3300); assert.equal(cursor().newest, 'n1799'); assert.equal(s.lastError, ''); assert.equal(onRecord(), c.hist.length);
});

test('after a lost place the walk comes down from the head again, and the pages it has already read on the way do not end it', async () => {
  fresh(); const c = chain(1500); const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA], fallback: null }; const step = () => pass(deps, { budgetMs: -1 });
  await pass(deps, { full: true }); await pass(deps); c.land(3400, 'g');
  let s = await step(); assert.equal(s.txs, 2500); s = await step(); assert.equal(s.txs, 3500); assert.equal(cursor().walk.before, 'g1400');
  n.k.lose.add('g1400'); s = await step(); assert.equal(s.txs, 3500); assert.equal(cursor().walk, undefined, 'the place is lost: the walk is dropped'); assert.ok(cursor().floorAt > 0, 'its floor is not'); assert.equal(cursor().newest, 's1500');
  s = await step(); assert.equal(cursor().walk.before, 'g2400', 'a new walk from the head'); assert.equal(s.txs, 3500);
  s = await step(); assert.equal(s.txs, 3500, 'the second thousand is on record already: one request, no reads'); assert.equal(cursor().walk.before, 'g1400', 'and the walk goes on below it'); assert.equal(cursor().newest, 's1500');
  s = await step(); assert.equal(s.txs, 4500); s = await step(); assert.equal(s.txs, 4900); assert.equal(cursor().newest, 'g3399'); assert.equal(cursor().floorAt, undefined); assert.equal(onRecord(), c.hist.length);
});

test('a scan node with ten days of history: the fallback lane fills what it does not list, from the head down, and a blind scan node does not read as "nothing new"', async () => {
  fresh(); const c = chain(600); const full = node(c, { host: 'archive' }); const deps0 = { pool: full.conn, lanes: [full.lane], accounts: [ATA], fallback: null };
  await pass(deps0, { full: true }); await pass(deps0); const head0 = cursor().newest;
  c.land(2300, 'n'); /* 38 hours of history at a minute each */ const short = node(c, { retainS: 10 * 3600 }); const fb = { ...node(c, { host: 'archive' }).lane, fallback: true };
  let s = await pass({ pool: short.conn, lanes: [short.lane], accounts: [ATA], fallback: fb }); assert.equal(s.txs, c.hist.length, 'the scan node listed ten hours, the fallback the rest'); assert.equal(cursor().newest, 'n2299'); assert.notEqual(cursor().newest, head0);
  c.land(5, 'm'); const blind = node(c, { blind: true }); s = await pass({ pool: full.conn, lanes: [blind.lane], accounts: [ATA], fallback: fb }); assert.equal(s.txs, c.hist.length, 'a scan node that lists nothing: the fallback is asked for the head'); assert.equal(cursor().newest, 'm4');
});

test('a transaction no node gives a time for is asked again, not kept where the day table cannot see it', async () => {
  fresh(); const c = chain(50); const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA], fallback: null };
  await pass(deps, { full: true }); await pass(deps);
  c.land(1, 'timeless', { noTime: true }); let s = await pass(deps); assert.equal(s.unread, 1); assert.equal(disk().entries.timeless0.skip, 'unread'); assert.equal(s.txs, 50);
  c.row('timeless0').noTime = false; c.row('timeless0').blockTime = c.row('timeless0').at; s = await pass(deps); assert.equal(s.unread, 0); assert.equal(disk().entries.timeless0.burned, 1); assert.equal(disk().entries.timeless0.at, c.row('timeless0').at);
});

test('the daily sweep runs in slices beside the head walk: what lands while it runs is read at once, and the sweep moves no cursor', async () => {
  fresh(); const c = chain(3200); const n = node(c); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA], fallback: null };
  let s = await pass(deps, { full: true }); assert.equal(disk().sweptAt, undefined, 'the first run is the backfill; the first sweep comes after');
  rewrite(st => { delete st.entries.s700; }); /* a hole deep in the history */
  c.land(2, 'a'); s = await pass(deps, { budgetMs: -1 }); assert.equal(disk().entries.a1.burned, 1, 'the head first'); assert.equal(cursor().newest, 'a1'); assert.ok(cursor().sweepBefore, 'then a slice of the sweep, which remembers where it stopped'); assert.equal(disk().sweptAt, undefined);
  c.land(3, 'b'); s = await pass(deps, { budgetMs: -1 }); assert.equal(disk().entries.b2.burned, 1, 'what landed during the sweep is on record'); assert.equal(cursor().newest, 'b2');
  for (let i = 0; i < 6 && !disk().sweptAt; i++) s = await pass(deps, { budgetMs: -1 });
  assert.ok(disk().sweptAt > 0, 'the sweep got to the end'); assert.equal(disk().entries.s700.burned, 1, 'and read the hole'); assert.equal(cursor().sweepBefore, undefined); assert.equal(cursor().newest, 'b2', 'the cursor is where the head walk left it'); assert.equal(onRecord(), c.hist.length);
});

test('the other way the days could have gone missing: a scan node that stays up and stops following the chain. The cross-check finds it, the fallback lane gives the head until the node is back, and no cursor moves back', async () => {
  fresh(); const c = chain(1500); const A = node(c, { strict: true }); const B = node(c, { host: 'archive' }); const fb = { ...B.lane, fallback: true }; const now = () => c.now() + 120; const logs = [];
  const deps = { pool: B.conn, lanes: [A.lane], accounts: [ATA], fallback: fb, now }; const run = o => pass(deps, { log: m => logs.push(m), ...o });
  let s = await run({ full: true }); s = await run(); assert.equal(s.txs, 1500); const cursor0 = cursor().newest; assert.equal(cursor0, 's1500');
  // as the release before would have left it: a cursor without its time, and no cross-check ever made
  rewrite(st => { delete st.cursor[ATA].newestAt; delete st.crossAt; });
  A.freeze(); const frozenAt = c.now(); c.land(2300, 'gap'); /* the node answers every request from here on, with what it knew at this moment */
  s = await run({ budgetMs: -1 }); assert.equal(s.txs, 2500, 'the first pass: the fallback is further along, its list is the head'); assert.equal(s.catchingUpFrom, frozenAt); assert.equal(s.scanBehindAt, now()); assert.ok(logs.some(m => /scan is behind the chain|is behind the chain/.test(m)), 'and the log says which node is behind');
  s = await run({ budgetMs: -1 }); assert.equal(s.txs, 3500, 'the walk goes on below, on the fallback where the scan node does not know the place');
  s = await run({ budgetMs: -1 }); assert.equal(s.txs, 3800); assert.equal(onRecord(), c.hist.length); assert.equal(s.catchingUpFrom, 0); assert.equal(cursor().newest, 'gap2299'); assert.equal(cursor().newestAt, c.now());
  // (38 hours have passed on the chain's clock: the daily sweep is due, runs on the same two lanes and finds no hole)
  B.k.reads = 0; A.k.reads = 0; s = await run(); assert.ok(cursor().sweptAt >= frozenAt, 'swept'); assert.equal(A.k.reads + B.k.reads, 0);
  // while the node stays behind, its list is older than the record: the fallback is asked for the head on every pass, and the cursor stays where it is
  c.land(2, 'late'); B.k.pages = 0; s = await run(); assert.equal(s.txs, 3802); assert.equal(B.k.pages, 2, 'the head, and the page the resume rule asks of both lanes at the far end of the history'); assert.equal(cursor().newest, 'late1');
  // the fallback cannot be reached for a pass: nothing is concluded from the old list, and no cursor moves back to it
  c.land(1, 'dark'); B.k.fail = 2; s = await run(); assert.equal(s.txs, 3802); assert.equal(cursor().newest, 'late1'); assert.match(s.lastError, /behind the record/);
  s = await run(); assert.equal(s.txs, 3803); assert.equal(cursor().newest, 'dark0'); assert.equal(s.lastError, '');
  // the node is back
  A.thaw(); c.land(1, 'back'); B.k.pages = 0; s = await run(); assert.equal(s.txs, 3804); assert.equal(cursor().newest, 'back0'); assert.equal(s.scanBehindAt, 0); assert.equal(B.k.pages, 1, 'the scan lane alone at the head again (the one page is the resume rule\'s)'); assert.ok(logs.some(m => /lists the head of the history again/.test(m)));
  // and when it stops again with the record level with it, the cross-check is what finds out: within EMBER_WALLET_CROSS_MIN (ten minutes)
  A.freeze(); c.land(5, 'five'); B.k.pages = 0; s = await run(); assert.equal(s.txs, 3804, 'five minutes after the last cross-check nothing has asked the fallback for the head yet'); assert.equal(B.k.pages, 1);
  c.land(6, 'six'); s = await run(); assert.equal(s.txs, 3815, 'at the next cross-check everything since is read'); assert.equal(cursor().newest, 'six5'); assert.equal(onRecord(), c.hist.length);
  assert.equal(A.k.untils + B.k.untils, 0);
});

test('the balance watch: a balance that moves with no transaction listed for it marks the days and says so, with or without a second lane; a transaction that lands between the walk and the balance read is not an alarm', async () => {
  fresh(); process.env.EMBER_WALLET_CROSS_MIN = '0'; const c = chain(100); const A = node(c); const P = node(c, { host: 'keeper-pool', balance: () => 1_000_000 - c.hist.length }); const now = () => c.now() + 30; const logs = [];
  try {
    const deps = { pool: P.conn, lanes: [A.lane], accounts: [ATA], fallback: null, now }; const run = (o, d = deps) => pass(d, { log: m => logs.push(m), ...o });
    let s = await run({ full: true }); s = await run(); assert.equal(s.txs, 100); assert.equal(s.behindFrom, 0);
    // a quiet hour, then one transaction that lands after the walk has looked at the head and before the balance is read
    c.wait(3600); P.k.onBalance = () => { P.k.onBalance = null; c.land(1, 'race'); };
    s = await run(); assert.equal(s.txs, 100); assert.equal(disk().movedAt, now(), 'the move is noted'); assert.equal(s.behindFrom, 0);
    s = await run(); assert.equal(s.txs, 101); assert.equal(s.behindFrom, 0, 'the next pass lists it: no alarm, though the newest transaction before it was an hour old');
    // the scan node stops following the chain; the wallet goes on for 25 minutes
    A.freeze(); const frozenAt = c.now(); c.land(25, 'f');
    s = await run(); assert.equal(s.txs, 101); assert.equal(s.behindFrom, 0, 'the pass that sees the balance move only notes it');
    s = await run(); assert.equal(s.txs, 101); assert.equal(s.behindFrom, frozenAt, 'the pass after it lists nothing for a move 25 minutes after the newest transaction on record: the record is behind'); assert.equal(s.catchingUpFrom, frozenAt); assert.match(s.lastError, /balance moved/); assert.equal(logs.filter(m => /the record is behind/.test(m)).length, 1);
    { const v = await EWm.emberWalletView({ nowPrices: new Map() }); const d = v.days.find(x => x.day === new Date(frozenAt * 1000).toISOString().slice(0, 10)); assert.equal(d.partial, true, 'the day it stopped on is marked');
      const day2 = new Date((frozenAt + DAY) * 1000).toISOString().slice(0, 10); const fold = TR.foldTransparency([{ kind: 'claim', at: frozenAt + DAY, claimed: 1, quoteUsd: 10, shareBps: 5000, pool: 'p' }], v.days, { since: SINCE, now: frozenAt + DAY, chainBehindFrom: v.catchingUpFrom }); assert.equal(fold.days.find(x => x.day === day2).chainPartial, true, 'and so is every later day on the transparency page, whatever the scan has for it'); }
    s = await run(); assert.equal(s.behindFrom, frozenAt, 'it stays up while nothing changes'); assert.equal(logs.filter(m => /the record is behind/.test(m)).length, 1, 'and is logged once');
    // a second lane: with the watch up, the very next pass cross-checks (no waiting for the schedule, which is off in this test)
    const B = node(c, { host: 'archive' }); const both = { ...deps, fallback: { ...B.lane, fallback: true } };
    s = await run({}, both); assert.equal(s.txs, 126, 'everything since is read from the fallback'); assert.equal(s.behindFrom, 0); assert.equal(s.catchingUpFrom, 0); assert.ok(logs.some(m => /caught up with the balance/.test(m)));
    // without one, the alarm ends when the node is back
    c.land(30, 'g'); s = await run(); s = await run(); assert.equal(s.txs, 126); assert.equal(s.behindFrom, c.row('f24').at); A.thaw(); s = await run(); assert.equal(s.txs, 156); assert.equal(s.behindFrom, 0); assert.equal(onRecord(), c.hist.length);
  } finally { delete process.env.EMBER_WALLET_CROSS_MIN; }
});

test('a rate-limit storm on a page is an error, never an empty page (an empty page means the history ends there); and an account with no history does not make the others sweep again', async () => {
  fresh(); const EMPTY = Keypair.generate().publicKey.toBase58(); const c = chain(1200); const n = node(c, { empty: [EMPTY], lim: quick() }); const deps = { pool: n.conn, lanes: [n.lane], accounts: [ATA, EMPTY], fallback: null };
  let s = await pass(deps, { full: true }); s = await pass(deps); assert.equal(s.txs, 1200); assert.ok(cursor().sweptAt > 0, 'the account with a history is swept and stamped'); assert.equal(disk().sweptAt, cursor().sweptAt);
  n.k.pages = 0; s = await pass(deps); assert.equal(n.k.pages, 3, 'an idle pass: the head, the resume rule\'s page, the empty account\'s page. No second sweep');
  c.land(2600, 'n'); s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 2200); assert.equal(cursor().walk.before, 'n1600');
  n.k.stormBefore = 6; s = await pass(deps, { budgetMs: -1 }); assert.match(s.lastError, /rate limited/); assert.equal(n.k.stormBefore, 0); assert.equal(cursor().newest, 's1200', 'the walk is not ended by it: the cursor, the walk and its floor stand'); assert.equal(cursor().walk.before, 'n1600'); assert.ok(cursor().floorAt > 0); assert.equal(s.txs, 2200);
  s = await pass(deps, { budgetMs: -1 }); s = await pass(deps, { budgetMs: -1 }); assert.equal(s.txs, 3800); assert.equal(cursor().newest, 'n2599'); assert.equal(onRecord(), c.hist.length); assert.equal(s.lastError, '');
});

test('the source: no `until`, the head walk before everything else, and the page tells the walker about a lost place', () => {
  const src = fs.readFileSync(new URL('../solana/emberwallet.mjs', import.meta.url), 'utf8');
  assert.ok(!/until:\s/.test(src) && !src.includes('cur.newest = \'\''), 'nothing asks a node for `until`, and nothing empties the head cursor');
  assert.ok(src.includes('const known = Boolean(cur.newest || cur.oldest || cur.done || cur.floorAt || cur.walk);') && src.indexOf('await walkHead(') < src.indexOf('// backfill towards `since`'), 'the head walk runs whenever the account has a record, before the backfill');
  assert.ok(src.includes('out.lost = true;') && src.includes('if (rows.lost) break;'), 'a place no lane knows ends the walk for that pass');
  assert.ok(src.includes('if (!at) { unread(st, s.signature, 0); return; }'), 'a transaction without a time is asked again');
  assert.ok(src.includes('throw new Error(`rate limited on ${lane.host}') && !/return \[\]; \};/.test(src), 'a page that could not be had is an error, never an empty page');
  assert.ok(src.includes('if (w.complete && sweepDue(cur))') && src.includes('if (sw.complete) cur.sweptAt = nowS();'), 'the sweep follows a head walk that got down to the record, and each account keeps its own stamp');
  assert.ok(src.includes('const crossDue = Boolean(fbl) && (Number(st.behindFrom || 0) > 0 ||') && src.includes('movedBefore - listed > EW.behindMin * 60'), 'the cross-check and the balance watch');
  const tr = fs.readFileSync(new URL('../solana/transparency.mjs', import.meta.url), 'utf8'); assert.ok(tr.includes('chainBehindFrom: Number(chain?.catchingUpFrom || 0)') && tr.includes('catchingUpFrom: Number(chain.catchingUpFrom || 0)'), 'the day table and the wallet line are told when the scan is behind');
  const ui = fs.readFileSync(new URL('../src/components/Transparency.tsx', import.meta.url), 'utf8'); assert.ok(ui.includes('{v.wallet?.catchingUpFrom ? <p className="fine"') && ui.split('x.chainPartial ?').length === 3 && ui.includes("today?.chainPartial ? ' · ⛓' : ''") && ui.split('{v.wallet?.catchingUpFrom ? <small').length === 3, 'and the page says so: above the day table, on both of a day\'s $EMBER figures, on today\'s two tiles and on the two totals');
  for (const f of ['../solana/emberwallet.mjs', '../solana/transparency.mjs', './emberwallet-scan.test.mjs', './fixtures/make-emberwallet-frozen.mjs']) assert.ok(!fs.readFileSync(new URL(f, import.meta.url), 'utf8').includes(String.fromCharCode(0x2014)), `${f}: no em dash`);
});
