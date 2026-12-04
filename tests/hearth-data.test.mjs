/** The Hearth look and data it does not control.
 *  On 2026-11-17 the first build of the look took the whole site down in production: the live feed held two events about no coin (POLY's
 *  desk: no pool, no mint, no symbol), the live line gave the missing symbol to an avatar, and the helper under the avatar iterated over
 *  it. The demo feed has no such event, so nothing here had ever seen one. These tests hold the parts that broke and the rule behind
 *  them: what comes from the API may be missing or of another type, and a helper under a shared component never throws for it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hue, initials, imageUrl } from '../src/lib/visuals.ts';
import { localStockLogo } from '../src/lib/stockLogos.ts';
import { BURN_KINDS, PAID_KINDS, tickOf, whole } from '../src/lib/hearth.ts';

const ODD = [undefined, null, '', 0, 42, NaN, true, false, {}, [], ['a'], { toString: () => 'x' }, 12345678901234567890n, '🔥', 'A'.repeat(5000)];
/** The two events production's feed held that day, as the API sent them (text shortened). */
const POLY = [
  { id: 1794918060001, at: 1794918471, kind: 'poly', wallet: '', usd: 0, text: 'New on the desk: Fourth Jensen keynote', route: '/poly/desk', extra: { alert: 'new' } },
  { id: 1794918060002, at: 1794918471, kind: 'poly', wallet: '', usd: 0, text: 'New on the desk: Will Tim Cook stay', route: '/poly/desk', extra: { alert: 'new' } },
];
const coin = (kind, more = {}) => ({ id: 7, at: 1794918471, kind, pool: 'P', mint: 'M', symbol: 'CAT', wallet: 'W', usd: 12.5, text: `a ${kind} line`, route: '/t/M', ...more });

