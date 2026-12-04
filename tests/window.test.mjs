// 🪟 The Discount Window, offline. The desk under it is the fixture world of tests/helpers/parity-fixtures.mjs (NVDAx −10.75 bps,
// TSLAx +35, SPYx −40, ANT −8 and thin, SPLTx +12, QUIETx not buyable), Jupiter and the chain are fakes that charge a chosen number of
// basis points over the pool price, and the basket round is the real solana/basket.mjs with its own test dependencies. What is checked:
// the module only opens with its switch and a Coingecko key; a launch is stored as a Stock Basket that carries its window; the gate
// opens on the whole cost (premium and slice) and says why when it does not; a buy is held to the cap on the quote and on what Jupiter
// built, with the room under the cap as its slippage; and a round of a window coin spends only the open slices, never through the
// basket's own swap, leaves the rest in the pot and writes what happened.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'window-test-')); process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });
process.env.SOLANA_LAUNCHES_FILE = path.join(TMP, 'launches.json'); process.env.SOLANA_RPC_URL = 'https://x.invalid'; process.env.SOLANA_PLATFORM_KEYPAIR = ''; process.env.SOLANA_BASKET_BONUS_PCT = '0'; process.env.SOLANA_BASKET_ALLOWLIST = '*'; process.env.SOLANA_BASKET_DIR = path.join(TMP, 'basket'); process.env.DATA_DIR = TMP;
const CG = await import('../solana/coingecko.mjs'); const P = await import('../solana/parity.mjs'); const C = await import('../solana/parity-core.mjs'); const W = await import('../solana/window.mjs');
const { fakeFetch, upstream, mintAccount, KEY, MINTS, NOW, UNIVERSE, rawOf, USDC } = await import('./helpers/parity-fixtures.mjs');

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const uOf = mint => UNIVERSE.find(x => MINTS[x.sym] === mint); let clock = NOW * 1000; let n = 0; const MODULE_BOARD = W._deps.board; // the module's own way to the board, before the tests replace it
/** The desk on fixtures, and a Jupiter that fills `impactBps` over the pool price. `on`: the module's switch; `key`: a Coingecko key on the server. */
function world({ impactBps = 3, on = true, key = true, boardFails = false, payPrice = undefined, worstBps = null, env = {} } = {}) {
  CG.cgReset(); clock = NOW * 1000; const dir = path.join(TMP, `w${++n}`); const e = { ...(key ? { COINGECKO_API_KEY: KEY } : {}), PARITY_SAMPLE_SEC: '0', ...env };
  if (on) process.env.EMBER_WINDOW = '1'; else delete process.env.EMBER_WINDOW;
  const now = () => Math.floor(clock / 1000); const up = upstream({ now, basis: 'raw' });
  CG._deps.env = () => e; CG._deps.now = () => clock; CG._deps.sleep = async ms => { clock += ms; }; CG._deps.fetch = fakeFetch({ now, basis: 'raw' });
  P._deps.env = () => e; P._deps.now = () => clock; P._deps.dataDir = () => path.join(dir, 'parity');
  P._deps.fetchJson = async url => { const r = up(String(url)); if (r.status !== 200) throw new Error(`${new URL(url).host} answered ${r.status}`); return r.body; };
  P._deps.accounts = async mints => mints.map(m => (uOf(m) ? mintAccount(uOf(m)) : null)); P._reset();
  const sent = []; const built = []; const quoted = []; const balances = new Map(); let pending = null;
  const out = ({ outputMint, amountInRaw }) => BigInt(Math.floor(Number(amountInRaw) / 1e6 * 1.0001 / (rawOf(uOf(outputMint)) * (1 + impactBps / 1e4)) * 10 ** uOf(outputMint).decimals));
  W._deps.now = () => clock; W._deps.dir = () => path.join(dir, 'window');
  W._deps.board = async (need = null) => { if (boardFails) throw new Error('Coingecko answered 503 at https://pro-api.coingecko.com/api/v3/onchain'); return P.board({ need }); };
  W._deps.payPrice = async m => (payPrice === undefined ? P.payPriceUsd(m) : payPrice);
  W._deps.quote = async a => { quoted.push(a); const o = out(a); return { amountOutRaw: o.toString(), minimumAmountOutRaw: (o * BigInt(10_000 - a.slippageBps) / 10_000n).toString(), priceImpactPct: impactBps / 100 }; };
  W._deps.build = async a => { built.push(a); const o = out(a); const min = worstBps === null ? o * BigInt(10_000 - a.slippageBps) / 10_000n : o * BigInt(10_000 - worstBps) / 10_000n; pending = { mint: a.outputMint, out: o }; return { transaction: 'AQAB-fixture-transaction', amountOutRaw: o.toString(), minimumAmountOutRaw: min.toString(), slippageBps: a.slippageBps, priceImpactPct: impactBps / 100 }; };
  W._deps.send = async () => { const p = pending; pending = null; balances.set(p.mint, (balances.get(p.mint) || 0n) + p.out); sent.push(p.mint); return `SIG${sent.length}`; };
  return { sent, built, quoted, balances };
}
const assetsOf = (...syms) => syms.map(s => ({ mint: MINTS[s], ticker: s })); const { Keypair } = await import('@solana/web3.js'); const fresh = () => Keypair.generate().publicKey.toBase58();
const coin = (over = {}) => ({ pool: fresh(), mint: fresh(), symbol: 'PARV', mode: 'basket', quoteMint: USDC, quoteTicker: 'USDC', quoteDecimals: 6, basketAssets: [MINTS.NVDAx, MINTS.TSLAx, MINTS.SPYx], window: { capBps: 25, sessions: 'regular' }, ...over });

