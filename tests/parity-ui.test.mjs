// ⚖️ The arithmetic the Parity page does itself (src/lib/parity.ts), without a browser: words for a gap, where a gauge's bar ends, how
// the rail lays a board out around par without two dots on top of each other, the board's filters and orders, and the two little
// charts. Run with `node --experimental-strip-types --test` (npm run test:parity).
import test from 'node:test';
import assert from 'node:assert/strict';
import { bpsText, sideOf, gaugeOf, railLayout, spanText, usdShort, usdRound, priceText, issuersOf, filterRows, gapPath, closePath, windowText, moveText, moveSide, moversPick, categoryText, signedUsd, valueText, qtyText, walletIn, base58Bytes, isEvmAddress, MOVERS_WINDOW_LABEL, FLAG_LABEL, POOL_OUT_LABEL, SESSION_LABEL, LEVEL_LABEL } from '../src/lib/parity.ts';

const row = (symbol, premiumBps, buySideUsd, over = {}) => ({ mint: `${symbol}Mint`, symbol, name: `${symbol} token`, icon: '', issuer: 'xStocks', underlying: symbol.replace(/x$/, ''), underlyingName: `${symbol} Inc`, kind: 'stock', decimals: 8, rwaId: '', price: { rawUsd: 100, shareUsd: 100, basis: 'raw', at: 1 }, multiplier: { value: 1, known: true, source: 'chain', pending: null }, reference: { usd: 100, source: 'x', at: 1, ageS: 5, confBps: null, check: null }, premiumBps, level: 'ok', flags: [], liquidity: { reserveUsd: buySideUsd * 2, buySideUsd, sellSideUsd: buySideUsd, pools: 1, exact: true, feeBps: 4, buy50Usd: buySideUsd / 200, sell50Usd: buySideUsd / 200, spreadBps: 0 }, topPool: null, volume24hUsd: buySideUsd, lastTradeAt: 1, quietS: 5, ...over });

test('a gap in words: basis points under one percent, percent over it, a real minus sign, a dash for unknown', () => {
  assert.deepEqual([bpsText(-10.7528), bpsText(35), bpsText(4.25), bpsText(0), bpsText(120), bpsText(-250), bpsText(null), bpsText(NaN), bpsText(undefined)], ['−11 bps', '+35 bps', '+4.3 bps', '0.0 bps', '+1.20%', '−2.50%', '–', '–', '–']);
  assert.deepEqual([sideOf(-3), sideOf(3), sideOf(0.05), sideOf(-0.05), sideOf(null)], ['under', 'over', 'par', 'par', 'none']);
});

test('a gauge reaches from par to the gap, and says when the gap is off its axis', () => {
  assert.deepEqual(gaugeOf(-50, 100), { side: 'under', reach: 0.5, clipped: false }); assert.deepEqual(gaugeOf(250, 100), { side: 'over', reach: 1, clipped: true }); assert.deepEqual(gaugeOf(0, 100), { side: 'par', reach: 0, clipped: false }); assert.deepEqual(gaugeOf(null), { side: 'none', reach: 0, clipped: false });
});

test('the rail: every priced token once, left of the centre when cheaper than its share, deeper pools larger, no two dots overlapping', () => {
  const rows = [row('NVDAx', -11, 1_660_000), row('TSLAx', 35, 1_100_000), row('SPYx', -40, 2_000_000), row('AAAx', -11.2, 900_000), row('BBBx', -10.8, 800_000), row('CCCx', -11.1, 700_000), row('FARx', 900, 50_000), row('DEEPx', -700, 60_000), row('NONEx', null, 10)];
  const L = railLayout(rows, { width: 800, span: 100 }); assert.equal(L.dots.length, 8, 'a token without a gap is not drawn'); assert.deepEqual([L.clippedOver, L.clippedUnder], [1, 1]);
  const d = Object.fromEntries(L.dots.map(x => [x.symbol, x])); assert.ok(d.SPYx.x < d.NVDAx.x && d.NVDAx.x < 400 && d.TSLAx.x > 400, 'left is cheaper than the share'); assert.equal(d.FARx.x, 800 - 14, 'a gap beyond the axis is pinned at its edge'); assert.equal(d.FARx.clipped, true); assert.equal(d.DEEPx.x, 14);
  assert.ok(d.SPYx.r > d.NVDAx.r && d.NVDAx.r > d.FARx.r, 'the deepest pool draws the largest dot'); assert.equal(d.SPYx.y, 0, 'the deepest sit on the axis');
  for (const a of L.dots) for (const c of L.dots) if (a !== c) assert.ok(Math.hypot(a.x - c.x, a.y - c.y) >= a.r + c.r + 1.4, `${a.symbol} and ${c.symbol} overlap`);
  assert.ok(L.up > 0 && L.down > 0, 'the crowd around −11 is stacked above and below the axis'); assert.deepEqual(railLayout([], { width: 800 }).dots, []);
});

