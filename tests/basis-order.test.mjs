// 📐 The guarded open, pinned: what is built, what it promises on chain, and every way it says no. Phoenix is the fixtures of
// tests/helpers/basis-fixtures.mjs; the SDK's builder, the transaction and its simulation are stand-ins that record what they were
// asked. No network, no RPC, no key.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../solana/basis.mjs';
import * as P from '../solana/phoenix-data.mjs';
import * as O from '../solana/basis-order.mjs';
import { handleBasis } from '../solana/basis-http.mjs';
import { JUPITER, NOW_S, WALLET, upstream, fetchOf, traderView } from './helpers/basis-fixtures.mjs';

const NEW = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T', COLD = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', BUSY = 'GZctHpWXmsZC1YHACTGGcHhYxjdRqQvTpYkb9LMvxDib', POOR = 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy', VIP = 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH';
const acct = w => `acct-${w}`;
function world(opts = {}) {
  const calls = [], built = []; let clock = NOW_S * 1000; const env = { EMBER_PERP_API: 'https://fixture.invalid', EMBER_BASIS_SWEEP: '0', ...(opts.env || {}) }; B._reset();
  const traders = { [acct(WALLET)]: traderView(), [acct(COLD)]: traderView({ active: false }), [acct(BUSY)]: traderView({ collateral: 9000, free: 6000, positions: [{ symbol: 'ETH', base: -3, entry: 3400, liq: 4100, d: 3 }, { symbol: 'SOL', base: 40, entry: 180, liq: 150 }] }), [acct(POOR)]: traderView({ collateral: 100 }), [acct(VIP)]: traderView({ mult: 0.8, positions: [{ symbol: 'ETH', base: 1, entry: 3400, liq: 2000, d: 3 }], collateral: 6000, free: 5000 }) };
  P._deps.fetch = fetchOf(upstream({ ...opts, traders, calls })); P._deps.now = () => clock; P._deps.sleep = async ms => { clock += ms; }; P._deps.env = () => env; B._deps.now = () => clock; B._deps.env = () => env; B._deps.sleep = async () => {}; B._deps.jupiter = async () => JUPITER.map(m => ({ ...m }));
  O._deps.env = () => env; O._deps.traderAddress = async w => acct(w); O._deps.usdcBalance = opts.usdc || (async w => (w === POOR ? 500 : 20_000));
  O._deps.build = opts.build || (async a => { built.push(a); return [{ fake: 'deposit+order' }]; }); O._deps.assemble = opts.assemble || (async a => ({ transactionBase64: 'AQAB-fixture-transaction', lastValidBlockHeight: 312_000_000, sim: { err: null, logs: [], units: 181_234 } }));
  return { calls, built };
}
const ASK = { market: 'SOL', side: 'long', usd: 10_000, leverage: 4, days: 7 };
const refused = async (args, opts) => { try { await O.prepareOpen(args, opts); } catch (e) { return e; } assert.fail('it was built'); };

test('the wallet\'s Phoenix account', async () => {
  world({ env: { EMBER_PERP_REFERRAL_CODE: 'EMBER-1' } }); const w = await O.walletView(WALLET); assert.deepEqual([w.exists, w.canOpen, w.collateralUsd, w.freeUsd, w.walletUsdc, w.feeMultiplier, w.account], [true, true, 5000, 5000, 20_000, 1, acct(WALLET)]); assert.deepEqual(w.positions, []); assert.equal(w.source.fixture, true);
  const none = await O.walletView(NEW); assert.equal(none.exists, false); assert.equal(none.canOpen, false); assert.match(none.note, /no Phoenix account yet\. Open one at phoenix\.trade \(invite code EMBER-1\)/); assert.equal(none.invite, 'EMBER-1');
  const cold = await O.walletView(COLD); assert.deepEqual([cold.exists, cold.canOpen, cold.canDeposit], [true, false, true]); assert.match(cold.note, /not switched this account on/);
  const busy = await O.walletView(BUSY); assert.deepEqual(busy.positions.map(p => [p.symbol, p.side, p.base, p.entry, p.liq, p.valueUsd]), [['ETH', 'short', 3, 3400, 4100, 10_200], ['SOL', 'long', 40, 180, 150, 7200]]); assert.equal(busy.freeUsd, 6000); assert.equal(busy.initialMarginUsd, 3000);
  assert.equal((await O.walletView(VIP)).feeMultiplier, 0.8); assert.equal((await O.walletView(WALLET, { demo: true })).walletUsdc, null, 'a demo server has no RPC to ask');
  world({ usdc: async () => { throw new Error('rpc down'); } }); assert.equal((await O.walletView(WALLET)).walletUsdc, null, 'an RPC that fails is an unknown balance, not a zero'); await assert.rejects(O.walletView('not-an-address'), e => e.statusCode === 400);
  world({ fail: { '/v1/view/trader/': { status: 500, body: { error: 'boom' } } } }); await assert.rejects(O.walletView(WALLET), e => e instanceof P.PhxError && e.status === 500, 'a venue that fails is not "no account"');
});

