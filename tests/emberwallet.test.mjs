import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, discoverAccounts, foldDays, priceOracle, newState, scanPass, coverage, report, decimalRaw, parseTimestamp, safeMessage } from '../solana/emberwallet-core.mjs';
import { W, E, ATA, POOL, INPUT, RWA, SINCE, SOL, USDC, TOKEN, TOKEN2022, SYSTEM, tx, swap, burning, bal, burn, transfer, rootSwap, rpcHistory } from './emberwallet-fixtures.mjs';
const C = t => classify(t, new Set([ATA]), { wallet: W, mint: E });
const state = () => { const s = newState({ wallet: W, mint: E, since: SINCE }); s.accounts = [ATA]; s.addresses = [W, ATA]; s.discoveryOk = true; return s; };
const entry = t => ({ at: t.blockTime, ...C(t) });
for (const [input, inputDecimals] of [[USDC, 6], [SOL, 9], [RWA, 8], [INPUT, 4]]) {
  test(`any input mint is recognized: ${input}, ${inputDecimals} decimals`, () => {
    const r = C(swap({ input, inputDecimals, amount: '2.1234', burnAll: true }));
    assert.equal(r.boughtRaw, '12345000001'); assert.equal(r.burnedRaw, '12345000001');
    assert.equal(r.spentAll[0].mint, input); assert.equal(r.spentAll[0].raw, decimalRaw('2.1234', inputDecimals));
    assert.equal(r.accountingResidualRaw, '0'); assert.deepEqual(r.review, []);
  });
}
test('buy and burn with zero net balance keeps both, not zero', () => { const r = C(swap({ burnAll: true })); assert.equal(r.emberDeltaRaw, '0'); assert.equal(r.boughtRaw, r.burnedRaw); });
test('an owned auxiliary/closed account is discovered from transaction metadata', () => { const t = swap({ account: 'closed-account', burnAll: true }); const r = C(t); assert.equal(r.burnedRaw, '12345000001'); assert.ok(r.ownedAccounts.includes('closed-account')); });
test('an empty created account is discovered even without movement', () => {
  const t = tx({ keys: [W, 'new-empty', E], outer: [{ programId: TOKEN, parsed: { type: 'initializeAccount3', info: { account: 'new-empty', mint: E, owner: W } } }] });
  assert.equal(C(t), null); assert.deepEqual(discoverAccounts(t, { wallet: W, mint: E }).births, ['new-empty']);
});
test('failed transactions have no buys or burns', () => { const t = swap(); t.meta.err = { InstructionError: [0, 'Custom'] }; assert.equal(C(t), null); });
test('null metadata is an error, not a zero or a skipped transaction', () => assert.throws(() => C({ meta: null }), /metadata/));
test('both top-level and inner burns, including Token-2022, are counted', () => {
  const t = tx({ pre: [bal(1, E, W, 100)], post: [bal(1, E, W, 94)], outer: [burn(ATA, 1), rootSwap], inner: [{ index: 1, instructions: [burn(ATA, 2, E, TOKEN2022), burn(ATA, 3)] }] });
  assert.equal(C(t).burnedRaw, '6000000'); assert.equal(C(t).burnInstructions, 3);
});
test('other-token burns and foreign burns do not count as EMBER burns', () => {
  const t = tx({ keys: [W, ATA, 'other-token', 'foreign-ember'], pre: [bal(1, E, W, 10), bal(2, INPUT, W, 10), bal(3, E, 'foreign', 10)], post: [bal(1, E, W, 10), bal(2, INPUT, W, 0), bal(3, E, 'foreign', 0)], outer: [burn('other-token', 10, INPUT), burn('foreign-ember', 10)] }); assert.equal(C(t), null);
});
test('explicit foreign owner beats an outdated account hint', () => {
  const t = tx({ pre: [bal(1, E, 'other-owner', 10)], post: [bal(1, E, 'other-owner', 0)], outer: [burn(ATA, 10)] }); assert.equal(C(t), null);
});
test('self transfers across owned accounts are not buys, sales or payouts', () => {
  const t = tx({ keys: [W, ATA, 'aux'], pre: [bal(1, E, W, 10), bal(2, E, W, 0)], post: [bal(1, E, W, 0), bal(2, E, W, 10)], outer: [transfer(ATA, 'aux', 10)] }); assert.equal(C(t), null);
});
test('a token receipt plus account rent is not a buy', () => {
  const t = tx({ pre: [bal(2, E, 'pool', 1000)], post: [bal(1, E, W, 1000), bal(2, E, 'pool', 0)], outer: [transfer(POOL, ATA, 1000)], preL: [10e9, 0, 2039280], postL: [10e9 - 2039280 - 5000, 2039280, 2039280] });
  const r = C(t); assert.equal(r.boughtRaw, '0'); assert.equal(r.receivedRaw, '1000000000'); assert.deepEqual(r.review, []);
});
test('fee is not added to the wallet when somebody else pays it', () => {
  const r = C(swap({ feePayer: 'sponsor' })); assert.equal(r.boughtRaw, '12345000001'); assert.equal(r.spentAll.length, 1); assert.equal(r.spentAll[0].amount, 4000);
});
test('native SOL swap excludes network fee and new owned ATA rent', () => {
  const t = tx({ pre: [bal(2, E, 'pool', 1000)], post: [bal(1, E, W, 1000), bal(2, E, 'pool', 0)], outer: [rootSwap], inner: [{ index: 0, instructions: [{ programId: SYSTEM, parsed: { type: 'transfer', info: { source: W, destination: 'sol-vault', lamports: 1e9 } } }, transfer(POOL, ATA, 1000)] }], preL: [10e9, 0, 2039280], postL: [9e9 - 2039280 - 5000, 2039280, 2039280] });
  const r = C(t); assert.equal(r.spentAll[0].mint, SOL); assert.equal(r.spentAll[0].amount, 1); assert.equal(r.bought, 1000);
});
test('WSOL and native SOL are not double counted', () => {
  const t = swap({ input: SOL, inputDecimals: 9, amount: '1' }); t.meta.preBalances[3] += 1e9;
  const r = C(t); assert.equal(r.spentAll.length, 1); assert.equal(r.spentAll[0].amount, 1);
});
test('a routed swap nets intermediate counter-asset legs', () => {
  const t = swap({ input: RWA, inputDecimals: 8, amount: '2' });
  t.transaction.message.accountKeys.push({ pubkey: 'mid-usdc' });
  t.meta.preTokenBalances.push(bal(5, USDC, W, 0)); t.meta.postTokenBalances.push(bal(5, USDC, W, 0));
  t.meta.innerInstructions[0].instructions.push(transfer('route-vault', 'mid-usdc', 10, USDC), transfer('mid-usdc', 'other-vault', 10, USDC));
  const r = C(t); assert.equal(r.spentAll.length, 1); assert.equal(r.spentAll[0].mint, RWA);
});
test('multiple input assets in the swap group are all retained', () => {
  const t = swap(); t.transaction.message.accountKeys.push({ pubkey: 'rwa-input' });
  t.meta.preTokenBalances.push(bal(5, RWA, W, 2, 8)); t.meta.postTokenBalances.push(bal(5, RWA, W, 0, 8));
  t.meta.innerInstructions[0].instructions.push(transfer('rwa-input', 'rwa-vault', 2, RWA, 8));
  assert.deepEqual(C(t).spentAll.map(x => x.mint).sort(), [USDC, RWA].sort());
});
test('buy followed by separate holder payout retains both actions', () => {
  const t = swap({ ember: '1000', extraOuter: [transfer(ATA, 'holder', 200)] });
  t.meta.postTokenBalances.find(b => b.owner === W && b.mint === E).uiTokenAmount.amount = '800000000';
  const r = C(t); assert.equal(r.bought, 1000); assert.equal(r.paid, 200); assert.equal(r.sold, 0); assert.deepEqual(r.review, []);
});
test('EMBER as an intermediate route token is not a gross buy and sale', () => {
  const t = tx({ pre: [bal(1, E, W, 100)], post: [bal(1, E, W, 100)], outer: [rootSwap], inner: [{ index: 0, instructions: [transfer(POOL, ATA, 10), transfer(ATA, POOL, 10)] }] }); assert.equal(C(t), null);
});
test('unknown exchange is flagged rather than guessed', () => { const t = swap(); t.transaction.message.instructions[0] = { programId: 'unknown-program' }; const r = C(t); assert.equal(r.bought, 0); assert.equal(r.unclassifiedInRaw, '12345000001'); assert.ok(r.review.length); });
test('Meteora/custom swap logs provide evidence without an input-token whitelist', () => {
  const t = swap({ input: RWA, inputDecimals: 8 }); t.transaction.message.instructions[0] = { programId: 'custom-dex' }; t.meta.logMessages = ['Program custom-dex invoke [1]', 'Program log: Instruction: Swap2']; assert.equal(C(t).boughtRaw, '12345000001');
});
test('raw compiled SPL burn instruction and version-0 lookup keys', () => {
  const amount = Buffer.alloc(9); amount[0] = 8; amount.writeBigUInt64LE(1n, 1);
  const t = tx({ keys: [W], pre: [bal(1, E, W, '0.000002')], post: [bal(1, E, W, '0.000001')], outer: [{ programId: TOKEN, accounts: [1, 2, 0], data: [amount.toString('base64'), 'base64'] }], version: 0 });
  t.transaction.message.accountKeys = [W]; t.meta.loadedAddresses = { writable: [ATA], readonly: [E] };
  const r = C(t); assert.equal(r.burnedRaw, '1'); assert.deepEqual(r.review, []);
});
test('six-decimal micro-burns are not rounded away in daily or grand totals', () => {
  const e = { at: SINCE, burnedRaw: '1', burned: 0.000001, decimals: 6 }; const r = foldDays({ a: e, b: { ...e, at: SINCE + 86400 } }, priceOracle(), SINCE); assert.equal(r.totals.burnedRaw, '2'); assert.equal(r.totals.burned, 0.000002);
});
test('raw balances above Number.MAX_SAFE_INTEGER keep exact token totals', () => {
  const t = tx({ pre: [bal(1, E, W, '9007199254.740993')], post: [bal(1, E, W, 0)], outer: [burn(ATA, '9007199254.740993')] }); assert.equal(C(t).burnedRaw, '9007199254740993');
});
test('missing historical price is explicit, not a current-price or $0 substitution', () => {
  const p = priceOracle([], new Map([[RWA, 999]])); assert.equal(p(RWA, '2026-09-09').usd, null);
  const r = foldDays({ a: entry(swap({ input: RWA, inputDecimals: 8 })) }, p, SINCE); assert.equal(r.totals.unpricedBuys, 1); assert.equal(r.totals.boughtUsdComplete, false); assert.equal(r.days[0].unpricedSpent[RWA], 4000);
});
test('same-day median is labelled an estimate and does not leak to another day', () => {
  const p = priceOracle([10, 30].map(quoteUsd => ({ kind: 'claim', at: SINCE, quoteMint: RWA, quoteUsd })));
  assert.equal(p(RWA, '2026-09-09').usd, 20); assert.equal(p(RWA, '2026-09-09').estimate, true); assert.equal(p(RWA, '2026-09-10').usd, null);
});
test('USDC is a disclosed peg assumption, not an exact historical USD price', () => { const p = priceOracle()(USDC, '2026-09-09'); assert.equal(p.usd, 1); assert.equal(p.estimate, true); assert.match(p.source, /assumption/); });
test('UTC half-open date ranges and explicit zero/future days', () => {
  const until = SINCE + 20 * 86400, entries = { before: { at: SINCE - 1, burnedRaw: '1' }, first: { at: SINCE, burnedRaw: '2' }, last: { at: until - 1, burnedRaw: '3' }, after: { at: until, burnedRaw: '4' } };
  const v = foldDays(entries, priceOracle(), SINCE, { until, fill: true, now: until - 2 * 86400 }); assert.equal(v.days.length, 20); assert.equal(v.totals.burnedRaw, '5'); assert.equal(v.days[0].day, '2026-09-28'); assert.equal(v.days[0].future, true);
});
test('invalid millisecond or ambiguous dates are rejected', () => { assert.throws(() => parseTimestamp('1790000000000')); assert.throws(() => parseTimestamp('not a day')); assert.equal(parseTimestamp('2026-09-09T00:00:00Z'), SINCE); });

