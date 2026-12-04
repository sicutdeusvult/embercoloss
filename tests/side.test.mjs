/** Side projects (solana/side.mjs, solana/side-http.mjs): a site on its own domain with one coin of its own.
 *  What these tests hold: a side that is misspelt ends up closed and never open; the coin's shape is the side's and not the request's; the
 *  launch is for the admin wallet, once; the site's one call answers with what could be read and null for what could not; and the demo
 *  signs nothing. No chain here: the launch itself is dbc.mjs, handed in as a fake that records what it was given. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import * as S from '../solana/side.mjs';
import { handleSide, sidesNow, announceSides, demoLedger, _resetSideCaches } from '../solana/side-http.mjs';

/* two wallets with keys, so that a transaction can really be signed by the admin, by somebody else, or by nobody */
const keyOf = n => nacl.sign.keyPair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => (n * 31 + i * 7) & 255));
const ADMIN_KEY = keyOf(1), OTHER_KEY = keyOf(2); const ADMIN = bs58.encode(ADMIN_KEY.publicKey), OTHER = bs58.encode(OTHER_KEY.publicKey), MINT = 'Ho1dFastMint1111111111111111111111111111111', MINT2 = 'Ho1dFastMint2222222222222222222222222222222';
/** A serialized transaction paid by `payer`: two signature slots, the payer's signed by `signer` (or left empty), as base64. */
function txOf(payer, { signer = payer, versioned = false, signed = true } = {}) {
  const message = Uint8Array.from([...(versioned ? [0x80] : []), 2, 0, 1, 3, ...payer.publicKey, ...keyOf(9).publicKey, ...new Uint8Array(32), ...new Uint8Array(32).fill(5), 0, ...(versioned ? [0] : [])]);
  const first = signed ? nacl.sign.detached(message, signer.secretKey) : new Uint8Array(64);
  return Buffer.from(Uint8Array.from([2, ...first, ...new Uint8Array(64).fill(9), ...message])).toString('base64');
}
const SIGNED = txOf(ADMIN_KEY);
const side = { slug: 'holdfast', admin: ADMIN, pin: '' };
const rec = (more = {}) => ({ engine: 'dbc', side: 'holdfast', creatorWallet: ADMIN, mint: MINT, pool: 'Poo1' + '1'.repeat(40), name: 'Holdfast', symbol: 'HOLDFAST', mode: 'citadel', feeBps: 300, quoteMint: S.SOL_MINT, quoteTicker: 'SOL', createdAt: 1_794_000_000, signature: 'sig', ...more });
const ODD = [undefined, null, '', 0, 42, NaN, true, {}, [], 'x', ['a'], { side: 'holdfast' }];

test('SOLANA_SIDES: what can be read is a side, what cannot is left out and named', () => {
  assert.equal(S.parseSides('').sides.size, 0); assert.equal(S.parseSides(undefined).sides.size, 0); assert.deepEqual(S.parseSides('').problems, []);
  const one = S.parseSides(`holdfast=${ADMIN}`); assert.deepEqual([...one.sides.values()], [{ slug: 'holdfast', admin: ADMIN, pin: '' }]); assert.deepEqual(one.problems, []);
  const two = S.parseSides(` HoldFast=${ADMIN}:${MINT} ,\n other-side=${OTHER}`); assert.deepEqual(two.sides.get('holdfast'), { slug: 'holdfast', admin: ADMIN, pin: MINT }); assert.deepEqual(two.sides.get('other-side'), { slug: 'other-side', admin: OTHER, pin: '' }); assert.deepEqual(two.problems, []);
  for (const bad of ['holdfast', '=x', `holdfast=`, `holdfast=notawallet`, `holdfast=${ADMIN}:notamint`, `holdfast=${ADMIN}:${MINT}:more`, `-bad=${ADMIN}`, `a=${ADMIN}`, `has space=${ADMIN}`, `x_y=${ADMIN}`, `holdfast=0${ADMIN.slice(1)}`]) {
    const r = S.parseSides(bad); assert.equal(r.sides.has('holdfast'), false, `${bad} must not open a side`); assert.ok(r.problems.length >= 1, `${bad} is named as a problem`); }
  const dup = S.parseSides(`holdfast=${ADMIN},holdfast=${OTHER}`); assert.equal(dup.sides.get('holdfast').admin, ADMIN, 'the first one counts'); assert.equal(dup.problems.length, 1);
  const mixed = S.parseSides(`broken,holdfast=${ADMIN}`); assert.equal(mixed.sides.size, 1); assert.equal(mixed.problems.length, 1, 'a broken neighbour does not take a good side down');
  assert.ok(S.parseSides(S.DEMO_SIDES).sides.has('holdfast'), 'the demo side is itself a readable entry'); assert.deepEqual(S.parseSides(S.DEMO_SIDES).problems, []);
});

