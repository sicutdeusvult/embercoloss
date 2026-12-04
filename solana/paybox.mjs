// 💳 PayBox (ui.205): MoonPay's PayBox gives every X account a wallet, and its MCP server resolves an X handle to that wallet ;
// but ONLY for handles that opened the PayBox app, connected X and turned ON "Let people pay me" (it is off by default). This file
// is Ember's client for that one question: `resolve_username` over PayBox's hosted MCP endpoint (streamable HTTP, JSON-RPC 2.0,
// protocol 2025-06-18), authenticated with a personal API key from app.paybox.sh → Clients (`pbx_live_…`), which PayBox accepts as
// the same Bearer an OAuth access token would be. Nothing here moves money: the X Money module pays the resolved wallet itself,
// in USDC, from the platform wallet (solana/xmoney-pay.mjs). No key configured → the module books and waits, exactly as before.
//   PAYBOX_API_KEY      the key (required for resolution; its presence also opens the X Money module, see xmoney.mjs)
//   PAYBOX_MCP_URL      the MCP endpoint (default https://api.paybox.sh/mcp)
//   PAYBOX_TIMEOUT_MS   per-request timeout (default 15000)
const env = (k, d) => (process.env[k] === undefined || process.env[k] === '' ? d : process.env[k]);
export const payboxConfigured = () => Boolean(String(process.env.PAYBOX_API_KEY || '').trim());
const mcpUrl = () => String(env('PAYBOX_MCP_URL', 'https://api.paybox.sh/mcp'));
const timeoutMs = () => Math.max(3000, Number(env('PAYBOX_TIMEOUT_MS', 15000)) || 15000);

let fetchImpl = null; export const _setFetchForTest = f => { fetchImpl = f; };
const doFetch = (...a) => (fetchImpl || fetch)(...a);
let session = { id: '', initialized: false }; let seq = 0; let lastCallAt = 0;
const cache = new Map(); // handle → { at, v }; found and not-found both cached 10 min; the payer re-resolves per retry anyway
const CACHE_MS = 10 * 60_000;
export const _resetForTest = () => { session = { id: '', initialized: false }; seq = 0; lastCallAt = 0; cache.clear(); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** One JSON-RPC message to the MCP endpoint. Streamable HTTP answers either as plain JSON or as an SSE stream; both are read here. */
async function post(body, { expectReply = true } = {}) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${String(process.env.PAYBOX_API_KEY || '').trim()}`, 'mcp-protocol-version': '2025-06-18' };
  if (session.id) headers['mcp-session-id'] = session.id;
  const res = await doFetch(mcpUrl(), { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs()) });
  const sid = res.headers?.get?.('mcp-session-id'); if (sid) session.id = sid;
  if (res.status === 401 || res.status === 403) { session = { id: '', initialized: false }; throw new Error(`PayBox refused the key (${res.status}). PAYBOX_API_KEY must be an API key from app.paybox.sh → Clients (pbx_live_…); make sure it is current and the client is active.`); }
  if (res.status === 404 && session.id) { const e = new Error('paybox-session-lost'); e.sessionLost = true; throw e; } /* the server dropped the session: the caller re-initializes once */
  if (!expectReply) { try { await res.text(); } catch {} return null; } /* a notification: 202/204, no body to parse */
  if (!res.ok) { const txt = await res.text().catch(() => ''); throw new Error(`PayBox MCP ${res.status}: ${txt.slice(0, 200)}`); }
  const ctype = String(res.headers?.get?.('content-type') || '');
  if (ctype.includes('text/event-stream')) { /* SSE: every `data:` line is a JSON-RPC message; ours is the one with our id (or the last with a result/error) */
    const text = await res.text(); let last = null;
    for (const line of text.split(/\r?\n/)) { const m = line.match(/^data:\s*(.+)$/); if (!m) continue; try { const j = JSON.parse(m[1]); if (j && (j.result !== undefined || j.error !== undefined)) { last = j; if (j.id === body.id) return j; } } catch {} }
    if (last) return last; throw new Error('PayBox MCP: the event stream ended without a reply');
  }
  return res.json();
}
async function rpc(method, params, { expectReply = true } = {}) {
  const body = expectReply ? { jsonrpc: '2.0', id: ++seq, method, params } : { jsonrpc: '2.0', method, params };
  const j = await post(body, { expectReply }); if (!expectReply) return null;
  if (j?.error) throw new Error(`PayBox MCP ${method}: ${String(j.error.message || j.error.code || 'error').slice(0, 200)}`);
  return j?.result;
}
async function ensureSession() {
  if (session.initialized) return;
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ember-keeper', version: '1' } });
  try { await rpc('notifications/initialized', {}, { expectReply: false }); } catch {} /* some stateless servers skip the ceremony */
  session.initialized = true;
}
/** Call one MCP tool, with the handshake done lazily and redone once if the server lost the session. */
async function callTool(name, args) {
  const gap = 350 - (Date.now() - lastCallAt); if (gap > 0) await sleep(gap); lastCallAt = Date.now(); /* polite pace: the keeper never hammers PayBox */
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await ensureSession(); return await rpc('tools/call', { name, arguments: args }); }
    catch (e) { if (e?.sessionLost && attempt === 0) { session = { id: '', initialized: false }; continue; } throw e; }
  }
}
/** The result payload of a tools/call: structuredContent when the server gives it, else the first text content parsed as JSON. */
function toolPayload(result) {
  if (result?.isError) { const t = result?.content?.find?.(c => c.type === 'text')?.text || 'tool error'; throw new Error(`PayBox: ${String(t).slice(0, 200)}`); }
  if (result?.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  const t = result?.content?.find?.(c => c.type === 'text')?.text; if (t) { try { return JSON.parse(t); } catch { return { text: t }; } }
  return result || {};
}

/** The one question: which wallet does PayBox pay for this X handle? → { found, handle, solana, evm }.
 *  `found` false means the handle has not opened PayBox + connected X + turned on "Let people pay me" (off by default); the money waits.
 *  Resolution is exact and case-insensitive; a handle that changes hands resolves to the NEW owner's wallet, which is why the payer
 *  pins the first wallet it saw and HOLDS the payout when the answer changes (xmoney.mjs setWallet / xmoney-pay.mjs). */
export async function resolveHandle(handle) {
  const h = String(handle || '').replace(/^@+/, '').trim().toLowerCase(); if (!h) return { found: false, handle: '', solana: '', evm: '' };
  const hit = cache.get(h); if (hit && Date.now() - hit.at < CACHE_MS) return hit.v;
  const p = toolPayload(await callTool('resolve_username', { username: h }));
  const addr = fam => (Array.isArray(p?.addresses) ? p.addresses.find(a => a?.family === fam)?.address : '') || '';
  const v = { found: Boolean(p?.found) && Boolean(addr('solana') || addr('evm')), handle: String(p?.handle || h), solana: addr('solana'), evm: addr('evm') };
  cache.set(h, { at: Date.now(), v }); return v;
}
