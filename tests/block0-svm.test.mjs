// 0️⃣ Block 0 against Meteora's OWN program: `npm run test:block0` (after `npm run block0:fixture`; without the fixture every test here
// skips itself and says why). The config is the one Ember builds (dbc.mjs curveFor), created by Ember's own builders, on a local bank
// that runs the Dynamic Bonding Curve binary Meteora's toolkit ships for its tests, at the program's mainnet address. Transactions sent
// before the bank moves on land in ONE slot, in order: a bundle. What is asserted is what the program did: its fee counters, the
// tokens it handed out, the events it emitted. Nothing here models the fee. No network, no keys of anyone's.
// Block 0 is the rule of every launch: the worlds here are built with it on (`addons: {}` is a coin from before the rule, for contrast),
// and the tests at the end run it beside the other add-ons a launch can carry, a Sniper Shield first among them.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { NATIVE_MINT, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import BN from 'bn.js';
import { DynamicBondingCurveClient, deriveDbcPoolAddress, ActivationType } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { svmMissing, startBank, serveBank } from './helpers/block0-svm.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-block0-svm-')); process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
process.env.SOLANA_LAUNCHES_FILE = path.join(dir, 'launches.json'); process.env.SOLANA_RPC_URL ||= 'https://rpc.invalid'; process.env.SOLANA_BLOCK0_SCAN = '0';
const missing = svmMissing(); const skip = missing ? `LiteSVM world not available: ${missing}` : false;
const D = await import('../solana/dbc.mjs'); const SDKX = await import('../solana/dbc-sdk.mjs'); const B0 = await import('../solana/block0.mjs'); const CM = await import('../solana/chain-metrics.mjs');
const SOL = n => BigInt(Math.round(n * 1e9)); const big = v => BigInt(v.toString());

/** A simulator is not given back before its process ends, so the tests share ONE bank (each world is its own platform, config and coins on it);
 *  `own` starts a private one, for the tests that read the bank's clock. */
let shared = null;
/** A bank, a platform that owns the config, and a coin's config built by Ember: `addons` as the studio sends them, `tweak` to bend the curve for a contrast. */
async function world({ addons = { block0: true }, tax = 200, tweak = c => c, own = false } = {}) {
  const B = own ? startBank() : (shared ||= startBank()); const { connection } = B; const client = new DynamicBondingCurveClient(connection, 'confirmed'); const platform = Keypair.generate(), creator = Keypair.generate(); for (const w of [platform, creator]) B.fund(w.publicKey, 1000);
  const ad = D.normalizeAddons(addons); const curve = tweak(D._curveFor(9, 150, tax, 35_000, ad)); const configKp = Keypair.generate();
  const built = await SDKX.buildConfigTx(client, { payer: platform.publicKey, config: configKp.publicKey, feeClaimer: platform.publicKey, leftoverReceiver: platform.publicKey, quoteMint: NATIVE_MINT, ...curve }, { hookProgram: null, transferFeeBps: ad.toll ? ad.toll.bps : 0 /* a toll coin: Token-2022 with a transfer fee, as prepareLaunch builds it */, quoteNeedsV2: false });
  await B.send(built.tx, [platform, configKp]); B.nextSlot(5);
  const wallet = (sol = 200) => { const k = Keypair.generate(); B.fund(k.publicKey, sol); return k; };
  const poolOf = async pool => { const s = await client.state.getPool(pool); return s.poolState || s; };
  const counters = async pool => { const p = await poolOf(pool); return { trading: big(p.metrics.totalTradingQuoteFee), protocol: big(p.metrics.totalProtocolQuoteFee), reserve: big(p.quoteReserve) }; };
  /** The launch transaction, by Ember's own builder; `firstBuy` puts a buy inside it, the way a Founder's Buy rides. */
  const launchTx = async ({ firstBuy = 0n } = {}) => { const mint = Keypair.generate(); const pool = deriveDbcPoolAddress(NATIVE_MINT, mint.publicKey, configKp.publicKey);
    const tx = await D.buildLaunchTx({ client, creator: creator.publicKey, configPk: configKp.publicKey, baseMint: mint.publicKey, name: 'Zero Hour', symbol: 'ZERO', uri: 'https://example.invalid/zero.json', addons: ad, founder: firstBuy > 0n ? { amountIn: firstBuy, minOut: 0n } : null }); return { tx, mint, pool }; };
  const launch = async opts => { const x = await launchTx(opts); const sig = await B.send(x.tx, [creator, x.mint]); return { ...x, sig, slot: B.history.get(sig).slot }; };
  const tokens = (mint, who) => B.tokenOf(getAssociatedTokenAddressSync(mint.publicKey, who.publicKey).toBase58())?.amount ?? 0n;
  /** A swap built by Meteora's SDK, as any bot or site would build it, and what the program's counters say it cost. */
  const swap = async (c, who, { amountIn, sell = false, referral = null }) => { const before = await counters(c.pool); const held = tokens(c.mint, who);
    const tx = await client.pool.swap({ owner: who.publicKey, pool: c.pool, amountIn: new BN(amountIn.toString()), minimumAmountOut: new BN(0), swapBaseForQuote: sell, referralTokenAccount: referral, payer: who.publicKey });
    const sig = await B.send(tx, [who]); const after = await counters(c.pool); return { sig, slot: B.history.get(sig).slot, trading: after.trading - before.trading, protocol: after.protocol - before.protocol, fee: after.trading - before.trading + after.protocol - before.protocol, reserve: after.reserve - before.reserve, tokens: tokens(c.mint, who) - held }; };
  const record = c => ({ pool: c.pool.toBase58(), mint: c.mint.publicKey.toBase58(), quoteMint: NATIVE_MINT.toBase58(), quoteDecimals: 9, quoteTicker: 'SOL', symbol: 'ZERO', feeBps: tax, creatorWallet: creator.publicKey.toBase58(), signature: c.sig, block0: { on: Boolean(ad.block0) }, ...(ad.shield ? { shield: ad.shield } : {}) });
  const decodeEvent = bytes => { try { return client.state.program.coder.events.decode(Buffer.from(bytes).toString('base64')); } catch { return null; } };
  return { B, connection, client, platform, creator, configKp, ad, curve, wallet, poolOf, counters, launchTx, launch, tokens, swap, record, decodeEvent };
}

