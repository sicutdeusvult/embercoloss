import test from 'node:test';
import assert from 'node:assert/strict';
import { envInt, marketsIntervalMs, vaultIntervalMs, indexIntervalMs, marketBodyTtlMs, createBackgroundQueue, rotatingWindow, createPacer } from '../solana/workload.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));

test('validated integer env and interval units', () => {
  const key = 'EMBER_WORKLOAD_TEST_VALUE';
  try {
    delete process.env[key]; assert.equal(envInt(key, 15, 5, 60), 15);
    process.env[key] = 'NaN'; assert.equal(envInt(key, 15, 5, 60), 15);
    process.env[key] = ' '; assert.equal(envInt(key, 15, 5, 60), 15);
    process.env[key] = '0'; assert.equal(envInt(key, 15, 5, 60), 5);
    process.env[key] = '500'; assert.equal(envInt(key, 15, 5, 60), 60);
    process.env[key] = '12.9'; assert.equal(envInt(key, 15, 5, 60), 12);
  } finally { delete process.env[key]; }
  for (const [name, read, seconds] of [['SOLANA_MARKETS_SECONDS', marketsIntervalMs, 45], ['SOLANA_VAULT_SECONDS', vaultIntervalMs, 180], ['SOLANA_INDEX_SECONDS', indexIntervalMs, 60], ['SOLANA_MARKETS_HTTP_SECONDS', marketBodyTtlMs, 12]]) {
    const old = process.env[name];
    try { process.env[name] = String(seconds); assert.equal(read(), seconds * 1000); }
    finally { if (old === undefined) delete process.env[name]; else process.env[name] = old; }
  }
});

test('idle rotation contains each coin at most once', () => {
  assert.deepEqual(rotatingWindow([], 0, 10), { rows: [], cursor: 0 });
  assert.deepEqual(rotatingWindow(['a','b','c'], 2, 300), { rows: ['c','a','b'], cursor: 2 });
  const first = rotatingWindow(['a','b','c','d'], 0, 3);
  assert.deepEqual(first, { rows: ['a','b','c'], cursor: 3 });
  assert.deepEqual(rotatingWindow(['a','b','c','d'], first.cursor, 3), { rows: ['d','a','b'], cursor: 2 });
});

test('holder queue limits concurrency and waiting work, deduplicates and drains after failures', async () => {
  const q = createBackgroundQueue({ concurrency: 2, maxPending: 2 });
  const gates = new Map(), ran = [];
  const job = key => () => { ran.push(key); return new Promise((resolve, reject) => gates.set(key, { resolve, reject })); };
  for (const key of ['a','b','c','d']) assert.equal(q.enqueue(key, job(key)), true);
  assert.equal(q.enqueue('a', job('a')), false);
  assert.equal(q.enqueue('c', job('c')), false);
  assert.equal(q.enqueue('e', job('e')), false);
  await flush(); assert.deepEqual(ran, ['a','b']);
  assert.equal(q.stats().active, 2); assert.equal(q.stats().queued, 2); assert.equal(q.stats().deferred, 1);
  gates.get('a').reject(new Error('RPC failed')); await flush();
  assert.deepEqual(ran, ['a','b','c']);
  assert.equal(q.enqueue('e', job('e')), true);
  gates.get('b').resolve(); await flush();
  assert.deepEqual(ran, ['a','b','c','d']);
  gates.get('c').resolve(); await flush();
  assert.deepEqual(ran, ['a','b','c','d','e']);
  gates.get('d').resolve(); gates.get('e').resolve(); await flush();
  assert.equal(q.stats().active, 0); assert.equal(q.stats().queued, 0); assert.equal(q.stats().completed, 5);
});

test('DAS pacer spaces concurrent reservations and does not accumulate idle burst credit', async () => {
  let clock = 10000; const waits = [];
  const pace = createPacer(2, { now: () => clock, sleep: async ms => { waits.push(ms); } });
  await Promise.all([pace(), pace(), pace()]);
  assert.deepEqual(waits, [500,1000]);
  clock += 5000;
  await Promise.all([pace(), pace()]); assert.deepEqual(waits, [500,1000,500]);
});
