// 🕶 Routes of the private balances for agents (solana/agent-private.mjs), mounted by server.mjs under /api/solana for the live and the
// demo server alike. The PayBox plugin's ember_private_* tools call these and nothing else.
//
//   GET  /agent/private?address=…      is it open, what it costs, what the chain will show, where a wallet stands (no session: all public)
//   POST /agent/private/join           { sender } → the Ring record, merging on and the session memo, one transaction · { claim }
//   POST /agent/private/unlock         { sender } → a memo-only transaction · { claim }
//   POST /agent/private/session        { sender, claim, signature } → { session, expiresAt }
//   POST /agent/private/balance        { session } → every token of the private balance
//   POST /agent/private/history        { session, limit }
//   POST /agent/private/deposit        { sender, token, amount } → the deposit and the session memo, one transaction · { claim }
//   POST /agent/private/send           { sender, session, to, token, amount } → { job }
//   POST /agent/private/withdraw       { sender, session, to?, token, amount } → { job }
//   POST /agent/private/consolidate    { sender, session, token } → { job }
//   POST /agent/private/swap           { sender, session, from, to, amount, slippage_bps } → { job, swap, plan }
//   POST /agent/private/proposal       { sender, session, job } → { transactionBase64, expiresAt, … } once the proof is there (409 NOT_READY until then)
//
// Everything that carries a session is a POST, so a token never lands in an access log as a query string. A refusal is { error, code } with the
// status the code implies (401 a missing session, 409 not ready or busy, 410 a proof too old, 429 a budget, 503 switched off).
// The per-address limits here are wide on purpose: PayBox's sandbox calls from a few shared addresses, and a prepared transaction is polled. What
// really bounds the cost is counted per wallet and per day inside agent-private.mjs (proofs, reads, merges).
import * as P from './agent-private.mjs';
import { RINGS } from './rings.mjs';

const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);
/** @param ctx { json, readJson, rate, demo, configured, rows } from server.mjs. Returns true when the route was one of these. */
export async function handlePrivate(req, res, p, url, ctx) {
  if (p !== '/agent/private' && !p.startsWith('/agent/private/')) return false;
  try { await route(req, res, p, url, ctx); }
  catch (e) { const status = Number(e?.status || e?.statusCode) || 400; ctx.json(res, status, { error: String(e?.message || e).slice(0, 500), ...(e?.code ? { code: String(e.code) } : {}) }, status === 429 || status === 409 ? { 'retry-after': '3' } : {}); }
  return true;
}
async function route(req, res, p, url, ctx) {
  const { json, readJson, rate, demo } = ctx; const get = req.method === 'GET', post = req.method === 'POST'; const noStore = { 'cache-control': 'no-store' }; const rows = ctx.rows || [];
  // A PayBox proposal is a mainnet transaction. A server whose Ring is on devnet (the operator's spike can run there) offers nothing over these routes.
  const elsewhere = !demo && RINGS.network !== 'mainnet' ? `the Ring of this server is on ${RINGS.network}; PayBox proposes mainnet transactions only` : '';
  if (p === '/agent/private') { if (!get) { json(res, 405, { error: 'Use GET.' }); return; } rate(req, 'agent-read', 60); const address = str(url.searchParams.get('address') || url.searchParams.get('wallet'), 64); const st = demo ? P.demoStatus({ address }) : await P.statusView({ address }); json(res, 200, elsewhere ? { ...st, enabled: false, exitOnly: false, why: elsewhere } : st, noStore); return; }
  if (!post) { json(res, 405, { error: 'Use POST.' }); return; }
  if (!demo && !ctx.configured) { json(res, 503, { error: 'This server has no Solana RPC configured.', code: 'PRIVATE_OFF' }); return; }
  if (elsewhere) { json(res, 503, { error: `Private balances are not offered here: ${elsewhere}.`, code: 'PRIVATE_OFF' }); return; }
  const sub = p.slice('/agent/private/'.length); const body = await readJson(req); const sender = str(body.sender || body.wallet, 64), session = str(body.session, 200), token = str(body.token || 'SOL', 64), amount = str(body.amount, 40);
  switch (sub) {
    case 'join': rate(req, 'private-write', 30); json(res, 200, demo ? P.demoJoin({ sender }) : await P.prepareJoin({ sender }), noStore); return;
    case 'unlock': rate(req, 'private-write', 30); json(res, 200, demo ? P.demoUnlock({ sender }) : await P.prepareUnlock({ sender }), noStore); return;
    case 'session': { rate(req, 'private-session', 30); const a = { sender, claim: str(body.claim, 80), signature: str(body.signature, 100) }; json(res, 200, demo ? P.demoSession(a) : await P.openSession(a), noStore); return; }
    case 'balance': rate(req, 'private-read', 120); json(res, 200, demo ? P.demoBalance({ session }) : await P.balanceView({ session }), noStore); return;
    case 'history': rate(req, 'private-read', 120); json(res, 200, demo ? P.demoHistory({ session, limit: Number(body.limit) || 10 }) : await P.historyView({ session, limit: Number(body.limit) || 10 }), noStore); return;
    case 'deposit': rate(req, 'private-write', 30); json(res, 200, demo ? await P.demoDeposit({ sender, token, amount }, rows) : await P.prepareDeposit({ sender, token, amount }), noStore); return;
    case 'send': { rate(req, 'private-prove', 30); const a = { sender, session, to: str(body.to, 64), token, amount }; json(res, 200, demo ? await P.demoSend(a, rows) : await P.prepareSend(a), noStore); return; }
    case 'withdraw': { rate(req, 'private-prove', 30); const a = { sender, session, to: str(body.to, 64), token, amount }; json(res, 200, demo ? await P.demoWithdraw(a, rows) : await P.prepareWithdraw(a), noStore); return; }
    case 'consolidate': { rate(req, 'private-prove', 30); const a = { sender, session, token }; json(res, 200, demo ? await P.demoConsolidate(a, rows) : await P.prepareConsolidate(a), noStore); return; }
    case 'swap': { rate(req, 'private-prove', 30); const a = { sender, session, from: str(body.from || 'SOL', 64), to: str(body.to, 64), amount, slippageBps: Number(body.slippage_bps || body.slippageBps || 300) }; json(res, 200, demo ? await P.demoSwap(a, rows) : await P.prepareSwap(a), noStore); return; }
    case 'proposal': { rate(req, 'private-read', 120); const a = { sender, session, job: str(body.job, 40) }; json(res, 200, demo ? P.demoCollect(a) : await P.collect(a), noStore); return; }
    default: json(res, 404, { error: 'Not found.' });
  }
}
