// 🔎 The doctor (scripts/lens-doctor.mjs) run as the command an operator types, against the fixture upstream of tests/helpers: it has
// to walk every check through the real client and the real Lens, end with exit 0, say what it could not do in words, answer --json
// as one document, and never print the key. Without a key it has to stop at once and say what to set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startUpstream } from './helpers/lens-upstream.mjs';
import { KEY, MINTS } from './helpers/lens-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (args, env) => new Promise(resolve => { const c = spawn(process.execPath, ['scripts/lens-doctor.mjs', ...args], { cwd: root, env: { ...process.env, EMBER_NO_ENV_FILE: '1', SOLANA_RPC_URL: '', SOLANA_RPC_URLS: '', COINGECKO_API_KEY: '', COINGECKO_API_BASE: '', COINGECKO_API_PLAN: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('exit', code => resolve({ code, out })); });
const line = (out, name) => out.split('\n').find(l => new RegExp(`^\\s+(PASS|WARN|FAIL|SKIP)\\s+${name}\\s`).test(l)) || '';

test('the doctor walks every source on a token and on a pool that just opened, and ends clean', async () => {
  const up = await startUpstream(); try {
    const r = await run(['--token', MINTS.RUGGY], up.env); assert.equal(r.code, 0, r.out); assert.ok(!r.out.includes(KEY), 'the key is in nothing it printed');
    for (const [name, status, re] of [['key', 'PASS', /set \(never printed\) · pro plan/], ['key', 'WARN', /not at Coingecko/], ['ping', 'PASS', /To the Moon/], ['plan', 'PASS', /Analyst · 500 requests a minute/], ['rpc', 'WARN', /no SOLANA_RPC_URL here/], ['token', 'PASS', /RUGGY \(Ruggy Dog\) · \$0\.00012 · \$48,000 in its pools/],
      ['info', 'PASS', /mint authority "no", freeze authority "no", honeypot "false"/], ['pools', 'PASS', /1 pool\(s\), the deepest on PumpSwap/], ['pool', 'PASS', /last hour: \$4,000 bought, \$13,000 sold/], ['holders', 'PASS', /12 holders, the largest 18%/], ['liquidity', 'PASS', /2 event\(s\) · last 24 h: \$60,000 added, \$21,000 removed/],
      ['trades', 'PASS', /13 trade\(s\) · sent newest first · 13 with a block number, 13 with their place in it/], ['feed', 'PASS', /trending: \d+ tokens \(first: BUSY\)/], ['first', 'PASS', /CURVY \(opened .* UTC\): 3 trade\(s\) in its first two minutes · sent newest first · the first 0 s after the pool opened · first block: 1 wallet\(s\), 1 buy\(s\)/],
      ['megafilter', 'PASS', /6 coins on Solana pass \(market cap \$1M or more, \$250K or more traded\) · the most traded: SOLID \(\$3,280,000\) · its change over 1h, 24h, 7d, 30d came with it/], ['coin ids', 'WARN', /6 coins on coingecko\.com have a token on Solana · 5 of the 6 screened coins are among them\. The others are read one by one, a request each: new-listing/],
      ['screen', 'PASS', /"Small caps that trade" \(market cap \$1\.00M to \$25\.00M; \$500\.0K or more traded in 24 hours; \$5,000 or more in its pools on Solana; the most traded first\): 3 row\(s\) of 3, the first RUNR with \$290,000 in its pools · left out: 0 with no mint, 0 with no pool, 0 with less than \$5,000 in its pools on Solana/],
      ['lens', 'WARN', /RUGGY: "One red flag" · 1 red, 6 to weigh, 4 clean · who got in first: ok \(5 wallet\(s\) in the first block\) · sources: Coingecko\. Not read: This server has no Solana RPC/], ['lens new', 'WARN', /CURVY: "One thing to weigh"/], ['watch', 'PASS', /a round reads 2 watched token\(s\) in one request/], ['push', 'SKIP', /no --push/], ['secrecy', 'PASS', /the key is in nothing/]]) {
      const l = r.out.split('\n').find(x => new RegExp(`^\\s+${status}\\s+${name}\\s`).test(x)) || ''; assert.match(l, re, `${name}\n${r.out}`); }
    assert.match(r.out, /Every check passed, \d+ warning\(s\)\./); assert.ok(up.calls.length > 15 && up.calls.length < 60, `${up.calls.length} requests`);
    // a push asked for goes to the push service this machine is pointed at, once
    const p = await run(['--token', MINTS.SOLID, '--push', 'ExponentPushToken[doctorDeviceAAAAAAAAAA]'], up.env); assert.equal(p.code, 0, p.out); assert.match(line(p.out, 'push'), /PASS\s+push\s+Expo took the notification/); assert.equal(up.pushes.length, 1); assert.equal(up.pushes[0].channelId, 'alerts');
    assert.match(line(p.out, 'liquidity'), /SKIP\s+liquidity\s+the main pool is not on PumpSwap or Meteora DAMM v2/); assert.match(line(p.out, 'trades'), /WARN\s+trades\s+no trade in the last 24 hours/);
    const bad = await run(['--push', 'not-a-token', '--json'], up.env); assert.equal(bad.code, 1); const j = JSON.parse(bad.out.slice(bad.out.indexOf('{'))); assert.equal(j.ok, false); assert.equal(j.report.find(x => x.check === 'push').status, 'FAIL'); assert.ok(j.report.find(x => x.check === 'token').status === 'FAIL', 'BONK is not in the fixtures, and the doctor says so instead of guessing'); assert.ok(!bad.out.includes(KEY));
  } finally { await up.close(); }
});

test('on a Demo key the doctor does not ask for the megafilter, and says which plan carries it', async () => {
  const up = await startUpstream(); try {
    const r = await run(['--token', MINTS.RUGGY], { ...up.env, COINGECKO_API_PLAN: 'demo' }); assert.equal(r.code, 0, r.out); assert.match(line(r.out, 'megafilter'), /SKIP\s+megafilter\s+a Demo key: the megafilter is for paid plans \(Analyst and above\)/); assert.equal(line(r.out, 'screen'), ''); assert.equal(line(r.out, 'coin ids'), '');
    assert.ok(!up.calls.some(c => c.path === '/coins/megafilter' || c.path === '/coins/list'), 'not one request for it'); assert.ok(!r.out.includes(KEY));
  } finally { await up.close(); }
});

test('without a key the doctor stops at once and says what to set', async () => { const r = await run([], {}); assert.equal(r.code, 1); assert.match(r.out, /FAIL\s+key\s+COINGECKO_API_KEY is not set/); assert.ok(!/ping/.test(r.out)); });
