// 0️⃣ Block 0 at the door: `npm run test:block0` (after `npm run block0:fixture`; without the fixture every test here skips itself and
// says why). The other program tests build a config from curveFor and the rule; these go through the door itself. prepareLaunch and
// submitLaunch are the two functions the studio, the agents and the sides call, and here they run whole, unstubbed, against a local
// bank that executes Meteora's own Dynamic Bonding Curve binary and answers as the RPC node: the platform creates the config, the
// creator signs the launch, the bank lands it. What is asserted is what is then on that chain: the config the pool was created with,
// and what the program charged a buy in the creation block. A launch is sent the way an agent sends it (no add-ons at all), the way
// the studio sends a Sniper Shield, and the two ways the rule refuses. No network beyond the bank, no keys of anyone's.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Keypair, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import BN from 'bn.js';
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { svmMissing, startBank, serveBank } from './helpers/block0-svm.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-block0-door-')); process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
const missing = svmMissing(); const skip = missing ? `LiteSVM world not available: ${missing}` : false;
const SOL_MINT = NATIVE_MINT.toBase58(); const SOL = n => BigInt(Math.round(n * 1e9)); const big = v => BigInt(v.toString());
let B = null, node = null, D = null, B0 = null, client = null; const platform = Keypair.generate();
if (!missing) {
  B = startBank(); node = await serveBank(B); B.fund(platform.publicKey, 100);
  // the server's own settings, pointed at the bank: its RPC node, its platform wallet, its files, and the pair's reference price (no price feed is reachable from a test)
  fs.writeFileSync(path.join(dir, 'quotes.json'), JSON.stringify({ chain: 'solana', quotes: [{ mint: SOL_MINT, ticker: 'SOL', name: 'Solana', decimals: 9, usdPrice: 150, enabled: true, engine: 'dbc' }] }));
  Object.assign(process.env, { SOLANA_RPC_URL: node.url, SOLANA_PLATFORM_KEYPAIR: JSON.stringify([...platform.secretKey]), SOLANA_LAUNCHES_FILE: path.join(dir, 'launches.json'), SOLANA_QUOTES_FILE: path.join(dir, 'quotes.json'), SOLANA_BLOCK0_SCAN: '0', SOLANA_LAUNCH_ENGINE: 'dbc' /* 🟣 the door of the curve program: new launches go to DLMM Pro by default, and that door has its own tests (tests/dlmm-launch.test.mjs) */ });
  for (const k of ['SOLANA_BLOCK0', 'SOLANA_RPC_URLS', 'SOLANA_RPC_WS_URL', 'SOLANA_LAUNCH_SIGNER_KEYPAIR', 'SOLANA_MODES_ALLOWED', 'SOLANA_FEE_BPS', 'SOLANA_LP_LOCK_DAYS', 'SOLANA_READ_ONLY']) delete process.env[k];
  D = await import('../solana/dbc.mjs'); B0 = await import('../solana/block0.mjs'); client = new DynamicBondingCurveClient(B.connection, 'confirmed');
}
test.after(async () => { await node?.close(); });

const body = (creator, over = {}) => ({ creatorWallet: creator.publicKey.toBase58(), name: 'Door', symbol: 'DOOR', uri: 'https://example.invalid/door.json', quoteMint: SOL_MINT, feeBps: 200, mode: 'holders', addons: {}, ...over });
/** The wallet's part: sign what prepareLaunch handed back, as the studio does, and hand it to submitLaunch. */
async function signAndSubmit(prep, creator) {
  const bytes = Buffer.from(prep.transaction, 'base64'); let signed;
  if (prep.versioned) { const v = VersionedTransaction.deserialize(bytes); v.sign([creator]); signed = Buffer.from(v.serialize()).toString('base64'); } else { const tx = Transaction.from(bytes); tx.partialSign(creator); signed = tx.serialize({ requireAllSignatures: false }).toString('base64'); }
  return D.submitLaunch({ launchId: prep.launchId, signedTransaction: signed });
}
const counters = async pool => { const s = await client.state.getPool(new PublicKey(pool)); const p = s.poolState || s; return { fee: big(p.metrics.totalTradingQuoteFee) + big(p.metrics.totalProtocolQuoteFee), reserve: big(p.quoteReserve) }; };
/** A buy built by Meteora's SDK, as any bot would build it, and what the program's own counters say it cost. */
async function buy(pool, sol) { const who = Keypair.generate(); B.fund(who.publicKey, 200); const before = await counters(pool);
  const tx = await client.pool.swap({ owner: who.publicKey, pool: new PublicKey(pool), amountIn: new BN(SOL(sol).toString()), minimumAmountOut: new BN(0), swapBaseForQuote: false, referralTokenAccount: null, payer: who.publicKey });
  const sig = await B.send(tx, [who]); const after = await counters(pool); return { slot: B.history.get(sig).slot, fee: after.fee - before.fee, reserve: after.reserve - before.reserve }; }
const configOf = async address => { const c = await client.state.getPoolConfig(new PublicKey(address)); return c.poolConfig || c; };