test('the helpers under every avatar take anything and never throw', () => {
  for (const v of ODD) {
    assert.match(hue(v), /^#[0-9A-F]{6}$/i, `hue(${String(typeof v)})`);
    assert.equal(typeof initials(v), 'string'); assert.ok(initials(v).length >= 1 && initials(v).length <= 2);
    assert.equal(typeof imageUrl(v), 'string');
    assert.doesNotThrow(() => localStockLogo(v));
  }
  assert.equal(initials(undefined), '?'); assert.equal(initials('gpu cat'), 'GP'); assert.equal(imageUrl(42), ''); assert.equal(imageUrl(null), ''); assert.equal(imageUrl('/img/a.png'), '/img/a.png');
  assert.equal(localStockLogo(undefined), undefined); assert.equal(localStockLogo('sol'), '/quote-logos/sol.svg');
  assert.equal(hue('EMBER'), hue('EMBER'), 'the same name keeps its colour');
});

test('an event about no coin (what took the site down) is told in its own sentence, with no face and no word', () => {
  for (const e of POLY) assert.deepEqual(tickOf(e), { tone: 'say', word: '', symbol: '', usd: 0, route: '/poly/desk' });
  assert.equal(whole(POLY[0]).symbol, '?', 'a sentence built from it says ? where the server does');
});

test('a trade, a burn, a launch, a graduation and a payout have their word; nothing else is given one', () => {
  assert.deepEqual(tickOf(coin('buy')), { tone: 'buy', word: 'Buy', symbol: 'CAT', usd: 12.5, route: '/t/M' });
  assert.deepEqual(tickOf(coin('sell')), { tone: 'sell', word: 'Sell', symbol: 'CAT', usd: 12.5, route: '/t/M' });
  for (const k of ['burn', 'booster']) assert.equal(tickOf(coin(k)).word, 'Burned');
  assert.equal(tickOf(coin('launch')).word, 'Launched'); assert.equal(tickOf(coin('graduate')).word, 'Graduated');
  for (const k of PAID_KINDS) assert.deepEqual([tickOf(coin(k)).tone, tickOf(coin(k)).word], ['fee', 'Paid out'], k);
  // a bet opened, a vote, a toll, a sealed round, POLY, and a kind this file has never heard of: none of them is "paid out"
  for (const k of ['yolo', 'paper', 'perp', 'predict', 'council', 'toll', 'floor', 'tessera', 'custody', 'xmoney', 'xescrow', 'dip', 'finisher', 'gacha', 'sealed', 'unsealed', 'poly', 'a-kind-from-next-year']) assert.deepEqual([tickOf(coin(k)).tone, tickOf(coin(k)).word], ['say', ''], k);
  assert.ok([...PAID_KINDS].every(k => !BURN_KINDS.has(k)));
});

test('a word needs a coin to stand beside: a payout with no ticker is told as a sentence too', () => {
  for (const symbol of [undefined, null, '', '   ', 5, {}]) assert.equal(tickOf(coin('holders', { symbol })).tone, 'say');
  assert.equal(tickOf(coin('buy', { symbol: '  CAT ' })).symbol, 'CAT');
});

test('every other field may be missing or of another type', () => {
  assert.equal(tickOf(coin('buy', { usd: '12.5' })).usd, 0); assert.equal(tickOf(coin('buy', { usd: null })).usd, 0); assert.equal(tickOf(coin('buy', { usd: -3 })).usd, 0); assert.equal(tickOf(coin('buy', { usd: Infinity })).usd, 0);
  assert.equal(tickOf(coin('buy', { route: undefined })).route, '/markets'); assert.equal(tickOf(coin('buy', { route: 'https://example.invalid/x' })).route, '/markets', 'the tape links inside the site only'); assert.equal(tickOf(coin('buy', { route: 7 })).route, '/markets');
  assert.equal(tickOf(coin(undefined)).tone, 'say'); assert.equal(tickOf({}).tone, 'say');
  for (const v of [null, undefined, 5, 'x', true]) assert.equal(tickOf(v), null);
  assert.deepEqual(whole({ kind: 'buy' }), { kind: 'buy', symbol: '?', wallet: '', usd: 0 });
});

test('the words on the tape agree with the sentences the server writes', () => {
  const server = readFileSync(new URL('../solana/events.mjs', import.meta.url), 'utf8');
  const said = k => { const m = server.match(new RegExp(`case '${k}': (?:\\{[^\\n]*|return [^\\n]*)`)); assert.ok(m, `the server has a sentence for ${k}`); return m[0]; };
  for (const k of PAID_KINDS) assert.match(said(k), /paid|won the|released from the vault to holders|claimed|airdropped its reserve|winners split/, `${k} is money reaching somebody`);
  for (const k of BURN_KINDS) assert.match(said(k), /burned/, `${k} is a burn`);
  assert.match(said('buy'), /bought/); assert.match(said('sell'), /sold/); assert.match(said('launch'), /just launched/); assert.match(said('graduate'), /graduated/);
  assert.ok(server.includes("symbol: e.symbol,") && server.includes("const s = e.symbol || '?';"), 'the server passes a missing symbol on as missing (and writes ? in the sentence): the client must expect it');
});

test('nothing the look draws from the feed or a coin reaches a helper unguarded', () => {
  const rd = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const shell = rd('src/components/look/HearthShell.tsx'), markets = rd('src/components/look/HearthMarkets.tsx'), door = rd('src/components/look/HearthDoor.tsx'), ui = rd('src/components/ui.tsx');
  assert.ok(ui.includes("const name = typeof given === 'string' ? given : ''"), 'an avatar with no name is a question mark');
  assert.ok(!/name=\{e\.symbol\}/.test(shell) && !shell.includes('to={e.route}') && shell.includes('const k = tickOf(e); if (!k) return null'), 'the tape reads an event through tickOf, never field by field');
  assert.ok(shell.includes('<Hold name="the live line" again={events[0]?.id}><LiveLine events={events} /></Hold>') && shell.includes('<Hold key={`${e.id ?? \'e\'}-${i}`} name="an event on the live line">'), 'the live line may fail alone, and so may one event on it');
  assert.ok(markets.includes('<Hold name={`the card of ${String(m.symbol)}`}>') && markets.includes('<Hold key={m.pool} name={`the row of ${String(m.symbol)}`}>') && markets.includes('<Hold name="the trending five"'), 'a coin that cannot be drawn is left out alone');
  assert.ok(door.includes("try { made = startHearthFire(") && door.includes('PAID_KINDS.has(e.kind) || BURN_KINDS.has(e.kind)'), 'the fire cannot take the door down, and the line under the paid-out figure is a payout or a burn');
  const hold = rd('src/components/look/Hold.tsx'); assert.ok(hold.includes('console.error(') && hold.includes('componentDidUpdate(prev: Props) { if (this.state.failed && prev.again !== this.props.again) this.setState({ failed: false }) }'), 'a part left out is written to the console and tried again when its data changes');
});
