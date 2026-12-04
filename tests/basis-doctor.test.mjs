// 📐 The doctor (scripts/basis-doctor.mjs) run as the command an operator types, against the fixture upstream of tests/helpers: it has
// to walk every check through the real client and the real desk, say which unit it read each figure in, end with exit 0, answer --json
// as one document, and end with exit 1 and the reason when the venue cannot be read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startUpstream } from './helpers/basis-upstream.mjs';
import { WALLET, UNIVERSE } from './helpers/basis-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (args, env) => new Promise(resolve => { const c = spawn(process.execPath, ['scripts/basis-doctor.mjs', ...args], { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME, EMBER_NO_ENV_FILE: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; }); c.on('exit', code => resolve({ code, out, err })); });

test('the doctor walks the whole desk on the fixture upstream and says what it read, in words', async () => {
  const up = await startUpstream(); try {
    const r = await run([], up.env); assert.equal(r.code, 0, r.out + r.err);
    for (const name of ['terms', 'prices', 'funding', 'units', 'book', 'movement', 'jupiter', 'ticket']) assert.match(r.out, new RegExp(`^  PASS  ${name.padEnd(10)} `, 'm'), `${name}\n${r.out}`);
    assert.match(r.out, /NOT Phoenix: test fixtures/); assert.match(r.out, /9 markets \(3 real-world, 1 with their exchange closed now\), symbols written like SOL\. SOL: a tick of \$0\.01, lots of 0\.01, 25x in its first tier, maintenance 50% of the initial margin\./);
    assert.match(r.out, /SOL: mark 187\.42, index 187\.36, basis 3\.2 bps/); assert.match(r.out, /9 markets, 168 hours for SOL \(oldest first, every 3600 s\)\. Last hour 0\.2 bps, a day's average 0\.1875 bps an hour, the sign held for 168 hours\. The venue's rate field agrees with cash over mark\./);
    assert.match(r.out, /The taker fee is a decimal: SOL pays 3\.5 bps\. The live funding rate is a decimal per eight hours \(eight hour rate over current rate: 8\)\./); assert.match(r.out, /SOL: 5 bids and 5 asks, a spread of 1\.07 bps/); assert.match(r.out, /SOL moves 3\.919% on a normal day\./);
    assert.match(r.out, /A \$1,000 long of SOL at 2x for a day: 4\.034 bps to get in/); assert.match(r.out, /The order: 533 lots, a limit of 18763 ticks \(\$187\.63\)/); assert.match(r.out, /READY: the desk reads this venue as the code expects\./); assert.ok(!r.out.includes('127.0.0.1:') || /127\.0\.0\.1:\d+\/…/.test(r.out), 'an address is printed as its host');
    const file = join(mkdtempSync(join(tmpdir(), 'basis-doctor-')), 'report.json'); const o = await run(['--out', file], up.env); assert.equal(o.code, 0); assert.match(o.out, /Wrote .*report\.json/); assert.match(JSON.parse(readFileSync(file, 'utf8')).verdict, /^READY/, 'the report as a file, for a shell that would mangle a redirect');
    const j = await run(['--json', '--market', 'btc', '--wallet', WALLET], { ...up.env, EMBER_PHOENIX_FEE_UNIT: 'decimal' }); assert.equal(j.code, 0, j.out + j.err); const doc = JSON.parse(j.out); assert.equal(doc.market, 'BTC'); assert.equal(doc.fixture, true); assert.match(doc.verdict, /^READY/);
    const by = name => doc.checks.find(x => x.check === name); assert.equal(by('units').data.fee.forced, true); assert.deepEqual(by('terms').data.sample.leverageTiers[0], { maxLeverage: 40, maxSizeBaseLots: 500_000, limitOrderRiskFactor: 60, limitOrderRiskFactorBps: 6000 }); assert.equal(by('prices').data.openInterestReadsAs, 'base units'); assert.equal(by('funding').data.timestampType, 'string'); assert.equal(by('movement').data.timeReadsAs, 'milliseconds');
    assert.equal(by('wallet').status, 'PASS'); assert.match(by('wallet').text, /\$5000 of collateral, \$5000 free, 0 positions\. A \$20 long passes the guard \(not built/); assert.equal(by('wallet').data.open.promise.minLots, by('wallet').data.open.promise.lots);
  } finally { await up.close(); }
});

test('the doctor says so when a figure cannot be read, and fails when the venue cannot be reached', async () => {
  const up = await startUpstream({ universe: UNIVERSE.map(u => ({ ...u, taker: 30, maker: 30 })) }); try {
    const r = await run([], up.env); assert.equal(r.code, 1); assert.match(r.out, /^  FAIL  units      The taker fee's unit cannot be read from the figures \(median raw value 0\.003; it fits neither a decimal nor a percent of 1 to 10 bps\)\. The desk shows no cost\. Set EMBER_PHOENIX_FEE_UNIT=decimal or percent once you know\./m); assert.match(r.out, /^  WARN  ticket .*fee could not be read/m); assert.match(r.out, /NOT READY: 1 check failed\./);
    const gone = await run(['--market', 'DOGE'], up.env); assert.equal(gone.code, 1); assert.match(gone.out, /Phoenix lists 9 markets and DOGE is not one of them/);
  } finally { await up.close(); }
  const dead = await run([], { EMBER_PERP_API: 'http://127.0.0.1:9', EMBER_BASIS_JUPITER: '0' }); assert.equal(dead.code, 1); assert.match(dead.out, /^  FAIL  terms      Phoenix could not be reached/m); assert.match(dead.out, /NOT READY/);
});
