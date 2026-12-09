// 🔔 Watch, offline: a watchlist belongs to the wallet that signed for it and to nobody else, a rule speaks when the market crosses it
// and not twice, a top holder selling is told apart from a pool moving, and a push that fails loses no alert. The market is
// tests/helpers/lens-fixtures.mjs (hand-written answers in Coingecko's shapes; nothing here is market data), the push service is a list,
// the disk is a variable and the clock is a number.
import test from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import * as CG from '../solana/coingecko.mjs';
import * as W from '../solana/watch.mjs';
import { fakeFetch, KEY, MINTS, POOLS, NOW, UNIVERSE, addr, pda } from './helpers/lens-fixtures.mjs';

const calls = []; const pushed = []; let clock = NOW; let disk = null; let writes = 0; let env = {}; let uni = [];
function setup({ e = {}, demo = false, sgt = false, tickets = null } = {}) {
  calls.length = 0; pushed.length = 0; clock = NOW; disk = null; writes = 0; env = { COINGECKO_API_KEY: KEY, COINGECKO_API_BASE: 'https://fixture.test/api/v3', ...e }; uni = UNIVERSE.map(u => ({ ...u, pools: u.pools.map(p => ({ ...p })) }));
  CG.cgReset(); CG._deps.env = () => env; CG._deps.now = () => clock * 1000; CG._deps.sleep = async () => {}; CG._deps.fetch = fakeFetch({ calls, universe: uni, now: () => clock });
  W.watchReset(); W.watchConfigure({ demo }); W._deps.env = () => env; W._deps.now = () => clock; W._deps.read = () => (disk ? JSON.parse(disk) : null); W._deps.write = s => { disk = JSON.stringify(s); writes++; }; W._deps.site = () => 'https://embercurve.fun'; W._deps.sgt = async () => sgt;
  W._deps.push = async messages => { pushed.push(...messages); return tickets ? tickets(messages) : messages.map(() => ({ status: 'ok', id: 't' })); };
}
const move = (id, { price, usd, holders }) => { const x = uni.find(u => u.id === id); if (price !== undefined) x.price = price; if (usd !== undefined) x.pools[0].usd = usd; if (holders !== undefined) x.holders = holders; };
/** A wallet that can really sign: its address and a function that signs a message as a wallet app would. */
const wallet = seed => { const kp = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(seed)); return { address: bs58.encode(kp.publicKey), sign: text => nacl.sign.detached(new Uint8Array(Buffer.from(text, 'utf8')), kp.secretKey) }; };
const signIn = w => { const c = W.challenge(w.address); return W.openSession({ wallet: w.address, message: c.message, signature: Buffer.from(w.sign(c.message)).toString('base64') }).session; };
const TOKEN = n => `ExponentPushToken[device${String(n).padStart(16, 'A')}]`;

