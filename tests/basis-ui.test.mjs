// 📐 The arithmetic the Basis pages do themselves (src/lib/basis.ts), without a browser: words for funding, a price with the digits
// its size needs, the board's filters and orders, the funding strip's bars, and the ticket's ruler. Run with
// `node --experimental-strip-types --test` (npm run test:basis).
import test from 'node:test';
import assert from 'node:assert/strict';
import { signed, fundingText, pctText, chanceText, paidSide, paidOf, daysText, pxText, filterRows, stripBars, rulerOf, REASON_LABEL, SIZE_PRESETS, DAY_PRESETS } from '../src/lib/basis.ts';

const row = (symbol, over = {}) => ({ venue: 'phoenix', id: symbol, symbol, name: `${symbol} market`, logo: '', color: '', kind: 'crypto', status: 'active', afterHours: false, mark: 100, index: 100, basisBps: 0, change24hPct: 0, funding: { nowBpsH: 0.1, lastBpsH: 0.1, avg24hBpsH: 0.1, avg7dBpsH: 0.1, sign: 1, streakH: 24, annualPct: 8.76 }, carryBpsDay: { long: -2.4, short: 2.4 }, oiUsd: 1e6, volumeUsd: 1e6, takerBps: 3.5, maxLeverage: 20, sigmaDayPct: 3, strip: null, cost: { usd: 10_000, buyBps: 5, sellBps: 5, fills: true, spreadBps: 1, askUsd25: 1e5, bidUsd25: 1e5, ageS: 3 }, jupiter: null, flags: [], ...over });

test('words: funding, percents, chances, prices, days', () => {
  assert.deepEqual([signed(0.2), signed(-0.1), signed(0), signed(-0.0001), signed(null), signed(3, 0)], ['+0.20', '−0.10', '0.00', '0.00', '–', '+3'], 'a real minus sign, and no sign on a zero');
  assert.deepEqual([fundingText(0.2), fundingText(-0.125), fundingText(1.5), fundingText(0), fundingText(null)], ['+0.200 bps/h', '−0.125 bps/h', '+1.50 bps/h', '0.000 bps/h', '–']);
  assert.deepEqual([pctText(16.42, 1), pctText(-3.2), pctText(undefined)], ['+16.4%', '−3.20%', '–']); assert.deepEqual([chanceText(0.02), chanceText(1.27), chanceText(34.4), chanceText(null)], ['<0.1%', '1.3%', '34%', '–']);
  assert.deepEqual([paidSide(1), paidSide(-0.3), paidSide(0), paidSide(null)], ['short', 'long', 'none', 'none'], 'positive funding is paid by longs to shorts'); assert.deepEqual([daysText(1), daysText(7), daysText(0.5), daysText(2.5)], ['1 day', '7 days', '12 h', '2.5 days']);
  assert.deepEqual([pxText(97412.6), pxText(187.42), pxText(187.631), pxText(12.3456), pxText(1.0842), pxText(1.9), pxText(0.8421), pxText(0.00002137), pxText(0), pxText(-2.5), pxText(null)], ['$97,412.60', '$187.42', '$187.63', '$12.346', '$1.0842', '$1.90', '$0.8421', '$0.00002137', '$0.00', '−$2.50', '–'], 'a price keeps the digits its size needs');
});

