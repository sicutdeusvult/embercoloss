// Display/background work only. Do not use these limits for signing or payouts.
export function envInt(name, fallback, min = 1, max = 86400) {
  const raw = process.env[name];
  if (raw == null || !raw.trim()) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}
export const marketsIntervalMs = () => envInt('SOLANA_MARKETS_SECONDS', 15, 5, 600) * 1000;
export const vaultIntervalMs = () => envInt('SOLANA_VAULT_SECONDS', 60, 30, 1800) * 1000;
export const indexIntervalMs = () => envInt('SOLANA_INDEX_SECONDS', 20, 5, 300) * 1000;
export const marketBodyTtlMs = () => envInt('SOLANA_MARKETS_HTTP_SECONDS', 5, 1, 60) * 1000;

// Keyed, bounded background queue. A full queue defers work until the next refresh;
// it never creates one promise per coin waiting on an unbounded RPC backlog.
export function createBackgroundQueue({ concurrency = 2, maxPending = 200 } = {}) {
  const pending = new Map(), running = new Set();
  let completed = 0, deferred = 0;
  const drain = () => {
    while (running.size < concurrency && pending.size) {
      const [key, job] = pending.entries().next().value;
      pending.delete(key); running.add(key);
      void Promise.resolve().then(job).catch(() => {}).finally(() => {
        running.delete(key); completed++; drain();
      });
    }
  };
  return {
    enqueue(key, job) {
      if (running.has(key) || pending.has(key)) return false;
      if (pending.size >= maxPending) { deferred++; return false; }
      pending.set(key, job); drain(); return true;
    },
    stats: () => ({ active: running.size, queued: pending.size, completed, deferred, concurrency, maxPending }),
  };
}

// Never wrap farther than the number of idle rows (which would duplicate work).
export function rotatingWindow(rows, cursor, limit) {
  if (!rows.length || limit <= 0) return { rows: [], cursor: 0 };
  const n = Math.min(rows.length, limit), start = cursor % rows.length;
  return { rows: Array.from({ length: n }, (_, i) => rows[(start + i) % rows.length]), cursor: (start + n) % rows.length };
}

// A separate no-burst budget for the pinned DAS requests used by market display.
// This does not touch the transaction RPC pool or fee-distribution scans.
export function createPacer(rps, { now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  let nextAt = 0;
  const gap = 1000 / rps;
  return async () => {
    const t = now(), at = Math.max(t, nextAt);
    nextAt = at + gap;
    if (at > t) await sleep(at - t);
  };
}