test("the side's coin: the oldest record its own route tagged and its admin created, or the pinned mint", () => {
  assert.equal(S.coinOf(side, []), null); assert.equal(S.coinOf(side, undefined), null); assert.equal(S.coinOf(null, [rec()]), null);
  assert.equal(S.coinOf(side, [rec()]).mint, MINT);
  assert.equal(S.coinOf(side, [rec({ creatorWallet: OTHER })]), null, 'a tag is not enough: the admin wallet created it, or it is not the coin');
  assert.equal(S.coinOf(side, [rec({ side: 'another' })]), null); assert.equal(S.coinOf(side, [rec({ side: undefined })]), null, 'a coin launched in the studio is not the side coin, whoever launched it');
  assert.equal(S.coinOf(side, [rec({ mint: MINT2, createdAt: 1_794_000_500 }), rec({ createdAt: 1_794_000_100 })]).mint, MINT, 'the oldest stays the coin');
  assert.equal(S.coinOf(side, [rec({ createdAt: 1_794_000_100 }), rec({ mint: MINT2, createdAt: 1_794_000_500 })]).mint, MINT);
  const pinned = { ...side, pin: MINT2 }; assert.equal(S.coinOf(pinned, [rec(), rec({ mint: MINT2, side: undefined, creatorWallet: OTHER })]).mint, MINT2, 'a pinned mint is the coin, whoever launched it');
  assert.equal(S.coinOf(pinned, [rec()]), null, 'a pin that is not on file is no coin (and never another one)');
  assert.doesNotThrow(() => S.coinOf(side, ODD)); assert.equal(S.coinOf(side, ODD), null);
});

test('who may launch: the admin wallet, while the side has no coin', () => {
  const code = fn => { try { fn(); return 0; } catch (e) { return e.statusCode; } };
  assert.equal(code(() => S.assertMayLaunch(side, { wallet: ADMIN, launches: [] })), 0);
  assert.equal(code(() => S.assertMayLaunch(side, { wallet: OTHER, launches: [] })), 403);
  assert.equal(code(() => S.assertMayLaunch(side, { wallet: ADMIN.toLowerCase(), launches: [] })), 403, 'an address is compared as it is written');
  for (const w of ['', 'abc', undefined, null, 42, {}]) assert.equal(code(() => S.assertMayLaunch(side, { wallet: w, launches: [] })), 400);
  assert.equal(code(() => S.assertMayLaunch(side, { wallet: ADMIN, launches: [rec()] })), 409, 'one coin, once');
  assert.equal(code(() => S.assertMayLaunch({ ...side, pin: MINT2 }, { wallet: ADMIN, launches: [] })), 409, 'a pinned side launches nothing');
  assert.equal(code(() => S.assertMayLaunch(side, { wallet: ADMIN, launches: [rec({ creatorWallet: OTHER })] })), 0, "somebody else's coin does not close the side");
});