test('the board: narrowed and ordered', () => {
  const rows = [row('SOL', { volumeUsd: 5e7, basisBps: 3, sigmaDayPct: 4 }), row('NVDA', { kind: 'rwa', volumeUsd: 9e6, basisBps: -12, funding: { ...row('x').funding, sign: -1, avg24hBpsH: -0.4 }, cost: { ...row('x').cost, buyBps: 2 } }), row('BTC', { volumeUsd: 6e7, name: 'Bitcoin', funding: { ...row('x').funding, sign: 0, avg24hBpsH: 0 }, sigmaDayPct: null }), row('WIF', { volumeUsd: null, cost: null })];
  const f = { q: '', kind: 'all', paid: 'any', sort: 'volume' }; const syms = (over) => filterRows(rows, { ...f, ...over }).map(r => r.symbol);
  assert.deepEqual(syms({}), ['BTC', 'SOL', 'NVDA', 'WIF'], 'most traded first; a market without the figure goes last'); assert.deepEqual(syms({ kind: 'rwa' }), ['NVDA']); assert.deepEqual(syms({ kind: 'crypto' }), ['BTC', 'SOL', 'WIF']);
  assert.deepEqual(syms({ paid: 'short' }), ['SOL', 'WIF']); assert.deepEqual(syms({ paid: 'long' }), ['NVDA']); assert.deepEqual(syms({ q: 'bit' }), ['BTC'], 'by name'); assert.deepEqual(syms({ q: ' nv ' }), ['NVDA']); assert.deepEqual(syms({ q: 'zzz' }), []);
  assert.deepEqual(syms({ sort: 'funding' }), ['NVDA', 'SOL', 'WIF', 'BTC'], 'by the size of funding, whichever way it flows'); assert.deepEqual(syms({ sort: 'basis' }), ['NVDA', 'SOL', 'BTC', 'WIF']); assert.deepEqual(syms({ sort: 'cost' }), ['NVDA', 'SOL', 'BTC', 'WIF'], 'cheapest first; no book read yet goes last'); assert.deepEqual(syms({ sort: 'move' }), ['SOL', 'NVDA', 'WIF', 'BTC']);
  assert.equal(filterRows(rows, f).length, 4); assert.notEqual(filterRows(rows, f), rows, 'the board itself is left as it came');
  // a thin market whose last hour ran against its day (seen live on 2 December 2026): the day decides which side was paid
  const flip = row('META', { funding: { ...row('x').funding, sign: 1, lastBpsH: 0.2, avg24hBpsH: -1.4 } }); assert.equal(paidOf(flip), 'long'); assert.deepEqual(filterRows([flip], { ...f, paid: 'short' }), []); assert.equal(filterRows([flip], { ...f, paid: 'long' }).length, 1);
  assert.equal(paidOf(row('NEW', { funding: { ...row('x').funding, sign: -1, lastBpsH: -0.3, avg24hBpsH: null } })), 'long', 'a day not covered: the last settled hour'); assert.equal(paidOf(row('NIL', { funding: { ...row('x').funding, sign: 0, lastBpsH: null, avg24hBpsH: null } })), 'none');
});

test('the funding strip: bars around zero, in the colour of the side that is paid', () => {
  const b = stripBars([0.2, 0.1, null, 0, -0.1, -0.4]); assert.deepEqual(b.map(x => x.side), ['short', 'short', 'none', 'none', 'long', 'long']); assert.deepEqual(b.map(x => x.h), [0.5, 0.25, 0, 0, 0.25, 1], 'against the strip\'s own largest hour');
  assert.deepEqual(stripBars([0.01, -0.02]).map(x => Math.round(x.h * 1e9) / 1e9), [0.1, 0.2], 'a quiet market is drawn against a floor of 0.1 bps, so it does not shout'); assert.equal(stripBars([0.001])[0].h, 0.08, 'and anything paid at all is at least visible'); assert.deepEqual(stripBars(null), []); assert.deepEqual(stripBars([]), []);
});

test('the ruler: where the liquidation price and the limit sit, in days of normal movement', () => {
  let r = rulerOf({ sigmas: 17, minSigmas: 5.186 }); assert.deepEqual([r.span, r.ticks, r.beyond, r.inside], [18, [4, 8, 12, 16], false, false]); assert.ok(Math.abs(r.liqAt - 17 / 18) < 1e-12); assert.ok(Math.abs(r.limitAt - 5.186 / 18) < 1e-12);
  r = rulerOf({ sigmas: 3.1, minSigmas: 5.186 }); assert.deepEqual([r.span, r.ticks, r.inside], [8, [1, 2, 3, 4, 5, 6, 7], true], 'closer than the limit allows: inside the hatched part'); assert.ok(Math.abs(r.liqAt - 3.1 / 8) < 1e-12);
  r = rulerOf({ sigmas: 61, minSigmas: 5.186 }); assert.deepEqual([r.span, r.liqAt, r.beyond], [24, null, true], 'far off the end of the longest ruler'); r = rulerOf({ sigmas: null, minSigmas: 5.186, safe: true }); assert.deepEqual([r.liqAt, r.beyond, r.inside], [null, true, false], 'a long paid for in full has no liquidation price');
  r = rulerOf({ sigmas: 9.5, minSigmas: 0 }); assert.equal(r.limitAt, null, 'no limit, no line'); assert.deepEqual(r.ticks, [2, 4, 6, 8, 10]); r = rulerOf({ sigmas: null, minSigmas: null }); assert.deepEqual([r.span, r.liqAt, r.limitAt, r.inside, r.beyond], [8, null, null, false, false]);
  assert.equal(rulerOf({ sigmas: 5.186, minSigmas: 5.186 }).inside, false, 'on the line is inside the limit, as the guard counts it');
});

test('every reason the server can give has a short name, and the presets are the ones the server accepts', () => {
  for (const code of ['entry', 'liq', 'hours', 'status', 'stale', 'fee', 'margin', 'sigma', 'book', 'size', 'leverage', 'cap', 'account', 'position', 'funds', 'simulation', 'venue', 'unknown', 'thin', 'spot', 'cost']) assert.ok(REASON_LABEL[code], code);
  assert.ok(SIZE_PRESETS.every(v => v >= 10)); assert.deepEqual([...DAY_PRESETS], [1, 3, 7, 30]);
});
