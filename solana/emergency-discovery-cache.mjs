/** Public, read-only discovery checkpoints. Never a transaction journal or signer. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { durableJson, readJson } from './emergency-journal.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const DISCOVERY_CACHE_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export class DiscoveryCheckpoint {
  constructor({ directory, scope, floorSlot, now = Date.now, log = () => {} }) {
    this.now = now; this.log = log; this.resumed = false;
    this.file = directory ? path.join(directory, `${digest(scope)}.json`) : null;
    let old;
    if (this.file && fs.existsSync(this.file)) {
      try {
        const envelope = readJson(this.file);
        if (envelope?.sha256 !== digest(envelope?.data)) throw new Error('checksum mismatch');
        old = envelope.data;
      } catch { log('discovery checkpoint unreadable/invalid; starting fresh read-only coverage'); }
    }
    if (old?.version === 2 && old.scopeHash === digest(scope) && old.completedAt === null &&
        Number.isSafeInteger(old.startedAtMs) && old.startedAtMs <= now() &&
        now() - old.startedAtMs <= DISCOVERY_CACHE_MAX_AGE_MS &&
        Number.isSafeInteger(old.floorSlot) && old.floorSlot >= 0 && old.floorSlot <= floorSlot &&
        old.entries && typeof old.entries === 'object' && !Array.isArray(old.entries) &&
        old.splits && typeof old.splits === 'object' && !Array.isArray(old.splits)) {
      this.data = old; this.resumed = true;
      log(`resuming incomplete discovery checkpoint from ${new Date(old.startedAtMs).toISOString()}; cached reads are NOT a current atomic snapshot`);
    } else {
      this.data = { version: 2, scopeHash: digest(scope), startedAtMs: now(), floorSlot, completedAt: null, entries: {}, splits: {} };
      this.save();
    }
  }
  get floorSlot() { return this.data.floorSlot; }
  get startedAt() { return new Date(this.data.startedAtMs).toISOString(); }
  save() { if (this.file) durableJson(this.file, { data: this.data, sha256: digest(this.data) }); }
  get(id) { return this.data.entries[id] || null; }
  put(id, value) { this.data.entries[id] = value; delete this.data.splits[id]; this.save(); }
  forget(id) { delete this.data.entries[id]; delete this.data.splits[id]; this.save(); }
  wasSplit(id) { return this.data.splits[id] === true; }
  split(id) { this.data.splits[id] = true; delete this.data.entries[id]; this.save(); }
  complete() {
    this.data.completedAt = new Date(this.now()).toISOString(); this.save();
    // A completed scan is NEVER reused as coverage in the next dry-run or execution.
  }
}