test('0️⃣ Meteora\'s program accepts the config Ember builds for a Block 0 coin, and stores it as written', { skip }, async () => {
  const W = await world(); const cfg = await W.client.state.getPoolConfig(W.configKp.publicKey); const c = cfg.poolConfig || cfg; const b = c.poolFees.baseFee;
  assert.equal(b.cliffFeeNumerator.toString(), '900000000'); assert.equal(b.firstFactor, 1); assert.equal(b.secondFactor.toString(), '1'); assert.equal(b.thirdFactor.toString(), '880000000'); assert.equal(Number(b.baseFeeMode), 0);
  assert.equal(Number(c.activationType), ActivationType.Slot); assert.equal(Number(c.enableFirstSwapWithMinFee), 0); assert.equal(B0.isBlock0Config(c), true, 'read back from the chain, it is a Block 0 config');
  assert.equal(c.feeClaimer.toBase58(), W.platform.publicKey.toBase58(), 'the fees are the platform\'s to claim, as on every Ember coin'); assert.equal(Number(c.creatorTradingFeePercentage), 0);
});

test('0️⃣ a bundle: the creation and three buys in one slot. Every buy pays 90%, to the lamport, and only the other 10% buys tokens', { skip }, async () => {
  const W = await world(); const c = await W.launch(); const pool = await W.poolOf(c.pool); assert.equal(Number(pool.activationPoint), c.slot, 'the pool\'s activation point is the slot it was created in');
  let reserve = 0n; for (const sol of [10, 5, 2.5]) { const who = W.wallet(); const r = await W.swap(c, who, { amountIn: SOL(sol) }); const f = B0.feeParts(SOL(sol), 9000);
    assert.equal(r.slot, c.slot, 'same slot as the creation: a block 0 buy'); assert.equal(r.fee, f.total, `${sol} SOL in, ${Number(f.total) / 1e9} SOL fee`); assert.equal(r.trading, f.trading, '80% of the fee is the partner\'s'); assert.equal(r.protocol, f.protocol, '20% is Meteora\'s');
    assert.equal(r.reserve, SOL(sol) - f.total, 'a tenth of what was spent reached the curve'); assert.ok(r.tokens > 0n); reserve += r.reserve; }
  assert.equal(reserve, SOL(1.75), '17.5 SOL spent in block 0, 1.75 SOL on the curve');
  // what 10 SOL bought in block 0 is, to the token, what 1.0204 SOL buys on the same curve with no Block 0 (the amount that leaves exactly 1 SOL after a 2% tax)
  const W2 = await world(); const c2 = await W2.launch(); const first = await W2.swap(c2, W2.wallet(), { amountIn: SOL(10) });
  const P = await world({ addons: {} }); const p = await P.launch(); const fair = await P.swap(p, P.wallet(), { amountIn: 1_020_408_164n }); assert.equal(fair.slot, p.slot); assert.equal(fair.reserve, SOL(1)); assert.equal(first.tokens, fair.tokens);
});

