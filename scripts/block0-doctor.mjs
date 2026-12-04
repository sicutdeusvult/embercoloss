// 0️⃣ Block 0 doctor: a live check, from this machine, that the DEPLOYED Meteora program does with Ember's Block 0 configs what the tests
// show Meteora's toolkit build doing (tests/block0-svm.test.mjs). The tests run a binary on a local bank; this asks the chain itself.
// Block 0 is the rule of every launch, so this is the check to run after a deploy and before the first coin is launched on it.
// It is read-only: transactions are built and the RPC node is asked to SIMULATE them without signatures. Nothing is signed, nothing is
// sent, no SOL moves, no key is needed (the platform wallet's public key is enough).
//
//   npm run block0:doctor                  the checks, in words
//   npm run block0:doctor -- --buy 0.05    the size of the simulated buy inside the creation, in the pair token (default 0.01)
//   npm run block0:doctor -- --json        the report as one JSON document
//   npm run block0:doctor -- --sol-usd 150 the SOL price to size the test curve with, when the price feed cannot be reached from here
//
// What it checks, in order:
//   node      the RPC node answers, which cluster it is, and that Meteora's Dynamic Bonding Curve program is there
//   rule      who gets Block 0 on this server (every launch, the creator's choice, nobody), and the schedules Ember writes: the one-slot
//             schedule for each tax it offers, and the Sniper Shield's own schedule from 90% for each length it offers
//   config    the deployed program ACCEPTS them (simulated): the slot clock with one period of one slot at 90%, a Shield from 90% on the
//             timestamp clock, and the one-slot schedule on a toll coin (Token-2022 with a transfer fee) and, where this server has the
//             Curve Guard, on a transfer-hook coin; the first-swap exception off on each. Every launch is one of these.
//   on chain  every Block 0 config this server has created reads back from the chain as one
//   charge    on such a config: a coin created with a buy inside its creation transaction (simulated). The program's own fee counters
//             in the simulated pool must show 90% of that buy. Skipped until the first Block 0 config exists: the server creates it,
//             for about 0.01 SOL of rent, when the first launch reaches the wallet prompt (before the creator signs anything).
//   coins     the Block 0 coins on file and whether each one's creation block is on record
import { loadProjectEnv } from './load-env.mjs';
import { leave } from './leave.mjs';