test('the module opens only with its switch and a Coingecko key, and says which is missing', () => {
  world({ on: false }); assert.deepEqual(W.windowReady(), { enabled: false, ready: false, why: 'The Discount Window is switched off on this server (EMBER_WINDOW).' });
  world({ on: true, key: false }); assert.deepEqual([W.windowReady().enabled, W.windowReady().ready], [true, false]); assert.match(W.windowReady().why, /needs a Coingecko API key/);
  world(); assert.deepEqual(W.windowReady(), { enabled: true, ready: true, why: '' });
});

test('the window of a launch: one of six caps and one of three session sets, nothing else', () => {
  assert.deepEqual(W.normalizeWindow({}), { window: { capBps: 25, sessions: 'regular' }, errors: [] });
  for (const c of [-50, -25, 0, 25, 50, 100]) assert.deepEqual(W.normalizeWindow({ windowCapBps: c }).window.capBps, c); assert.equal(W.normalizeWindow({ windowCapBps: '0' }).window.capBps, 0, 'par, sent as text');
  const bad = W.normalizeWindow({ windowCapBps: 300, windowSessions: 'weekends' }); assert.equal(bad.errors.length, 2); assert.match(bad.errors[0], /the cap is one of −50 bps, −25 bps, 0\.0 bps, \+25 bps, \+50 bps, \+1\.00%/); assert.match(bad.errors[1], /regular, extended, any/); assert.deepEqual(bad.window, { capBps: 25, sessions: 'regular' }, 'a refused value never widens the window');
  assert.deepEqual(W.normalizeWindow({ windowSessions: 'Extended' }).window.sessions, 'extended'); assert.deepEqual(W.WINDOW.sessions.any.length, 5);
  // a record edited by hand cannot open a wider window than the module offers
  assert.deepEqual(W.windowOf({ window: { capBps: 5000, sessions: 'any' } }), { capBps: 25, sessions: 'regular' }); assert.equal(W.windowOf({ mode: 'basket' }), null); assert.deepEqual(W.windowOf({ window: { capBps: -25, sessions: 'any' } }), { capBps: -25, sessions: 'any' });
});

