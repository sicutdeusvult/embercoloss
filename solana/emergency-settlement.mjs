/** Finality/retry state machine. Dependency-injected RPC/clock; never signs or rebuilds a transaction. */
export async function settleEmergencyOperation(op, { conn, journal, broadcast, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), timeoutMs = 100_000 }) {
  const a = op.attempts.at(-1);
  if (!a || a.status === 'failed') return null;
  if (a.status === 'finalized' && op.receipt?.meta && !op.receipt.meta.err) return op.receipt;
  const start = now(); let lastSend = -Infinity;
  while (now() - start < timeoutMs) {
    const status = (await conn.getSignatureStatuses([a.signature], { searchTransactionHistory: true })).value[0];
    if (status?.confirmationStatus === 'finalized') {
      if (status.err) {
        a.status = 'failed'; a.error = status.err; op.status = 'failed'; journal.put(op);
        throw new Error(`Finalized transaction failed (no proceeds moved): ${a.signature} ${JSON.stringify(status.err)}`);
      }
      const receipt = await conn.getParsedTransaction(a.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 255 });
      if (!receipt?.meta) throw Object.assign(new Error(`Finalized receipt unavailable for ${a.signature}; archive RPC required. Do not replay with a new signature.`), { fatal: true });
      if (receipt.meta.err) throw Object.assign(new Error(`RPC status/receipt disagree for ${a.signature}; do not resend`), { fatal: true });
      a.status = 'finalized'; op.status = 'finalized'; op.receipt = receipt; journal.put(op); return receipt;
    }
    if (!status && (await conn.getBlockHeight('finalized')) > a.lastValidBlockHeight) {
      a.status = 'unknown-expired'; op.status = 'unresolved'; journal.put(op);
      throw Object.assign(new Error(`AMBIGUOUS_EXPIRED ${a.signature}: expired blockhash without finalized history. No automatic replacement; audit with an archive RPC.`), { fatal: true });
    }
    if (!status && now() - lastSend > 5000) {
      lastSend = now();
      try {
        const actual = await broadcast(Buffer.from(a.raw, 'base64'));
        if (actual !== a.signature) throw Object.assign(new Error('RPC returned a different signature'), { fatal: true });
      } catch (e) {
        if (e.fatal) throw e;
        a.lastBroadcastError = String(e.message || e); journal.put(op);
        // Even a preflight/HTTP error can be ambiguous after a prior accepted broadcast.
      }
    }
    await sleep(1500);
  }
  a.status = 'unknown'; op.status = 'unresolved'; journal.put(op);
  throw Object.assign(new Error(`FINALITY_PENDING ${a.signature}; journal retained. Re-run to settle these exact bytes, not a new transaction.`), { fatal: true });
}