test('signing in: the wallet signs this site\'s message for itself, once, and gets a session kept as a hash', () => {
  setup(); const a = wallet(1), b = wallet(2); const c = W.challenge(a.address);
  assert.equal(c.message, `embercurve.fun wants you to sign in with your Solana account:\n${a.address}\n\nSign in to Ember Watch to keep your watchlist and its alerts. This is free: it signs a message, sends nothing and moves nothing.\n\nURI: https://embercurve.fun\nVersion: 1\nChain ID: mainnet\nNonce: ${c.nonce}\nIssued At: 2026-12-04T20:00:00.000Z\nExpiration Time: 2026-12-04T20:05:00.000Z`);
  const sig = a.sign(c.message); const bad = (args, code, opts) => assert.throws(() => W.openSession(args, opts), e => e instanceof W.WatchError && e.statusCode === 401 && e.code === code, code);
  bad({ wallet: a.address, message: c.message, signature: Buffer.from(b.sign(c.message)).toString('base64') }, 'BAD_SIGNATURE'); bad({ wallet: a.address, message: c.message, signature: 'demo' }, 'BAD_SIGNATURE'); bad({ wallet: a.address, message: c.message, signature: '' }, 'BAD_SIGNATURE');
  bad({ wallet: b.address, message: c.message, signature: Buffer.from(b.sign(c.message)).toString('base64') }, 'STALE'); /* another wallet signing a's challenge: the nonce is not b's */
  const other = c.message.replace('embercurve.fun wants', 'evil.example wants'); bad({ wallet: a.address, message: other, signature: Buffer.from(a.sign(other)).toString('base64') }, 'WRONG_MESSAGE'); /* a true signature over another site's words opens nothing */
  const swapped = c.message.replace(`\n${a.address}\n`, `\n${b.address}\n`); bad({ wallet: a.address, message: swapped, signature: Buffer.from(a.sign(swapped)).toString('base64') }, 'WRONG_MESSAGE');
  const s = W.openSession({ wallet: a.address, message: c.message, signature: Buffer.from(sig).toString('base64') }); assert.equal(W.walletOf(s.session), a.address); assert.equal(s.expiresAt, NOW + 30 * 86_400); assert.ok(!disk.includes(s.session), 'the session itself is never written: its hash is');
  bad({ wallet: a.address, message: c.message, signature: Buffer.from(sig).toString('base64') }, 'STALE'); /* a challenge opens one session */
  // the signature in base58, and the message as bytes (a wallet that hands both back as it signed them)
  const c2 = W.challenge(a.address); const s2 = W.openSession({ wallet: a.address, messageBase64: Buffer.from(c2.message, 'utf8').toString('base64'), signature: bs58.encode(a.sign(c2.message)) }); assert.equal(W.walletOf(s2.session), a.address);
  const c3 = W.challenge(a.address); clock += 301; bad({ wallet: a.address, message: c3.message, signature: Buffer.from(a.sign(c3.message)).toString('base64') }, 'STALE'); /* five minutes to sign */
  assert.throws(() => W.walletOf('nope'), e => e.statusCode === 401 && e.code === 'SIGN_IN'); assert.throws(() => W.walletOf(''), e => e.code === 'SIGN_IN'); assert.throws(() => W.challenge('not-an-address'), /wallet: a Solana address/);
  clock += 30 * 86_400; assert.throws(() => W.walletOf(s.session), e => e.code === 'SIGN_IN', 'a session lasts thirty days'); clock = NOW;
  const mine = Array.from({ length: 8 }, () => signIn(a)); assert.throws(() => W.walletOf(mine[0]), e => e.code === 'SIGN_IN', 'a wallet keeps its six newest sessions'); assert.equal(W.walletOf(mine[7]), a.address); assert.equal(W.signOut(mine[7]).ok, true); assert.throws(() => W.walletOf(mine[7]));
});

test('a demo server asks for no signature, and writes nothing a live server could read', () => {
  setup({ demo: true }); const w = addr('demo-wallet'); const c = W.challenge(w); const s = W.openSession({ wallet: w, message: c.message, signature: 'demo' }, { demo: true }); assert.equal(W.walletOf(s.session), w); assert.equal(writes, 0); assert.equal(disk, null);
  const c2 = W.challenge(w); assert.throws(() => W.openSession({ wallet: w, message: c2.message, signature: 'demo' }, { demo: false }), e => e.code === 'BAD_SIGNATURE', 'the word opens nothing where it is not a demo');
  W.watchConfigure({ demo: false }); assert.throws(() => W.walletOf(s.session), e => e.code === 'SIGN_IN', 'and what the demo accepted is gone the moment it is not one');
});

test('the rules: percentages in their ranges, zero for off, the defaults when nothing is said', () => {
  assert.deepEqual(W.normalizeRules(), { up: 25, down: 15, liq: 25, holder: true }); assert.deepEqual(W.normalizeRules({ up: 0, down: '7.25', liq: null, holder: false }), { up: null, down: 7.3, liq: null, holder: false }); assert.deepEqual(W.normalizeRules({ down: 5 }, { up: 40, down: 10, liq: null, holder: false }), { up: 40, down: 5, liq: null, holder: false });
  for (const r of [{ up: 0.5 }, { up: 1001 }, { down: 96 }, { liq: 4 }, { liq: 'lots' }]) assert.throws(() => W.normalizeRules(r), /a percentage from/);
  assert.equal(W.isPushToken('ExponentPushToken[abcDEF123_-xyz0000]'), true); assert.equal(W.isPushToken('ExpoPushToken[abcDEF123_-xyz0000]'), true); for (const t of ['', 'abc', 'ExponentPushToken[]', 'ExponentPushToken[a b c d e f g h]', 'fcm:AAAA']) assert.equal(W.isPushToken(t), false);
});