test('ages, dollars and prices as the tables print them', () => {
  assert.deepEqual([spanText(36), spanText(240), spanText(7200), spanText(259_200), spanText(-1), spanText(null)], ['36 s', '4 min', '2 h', '3 d', '–', '–']);
  assert.deepEqual([usdShort(8300), usdShort(1_660_000), usdShort(18_128_783), usdShort(940), usdShort(12.5), usdShort(2.5e9), usdShort(-4200), usdShort(null)], ['$8.3K', '$1.66M', '$18.1M', '$940', '$12.50', '$2.50B', '−$4.2K', '–']);
  assert.deepEqual([priceText(156.026), priceText(0), priceText(0.04213), priceText(-12.5), priceText(1234.5), priceText(undefined)], ['$156.03', '$0.00', '$0.04213', '−$12.50', '$1,234.50', '–']);
  // a pool whose last trade nobody timed is placed by the shortest window that holds a trade: the six windows Coingecko counts
  assert.deepEqual([300, 900, 1800, 3600, 21_600, 86_400].map(windowText), ['5 min', '15 min', '30 min', '1 h', '6 h', '24 h']);
});

test('the board as the visitor asks to see it: search, issuer, buyable only, and six orders with unknown gaps last', () => {
  const rows = [row('NVDAx', -11, 1_660_000), row('TSLAx', 35, 1_100_000, { issuer: 'Ondo' }), row('SPYx', -40, 2_000_000), row('QUIETx', 90, 0, { level: 'avoid', volume24hUsd: 0 }), row('NONEx', null, 5, { volume24hUsd: 1 })];
  const f = (over = {}) => filterRows(rows, { q: '', issuer: '', buyable: false, sort: 'volume', ...over }).map(r => r.symbol);
  assert.deepEqual(f(), ['SPYx', 'NVDAx', 'TSLAx', 'NONEx', 'QUIETx']); assert.deepEqual(f({ sort: 'discount' }), ['SPYx', 'NVDAx', 'TSLAx', 'QUIETx', 'NONEx']); assert.deepEqual(f({ sort: 'premium' }), ['QUIETx', 'TSLAx', 'NVDAx', 'SPYx', 'NONEx']);
  assert.deepEqual(f({ sort: 'gap' }), ['QUIETx', 'SPYx', 'TSLAx', 'NVDAx', 'NONEx']); assert.deepEqual(f({ sort: 'depth' }).slice(0, 2), ['SPYx', 'NVDAx']); assert.deepEqual(f({ sort: 'name' }), ['NONEx', 'NVDAx', 'QUIETx', 'SPYx', 'TSLAx']);
  assert.deepEqual(f({ buyable: true }), ['SPYx', 'NVDAx', 'TSLAx', 'NONEx']); assert.deepEqual(f({ issuer: 'Ondo' }), ['TSLAx']); assert.deepEqual(f({ q: 'tsla' }), ['TSLAx']); assert.deepEqual(f({ q: 'NVDAxMint' }), ['NVDAx'], 'a mint address finds its token'); assert.deepEqual(f({ q: 'zzz' }), []);
  assert.deepEqual(issuersOf(rows), ['xStocks', 'Ondo'], 'the most common issuer first'); assert.equal(rows[0].symbol, 'NVDAx', 'the caller\'s list is not reordered');
});

