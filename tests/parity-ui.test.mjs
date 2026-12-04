// ⚖️ The arithmetic the Parity page does itself (src/lib/parity.ts), without a browser: words for a gap, where a gauge's bar ends, how
// the rail lays a board out around par without two dots on top of each other, the board's filters and orders, and the two little
// charts. Run with `node --experimental-strip-types --test` (npm run test:parity).
import test from 'node:test';
import assert from 'node:assert/strict';
import { bpsText, sideOf, gaugeOf, railLayout, spanText, usdShort, priceText, issuersOf, filterRows, gapPath, closePath, windowText, FLAG_LABEL, POOL_OUT_LABEL, SESSION_LABEL, LEVEL_LABEL } from '../src/lib/parity.ts';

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