test('one token against its rules: it speaks when the market crosses a line, moves its baseline there, and keeps quiet for fifteen minutes', () => {
  const item = { mint: MINTS.RUGGY, symbol: 'RUGGY', rules: { up: 20, down: 10, liq: 30, holder: true }, base: { priceUsd: 1, liquidityUsd: 100_000, at: NOW }, fired: {} };
  const quiet = W.judge(item, { priceUsd: 1.19, liquidityUsd: 71_000 }, NOW + 60); assert.deepEqual([quiet.alerts.length, quiet.item.base.priceUsd, quiet.item.last.priceUsd, quiet.item.last.at], [0, 1, 1.19, NOW + 60]);
  const up = W.judge(item, { priceUsd: 1.2, liquidityUsd: 100_000 }, NOW + 60); assert.deepEqual(up.alerts, [{ kind: 'up', title: 'RUGGY is up 20%', body: '$1 to $1.2 since your watch was set. Tap to read it again or trade.' }]); assert.deepEqual([up.item.base.priceUsd, up.item.base.at, up.item.fired.up], [1.2, NOW + 60, NOW + 60]); assert.equal(item.base.priceUsd, 1, 'the item handed in is not touched');
  const again = W.judge(up.item, { priceUsd: 1.5, liquidityUsd: 100_000 }, NOW + 120); assert.equal(again.alerts.length, 0, 'another 25% inside the quarter hour: quiet'); const later = W.judge(again.item, { priceUsd: 1.5, liquidityUsd: 100_000 }, NOW + 61 + 900); assert.equal(later.alerts[0].title, 'RUGGY is up 25%', 'and after it, measured from where the last alert left the baseline');
  const down = W.judge(item, { priceUsd: 0.0000081, liquidityUsd: 60_000 }, NOW + 60); assert.deepEqual(down.alerts.map(a => a.kind), ['down', 'liq']); assert.equal(down.alerts[0].body, '$1 to $0.0000081 since your watch was set. Tap to read it again or trade.'); assert.equal(down.alerts[1].title, 'RUGGY: liquidity down 40%'); assert.equal(down.alerts[1].body, '$100.0K to $60.0K in its pools. The way out is getting narrower.');
  assert.equal(W.judge({ ...item, rules: { up: null, down: null, liq: null, holder: false } }, { priceUsd: 9, liquidityUsd: 1 }, NOW).alerts.length, 0, 'a rule that is off never speaks');
  // what Coingecko did not send is not a zero: no liquidity figure is no liquidity alert, and the last known one is kept
  const blind = W.judge({ ...item, last: { priceUsd: 1, liquidityUsd: 100_000, at: NOW } }, { priceUsd: null, liquidityUsd: null }, NOW + 60); assert.deepEqual([blind.alerts.length, blind.item.last.priceUsd, blind.item.last.liquidityUsd], [0, 1, 100_000]);
  const first = W.judge({ ...item, base: { priceUsd: null, liquidityUsd: null, at: NOW } }, { priceUsd: 2, liquidityUsd: 500 }, NOW + 60); assert.deepEqual([first.alerts.length, first.item.base.priceUsd, first.item.base.liquidityUsd], [0, 2, 500], 'the first figures ever read are where it starts');
});

