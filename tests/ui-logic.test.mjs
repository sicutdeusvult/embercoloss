/** Real, dependency-free UI derivation tests. No blockchain SDK stubs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { filterMarkets, pairCategory, paginate, selectedPair } from '../src/lib/marketFilters.ts';
import { localStockLogo } from '../src/lib/stockLogos.ts';

const quotes = [
  { mint: 'stock', ticker: 'NVDAx', name: 'NVIDIA', kind: 'stock', enabled: true },
  { mint: 'meme', ticker: 'WIF', name: 'dogwifhat', kind: 'meme', enabled: true },
  { mint: 'sol', ticker: 'SOL', name: 'Solana', group: 'base', enabled: true },
  { mint: 'disabled', ticker: 'NO', enabled: false },
];
const quoteOf = mint => quotes.find(q => q.mint === mint);
const base = { name: 'Ember Coin', symbol: 'EMBER', mint: 'baseMint', quoteMint: 'sol', quoteTicker: 'SOL', mode: 'keep', route: '/t/a' };
const rows = [
  { ...base, pool: 'alpha', name: 'GPU Cat', symbol: 'GPU', mint: 'mintAlpha', quoteMint: 'stock', quoteTicker: 'NVDAx', mode: 'holders', volume24hUsd: 500, marketCapUsd: 800, createdAt: 10, progress: .7, holders: 21, fees24hUsd: 4, allTime: { feesUsd: 90 } },
  { ...base, pool: 'beta', name: 'Dog Spark', symbol: 'DOG', mint: 'mintBeta', quoteMint: 'meme', quoteTicker: 'WIF', mode: 'burn', volume24hUsd: 300, marketCapUsd: 950, createdAt: 30, progress: 1, graduated: true, holders: 200, fees24hUsd: 20 },
  { ...base, pool: 'gamma', volume24hUsd: 1200, marketCapUsd: 500, createdAt: 20, progress: .1, holders: 60, fees24hUsd: 3 },
  { ...base, pool: 'hidden', suspect: true, volume24hUsd: 1e12 },
];
const pools = xs => xs.map(x => x.pool);
const filter = options => filterMarkets(rows, { quoteOf, ...options });

test('default view sorts by volume and excludes suspect rows', () => assert.deepEqual(pools(filter()), ['gamma', 'alpha', 'beta']));
test('filters never mutate the shared API array or records', () => { const snapshot = structuredClone(rows); filter({ sort: 'cap' }); assert.deepEqual(rows, snapshot); });
for (const [query, expected] of [[' gpu ', ['alpha']], ['dog spark', ['beta']], ['NVDA', ['alpha']], ['mintbeta', ['beta']], ['GAMMA', ['gamma']], ['not here', []]]) {
  test(`search matches names, tickers, mints or pools: ${query}`, () => assert.deepEqual(pools(filter({ query })), expected));
}
for (const [pair, expected] of [['stocks', ['alpha']], ['memes', ['beta']], ['crypto', ['gamma']], ['all', ['gamma', 'alpha', 'beta']]]) {
  test(`pair category: ${pair}`, () => assert.deepEqual(pools(filter({ pair })), expected));
}
test('graduated view selects graduated coins only', () => assert.deepEqual(pools(filter({ view: 'graduated' })), ['beta']));
test('watch view uses pool identities and tolerates duplicate watch entries', () => assert.deepEqual(pools(filter({ view: 'watch', watch: ['beta', 'beta', 'missing'] })), ['beta']));
test('empty watchlist is empty, not a fake sample', () => assert.equal(filter({ view: 'watch' }).length, 0));
test('fee mode can be combined with a pair filter', () => assert.deepEqual(pools(filter({ pair: 'stocks', mode: 'holders' })), ['alpha']));
test('incompatible filters return an empty result', () => assert.deepEqual(filter({ pair: 'crypto', mode: 'burn' }), []));
for (const [sort, expected] of [['cap', ['beta', 'alpha', 'gamma']], ['newest', ['beta', 'gamma', 'alpha']], ['progress', ['beta', 'alpha', 'gamma']], ['holders', ['beta', 'gamma', 'alpha']], ['fees', ['alpha', 'beta', 'gamma']]]) {
  test(`sort key: ${sort}`, () => assert.deepEqual(pools(filter({ sort })), expected));
}
test('featured coins ($EMBER) pin to the top regardless of the sort key', () => {
  const feat = [{ ...base, pool: 'x', featured: true, volume24hUsd: 1, marketCapUsd: 1, createdAt: 0 }, { ...base, pool: 'y', volume24hUsd: 999, marketCapUsd: 999, createdAt: 99 }];
  assert.deepEqual(pools(filterMarkets(feat)), ['x', 'y']);
  assert.deepEqual(pools(filterMarkets(feat, { sort: 'cap' })), ['x', 'y']);
  assert.deepEqual(pools(filterMarkets(feat, { sort: 'newest' })), ['x', 'y']);
});
test('new view always uses recency', () => assert.deepEqual(pools(filter({ view: 'new', sort: 'volume' })), ['beta', 'gamma', 'alpha']));
test('trending view always uses volume', () => assert.deepEqual(pools(filter({ view: 'trending', sort: 'newest' })), ['gamma', 'alpha', 'beta']));
test('invalid/missing numbers sort deterministically without NaN', () => { const result = filterMarkets([{ ...base, pool: 'z', volume24hUsd: NaN }, { ...base, pool: 'a' }, { ...base, pool: 'b', volume24hUsd: Infinity }]); assert.deepEqual(pools(result), ['a', 'b', 'z']); });
test('stock suffix fallback works only when quote metadata is absent', () => { assert.equal(filterMarkets(rows, { pair: 'stocks' }).length, 1); assert.equal(filterMarkets([rows[0]], { pair: 'stocks', quoteOf: () => ({ kind: 'crypto' }) }).length, 0); });
test('zero lifetime fees are respected rather than replaced with 24h fees', () => { const result = filterMarkets([{ ...base, pool: 'a', allTime: { feesUsd: 0 }, fees24hUsd: 999 }, { ...base, pool: 'b', fees24hUsd: 1 }], { sort: 'fees' }); assert.deepEqual(pools(result), ['b', 'a']); });
test('categories support group metadata and case-insensitive meme provider', () => { assert.equal(pairCategory({ group: 'stocks' }), 'stocks'); assert.equal(pairCategory({ provider: 'MEME' }), 'memes'); assert.equal(pairCategory(), 'crypto'); });
test('page size limits are exact', () => assert.deepEqual(paginate([1,2,3,4,5], 1, 2), { pages: 3, current: 1, visible: [3,4], first: 3, last: 4 }));
test('page clamps after a result set shrinks', () => assert.deepEqual(paginate([1,2,3], 20, 2), { pages: 2, current: 1, visible: [3], first: 3, last: 3 }));
test('empty lists have a safe zero counter', () => assert.deepEqual(paginate([], 100, 12), { pages: 1, current: 0, visible: [], first: 0, last: 0 }));
test('negative and non-finite pages are clamped', () => { assert.equal(paginate([1,2], -2, 1).current, 0); assert.equal(paginate([1,2], NaN, NaN).current, 0); assert.deepEqual(paginate([1,2], Infinity, 0).visible, [1]); });
test('pagination does not mutate its source', () => { const source = Object.freeze([1,2,3]); assert.deepEqual(paginate(source, 1, 2).visible, [3]); });
test('selected stock keeps its mint when it is still visible', () => assert.equal(selectedPair(quotes, 'meme').mint, 'meme'));
test('hidden stock selection changes to first enabled result', () => assert.equal(selectedPair(quotes.slice(1), 'stock').mint, 'meme'));
test('disabled token can never be selected', () => assert.equal(selectedPair(quotes, 'disabled').mint, 'stock'));
test('all disabled or empty results produce no selection', () => { assert.equal(selectedPair([], 'stock'), undefined); assert.equal(selectedPair([quotes[3]], 'disabled'), undefined); });
for (const [ticker, name] of [['AAPLx','apple'], ['NVDAon','nvidia'], [' tSlApRe ','tesla'], ['MSFT','microsoft'], ['GOOGLx','google'], ['AMZNx','amazon'], ['METAx','meta'], ['COINx','coinbase'], ['HOODx','robinhood'], ['SPYx','spy'], ['BTCx','bitcoin'], ['ETHx','ethereum']]) {
  test(`local stock logo exists: ${ticker}`, () => { const path = localStockLogo(ticker); assert.equal(path, `/quote-logos/stocks/${name}.svg`); assert.ok(existsSync(new URL(`../public${path}`, import.meta.url))); });
}
test('base and meme artwork are local and exist', () => { for (const ticker of ['SOL','USDC','EMBER','WIF','PENGU','POPCAT','TRUMP']) { const path = localStockLogo(ticker); assert.ok(path); assert.ok(existsSync(new URL(`../public${path}`, import.meta.url))); } });
test('unknown tokens retain upstream image / initials fallback', () => { assert.equal(localStockLogo('UNLISTED'), undefined); assert.equal(localStockLogo(''), undefined); });

// 🔥 Campfire (ui.87): message text is broken into links, $cashtags, e/board mentions and line breaks; everything else stays text (React escapes it).
import { tokenize, slugPreview, fmtEmber, nextTier } from '../src/lib/forumText.ts';
test('campfire tokenize: links, cashtags, boards, breaks, and text kept verbatim', () => {
  const tk = tokenize('I like $EMBER and $nvdax\nsee https://embercurve.fun/x?a=1 on e/cat-coins <b>not html</b> x$FAKE $1x');
  assert.deepEqual(tk.map(t => t.kind), ['text', 'cashtag', 'text', 'cashtag', 'br', 'text', 'link', 'text', 'board', 'text']);
  assert.equal(tk[1].value, 'EMBER'); assert.equal(tk[3].value, 'NVDAX'); assert.equal(tk[6].value, 'https://embercurve.fun/x?a=1'); assert.equal(tk[8].value, 'cat-coins');
  assert.ok(tk[9].value.includes('<b>not html</b>') && tk[9].value.includes('x$FAKE') && tk[9].value.includes('$1x'), 'markup and non-cashtags are plain text');
});
test('campfire tokenize: never an image, javascript: is not a link', () => { const tk = tokenize('![x](https://a.b/c.png) javascript:alert(1) ftp://no'); assert.equal(tk.filter(t => t.kind === 'link').length, 1); assert.equal(tk.find(t => t.kind === 'link').value, 'https://a.b/c.png)'.slice(0, -1)); });
test('campfire slugPreview mirrors the server', () => { assert.equal(slugPreview(' Cat Coins! '), 'cat-coins'); assert.equal(slugPreview('中文'), ''); assert.equal(slugPreview('a--b'), 'a-b'); assert.equal(slugPreview('x'.repeat(40)).length, 24); });
test('campfire fmtEmber and nextTier', () => { assert.equal(fmtEmber(61_500), '61.5K'); assert.equal(fmtEmber(2_400_000), '2.4M'); assert.equal(fmtEmber(350), '350'); const tiers = [{ id: 'inferno', min: 5e6, emoji: '☄️' }, { id: 'blaze', min: 5e5, emoji: '🌋' }, { id: 'flame', min: 5e4, emoji: '🔥' }, { id: 'ember', min: 5e3, emoji: '🪵' }, { id: 'spark', min: 0, emoji: '✨' }]; assert.equal(nextTier(tiers, 61_500).id, 'blaze'); assert.equal(nextTier(tiers, 9e6), null); assert.equal(nextTier(tiers, 0).id, 'ember'); });

// ui.332: one chain. Every /api/solana path is answered as written: nothing is rewritten, a Polymarket condition id (0x + 64 hex) included.
import { rewritePath, currentChain, chainOf } from '../src/lib/chain.ts';
test('api paths are never rewritten', () => {
  const id = '0x25b72e2081cb2d568f6bfb415391f43435d39c3fae25e8a8fb70e735b8df1157';
  assert.equal(rewritePath(`/api/solana/poly/market?id=${id}`), `/api/solana/poly/market?id=${id}`);
  assert.equal(rewritePath('/api/solana/poly'), '/api/solana/poly'); assert.equal(rewritePath(`/api/solana/market/${'0x' + 'a'.repeat(40)}`), `/api/solana/market/${'0x' + 'a'.repeat(40)}`);
  assert.equal(currentChain(), 'solana'); assert.equal(chainOf({ chain: 'solana' }), 'solana'); assert.equal(chainOf('So11111111111111111111111111111111111111112'), 'solana');
});