test('0️⃣ the door: a launch sent with no add-ons at all, as an agent sends it, lands as a Block 0 coin and the program charges its creation block 90%', { skip }, async () => {
  const creator = Keypair.generate(); B.fund(creator.publicKey, 50);
  const prep = await D.prepareLaunch(body(creator)); assert.deepEqual(prep.block0, { feeBps: 9000 }, 'the answer says so, though nothing asked for it'); assert.equal(prep.founderBuy, null);
  const cfg = await configOf(prep.config); assert.equal(B0.block0ConfigKind(cfg), 'slot', 'the config the platform created for this launch, read back from the chain'); assert.equal(Number(cfg.enableFirstSwapWithMinFee), 0); assert.equal(cfg.feeClaimer.toBase58(), platform.publicKey.toBase58());
  const out = await signAndSubmit(prep, creator); assert.equal(out.pool, prep.pool); const createdIn = B.history.get(out.signature).slot;
  const pool = await client.state.getPool(new PublicKey(prep.pool)); const p = pool.poolState || pool; assert.equal(p.config.toBase58(), prep.config, 'the pool was created with that config'); assert.equal(Number(p.activationPoint), createdIn, 'and its activation point is the slot it was created in');
  const bundled = await buy(prep.pool, 10); assert.equal(bundled.slot, createdIn, 'the bank has not moved: this buy is in the creation block'); assert.equal(bundled.fee, SOL(9), '90% of 10 SOL'); assert.equal(bundled.reserve, SOL(1));
  B.nextSlot(); const next = await buy(prep.pool, 10); assert.equal(next.fee, SOL(0.2), 'a block later: the 2% tax');
  // what the server keeps: the launch record says it, the config on file carries it, and the market row shows the tag
  const l = D.listLaunches().find(x => x.pool === prep.pool); assert.equal(l.block0.on, true); assert.equal(l.block0.feeBps, 9000); assert.equal(Boolean(l.shield), false);
  const onFile = D.knownConfigs().find(c => c.config === prep.config); assert.equal(onFile.addons.block0, true); assert.equal(onFile.confirmed, true); assert.equal(D.marketRowStatic(l).block0.on, true);
  // a second launch with the same parameters reuses that config: one config, many pools
  const again = await D.prepareLaunch(body(Keypair.generate(), { name: 'Door Two', symbol: 'DOOR2' })); assert.equal(again.config, prep.config);
});

test('0️⃣ the door: a Sniper Shield launch is a Block 0 coin on the Shield\'s own schedule, and a Founder\'s Buy flag sent with no amount is simply dropped', { skip }, async () => {
  const creator = Keypair.generate(); B.fund(creator.publicKey, 50);
  const prep = await D.prepareLaunch(body(creator, { name: 'Shielded', symbol: 'SHLD', addons: { shield: { peakBps: 9000, minutes: 10 }, founderBuy: true /* what a studio page opened before the rule still sends */ } }));
  assert.deepEqual(prep.block0, { feeBps: 9000 }); assert.equal(prep.founderBuy, null); const cfg = await configOf(prep.config); assert.equal(B0.block0ConfigKind(cfg), 'shield'); assert.equal(Number(cfg.enableFirstSwapWithMinFee), 0, 'no floor fee for a buy inside the creation');
  const out = await signAndSubmit(prep, creator); const createdIn = B.history.get(out.signature).slot; const bundled = await buy(prep.pool, 4); assert.equal(bundled.slot, createdIn); assert.equal(bundled.fee, SOL(3.6), '90% in the creation block');
  B.nextSlot(); assert.equal((await buy(prep.pool, 1)).fee, SOL(0.9), 'and the Shield goes on after it');
  const l = D.listLaunches().find(x => x.pool === prep.pool); assert.equal(l.block0.on, true); assert.deepEqual(l.shield, { peakBps: 9000, minutes: 10 }); assert.equal(Boolean(l.founderBuy), false);
});

test('0️⃣ the door: what the rule refuses is refused in words before anything reaches the chain', { skip }, async () => {
  const creator = Keypair.generate(); B.fund(creator.publicKey, 50); const sent = B.order.length; const configs = D.knownConfigs().length;
  await assert.rejects(D.prepareLaunch(body(creator, { addons: { shield: { peakBps: 7500, minutes: 20 } } })), /^Error: The Sniper Shield starts at 90%, not 75%: every launch here is a Block 0 launch/);
  await assert.rejects(D.prepareLaunch(body(creator, { addons: { shield: { peakBps: 9000, minutes: 20 }, founderBuy: true }, initialBuy: '1000000000' })), /^Error: Founder's Buy is closed: every launch here is a Block 0 launch/);
  assert.equal(B.order.length, sent, 'no transaction was sent'); assert.equal(D.knownConfigs().length, configs, 'and no config was created');
});

test('0️⃣ the door, with SOLANA_BLOCK0=optin: a launch that does not ask for it is built as launches were before the rule', { skip }, async () => {
  process.env.SOLANA_BLOCK0 = 'optin'; try {
    const creator = Keypair.generate(); B.fund(creator.publicKey, 50); const plain = await D.prepareLaunch(body(creator, { name: 'Plain', symbol: 'PLAIN' })); assert.equal(plain.block0, null); assert.equal(B0.block0ConfigKind(await configOf(plain.config)), '');
    const out = await signAndSubmit(plain, creator); const bundled = await buy(plain.pool, 10); assert.equal(bundled.slot, B.history.get(out.signature).slot); assert.equal(bundled.fee, SOL(0.2), 'the creation block pays the tax on such a coin');
    const asked = await D.prepareLaunch(body(Keypair.generate(), { name: 'Asked', symbol: 'ASKED', addons: { block0: true } })); assert.deepEqual(asked.block0, { feeBps: 9000 }); assert.notEqual(asked.config, plain.config);
  } finally { delete process.env.SOLANA_BLOCK0; }
});