test('1505 fresh signatures, tiny batches and repeated resumptions do not skip the middle', async () => {
  const st = state(); const old = { signature: 'old', blockTime: SINCE - 1 };
  const rows = Array.from({ length: 1505 }, (_, i) => ({ signature: `s${1505 - i}`, blockTime: SINCE + 1505 - i })); rows.push(old);
  const transactions = Object.fromEntries(rows.slice(0, -1).map(r => [r.signature, burning(r.signature, r.blockTime)]));
  const rpc = rpcHistory(rows, transactions);
  for (let i = 0; i < 800; i++) { await scanPass(st, { ...rpc, archiveConfirmed: true, batchSize: 17, maxSteps: 7 }); if (coverage(st).complete) break; }
  assert.equal(coverage(st).complete, true); assert.equal(Object.values(st.entries).filter(e => !e.skip).length, 1505);
  assert.equal(foldDays(st.entries, priceOracle(), SINCE).totals.burned, 1505);
});
test('new transactions arriving during a head scan do not advance its frozen target', async () => {
  const st = state(); st.addresses = [W];
  const t = SINCE + 10; st.cursor[W] = { newest: 'anchor', newestAt: t, before: 'old', oldestAt: SINCE - 1, backfilled: true, head: null, back: null, headCheckedAt: t };
  const rows = [{ signature: 'n2', blockTime: t + 2 }, { signature: 'n1', blockTime: t + 1 }, { signature: 'anchor', blockTime: t }];
  const transactions = Object.fromEntries(rows.map(r => [r.signature, burning(r.signature, r.blockTime)]));
  const rpc = rpcHistory(address => address === W ? rows : [], transactions, { pageCap: 1 });
  await scanPass(st, { ...rpc, archiveConfirmed: true, batchSize: 1, maxSteps: 1 });
  rows.unshift({ signature: 'arrived-later', blockTime: t + 3 }); transactions['arrived-later'] = burning('arrived-later', t + 3);
  await scanPass(st, { ...rpc, archiveConfirmed: true, batchSize: 1 });
  assert.equal(st.cursor[W].newest, 'n2'); assert.equal(st.entries['arrived-later'], undefined);
  await scanPass(st, { ...rpc, archiveConfirmed: true }); assert.ok(st.entries['arrived-later']); assert.equal(st.cursor[W].newest, 'arrived-later');
});
test('RPC null stays pending, survives restart, then is retried exactly once into totals', async () => {
  let st = state(); const rows = [{ signature: 'buy', blockTime: SINCE + 1 }, { signature: 'old', blockTime: SINCE - 1 }]; const fail = new Map([['buy', 2]]);
  const rpc = rpcHistory(rows, { buy: swap({ signature: 'buy', at: SINCE + 1, burnAll: true }) }, { fail });
  await scanPass(st, { ...rpc, archiveConfirmed: true }); assert.equal(coverage(st).complete, false); assert.equal(st.entries.buy, undefined); assert.ok(st.pending.buy);
  st = JSON.parse(JSON.stringify(st));
  for (let i = 0; i < 5 && !coverage(st).complete; i++) await scanPass(st, { ...rpc, archiveConfirmed: true });
  assert.equal(coverage(st).complete, true); assert.equal(foldDays(st.entries, priceOracle(), SINCE).totals.buys, 1); assert.equal(Object.keys(st.pending).length, 0);
});
test('short pages continue; empty non-archival history cannot claim completeness', async () => {
  const st = state(), rows = [3, 2, 1].map(n => ({ signature: `b${n}`, blockTime: SINCE + n }));
  const rpc = rpcHistory(rows, Object.fromEntries(rows.map(r => [r.signature, burning(r.signature, r.blockTime)])), { pageCap: 1 });
  await scanPass(st, { ...rpc }); assert.equal(coverage(st).historyComplete, false); assert.match(st.lastError, /empty history/); assert.ok(st.entries.b1);
});
test('thrown signature RPC errors never masquerade as empty successful history', async () => {
  const st = state(); await scanPass(st, { fetchSignatures: async () => { throw new Error('429'); }, fetchTransactions: async () => [] }); assert.equal(coverage(st).complete, false); assert.ok(st.lastError.includes('429'));
});
test('an empty account is polled again and sees later activity', async () => {
  const st = state(); const rows = []; const transactions = {}; const rpc = rpcHistory(rows, transactions);
  await scanPass(st, { ...rpc, archiveConfirmed: true }); assert.equal(coverage(st).complete, true);
  rows.push({ signature: 'late', blockTime: SINCE + 30 }); transactions.late = burning('late', SINCE + 30);
  await scanPass(st, { ...rpc, archiveConfirmed: true }); assert.ok(st.entries.late);
});
test('multi-account coverage uses the least advanced source, not the oldest single timestamp', () => {
  const st = state(); st.cursor[W] = { backfilled: true, oldestAt: SINCE - 1, headCheckedAt: SINCE + 10 * 86400 }; st.cursor[ATA] = { backfilled: false, oldestAt: SINCE + 5 * 86400, headCheckedAt: SINCE + 10 * 86400 };
  assert.equal(coverage(st).reachedAt, SINCE + 5 * 86400); const r = report(st, priceOracle(), { until: SINCE + 7 * 86400, now: SINCE + 10 * 86400 }); assert.equal(r.days.find(d => d.day === '2026-09-10').partial, true);
});
test('unknown timestamp or unparsed accounting keeps the audit incomplete', async () => {
  const st = state(), t = burning('no-time'); t.blockTime = null;
  const rpc = rpcHistory([{ signature: 'no-time', blockTime: null }], { 'no-time': t });
  await scanPass(st, { ...rpc, archiveConfirmed: true }); assert.ok(st.pending['no-time']); assert.equal(coverage(st).complete, false);
});
test('daily percentage change is null for a zero denominator or incomplete day', () => {
  const st = state(); for (const a of st.addresses) st.cursor[a] = { backfilled: true, headCheckedAt: SINCE + 5 * 86400 };
  st.entries.b = { at: SINCE + 86400, burnedRaw: '1000000' };
  const r = report(st, priceOracle(), { until: SINCE + 3 * 86400, now: SINCE + 5 * 86400 }); assert.equal(r.days[1].change.burned.pct, null); assert.equal(r.days[0].change.burned.pct, -100);
});
test('RPC credentials are redacted from public errors', () => { const s = safeMessage(new Error('failed https://rpc.example/secret?api-key=abc')); assert.ok(!s.includes('secret')); assert.ok(!s.includes('abc')); });