test('0️⃣ the very next slot pays the tax, and so does every slot after it', { skip }, async () => {
  const W = await world(); const c = await W.launch(); const inBlock = await W.swap(c, W.wallet(), { amountIn: SOL(10) }); assert.equal(inBlock.fee, SOL(9));
  W.B.nextSlot(); const next = await W.swap(c, W.wallet(), { amountIn: SOL(10) }); assert.equal(next.slot, c.slot + 1); assert.equal(next.fee, SOL(0.2), '2% of 10 SOL'); assert.equal(next.trading, SOL(0.16)); assert.equal(next.protocol, SOL(0.04)); assert.equal(next.reserve, SOL(9.8));
  W.B.nextSlot(40); const later = await W.swap(c, W.wallet(), { amountIn: SOL(1) }); assert.equal(later.fee, SOL(0.02));
  for (const tax of [100, 300]) { const X = await world({ tax }); const x = await X.launch(); assert.equal((await X.swap(x, X.wallet(), { amountIn: SOL(1) })).fee, SOL(0.9), 'whatever the tax, block 0 is 90%'); X.B.nextSlot(); assert.equal((await X.swap(x, X.wallet(), { amountIn: SOL(1) })).fee, SOL(tax / 10_000)); }
});

test('0️⃣ a buy inside the creation transaction pays 90% too: the program\'s floor-fee exception is closed on a Block 0 coin', { skip }, async () => {
  const W = await world(); const before = W.B.lamports(W.creator.publicKey); const c = await W.launch({ firstBuy: SOL(4) }); const k = await W.counters(c.pool);
  assert.equal(k.trading + k.protocol, SOL(3.6), 'the creator\'s own bundled buy: 90% of 4 SOL'); assert.equal(k.reserve, SOL(0.4)); assert.ok(W.tokens(c.mint, W.creator) > 0n); assert.ok(before - W.B.lamports(W.creator.publicKey) >= Number(SOL(4)));
  // the contrast that shows the flag is what does it: on a Shield coin from before the rule (flag on) the same first buy rode at the 2% floor, as the Founder's Buy promised
  const S = await world({ addons: { shield: { peakBps: 9000, minutes: 10 }, founderBuy: true } }); const s = await S.launch({ firstBuy: SOL(4) }); const ks = await S.counters(s.pool); const floor = ks.trading + ks.protocol;
  assert.ok(floor >= SOL(0.08) && floor < SOL(0.0805), `the Shield's floor fee, a hair over 2% of 4 SOL (${Number(floor) / 1e9} SOL)`); const sniper = await S.swap(s, S.wallet(), { amountIn: SOL(4) }); assert.equal(sniper.fee, SOL(3.6), 'and the sniper behind it pays the Shield');
});

test('0️⃣ a buyer who names a referral account is paid a fifth of the protocol fee by the program: 86.4% is the least block 0 costs', { skip }, async () => {
  const W = await world(); const c = await W.launch(); const bot = W.wallet(); const side = Keypair.generate(); const ref = getAssociatedTokenAddressSync(NATIVE_MINT, side.publicKey);
  await W.B.send(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(bot.publicKey, ref, side.publicKey, NATIVE_MINT)), [bot]); /* a wrapped-SOL account the bot controls, opened in the same slot */
  const r = await W.swap(c, bot, { amountIn: SOL(10), referral: ref }); const f = B0.feeParts(SOL(10), 9000, true);
  assert.equal(r.slot, c.slot); assert.equal(r.trading, SOL(7.2), 'the partner\'s part is untouched'); assert.equal(r.protocol, f.protocol); assert.equal(r.protocol, SOL(1.44)); assert.equal(W.B.tokenOf(ref.toBase58()).amount, SOL(0.36), 'the referral account received 4% of the fee');
  assert.equal(r.reserve, SOL(1), 'and the buy itself is no cheaper: still a tenth on the curve');
});

