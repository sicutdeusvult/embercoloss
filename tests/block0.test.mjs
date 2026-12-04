// 0️⃣ Block 0: `npm run test:block0`. The rule (every launch is a Block 0 launch, and what that does to a Sniper Shield and the
// Founder's Buy), the fee schedule Ember writes into a coin's config, the arithmetic the program divides a fee by,
// the reader of a creation block (the program's swap events, and the vaults' balances when no event can be read), the record kept on
// the launch, and the figures that read volume from fees. No network: the "chain" here is a few hand-built transactions and a
// connection that answers from a list. What Meteora's own program does with the same config is in tests/block0-svm.test.mjs.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58'; import BN from 'bn.js';
import { DynamicBondingCurveClient, ActivationType, BaseFeeMode } from '@meteora-ag/dynamic-bonding-curve-sdk';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-block0-test-')); process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
process.env.SOLANA_LAUNCHES_FILE = path.join(dir, 'launches.json'); process.env.SOLANA_RPC_URL ||= 'https://rpc.invalid'; process.env.SOLANA_BLOCK0_SCAN = '0'; /* no background reads in a test */ delete process.env.SOLANA_BLOCK0;
const D = await import('../solana/dbc.mjs'); const B = await import('../solana/block0.mjs'); const CM = await import('../solana/chain-metrics.mjs');
const SOL = 'So11111111111111111111111111111111111111112'; const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN';
const fresh = () => Keypair.generate().publicKey.toBase58(); const SUPPLY = 1_000_000_000n * 10n ** 6n;
/** Run `fn` with one env variable set (undefined unsets it), and put it back whatever happens. */
const withEnv = async (key, value, fn) => { const had = process.env[key]; if (value === undefined) delete process.env[key]; else process.env[key] = value; try { return await fn(); } finally { if (had === undefined) delete process.env[key]; else process.env[key] = had; } };

// ------------------------------------------------------------------ the SDK's own event coder, to write the bytes the program would
const client = new DynamicBondingCurveClient(new Connection('https://rpc.invalid', { fetch: () => { throw new Error('no network'); } }), 'confirmed');
const program = client.state.program; const idl = program.idl; const typeOf = n => idl.types.find(t => t.name === n);
const zero = t => (typeof t === 'string' ? (t === 'bool' ? false : t === 'pubkey' ? PublicKey.default : ['u8', 'u16', 'u32', 'i8', 'i16', 'i32'].includes(t) ? 0 : new BN(0)) : t.defined ? Object.fromEntries(typeOf(t.defined.name).type.fields.map(f => [f.name, zero(f.type)])) : t.array ? Array.from({ length: t.array[1] }, () => zero(t.array[0])) : null);
const TAG = Buffer.from('e445a52e51cb9a1d', 'hex');
/** One event as the inner instruction an explorer shows: the program calling itself, data = marker + discriminator + borsh. */
const eventIx = (name, set, { nested = {} } = {}) => { const obj = { ...zero({ defined: { name } }), ...set }; for (const [k, v] of Object.entries(nested)) obj[k] = { ...obj[k], ...v }; const disc = Buffer.from(idl.events.find(e => e.name === name).discriminator); return { programId: new PublicKey(DBC), accounts: [], data: bs58.encode(Buffer.concat([TAG, disc, program.coder.types.encode(name, obj)])) }; };
const decodeEvent = bytes => { try { return program.coder.events.decode(Buffer.from(bytes).toString('base64')); } catch { return null; } };
const bn = v => new BN(String(v));
/** What ONE swap leaves behind: the program emits EvtSwap, EvtSwap2 and EvtSwap3 for it (ix_swap.rs). */
const swapIxs = (pool, { buy, input, output, trading, protocol, referral = 0n }) => { const head = { pool: new PublicKey(pool), tradeDirection: buy ? 1 : 0, hasReferral: referral > 0n };
  return [eventIx('evtSwap', { ...head, amountIn: bn(input) }, { nested: { swapResult: { actualInputAmount: bn(input), outputAmount: bn(output), tradingFee: bn(trading), protocolFee: bn(protocol), referralFee: bn(referral) } } }),
    eventIx('evtSwap2', head, { nested: { swapResult: { includedFeeInputAmount: bn(input), outputAmount: bn(output), tradingFee: bn(trading), protocolFee: bn(protocol), referralFee: bn(referral) } } }),
    eventIx('evtSwap3', { ...head, excludedTransferFeeAmountIn: bn(input), includedTransferFeeAmountIn: bn(input), includedTransferFeeAmountOut: bn(output), excludedTransferFeeAmountOut: bn(output), tradingFee: bn(trading), protocolFee: bn(protocol), referralFee: bn(referral) })]; };

// ------------------------------------------------------------------ a coin and hand-built transactions of its creation block
function coin(over = {}) { const l = { pool: fresh(), mint: fresh(), quoteMint: SOL, quoteDecimals: 9, quoteTicker: 'SOL', symbol: 'ZERO', feeBps: 200, creatorWallet: fresh(), signature: bs58.encode(Buffer.alloc(64, 7)), createdAt: 1_796_300_000, block0: { on: true, feeBps: 9000 }, ...over }; return { l, vaults: B.vaultsOf(l) }; }
const bal = (accountIndex, mint, owner, amount) => ({ accountIndex, mint, owner, uiTokenAmount: { amount: String(amount), decimals: mint === SOL ? 9 : 6 } });
/** A buy as an explorer shows it: [payer, base vault, quote vault, buyer's coin account]; `events` false leaves only the balances to read. */
function buyTx({ l, vaults }, { wallet = fresh(), payer = wallet, quote, tokens, vaultBase = 1_000_000_000_000_000n, vaultQuote = 0n, events = true, referral = 0n, sig = bs58.encode(Keypair.generate().secretKey), create = false, bps = 9000 }) {
  const f = B.feeParts(quote, bps, referral > 0n); const keys = [payer, vaults.base, vaults.quote, fresh()]; const authority = 'FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM';
  return { sig, tx: { slot: 1, meta: { err: null, innerInstructions: events ? [{ index: 1, instructions: [{ programId: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), accounts: [], data: '3Bxs4h24hBtQy9rw' }, ...swapIxs(l.pool, { buy: true, input: quote, output: tokens, trading: f.trading, protocol: f.protocol, referral: f.referral })] }] : [],
      preTokenBalances: create ? [] : [bal(1, l.mint, authority, vaultBase), bal(2, SOL, authority, vaultQuote)], postTokenBalances: [bal(1, l.mint, authority, vaultBase - tokens), bal(2, SOL, authority, vaultQuote + quote - f.referral), bal(3, l.mint, wallet, tokens)] },
    transaction: { signatures: [sig], message: { accountKeys: keys.map(k => ({ pubkey: new PublicKey(k) })) } } } };
}
/** A connection that answers the three calls scanBlock0 makes, from a list of { sig, slot, tx, err }. Newest first, like a node. */
function chain(list, { status = 'finalized', statusSlot } = {}) {
  const calls = { statuses: 0, pages: [], parsed: [] };
  return { calls, conn: {
    async getSignatureStatuses(sigs) { calls.statuses++; const hit = list.find(x => x.sig === sigs[0]); const slot = statusSlot ?? hit?.slot; return { value: [slot ? { slot, err: null, confirmationStatus: status } : null] }; },
    async getSignaturesForAddress(_pool, { limit, before }) { calls.pages.push({ limit, before }); let rows = [...list].reverse(); if (before) rows = rows.slice(rows.findIndex(x => x.sig === before) + 1); return rows.slice(0, limit).map(x => ({ signature: x.sig, slot: x.slot, err: x.err || null })); },
    async getParsedTransaction(sig) { calls.parsed.push(sig); const hit = list.find(x => x.sig === sig); if (hit?.fail) { hit.fail--; throw new Error('429 Too many requests'); } return hit?.tx || null; },
  } };
}