test('a top holder selling: a wallet that gave up a quarter of its stake and half a percent of the supply; never a pool, a program or a named address', () => {
  const pool = pda('pool'); const prev = [{ address: pool, pct: 30, label: '' }, { address: addr('a'), pct: 8, label: '' }, { address: addr('b'), pct: 6, label: '' }, { address: addr('cex'), pct: 5, label: 'Binance 2' }, { address: addr('c'), pct: 1.2, label: '' }, { address: addr('d'), pct: 1, label: '' }];
  const next = [{ address: pool, pct: 12, label: '' }, { address: addr('a'), pct: 5.9, label: '' }, { address: addr('cex'), pct: 1, label: 'Binance 2' }, { address: addr('c'), pct: 0.8, label: '' }, { address: addr('z'), pct: 0.7, label: '' }];
  assert.deepEqual(W.holderMoves(prev, next, { pools: [{ address: pool, dex: 'orca' }] }), [{ wallet: addr('a'), from: 8, to: 5.9, left: false }, { wallet: addr('b'), from: 6, to: 0.7, left: true }], 'a sold a quarter of its stake; b left the list, so it holds under the smallest share still on it; c gave up a third of its stake but under half a percent of the supply, and d is not known to have given up more; the pool and the exchange are nobody selling');
  assert.deepEqual(W.holderMoves(prev, next.map(h => (h.address === addr('a') ? { ...h, pct: 6.1 } : h)), { pools: [{ address: pool }] }).map(m => m.wallet), [addr('b')], '8 to 6.1 is under a quarter');
  assert.deepEqual(W.holderMoves(prev, prev), []); assert.deepEqual(W.holderMoves([], next), []); assert.deepEqual(W.holderMoves(prev, []), []);
});