test('0️⃣ selling in the creation block is charged 90% of what comes out', { skip }, async () => {
  const W = await world(); const c = await W.launch(); const bot = W.wallet(); const bought = await W.swap(c, bot, { amountIn: SOL(10) }); const before = W.B.lamports(bot.publicKey);
  const sold = await W.swap(c, bot, { amountIn: bought.tokens, sell: true }); assert.equal(sold.slot, c.slot); assert.equal(sold.reserve, -SOL(1) + 1n, 'the curve gives back the SOL it took, less a lamport of rounding');
  assert.ok(sold.fee >= SOL(0.9) - 2n && sold.fee <= SOL(0.9), `90% of that SOL is the fee (${sold.fee})`); const got = W.B.lamports(bot.publicKey) - before; assert.ok(got < Number(SOL(0.1)) && got > Number(SOL(0.09)), `in and out in block 0: 10 SOL became ${got / 1e9}`);
});

test('0️⃣ without Block 0 the same bundle pays the tax: this is what the rule changes', { skip }, async () => {
  const P = await world({ addons: {} }); const p = await P.launch(); const r = await P.swap(p, P.wallet(), { amountIn: SOL(10) }); assert.equal(r.slot, p.slot); assert.equal(r.fee, SOL(0.2)); assert.equal(r.reserve, SOL(9.8));
  const W = await world(); const c = await W.launch(); const b = await W.swap(c, W.wallet(), { amountIn: SOL(10) }); assert.ok(r.tokens > b.tokens * 6n, `10 SOL in the creation block: ${r.tokens} tokens without Block 0, ${b.tokens} with it`);
});

test('0️⃣ why the slot clock: the same schedule counted in seconds would still charge 90% in the blocks that share the creation\'s second', { skip }, async () => {
  const T = await world({ own: true, tweak: c => ({ ...c, activationType: ActivationType.Timestamp }) }); const t = await T.launch(); const t0 = T.B.time();
  T.B.nextSlot(); assert.equal(T.B.time(), t0, 'a slot is 400 ms: the next block carries the same second'); assert.equal((await T.swap(t, T.wallet(), { amountIn: SOL(1) })).fee, SOL(0.9), 'block 1 would be taxed too');
  T.B.nextSlot(2); assert.equal(T.B.time(), t0 + 1); assert.equal((await T.swap(t, T.wallet(), { amountIn: SOL(1) })).fee, SOL(0.02));
  const W = await world({ own: true }); const c = await W.launch(); W.B.nextSlot(); assert.equal(W.B.time(), t0); assert.equal((await W.swap(c, W.wallet(), { amountIn: SOL(1) })).fee, SOL(0.02), 'on the slot clock block 1 is free of it: exactly one block');
});

test('0️⃣ Ember\'s quote reads the same clock: 90% in the creation slot, the tax after, and it is what the program then fills', { skip }, async () => {
  const W = await world(); const c = await W.launch(); const quote = async () => { const st = await W.client.state.getPool(c.pool); const cfg = await W.client.state.getPoolConfig(W.configKp.publicKey); return D.quoteOnCurve({ st, cfg: cfg.poolConfig || cfg }, { swapBaseForQuote: false, amountIn: SOL(10).toString(), slippageBps: 0, point: new BN(await W.connection.getSlot()) }).q; };
  const q0 = await quote(); const r0 = await W.swap(c, W.wallet(), { amountIn: SOL(10) }); assert.equal(big(q0.outputAmount), r0.tokens, 'in the creation slot the quote is the 90% fill'); assert.equal(big(q0.tradingFee) + big(q0.protocolFee), SOL(9));
  W.B.nextSlot(); const q1 = await quote(); const r1 = await W.swap(c, W.wallet(), { amountIn: SOL(10) }); assert.equal(big(q1.outputAmount), r1.tokens, 'a slot later it is the 2% fill'); assert.equal(big(q1.tradingFee) + big(q1.protocolFee), SOL(0.2));
});