test("a side launch is the side's shape, whatever the request asked for", () => {
  const asked = { creatorWallet: OTHER, custodialFor: OTHER, name: ' Holdfast ', symbol: 'HOLDFAST', uri: 'ipfs://bafymeta', image: 'ipfs://bafyimg', description: 'Built block by block.', links: { website: 'https://holdfast.example', x: 'https://x.com/holdfast', telegram: '', evil: 'x' },
    graduateUsd: 69000, feeBps: 100, mode: 'keep', quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', holdersBps: 0, payInQuote: false, splits: [{ wallet: OTHER, bps: 10000 }], addons: { shield: { peakBps: 9000 }, founderBuy: true, gift: { pct: 90, wallet: OTHER } }, initialBuy: '5000000000', gachaShareBps: 10000, polyTicket: 't', side: 'another' };
  const b = S.launchBody(side, asked);
  assert.deepEqual(Object.keys(b).sort(), ['creatorWallet', 'description', 'feeBps', 'graduateUsd', 'holdersBps', 'image', 'links', 'mode', 'name', 'payInQuote', 'quoteMint', 'side', 'splits', 'symbol', 'uri'].sort(), 'nothing but these reaches the launch');
  assert.equal(b.creatorWallet, ADMIN); assert.equal(b.feeBps, 300); assert.equal(b.mode, 'citadel'); assert.equal(b.quoteMint, S.SOL_MINT); assert.equal(b.holdersBps, 10_000); assert.equal(b.payInQuote, true); assert.deepEqual(b.splits, []); assert.equal(b.side, 'holdfast');
  assert.equal(b.name, 'Holdfast'); assert.equal(b.graduateUsd, 69000); assert.deepEqual(b.links, { website: 'https://holdfast.example', x: 'https://x.com/holdfast', telegram: '', discord: '' });
  assert.equal('graduateUsd' in S.launchBody(side, { ...asked, graduateUsd: 'soon' }), false, 'a cap that is no number is left to the server default');
  const code = body => { try { S.launchBody(side, body); return 0; } catch (e) { return e.statusCode; } };
  for (const bad of [{ ...asked, name: '' }, { ...asked, name: 'x'.repeat(33) }, { ...asked, symbol: '' }, { ...asked, symbol: 'TOOLONGSYMBOL' }, { ...asked, symbol: 'HOLD FAST' }, { ...asked, symbol: '$HOLD' }, { ...asked, uri: '' }, { ...asked, uri: 'javascript:alert(1)' }, { ...asked, uri: 'ftp://x' }, null, undefined, 'x', 42]) assert.equal(code(bad), 400);
  assert.equal(code({ ...asked, uri: 'https://embercurve.fun/api/metadata/abc' }), 0); assert.equal(code({ ...asked, uri: 'http://localhost:8787/api/metadata/abc' }), 0);
});

test('where a 3% fee goes: shares of the fee and of the trade', () => {
  const s = S.sideSplit({ feeBps: 300, meteoraPct: 20, modulePct: 50, citadel: { wallBps: 5000, bedrockBps: 3000, farmBps: 2000 } });
  const of = k => s.rows.find(r => r.key === k);
  assert.deepEqual(s.rows.map(r => r.key), ['wall', 'bedrock', 'farm', 'platform', 'meteora']);
  assert.equal(of('wall').pctOfTrade, 0.75); assert.equal(of('bedrock').pctOfTrade, 0.45); assert.equal(of('farm').pctOfTrade, 0.3); assert.equal(of('platform').pctOfTrade, 0.9); assert.equal(of('meteora').pctOfTrade, 0.6);
  assert.equal(of('wall').pctOfFee, 25); assert.equal(s.platformPct, 30);
  for (const args of [{}, { modulePct: 48 }, { feeBps: 300, meteoraPct: 20, modulePct: 62.5 }, { feeBps: 250, meteoraPct: 15, modulePct: 33.33 }]) { const r = S.sideSplit(args);
    assert.ok(Math.abs(r.rows.reduce((a, x) => a + x.pctOfFee, 0) - 100) < 0.01, 'the rows are the whole fee'); assert.ok(Math.abs(r.rows.reduce((a, x) => a + x.pctOfTrade, 0) - r.feeBps / 100) < 0.001, 'and the whole of what a trade pays'); }
  const over = S.sideSplit({ meteoraPct: 20, modulePct: 95 }); assert.equal(over.modulePct, 80); assert.equal(over.platformPct, 0, 'a module side larger than what is left takes what is left');
  for (const odd of [{ meteoraPct: 'x', modulePct: null }, { feeBps: NaN }, { citadel: null }, { meteoraPct: -5, modulePct: 500 }]) { const r = S.sideSplit(odd); for (const x of r.rows) { assert.ok(Number.isFinite(x.pctOfFee) && x.pctOfFee >= 0); assert.ok(Number.isFinite(x.pctOfTrade) && x.pctOfTrade >= 0); } }
});

test('the ledger by day: flows add up, the wall is a level', () => {
  const D = 1_794_873_600; /* 2026-11-17 00:00 UTC */ const row = (kind, step, at, more) => ({ kind, ...(step ? { step } : {}), at, ...more });
  const days = S.sideDays([
    row('pro', 'wall', D + 900, { sol: 3 }), row('pro', 'wall', D + 5000, { sol: 4.5 }), row('pro', 'wall', D + 2000, { sol: 9 }),
    row('pro', 'in', D + 100, { sol: 1 }), row('pro', 'in', D + 200, { sol: 0.5 }), row('pro', 'bedrock', D + 300, { sol: 0.3 }), row('pro', 'bedrock', D + 400, { sol: 0.2 }), row('pro', 'farm', D + 500, { sol: 0.25 }),
    row('burn', '', D + 600, { sol: 0.4, burned: 1000.4 }), row('burn', '', D + 700, { sol: 0.1, burned: 500 }),
    row('pro', 'in', D - 86_400 + 5, { sol: 2 }), row('holders', '', D + 50, { sol: 9 }), row('pro', 'sideways', D + 60, { sol: 9 }), row('claim', '', D + 70, { sol: 9 }),
    null, 'x', { kind: 'pro', step: 'in', at: 'never', sol: 5 }, { kind: 'pro', step: 'in', at: -4, sol: 5 }, { kind: 'pro', step: 'in', at: D + 10, sol: 'much' }, { kind: 'burn', at: D + 11, sol: -3, burned: -9 },
  ]);
  assert.deepEqual(days.map(d => d.day), ['2026-11-16', '2026-11-17'], 'oldest first');
  const t = days[1]; assert.equal(t.inSol, 1.5); assert.equal(t.bedrockSol, 0.5); assert.equal(t.farmSol, 0.25); assert.equal(t.burned, 1500); assert.equal(t.burnSol, 0.5);
  assert.equal(t.wallSol, 4.5, "the standing after the day's last wall step, not a sum"); assert.equal(days[0].wallSol, null, 'a day without a wall step carries no level'); assert.equal(days[0].inSol, 2);
  assert.equal('wallAt' in t, false); assert.equal(t.steps, 12, 'the rows it knows, counted');
  assert.deepEqual(S.sideDays([]), []); for (const v of ODD) assert.deepEqual(S.sideDays(v), []);
  const many = S.sideDays(Array.from({ length: 400 }, (_, i) => row('pro', 'in', D - i * 86_400, { sol: 1 })), { maxDays: 30 }); assert.equal(many.length, 30); assert.equal(many.at(-1).day, '2026-11-17', 'the newest days are the ones kept');
});

test('the answer of the one call: before the launch, after it, and with parts missing', () => {
  const before = S.sideShow({ side, pro: { pool: 'x' }, ledger: [{ kind: 'pro' }], days: [{ day: 'x' }], site: 'https://embercurve.fun/', now: 5 });
  assert.equal(before.deployed, false); assert.equal(before.coin, null); assert.equal(before.pro, null, 'nothing of another coin shows before the launch'); assert.deepEqual(before.ledger, []); assert.deepEqual(before.days, []);
  assert.equal(before.admin, ADMIN); assert.equal(before.ember.site, 'https://embercurve.fun'); assert.equal(before.ember.coin, ''); assert.equal(before.terms.feeBps, 300); assert.equal(before.terms.mode, 'citadel'); assert.equal(before.terms.creatorPct, 0); assert.equal(before.terms.pair.ticker, 'SOL');
  assert.equal(before.v, 1); assert.deepEqual(before.open, { ok: false, why: '' }); assert.equal(before.split.rows.length, 5, 'the split is there even when nobody handed one in');
  const after = S.sideShow({ side, launch: rec(), market: { pool: rec().pool, mint: MINT, symbol: 'HOLDFAST', priceUsd: 0.0001, creator: 'row' }, pro: { pool: 'p' }, ledger: [{ kind: 'pro' }], days: [{ day: '2026-11-17' }], site: 'https://embercurve.fun', open: { ok: true, why: '' }, now: 9 });
  assert.equal(after.deployed, true); assert.equal(after.coin.priceUsd, 0.0001); assert.equal(after.coin.creator, ADMIN, "the record's creator, not the row's"); assert.equal(after.coin.signature, 'sig'); assert.equal(after.ember.coin, `https://embercurve.fun/t/${MINT}`); assert.deepEqual(after.pro, { pool: 'p' }); assert.equal(after.ledger.length, 1); assert.equal(after.days.length, 1);
  const bare = S.sideShow({ side, launch: rec(), market: null, pro: null, ledger: null, days: undefined });
  assert.equal(bare.coin.symbol, 'HOLDFAST'); assert.equal(bare.coin.mint, MINT); assert.equal(bare.coin.warming, true, 'a row that could not be read is the record, marked as warming'); assert.equal(bare.pro, null); assert.deepEqual(bare.ledger, []); assert.deepEqual(bare.days, []); assert.equal(bare.ember.coin, '');
});

/* ---- the routes, on a fake server ----------------------------------------------------------------------------------------------------------- */
function harness({ launches = [], demo = false, configured = true, readOnly = false, env = { SOLANA_SIDES: `holdfast=${ADMIN}` }, deps = {} } = {}) {
  const calls = { prepare: [], submit: [], market: 0, pro: 0, ledger: 0, economics: 0, rate: [] }; let clock = 1_794_900_000_000;
  const ctx = { demo, configured, readOnly, env, site: 'https://embercurve.fun', launches: () => launches, now: () => clock,
    json: (res, code, body, headers = {}) => { res.code = code; res.body = body; res.headers = headers; }, readJson: async req => req.body || {}, rate: (_req, key) => { calls.rate.push(key); },
    deps: { market: async l => { calls.market++; return { pool: l.pool, mint: l.mint, symbol: l.symbol, priceUsd: 0.00007 }; }, pro: async () => { calls.pro++; return { pool: 'ProPool', ready: true, wall: { standingSol: 4 } }; }, ledger: async () => { calls.ledger++; return { rows: [{ kind: 'pro', step: 'in', at: 1, sol: 1 }], days: [{ day: '2026-11-17' }] }; },
      economics: async () => { calls.economics++; return { split: S.sideSplit({ modulePct: 50 }), policy: { live: true }, open: { ok: true, why: '' }, launchInfo: { graduateOptions: [35000] } }; },
      prepare: async body => { calls.prepare.push(body); return { launchId: 'L1', transaction: 'AAAA', versioned: false, mint: MINT, pool: 'P', feeBps: body.feeBps, mode: body.mode }; }, submit: async args => { calls.submit.push(args); return { signature: 'SIG', mint: MINT, pool: 'P', engine: 'dbc' }; }, ...deps } };
  const call = async (method, path, body) => { const res = {}; const url = new URL(`http://ember.local/api/solana${path}`); const took = await handleSide({ method, body, headers: {} }, res, url.pathname.slice('/api/solana'.length), url, ctx); return { took, ...res }; };
  return { call, calls, ctx, tick: ms => { clock += ms; } };
}
const prepareBody = (more = {}) => ({ action: 'prepare', creatorWallet: ADMIN, name: 'Holdfast', symbol: 'HOLDFAST', uri: 'ipfs://bafymeta', image: 'ipfs://bafyimg', description: 'Built block by block.', links: { website: 'https://holdfast.example' }, graduateUsd: 35000, ...more });

test('routes: the list, the one call, and what is not this file', async () => {
  _resetSideCaches(); const h = harness();
  assert.equal((await h.call('GET', '/pro/status')).took, false, 'another route is left alone'); assert.equal((await h.call('GET', '/sidecar')).took, false);
  const list = await h.call('GET', '/side'); assert.equal(list.code, 200); assert.deepEqual(list.body.sides, [{ slug: 'holdfast', admin: ADMIN, pinned: false, deployed: false }]);
  assert.equal((await h.call('GET', '/side/nope')).code, 404); assert.equal((await h.call('POST', '/side/holdfast')).code, 404); assert.equal((await h.call('GET', '/side/holdfast/launch')).code, 405); assert.equal((await h.call('GET', '/side/holdfast/else')).code, 404);
  const pre = await h.call('GET', '/side/holdfast'); assert.equal(pre.code, 200); assert.equal(pre.body.deployed, false); assert.equal(pre.body.coin, null); assert.equal(pre.body.open.ok, true); assert.equal(pre.headers['cache-control'], 'no-store');
  assert.equal(h.calls.market + h.calls.pro + h.calls.ledger, 0, 'nothing of a coin is read before there is one'); assert.equal(h.calls.economics, 1);
  assert.equal((await h.call('GET', '/side/HOLDFAST')).body.slug, 'holdfast', 'a slug is not case sensitive');
});

test('routes: the one call is put together once in a few seconds, and survives a part that fails', async () => {
  _resetSideCaches(); const h = harness({ launches: [rec()] });
  const a = await h.call('GET', '/side/holdfast'); assert.equal(a.body.deployed, true); assert.equal(a.body.coin.symbol, 'HOLDFAST'); assert.equal(a.body.pro.pool, 'ProPool'); assert.equal(a.body.ledger.length, 1); assert.equal(a.body.days.length, 1); assert.equal(a.body.ember.coin, `https://embercurve.fun/t/${MINT}`);
  await h.call('GET', '/side/holdfast'); await h.call('GET', '/side/holdfast'); assert.equal(h.calls.pro, 1, 'three visitors, one reading'); h.tick(4500); await h.call('GET', '/side/holdfast'); assert.equal(h.calls.pro, 2, 'and a fresh one after a few seconds');
  _resetSideCaches(); const broken = harness({ launches: [rec()], deps: { market: async () => { throw new Error('rpc https://rpc.example/?api-key=SECRET down'); }, pro: async () => { throw new Error('boom'); }, ledger: async () => { throw new Error('boom'); }, economics: async () => { throw new Error('boom'); } } });
  const b = await broken.call('GET', '/side/holdfast'); assert.equal(b.code, 200, 'the answer stands on what could be read'); assert.equal(b.body.deployed, true); assert.equal(b.body.coin.mint, MINT); assert.equal(b.body.coin.warming, true); assert.equal(b.body.pro, null); assert.deepEqual(b.body.ledger, []); assert.deepEqual(b.body.days, []); assert.equal(b.body.split.rows.length, 5); assert.equal(b.body.open.ok, false);
  assert.equal(JSON.stringify(b.body).includes('SECRET'), false);
});

test('routes: a launch is for the admin wallet, in the shape of the side, once', async () => {
  _resetSideCaches(); const h = harness();
  const stranger = await h.call('POST', '/side/holdfast/launch', prepareBody({ creatorWallet: OTHER })); assert.equal(stranger.code, 403); assert.equal(h.calls.prepare.length, 0, 'nothing is built for another wallet');
  assert.equal((await h.call('POST', '/side/holdfast/launch', prepareBody({ creatorWallet: '' }))).code, 400); assert.equal((await h.call('POST', '/side/holdfast/launch', prepareBody({ symbol: '' }))).code, 400); assert.equal((await h.call('POST', '/side/holdfast/launch', { action: 'else' })).code, 400); assert.equal(h.calls.prepare.length, 0);
  const ok = await h.call('POST', '/side/holdfast/launch', prepareBody({ feeBps: 100, mode: 'keep', quoteMint: 'x', addons: { shield: {} }, initialBuy: '1', side: 'another' }));
  assert.equal(ok.code, 200); assert.equal(ok.body.launchId, 'L1'); assert.equal(ok.body.side, 'holdfast'); assert.deepEqual(ok.body.transactions, [{ versioned: false, transaction: 'AAAA' }]);
  const built = h.calls.prepare[0]; assert.equal(built.creatorWallet, ADMIN); assert.equal(built.feeBps, 300); assert.equal(built.mode, 'citadel'); assert.equal(built.quoteMint, S.SOL_MINT); assert.equal(built.side, 'holdfast'); assert.equal('addons' in built, false); assert.equal('initialBuy' in built, false);
  assert.ok(h.calls.rate.includes('launch'), 'a launch is rate limited as a launch');
  /* submit: nothing goes to the chain unless the admin wallet has really signed it */
  for (const [what, forged] of [['not signed', txOf(ADMIN_KEY, { signed: false })], ['signed by another wallet in the admin\'s place', txOf(ADMIN_KEY, { signer: OTHER_KEY })], ['paid and signed by another wallet', txOf(OTHER_KEY)], ['no transaction at all', 'BBBB'], ['not even base64', '%%%']]) {
    const r = await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L1', signedTransaction: forged }); assert.equal(r.code, 403, what); assert.match(r.body.error, /not signed by the admin wallet/); }
  assert.equal(h.calls.submit.length, 0, 'none of them was sent');
  const sent = await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L1', signedTransaction: SIGNED }); assert.equal(sent.code, 200); assert.equal(sent.body.signature, 'SIG'); assert.equal(sent.body.side, 'holdfast'); assert.deepEqual(h.calls.submit, [{ launchId: 'L1', signedTransaction: SIGNED }]);
  assert.equal((await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L1', signedTransactions: [txOf(ADMIN_KEY, { versioned: true })] })).code, 200, 'a versioned transaction, and the list form the studio uses');
  assert.equal((await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L1' })).code, 400);
  _resetSideCaches(); const done = harness({ launches: [rec()] });
  assert.equal((await done.call('POST', '/side/holdfast/launch', prepareBody())).code, 409); assert.equal((await done.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L2', signedTransaction: SIGNED })).code, 409); assert.equal(done.calls.prepare.length + done.calls.submit.length, 0, 'a side that has its coin builds and sends nothing');
  const pinned = harness({ env: { SOLANA_SIDES: `holdfast=${ADMIN}:${MINT2}` } }); assert.equal((await pinned.call('POST', '/side/holdfast/launch', prepareBody())).code, 409); assert.equal((await pinned.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L', signedTransaction: SIGNED })).code, 409);
});

test('routes: two submissions at once send one launch, and a landed launch empties what the site was shown', async () => {
  _resetSideCaches(); let release; const gate = new Promise(r => { release = r; }); const launches = [];
  const h = harness({ launches, deps: { submit: async args => { h.calls.submit.push(args); await gate; launches.push(rec()); return { signature: 'SIG', mint: MINT, pool: 'P' }; } } });
  assert.equal((await h.call('GET', '/side/holdfast')).body.deployed, false);
  /* a stranger cannot take the side's turn: what he sends is refused before the turn is taken, however often he sends it */
  for (let i = 0; i < 5; i++) assert.equal((await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L0', signedTransaction: txOf(ADMIN_KEY, { signer: OTHER_KEY }) })).code, 403);
  const first = h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L1', signedTransaction: SIGNED }); await new Promise(r => setImmediate(r));
  assert.equal((await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L0', signedTransaction: txOf(OTHER_KEY) })).code, 403, 'nor while the admin\'s own launch is on its way');
  const second = await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L2', signedTransaction: txOf(ADMIN_KEY, { versioned: true }) }); assert.equal(second.code, 409, 'a second launch of the admin waits for the first, and is told so');
  release(); assert.equal((await first).code, 200); assert.equal(h.calls.submit.length, 1);
  assert.equal((await h.call('GET', '/side/holdfast')).body.deployed, true, 'the very next call shows the coin, not the answer of four seconds ago');
  assert.equal((await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L3', signedTransaction: SIGNED })).code, 409, 'and the side is closed for good');
  _resetSideCaches(); const failing = harness({ deps: { submit: async () => { throw Object.assign(new Error('launch expired or unknown, prepare again'), {}); } } });
  assert.equal((await failing.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L', signedTransaction: SIGNED })).code, 500); assert.equal((await failing.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L', signedTransaction: SIGNED })).code, 500, 'a failed submission does not leave the side locked');
});

test('routes: a server that cannot launch says so, after the wallet was checked', async () => {
  for (const [opts, words] of [[{ demo: true }, /demo/i], [{ readOnly: true }, /read-only/i], [{ configured: false }, /not configured/i]]) {
    _resetSideCaches(); const h = harness(opts);
    assert.equal((await h.call('POST', '/side/holdfast/launch', prepareBody({ creatorWallet: OTHER }))).code, 403, 'a stranger learns nothing about the server');
    const r = await h.call('POST', '/side/holdfast/launch', prepareBody()); assert.equal(r.code, 503); assert.match(r.body.error, words); assert.equal((await h.call('POST', '/side/holdfast/launch', { action: 'submit', launchId: 'L', signedTransaction: SIGNED })).code, 503);
    assert.equal(h.calls.prepare.length + h.calls.submit.length, 0);
  }
});

test('the demo: its own side, its Citadel coin standing in, the site before its launch on request', async () => {
  assert.ok(sidesNow({ demo: true, env: {} }).sides.has('holdfast')); assert.equal(sidesNow({ demo: false, env: {} }).sides.size, 0, 'a live server has no side until SOLANA_SIDES names one');
  assert.equal(sidesNow({ demo: true, env: { SOLANA_SIDES: `mine=${ADMIN}` } }).sides.has('holdfast'), false, "the operator's own list replaces the demo side");
  const lines = []; assert.deepEqual(announceSides({ demo: false, env: { SOLANA_SIDES: `holdfast=${ADMIN},broken` }, log: l => lines.push(l) }), { sides: 1, problems: 1 }); assert.equal(lines.length, 2); assert.ok(lines[0].includes(ADMIN)); assert.ok(lines[1].includes('broken'));
  _resetSideCaches(); const keep = { pool: 'DemoPoolKeep', mint: 'DemoMintKeep', symbol: 'KEEP', mode: 'citadel', creator: 'Crea', quoteTicker: 'SOL' }; const h = harness({ demo: true, env: {}, launches: [{ pool: 'a', mint: 'b', symbol: 'CAT', mode: 'holders' }, keep] });
  const live = await h.call('GET', '/side/holdfast'); assert.equal(live.body.demo, true); assert.equal(live.body.deployed, true); assert.equal(live.body.coin.symbol, 'KEEP');
  const pre = await h.call('GET', '/side/holdfast?pre=1'); assert.equal(pre.body.deployed, false); assert.equal(pre.body.coin, null);
  _resetSideCaches(); const liveServer = harness({ launches: [rec()] }); assert.equal((await liveServer.call('GET', '/side/holdfast?pre=1')).body.deployed, true, 'on a live server ?pre=1 means nothing');
  const all = demoLedger(keep, { bedrock: { lockedSol: 10 }, wall: { burned: 5e6, spentSol: 8, standingSol: 4, rungs: 24 }, farm: { fundedSol: 8 } }, 1_794_934_000);
  assert.deepEqual(all, demoLedger(keep, { bedrock: { lockedSol: 10 }, wall: { burned: 5e6, spentSol: 8, standingSol: 4, rungs: 24 }, farm: { fundedSol: 8 } }, 1_794_934_000), 'the same coin, the same history');
  assert.ok(all.every(r => r.at <= 1_794_934_000 && r.pool === keep.pool)); assert.ok(all.every((r, i) => i === 0 || all[i - 1].at >= r.at), 'newest first');
  const days = S.sideDays(all); assert.ok(days.length >= 20); const sum = k => days.reduce((a, d) => a + (d[k] || 0), 0); assert.ok(sum('bedrockSol') > 9 && sum('bedrockSol') <= 10.001, 'it ends near what the card says'); assert.ok(sum('burned') > 4.5e6 && sum('burned') <= 5e6 + 50);
  assert.doesNotThrow(() => demoLedger({}, null, 1_794_934_000)); assert.doesNotThrow(() => demoLedger(keep, {}, 0));
});

test('who signed: the payer of a transaction, when the signature on it is his', async () => {
  assert.equal(S.signedPayer(Buffer.from(txOf(ADMIN_KEY), 'base64')), ADMIN); assert.equal(S.signedPayer(Buffer.from(txOf(ADMIN_KEY, { versioned: true }), 'base64')), ADMIN); assert.equal(S.signedPayer(Buffer.from(txOf(OTHER_KEY), 'base64')), OTHER)
  assert.equal(S.signedPayer(Buffer.from(txOf(ADMIN_KEY, { signed: false }), 'base64')), '', 'a payer who has not signed'); assert.equal(S.signedPayer(Buffer.from(txOf(ADMIN_KEY, { signer: OTHER_KEY }), 'base64')), '', 'another wallet in his place')
  const bent = Buffer.from(txOf(ADMIN_KEY), 'base64'); bent[bent.length - 3] ^= 1; assert.equal(S.signedPayer(bent), '', 'a message changed after it was signed')
  for (const junk of [null, undefined, '', 'x', 5, {}, [], new Uint8Array(0), new Uint8Array(3), new Uint8Array(400), Uint8Array.of(255, 255, 255, 255), Buffer.from('BBBB', 'base64'), Buffer.from(txOf(ADMIN_KEY), 'base64').subarray(0, 120)]) assert.equal(S.signedPayer(junk), '')
  /* the real thing: transactions built and signed by @solana/web3.js, the way a wallet hands them back */
  const W = await import('@solana/web3.js'); const payer = W.Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => i + 1)); const blockhash = bs58.encode(new Uint8Array(32).fill(7)); const ix = W.SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: W.Keypair.generate().publicKey, lamports: 1 })
  const legacy = new W.Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash }).add(ix); assert.equal(S.signedPayer(legacy.serialize({ requireAllSignatures: false, verifySignatures: false })), '', 'built, not signed yet'); legacy.sign(payer); assert.equal(S.signedPayer(legacy.serialize()), payer.publicKey.toBase58())
  const v0 = new W.VersionedTransaction(new W.TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message()); assert.equal(S.signedPayer(v0.serialize()), ''); v0.sign([payer]); assert.equal(S.signedPayer(v0.serialize()), payer.publicKey.toBase58())
  /* a launch: the mint and Ember's launch signer have signed, the creator has not; then the creator signs */
  const mint = W.Keypair.generate(); const launch = new W.Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash }).add(W.SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint.publicKey, lamports: 1, space: 0, programId: W.SystemProgram.programId })); launch.partialSign(mint)
  assert.equal(S.signedPayer(launch.serialize({ requireAllSignatures: false, verifySignatures: false })), '', 'partly signed by the others is not signed by the payer'); launch.partialSign(payer); assert.equal(S.signedPayer(launch.serialize()), payer.publicKey.toBase58())
});

test('the wiring: the public launch route cannot claim a side, and the record carries the name', () => {
  const server = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8'); const dbc = readFileSync(new URL('../solana/dbc.mjs', import.meta.url), 'utf8');
  const at = server.indexOf("if (p === '/launch' && post)"); const route = server.slice(at, server.indexOf('\n', at));
  assert.ok(route.indexOf('delete body.side;') > 0 && route.indexOf('delete body.side;') < route.indexOf('m.prepareLaunch(body)'), 'the public route drops `side` before it prepares');
  assert.ok(server.includes("if (p === '/side' || p.startsWith('/side/'))"), 'the side routes are mounted'); assert.ok(server.indexOf("p.startsWith('/side/')") < server.indexOf('if (DEMO) { await handleDemo(req, res, p, url); return; }'), 'before the demo handler, so the demo answers them too');
  assert.ok(/side = '' \/\*[^*]*\*\/, name, symbol, uri/.test(dbc), 'prepareLaunch takes the side'); assert.ok(dbc.includes("const meta = { engine: 'dbc', ...(side ? { side: String(side).slice(0, 32) } : {})"), 'and writes it into the record');
  for (const f of ['../solana/side.mjs', '../solana/side-http.mjs', './side.test.mjs']) assert.equal(readFileSync(new URL(f, import.meta.url), 'utf8').includes(String.fromCharCode(0x2014)), false, `${f}: no em dash`);
});
