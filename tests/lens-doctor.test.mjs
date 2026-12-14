// 🔎 The doctor (scripts/lens-doctor.mjs) run as the command an operator types, against the fixture upstream of tests/helpers: it has
// to walk every check through the real client and the real Lens, end with exit 0, say what it could not do in words, answer --json
// as one document, and never print the key. Without a key it has to stop at once and say what to set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startUpstream } from './helpers/lens-upstream.mjs';
import { KEY, MINTS, WALLETS } from './helpers/lens-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (args, env) => new Promise(resolve => { const c = spawn(process.execPath, ['scripts/lens-doctor.mjs', ...args], { cwd: root, env: { ...process.env, EMBER_NO_ENV_FILE: '1', SOLANA_RPC_URL: '', SOLANA_RPC_URLS: '', COINGECKO_API_KEY: '', COINGECKO_API_BASE: '', COINGECKO_API_PLAN: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('exit', code => resolve({ code, out })); });
const line = (out, name) => out.split('\n').find(l => new RegExp(`^\\s+(PASS|WARN|FAIL|SKIP)\\s+${name}\\s`).test(l)) || '';
const walletCalls = up => up.calls.filter(c => /\/wallets\//.test(c.path));

test('the doctor walks every source on a token and on a pool that just opened, and ends clean', async () => {
  const up = await startUpstream(); try {
    const r = await run(['--token', MINTS.RUGGY], up.env); assert.equal(r.code, 0, r.out); assert.ok(!r.out.includes(KEY), 'the key is in nothing it printed');
    for (const [name, status, re] of [['key', 'PASS', /set \(never printed\) · pro plan/], ['key', 'WARN', /not at Coingecko/], ['ping', 'PASS', /To the Moon/], ['plan', 'PASS', /Analyst · 500 requests a minute/], ['rpc', 'WARN', /no SOLANA_RPC_URL here/], ['token', 'PASS', /RUGGY \(Ruggy Dog\) · \$0\.00012 · \$48,000 in its pools/],
      ['info', 'PASS', /mint authority "no", freeze authority "no", honeypot "false"/], ['pools', 'PASS', /1 pool\(s\), the deepest on PumpSwap/], ['pool', 'PASS', /last hour: \$4,000 bought, \$13,000 sold/], ['holders', 'PASS', /12 holders, the largest 18%/], ['liquidity', 'PASS', /2 event\(s\) · last 24 h: \$60,000 added, \$21,000 removed/],
      ['trades', 'PASS', /13 trade\(s\) · sent newest first · 13 with a block number, 13 with their place in it/], ['feed', 'PASS', /trending: \d+ tokens \(first: BUSY\)/], ['first', 'PASS', /CURVY \(opened .* UTC\): 3 trade\(s\) in its first two minutes · sent newest first · the first 0 s after the pool opened · first block: 1 wallet\(s\), 1 buy\(s\)/],
      ['megafilter', 'PASS', /6 coins on Solana pass \(market cap \$1M or more, \$250K or more traded\) · the most traded: SOLID \(\$3,280,000\) · its change over 1h, 24h, 7d, 30d came with it/], ['coin ids', 'WARN', /6 coins on coingecko\.com have a token on Solana · 5 of the 6 screened coins are among them\. The others are read one by one, a request each: new-listing/],
      ['screen', 'PASS', /"Small caps that trade" \(market cap \$1\.00M to \$25\.00M; \$500\.0K or more traded in 24 hours; \$5,000 or more in its pools on Solana; the most traded first\): 3 row\(s\) of 3, the first RUNR with \$290,000 in its pools · left out: 0 with no mint, 0 with no pool, 0 with less than \$5,000 in its pools on Solana/],
      ['lens', 'WARN', /RUGGY: "One red flag" · 1 red, 6 to weigh, 4 clean · who got in first: ok \(5 wallet\(s\) in the first block\) · sources: Coingecko\. Not read: This server has no Solana RPC/], ['lens new', 'WARN', /CURVY: "One thing to weigh"/], ['watch', 'PASS', /a round reads 2 watched token\(s\) in one request/], ['push', 'SKIP', /no --push/], ['secrecy', 'PASS', /the key is in nothing/],
      // 👛 the oldest of RUGGY's trades is its developer's buy: that wallet is read, and the swap is in the wallet's own trades, on the same side
      ['wallet', 'PASS', /\S{4}…\S{4} \(behind the oldest trade read above\): "4 things to weigh" · 7 holding\(s\), \$21,367 by Coingecko's count, 5 with a price · its pools could pay about \$15,\d{3} of \$21,367 · PnL over 3 token\(s\) · 4 swap\(s\), 1 in and 1 out by transfer in 7 days · the swap the token's own trades show \(SigRUGGY…\) is in the wallet's trades, on the same side$/]]) {
      const l = r.out.split('\n').find(x => new RegExp(`^\\s+${status}\\s+${name}\\s`).test(x)) || ''; assert.match(l, re, `${name}\n${r.out}`); }
    assert.match(r.out, /Every check passed, \d+ warning\(s\)\./); assert.ok(up.calls.length > 15 && up.calls.length < 60, `${up.calls.length} requests`);
    assert.deepEqual(walletCalls(up).map(c => c.path.split('/').pop()).sort(), ['balances', 'pnl', 'trades', 'transfers'], 'a wallet is four requests'); assert.ok(!r.out.includes(WALLETS.dev), 'a wallet is named by its ends, never in full');
    // a push asked for goes to the push service this machine is pointed at, once
    const p = await run(['--token', MINTS.SOLID, '--push', 'ExponentPushToken[doctorDeviceAAAAAAAAAA]'], up.env); assert.equal(p.code, 0, p.out); assert.match(line(p.out, 'push'), /PASS\s+push\s+Expo took the notification/); assert.equal(up.pushes.length, 1); assert.equal(up.pushes[0].channelId, 'alerts');
    assert.match(line(p.out, 'liquidity'), /SKIP\s+liquidity\s+the main pool is not on PumpSwap or Meteora DAMM v2/); assert.match(line(p.out, 'trades'), /WARN\s+trades\s+no trade in the last 24 hours/); assert.match(line(p.out, 'wallet'), /SKIP\s+wallet\s+no wallet to read: no trade above names one\. Pass --wallet <address or link>\.$/); assert.equal(walletCalls(up).length, 4, 'and none is asked for');
    const bad = await run(['--push', 'not-a-token', '--json'], up.env); assert.equal(bad.code, 1); const j = JSON.parse(bad.out.slice(bad.out.indexOf('{'))); assert.equal(j.ok, false); assert.equal(j.report.find(x => x.check === 'push').status, 'FAIL'); assert.ok(j.report.find(x => x.check === 'token').status === 'FAIL', 'BONK is not in the fixtures, and the doctor says so instead of guessing'); assert.ok(!bad.out.includes(KEY));
  } finally { await up.close(); }
});

test('on a Demo key the doctor asks for neither the megafilter nor a wallet, and says which plan carries them', async () => {
  const up = await startUpstream(); try {
    const r = await run(['--token', MINTS.RUGGY], { ...up.env, COINGECKO_API_PLAN: 'demo' }); assert.equal(r.code, 0, r.out); assert.match(line(r.out, 'megafilter'), /SKIP\s+megafilter\s+a Demo key: the megafilter is for paid plans \(Analyst and above\)/); assert.equal(line(r.out, 'screen'), ''); assert.equal(line(r.out, 'coin ids'), '');
    assert.ok(!up.calls.some(c => c.path === '/coins/megafilter' || c.path === '/coins/list'), 'not one request for it'); assert.ok(!r.out.includes(KEY));
    assert.match(line(r.out, 'wallet'), /SKIP\s+wallet\s+a Demo key: the wallet endpoints are for paid plans \(Analyst and above\)/); assert.equal(walletCalls(up).length, 0, 'and a Demo key is not asked for a wallet');
  } finally { await up.close(); }
});

test('the doctor reads the wallet it is given, and says when a swap the token shows is not in the wallet\'s trades', async () => {
  const up = await startUpstream(); try {
    // a wallet given as a link to its page: read as it is, with no swap to look for
    const g = await run(['--token', MINTS.SOLID, '--wallet', `https://solscan.io/account/${WALLETS.steady}`], up.env); assert.equal(g.code, 0, g.out);
    assert.match(line(g.out, 'wallet'), /PASS\s+wallet\s+\S{4}…\S{4}: "What it says it is worth, it could sell" · 3 holding\(s\), \$23,\d{3} by Coingecko's count, 3 with a price · its pools could pay about \$23,\d{3} of \$23,\d{3} · PnL over 1 token\(s\) · 0 swap\(s\), 0 in and 0 out by transfer in 7 days$/); assert.equal(walletCalls(up).length, 4);
    // CURVY's first trader is a wallet these fixtures hold nothing for: the swap is asked for once more by its token, and then said
    const n = up.calls.length; const c = await run(['--token', MINTS.CURVY], up.env); assert.equal(c.code, 0, c.out); const asked = walletCalls({ calls: up.calls.slice(n) });
    assert.match(line(c.out, 'wallet'), /WARN\s+wallet\s+\S{4}…\S{4} \(behind the oldest trade read above\): "Nothing to read" · 0 holding\(s\).* in 7 days\. The token's own trades show this wallet in SigCURVY… \(\d{4}-\d\d-\d\d \d\d:\d\d UTC\) and the wallet's trades do not hold that swap: the wallet trades endpoint is behind, or it is not reading this network as its reference page says\. Run the doctor again\.$/);
    assert.equal(asked.length, 5); assert.ok(asked.some(x => x.path.endsWith('/trades') && String(x.query).includes(`token=${MINTS.CURVY}`)), 'the fifth request is the wallet\'s trades in that token');
    // what is no wallet is said, and is a failure of the run
    const bad = await run(['--token', MINTS.SOLID, '--wallet', 'nonsense'], up.env); assert.equal(bad.code, 1); assert.match(line(bad.out, 'wallet'), /FAIL\s+wallet\s+--wallet: No wallet address in that\./); assert.ok(![g.out, c.out, bad.out].some(o => o.includes(KEY)));
  } finally { await up.close(); }
});

test('without a key the doctor stops at once and says what to set', async () => { const r = await run([], {}); assert.equal(r.code, 1); assert.match(r.out, /FAIL\s+key\s+COINGECKO_API_KEY is not set/); assert.ok(!/ping/.test(r.out)); });