test('swap-log root mapping tolerates ComputeBudget instructions without invocation logs', () => {
  const t = swap();
  t.transaction.message.instructions.unshift({ programId: 'ComputeBudget111111111111111111111111111111' });
  t.transaction.message.instructions[1] = { programId: 'custom-dex' };
  for (const g of t.meta.innerInstructions) g.index++;
  t.meta.logMessages = ['Program custom-dex invoke [1]', 'Program log: Instruction: Swap', 'Program custom-dex success'];
  const r = C(t); assert.equal(r.boughtRaw, '12345000001'); assert.deepEqual(r.review, []);
});
test('total input-asset raw amounts and unpriced coverage equal the sum of UTC days', () => {
  const a = entry(swap({ input: RWA, inputDecimals: 8, amount: '2.1234' }));
  const b = { ...a, at: a.at + 86400 };
  const v = foldDays({ a, b }, priceOracle(), SINCE);
  assert.equal(v.totals.spentRaw[RWA].raw, '424680000'); assert.equal(v.totals.spentRaw[RWA].decimals, 8);
  assert.equal(v.totals.unpricedBuys, 2); assert.equal(v.totals.unpricedSpent[RWA], 4.2468);
});
test('a failed evidence write cannot mark an entry terminal or strand a pending retry', async () => {
  const s = state(), t = burning('evidence', SINCE + 10);
  const mock = rpcHistory([{ signature: 'evidence', blockTime: t.blockTime }], { evidence: t });
  await scanPass(s, { ...mock, full: true, archiveConfirmed: true, onEntry: async () => { throw new Error('disk full'); } });
  assert.ok(s.pending.evidence); assert.equal(s.entries.evidence, undefined);
  await scanPass(s, { ...mock, full: true, archiveConfirmed: true });
  assert.ok(s.entries.evidence); assert.equal(s.pending.evidence, undefined);
});
test('budget-limited passes rotate across all sources instead of starving later accounts', async () => {
  const s = state(); s.addresses = Array.from({ length: 12 }, (_, i) => `source-${i}`);
  const seen = new Set();
  for (let i = 0; i < 50; i++) await scanPass(s, { maxSteps: 1, archiveConfirmed: true, fetchSignatures: async address => { seen.add(address); return []; }, fetchTransactions: async () => [] });
  assert.equal(seen.size, 12); assert.equal(coverage(s).historyComplete, true);
});
test('a burn-shaped instruction from a non-token program is not an SPL burn', () => {
  const t = burning(); t.transaction.message.instructions[0].programId = 'not-an-SPL-program';
  const r = C(t); assert.equal(r.burnedRaw, '0'); assert.ok(r.review.length > 0);
});
test('an observed account creation is not proof of archival completeness: accounts can be recreated', async () => {
  const s=state();s.accountBirths[ATA]=SINCE+100;
  await scanPass(s,{full:true,fetchSignatures:async()=>[],fetchTransactions:async()=>[]});
  assert.equal(coverage(s).historyComplete,false);assert.match(s.lastError,/archival retention/);
});
test('unknown exchange plus observed payment is reviewable, never silently a plain receipt', () => {
  const t=swap({input:USDC});t.transaction.message.instructions[0]={programId:'unrecognized-exchange'};
  t.meta.innerInstructions[0].instructions=t.meta.innerInstructions[0].instructions.filter(ix=>ix.parsed.info.mint===E);
  const r=C(t);assert.equal(r.boughtRaw,'0');assert.equal(r.receivedRaw,'0');assert.equal(r.unclassifiedInRaw,'12345000001');assert.ok(r.review.length>0);
});