test('0️⃣ the schedule: 90% for one period of one slot, then the tax', () => {
  assert.equal(B.BLOCK0_FEE_BPS, 9000);
  assert.deepEqual(B.block0Schedule(200), { startingFeeBps: 9000, endingFeeBps: 200, numberOfPeriod: 1, totalDuration: 1 });
  assert.throws(() => B.block0Schedule(9000), /between 0.25% and 90%/); assert.throws(() => B.block0Schedule(10), /between 0.25% and 90%/, 'the program refuses a fee under 0.25%');
  assert.equal(B.block0FeeBpsAt(200, 412_000_003, 412_000_003), 9000, 'the creation slot'); assert.equal(B.block0FeeBpsAt(200, 412_000_004, 412_000_003), 200, 'the very next slot'); assert.equal(B.block0FeeBpsAt(300, 500_000_000, 412_000_003), 300);
  assert.throws(() => B.block0FeeBpsAt(200, 412_000_002, 412_000_003), /before the pool exists/);
});

test('0️⃣ the config Ember builds for a Block 0 coin: cliff 90%, one period, period length one, slot clock, no floor fee for a buy inside the creation', () => {
  for (const [tax, reduction] of [[100, '890000000'], [200, '880000000'], [250, '875000000'], [300, '870000000']]) {
    const c = D._curveFor(9, 150, tax, 35_000, D.normalizeAddons({ block0: true })); const b = c.poolFees.baseFee;
    assert.equal(b.cliffFeeNumerator.toString(), '900000000', '90% of 1e9'); assert.equal(b.firstFactor, 1, 'one period'); assert.equal(b.secondFactor.toString(), '1', 'one slot long'); assert.equal(b.thirdFactor.toString(), reduction, `90% minus the ${tax / 100}% tax`);
    assert.equal(b.baseFeeMode, BaseFeeMode.FeeSchedulerLinear); assert.equal(c.activationType, ActivationType.Slot, 'the scheduler counts slots'); assert.equal(c.enableFirstSwapWithMinFee, false, 'the program\'s one exception is closed');
    assert.equal(B.isBlock0Config(c), true); assert.deepEqual(B.readSchedule(b), { startBps: 9000, endBps: tax, periods: 1, every: 1, linear: true });
  }
});

test('0️⃣ a launch without Block 0 is built exactly as before, and its config key has not moved', () => {
  const plain = D._curveFor(9, 150, 200, 35_000, D.normalizeAddons({})); assert.equal(plain.activationType, ActivationType.Timestamp); assert.equal(plain.enableFirstSwapWithMinFee, true); assert.equal(B.isBlock0Config(plain), false);
  assert.deepEqual(B.readSchedule(plain.poolFees.baseFee), { startBps: 200, endBps: 200, periods: 0, every: 0, linear: true });
  const shield = D._curveFor(9, 150, 200, 35_000, D.normalizeAddons({ shield: { peakBps: 9000, minutes: 10 } })); assert.equal(shield.activationType, ActivationType.Timestamp); assert.equal(shield.enableFirstSwapWithMinFee, true, 'the Founder\'s Buy still rides at the floor fee under a Shield');
  assert.equal(B.isBlock0Config(shield), false, 'a 90% Shield is not Block 0: ten periods of sixty seconds'); assert.deepEqual(B.readSchedule(shield.poolFees.baseFee), { startBps: 9000, endBps: 200, periods: 10, every: 60, linear: false }, 'the tax of a Shield coin is where its schedule ends');
  // a moved key would make every existing parameter set pay for a fresh config. The option does not enter the key of a launch without it:
  const keyOf = addons => D.configKeyFor({ quoteMint: SOL, feeBps: 200, gradQuote: 230, addons, dammFeeBps: 200 }); const key = a => keyOf(D.normalizeAddons(a)); const before = a => { const { block0, ...rest } = D.normalizeAddons(a); return keyOf(rest); /* the add-ons as the release before Block 0 normalised them */ };
  const sets = [{}, { shield: { peakBps: 9000, minutes: 10 } }, { volatilityFee: true }, { airdropPct: 10 }, { gravity: { peakBps: 1000, multiple: 5, days: 30 }, compoundingBps: 5000 }, { finisherPct: 2 }]; for (const a of sets) assert.equal(key(a), before(a), JSON.stringify(a));
  // and these are the keys the release before Block 0 (79b3c54) computed for the same launches, on a server with the stock settings
  const stock = !['SOLANA_MIGRATION_FEE_PCT', 'SOLANA_LOCKED_PLATFORM_PCT', 'SOLANA_LOCKED_CREATOR_PCT', 'SOLANA_LP_LOCK_DAYS', 'SOLANA_CONFIG_PER_MODULE'].some(k => process.env[k]);
  if (stock) { assert.equal(key({}), '753eeef9eba4a876'); assert.equal(key({ shield: { peakBps: 9000, minutes: 10 } }), '0d83e4dd3524ddcd'); assert.equal(key({ volatilityFee: true }), '6213826097b99aa9'); assert.equal(key({ airdropPct: 10 }), '6b4401f77eb67c36'); }
  assert.notEqual(key({ block0: true }), key({}), 'another fee schedule and another clock: its own config');
});

test('0️⃣ who gets it: every launch unless the server says otherwise (SOLANA_BLOCK0=optin: the creator\'s choice; 0: nobody)', async () => {
  for (const v of [undefined, '', '1', 'on', 'all', 'true', 'yes', ' ALL ', 'anything else']) assert.equal(B.block0Policy(v), 'all', `${v}: the rule`);
  for (const v of ['optin', 'opt-in', 'OPTIN', ' option ', 'choice']) assert.equal(B.block0Policy(v), 'optin', v); for (const v of ['0', 'false', 'off', 'no', ' OFF ']) assert.equal(B.block0Policy(v), 'off', v);
  assert.deepEqual(D.SOLANA_ECON.block0, { enabled: true, every: true, policy: 'all', feeBps: 9000 }, 'unset: every launch');
  await withEnv('SOLANA_BLOCK0', 'optin', () => assert.deepEqual(D.SOLANA_ECON.block0, { enabled: true, every: false, policy: 'optin', feeBps: 9000 }));
  await withEnv('SOLANA_BLOCK0', '0', () => assert.deepEqual(D.SOLANA_ECON.block0, { enabled: false, every: false, policy: 'off', feeBps: 9000 }));
});