test('following a token: the baseline is the market at that moment; a list holds eight, twenty-four for a Seeker Genesis Token', async () => {
  setup(); const a = wallet(3); signIn(a); const r = await W.addItem(a.address, MINTS.RUGGY, { up: 30 });
  assert.deepEqual([r.added, r.item.symbol, r.item.name, r.item.rules, r.item.base, r.item.ember], [true, 'RUGGY', 'Ruggy Dog', { up: 30, down: 15, liq: 25, holder: true }, { priceUsd: 0.00012, liquidityUsd: 48_000, at: NOW }, false]);
  const again = await W.addItem(a.address, MINTS.RUGGY, { up: 50 }); assert.deepEqual([again.added, again.item.rules.up], [false, 50], 'following it again changes its rules, not the count');
  await assert.rejects(W.addItem(a.address, addr('nobody')), e => e.code === 'NO_MARKET' && e.statusCode === 404); await assert.rejects(W.addItem(a.address, 'nope'), /mint: the token's address/);
  for (const id of ['SOLID', 'TRAP', 'FRESH', 'CURVY', 'BUSY', 'TWIN1', 'TWIN2']) await W.addItem(a.address, MINTS[id]); const v = await W.watchView(a.address); assert.deepEqual([v.items.length, v.limits.items, v.limits.genesis, v.limits.withGenesis], [8, 8, false, 24]);
  await assert.rejects(W.addItem(a.address, MINTS.ZERO, {}, { ember: async () => ({ coin: { mint: MINTS.ZERO, symbol: 'ZERO' } }) }), e => e.code === 'FULL' && e.statusCode === 409 && /24 for a wallet with a Seeker Genesis Token/.test(e.message));
  setup({ sgt: true }); const g = wallet(4); for (const id of Object.keys(MINTS).filter(k => k !== 'ZERO')) await W.addItem(g.address, MINTS[id]); assert.deepEqual([(await W.watchView(g.address)).limits.items, (await W.watchView(g.address)).limits.genesis], [24, true]);
  assert.equal(W.removeItem(g.address, MINTS.RUGGY).removed, 1); assert.equal(W.removeItem(g.address, MINTS.RUGGY).removed, 0); assert.throws(() => W.setRules(g.address, MINTS.RUGGY, {}), e => e.code === 'NOT_WATCHED');
  // an Ember coin Coingecko has not indexed: Ember's own price stands in, and with no key at all nothing else can be watched
  setup({ e: { COINGECKO_API_KEY: '' } }); const ember = async q => (q === 'DemoMintX' ? { coin: { mint: 'DemoMintX', symbol: 'NEWB', name: 'Newborn', image: '', priceUsd: 0.5, graduated: false, shieldNow: { active: true, feeBps: 3000 }, feePct: 2 } } : null);
  const e = await W.addItem(a.address, 'DemoMintX', {}, { ember }); assert.deepEqual([e.item.symbol, e.item.ember, e.item.base.priceUsd, e.item.base.liquidityUsd], ['NEWB', true, 0.5, null]); await assert.rejects(W.addItem(a.address, MINTS.RUGGY), /no Coingecko API key/);
});

test('a watch starts from the price of that moment, never from an answer kept from an earlier minute; and Coingecko not answering is not "no market"', async () => {
  // the client keeps a token's market for 45 seconds for a reading. A watch that started from that copy would count "down 15%" from a price the market has left
  setup(); const a = wallet(5), b = wallet(6), c = wallet(7); await CG.tokensMulti([MINTS.RUGGY]); assert.equal(calls.length, 1); move('RUGGY', { price: 0.00009, usd: [15_000, 15_000] });
  clock += 5; const soon = await W.addItem(a.address, MINTS.RUGGY); assert.deepEqual([soon.item.start.priceUsd, calls.length], [0.00012, 1], 'read five seconds ago: that is the moment');
  clock += 20; const later = await W.addItem(b.address, MINTS.RUGGY); assert.deepEqual([later.item.start.priceUsd, later.item.start.liquidityUsd, later.item.base.priceUsd, calls.length], [0.00009, 30_000, 0.00009, 2], 'read 25 seconds ago: asked again');
  // Coingecko fails: no baseline is made up from the copy in memory, and the refusal says what happened
  clock += 30; CG._deps.fetch = fakeFetch({ calls, universe: uni, now: () => clock, fail: p => (p.includes('/tokens/multi/') ? { status: 500, body: { error: 'upstream down' } } : null) });
  await assert.rejects(W.addItem(c.address, MINTS.RUGGY), e => e instanceof W.WatchError && e.code === 'NO_ANSWER' && e.statusCode === 503 && /did not answer just now/.test(e.message)); assert.equal((await W.watchView(c.address)).items.length, 0);
  assert.equal(calls.filter(x => x.path.includes('/tokens/multi/')).length, 4, 'one retry and no more: a wallet is waiting on this answer');
  // an Ember coin has Ember's own price to start from when Coingecko is silent
  const ember = async q => (q === MINTS.RUGGY ? { coin: { mint: MINTS.RUGGY, symbol: 'RUGGY', name: 'Ruggy Dog', priceUsd: 0.0001, graduated: false } } : null); const viaEmber = await W.addItem(c.address, MINTS.RUGGY, {}, { ember }); assert.deepEqual([viaEmber.item.ember, viaEmber.item.start.priceUsd, viaEmber.item.start.liquidityUsd], [true, 0.0001, null]);
});

test('a round: the market read once for every list, the alert raised, pushed to the wallet\'s devices and kept', async () => {
  setup(); const a = wallet(5), b = wallet(6); await W.addItem(a.address, MINTS.RUGGY, { up: 20, down: 10, liq: 30, holder: false }); await W.addItem(a.address, MINTS.SOLID, { holder: false }); await W.addItem(b.address, MINTS.RUGGY, { up: null, down: 50, liq: null, holder: false });
  W.addDevice(a.address, TOKEN(1), 'android'); W.addDevice(a.address, TOKEN(2), 'android'); calls.length = 0;
  clock += 60; const quiet = await W.tick(); assert.deepEqual([quiet.tokens, quiet.read, quiet.wallets, quiet.alerts, quiet.sent], [2, 2, 2, 0, 0]); assert.deepEqual(calls.map(c => c.path.includes('/tokens/multi/')), [true], 'two lists, two tokens, one request');
  move('RUGGY', { price: 0.0001, usd: [20_000, 20_000] }); clock += 60; const r = await W.tick(); assert.deepEqual([r.alerts, r.sent, r.failed], [1, 2, 0], 'a falls through its 10% line; b\'s is at 50%; the pools lost a sixth, under a\'s 30%');
  assert.deepEqual(pushed.map(m => [m.to, m.title, m.channelId, m.priority, m.sound, m.data]), [TOKEN(1), TOKEN(2)].map(t => [t, 'RUGGY is down 16.7%', 'alerts', 'high', 'default', { type: 'watch', kind: 'down', mint: MINTS.RUGGY, symbol: 'RUGGY', alert: 1 }]));
  const va = await W.watchView(a.address), vb = await W.watchView(b.address); assert.deepEqual([va.alerts.length, va.unseen, va.alerts[0].kind, va.push, va.devices, vb.alerts.length, vb.push], [1, 1, 'down', true, 2, 0, false]); assert.deepEqual([va.items[0].base.priceUsd, va.items[0].changePct, vb.items[0].base.priceUsd, vb.items[0].changePct], [0.0001, 0, 0.00012, -16.67]);
  assert.deepEqual([va.items[0].start.priceUsd, va.items[0].sincePct, va.items[0].start.at, vb.items[0].sincePct], [0.00012, -16.67, NOW, -16.67], 'where it stood when it was first followed does not move with the baseline');
  assert.equal(W.markSeen(a.address).unseen, 0); assert.ok(JSON.parse(disk).wallets[a.address].alerts.length === 1, 'the lists are on disk');
  // the market cannot be read: nothing is judged, nothing is lost, and the round says so
  const before = disk; CG.cgReset(); CG._deps.fetch = async () => { throw new Error('socket hang up'); }; clock += 60; const down = await W.tick(); assert.deepEqual([down.alerts, down.read], [0, 0]); assert.match(down.error, /did not answer/); assert.equal(disk, before);
  assert.deepEqual(await (async () => { setup(); return W.tick(); })(), { at: NOW, tokens: 0, wallets: 0, alerts: 0, sent: 0, failed: 0 }, 'no list: no request');
});

test('a push that fails loses no alert; a device Expo no longer knows is dropped; a wallet is pushed to forty times a day at most', async () => {
  setup({ tickets: m => m.map(x => (x.to === TOKEN(2) ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } : { status: 'ok' })) }); const a = wallet(7); await W.addItem(a.address, MINTS.RUGGY, { down: 5, holder: false }); W.addDevice(a.address, TOKEN(1)); W.addDevice(a.address, TOKEN(2));
  move('RUGGY', { price: 0.0001 }); clock += 60; const r = await W.tick(); assert.deepEqual([r.alerts, r.sent, r.failed, r.dropped], [1, 1, 1, 1]); assert.equal((await W.watchView(a.address)).devices, 1);
  setup(); W._deps.push = async () => { throw new Error('Expo is down'); }; const logs = []; await W.addItem(a.address, MINTS.RUGGY, { down: 5, holder: false }); W.addDevice(a.address, TOKEN(1)); move('RUGGY', { price: 0.0001 }); clock += 60; const f = await W.tick({ log: m => logs.push(m) });
  assert.deepEqual([f.alerts, f.sent, f.failed], [1, 0, 1]); assert.equal((await W.watchView(a.address)).alerts.length, 1, 'the alert is on the list whatever became of the push'); assert.match(logs[0], /push failed: Expo is down/);
  setup({ e: { WATCH_PUSH: '0' } }); await W.addItem(a.address, MINTS.RUGGY, { down: 5, holder: false }); W.addDevice(a.address, TOKEN(1)); move('RUGGY', { price: 0.0001 }); clock += 60; const off = await W.tick(); assert.deepEqual([off.alerts, off.sent, pushed.length, (await W.watchView(a.address)).push], [1, 0, 0, false]);
  // a device moves with its phone: registering it under another wallet takes it off the first
  setup(); const b = wallet(8); W.addDevice(a.address, TOKEN(1)); W.addDevice(b.address, TOKEN(1)); assert.deepEqual([(await W.watchView(a.address)).devices, (await W.watchView(b.address)).devices], [0, 1]); for (let i = 2; i < 8; i++) { clock += 1; W.addDevice(b.address, TOKEN(i)); } assert.equal((await W.watchView(b.address)).devices, 4, 'four devices a wallet, the newest kept');
  assert.throws(() => W.addDevice(a.address, 'nope'), /an Expo push token/); assert.equal(W.removeDevice(b.address, TOKEN(7)).devices, 3);
  // forty pushes a day: the forty-first alert is kept and not pushed
  setup(); clock = NOW + 4 * 3600 + 1; /* a minute past midnight UTC: forty-two alerts, a quarter of an hour apart, all inside one day */ await W.addItem(a.address, MINTS.RUGGY, { up: 1, down: null, liq: null, holder: false }); W.addDevice(a.address, TOKEN(1)); let px = 0.00012; for (let i = 0; i < 42; i++) { px *= 1.02; move('RUGGY', { price: px }); clock += 901; await W.tick(); }
  assert.equal(pushed.length, 40); assert.equal((await W.watchView(a.address)).alerts.length, 30, 'the app shows the thirty newest'); assert.equal(JSON.parse(disk).wallets[a.address].alerts.length, 42);
});

