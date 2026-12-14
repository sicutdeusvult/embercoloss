// ⚖️ The doctor (scripts/parity-doctor.mjs) run as the command an operator types, against the fixture upstream of tests/helpers: it
// has to walk every check through the real client and the real desk, end with exit 0, say what it could not do in words, answer
// --json as one document, and never print the key. Without a key it has to stop at once and say what to set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startUpstream } from './helpers/parity-upstream.mjs';
import { KEY, UNIVERSE, TRADER } from './helpers/parity-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)); const data = mkdtempSync(join(tmpdir(), 'parity-doctor-')); process.on('exit', () => { try { rmSync(data, { recursive: true, force: true }); } catch {} });
/** The requests that went to the fake Coingecko (the upstream records paths without their /api/v3 prefix). */
const toCoingecko = up => up.calls.filter(c => c.path.startsWith('/onchain') || c.path.startsWith('/rwas') || c.path.startsWith('/coins/') || c.path === '/key' || c.path === '/ping');
const run = (args, env) => new Promise(resolve => { const c = spawn(process.execPath, ['scripts/parity-doctor.mjs', ...args], { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME, EMBER_NO_ENV_FILE: '1', DATA_DIR: data, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; }); c.on('exit', code => resolve({ code, out, err })); });

test('the doctor walks the whole desk on the fixture upstream, warns in words about what it could not reach, and never prints the key', async () => {
  const up = await startUpstream(); try {
    const r = await run([], { ...up.env, EMBER_WINDOW: '1' }); assert.equal(r.code, 0, r.out + r.err);
    for (const name of ['key', 'ping', 'plan', 'directory', 'board', 'prices', 'pools', 'basis', 'multipliers', 'reference', 'cross-check', 'shapes', 'asset', 'size', 'window', 'categories', 'movers', 'usage', 'no key']) assert.match(r.out, new RegExp(`^  PASS  ${name.padEnd(12)} `, 'm'), `${name}\n${r.out}`);
    assert.match(r.out, /6 of 6 tokens priced against their share/); assert.match(r.out, /Coingecko reports the raw pool price .* measured on 4 tokens/); assert.match(r.out, /median 0\.0 bps apart/); assert.match(r.out, /NVDAx \$156\.29 raw · ×1\.001701 · share \$156\.03 vs NVDA \$156\.19/);
    // the three pool endpoints, read raw: what each really sends, in the reference pages' own terms
    assert.match(r.out, /6 of 6 tokens counted in full on this first board .* 9 pools read by address in 1 request\(s\) · 0 tokens stand on their deepest pool/);
    assert.match(r.out, /tokens\/multi: 1 pool per token \(composition yes, trade time yes, fee no\) · page of pools: 1 listed \(composition no, trade time no, fee no, trade counts yes\) · pools by address: 1 of 1 \(composition yes, fee yes, trade time no\)/);
    // the movers: the category the desk reads them from is one Coingecko lists, and what the megafilter sent is what was asked for
    assert.match(r.out, /^  PASS  categories   3 categories at Coingecko · the movers read tokenized-stock \("Tokenized Stock"\)$/m); assert.match(r.out, /^  PASS  movers       3 rose and 3 fell over 24 hours among the tokenized stocks on Solana that traded \$10,000 or more · the biggest rise ANT \+7\.5% \(gap −8\.0 bps\) · the biggest fall TSLAx -3\.8% \(gap \+35 bps\) · 5 of the 6 movers read are on the desk$/m);
    assert.match(r.out, /^  WARN  key .*not at Coingecko/m, 'a base that is not Coingecko\'s is said, not hidden'); assert.match(r.out, /^  (WARN|PASS)  quote /m); assert.match(r.out, /the module is open for launches/);
    // 👛 with no --wallet the doctor reads the wallet behind a trade the desk shows: the swap is in the wallet's own trades, on the same side
    assert.match(r.out, /^  PASS  wallet\s+\S{4}…\S{4} \(behind a trade of [A-Za-z]+ the desk shows\): 2 tokenized stock\(s\), .* · 4 token\(s\) and \$8,9\d\d in all by Coingecko's count · PnL read over 4 token\(s\) · \d+ swap\(s\) in tokens of the desk in 7 days, \d+ inside the desk's record · the swap the pool's own trades show \(Sig[A-Za-z]+0…\) is in the wallet's trades, on the same side$/m); assert.ok(!r.out.includes(TRADER), 'a wallet is named by its ends, never in full');
    assert.ok(!r.out.includes(KEY) && !r.err.includes(KEY), 'the key is in nothing the doctor printed'); assert.ok(toCoingecko(up).length > 20 && toCoingecko(up).every(c => c.headers['x-cg-pro-api-key'] === KEY && !c.query.includes(KEY)), 'and it travelled in the header only');
    const j = await run(['--json', '--wallet', '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'], up.env); assert.equal(j.code, 0, j.out + j.err); const doc = JSON.parse(j.out); assert.equal(doc.ok, true); assert.equal(doc.fails, 0);
    assert.equal(doc.report.find(x => x.check === 'wallet').status, 'PASS'); assert.match(doc.report.find(x => x.check === 'wallet').text, /2 tokenized stock\(s\)/); assert.match(doc.report.find(x => x.check === 'wallet').text, /4 token\(s\) and \$8,9\d\d in all by Coingecko's count · PnL read over 4 token\(s\) · 3 swap\(s\) in tokens of the desk in 7 days, 1 inside the desk's record$/, 'the wallet\'s three reads, through the code the page runs'); assert.equal(doc.report.find(x => x.check === 'window').status, 'WARN', 'without EMBER_WINDOW the module is closed, and the doctor says so'); assert.ok(!j.out.includes(KEY));
  } finally { await up.close(); }
});

