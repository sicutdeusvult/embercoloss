import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { encodeBase58, decodeBase58 } from '../../solana/emergency-policy.mjs';
export const key = label => encodeBase58(createHash('sha256').update(String(label)).digest());
export const programId = key('program');
const asKey = value => ({ toBytes: () => Buffer.from(value), toBase58: () => encodeBase58(value) });
export const discr = name => createHash('sha256').update(name).digest().subarray(0, 8);
export function mockProgram(offset = 72) {
  return { programId, account: { virtualPool: { size: 424 }, transferHookPool: { size: 424 } },
    coder: { accounts: {
      memcmp: name => ({ offset: 0, bytes: encodeBase58(discr(name)) }),
      decode: (_name, data) => ({ poolState: { config: asKey(data.subarray(offset, offset + 32)),
        creator: asKey(data.subarray(offset + 32, offset + 64)), baseMint: asKey(data.subarray(offset + 64, offset + 96)) } }),
    } } };
}
export function row(name, id, config, creator = key('external-creator')) {
  const data = Buffer.alloc(168); discr(name).copy(data);
  decodeBase58(config).copy(data, 72); decodeBase58(creator).copy(data, 104); decodeBase58(key(`mint:${id}`)).copy(data, 136);
  return { pubkey: key(id), account: { data, owner: programId, executable: false } };
}
export function connection(rows = [], { onQuery, onBatch, delay = 0, slot = 100 } = {}) {
  const calls = [], batches = []; let active = 0, maxActive = 0;
  return { calls, batches, get maxActive() { return maxActive; },
    getSlot: async commitment => { assert.equal(commitment, 'finalized'); return 10; },
    getMultipleAccountsInfoAndContext: async (keys, params) => {
      assert.ok(keys.length <= 50); assert.equal(params.commitment, 'finalized'); assert.equal(params.minContextSlot, 10);
      batches.push([...keys]);
      const value = keys.map(k => {
        const r = rows.find(r => r.pubkey === k); if (!r) return null;
        const data = Buffer.alloc(424); r.account.data.copy(data); return { ...r.account, data };
      });
      return onBatch ? onBatch(keys, value) : { context: { slot }, value };
    },
    getProgramAccounts: async (owner, params) => {
      calls.push({ owner, params }); active++; maxActive = Math.max(maxActive, active);
      try {
        assert.equal(owner, programId); assert.deepEqual(params.dataSlice, { offset: 0, length: 168 });
        assert.equal(params.commitment, 'finalized'); assert.equal(params.withContext, true);
        assert.equal(params.minContextSlot, 10); assert.equal(params.filters.length, 2, 'no unfiltered global pool scans');
        const [d, f] = params.filters.map(x => x.memcmp);
        assert.equal(d.offset, 0); assert.ok([72, 104].includes(f.offset));
        const prefix = decodeBase58(f.bytes); assert.ok(prefix.length >= 1 && prefix.length <= 32);
        if (f.offset === 104) assert.equal(prefix.length, 32, 'creator scans must be source-filtered');
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        const value = rows.filter(r => params.filters.every(({ memcmp: m }) => r.account.data.subarray(m.offset, m.offset + decodeBase58(m.bytes).length).equals(decodeBase58(m.bytes))));
        return onQuery ? await onQuery(params, value, calls.length) : { context: { slot }, value };
      } finally { active--; }
    },
  };
}