test('a top holder selling raises one alert on every list that asked for it, and is read at most every five minutes', async () => {
  setup(); const a = wallet(9), b = wallet(10); await W.addItem(a.address, MINTS.RUGGY, { up: null, down: null, liq: null, holder: true }); await W.addItem(b.address, MINTS.RUGGY, { up: null, down: null, liq: null, holder: false }); calls.length = 0;
  clock += 60; const r1 = await W.tick(); assert.deepEqual([r1.holdersRead, r1.alerts], [1, 0], 'the first read of the holders is the baseline'); clock += 60; const r2 = await W.tick(); assert.equal(r2.holdersRead, 0, 'not again inside five minutes');
  const rows = uni.find(u => u.id === 'RUGGY').holders.map(h => (h.address === addr('RUGGY-b1') ? { ...h, pct: 2.1 } : h.address === POOLS['RUGGY-pool'] ? { ...h, pct: 3 } : h)); move('RUGGY', { holders: rows });
  clock += 300; const r3 = await W.tick(); assert.deepEqual([r3.holdersRead, r3.alerts], [1, 1]); const va = await W.watchView(a.address); assert.deepEqual([va.alerts[0].kind, va.alerts[0].title], ['holder', 'RUGGY: a top holder is selling']); assert.equal(va.alerts[0].body, `Wallet ${addr('RUGGY-b1').slice(0, 4)}…${addr('RUGGY-b1').slice(-4)} went from 7.5% to 2.1% of the supply.`);
  assert.equal((await W.watchView(b.address)).alerts.length, 0, 'the list that did not ask hears nothing'); assert.equal(calls.filter(c => c.path.endsWith('/top_holders')).length, 2);
});