test('0️⃣ the creation block, read back from the chain: the record is the program\'s own counters, and the volume figure is what was traded', { skip }, async () => {
  const W = await world(); const c = await W.launch({ firstBuy: SOL(1) }); const wallets = [W.wallet(), W.wallet(), W.wallet()]; const spent = [SOL(2.5), SOL(2.5), SOL(2)];
  for (const [i, who] of wallets.entries()) await W.swap(c, who, { amountIn: spent[i] }); const atBlockEnd = await W.counters(c.pool);
  W.B.nextSlot(); for (let i = 0; i < 4; i++) { await W.swap(c, W.wallet(), { amountIn: SOL(3) }); W.B.nextSlot(2); } const end = await W.counters(c.pool);
  const l = W.record(c); const r = await B0.scanBlock0(l, { conn: W.connection, decodeEvent: W.decodeEvent }); assert.equal(r.ok, true); const rec = r.record;
  assert.equal(rec.slot, c.slot); assert.equal(rec.final, true); assert.equal(rec.n, 4, 'the creator\'s buy inside the creation and the three behind it; the four later buys are other blocks');
  assert.equal(BigInt(rec.fees.trading), atBlockEnd.trading, 'the partner\'s part, to the lamport'); assert.equal(BigInt(rec.fees.protocol), atBlockEnd.protocol); assert.equal(BigInt(rec.fees.total), SOL(7.2)); assert.equal(BigInt(rec.volume), SOL(8)); assert.equal(rec.buys.wallets, 4);
  const mine = rec.rows.find(x => x.wallet === W.creator.publicKey.toBase58()); assert.equal(mine.create, 1); assert.equal(mine.fee, String(SOL(0.9))); assert.equal(mine.bps, 9000); assert.equal('est' in mine, false, 'read from the program\'s event, not worked out');
  for (const [i, who] of wallets.entries()) { const row = rec.rows.find(x => x.wallet === who.publicKey.toBase58()); assert.equal(BigInt(row.quote), spent[i]); assert.equal(BigInt(row.base), W.tokens(c.mint, who)); assert.equal(row.bps, 9000); }
  // the same block with no event coder: the vaults' balances give the same figures
  const bare = (await B0.scanBlock0(l, { conn: W.connection, decodeEvent: null })).record; assert.equal(bare.fees.total, rec.fees.total); assert.equal(bare.buys.base, rec.buys.base); assert.equal(bare.volume, rec.volume); assert.ok(bare.rows.every(x => x.est === 1));
  // the pool's lifetime counters read as volume: 20 SOL was traded (8 in block 0, 12 after); read at the tax alone the counters would say 372
  const kept = { ...l, block0: rec }; const counters = { tradingQuoteRaw: end.trading, protocolQuoteRaw: end.protocol, feeBps: 200, quoteDecimals: 9 };
  assert.equal(Math.round(CM.volumeFromFees(counters).volumeQuote), 372); assert.equal(Number(CM.volumeFromFees({ ...counters, block0: B0.block0Counted(kept) }).volumeQuote.toFixed(6)), 20);
  const v = B0.block0View(kept, { supplyRaw: 10n ** 15n, baseDecimals: 6, quoteUsd: 150 }); assert.equal(v.buys, 4); assert.equal(v.quote, 8); assert.equal(v.fees.total, 7.2); assert.equal(v.rows.every(x => x.feePct === 90), true); assert.ok(v.supplyPct > 2 && v.supplyPct < 4, `8 SOL in block 0 holds ${v.supplyPct.toFixed(2)}% of the supply`);
});