test('a launch as `window` is stored as a Stock Basket that carries its window, takes the basket\'s share, and is refused while the module is closed', async () => {
  world(); const M = await import('../solana/modes.mjs'); const POL = await import('../solana/policy.mjs'); const PA = await import('../solana/partners.mjs');
  assert.equal(M.MODES.window.label, 'Discount Window'); assert.equal(M.MODES.window.alias, 'basket'); assert.equal(M.MODES.window.enabled, true); assert.equal(M.MODES.window.soon, false); assert.deepEqual([...M.MODES.window.caps], [-50, -25, 0, 25, 50, 100]); assert.deepEqual(M.MODES.window.quotes, ['SOL', 'USDC']);
  const cfg = M.normalizeMode({ mode: 'window', quoteMint: USDC, basketAssets: [MINTS.NVDAx, MINTS.SPYx], windowCapBps: 0, windowSessions: 'extended', creatorWallet: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' });
  assert.equal(cfg.mode, 'basket', 'every basket screen, script and keeper works on it'); assert.deepEqual(cfg.window, { capBps: 0, sessions: 'extended' }); assert.deepEqual(cfg.basketAssets, [MINTS.NVDAx, MINTS.SPYx]); assert.equal(cfg.holdersBps, 10_000); assert.deepEqual(cfg.errors.filter(e => /Discount Window/.test(e)), []);
  assert.equal(M.normalizeMode({ mode: 'basket', quoteMint: USDC, basketAssets: [MINTS.NVDAx] }).window, undefined, 'a plain basket carries none');
  assert.equal(POL.shareBpsFor({ mode: 'window' }), POL.shareBpsFor({ mode: 'basket' })); assert.ok(POL.ALL_MODES.includes('window')); assert.equal(PA.FAMILY_OF.window, 'trading');
  world({ on: false }); assert.equal(M.MODES.window.soon, true); assert.ok(M.normalizeMode({ mode: 'window', quoteMint: USDC, basketAssets: [MINTS.NVDAx] }).errors.some(e => /switched off on this server/.test(e)), 'no launch while the gate could not run');
  world({ key: false }); assert.ok(M.normalizeMode({ mode: 'window', quoteMint: USDC, basketAssets: [MINTS.NVDAx] }).errors.some(e => /needs a Coingecko API key/.test(e)));
});

test('a basket for the window holds only stocks the desk carries, and is refused when the desk cannot be read', async () => {
  world(); assert.deepEqual(await W.assertWindowAssets([MINTS.NVDAx, MINTS.SPYx, MINTS.NVDAx]), ['NVDAx', 'SPYx']);
  await assert.rejects(W.assertWindowAssets([MINTS.NVDAx, 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL']), /one asset is not on Parity's desk \(METvsv\).*no par to be bought under/); await assert.rejects(W.assertWindowAssets([]), /pick at least one tokenized stock/);
  world({ boardFails: true }); await assert.rejects(W.assertWindowAssets([MINTS.NVDAx]), e => /Parity cannot be read right now/.test(e.message) && !/https?:/.test(e.message), 'no address of an upstream in what a creator reads');
  // the same rule when a window coin's basket is changed later
  world(); const B = await import('../solana/basket.mjs'); const l = coin({ basketAssets: [MINTS.NVDAx] });
  const plan = await B.planBasketChange(l, [MINTS.NVDAx, 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL'], { probe: async () => ({ ok: true, impactPct: 0.1 }), transferable: async () => {} });
  assert.equal(plan.ok, false); assert.ok(plan.errors.some(e => /not on Parity's desk/.test(e)), plan.errors.join(' | '));
});

test('the gate: a stock is open when its premium and its slice together are within the cap, and every closed window says why', async () => {
  world(); const b = await P.board(); const at = Math.floor(clock / 1000);
  const p = W.planWindow(b.rows, b.session, { assets: assetsOf('NVDAx', 'TSLAx', 'SPYx', 'ANT', 'QUIETx'), potUsd: 500, capBps: 25, sessions: 'regular', at });
  assert.deepEqual([p.assets, p.open, p.closed, p.sliceUsd, p.spendUsd, p.carryUsd, p.session], [5, 2, 3, 100, 200, 300, 'regular']);
  const d = Object.fromEntries(p.decisions.map(x => [x.ticker, x])); assert.deepEqual([d.NVDAx.ok, d.SPYx.ok, d.ANT.ok, d.TSLAx.ok, d.QUIETx.ok], [true, true, false, false, false]);
  assert.deepEqual(d.TSLAx.codes, ['over-cap']); assert.match(d.TSLAx.why, /\+36 bps over the share \(\+35 now, 1 for the size\): the cap is \+25 bps/); assert.ok(d.QUIETx.codes.includes('no-trades') && d.QUIETx.codes.includes('no-depth'));
  // the whole cost is the premium and the slice together: NVDAx −10.75 and 0.60 for $100 into $1,660,000; SPYx −40 and half a basis point into $2,000,000
  near(d.NVDAx.effectiveBps, -10.15, 0.006); assert.deepEqual([d.NVDAx.reference.usd, d.NVDAx.underlying], [156.194, 'NVDA']); near(d.SPYx.effectiveBps, -39.5, 0.006); near(d.NVDAx.impactBps, 0.6, 0.006);
  // ANT trades 8 bps under its share, but its pools hold $12,000 on the paying side: a $100 slice moves it 83 bps, so the window is shut by the size, not by the price
  assert.deepEqual(d.ANT.codes, ['over-cap']); near(d.ANT.impactBps, 83.33, 0.01); near(d.ANT.premiumBps, -8, 1e-9); assert.match(d.ANT.why, /\+75 bps over the share \(−8 now, 83 for the size\): the cap is \+25 bps/);
  // the slice counts: a pot that is too large for a pool closes the window it would have opened
  const big = W.planWindow(b.rows, b.session, { assets: assetsOf('NVDAx'), potUsd: 80_000, capBps: 25, sessions: 'regular', at }); assert.equal(big.decisions[0].ok, false); assert.ok(big.decisions[0].codes.includes('over-cap')); near(big.decisions[0].impactBps, 80_000 / 1_660_000 * 1e4, 0.01);
  // a tighter cap, and a discount-only cap
  assert.deepEqual(W.planWindow(b.rows, b.session, { assets: assetsOf('NVDAx', 'SPYx', 'ANT'), potUsd: 300, capBps: -25, sessions: 'regular', at }).decisions.map(x => x.ok), [false, true, false], 'only SPYx is a quarter of a percent under its share'); assert.match(W.planWindow(b.rows, b.session, { assets: assetsOf('NVDAx'), potUsd: 100, capBps: -25, sessions: 'regular', at }).decisions[0].why, /^10 bps under the share \(−11 now, 1 for the size\): the cap asks for 25 bps under it or better\.$/);
  // a small enough slice opens ANT too: $10 moves it 8 bps, and −8 with 8 for the size is par
  const small = W.planWindow(b.rows, b.session, { assets: assetsOf('ANT'), potUsd: 10, capBps: 25, sessions: 'regular', at }).decisions[0]; assert.equal(small.ok, true); near(small.effectiveBps, 0.33, 0.01);
  // a token the desk does not carry has no par
  const off = W.planWindow(b.rows, b.session, { assets: [{ mint: 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL', ticker: 'MET' }], potUsd: 100, at }); assert.deepEqual(off.decisions[0].codes, ['not-on-desk']); assert.equal(off.carryUsd, 100);
  // the session: after the close the regular window is shut and the extended one is not
  clock += 2 * 3600 * 1000; P._reset(); CG.cgReset(); const late = await P.board(); assert.equal(late.session.id, 'post');
  assert.ok(W.planWindow(late.rows, late.session, { assets: assetsOf('SPYx'), potUsd: 100, capBps: 25, sessions: 'regular', at }).decisions[0].codes.includes('session'));
  assert.ok(!W.planWindow(late.rows, late.session, { assets: assetsOf('SPYx'), potUsd: 100, capBps: 25, sessions: 'extended', at }).decisions[0].codes.includes('session'));
});

test('a round counts every pool of its own basket before it judges, whatever the board has reached', async () => {
  // a server that just started, its census one token a board: the board alone has counted NVDAx only
  world({ env: { PARITY_CENSUS_STEP: '1' } }); const b = await P.board(); assert.deepEqual(b.rows.filter(r => r.liquidity.complete).map(r => r.symbol), ['NVDAx']);
  const r = await W.windowRound(coin({ window: { capBps: 50, sessions: 'regular' } }), assetsOf('NVDAx', 'TSLAx', 'SPYx'), { potUsd: 300, record: false });
  assert.deepEqual([...r.allow].sort(), [MINTS.NVDAx, MINTS.SPYx, MINTS.TSLAx].sort()); const t = r.rows.get(MINTS.TSLAx);
  assert.deepEqual([t.liquidity.complete, t.liquidity.pools, t.liquidity.buySideUsd], [true, 2, 1_100_000], 'the round was judged on both of TSLAx\'s pools'); near(t.liquidity.spreadBps, 10, 0.05); assert.ok([...r.rows.values()].every(x => x.liquidity.complete));
  // the module's own wiring does the same: its board is asked with the basket
  world({ env: { PARITY_CENSUS_STEP: '1' } }); const own = await MODULE_BOARD([MINTS.TSLAx, MINTS.SPYx]); assert.deepEqual(own.rows.filter(x => x.liquidity.complete).map(x => x.symbol), ['NVDAx', 'TSLAx', 'SPYx']);
});

test('a round never throws and never opens on a doubt: module off, no key, a desk that cannot be read', async () => {
  const lines = []; world({ on: false }); let r = await W.windowRound(coin(), assetsOf('NVDAx', 'SPYx'), { potUsd: 200, log: x => lines.push(x) });
  assert.equal(r.allow.size, 0); assert.deepEqual(r.plan.decisions.map(d => d.codes), [['module-off'], ['module-off']]); assert.equal(r.plan.carryUsd, 200); assert.match(r.plan.error, /switched off.*Nothing is bought without the gate/);
  world({ key: false }); r = await W.windowRound(coin(), assetsOf('NVDAx'), { potUsd: 100 }); assert.equal(r.allow.size, 0); assert.deepEqual(r.plan.decisions[0].codes, ['module-off']);
  world({ boardFails: true }); const l = coin(); r = await W.windowRound(l, assetsOf('NVDAx', 'SPYx'), { potUsd: 200, log: x => lines.push(x) });
  assert.equal(r.allow.size, 0); assert.deepEqual(r.plan.decisions.map(d => d.codes), [['desk-unreadable'], ['desk-unreadable']]); assert.ok(!/https?:/.test(r.plan.error), r.plan.error); assert.equal(r.rows.size, 0);
  const log = W.readWindowLog(l.pool); assert.equal(log.rounds.length, 1); assert.deepEqual(log.totals, { rounds: 1, bought: 0, waited: 2 }); assert.ok(lines.some(x => /🪟 PARV: NVDAx closed/.test(x)));
});

test('a buy is held to the cap twice: on Jupiter\'s quote, and on the worst the built swap could fill', async () => {
  const platform = Keypair.generate(); const args = (sym, capBps, over = {}) => ({ inputMint: USDC, inputDecimals: 6, outputMint: MINTS[sym], outputDecimals: uOf(MINTS[sym]).decimals, amountRaw: 100_000_000n, platform, capBps, ...over });
  // 3 bps over the pool: NVDAx fills at (1 − 10.7528 bps)(1 + 3 bps) − 1 = −7.756 bps; the room under +25 is 32 bps, so the swap asks for 32, not the 50 it wanted
  let w = world({ impactBps: 3 }); let b = await P.board(); const row = s => b.rows.find(r => r.symbol === s);
  assert.equal(await P.payPriceUsd(USDC), 1.0001, 'a dollar stablecoin is priced, not assumed');
  let r = await W.windowSwap({ ...args('NVDAx', 25), row: row('NVDAx') }); near(r.window.quoteBps, -7.756, 0.002); assert.equal(r.window.slippageBps, 32); assert.equal(w.built[0].slippageBps, 32); assert.ok(r.window.worstBps <= 25 + 1e-9, `worst ${r.window.worstBps}`); assert.equal(r.sig, 'SIG1'); assert.equal(r.spentRaw, 100_000_000n); assert.equal(r.leftRaw, 0n); near(r.window.paidUsd, 100.01, 1e-9); assert.equal(w.built[0].owner, platform.publicKey.toBase58());
  // a deep discount leaves more room than the swap wants: it keeps its own 50
  r = await W.windowSwap({ ...args('SPYx', 25), row: row('SPYx') }); assert.equal(r.window.slippageBps, 50); near(r.window.quoteBps, -37.01, 0.01);
  // 60 bps over the pool: the quote fills +49 against the share, over the cap. Nothing is built, nothing is signed
  w = world({ impactBps: 60 }); b = await P.board(); await assert.rejects(W.windowSwap({ ...args('NVDAx', 25), row: row('NVDAx') }), e => e.window?.code === 'over-cap' && /fills \+49 bps against the share: the cap is \+25 bps/.test(e.message)); assert.deepEqual([w.quoted.length, w.built.length, w.sent.length], [1, 0, 0]);
  // inside the cap but with no room for a swap to land: 2 bps of room under a −5 cap
  w = world({ impactBps: 3 }); b = await P.board(); await assert.rejects(W.windowSwap({ ...args('NVDAx', -5), row: row('NVDAx') }), e => e.window?.code === 'no-room' && /2 bps of room/.test(e.message)); assert.equal(w.sent.length, 0);
  // Jupiter builds something looser than it was asked for: refused on the worst it could fill, not signed
  w = world({ impactBps: 3, worstBps: 400 }); b = await P.board(); await assert.rejects(W.windowSwap({ ...args('NVDAx', 25), row: row('NVDAx') }), e => e.window?.code === 'over-cap' && /could fill .* at worst/.test(e.message)); assert.deepEqual([w.built.length, w.sent.length], [1, 0]);
  // the pot's token cannot be valued, or the row has no reference: no comparison, no buy
  w = world({ payPrice: null }); b = await P.board(); await assert.rejects(W.windowSwap({ ...args('NVDAx', 25), row: row('NVDAx') }), e => e.window?.code === 'no-value'); assert.equal(w.quoted.length, 0);
  w = world(); b = await P.board(); await assert.rejects(W.windowSwap({ ...args('NVDAx', 25), row: { ...row('NVDAx'), reference: null } }), e => e.window?.code === 'no-reference'); await assert.rejects(W.windowSwap({ ...args('NVDAx', 25, { amountRaw: 0n }), row: row('NVDAx') }), e => e.window?.code === 'no-size');
  // none of the refusals reads like a routing failure (the basket pauses an asset on those)
  for (const code of ['over-cap', 'no-room', 'no-value', 'no-reference']) assert.ok(!/not tradable|no route|TOKEN_NOT_TRADABLE|COULD_NOT_FIND_ANY_ROUTE|not found|price impact/i.test(`window closed at the quote (${code})`));
  assert.deepEqual(C.quoteGuard({ paidUsd: 100, tokens: 1, multiplier: 1, referenceUsd: 100, capBps: 25, wantSlippageBps: 50 }), { ok: true, code: '', text: '', fillBps: 0, roomBps: 24, slippageBps: 24 });
  assert.equal(C.quoteGuard({ paidUsd: 100, tokens: 0, multiplier: 1, referenceUsd: 100 }).code, 'no-quote');
});

test('a round of a window coin: open slices are bought through the guarded swap, closed ones stay in the pot, and the log says what each buy filled at', async () => {
  const w = world({ impactBps: 3 }); const B = await import('../solana/basket.mjs'); const { TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token');
  const platform = Keypair.generate(); const PK = platform.publicKey.toBase58(); const h1 = Keypair.generate().publicKey.toBase58(), h2 = Keypair.generate().publicKey.toBase58(); const notes = []; const paused = []; let basketSwaps = 0;
  const deps = { platform: () => platform, now: () => Math.floor(clock / 1000), holders: async () => [{ owner: h1, amount: 300_000n * 1_000_000n }, { owner: h2, amount: 100_000n * 1_000_000n }], excluded: async () => new Set([PK]), quotePrice: async () => 1, prices: async ms => new Map(ms.map(m => [m, rawOf(uOf(m))])),
    meta: async m => ({ mint: m, decimals: uOf(m).decimals, program: TOKEN_2022_PROGRAM_ID, programId: TOKEN_2022_PROGRAM_ID.toBase58(), ticker: uOf(m).sym }), transferable: async () => {}, probe: async () => ({ ok: true, impactPct: 0.1 }), markUntradable: m => paused.push(m), balanceOf: async m => w.balances.get(m) || 0n, obligations: async m => B.basketObligations().get(m) || 0n, solBalance: async () => 0n, recordBonus: () => {},
    swap: async () => { basketSwaps++; throw new Error('the basket\'s own swap (3% slippage, widened on a retry) is not a window coin\'s'); },
    accountInfos: async keys => keys.map(() => null), send: async () => { throw new Error('no push in this check'); }, sendRaw: async () => 'x', isBlocked: async () => false, blockhash: async () => ({ blockhash: (await import('bs58')).default.encode(Buffer.alloc(32, 7)), lastValidBlockHeight: 1 }), blockHeight: async () => 1, statuses: async sigs => sigs.map(() => null), recordPayout: row => notes.push(row), recordWalletPayouts: () => {}, recentTransfers: async () => [], walletHasSig: () => false };
  const l = coin(); const lines = []; const r = await B.runBasketRound(l, 300_000_000n, { deps, log: x => lines.push(x) });
  // $300 in three slices of $100: NVDAx (−10.75) and SPYx (−40) are open, TSLAx (+35) is over the +25 cap
  assert.equal(r.action, 'basket-round'); assert.equal(basketSwaps, 0); assert.deepEqual(w.sent, [MINTS.NVDAx, MINTS.SPYx]); assert.deepEqual(w.built.map(x => [x.amountInRaw, x.slippageBps]), [['100000000', 32], ['100000000', 50]]);
  assert.equal(r.spentRaw, 200_000_000n); assert.equal(r.leftRaw, 100_000_000n, 'TSLAx\'s slice stays in the pot'); assert.equal(r.buyable, 3); assert.equal(r.assets, 2); assert.deepEqual(r.failed.map(f => [f.ticker, f.error]), [['TSLAx', 'window closed (over-cap)']]); assert.deepEqual(paused, [], 'a closed window is not a routing failure: the stock is not paused');
  assert.ok(lines.some(x => /🪟 PARV: TSLAx closed · \+36 bps over the share \(\+35 now, 1 for the size\)/.test(x)) && lines.some(x => /🪟 PARV: NVDAx open at −10 bps \(cap \+25 bps\)/.test(x)), lines.join('\n'));
  const S = B.readBasketState(l.pool); assert.deepEqual(Object.keys(S.bought).sort(), [MINTS.NVDAx, MINTS.SPYx].sort()); assert.equal(S.rounds.at(-1).failed[0], 'TSLAx: window closed (over-cap)'); assert.match(notes.at(-1).note, /bought 2 of 3 assets \(3 routable\).*skipped TSLAx/);
  // the public log: the decision of every stock, and for the two that were bought, what the wallet really paid against the share
  const log = W.readWindowLog(l.pool); assert.deepEqual(log.totals, { rounds: 1, bought: 2, waited: 1 }); const round = log.rounds[0]; assert.deepEqual([round.open, round.closed, round.bought, round.missed, round.sliceUsd, round.capBps, round.spentUsd], [2, 1, 2, 0, 100, 25, 200.02]);
  const d = Object.fromEntries(round.decisions.map(x => [x.ticker, x])); assert.equal(d.TSLAx.fill, undefined); assert.deepEqual([d.NVDAx.fill.bought, d.NVDAx.fill.sig, d.NVDAx.fill.slippageBps, d.NVDAx.fill.paidUsd], [true, 'SIG1', 32, 100.01]); near(d.NVDAx.fill.realizedBps, -7.76, 0.011); near(d.SPYx.fill.realizedBps, -37.01, 0.011);
  assert.equal(d.NVDAx.fill.tokens, Number(w.balances.get(MINTS.NVDAx)) / 1e8, 'the fill is what arrived in the wallet'); const v = W.windowView(l); assert.deepEqual([v.capBps, v.capText, v.sessions, v.totals.bought, v.last.at], [25, '+25 bps', 'regular', 2, round.at]); assert.deepEqual(v.sessionIds, ['regular']);

  // the same pot when Jupiter's fill is 60 bps over the pools: the gate opens NVDAx and SPYx, the quote closes them again (+49 is over the cap, +20 leaves 4 bps of room). Nothing is signed, the whole pot is carried
  const w2 = world({ impactBps: 60 }); const l2 = coin(); const deps2 = { ...deps, balanceOf: async m => w2.balances.get(m) || 0n }; const r2 = await B.runBasketRound(l2, 300_000_000n, { deps: deps2, log: () => {} });
  assert.equal(r2.action, 'nothing-bought'); assert.equal(r2.spentRaw, 0n); assert.equal(r2.leftRaw, 300_000_000n); assert.deepEqual(w2.sent, []); assert.equal(basketSwaps, 0); assert.deepEqual(paused, []);
  const round2 = W.readWindowLog(l2.pool).rounds[0]; const d2 = Object.fromEntries(round2.decisions.map(x => [x.ticker, x])); assert.deepEqual([d2.NVDAx.ok, d2.NVDAx.fill.bought, d2.NVDAx.fill.code], [true, false, 'over-cap']); assert.deepEqual([d2.SPYx.fill.bought, d2.SPYx.fill.code], [false, 'no-room']); assert.deepEqual(W.readWindowLog(l2.pool).totals, { rounds: 1, bought: 0, waited: 3 });

  // the desk goes dark: the round buys nothing and says so
  const w3 = world({ boardFails: true }); const l3 = coin(); const r3 = await B.runBasketRound(l3, 300_000_000n, { deps: { ...deps, balanceOf: async m => w3.balances.get(m) || 0n }, log: () => {} });
  assert.equal(r3.action, 'nothing-bought'); assert.equal(r3.leftRaw, 300_000_000n); assert.deepEqual(w3.sent, []); assert.match(r3.reason, /window closed \(desk-unreadable\)/);

  // a Stock Basket without a window is untouched: its own swap, every routable asset, no gate and no log
  world(); const plain = coin({ window: undefined }); const swaps = []; const bal = new Map();
  const r4 = await B.runBasketRound(plain, 300_000_000n, { deps: { ...deps, balanceOf: async m => bal.get(m) || 0n, swap: async ({ outputMint, amountRaw, slippageBps }) => { swaps.push([uOf(outputMint).sym, slippageBps]); bal.set(outputMint, (bal.get(outputMint) || 0n) + 1_000_000n); return { sig: `S${swaps.length}`, spentRaw: BigInt(amountRaw), leftRaw: 0n }; } }, log: () => {} });
  assert.deepEqual(swaps, [['NVDAx', 300], ['TSLAx', 300], ['SPYx', 300]]); assert.equal(r4.spentRaw, 300_000_000n); assert.equal(W.readWindowLog(plain.pool).rounds.length, 0);
});

test('the log keeps the last rounds, settles a round once, and the coin\'s page reads it newest first', async () => {
  world(); const l = coin(); process.env.EMBER_WINDOW_LOG = '10'; const ats = [];
  for (let i = 0; i < 12; i++) { clock += 3600_000; P._reset(); CG.cgReset(); const r = await W.windowRound(l, assetsOf('SPYx'), { potUsd: 100 }); ats.push(r.plan.at); }
  delete process.env.EMBER_WINDOW_LOG; const log = W.readWindowLog(l.pool); assert.equal(log.rounds.length, 10, 'the oldest rounds fall off'); assert.equal(log.totals.rounds, 12, 'the totals do not');
  const fill = { mint: MINTS.SPYx, ok: true, sig: 'SIGX', gotRaw: '14500000', decimals: 8, paidUsd: 100.01, multiplier: 1.0105, referenceUsd: 680, quoteBps: -37, worstBps: 13, slippageBps: 50 };
  const first = W.settleWindowRound(l.pool, ats.at(-1), [fill]); near(first.decisions[0].fill.realizedBps, (100.01 / (0.145 * 1.0105) / 680 - 1) * 1e4, 0.01); assert.equal(first.bought, 1);
  W.settleWindowRound(l.pool, ats.at(-1), [fill]); assert.equal(W.readWindowLog(l.pool).totals.bought, 1, 'a fill is booked once'); assert.equal(W.settleWindowRound(l.pool, 12345, [fill]), null, 'a round that is not in the log');
  const v = W.windowView(l, { limit: 3 }); assert.equal(v.rounds.length, 3); assert.equal(v.rounds[0].at, ats.at(-1)); assert.equal(v.last.decisions[0].fill.sig, 'SIGX'); assert.equal(W.windowView({ pool: 'x', mode: 'basket' }), null, 'a coin without a window has no view');
});

test('a deployment that narrows its modules is asked about the window, not about the basket the coin is stored as', async () => {
  world(); const D = await import('../solana/dbc.mjs'); const W1 = '46j3F1npJhcKmmHiaFRUNQg246ubsshqqyvtPUTDj3HL'; const SOL = 'So11111111111111111111111111111111111111112'; const was = process.env.SOLANA_MODES_ALLOWED;
  const launch = (mode, over = {}) => D.prepareLaunch({ creatorWallet: W1, name: 'Par Value', symbol: 'PARV', quoteMint: SOL, mode, basketAssets: [MINTS.NVDAx], ...over });
  try {
    process.env.SOLANA_MODES_ALLOWED = 'holders,basket'; await assert.rejects(launch('window'), /^Error: module window is not offered here: pick one of holders, basket$/, 'a list that names the basket alone does not let a window through');
    process.env.SOLANA_MODES_ALLOWED = 'holders,window'; await assert.rejects(launch('window', { feeBps: 400 }), e => !/is not offered here/.test(e.message), 'a list that names the window lets it on to the next check'); await assert.rejects(launch('basket'), /^Error: module basket is not offered here: pick one of holders, window$/);
  } finally { if (was === undefined) delete process.env.SOLANA_MODES_ALLOWED; else process.env.SOLANA_MODES_ALLOWED = was; }
});