test('an Ember coin adds what Ember knows: it graduated, its Sniper Shield ended', async () => {
  setup(); const a = wallet(11); let coin = { mint: MINTS.ZERO, symbol: 'ZERO', name: 'Zero Hour', image: '', priceUsd: 0.0000146, graduated: false, shieldNow: { active: true, feeBps: 3000 }, feePct: 2 }; const ember = async q => (q === MINTS.ZERO ? { coin } : null);
  await W.addItem(a.address, MINTS.ZERO, { up: null, down: null, liq: null, holder: false }, { ember }); clock += 60; assert.equal((await W.tick({ ember })).alerts, 0);
  coin = { ...coin, shieldNow: { active: false, feeBps: 200 } }; clock += 60; assert.equal((await W.tick({ ember })).alerts, 1); coin = { ...coin, graduated: true }; clock += 60; assert.equal((await W.tick({ ember })).alerts, 1); clock += 60; assert.equal((await W.tick({ ember })).alerts, 0, 'each is said once');
  assert.deepEqual((await W.watchView(a.address)).alerts.map(x => [x.kind, x.title, x.body]), [['graduated', 'ZERO graduated', 'It left Ember\'s curve and trades in a Meteora pool now.'], ['shield', 'ZERO: the Sniper Shield is over', 'A buy pays the coin\'s normal 2% fee from now on.']]);
});

test('a test alert shows what one looks like; the status names no wallet and no device', async () => {
  setup(); const a = wallet(12); W.addDevice(a.address, TOKEN(1)); const t = await W.testAlert(a.address); assert.deepEqual([t.alert.kind, t.sent, t.devices, pushed[0].title], ['test', 1, 1, 'This is an Ember Watch alert']); await assert.rejects(W.testAlert(a.address), e => e.statusCode === 429);
  await W.addItem(a.address, MINTS.RUGGY); clock += 31; assert.match((await W.testAlert(a.address)).alert.body, /opens RUGGY with the trade one tap away/);
  const st = W.watchStatus(); assert.deepEqual([st.on, st.push, st.everyS, st.lists, st.tokens, st.devices], [true, true, 60, 1, 1, 1]); assert.ok(!JSON.stringify(st).includes(a.address) && !JSON.stringify(st).includes('PushToken'));
  setup({ e: { SOLANA_WATCH: '0', WATCH_EVERY_S: '5' } }); assert.deepEqual([W.watchOn(), W.watchStatus().everyS, W.startWatchLoop()], [false, 20, false], 'off is off, and a round is never more often than every twenty seconds');
});