test('0️⃣ a Sniper Shield on a Block 0 coin: the program stores the Shield\'s schedule from 90% with the exception closed, and the creator\'s own bundled buy pays 90%', { skip }, async () => {
  const W = await world({ addons: { block0: true, shield: { peakBps: 9000, minutes: 10 } } }); const cfg = await W.client.state.getPoolConfig(W.configKp.publicKey); const c0 = cfg.poolConfig || cfg; const b = c0.poolFees.baseFee;
  assert.equal(b.cliffFeeNumerator.toString(), '900000000'); assert.equal(Number(b.baseFeeMode), 1, 'exponential'); assert.equal(b.firstFactor, 10, 'ten periods'); assert.equal(b.secondFactor.toString(), '60', 'of sixty seconds');
  assert.equal(Number(c0.activationType), ActivationType.Timestamp); assert.equal(Number(c0.enableFirstSwapWithMinFee), 0, 'no floor fee for a buy inside the creation'); assert.equal(B0.block0ConfigKind(c0), 'shield', 'read back from the chain, it is a Block 0 config on a Shield\'s schedule');
  // the Founder's Buy is closed: the creator's buy inside the creation transaction pays 90%, and so does the bundle behind it
  const c = await W.launch({ firstBuy: SOL(4) }); const k = await W.counters(c.pool); assert.equal(k.trading + k.protocol, SOL(3.6), '90% of the creator\'s 4 SOL'); assert.equal(k.reserve, SOL(0.4));
  const bundled = await W.swap(c, W.wallet(), { amountIn: SOL(10) }); assert.equal(bundled.slot, c.slot); assert.equal(bundled.fee, SOL(9), 'a buy in the creation block: 90%'); assert.equal(bundled.reserve, SOL(1));
  // and the Shield goes on from there: the rest of the first minute at 90%, a step down every minute, the tax after ten
  W.B.nextSlot(); assert.equal((await W.swap(c, W.wallet(), { amountIn: SOL(1) })).fee, SOL(0.9), 'block 1 pays 90% too: that is the Shield, not Block 0');
  W.B.nextSlot(140); assert.equal((await W.swap(c, W.wallet(), { amountIn: SOL(1) })).fee, SOL(0.9), '56 seconds in: still the first period');
  W.B.nextSlot(15); const second = (await W.swap(c, W.wallet(), { amountIn: SOL(1) })).fee; assert.ok(second < SOL(0.7) && second > SOL(0.5), `the second minute: one step down (${Number(second) / 1e9} of 1 SOL)`);
  W.B.nextSlot(1500); const after = (await W.swap(c, W.wallet(), { amountIn: SOL(1) })).fee; assert.ok(after >= SOL(0.02) && after < SOL(0.0202), `after ten minutes: the tax, a hair over 2% (${Number(after) / 1e9})`);
  // the record of its creation block: two buys at 90%, the creator's marked as inside the launch transaction
  const r = await B0.scanBlock0(W.record(c), { conn: W.connection, decodeEvent: W.decodeEvent }); assert.equal(r.ok, true); assert.equal(r.record.on, true); assert.equal(r.record.n, 2); assert.equal(BigInt(r.record.fees.total), SOL(12.6)); assert.equal(BigInt(r.record.volume), SOL(14)); assert.ok(r.record.rows.every(x => x.bps === 9000));
  assert.equal(r.record.rows.find(x => x.wallet === W.creator.publicKey.toBase58()).create, 1);
});