test('the history of a gap is drawn around par on a scale that a quiet day cannot blow up, and the candles\' closes fit their box', () => {
  const g = gapPath([[100, -10, 0, 0], [200, 5, 0, 0], [300, -20, 0, 0]], 300, 100); assert.equal(g.zeroY, 50); assert.ok(Math.abs(g.span - 27.5) < 1e-9, 'at least ±25 bps, with a tenth of headroom'); assert.ok(g.d.startsWith('M0.0,') && g.d.includes('L150.0,') && g.d.includes('L300.0,')); assert.deepEqual([g.from, g.to], [100, 300]);
  assert.ok(Math.abs(gapPath([[100, 400, 0, 0], [200, -100, 0, 0]], 300, 100).span - 440) < 1e-9, 'a wide day sets its own scale'); assert.equal(gapPath([[100, 1, 0, 0]], 300, 100), null, 'one sample is not a line'); assert.equal(gapPath([[100, 1, 0, 0], [100, 2, 0, 0]], 300, 100), null);
  const c = closePath([{ t: 1, c: 100 }, { t: 2, c: null }, { t: 3, c: 110 }], 200, 80); assert.ok(c.lo < 100 && c.hi > 110); assert.ok(c.d.startsWith('M0.0,') && c.d.endsWith(`L200.0,${(80 - (110 - c.lo) / (c.hi - c.lo) * 80).toFixed(1)}`)); assert.equal(closePath([{ t: 1, c: 5 }], 200, 80), null);
  const flat = closePath([{ t: 1, c: 100 }, { t: 2, c: 100 }], 200, 80); assert.ok(flat.hi > flat.lo, 'a flat hour still has a box');
});

test('every code the server can send has a short name on the page', () => {
  for (const code of ['no-price', 'no-reference', 'stale-reference', 'reference-disagree', 'market-closed', 'off-hours', 'multiplier-unknown', 'multiplier-pending', 'multiplier-mismatch', 'no-depth', 'too-thin', 'thin', 'depth-estimated', 'depth-partial', 'no-trades', 'quiet', 'pools-disagree', 'pools-apart', 'price-pool', 'anomaly', 'stale-data', 'session', 'impact', 'spread', 'over-cap', 'no-premium', 'unknown', 'not-on-desk', 'no-room', 'no-quote', 'no-value', 'no-decimals', 'module-off', 'desk-unreadable', 'swap', 'no-size']) assert.ok(FLAG_LABEL[code], code);
  for (const why of ['quote', 'idle', 'small']) assert.match(POOL_OUT_LABEL[why], /^not counted: /, why); // every reason the server gives for leaving a pool out
  assert.deepEqual(Object.keys(SESSION_LABEL).sort(), ['closed', 'overnight', 'post', 'pre', 'regular']); assert.deepEqual(Object.keys(LEVEL_LABEL).sort(), ['avoid', 'caution', 'ok']);
});

test('the movers: a move in words, which way it went, and a choice the server does not offer falls back to a day and $10,000', () => {
  assert.deepEqual([moveText(2.4), moveText(-3.8), moveText(0.05), moveText(0), moveText(12.54), moveText(-41.26), moveText(140.4), moveText(-100), moveText(null), moveText(undefined), moveText(NaN)], ['+2.40%', '−3.80%', '+0.05%', '0.00%', '+12.5%', '−41.3%', '+140%', '−100%', '–', '–', '–']);
  assert.deepEqual([moveSide(2.4), moveSide(-0.01), moveSide(0.004), moveSide(-0.004), moveSide(0), moveSide(null)], ['up', 'down', 'flat', 'flat', 'flat', 'none'], 'what prints as 0.00% is flat, whatever its sign');
  assert.deepEqual(Object.keys(MOVERS_WINDOW_LABEL), ['1h', '24h', '7d', '14d', '30d']); assert.ok(Object.values(MOVERS_WINDOW_LABEL).every(v => /^\d+ (hour|hours|days)$/.test(v)));
  const offer = { windows: ['1h', '24h', '7d', '30d'], volumes: [0, 10_000, 100_000, 1_000_000], categories: ['tokenized-stock', 'xstocks-ecosystem'] };
  assert.deepEqual(moversPick({ window: '7d', minVolume: 100_000, category: 'xstocks-ecosystem' }, offer), { window: '7d', minVolume: 100_000, category: 'xstocks-ecosystem' });
  assert.deepEqual(moversPick({ window: '2d', minVolume: 5, category: 'memes' }, offer), { window: '24h', minVolume: 10_000, category: 'tokenized-stock' }); assert.deepEqual(moversPick(null, offer), { window: '24h', minVolume: 10_000, category: 'tokenized-stock' });
  assert.deepEqual(moversPick({ window: '24h', minVolume: 0 }, offer).minVolume, 0, 'no floor is a choice, not a missing one'); assert.deepEqual(moversPick({}, { windows: ['7d'], volumes: [500], categories: [] }), { window: '7d', minVolume: 500, category: '' });
  assert.deepEqual([usdRound(10_000), usdRound(100_000), usdRound(1_000_000), usdRound(2_500_000), usdRound(0), usdRound(750), usdRound(3e9), usdRound(null)], ['$10K', '$100K', '$1M', '$2.5M', '$0', '$750', '$3B', '–'], 'a floor reads as a round amount');
  assert.deepEqual([categoryText('xstocks-ecosystem'), categoryText('tokenized-stock'), categoryText(''), categoryText('a_b')], ['Xstocks ecosystem', 'Tokenized stock', '', 'A b']);
});