test('the guarded open: what is built, and the promise it carries', async () => {
  const w = world(); const r = await O.prepareOpen({ ...ASK, sender: WALLET });
  assert.equal(r.transactionBase64, 'AQAB-fixture-transaction'); assert.equal(r.versioned, true); assert.equal(r.venue, 'phoenix'); assert.deepEqual(r.market, { id: 'SOL', symbol: 'SOL', name: 'Solana' }); assert.deepEqual(r.simulated, { ok: true, units: 181_234 }); assert.equal(r.lastValidBlockHeight, 312_000_000);
  // What Phoenix's SDK was asked to build: 53.35 SOL as 5,335 lots, a limit of 18,763 ticks ($187.63), all of it or nothing, and no deposit: the account has $5,000 free and the position needs $2,500.
  assert.deepEqual(w.built, [{ authority: WALLET, symbol: 'SOL', taker: 'buy', lots: 5335, limitTicks: 18_763, minLots: 5335, depositMicros: 0n }]);
  assert.deepEqual(r.promise, { limitPrice: 187.63, limitTicks: 18_763, lots: 5335, minLots: 5335, maxEntryBps: 15, maxTouchPct: 5, days: 7 }, 'the promise names the limit the program will hold: 18,763 ticks of a cent'); assert.deepEqual(r.deposit, { usd: 0 }); assert.deepEqual(r.wallet, { account: acct(WALLET), exists: true, freeUsd: 5000, walletUsdc: 20_000, feeMultiplier: 1, shared: false });
  assert.equal(r.quote.ok, true); assert.equal(r.quote.entry.totalBps, 4.034); assert.match(r.note, /^The order fills at 187\.63 or better, in full or not at all: Phoenix's program holds both\.$/);
  // A position that needs more than the account has free: the rest is deposited from the wallet in the same transaction.
  const big = await O.prepareOpen({ ...ASK, usd: 30_000, sender: WALLET }); assert.deepEqual(big.deposit, { usd: 2500 }, '$7,500 of collateral, $5,000 free'); assert.equal(w.built.at(-1).depositMicros, 2_500_000_000n);
  const short = await O.prepareOpen({ ...ASK, side: 'short', leverage: 3, sender: WALLET }); assert.deepEqual([w.built.at(-1).taker, w.built.at(-1).limitTicks], ['sell', 18_721]);
  const part = await O.prepareOpen({ ...ASK, minFill: 90, sender: WALLET }); assert.equal(w.built.at(-1).minLots, 4802); assert.match(part.note, /at least 90% of it or not at all/);
  // An account with a lower fee: the limit is worked from the fee that will be charged, so more of the cap is left for price.
  const vip = await O.prepareOpen({ ...ASK, sender: VIP }); assert.equal(vip.wallet.feeMultiplier, 0.8); assert.equal(vip.quote.entry.feeBps, 2.8); assert.equal(vip.promise.limitTicks, Math.floor(187.42 * (1 + (15 - 2.8) / 1e4) * 100)); assert.equal(vip.wallet.shared, true); assert.match(vip.note, /This account holds other positions/);
  const demo = await O.prepareOpen({ ...ASK, sender: WALLET }, { demo: true }); assert.equal(demo.demo, true); assert.equal(demo.transactionBase64, undefined); assert.equal(demo.quote.ok, true); assert.equal(demo.promise.limitTicks, 18_763); assert.equal(w.built.length, 5, 'the demo builds nothing');
});

test('the guarded open says no, with every reason, and builds nothing', async () => {
  const w = world(); let e = await refused({ ...ASK, leverage: 20, cap: 3, sender: WALLET }); assert.equal(e.statusCode, 409); assert.equal(e.code, 'GUARD'); assert.deepEqual(e.reasons.map(x => x.code), ['entry', 'liq']); assert.equal(e.quote.ok, false); assert.equal(e.quote.order, undefined); assert.match(e.message, /^Not built\. /);
  e = await refused({ ...ASK, sender: NEW }); assert.equal(e.code, 'ACCOUNT'); assert.deepEqual(e.reasons.map(x => x.code), ['account']); assert.match(e.reasons[0].text, /no Phoenix account yet/);
  e = await refused({ ...ASK, sender: COLD }); assert.deepEqual(e.reasons.map(x => x.code), ['account']); assert.match(e.reasons[0].text, /not switched this account on/);
  e = await refused({ ...ASK, sender: BUSY }); assert.equal(e.code, 'ACCOUNT'); assert.deepEqual(e.reasons.map(x => x.code), ['position']); assert.match(e.reasons[0].text, /already holds a long of 40 SOL on Phoenix/); assert.equal((await O.prepareOpen({ ...ASK, market: 'BTC', sender: BUSY })).wallet.shared, true, 'another market is fine');
  e = await refused({ ...ASK, sender: POOR }); assert.deepEqual(e.reasons.map(x => x.code), ['funds']); assert.match(e.reasons[0].text, /needs \$2,500\.00 of collateral\. The Phoenix account has \$100\.00 free and the wallet holds \$500\.00 of USDC: \$1,900\.00 short\./);
  e = await refused({ ...ASK, leverage: 20, sender: NEW }); assert.equal(e.code, 'GUARD'); assert.deepEqual(e.reasons.map(x => x.code), ['liq', 'account'], 'the guard\'s reasons and the account\'s, together');
  assert.equal(w.built.length, 1, 'only the one order that passed was built'); await assert.rejects(O.prepareOpen({ ...ASK, sender: 'nope' }), x => x.statusCode === 400); await assert.rejects(O.prepareOpen({ ...ASK, usd: 'x', sender: WALLET }), x => x.statusCode === 400 && x.code === 'BAD_INPUT'); await assert.rejects(O.prepareOpen({ ...ASK, market: 'DOGE', sender: WALLET }), x => x.statusCode === 404);
  world({ usdc: async () => { throw new Error('rpc down'); } }); assert.equal((await O.prepareOpen({ ...ASK, usd: 30_000, sender: WALLET })).deposit.usd, 2500, 'an unknown wallet balance is left to the simulation');
  world({ assemble: async () => ({ transactionBase64: 'x', sim: { err: { InstructionError: [2, { Custom: 6021 }] }, logs: ['Program Phx invoke [1]', 'Program log: Error: fill would cross the price limit', 'Program Phx failed: custom program error: 0x1785'] } }) }); e = await refused({ ...ASK, sender: WALLET }); assert.equal(e.code, 'SIMULATION'); assert.match(e.reasons[0].text, /refused this order when it was simulated against the chain \(Program Phx failed: custom program error: 0x1785\)\. Nothing to sign\./);
  world({ build: async () => { throw new Error('market SOL not found at https://rpc.example/?api-key=SECRET'); } }); e = await refused({ ...ASK, sender: WALLET }); assert.equal(e.code, 'BUILD'); assert.match(e.reasons[0].text, /could not build this order: market SOL not found at \(an address\)/); assert.ok(!e.message.includes('SECRET'));
  world({ assemble: async () => { throw Object.assign(new Error('the transaction is 1400 bytes; Solana carries 1232'), { code: 'TOO_LARGE' }); } }); e = await refused({ ...ASK, usd: 30_000, sender: WALLET }); assert.deepEqual(e.reasons.map(x => x.code), ['funds']); assert.match(e.reasons[0].text, /deposit of \$2,500\.00 do not fit in one transaction/);
});

test('the routes: 409 with the reasons, the wallet, and a demo that builds nothing', async () => {
  world(); const hit = async (method, path, body, ctxMore = {}) => { const url = new URL(`http://x/api/solana${path}`); let out = null; const ctx = { json: (res, status, payload, headers = {}) => { out = { status, body: payload, headers }; }, readJson: async () => body || {}, rate: () => {}, demo: false, configured: true, readOnly: false, launches: () => [], ...ctxMore }; await handleBasis({ method }, {}, url.pathname.replace('/api/solana', ''), url, ctx); return out; };
  let r = await hit('POST', '/basis/open', { sender: WALLET, market: 'SOL', side: 'long', usd: 10_000, leverage: 4, days: 7, cap_bps: 15, risk_pct: 5 }); assert.equal(r.status, 200); assert.equal(r.body.transactionBase64, 'AQAB-fixture-transaction'); assert.equal(r.headers['cache-control'], 'no-store');
  r = await hit('POST', '/basis/open', { sender: WALLET, market: 'SOL', usd: 10_000, leverage: 20, cap_bps: 3 }); assert.equal(r.status, 409); assert.equal(r.body.code, 'GUARD'); assert.deepEqual(r.body.reasons.map(x => x.code), ['entry', 'liq']); assert.equal(r.body.quote.ok, false); assert.match(r.body.error, /^Not built\./);
  r = await hit('POST', '/basis/open', { sender: WALLET, market: 'SOL', usd: 10_000, leverage: 4 }, { demo: true }); assert.equal(r.body.demo, true); assert.equal(r.body.transactionBase64, undefined);
  r = await hit('POST', '/basis/open', { sender: WALLET, market: 'SOL', usd: 10_000, leverage: 4 }, { readOnly: true }); assert.equal(r.body.demo, true); assert.match(r.body.note, /builds no transaction/);
  r = await hit('POST', '/basis/open', { sender: 'x', market: 'SOL', usd: 10 }); assert.equal(r.status, 400); r = await hit('GET', `/basis/wallet/${WALLET}`); assert.equal(r.status, 200); assert.equal(r.body.freeUsd, 5000); r = await hit('GET', '/basis/wallet/zzz'); assert.equal(r.status, 400);
});