test('0️⃣ the rule applied to a launch: Block 0 whatever was sent and whatever the add-ons, no Founder\'s Buy, a Sniper Shield from 90%, each refusal in words', async () => {
  const rule = (asked, o) => B.block0Rule(D.normalizeAddons(asked), asked, o); const shield90 = { peakBps: 9000, minutes: 20 };
  // every launch: nothing a form or an agent sends takes it off, and nothing else about the launch moves
  for (const asked of [{}, { block0: false }, { volatilityFee: true, airdropPct: 10 }, { guard: { maxBps: 200 } }, { toll: { bps: 200 } }, { curveShape: 'rocket', gravity: { peakBps: 1000, multiple: 5, days: 30 }, compoundingBps: 5000, finisherPct: 2 }, { gift: { pct: 50, wallet: fresh() } }]) {
    const ad = rule(asked); assert.equal(ad.block0, true, JSON.stringify(asked)); assert.equal(ad.founderBuy, false); const c = D._curveFor(9, 150, 200, 35_000, ad); assert.equal(B.block0ConfigKind(c), 'slot'); assert.equal(c.enableFirstSwapWithMinFee, false);
    const { block0: _a, ...built } = ad; const { block0: _b, ...sent } = D.normalizeAddons(asked); assert.deepEqual(built, sent, 'the other add-ons are what was asked for');
  }
  // with a Sniper Shield the Shield's schedule carries it, so the Shield starts at 90%
  const sh = rule({ shield: shield90 }); assert.equal(sh.block0, true); assert.deepEqual(sh.shield, shield90);
  assert.throws(() => rule({ shield: { peakBps: 7500, minutes: 20 } }), /^Error: The Sniper Shield starts at 90%, not 75%: every launch here is a Block 0 launch, and what a Shield starts at is what the creation block pays\. Pick the 90% Shield\.$/);
  assert.throws(() => rule({ shield: { peakBps: 5000, minutes: 10 } }), /not 50%/);
  // Founder's Buy: closed. A flag with no amount is dropped (a page opened before the rule sends it by default); an amount is refused, so nobody pays 90% by surprise
  assert.equal(rule({ shield: shield90, founderBuy: true }).founderBuy, false); assert.equal(rule({ shield: shield90, founderBuy: true }, { buy: '0' }).founderBuy, false); assert.equal(rule({ shield: shield90, founderBuy: true }, { buy: '' }).block0, true);
  assert.throws(() => rule({ shield: shield90, founderBuy: true }, { buy: '250000000' }), /^Error: Founder's Buy is closed: every launch here is a Block 0 launch, and a buy inside the creation transaction is a buy in block 0, which pays 90% like any other\. Launch without it and buy once the coin is live\.$/);
  assert.throws(() => rule({ shield: shield90, founderBuy: true }, { buy: 'ten' }), /Founder's Buy is closed/, 'an amount that cannot be read is not waved through');
  assert.equal(rule({ shield: shield90 }, { buy: '250000000' }).block0, true, 'an amount without the flag is the studio\'s second transaction, sent after the launch: none of this door\'s business');
  // the creator's choice (SOLANA_BLOCK0=optin): as it first shipped, and the two now ride together
  const optin = { policy: 'optin' }; assert.equal(rule({}, optin).block0, false); assert.equal(rule({ block0: true }, optin).block0, true); assert.equal(rule({ block0: true, shield: shield90 }, optin).block0, true);
  const before = rule({ shield: { peakBps: 7500, minutes: 20 }, founderBuy: true }, { ...optin, buy: '5' }); assert.equal(before.block0, false); assert.equal(before.founderBuy, true); assert.deepEqual(before.shield, { peakBps: 7500, minutes: 20 }, 'without Block 0 a launch is what it always was');
  assert.throws(() => rule({ block0: true, shield: { peakBps: 7500, minutes: 20 } }, optin), /not 75%: this launch asks for Block 0/); assert.throws(() => rule({ block0: true, shield: shield90, founderBuy: true }, { ...optin, buy: '5' }), /Founder's Buy is closed: this launch asks for Block 0/);
  // off (SOLANA_BLOCK0=0)
  const off = { policy: 'off' }; assert.equal(rule({}, off).block0, false); assert.throws(() => rule({ block0: true }, off), /^Error: Block 0 is not offered on this server \(SOLANA_BLOCK0=0\)$/); assert.equal(rule({ shield: { peakBps: 5000, minutes: 10 }, founderBuy: true }, { ...off, buy: '5' }).founderBuy, true);
  // the normalizer by itself: a Block 0 coin has no floor-fee exception, with or without a Shield
  assert.equal(D.normalizeAddons({ block0: true }).block0, true); assert.equal(D.normalizeAddons({}).block0, false); assert.equal(D.normalizeAddons({ block0: 'yes' }).block0, true);
  const both = D.normalizeAddons({ block0: true, shield: shield90, founderBuy: true }); assert.equal(both.block0, true); assert.deepEqual(both.shield, shield90); assert.equal(both.founderBuy, false); assert.equal(D.normalizeAddons({ shield: shield90, founderBuy: true }).founderBuy, true, 'a coin without Block 0 (another policy) keeps it');
  // the door every launch goes through says it in words before it reads anything from the network
  const launch = (addons, extra = {}) => D.prepareLaunch({ creatorWallet: fresh(), name: 'Zero', symbol: 'ZERO', uri: 'https://example.invalid/z.json', quoteMint: SOL, feeBps: 200, graduateUsd: 35_000, mode: 'holders', addons, ...extra });
  await assert.rejects(launch({ shield: { peakBps: 7500, minutes: 20 } }), /The Sniper Shield starts at 90%, not 75%/); await assert.rejects(launch({ shield: shield90, founderBuy: true }, { initialBuy: '100000000' }), /Founder's Buy is closed: every launch here is a Block 0 launch/);
  await withEnv('SOLANA_BLOCK0', '0', () => assert.rejects(launch({ block0: true }), /Block 0 is not offered on this server/)); await withEnv('SOLANA_BLOCK0', 'optin', () => assert.rejects(launch({ block0: true, shield: { peakBps: 5000, minutes: 10 } }), /not 50%: this launch asks for Block 0/));
});

test('0️⃣ a Block 0 coin with a Sniper Shield: the Shield\'s own schedule from 90% on the timestamp clock, and no floor fee for a buy inside the creation', () => {
  const rule = asked => B.block0Rule(D.normalizeAddons(asked), asked); const keyOf = addons => D.configKeyFor({ quoteMint: SOL, feeBps: 200, gradQuote: 230, addons, dammFeeBps: 200 });
  for (const minutes of [10, 20, 30]) for (const tax of [100, 200, 250, 300]) { const c = D._curveFor(9, 150, tax, 35_000, rule({ shield: { peakBps: 9000, minutes } })); const b = c.poolFees.baseFee; const tag = `${minutes} min, ${tax / 100}%`;
    assert.equal(b.baseFeeMode, BaseFeeMode.FeeSchedulerExponential, tag); assert.equal(b.cliffFeeNumerator.toString(), '900000000', 'the creation block pays 90%'); assert.equal(b.firstFactor, minutes, 'a period a minute'); assert.equal(b.secondFactor.toString(), '60', 'sixty seconds long');
    assert.equal(c.activationType, ActivationType.Timestamp, 'a schedule of minutes stays on the timestamp clock'); assert.equal(c.enableFirstSwapWithMinFee, false, 'the Founder\'s Buy exception is closed');
    assert.equal(B.block0ConfigKind(c), 'shield'); assert.equal(B.isBlock0Config(c), true); const s = B.readSchedule(b); assert.equal(s.startBps, 9000); assert.ok(Math.abs(s.endBps - tax) <= 2, `${tag}: ends at the tax (${s.endBps})`); assert.equal(s.periods, minutes); assert.equal(s.every, 60); }
  assert.throws(() => D._curveFor(9, 150, 200, 35_000, D.normalizeAddons({ block0: true, shield: { peakBps: 7500, minutes: 20 } })), /a Block 0 coin's Sniper Shield starts at 90% \(got 75%\)/, 'nothing less is ever built');
  // the same Shield from before the rule left the exception open: not a Block 0 config, and another config on chain
  const was = D.normalizeAddons({ shield: { peakBps: 9000, minutes: 10 } }); const old = D._curveFor(9, 150, 200, 35_000, was); assert.equal(old.enableFirstSwapWithMinFee, true); assert.equal(B.block0ConfigKind(old), ''); assert.equal(B.isBlock0Config(old), false);
  const now = rule({ shield: { peakBps: 9000, minutes: 10 } }); assert.notEqual(keyOf(now), keyOf(was), 'its own config'); assert.notEqual(keyOf(now), keyOf(rule({})), 'and not the config of a coin without a Shield');
  // what is not one: the first-swap exception open, another start, a linear schedule longer than a slot, the slot schedule on the timestamp clock, a rate limiter
  const slot = D._curveFor(9, 150, 200, 35_000, rule({})); assert.equal(B.block0ConfigKind(slot), 'slot'); assert.equal(B.block0ConfigKind({ ...slot, enableFirstSwapWithMinFee: true }), ''); assert.equal(B.block0ConfigKind({ ...slot, activationType: ActivationType.Timestamp }), '');
  const shieldCfg = D._curveFor(9, 150, 200, 35_000, now); assert.equal(B.block0ConfigKind({ ...shieldCfg, poolFees: { ...shieldCfg.poolFees, baseFee: { ...shieldCfg.poolFees.baseFee, baseFeeMode: 2 } } }), '', 'a rate limiter is not a Shield'); assert.equal(B.block0ConfigKind({}), ''); assert.equal(B.block0ConfigKind(null), '');
});

test('0️⃣ a fee is divided the way the program divides it: rounded up, a fifth to the protocol, a fifth of that to a referral', () => {
  assert.deepEqual(B.feeParts(10_000_000_000n, 9000), { total: 9_000_000_000n, trading: 7_200_000_000n, protocol: 1_800_000_000n, referral: 0n, net: 1_000_000_000n }, 'what Meteora\'s program charged a 10 SOL buy in the creation slot (block0-svm test)');
  assert.deepEqual(B.feeParts(10_000_000_000n, 200), { total: 200_000_000n, trading: 160_000_000n, protocol: 40_000_000n, referral: 0n, net: 9_800_000_000n }, 'and the same buy one slot later');
  const r = B.feeParts(10_000_000_000n, 9000, true); assert.equal(r.referral, 360_000_000n, '4% of the fee'); assert.equal(r.protocol, 1_440_000_000n); assert.equal(r.trading, 7_200_000_000n, 'the partner\'s part does not change'); assert.equal(Number(r.total - r.referral) / 1e10, 0.864, 'the least a block 0 buyer pays net: 86.4%');
  assert.equal(B.feeParts(1n, 9000).total, 1n, 'rounded UP: nothing is ever free'); assert.equal(B.feeParts(11n, 9000).total, 10n); assert.equal(B.feeParts(7n, 9000).protocol, 1n, 'the protocol share is rounded down');
});

test('0️⃣ one swap, three events: only the newest family is read, and only this pool\'s', () => {
  const { l } = coin(); const other = fresh(); const f = B.feeParts(2_500_000_000n, 9000);
  const tx = { meta: { innerInstructions: [{ index: 0, instructions: [...swapIxs(l.pool, { buy: true, input: 2_500_000_000n, output: 6_350_000_000_000n, trading: f.trading, protocol: f.protocol }), ...swapIxs(other, { buy: true, input: 9n, output: 9n, trading: 1n, protocol: 1n })] }] } };
  const got = B.swapEvents(tx, l.pool, decodeEvent); assert.equal(got.length, 1, 'three events, one swap'); assert.equal(got[0].family, 3);
  assert.deepEqual({ buy: got[0].buy, input: got[0].input, output: got[0].output, trading: got[0].trading, protocol: got[0].protocol, referral: got[0].referral }, { buy: true, input: 2_500_000_000n, output: 6_350_000_000_000n, trading: f.trading, protocol: f.protocol, referral: 0n });
  // an SDK that does not know EvtSwap3 yet still reads the swap once, from EvtSwap2
  const old = bytes => { const ev = decodeEvent(bytes); return ev && /3/.test(ev.name) ? null : ev; }; const g2 = B.swapEvents(tx, l.pool, old); assert.equal(g2.length, 1); assert.equal(g2[0].family, 2); assert.equal(g2[0].input, 2_500_000_000n); assert.equal(g2[0].trading, f.trading);
  const oldest = bytes => { const ev = decodeEvent(bytes); return ev && /[23]/.test(ev.name) ? null : ev; }; const g1 = B.swapEvents(tx, l.pool, oldest); assert.equal(g1.length, 1); assert.equal(g1[0].family, 1); assert.equal(g1[0].input, 2_500_000_000n); assert.equal(g1[0].output, 6_350_000_000_000n);
  assert.deepEqual(B.swapEvents(tx, l.pool, null), [], 'no coder, no events: the balances are read instead'); assert.deepEqual(B.swapEvents({ meta: {} }, l.pool, decodeEvent), []);
});

test('0️⃣ a buy in the creation block, read from the program\'s events: who, how much, how many tokens, the fee and its split', () => {
  const c = coin(); const wallet = fresh(); const { tx, sig } = buyTx(c, { wallet, quote: 2_500_000_000n, tokens: 6_350_000_000_000n });
  const rows = B.readBlock0Tx(c.l, tx, { decodeEvent }); assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { sig, wallet, side: 'buy', quote: '2500000000', base: '6350000000000', fee: '2250000000', trading: '1800000000', protocol: '450000000', referral: '0', bps: 9000 });
  // the bot's fee payer is one wallet, the tokens land in another: the row names the wallet that holds the tokens and keeps the payer beside it
  const payer = fresh(); const two = B.readBlock0Tx(c.l, buyTx(c, { wallet, payer, quote: 1_000_000_000n, tokens: 2_000_000_000_000n }).tx, { decodeEvent }); assert.equal(two[0].wallet, wallet); assert.equal(two[0].payer, payer);
  // a buyer who names a referral account is paid a fifth of the protocol fee by the program
  const ref = B.readBlock0Tx(c.l, buyTx(c, { wallet, quote: 10_000_000_000n, tokens: 36_324_005_417_364n, referral: 1n }).tx, { decodeEvent }); assert.equal(ref[0].referral, '360000000'); assert.equal(ref[0].fee, '9000000000'); assert.equal(ref[0].bps, 9000);
  assert.deepEqual(B.readBlock0Tx(c.l, { meta: { err: { InstructionError: [0, 'Custom'] } } }, { decodeEvent }), [], 'a failed transaction bought nothing');
  assert.deepEqual(B.readBlock0Tx(c.l, { meta: { err: null, preTokenBalances: [], postTokenBalances: [] }, transaction: { signatures: ['x'], message: { accountKeys: [{ pubkey: new PublicKey(fresh()) }] } } }, { decodeEvent }), [], 'a transaction that only names the pool is not a swap');
});

test('0️⃣ with no event to read, the vaults say what moved and the fee is worked out at the rate the block charged', () => {
  const c = coin(); const wallet = fresh(); const rows = B.readBlock0Tx(c.l, buyTx(c, { wallet, quote: 10_000_000_000n, tokens: 36_324_005_417_364n, events: false }).tx, {});
  assert.equal(rows.length, 1); assert.equal(rows[0].est, 1, 'marked as worked out'); assert.equal(rows[0].wallet, wallet); assert.equal(rows[0].quote, '10000000000'); assert.equal(rows[0].base, '36324005417364'); assert.equal(rows[0].fee, '9000000000'); assert.equal(rows[0].trading, '7200000000');
  // the creation transaction itself can carry a buy: the base vault is new in it, so the buyer's own balance says how many tokens
  const first = B.readBlock0Tx(c.l, buyTx(c, { wallet: c.l.creatorWallet, quote: 1_000_000_000n, tokens: 3_900_000_000_000n, events: false, create: true, sig: c.l.signature }).tx, {}); assert.equal(first[0].create, 1); assert.equal(first[0].base, '3900000000000'); assert.equal(first[0].bps, 9000, 'on a Block 0 coin the creator\'s bundled buy pays 90% too');
  // what the block charged on other coins: the tax, or the Shield's peak (the Founder's Buy inside the creation paid the tax)
  assert.equal(B.block0RateBps({ feeBps: 300 }), 300); assert.equal(B.block0RateBps({ feeBps: 200, shield: { peakBps: 7500, minutes: 20 } }), 7500); assert.equal(B.block0RateBps({ feeBps: 200, shield: { peakBps: 7500, minutes: 20 }, founderBuy: { amountIn: '1' } }, { create: true }), 200); assert.equal(B.block0RateBps({ feeBps: 200, block0: { on: true } }, { create: true }), 9000);
  const plain = coin({ block0: { on: false }, feeBps: 200 }); const p = B.readBlock0Tx(plain.l, buyTx(plain, { quote: 10_000_000_000n, tokens: 263_000_000_000_000n, events: false, bps: 200 }).tx, {}); assert.equal(p[0].fee, '200000000'); assert.equal(p[0].bps, 200);
});

test('0️⃣ a sale in the creation block is charged on what comes out, and its traded amount is what left the pool plus the fee kept back', () => {
  const c = coin(); const seller = fresh(); const authority = 'FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM'; const gross = 1_000_000_000n; const f = B.feeParts(gross, 9000); const out = gross - f.total; const keys = [seller, c.vaults.base, c.vaults.quote, fresh()];
  const mk = events => ({ slot: 1, meta: { err: null, innerInstructions: events ? [{ index: 0, instructions: swapIxs(c.l.pool, { buy: false, input: 5_000_000_000_000n, output: out, trading: f.trading, protocol: f.protocol }) }] : [],
    preTokenBalances: [bal(1, c.l.mint, authority, 900n * 10n ** 12n), bal(2, SOL, authority, 5_000_000_000n), bal(3, c.l.mint, seller, 6_000_000_000_000n)], postTokenBalances: [bal(1, c.l.mint, authority, 905n * 10n ** 12n), bal(2, SOL, authority, 5_000_000_000n - out), bal(3, c.l.mint, seller, 1_000_000_000_000n)] },
    transaction: { signatures: ['sellsig'], message: { accountKeys: keys.map(k => ({ pubkey: new PublicKey(k) })) } } });
  const a = B.readBlock0Tx(c.l, mk(true), { decodeEvent })[0]; assert.equal(a.side, 'sell'); assert.equal(a.wallet, seller); assert.equal(a.base, '5000000000000'); assert.equal(a.quote, String(gross)); assert.equal(a.fee, String(f.total)); assert.equal(a.bps, 9000);
  const b = B.readBlock0Tx(c.l, mk(false), {})[0]; assert.equal(b.side, 'sell'); assert.equal(b.est, 1); assert.equal(b.quote, String(gross), 'the vault paid out 10%, so 100% was traded'); assert.equal(b.fee, String(f.total));
});

test('0️⃣ the record: the slot, the rows (largest first, capped), the totals of all of them, and final only when everything was read after finality', () => {
  const c = coin(); const row = (wallet, quote, tokens, side = 'buy') => { const f = B.feeParts(quote, 9000); return { sig: fresh(), wallet, side, quote: String(quote), base: String(tokens), fee: String(f.total), trading: String(f.trading), protocol: String(f.protocol), referral: '0', bps: 9000 }; };
  const w1 = fresh(), w2 = fresh(); const rows = [row(w1, 2_000_000_000n, 5n * 10n ** 12n), row(w2, 2_500_000_000n, 6n * 10n ** 12n), row(w1, 500_000_000n, 1n * 10n ** 12n), row(w2, 100_000_000n, 2n * 10n ** 12n, 'sell')];
  const r = B.buildRecord(c.l, { slot: 412_000_003, rows, final: true, complete: true, at: 1_796_300_040 });
  assert.equal(r.on, true); assert.equal(r.feeBps, 9000); assert.equal(r.slot, 412_000_003); assert.equal(r.final, true); assert.equal(r.n, 4); assert.equal(r.more, 0); assert.equal(r.rows[0].quote, '2500000000', 'largest first');
  assert.deepEqual(r.buys, { n: 3, wallets: 2, quote: '5000000000', base: '12000000000000' }); assert.deepEqual(r.sells, { n: 1, quote: '100000000', base: '2000000000000' });
  assert.equal(r.fees.total, '4590000000'); assert.equal(r.fees.trading, '3672000000'); assert.equal(r.fees.protocol, '918000000'); assert.equal(r.volume, '5100000000');
  assert.equal(B.buildRecord(c.l, { slot: 1, rows, final: false }).final, false, 'read before the block was final'); assert.equal(B.buildRecord(c.l, { slot: 1, rows, final: true, complete: false }).final, false, 'the list of transactions was cut short'); const cut = B.buildRecord(c.l, { slot: 1, rows, final: true, unread: 2 }); assert.equal(cut.final, false); assert.equal(cut.more, 2);
  const capped = B.buildRecord(c.l, { slot: 1, rows, final: true, cap: 2 }); assert.equal(capped.rows.length, 2); assert.equal(capped.more, 2); assert.equal(capped.buys.quote, '5000000000', 'the totals are of every row, kept or not'); assert.equal(capped.final, true);
  assert.equal(B.buildRecord({ ...c.l, block0: { on: false } }, { slot: 1, rows: [] }).on, false); assert.equal('feeBps' in B.buildRecord({ ...c.l, block0: { on: false } }, { slot: 1, rows: [] }), false);
});

test('0️⃣ reading a creation block from the chain: the slot of the creation, the pool\'s transactions in it, nothing after it', async () => {
  const c = coin(); const bundle = [fresh(), fresh(), fresh()]; const create = { sig: c.l.signature, slot: 412_000_003, tx: { meta: { err: null, innerInstructions: [], preTokenBalances: [], postTokenBalances: [] }, transaction: { signatures: [c.l.signature], message: { accountKeys: [{ pubkey: new PublicKey(c.l.creatorWallet) }] } } } };
  const b = bundle.map((w, i) => { const x = buyTx(c, { wallet: w, quote: BigInt(2 + i) * 1_000_000_000n, tokens: BigInt(7 - i) * 10n ** 12n }); return { sig: x.sig, slot: 412_000_003, tx: x.tx }; });
  const failed = { sig: fresh() + 'f', slot: 412_000_003, err: { InstructionError: [2, { Custom: 6001 }] }, tx: null }; const later = Array.from({ length: 5 }, (_, i) => { const x = buyTx(c, { quote: 1_000_000_000n, tokens: 10n ** 13n, bps: 200 }); return { sig: x.sig, slot: 412_000_004 + i, tx: x.tx }; });
  const early = { sig: fresh() + 'e', slot: 412_000_001, err: { InstructionError: [0, 'Custom'] }, tx: null }; /* a bot that fired before the pool existed */
  const { conn, calls } = chain([early, create, ...b, failed, ...later]);
  const r = await B.scanBlock0(c.l, { conn, decodeEvent, now: () => 1_796_300_060 }); assert.equal(r.ok, true); const rec = r.record;
  assert.equal(rec.slot, 412_000_003); assert.equal(rec.final, true); assert.equal(rec.complete, true); assert.equal(rec.n, 3, 'the creation itself is no swap, the failed one bought nothing, the later ones are another block');
  assert.deepEqual(rec.buys, { n: 3, wallets: 3, quote: '9000000000', base: '18000000000000' }); assert.equal(rec.fees.total, '8100000000'); assert.equal(rec.at, 1_796_300_060);
  assert.deepEqual(calls.parsed, [create.sig, ...b.map(x => x.sig)], 'only the creation slot\'s successful transactions are fetched, oldest first'); assert.equal(calls.pages.length, 1);
  // a busy coin read late: the signatures are paged back until the creation slot is behind
  const many = Array.from({ length: 7 }, (_, i) => ({ sig: `late${i}`.padEnd(40, 'x'), slot: 412_000_100 + i, tx: null })); const paged = chain([create, ...b, ...many]); const r2 = await B.scanBlock0(c.l, { conn: paged.conn, decodeEvent, pageSize: 3 });
  assert.equal(r2.record.n, 3); assert.equal(r2.record.complete, true); assert.ok(paged.calls.pages.length >= 3); assert.equal(paged.calls.pages[1].before, 'late4'.padEnd(40, 'x'), 'the next page starts after the last signature of the one before');
  const short = await B.scanBlock0(c.l, { conn: chain([create, ...b, ...many]).conn, decodeEvent, pageSize: 3, maxPages: 1 }); assert.equal(short.record.complete, false); assert.equal(short.record.final, false, 'not everything could be listed: read again later');
  const few = await B.scanBlock0(c.l, { conn: chain([create, ...b]).conn, decodeEvent, maxTx: 2 }); assert.equal(few.record.final, false); assert.equal(few.record.more, 2);
  const soon = await B.scanBlock0(c.l, { conn: chain([create, ...b], { status: 'confirmed' }).conn, decodeEvent }); assert.equal(soon.record.final, false, 'confirmed is not final'); assert.equal(soon.record.n, 3);
  assert.deepEqual(await B.scanBlock0(c.l, { conn: chain([]).conn }), { ok: false, reason: 'the creation transaction is not on the chain yet' });
  assert.deepEqual(await B.scanBlock0({ ...c.l, signature: '' }, { conn: chain([]).conn }), { ok: false, reason: 'no creation transaction on file' });
  const adopted = await B.scanBlock0({ ...c.l, signature: '' }, { conn: chain([create, ...b]).conn, decodeEvent, activationSlot: 412_000_003 }); assert.equal(adopted.record.n, 3, 'a Block 0 coin without its signature on file: the pool\'s activation point is the creation slot');
  const flaky = chain([create, { ...b[0], fail: 2 }]); const r3 = await B.scanBlock0(c.l, { conn: flaky.conn, decodeEvent, pause: 1 }); assert.equal(r3.record.n, 1, 'a rate-limited read is tried again'); const dead = chain([create, { ...b[0], fail: 9 }]); const r4 = await B.scanBlock0(c.l, { conn: dead.conn, decodeEvent, pause: 1 }); assert.equal(r4.record.final, false); assert.equal(r4.record.more, 1, 'a transaction that could not be fetched keeps the record open');
});

test('0️⃣ what the pages get: the tag on a market row and the whole view of the creation block', () => {
  const c = coin(); const w = [fresh(), fresh()]; const rows = [buyTx(c, { wallet: w[0], quote: 2_500_000_000n, tokens: 6_350_000_000_000n }), buyTx(c, { wallet: w[1], quote: 1_200_000_000n, tokens: 2_950_000_000_000n, referral: 1n }), buyTx(c, { wallet: c.l.creatorWallet, quote: 1_000_000_000n, tokens: 2_400_000_000_000n, create: true, sig: c.l.signature })].flatMap(x => B.readBlock0Tx(c.l, x.tx, { decodeEvent }));
  assert.equal(B.block0Tag({}, SUPPLY), null, 'a coin from before the record'); assert.deepEqual(B.block0Tag({ block0: { on: true } }, SUPPLY), { on: true, feeBps: 9000 }, 'launched, not read yet'); assert.deepEqual(B.block0Tag({ block0: { on: false } }, SUPPLY), { on: false });
  const l = { ...c.l, block0: B.buildRecord(c.l, { slot: 412_000_003, rows, final: true, at: 1_796_300_050 }) };
  assert.deepEqual(B.block0Tag(l, SUPPLY), { on: true, feeBps: 9000, slot: 412_000_003, buys: 3, wallets: 3, supplyBps: 117, final: true });
  assert.equal(B.block0View({ pool: 'p' }).state, 'none'); assert.equal(B.block0View({ ...c.l, block0: { on: true } }).state, 'pending');
  const v = B.block0View(l, { supplyRaw: SUPPLY, baseDecimals: 6, quoteUsd: 200 }); assert.equal(v.state, 'ready'); assert.equal(v.on, true); assert.equal(v.feeBps, 9000); assert.equal(v.taxBps, 200); assert.equal(v.buys, 3); assert.equal(v.buyers, 3);
  assert.equal(v.quote, 4.7); assert.equal(v.quoteUsd, 940); assert.equal(v.base, 11_700_000); assert.equal(Number(v.supplyPct.toFixed(4)), 1.17); assert.equal(Number(v.fees.total.toFixed(9)), 4.23); assert.equal(Number(v.fees.module.toFixed(9)), 3.384); assert.equal(Number(v.fees.referral.toFixed(9)), 0.0432); assert.equal(Number((v.fees.module + v.fees.protocol + v.fees.referral).toFixed(9)), 4.23);
  assert.equal(v.rows[0].wallet, w[0], 'largest first'); assert.equal(v.rows[0].feePct, 90); assert.equal(v.rows[0].quoteUsd, 500); assert.equal(v.rows[1].back, 0.0432, 'what the referral paid back'); const mine = v.rows.find(r => r.creator); assert.equal(mine.create, true, 'the creator\'s buy inside the creation transaction is marked'); assert.equal(mine.feePct, 90);
  assert.equal(v.wallets.length, 3); assert.equal(v.wallets[0].wallet, w[0]); assert.equal(v.wallets.find(x => x.creator).wallet, c.l.creatorWallet);
});

test('0️⃣ volume read from fees: the creation block is counted at what was traded there, not at 45 times it', () => {
  const c = coin(); const rows = B.readBlock0Tx(c.l, buyTx(c, { quote: 10_000_000_000n, tokens: 36_324_005_417_364n }).tx, { decodeEvent }); const l = { ...c.l, block0: B.buildRecord(c.l, { slot: 1, rows, final: true }) };
  assert.deepEqual(B.block0Counted(l), { tradingQuote: 7.2, feesQuote: 9, volumeQuote: 10 }); assert.equal(B.block0Counted({ ...l, block0: { ...l.block0, final: false } }), null, 'not until the record is final'); assert.equal(B.block0Counted({ ...l, block0: { ...l.block0, on: false } }), null, 'a coin without the fee needs no correction');
  // the pool's counters after that 10 SOL buy at 90% and one 10 SOL buy at the 2% tax a slot later (the figures Meteora's program produced in the block0-svm test)
  const counters = { tradingQuoteRaw: 7_200_000_000n + 160_000_000n, protocolQuoteRaw: 1_800_000_000n + 40_000_000n, feeBps: 200, quoteDecimals: 9 };
  assert.equal(Math.round(CM.volumeFromFees(counters).volumeQuote), 460, 'read as if every fee were the tax: 460 SOL'); assert.equal(Number(CM.volumeFromFees({ ...counters, block0: B.block0Counted(l) }).volumeQuote.toFixed(9)), 20, 'what was traded: 20 SOL');
  assert.equal(CM.volumeFromFees({ ...counters, block0: 'unread' }).volumeQuote, 0, 'a Block 0 coin whose creation block is not on record gives no volume from its counters'); assert.equal(Number(CM.volumeFromFees({ ...counters, block0: 'unread' }).feesQuote.toFixed(9)), 9.2, 'its fees are still its fees');
  assert.equal(Number(B.volumeWithBlock0({ fees: 7.36, rate: 0.02, b0Fees: 7.2, b0Volume: 10 }).toFixed(9)), 18, 'the creation block at its 10 SOL, the other 0.16 SOL of fees at the 2% tax'); assert.equal(B.volumeWithBlock0({ fees: 3.6, rate: 0.02, b0Fees: 7.2, b0Volume: 10 }), 5, 'half of the creation block\'s fees are in this figure: half of its volume');
  assert.equal(B.volumeWithBlock0({ fees: 1, rate: 0.02 }), 50); assert.equal(B.volumeWithBlock0({ fees: 1, rate: 0 }), 0);
});

test('0️⃣ the record is kept on the launch, read until it is final and never again; a coin from before it is left alone', async () => {
  const c = coin(); const old = coin({ block0: undefined }); delete old.l.block0; const off = coin({ block0: { on: false } });
  fs.writeFileSync(process.env.SOLANA_LAUNCHES_FILE, JSON.stringify([c.l, old.l, off.l])); D._resetBlock0ForTest();
  const x = buyTx(c, { quote: 3_000_000_000n, tokens: 9n * 10n ** 12n }); const create = { sig: c.l.signature, slot: 412_000_003, tx: { meta: { err: null, innerInstructions: [], preTokenBalances: [], postTokenBalances: [] }, transaction: { signatures: [c.l.signature], message: { accountKeys: [{ pubkey: new PublicKey(c.l.creatorWallet) }] } } } };
  const soon = chain([create, { sig: x.sig, slot: 412_000_003, tx: x.tx }], { status: 'confirmed' }); const r1 = await D.refreshBlock0(c.l.pool, { _deps: { conn: soon.conn, decodeEvent } });
  assert.equal(r1.ok, true); assert.equal(r1.record.final, false); assert.equal(r1.record.tries, 1); assert.equal(D.block0Due(D.listLaunches().find(l => l.pool === c.l.pool)), true, 'still to be read');
  const done = chain([create, { sig: x.sig, slot: 412_000_003, tx: x.tx }]); const r2 = await D.refreshBlock0(c.l.pool, { _deps: { conn: done.conn, decodeEvent } }); assert.equal(r2.record.final, true); assert.equal('tries' in r2.record, false);
  const onFile = JSON.parse(fs.readFileSync(process.env.SOLANA_LAUNCHES_FILE, 'utf8')).find(l => l.pool === c.l.pool); assert.equal(onFile.block0.final, true); assert.equal(onFile.block0.on, true); assert.equal(onFile.block0.buys.quote, '3000000000'); assert.equal(onFile.block0.fees.total, '2700000000');
  const again = chain([]); const r3 = await D.refreshBlock0(c.l.pool, { _deps: { conn: again.conn, decodeEvent } }); assert.equal(r3.cached, true); assert.equal(again.calls.statuses, 0, 'a final record is never read again'); assert.equal(D.block0Due(D.listLaunches().find(l => l.pool === c.l.pool)), false);
  assert.deepEqual(D.marketRowStatic(D.listLaunches().find(l => l.pool === c.l.pool)).block0, { on: true, feeBps: 9000, slot: 412_000_003, buys: 1, wallets: 1, supplyBps: 90, final: true });
  const r4 = await D.refreshBlock0(old.l.pool, { _deps: { conn: again.conn } }); assert.equal(r4.ok, false); assert.match(r4.reason, /before the Block 0 record existed/); assert.equal(again.calls.statuses, 0); assert.equal(D.marketRowStatic(D.listLaunches().find(l => l.pool === old.l.pool)).block0, null);
  // every new coin's creation block is read, with the fee or without: here a coin without it, where the block paid the 2% tax
  const y = buyTx(off, { quote: 4_000_000_000n, tokens: 110n * 10n ** 12n, bps: 200 }); const create2 = { ...create, sig: off.l.signature, tx: { ...create.tx, transaction: { signatures: [off.l.signature], message: create.tx.transaction.message } } };
  const r5 = await D.refreshBlock0(off.l.pool, { _deps: { conn: chain([create2, { sig: y.sig, slot: 412_000_003, tx: y.tx }]).conn, decodeEvent } }); assert.equal(r5.record.on, false); assert.equal(r5.record.fees.total, '80000000'); assert.equal(r5.record.rows[0].bps, 200);
  assert.deepEqual(D.marketRowStatic(D.listLaunches().find(l => l.pool === off.l.pool)).block0, { on: false, slot: 412_000_003, buys: 1, wallets: 1, supplyBps: 1100, final: true });
  const price = async () => 200; const view = await D.block0Of(c.l.pool, { _deps: { price } }); assert.equal(view.state, 'ready'); assert.equal(view.buys, 1); assert.equal(view.quoteUsd, 600); assert.equal(view.fees.total, 2.7); assert.equal(view.rows[0].feePct, 90);
  assert.equal((await D.block0Of(old.l.pool, { _deps: { price } })).state, 'none', 'a coin from before the record: nothing to show'); assert.equal(await D.block0Of(fresh(), { _deps: { price } }), null, 'an unknown pool');
  assert.equal(D.watchBlock0(c.l.pool), false, 'SOLANA_BLOCK0_SCAN=0: no background reads');
});

test('0️⃣ the chart: a swap of the creation block is drawn at what reached the curve, not at ten times the price', async () => {
  const c = coin(); const sniper = fresh(); const x = buyTx(c, { wallet: sniper, quote: 10_000_000_000n, tokens: 36_324_005_417_364n }); const T = Math.floor(Date.now() / 60_000) * 60 - 600; /* a whole minute, ten minutes ago: the coins are young and each one's trades share a candle */
  const rows = B.readBlock0Tx(c.l, x.tx, { decodeEvent }); const withRecord = { ...c.l, createdAt: T + 2, block0: B.buildRecord(c.l, { slot: 412_000_003, rows, final: true }) }; const waiting = coin({ createdAt: T + 2 });
  assert.deepEqual([...B.block0Prices(withRecord).entries()], [[x.sig, 1 / 36_324_005.417364]], 'a 10 SOL buy at 90%: 1 SOL reached the curve'); assert.equal(B.block0Prices({ block0: { on: true } }).size, 0);
  fs.writeFileSync(process.env.SOLANA_LAUNCHES_FILE, JSON.stringify([withRecord, waiting.l])); await new Promise(r => setTimeout(r, 30)); D.listLaunches();
  const trade = (signature, timestamp, quoteAmount, baseAmount) => ({ signature, timestamp, side: 'buy', trader: sniper, baseAmount, quoteAmount });
  // what the indexer keeps of the two buys Meteora's program filled in the block0-svm test: 10 SOL in block 0 (36.3M tokens), 10 SOL a slot later (263.8M tokens)
  D.ingestTrades(withRecord, [trade(x.sig, T, 10, 36_324_005.417364), trade(fresh(), T + 1, 10, 263_753_488.312145)]);
  const [candle] = D.candlesFor(withRecord.pool, 60, 10, 1); assert.equal(candle.open, 1 / 36_324_005.417364, 'opens at the curve\'s price'); assert.equal(candle.close, 10 / 263_753_488.312145); assert.ok(candle.high < 4e-8, `no tenfold spike (high ${candle.high})`); assert.equal(candle.volume, 20, 'the volume is still what was spent');
  // a Block 0 coin in the seconds before its creation block is read: the trades up to the launch being recorded are left out rather than drawn at the wrong price
  D.ingestTrades(waiting.l, [trade(fresh(), T, 10, 36_324_005.417364), trade(fresh(), T + 5, 1, 26_000_000)]);
  await withEnv('SOLANA_BLOCK0_SCAN', '1', () => { const early = D.candlesFor(waiting.l.pool, 60, 10, 1); assert.equal(early.length, 1); assert.equal(early[0].open, 1 / 26_000_000); assert.equal(early[0].volume, 1); });
  // a record that is not coming holds nothing back (reads are off in this file): every coin is a Block 0 coin now, and none may lose its first trades for good
  const all = D.candlesFor(waiting.l.pool, 60, 10, 1); assert.equal(all.length, 1); assert.equal(all[0].open, 10 / 36_324_005.417364, 'drawn as the index has it'); assert.equal(all[0].volume, 11);
});

test('0️⃣ a record on its way is waited for, but not for ever: reads off, tries spent or a day gone, and the figures read the counters as they stand', async () => {
  const now = Math.floor(Date.now() / 1000); const young = coin({ createdAt: now - 3600 }).l;
  await withEnv('SOLANA_BLOCK0_SCAN', '1', () => {
    assert.equal(B.block0Waiting(young, now), true, 'an hour old and not read yet'); assert.equal(B.block0Waiting({ ...young, block0: { on: true, final: true } }, now), false, 'read'); assert.equal(B.block0Waiting({ ...young, block0: { on: false } }, now), false, 'a coin without the fee has nothing to wait for');
    assert.equal(B.block0Waiting({ ...young, block0: { on: true, tries: B.BLOCK0_MAX_TRIES - 1 } }, now), true); assert.equal(B.block0Waiting({ ...young, block0: { on: true, tries: B.BLOCK0_MAX_TRIES } }, now), false, 'tries spent');
    assert.equal(B.block0Waiting({ ...young, createdAt: now - B.BLOCK0_WAIT_S + 60 }, now), true); assert.equal(B.block0Waiting({ ...young, createdAt: now - B.BLOCK0_WAIT_S - 1 }, now), false, 'a day gone'); assert.equal(B.block0Waiting({ createdAt: now }, now), false, 'a coin from before the record');
  });
  assert.equal(B.block0Waiting(young, now), false, 'reads are off (SOLANA_BLOCK0_SCAN=0): nothing is on its way'); assert.equal(B.BLOCK0_MAX_TRIES, 12); assert.equal(B.BLOCK0_WAIT_S, 86_400);
  // three coins whose pools hold the same counters (a 10 SOL buy at 90% in block 0, a 10 SOL buy at the 2% tax after it): one read, one an hour old, one three days old
  const read = coin({ createdAt: now - 3600 }); read.l.block0 = B.buildRecord(read.l, { slot: 1, rows: B.readBlock0Tx(read.l, buyTx(read, { quote: 10_000_000_000n, tokens: 36_324_005_417_364n }).tx, { decodeEvent }), final: true });
  const old = coin({ createdAt: now - 3 * 86_400 }).l; const launches = [read.l, young, old];
  // the hourly pass over the pools' fee counters
  const deps = { conn: { getMultipleAccountsInfo: async keys => keys.map(() => ({ data: Buffer.alloc(8) })) }, decodeCurve: () => ({ poolState: { isMigrated: 0, metrics: { totalTradingQuoteFee: bn(7_360_000_000), totalProtocolQuoteFee: bn(1_840_000_000), totalTradingBaseFee: bn(0), totalProtocolBaseFee: bn(0) } } }), decodeDamm: () => null, prices: async () => new Map([[SOL, 100]]), byPool: {} };
  const counters = async () => { const snap = await CM.refreshChainMetrics({ launches, write: false, deps }); return launches.map(l => Number(snap.pools[l.pool].volumeQuote.toFixed(6))); };
  assert.deepEqual(await withEnv('SOLANA_BLOCK0_SCAN', '1', counters), [20, 0, 460], 'read: what was traded. On its way: nothing from fees yet. A day gone: the counters as they stand');
  assert.deepEqual(await counters(), [20, 460, 460], 'reads off: no coin is held at zero');
  // the daily history, from each coin's first claim (the partner's 7.36 SOL at $100)
  const H = await import('../solana/history.mjs'); fs.writeFileSync(process.env.SOLANA_LAUNCHES_FILE, JSON.stringify(launches)); await new Promise(r => setTimeout(r, 30)); D.listLaunches();
  fs.writeFileSync(path.join(dir, 'solana-payouts.json'), JSON.stringify(launches.map(l => ({ kind: 'claim', source: 'curve', pool: l.pool, at: now - 600, claimed: 7.36, quoteUsd: 100 }))));
  const dayVolume = () => Math.round(H.dailyHistory({ maxAgeMs: 0 }).totals.poolVolumeUsd); /* the volume the fees imply, before Jupiter's own figure is laid over it */
  assert.equal(await withEnv('SOLANA_BLOCK0_SCAN', '1', dayVolume), 1800 + 0 + 36_800, 'read: 18 SOL (the creation block at its 10, the rest at the tax). On its way: nothing yet. A day gone: 368 SOL, as before Block 0');
  assert.equal(dayVolume(), 1800 + 36_800 + 36_800, 'reads off');
});