test('a wallet: the address in whatever was pasted, and its figures as the tables print them', () => {
  const A = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', B = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  // an address, an address with spaces around it, a link to a wallet's page, a Solana Pay request: the address; where a link names two, the last
  assert.deepEqual([A, `  ${A}  `, `https://solscan.io/account/${A}`, `https://solscan.io/account/${A}?cluster=mainnet#transfers`, `https://example.com/t/${B}/holder/${A}`, `solana:${A}?amount=1`].map(walletIn), [A, A, A, A, A, A]);
  assert.deepEqual(['not a wallet', '', null, undefined, 'https://solscan.io/account/', `${A}x`, `${A.slice(0, 20)} ${A.slice(20)}`, 'Wallet0'.padEnd(44, '1')].map(walletIn), ['', '', '', '', '', '', '', ''], 'nothing is guessed out of a string that holds no address');
  // base58 of the right length is not yet an address: it has to be the 32 bytes of a key. An Ethereum address with no 0 in it is 41 base58 characters
  assert.deepEqual([`0x${'a'.repeat(40)}`, `x${'a'.repeat(40)}`, 'z'.repeat(44), 'z'.repeat(32), 'JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFH'].map(walletIn), ['', '', '', '', '']); assert.equal(walletIn(`https://x.test/${A}/${'z'.repeat(44)}`), A, 'and a string that is none does not hide the one beside it');
  assert.deepEqual([A, '11111111111111111111111111111111', 'JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG', 'JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFH', `x${'a'.repeat(40)}`, '0x12', '', '2'].map(base58Bytes), [32, 32, 32, 33, 31, -1, 0, 1], 'the largest 32-byte key and the one after it');
  assert.deepEqual([`0x${'ab'.repeat(20)}`, ` 0x${'AB'.repeat(20)} `, `0x${'ab'.repeat(19)}`, A, '', null].map(isEvmAddress), [true, true, false, false, false, false], 'so the page can say what was pasted in place of "no address"');
  // a gain or a loss: its sign in front, a real minus, cents below $10,000 and round above; what prints as zero carries no sign
  assert.deepEqual([17.6, -45, 0, 1234.5, 9999.99, 10_000, -12_345.67, 1_250_000, -3.2e9, 0.004, -0.004, null, NaN, undefined].map(signedUsd), ['+$17.60', '−$45.00', '$0.00', '+$1,234.50', '+$9,999.99', '+$10.0K', '−$12.3K', '+$1.25M', '−$3.20B', '$0.00', '$0.00', '–', '–', '–']);
  // a value: to the cent until it would not fit a column, round from $100,000
  assert.deepEqual([0.000123, 1.5, 163.42, 99_999.5, 100_000, 2_540_000, -150_000, null].map(valueText), ['$0.000123', '$1.50', '$163.42', '$99,999.50', '$100K', '$2.54M', '−$150K', '–']);
  // an amount of tokens: every digit that matters for a small one, round for a large one
  assert.deepEqual([0.00001234, 0.5, 4, 12.3456789, 1234.5678, 99_999.123, 100_000, 2_500_000, 3.2e9, -1500, null, NaN].map(qtyText), ['0.00001234', '0.5', '4', '12.345679', '1,234.57', '99,999.12', '100.0K', '2.50M', '3.20B', '−1,500', '–', '–']);
});