test('0️⃣ whatever else the launch carries: the volatility fee, an airdrop on a shaped curve, a toll coin (Token-2022). Block 0 pays 90%, the next block the tax', { skip }, async () => {
  const rule = asked => B0.block0Rule(D.normalizeAddons(asked), asked); /* the add-ons exactly as prepareLaunch builds them under the rule */
  for (const [name, asked] of [['an airdrop on a Rocket curve with a Finisher', { airdropPct: 10, curveShape: 'rocket', finisherPct: 2 }], ['a toll coin', { toll: { bps: 200 } }], ['Gravity and a self-deepening pool after graduation', { gravity: { peakBps: 1000, multiple: 5, days: 30 }, compoundingBps: 5000 }]]) {
    const ad = rule(asked); assert.equal(ad.block0, true, name); const W = await world({ addons: ad }); const cfg = await W.client.state.getPoolConfig(W.configKp.publicKey); assert.equal(B0.block0ConfigKind(cfg.poolConfig || cfg), 'slot', `${name}: stored as a Block 0 config`);
    const c = await W.launch(); if (asked.toll) assert.equal(W.B.acct(c.mint.publicKey.toBase58()).owner, 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', 'the toll coin is a Token-2022 mint');
    const inBlock = await W.swap(c, W.wallet(), { amountIn: SOL(10) }); assert.equal(inBlock.slot, c.slot); assert.equal(inBlock.fee, SOL(9), `${name}: 90% in the creation block`); assert.equal(inBlock.reserve, SOL(1));
    W.B.nextSlot(); const next = await W.swap(c, W.wallet(), { amountIn: SOL(10) }); assert.equal(next.fee, SOL(0.2), `${name}: the tax from the next block on`);
  }
  // the volatility fee rides on top of the base fee: block 0 pays at least 90% (the cap is 99%), and afterwards the tax plus at most a fifth of it
  const V = await world({ addons: rule({ volatilityFee: true }) }); const vc = await V.client.state.getPoolConfig(V.configKp.publicKey); assert.equal(Number((vc.poolConfig || vc).poolFees.dynamicFee.initialized), 1, 'the dynamic fee is on in the stored config'); const v = await V.launch(); const first = await V.swap(v, V.wallet(), { amountIn: SOL(10) }); assert.equal(first.fee, SOL(9), 'the first swap of a pool has no volatility behind it: 90%');
  const second = await V.swap(v, V.wallet(), { amountIn: SOL(10) }); assert.equal(second.slot, v.slot); assert.ok(second.fee >= SOL(9) && second.fee <= SOL(9.9), `the next buy of the block: 90% and the volatility fee on top (${Number(second.fee) / 1e9} of 10 SOL)`);
  V.B.nextSlot(); const calm = await V.swap(v, V.wallet(), { amountIn: SOL(10) }); assert.ok(calm.fee >= SOL(0.2) && calm.fee <= SOL(0.24) + 2n, `a block later: the 2% tax plus at most a fifth of it (${Number(calm.fee) / 1e9} of 10 SOL), never a fifth of 90%`);
});

// ------------------------------------------------------------------ the doctor, as the command an operator types, with this bank as its RPC node
const root = fileURLToPath(new URL('../', import.meta.url));
const SYSTEM = Object.fromEntries(['SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'USERPROFILE', 'ComSpec'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
const doctor = (args, env) => new Promise(resolve => { const c = spawn(process.execPath, ['scripts/block0-doctor.mjs', '--sol-usd', '150', ...args], { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...SYSTEM, EMBER_NO_ENV_FILE: '1', SOLANA_BLOCK0_SCAN: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; }); c.on('exit', code => resolve({ code, out, err })); });
test('0️⃣ the doctor: it simulates a Block 0 config and a launch with a buy inside it, reads the program\'s own counters, and says 90% or refuses to say OK', { skip }, async t => {
  const W = await world(); const P = await world({ addons: {} }); const node = await serveBank(W.B); t.after(() => node.close());
  const home = fs.mkdtempSync(path.join(dir, 'doctor-')); const env = { SOLANA_RPC_URL: node.url, SOLANA_LAUNCHES_FILE: path.join(home, 'launches.json'), SOLANA_PLATFORM_PUBKEY: W.platform.publicKey.toBase58() };
  const configs = rows => fs.writeFileSync(path.join(home, 'solana-configs.json'), JSON.stringify(rows)); const row = (config, addons) => ({ key: 'k' + config.slice(0, 6), config, quoteMint: NATIVE_MINT.toBase58(), quoteTicker: 'SOL', feeBps: 200, addons, confirmed: true });
  // before the first Block 0 launch: the program accepts the config, and the charge is still to be shown
  configs([]); const first = await doctor([], env); assert.equal(first.code, 0, first.out + first.err); assert.match(first.out, /PASS\s+node\s+mainnet/); assert.match(first.out, /PASS\s+rule\s+every launch on this server is a Block 0 launch\. The schedule Ember writes: 90% for one period of one slot on the slot clock, then the tax \(1%, 2%, 2\.5%, 3%\); with a Sniper Shield, the Shield's own schedule from 90% \(10, 20, 30 min\); no floor fee for a buy inside the creation\./);
  assert.match(first.out, /PASS\s+config\s+the program accepts a Block 0 config for a 2% tax on SOL \(create_config2, simulated, [\d,]+ compute units\), and the same coin with a Sniper Shield from 90%, as a toll coin \(2% transfer fee\)\. \(No Curve Guard on this server: that config was not tried\.\)/); assert.match(first.out, /SKIP\s+on chain\s+this server has not created a Block 0 config yet/); assert.match(first.out, /SKIP\s+charge\s+needs a Block 0 config on the chain/); assert.match(first.out, /The charge itself is proven on this chain once the "charge" check passes/);
  // with the config the first launch created: a 0.01 SOL buy inside the creation, simulated, charged 0.009 SOL by the program
  configs([row(W.configKp.publicKey.toBase58(), { block0: true })]); const before = W.B.order.length; const ok = await doctor(['--json'], env); assert.equal(ok.code, 0, ok.out + ok.err); const doc = JSON.parse(ok.out); assert.equal(doc.ok, true);
  const by = Object.fromEntries(doc.checks.map(c => [c.check, c])); assert.equal(by['on chain'].status, 'PASS'); assert.equal(by.charge.status, 'PASS'); assert.equal(by.charge.data.buy, '10000000'); assert.equal(by.charge.data.fee, '9000000'); assert.equal(by.charge.data.partner, '7200000'); assert.equal(by.charge.data.protocol, '1800000'); assert.equal(by.charge.data.onCurve, '1000000');
  assert.match(by.charge.text, /the program charged 0\.009 SOL of a 0\.01 SOL buy placed inside the creation transaction \(90%\)/); assert.equal(W.B.order.length, before, 'simulations only: the doctor sent nothing');
  assert.equal(by.charge.data.kind, 'slot'); assert.equal(by['on chain'].data.rows[0].kind, 'slot'); assert.deepEqual(by.config.data.variants.map(v => [v.name, v.via, 'err' in v]), [['shield', 'config2', false], ['toll', 'config2', false]], 'the Shield\'s config and a toll coin\'s, each simulated and accepted'); assert.equal(by.rule.data.policy, 'all'); assert.deepEqual(by.rule.data.shield.map(x => [x.minutes, x.ok, x.start, x.clock, x.firstSwapAtFloor]), [[10, true, 9000, 'timestamp', false], [20, true, 9000, 'timestamp', false], [30, true, 9000, 'timestamp', false]]);
  const big = await doctor(['--buy', '5'], env); assert.match(big.out, /the program charged 4\.5 SOL of a 5 SOL buy/);
  // a Block 0 coin's Shield config: it reads back as one, and the buy inside its creation is charged 90% as well (the Founder's Buy is closed)
  const S = await world({ addons: { block0: true, shield: { peakBps: 9000, minutes: 20 } } }); configs([row(S.configKp.publicKey.toBase58(), { block0: true, shield: { peakBps: 9000, minutes: 20 } })]); const sh = JSON.parse((await doctor(['--json'], { ...env, SOLANA_PLATFORM_PUBKEY: S.platform.publicKey.toBase58() })).out); const bs = Object.fromEntries(sh.checks.map(c => [c.check, c]));
  assert.equal(bs['on chain'].status, 'PASS'); assert.equal(bs['on chain'].data.rows[0].kind, 'shield'); assert.equal(bs.charge.status, 'PASS', bs.charge.text); assert.equal(bs.charge.data.kind, 'shield'); assert.equal(bs.charge.data.fee, '9000000'); assert.match(bs.charge.text, /\(a Sniper Shield's schedule\)/);
  // a toll or guard coin's config is read back but not picked for the simulated launch
  configs([{ ...row(W.configKp.publicKey.toBase58(), { block0: true, toll: { bps: 200 } }) }]); const picky = await doctor([], env); assert.match(picky.out, /SKIP\s+charge\s+none of the Block 0 configs read is a plain coin on SOL/);
  // a config on file as Block 0 that is not one on the chain: the doctor says which, and does not say OK
  configs([row(P.configKp.publicKey.toBase58(), { block0: true })]); const bad = await doctor([], env); assert.equal(bad.code, 1); assert.match(bad.out, /FAIL\s+on chain\s+1 of 1 config\(s\) on file as Block 0 do not read back as one/); assert.match(bad.out, /NOT READY/);
  // turned off on this server: said, and nothing else changes
  const off = await doctor([], { ...env, SOLANA_BLOCK0: '0' }); assert.match(off.out, /WARN\s+rule\s+OFF on this server \(SOLANA_BLOCK0=0\)/);
  const optin = await doctor([], { ...env, SOLANA_BLOCK0: 'optin' }); assert.match(optin.out, /PASS\s+rule\s+the creator's choice on this server \(SOLANA_BLOCK0=optin\)/);
});