test('the doctor names a token that is priced from a pool against something the desk does not count as money, and says what to set', async () => {
  const JUNK = 'JunkFixtureToken1111111111111111111111111111'; const universe = UNIVERSE.map(u => (u.sym === 'SPLTx' ? { ...u, pools: [...u.pools, ['orca', 500_000, 500_000, 250, 30, 0.3, JUNK]] } : u));
  const up = await startUpstream({ universe }); try {
    const r = await run([], up.env); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, new RegExp(`^  WARN  pools .*1 token\\(s\\) are priced from a pool against a token the desk does not count as money: SPLTx \\(.*other side ${JUNK}\\).*PARITY_QUOTE_MINTS`, 'm'), r.out);
    assert.match(r.out, /SPLTx .* avoid: price-pool/);
    const named = await run([], { ...up.env, PARITY_QUOTE_MINTS: JUNK }); assert.equal(named.code, 0); assert.match(named.out, /^  PASS  pools /m, 'named in PARITY_QUOTE_MINTS, the pool counts and the warning is gone');
  } finally { await up.close(); }
});

test('on a Demo key the doctor passes without asking for what a Demo key does not have, and says how small the desk keeps itself', async () => {
  const up = await startUpstream(); try {
    const r = await run([], { ...up.env, COINGECKO_API_PLAN: 'demo' }); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /^  PASS  key .*demo plan .* 25 requests a minute budgeted/m); assert.match(r.out, /^  SKIP  plan .*a Demo key has no usage endpoint/m);
    assert.match(r.out, /2 of 6 tokens counted in full on this first board \(2 more each board/); assert.match(r.out, /^  PASS  shapes /m); assert.match(r.out, /^  PASS  usage .*requests to Coingecko in this run/m);
    const cg = toCoingecko(up); assert.ok(cg.length > 10 && cg.every(c => c.headers['x-cg-demo-api-key'] === KEY && !c.headers['x-cg-pro-api-key'] && !c.query.includes(KEY)), 'the Demo header, on every request'); assert.equal(cg.filter(c => c.path === '/key').length, 0, 'the usage endpoint is not asked');
  } finally { await up.close(); }
});

test('without a key the doctor stops at once and says what to set', async () => {
  const r = await run([], { COINGECKO_API_KEY: '' }); assert.equal(r.code, 1); assert.match(r.out, /^  FAIL  key .*COINGECKO_API_KEY is not set/m); assert.ok(!/PASS  ping/.test(r.out));
});

test('the doctor says when the movers\' category is not one Coingecko lists, and skips the megafilter on a Demo key', async () => {
  const up = await startUpstream(); try {
    const r = await run([], { ...up.env, PARITY_MOVERS_CATEGORIES: 'tokenised-stocks' }); assert.equal(r.code, 1, r.out + r.err); assert.match(r.out, /^  FAIL  categories .*Coingecko lists no category with the id "tokenised-stocks": set PARITY_MOVERS_CATEGORIES to ids from its list \(those with "stock" in the name: tokenized-stock, xstocks-ecosystem\)$/m);
    assert.match(r.out, /^  WARN  movers       0 rose and 0 fell .*no tokenized stock passed/m); assert.ok(!r.out.includes(KEY));
    const before = up.calls.length; const d = await run([], { ...up.env, COINGECKO_API_PLAN: 'demo' }); assert.match(d.out, /^  SKIP  movers       a Demo key: the megafilter is for paid plans \(Analyst and above\)/m); assert.ok(!/^  \w+  categories /m.test(d.out)); assert.ok(!up.calls.slice(before).some(c => c.path === '/coins/megafilter' || c.path === '/coins/categories/list'), 'not one request for it');
  } finally { await up.close(); }
});