if (process.env.EMBER_NO_ENV_FILE !== '1') loadProjectEnv();
const args = process.argv.slice(2); const flag = k => args.includes(k); const opt = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] || '') : ''; };
const asJson = flag('--json'); const report = []; const print = s => process.stdout.write(`${s}\n`); const say = s => { if (!asJson) print(s); };
if (asJson) console.log = (...a) => console.error(...a); /* --json answers ONE document on stdout: what the modules log while they load (the RPC pool, the launches file) goes to stderr */
/** Words fit to print: an address is its host, and an RPC address with a key in it never appears. */
const clean = s => String(s ?? '').replace(/\b(https?|wss?):\/\/([^\s/'"<>)]+)[^\s'"<>)]*/gi, (_, proto, host) => `${proto}://${host.replace(/^[^@]*@/, '')}/…`);
const note = (status, name, text, data = undefined) => { report.push({ check: name, status, text: clean(text), ...(data === undefined ? {} : { data }) }); say(`  ${status.padEnd(4)}  ${name.padEnd(9)} ${clean(text)}`); };
/** Run one check. `fn` answers the words for a PASS, or { warn } / { skip } / { fail } (with `data`); a throw is a FAIL with the reason. */
async function check(name, fn) { try { const r = await fn(); if (r && typeof r === 'object' && (r.warn || r.skip || r.fail)) note(r.fail ? 'FAIL' : r.warn ? 'WARN' : 'SKIP', name, r.fail || r.warn || r.skip, r.data); else if (r && typeof r === 'object') note('PASS', name, r.pass, r.data); else note('PASS', name, String(r)); } catch (e) { note('FAIL', name, String(e?.message || e).split('\n')[0].slice(0, 300)); } }

const { PublicKey, Keypair } = await import('@solana/web3.js'); const { NATIVE_MINT } = await import('@solana/spl-token'); const { deriveDbcPoolAddress } = await import('@meteora-ag/dynamic-bonding-curve-sdk');
const D = await import('../solana/dbc.mjs'); const SDKX = await import('../solana/dbc-sdk.mjs'); const B0 = await import('../solana/block0.mjs'); const G = await import('../solana/guard.mjs');
const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'; const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN'; const SOL = NATIVE_MINT.toBase58();
const pct = bps => `${bps / 100}%`; const sol = raw => Number(raw) / 1e9;
say(`Block 0 doctor · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`); say('  simulations only: nothing is signed, nothing is sent\n');

let conn = null, client = null, platform = null, mainnet = false, ready = false;
await check('node', async () => {
  conn = D.solanaConnection(); client = D.dbcClient(); const genesis = await conn.getGenesisHash(); const slot = await conn.getSlot(); mainnet = genesis === MAINNET;
  const program = await conn.getAccountInfo(new PublicKey(DBC)); if (!program?.executable) return { fail: `Meteora's Dynamic Bonding Curve program (${DBC}) is not an executable account on this node's cluster${mainnet ? '' : ' (this is not mainnet)'}.`, data: { genesis, slot } };
  ready = true; const data = { genesis, slot, mainnet };
  return mainnet ? { pass: `mainnet, slot ${slot.toLocaleString('en-US')}; the Dynamic Bonding Curve program is there.`, data } : { warn: `the node answers at slot ${slot.toLocaleString('en-US')} and the program is there, but this is not mainnet (genesis ${genesis.slice(0, 8)}…): what follows is true of THIS cluster's program.`, data };
});
const shieldMinutes = D.SHIELD_MINUTES; const shieldAddons = minutes => D.normalizeAddons({ block0: true, shield: { peakBps: B0.BLOCK0_FEE_BPS, minutes } });
await check('rule', async () => {
  const b = D.SOLANA_ECON.block0; const taxes = D.SOLANA_ECON.feeModes.map(m => m.bps); const mid = taxes.includes(200) ? 200 : taxes[0];
  const rows = taxes.map(tax => { const c = D._curveFor(9, 150, tax, D.SOLANA_ECON.graduateUsd, D.normalizeAddons({ block0: true })); const s = B0.readSchedule(c.poolFees.baseFee); return { tax, ok: B0.block0ConfigKind(c) === 'slot', start: s.startBps, end: s.endBps, periods: s.periods, every: s.every, clock: Number(c.activationType) === 0 ? 'slot' : 'timestamp', firstSwapAtFloor: Boolean(c.enableFirstSwapWithMinFee) }; });
  const shield = shieldMinutes.map(minutes => { const c = D._curveFor(9, 150, mid, D.SOLANA_ECON.graduateUsd, shieldAddons(minutes)); const s = B0.readSchedule(c.poolFees.baseFee); return { minutes, tax: mid, ok: B0.block0ConfigKind(c) === 'shield', start: s.startBps, end: s.endBps, periods: s.periods, every: s.every, clock: Number(c.activationType) === 0 ? 'slot' : 'timestamp', firstSwapAtFloor: Boolean(c.enableFirstSwapWithMinFee) }; });
  const data = { enabled: b.enabled, every: b.every, policy: b.policy, rows, shield };
  const bad = rows.filter(r => !r.ok || r.end !== r.tax); if (bad.length) return { fail: `the curve Ember builds for a ${pct(bad[0].tax)} tax is not a Block 0 schedule (${JSON.stringify(bad[0])}).`, data };
  const badShield = shield.filter(r => !r.ok || r.firstSwapAtFloor); if (badShield.length) return { fail: `the curve Ember builds for a ${badShield[0].minutes}-minute Sniper Shield is not a Block 0 schedule (${JSON.stringify(badShield[0])}).`, data };
  const words = `${pct(b.feeBps)} for one period of one slot on the slot clock, then the tax (${taxes.map(pct).join(', ')}); with a Sniper Shield, the Shield's own schedule from ${pct(b.feeBps)} (${shieldMinutes.join(', ')} min); no floor fee for a buy inside the creation.`;
  if (!b.enabled) return { warn: `OFF on this server (SOLANA_BLOCK0=0): no launch gets it, the studio hides it and a launch that asks for it is refused. The schedule it would write: ${words}`, data };
  return { pass: `${b.every ? 'every launch on this server is a Block 0 launch' : 'the creator\'s choice on this server (SOLANA_BLOCK0=optin)'}. The schedule Ember writes: ${words}`, data };
});
const tax = D.SOLANA_ECON.feeModes.find(m => m.default)?.bps || D.SOLANA_ECON.feeModes[0]?.bps || 200; const addons = D.normalizeAddons({ block0: true });
await check('config', async () => {
  if (!ready) return { skip: 'the node could not be read.' }; try { platform = D.platformPubkey(); } catch { return { skip: 'no platform wallet is configured here (SOLANA_PLATFORM_KEYPAIR, or SOLANA_PLATFORM_PUBKEY for a read-only check): a simulation needs an account that could pay the rent.' }; }
  const usd = Number(opt('--sol-usd')) || await D.jupiterUsdPrice(SOL).catch(() => 0) || 150;
  /** One config, simulated: Ember's own builder, no signature. `how` is what prepareLaunch hands the builder for such a coin. Answers { err, via, units }. */
  const simulate = async (ad, how = {}) => { const curve = D._curveFor(9, usd, tax, D.SOLANA_ECON.graduateUsd, ad); const built = await SDKX.buildConfigTx(client, { payer: platform, config: Keypair.generate().publicKey, feeClaimer: platform, leftoverReceiver: platform, quoteMint: NATIVE_MINT, ...curve }, { hookProgram: null, transferFeeBps: 0, quoteNeedsV2: false, ...how }); built.tx.feePayer = platform; const sim = await conn.simulateTransaction(built.tx); return { err: sim?.value?.err || null, via: built.via, units: sim?.value?.unitsConsumed ?? null, logs: (sim?.value?.logs || []).slice(-6) }; };
  const one = await simulate(addons); const data = { via: one.via, units: one.units, payer: platform.toBase58(), tax, variants: [] };
  if (one.err) { const named = await D.dbcErrorText(one.err).catch(() => JSON.stringify(one.err)); return { fail: `the program REFUSED a Block 0 config for a ${pct(tax)} tax on SOL: ${named}. Do not launch until this passes (SOLANA_BLOCK0=optin or 0 takes the rule off this server meanwhile).`, data: { ...data, err: one.err, logs: one.logs } }; }
  // the other coins a launch can be: each one's config must be accepted too, because under the rule each of them is a Block 0 config
  const minutes = shieldMinutes[0]; const toll = D.TOLL_DEFAULT_BPS;
  const variants = [[`with a Sniper Shield from ${pct(B0.BLOCK0_FEE_BPS)}`, 'shield', shieldAddons(minutes), {}], [`as a toll coin (${pct(toll)} transfer fee)`, 'toll', D.normalizeAddons({ block0: true, toll: { bps: toll } }), { transferFeeBps: toll }],
    ...(G.GUARD.enabled ? [['with a Curve Guard', 'guard', D.normalizeAddons({ block0: true, guard: { maxBps: G.GUARD_MAX_BPS[0] } }), { hookProgram: G.GUARD.programKey }]] : [])];
  for (const [words, name, ad, how] of variants) { let r; try { r = await simulate(ad, how); } catch (e) { r = { err: String(e?.message || e).slice(0, 200), via: '', units: null, logs: [] }; }
    data.variants.push({ name, via: r.via, units: r.units, ...(r.err ? { err: r.err, logs: r.logs } : {}) });
    if (r.err) { const named = typeof r.err === 'string' ? r.err : await D.dbcErrorText(r.err).catch(() => JSON.stringify(r.err)); return { fail: `the program accepts the plain Block 0 config but REFUSED the same coin ${words}: ${named}. Such launches would fail on this server until this passes.`, data }; } }
  const how = one.via === 'config2' ? 'create_config2' : 'create_config';
  return { pass: `the program accepts a Block 0 config for a ${pct(tax)} tax on SOL (${how}, simulated, ${Number(data.units || 0).toLocaleString('en-US')} compute units), and the same coin ${variants.map(v => v[0]).join(', ')}.${G.GUARD.enabled ? '' : ' (No Curve Guard on this server: that config was not tried.)'}`, data };
});
let live = [];
await check('on chain', async () => {
  if (!ready) return { skip: 'the node could not be read.' }; const mine = D.knownConfigs().filter(c => c.addons?.block0); if (!mine.length) return { skip: 'this server has not created a Block 0 config yet: the first one is made when the first launch reaches the wallet prompt.' };
  const newest = [...mine].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)).slice(0, 20); /* every launch makes or reuses one now: the twenty newest are read */
  const rows = []; for (const c of newest) { let kind = '', why = ''; try { const cfg = await client.state.getPoolConfig(new PublicKey(c.config)); kind = B0.block0ConfigKind(cfg); if (!kind) why = `reads as ${JSON.stringify(B0.readSchedule((cfg?.poolConfig || cfg)?.poolFees?.baseFee))}`; } catch (e) { why = String(e?.message || e).slice(0, 80); } rows.push({ config: c.config, quote: c.quoteTicker, tax: c.feeBps, block0: Boolean(kind), ...(kind ? { kind } : {}), plain: !c.addons?.guard && !c.addons?.toll && !c.addons?.quoteFee, ...(c.addons?.shield ? { minutes: Number(c.addons.shield.minutes) } : {}), ...(why ? { why } : {}) }); }
  live = rows.filter(r => r.block0); const bad = rows.filter(r => !r.block0);
  if (bad.length) return { fail: `${bad.length} of ${rows.length} config(s) on file as Block 0 do not read back as one: ${bad[0].config} ${bad[0].why}.`, data: { rows } };
  return { pass: `${mine.length} Block 0 config(s) on file${mine.length > rows.length ? `, the ${rows.length} newest read` : ''}, each reads back from the chain as one (${rows.slice(0, 3).map(r => `${r.quote} ${pct(r.tax)}${r.kind === 'shield' ? ' with a Shield' : ''}`).join(', ')}${rows.length > 3 ? ', …' : ''}).`, data: { rows, total: mine.length } };
});
await check('charge', async () => {
  if (!ready) return { skip: 'the node could not be read.' }; if (!platform) return { skip: 'no platform wallet is configured here.' };
  const sols = live.filter(r => r.quote === 'SOL' && r.plain); const on = sols.find(r => r.kind === 'slot') || sols[0] || null; /* a plain SPL coin on SOL: a guard or toll coin's launch carries accounts this check does not build */
  if (!on) return { skip: live.length ? 'none of the Block 0 configs read is a plain coin on SOL (no Curve Guard, no toll): this check simulates a buy in SOL on one.' : 'needs a Block 0 config on the chain. Start a launch in the studio up to the wallet prompt (the config is created there, about 0.01 SOL of rent), cancel in the wallet, and run this again before you launch for real.' };
  const amount = BigInt(Math.round(Number(opt('--buy') || 0.01) * 1e9)); if (!(amount > 0n)) return { fail: '--buy must be a positive amount of SOL.' };
  const have = BigInt(await conn.getBalance(platform)); if (have < amount + 50_000_000n) return { skip: `the platform wallet holds ${sol(have)} SOL: a simulation of a ${sol(amount)} SOL buy needs that plus about 0.05 SOL for rent (nothing is spent; try --buy with less).` };
  const mint = Keypair.generate().publicKey; const configPk = new PublicKey(on.config); const pool = deriveDbcPoolAddress(NATIVE_MINT, mint, configPk);
  const tx = await D.buildLaunchTx({ client, creator: platform, configPk, baseMint: mint, name: 'Block 0 doctor', symbol: 'B0DOC', uri: 'https://embercurve.fun/', addons /* a plain coin: buildLaunchTx reads only the guard from these */, founder: { amountIn: amount, minOut: 0n } }); tx.feePayer = platform;
  const sim = await conn.simulateTransaction(tx, undefined, [pool]); const err = sim?.value?.err;
  if (err) { const named = await D.dbcErrorText(err).catch(() => JSON.stringify(err)); return { fail: `the simulated launch with a buy inside it failed: ${named}.`, data: { err, logs: (sim.value.logs || []).slice(-8) } }; }
  const raw = sim.value.accounts?.[0]?.data?.[0]; if (!raw) return { warn: 'the node simulated the launch but did not return the pool account, so the fee could not be read (try another RPC node).' };
  let st = null; for (const name of ['virtualPool', 'transferHookPool']) { try { st = client.state.program.coder.accounts.decode(name, Buffer.from(raw, 'base64')); break; } catch {} } const p = st?.poolState || st; if (!p?.metrics) return { fail: 'the simulated pool account could not be decoded with the installed SDK.' };
  const fee = BigInt(p.metrics.totalTradingQuoteFee.toString()) + BigInt(p.metrics.totalProtocolQuoteFee.toString()); const onCurve = BigInt(p.quoteReserve.toString()); const want = B0.feeParts(amount, B0.BLOCK0_FEE_BPS); const data = { config: on.config, kind: on.kind, buy: amount.toString(), fee: fee.toString(), expected: want.total.toString(), onCurve: onCurve.toString(), partner: p.metrics.totalTradingQuoteFee.toString(), protocol: p.metrics.totalProtocolQuoteFee.toString(), units: sim.value.unitsConsumed ?? null };
  if (fee !== want.total) return { fail: `a ${sol(amount)} SOL buy inside the creation transaction was charged ${sol(fee)} SOL (${(Number(fee) / Number(amount) * 100).toFixed(2)}%), not the ${pct(B0.BLOCK0_FEE_BPS)} the config says. Do not launch until this is understood.`, data };
  return { pass: `the program charged ${sol(fee)} SOL of a ${sol(amount)} SOL buy placed inside the creation transaction (${pct(B0.BLOCK0_FEE_BPS)}): ${sol(p.metrics.totalTradingQuoteFee.toString())} to the partner, ${sol(p.metrics.totalProtocolQuoteFee.toString())} to Meteora, ${sol(onCurve)} on the curve. Simulated on config ${on.config.slice(0, 6)}…${on.kind === 'shield' ? ' (a Sniper Shield\'s schedule)' : ''}`, data };
});
await check('coins', async () => {
  const coins = D.listLaunches().filter(l => l.block0?.on); if (!coins.length) return { skip: 'no Block 0 coin has been launched on this server yet.' };
  const now = Date.now() / 1000; const open = coins.filter(l => !l.block0.final && now - Number(l.createdAt || 0) > 600); const bought = coins.filter(l => Number(l.block0.buys?.n || 0) > 0); const fees = coins.reduce((a, l) => a + (l.quoteMint === SOL ? Number(l.block0.fees?.total || 0) / 1e9 : 0), 0);
  const data = { coins: coins.length, final: coins.filter(l => l.block0.final).length, withBuys: bought.length, feesSol: fees, open: open.slice(0, 10).map(l => ({ symbol: l.symbol, pool: l.pool, tries: Number(l.block0.tries || 0) })) };
  if (open.length) return { warn: `${coins.length} Block 0 coin(s); ${open.length} have no final record of their creation block yet (${open.slice(0, 4).map(l => l.symbol).join(', ')}): the hourly pass reads them, or npm run block0:scan -- --pool <pool> --save.`, data };
  return { pass: `${coins.length} Block 0 coin(s), every creation block on record; ${bought.length} had buys in it${fees > 0 ? `, ${fees.toFixed(4)} SOL of fees at 90% on the SOL pairs` : ''}.`, data };
});

const counts = report.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {}); const failed = Boolean(counts.FAIL);
if (asJson) print(JSON.stringify({ at: new Date().toISOString(), ok: !failed, counts, checks: report }, null, 2));
else say(`\n${failed ? 'NOT READY' : counts.WARN ? 'OK, with notes' : 'OK'}: ${counts.PASS || 0} passed${counts.WARN ? `, ${counts.WARN} to read` : ''}${counts.SKIP ? `, ${counts.SKIP} skipped` : ''}${counts.FAIL ? `, ${counts.FAIL} failed` : ''}.${!failed && !report.find(r => r.check === 'charge' && r.status === 'PASS') ? ' The charge itself is proven on this chain once the "charge" check passes.' : ''}`);
leave(failed ? 1 : 0); /* not process.exit(): on Windows with Node 23+ an exit this close to the last request aborts inside libuv after the report is printed (scripts/leave.mjs) */
