// 🤖 ui.289 · Agents on Ember, through PayBox. An MCP plugin (paybox-plugin/) runs inside PayBox's sandbox and calls this API; PayBox holds the
// user's wallet, shows every transaction, asks for the passkey and signs. Three things live here:
//   READS   compact market rows, one coin, the pairs, the modules: what an agent needs to reason, nothing it does not.
//   TRADES  a buy or a sell as ONE unsigned transaction for the user's wallet (the curve, Jupiter after graduation, or a routed buy paid in
//           another token), amounts in human units, the quote beside it. PayBox refreshes the blockhash, simulates, signs, broadcasts.
//   LAUNCH  by ticket. Meteora's pool creation needs the creator's signature AND the new mint's, and PayBox signs exactly one key per
//           transaction, so the agent's user cannot be the on-chain creator. Instead: the agent opens a ticket (name, symbol, pair, module),
//           the user pays it (a SOL transfer to the platform wallet with the ticket's memo, signed in PayBox), the platform launches the coin
//           custodially (payer + on-chain creator = the platform key) and the record names the user as the creator: the keeper pays the
//           module's creator side to that wallet, the site shows it as the creator. Payment is verified on chain (memo, source, amount), each
//           signature counts once, a ticket expires unpaid after AGENT_LAUNCH_TTL_MINUTES, and a launch the program refuses after payment is
//           marked `failed` with the reason for the operator to refund. Nothing here holds a key of the user's. Env:
//   AGENT_LAUNCH_OFF=1       no tickets (reads and trades still answer)   AGENT_LAUNCH_SOL   the ticket price in SOL (0.05: rent + Ember's fee)
//   AGENT_LAUNCH_TTL_MINUTES ticket life (30)                              AGENT_TICKETS_FILE  where tickets live (.data/agent-launches.json)
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import { emit } from './events.mjs';
import { feeBpsList, feeBpsDefault, allowedModes } from './whitelabel.mjs'; /* ⚙️ ui.327: the white-label knobs, pure */

const on = v => /^(1|true|yes|on)$/i.test(String(v || ''));
export const AGENT = {
  enabled: () => !on(process.env.AGENT_LAUNCH_OFF),
  priceSol: () => Math.max(0.01, Math.min(5, Number(process.env.AGENT_LAUNCH_SOL || 0.05))),
  priceLamports: () => Math.round(AGENT.priceSol() * 1e9),
  ttlMin: () => Math.max(5, Math.min(240, Number(process.env.AGENT_LAUNCH_TTL_MINUTES || 30))),
  maxOpenPerWallet: 3, maxOpen: 60, scanLimit: 100, /* the platform wallet is busy (the keeper claims through it): a wide window for the memo scan; the agent's own signature needs no scan */
  site: () => String(process.env.SITE_URL || process.env.PUBLIC_URL || 'https://embercurve.fun').replace(/\/$/, ''),
  version: '4', /* 🪙 ui.321: any-token trades, swaps, transfers, balances, history · 📈 ui.331: Jupiter Perps · 🕶 4: private balances (Solana Privacy Rings; plugin 1.3) */
};
export const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const PLACEHOLDER_BLOCKHASH = '11111111111111111111111111111111'; /* PayBox supplies a fresh one before simulation and again before signing */
export const WSOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const memoOf = id => `ember:launch:${id}`;
/** The modules an agent may pick: the ones that launch with no extra setting and pay out without an operator's hand. Pure. */
export const AGENT_MODULES = ['keep', 'holders', 'burn', 'bounty', 'dip', 'diamond', 'lotto', 'deep', 'booster', 'vault', 'ghost', 'veil', 'tollgate', 'reflection', 'turnstile'];
/** 💵 ui.290: X Money joins the list when its rail is open (PAYBOX_API_KEY on the server): the coin's fees pay an X handle in USDC, through PayBox. Pure.
 *  ⚙️ ui.327: SOLANA_MODES_ALLOWED narrows it to the modules this deployment offers (the same gate prepareLaunch applies); unset, the list is untouched. */
/** ⛏ The four DLMM Pro modules join it while the server runs them (EMBER_DLMM_PRO=1): they launch with no extra setting, like the fifteen. Pure over the env. */
export const PRO_AGENT_MODULES = ['wall', 'bedrock', 'farm', 'citadel'];
const proOn = () => /^(1|true|yes|on)$/i.test(String(process.env.EMBER_DLMM_PRO || ''));
export const agentModules = ({ xmoney = false, pro = proOn(), allowed = allowedModes() } = {}) => { const list = [...AGENT_MODULES, ...(pro ? PRO_AGENT_MODULES : []), ...(xmoney ? ['xmoney'] : [])]; return allowed ? list.filter(id => allowed.includes(id)) : list; };
export const MODE_BLURB = { keep: 'the creator side of the fees lands in your wallet, in the pair token', holders: 'the creator side pays the holders by balance, in the pair token', burn: 'the creator side buys the coin back and burns it', bounty: 'the creator side goes to the biggest buyer of each round', dip: 'the creator side buys the dips', diamond: 'the creator side pays the holders who never sold', lotto: 'SuperLotto: ten holders share the pot every round, a daily jackpot (3% tax)', deep: 'the creator side deepens the pool after graduation', booster: 'the creator side buys $EMBER for the holders', vault: 'the creator side is locked until milestones and then paid to holders', ghost: 'the creator side is paid in secret to random holders', veil: 'the creator side pays holders through a privacy veil', tollgate: 'a 2% Token-2022 transfer fee on every venue, collected and burned, plus buybacks', reflection: 'a 2% transfer fee on every venue, paid to the holders', turnstile: 'a 2% transfer fee on every venue feeding a SuperLotto (3% tax)', xmoney: 'X Money: the creator side is swapped to USDC and paid to an X handle through PayBox (x_handle; the handle needs Let people pay me on in PayBox)',
  wall: 'The Wall: the creator side stands as limit bids under the price on the coin\'s own Meteora DLMM Pro pool; what the bids buy is burned', bedrock: 'Bedrock: the creator side becomes liquidity under the price on the coin\'s Meteora DLMM Pro pool, locked for good', farm: 'Farm: the creator side is streamed in SOL to whoever provides liquidity in range on the coin\'s Meteora DLMM Pro pool', citadel: 'Citadel: half as The Wall, three tenths as Bedrock, a fifth as the Farm, on one Meteora DLMM Pro pool' };
const X_SPEEDS = ['standard', 'fast', 'whale'];
const normX = h => String(h || '').trim().replace(/^@+/, '').toLowerCase(); const isX = h => /^[a-z0-9_]{1,15}$/.test(normX(h));
export const FEE_BPS = feeBpsList() /* ⚙️ ui.327: SOLANA_FEE_BPS; unset [100, 200, 250, 300] */, FEE_DEFAULT_BPS = feeBpsDefault(FEE_BPS), GRADUATE_USD = [15000, 25000, 35000, 40000, 69000, 100000];
export const _deps = { now: () => Math.floor(Date.now() / 1000) };
const n = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const clip = (s, k = 200) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, k);
const isPubkey = s => { try { new PublicKey(String(s)); return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s)); } catch { return false; } };

// ---------------------------------------------------------------- amounts (pure, no floats on the money path)
/** "0.5" with 9 decimals is "500000000". Throws on anything that is not a plain positive decimal. */
export function toRaw(amount, decimals) {
  const s = String(amount ?? '').trim(); if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`amount must be a plain decimal number, got "${s.slice(0, 20)}"`);
  const [i, f = ''] = s.split('.'); const d = Math.max(0, Math.min(18, Number(decimals) || 0)); const frac = (f + '0'.repeat(d)).slice(0, d);
  const raw = BigInt(i + frac); if (raw <= 0n) throw new Error('amount must be above zero'); return raw.toString();
}
/** The other way: a raw integer string as a decimal string, trailing zeros trimmed. */
export function fromRaw(raw, decimals) {
  const d = Math.max(0, Number(decimals) || 0); const s = BigInt(String(raw || '0')).toString().padStart(d + 1, '0'); const i = s.slice(0, s.length - d), f = s.slice(s.length - d).replace(/0+$/, '');
  return f ? `${i}.${f}` : i;
}
export const clampSlippage = v => Math.max(50, Math.min(1500, Math.round(n(v) || 300)));

// ---------------------------------------------------------------- reads (pure over market rows)
const MODE_LABEL = { xmoney: 'X Money', keep: 'Keep it', holders: 'Holder rewards', burn: 'Buyback & burn', bounty: 'Top Buyer Bounty', dip: 'Dip Defender', diamond: 'Diamond Hands', lotto: 'SuperLotto', deep: 'Deep Pool', booster: 'EMBER Booster', vault: 'Milestone Vault', ghost: 'Ghost', veil: 'Veil', tollgate: 'Tollgate', reflection: 'Reflection', turnstile: 'Turnstile', paper: 'Paper Mill', yolo: 'YOLO', gacha: 'Gacha', fomo: 'fomode', split: 'Split', lp: 'LP Farm', sister: 'Sister coin', basket: 'Stock Basket', ipobell: 'IPO Bell', redpacket: 'Red Packet', blackout: 'Blackout', wall: 'The Wall', bedrock: 'Bedrock', farm: 'Farm', citadel: 'Citadel' };
/** 🖼 ui.326: a coin image as a URL a phone or an agent can fetch. Ember keeps ipfs:// URIs and site-relative paths on the record; the site serves both. */
export function imageUrl(v, site = AGENT.site()) {
  const s = String(v || '').trim(); if (!s) return '';
  const m = s.match(/^ipfs:\/\/(?:ipfs\/)?([A-Za-z0-9]+(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)*)$/); if (m) return `${site}/img/${m[1]}`;
  if (s.startsWith('/')) return `${site}${s}`;
  return /^https?:\/\//i.test(s) ? s : '';
}
/** One market row as the agent reads it: the figures, the pair, the module, the page. Pure. */
export function agentRow(r, { site = AGENT.site() } = {}) {
  if (!r) return null; const mode = r.mode || 'keep';
  return { symbol: r.symbol, name: r.name, pool: r.pool, mint: r.mint, page: `${site}/t/${r.mint}`, image: imageUrl(r.image, site) /* 🖼 ui.326 */, description: clip(r.description, 280),
    pair: { ticker: r.quoteTicker, mint: r.quoteMint, decimals: n(r.quoteDecimals), usd: n(r.quoteUsd) }, module: { id: mode, label: MODE_LABEL[mode] || mode }, feePct: n(r.feeBps) / 100,
    priceUsd: n(r.priceUsd), marketCapUsd: Math.round(n(r.marketCapUsd)), graduated: Boolean(r.graduated), progressPct: r.graduated ? 100 : Math.round(Math.max(0, Math.min(1, n(r.progress))) * 1000) / 10, graduateUsd: n(r.graduateUsd),
    volume24hUsd: Math.round(n(r.volume24hUsd)), fees24hUsd: Math.round(n(r.fees24hUsd) * 100) / 100, trades24h: n(r.trades24h), holders: n(r.holders), createdAt: n(r.createdAt), creator: r.creator || '', ...(r.custodial ? { launchedVia: r.custodial.via } : {}), links: r.links || {} };
}
export const AGENT_SORTS = ['hot', 'new', 'graduating', 'volume', 'mcap', 'holders'];
/** The list an agent asks for: a sort, a text filter, a cap. Pure. */
export function pickRows(rows, { sort = 'hot', q = '', limit = 10, via = '' } = {}) {
  const s = AGENT_SORTS.includes(sort) ? sort : 'hot'; const needle = clip(q, 40).toLowerCase(); const cap = Math.max(1, Math.min(50, Math.round(n(limit) || 10))); const launchedVia = String(via || '').trim().toLowerCase(); /* 'paybox': only the coins an agent launched through PayBox */
  let list = (rows || []).filter(r => r && !r.hidden && !r.retired && (r.engine || 'dbc') === 'dbc' /* the curve coins: what the trade tools build for (listings ride the site's list, not the agent's) */ && (!needle || String(r.symbol || '').toLowerCase().includes(needle) || String(r.name || '').toLowerCase().includes(needle) || r.mint === q || r.pool === q));
  if (s === 'graduating') list = list.filter(r => !r.graduated);
  if (launchedVia) list = list.filter(r => String(r.custodial?.via || '').toLowerCase() === launchedVia);
  const key = { hot: r => n(r.volume24hUsd) * 1e3 + n(r.trades24h) + n(r.createdAt) / 1e9, new: r => n(r.createdAt), graduating: r => n(r.progress), volume: r => n(r.volume24hUsd), mcap: r => n(r.marketCapUsd), holders: r => n(r.holders) }[s];
  return list.slice().sort((a, b) => key(b) - key(a)).slice(0, cap);
}
/** The pairs an agent may launch on or pay with: the enabled quotes, base pairs first. Pure. */
export function pairRows(quotes, { limit = 80 } = {}) {
  const rank = q => (q.mint === WSOL ? 0 : q.mint === USDC ? 1 : q.group === 'base' ? 2 : q.group === 'crypto' ? 3 : 4);
  return (quotes || []).filter(q => q && q.enabled !== false && !q.retired).slice().sort((a, b) => rank(a) - rank(b) || n(b.usdPrice) - n(a.usdPrice)).slice(0, Math.max(1, Math.min(200, limit))).map(q => ({ ticker: q.ticker, name: q.name || q.ticker, mint: q.mint, decimals: n(q.decimals), group: q.group || '', provider: q.provider || '', usd: n(q.usdPrice) }));
}
/** A pair named by ticker or mint, from the registry. Pure; null when unknown or off. */
export function resolvePair(quotes, want) {
  const w = String(want || '').trim(); if (!w) return null; const hit = (quotes || []).find(q => q.mint === w) || (quotes || []).find(q => String(q.ticker || '').toUpperCase() === w.toUpperCase());
  return hit && hit.enabled !== false && !hit.retired ? hit : null;
}

// ---------------------------------------------------------------- the launch ticket (pure parts)
/** The agent's launch request, checked and normalised. Pure over the registry and the module list. Returns { ok, params } or { ok: false, error }. */
export const LAUNCH_VIAS = ['paybox', 'seeker']; /* 📱 ui.325: where an agent launch comes from: a PayBox agent (the default), or Ember for Seeker (the Android app) */
export function normalizeLaunch(body, { quotes, modules = AGENT_MODULES } = {}) {
  const b = body || {}; const name = clip(b.name, 32); const symbol = clip(b.symbol, 10).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const via = String(b.via || 'paybox').trim().toLowerCase(); if (!LAUNCH_VIAS.includes(via)) return { ok: false, error: `via: one of ${LAUNCH_VIAS.join(', ')}` };
  if (name.length < 2) return { ok: false, error: 'name: 2 to 32 characters' }; if (symbol.length < 2) return { ok: false, error: 'symbol: 2 to 10 letters or digits' };
  const wallet = String(b.wallet || b.sender || '').trim(); if (!isPubkey(wallet)) return { ok: false, error: 'wallet: the Solana address PayBox will sign with (base58)' };
  const pair = resolvePair(quotes, b.quote || b.pair || 'SOL'); if (!pair) return { ok: false, error: `quote: unknown or disabled pair "${clip(b.quote || b.pair, 40)}" (GET /api/solana/agent lists them)` };
  const mode = String(b.module || b.mode || 'holders').trim().toLowerCase(); if (!modules.includes(mode)) return { ok: false, error: `module: one of ${modules.join(', ')}` };
  let feeBps = b.fee_pct !== undefined && b.fee_pct !== null ? Math.round(n(b.fee_pct) * 100) : b.feeBps !== undefined ? Math.round(n(b.feeBps)) : FEE_DEFAULT_BPS; if (mode === 'lotto' || mode === 'turnstile') feeBps = 300; if (!FEE_BPS.includes(feeBps)) return { ok: false, error: `fee_pct: one of ${FEE_BPS.map(x => x / 100).join(', ')}` };
  const graduateUsd = b.graduate_usd !== undefined && b.graduate_usd !== null ? Math.round(n(b.graduate_usd)) : b.graduateUsd !== undefined ? Math.round(n(b.graduateUsd)) : 35000; if (!GRADUATE_USD.includes(graduateUsd)) return { ok: false, error: `graduate_usd: one of ${GRADUATE_USD.join(', ')}` };
  const url = (v, k = 300) => { const s = clip(v, k); if (!s) return ''; if (!/^https:\/\/[^\s]+$/i.test(s)) throw new Error(`${s.slice(0, 30)} must be an https URL`); return s; };
  let image, links; try { image = url(b.image_url || b.image, 500); links = { website: url(b.website || b.links?.website), x: url(b.x || b.links?.x), telegram: url(b.telegram || b.links?.telegram) }; } catch (e) { return { ok: false, error: String(e.message) }; }
  let x = {}; if (mode === 'xmoney') { /* 💵 ui.290: one handle, or up to three with a split in percent; the speed of the milestones; charity */
    const rows = Array.isArray(b.x_handles) && b.x_handles.length ? b.x_handles.slice(0, 3).map(r => ({ handle: normX(r?.handle), bps: Math.round(n(r?.pct) * 100) })) : [{ handle: normX(b.x_handle || b.xHandle), bps: 10_000 }];
    if (rows.some(r => !isX(r.handle))) return { ok: false, error: 'x_handle: the X handle the fees pay (1 to 15 letters, digits or _), required with module xmoney' };
    if (rows.reduce((a, r) => a + r.bps, 0) !== 10_000) return { ok: false, error: 'x_handles: the pct of the handles must add up to 100' }; if (new Set(rows.map(r => r.handle)).size !== rows.length) return { ok: false, error: 'x_handles: a handle appears twice' };
    const speed = String(b.x_speed || b.xSpeed || 'standard').toLowerCase(); if (!X_SPEEDS.includes(speed)) return { ok: false, error: `x_speed: ${X_SPEEDS.join(', ')}` };
    x = { xHandle: rows[0].handle, ...(rows.length > 1 ? { xHandles: rows } : {}), xSpeed: speed, xCharity: Boolean(b.x_charity ?? b.xCharity) }; }
  let holdersBps; if (mode === 'holders') { holdersBps = b.holders_pct !== undefined && b.holders_pct !== null ? Math.round(n(b.holders_pct) * 100) : 10_000; if (!(holdersBps >= 1000 && holdersBps <= 10_000)) return { ok: false, error: 'holders_pct: 10 to 100 (the share of the creator side that goes to the holders; the rest to you)' }; }
  return { ok: true, params: { wallet, via, name, symbol, description: clip(b.description, 600), image, links, quoteMint: pair.mint, quoteTicker: pair.ticker, mode, feeBps, graduateUsd, ...(holdersBps ? { holdersBps } : {}), ...x } };
}
/** A fresh ticket. Pure given the id. */
export function ticketOf(params, { now = _deps.now(), id = randomBytes(6).toString('hex'), payTo, lamports = AGENT.priceLamports(), ttlMin = AGENT.ttlMin() } = {}) {
  return { id, status: 'open', wallet: params.wallet, params, payTo, lamports, memo: memoOf(id), createdAt: now, expiresAt: now + ttlMin * 60, paidAt: 0, paidSig: '', paidLamports: 0, launchedAt: 0, mint: '', pool: '', signature: '', error: '', attempts: 0 };
}
/** The payment as one unsigned legacy transaction for the user's wallet: a SOL transfer to the platform wallet and the ticket's memo. Fee payer
 *  and only signer: the user. Placeholder blockhash (PayBox puts a fresh one in). Pure. */
export function paymentTx({ sender, payTo, lamports, memo }) {
  const from = new PublicKey(sender), to = new PublicKey(payTo);
  const tx = new Transaction({ feePayer: from, recentBlockhash: PLACEHOLDER_BLOCKHASH });
  tx.add(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: BigInt(lamports) }));
  tx.add(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(String(memo), 'utf8') }));
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}
/** Did this parsed transaction pay this ticket? The memo names the ticket, a system transfer from the ticket's wallet to the platform carries at
 *  least the price, the transaction did not fail. Pure over the RPC's parsed JSON. */
export function verifyPayment(parsed, t) {
  if (!parsed || parsed.meta?.err) return { ok: false, error: parsed ? 'the transaction failed on chain' : 'transaction not found' };
  const ixs = [...(parsed.transaction?.message?.instructions || []), ...((parsed.meta?.innerInstructions || []).flatMap(x => x.instructions || []))];
  const memoHit = ixs.some(ix => (ix.program === 'spl-memo' || String(ix.programId || '') === MEMO_PROGRAM.toBase58()) && String(ix.parsed || '').includes(t.memo));
  if (!memoHit) return { ok: false, error: 'the memo does not name this ticket' };
  let lamports = 0n; for (const ix of ixs) { const p = ix.parsed; if (ix.program === 'system' && p && typeof p === 'object' && p.type === 'transfer' && p.info?.destination === t.payTo && p.info?.source === t.wallet) lamports += BigInt(String(p.info.lamports || 0)); }
  if (lamports < BigInt(t.lamports)) return { ok: false, error: `paid ${Number(lamports) / 1e9} SOL from ${t.wallet.slice(0, 6)}…, the ticket costs ${t.lamports / 1e9} SOL` };
  if (parsed.blockTime && parsed.blockTime < t.createdAt - 600) return { ok: false, error: 'the payment is older than the ticket' };
  return { ok: true, lamports: Number(lamports) };
}
/** What the agent sees of a ticket: never the internals, always the next step. Pure. */
export function ticketView(t, { now = _deps.now(), site = AGENT.site() } = {}) {
  const open = t.status === 'open' && t.expiresAt > now; const next = { open: 'pay the ticket: have PayBox sign the transaction in this answer, then call the status tool with the transaction signature', paid: 'paid; the platform launches the coin within a minute: ask for the status again', launching: 'launching now: ask again in 30 seconds', launched: 'launched', failed: 'the launch failed after payment; Ember refunds the ticket by hand, the reason is in `error`', expired: 'the ticket expired unpaid; open a new one' }[open ? 'open' : t.status === 'open' ? 'expired' : t.status];
  return { ticket: t.id, status: open ? 'open' : t.status === 'open' ? 'expired' : t.status, next, wallet: t.wallet, coin: { name: t.params.name, symbol: t.params.symbol, pair: t.params.quoteTicker, module: t.params.mode, feePct: t.params.feeBps / 100, graduateUsd: t.params.graduateUsd, ...(t.params.xHandle ? { xHandle: t.params.xHandle, ...(t.params.xHandles ? { xHandles: t.params.xHandles.map(r => `@${r.handle} ${r.bps / 100}%`).join(', ') } : {}) } : {}) }, price: { sol: t.lamports / 1e9, lamports: t.lamports, to: t.payTo, memo: t.memo }, expiresAt: t.expiresAt, paidSignature: t.paidSig || '', ...(t.mint ? { mint: t.mint, pool: t.pool, page: `${site}/t/${t.mint}`, launchSignature: t.signature } : {}), ...(t.error ? { error: t.error } : {}), ...(open ? { transactionBase64: paymentTx({ sender: t.wallet, payTo: t.payTo, lamports: t.lamports, memo: t.memo }) } : {}) };
}

// ---------------------------------------------------------------- the ticket book (state)
const file = () => path.resolve(process.env.AGENT_TICKETS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'agent-launches.json'));
let book = null;
export function readBook() { if (!book) book = readJsonSafe(file(), null) || { tickets: [], usedSigs: [] }; if (!Array.isArray(book.tickets)) book.tickets = []; if (!Array.isArray(book.usedSigs)) book.usedSigs = []; return book; }
const save = () => { try { atomicWrite(file(), JSON.stringify(readBook())); } catch {} };
export const _resetBook = () => { book = null; };
export const openTickets = (now = _deps.now()) => readBook().tickets.filter(t => t.status === 'open' && t.expiresAt > now);
export function ticket(id) { return readBook().tickets.find(t => t.id === String(id || '')) || null; }
/** A ticket as a row of the launches list: the ticket view (no payment transaction) with its clock and signatures. */
export function launchRow(t, { now = _deps.now(), site = AGENT.site() } = {}) { const { transactionBase64: _tx, ...v } = ticketView(t, { now, site }); void _tx; return { ...v, via: t.params?.via || 'paybox' /* 📱 ui.325 */, createdAt: t.createdAt, paidAt: t.paidAt || 0, launchedAt: t.launchedAt || 0 }; }
/** Every launch that came through the agent API (PayBox), newest first. status: 'launched' (the default: launched, launching and paid, i.e. real coins and coins about to exist),
 *  'all', or one of open | paid | launching | launched | failed | expired; wallet: one user's tickets only; limit ≤ 200. Counts cover the whole book. */
export function listTickets({ status = 'launched', wallet = '', via = '', limit = 50, now = _deps.now(), site = AGENT.site() } = {}) {
  const want = String(status || 'launched').trim().toLowerCase(); const w = String(wallet || '').trim(); const v = String(via || '').trim().toLowerCase(); const cap = Math.max(1, Math.min(200, Math.round(n(limit) || 50)));
  const stateOf = t => (t.status === 'open' ? (t.expiresAt > now ? 'open' : 'expired') : t.status);
  const all = readBook().tickets.map(t => ({ t, state: stateOf(t) })); const counts = { open: 0, paid: 0, launching: 0, launched: 0, failed: 0, expired: 0 }; for (const { state } of all) counts[state] = (counts[state] || 0) + 1;
  const keep = ({ t, state }) => (!w || t.wallet === w) && (!v || (t.params?.via || 'paybox') === v) && (want === 'all' || (want === 'launched' ? ['launched', 'launching', 'paid'].includes(state) : state === want));
  const picked = all.filter(keep).sort((a, b) => ((b.t.launchedAt || b.t.paidAt || b.t.createdAt) - (a.t.launchedAt || a.t.paidAt || a.t.createdAt)) || (b.t.createdAt - a.t.createdAt) /* a tie on activity: the newer ticket first */);
  return { launches: picked.slice(0, cap).map(({ t }) => launchRow(t, { now, site })), total: picked.length, counts, status: want, ...(w ? { wallet: w } : {}) };
}
/** Open a ticket for an agent's launch. Throws in words. */
export function createTicket(body, { now = _deps.now(), quotes, payTo, modules = AGENT_MODULES } = {}) {
  if (!AGENT.enabled()) throw new Error('agent launches are off on this server (AGENT_LAUNCH_OFF)');
  const r = normalizeLaunch(body, { quotes, modules }); if (!r.ok) throw new Error(r.error);
  const B = readBook(); const open = B.tickets.filter(t => t.status === 'open' && t.expiresAt > now);
  if (open.filter(t => t.wallet === r.params.wallet).length >= AGENT.maxOpenPerWallet) throw new Error(`this wallet already has ${AGENT.maxOpenPerWallet} open tickets: pay or let one expire`);
  if (open.length >= AGENT.maxOpen) throw new Error('too many open tickets right now, try again in a few minutes');
  const t = ticketOf(r.params, { now, payTo }); B.tickets.unshift(t); B.tickets = B.tickets.slice(0, 2000); save(); return t;
}
/** Mark a ticket paid when the chain says so. `fetchParsed(sig)` and `scanMemos()` are the chain reads (seams for the suite). */
export async function confirmTicket(id, { signature = '', now = _deps.now(), fetchParsed, scanMemos } = {}) {
  const t = ticket(id); if (!t) throw new Error('unknown ticket'); if (t.status !== 'open') return t; if (t.expiresAt <= now) { t.status = 'expired'; save(); return t; }
  const B = readBook(); let sig = String(signature || '').trim();
  if (!sig && scanMemos) { const hits = await scanMemos(); sig = (hits || []).find(h => String(h.memo || '').includes(t.memo) && !h.err)?.signature || ''; }
  if (!sig) return t; if (B.usedSigs.includes(sig)) throw new Error('that signature already paid a ticket');
  const parsed = await fetchParsed(sig); const v = verifyPayment(parsed, t); if (!v.ok) throw new Error(v.error);
  t.status = 'paid'; t.paidAt = now; t.paidSig = sig; t.paidLamports = v.lamports; B.usedSigs.push(sig); B.usedSigs = B.usedSigs.slice(-5000); save();
  emit({ kind: 'agent', pool: '', mint: '', symbol: t.params.symbol, ticker: t.params.quoteTicker, extra: { step: 'paid', wallet: t.wallet, ticket: t.id } });
  return t;
}
/** The chain reads the live loop uses. */
async function chain() { const D = await import('./dbc.mjs'); const conn = D.solanaConnection(); const payTo = D.platformPubkey().toBase58();
  return { payTo, fetchParsed: sig => conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }), scanMemos: async () => (await conn.getSignaturesForAddress(new PublicKey(payTo), { limit: AGENT.scanLimit }, 'confirmed')).map(s => ({ signature: s.signature, memo: s.memo || '', err: s.err })) }; }
/** Confirm from the API: with a signature when the agent has it, else by scanning the platform wallet's recent memos. */
export async function confirmLive(id, { signature = '', now = _deps.now() } = {}) { const c = await chain(); return confirmTicket(id, { signature, now, fetchParsed: c.fetchParsed, scanMemos: signature ? null : c.scanMemos }); }
/** Launch a paid ticket custodially. `launch(params)` is the seam: the live one builds the pool transaction with the platform as payer and creator, signs, submits. */
export async function launchTicket(t, { now = _deps.now(), launch, log = () => {} } = {}) {
  if (t.status !== 'paid') return t; t.status = 'launching'; t.attempts = (t.attempts || 0) + 1; save();
  try { const r = await launch(t.params); t.status = 'launched'; t.launchedAt = now; t.mint = r.mint; t.pool = r.pool; t.signature = r.signature; t.error = ''; save();
    log(`🤖 agent: ${t.params.symbol} launched for ${t.wallet.slice(0, 6)}… on ${t.params.quoteTicker} (${t.params.mode}) · ${r.signature}`);
    emit({ kind: 'agent', pool: r.pool, mint: r.mint, symbol: t.params.symbol, ticker: t.params.quoteTicker, extra: { step: 'launched', wallet: t.wallet, ticket: t.id } }); }
  catch (e) { const msg = clip(e?.message || e, 240); if (t.attempts < 2 && /blockhash|timed out|429|503|fetch failed/i.test(msg)) { t.status = 'paid'; t.error = `retrying: ${msg}`; } else { t.status = 'failed'; t.error = msg; } save(); log(`🤖 agent: ${t.params.symbol} for ${t.wallet.slice(0, 6)}…: ${t.status} · ${msg}`); }
  return t;
}
/** The live launch: prepareLaunch with the platform as creator and the user on the record, signed by the platform, submitted. */
export async function liveLaunch(params, { pinMetadata } = {}) {
  const D = await import('./dbc.mjs'); const { Transaction: Tx, VersionedTransaction } = await import('@solana/web3.js'); const platform = D.platformKeypair();
  const uri = pinMetadata ? await pinMetadata({ name: params.name, symbol: params.symbol, description: params.description, image: params.image, website: params.links?.website, x: params.links?.x, telegram: params.links?.telegram }) : '';
  const prep = await D.prepareLaunch({ creatorWallet: platform.publicKey.toBase58(), custodialFor: params.wallet, custodialVia: params.via || 'paybox', name: params.name, symbol: params.symbol, uri, image: params.image, description: params.description, links: params.links, quoteMint: params.quoteMint, feeBps: params.feeBps, graduateUsd: params.graduateUsd, mode: params.mode, holdersBps: params.holdersBps, payInQuote: true, addons: {}, ...(params.xHandle ? { xHandle: params.xHandle, xHandles: params.xHandles, xSpeed: params.xSpeed, xCharity: params.xCharity } : {}) });
  const bytes = Buffer.from(prep.transaction, 'base64'); let signed;
  if (prep.versioned) { const v = VersionedTransaction.deserialize(bytes); v.sign([platform]); signed = Buffer.from(v.serialize()).toString('base64'); } else { const tx = Tx.from(bytes); tx.partialSign(platform); signed = tx.serialize({ requireAllSignatures: false }).toString('base64'); }
  const out = await D.submitLaunch({ launchId: prep.launchId, signedTransaction: signed }); return { mint: out.mint, pool: out.pool, signature: out.signature };
}
/** One pass of the loop: expire, confirm by memo scan, launch the paid ones (one per pass). */
export async function agentTick({ now = _deps.now(), log = () => {}, pinMetadata, reads = null, launch = null } = {}) {
  const B = readBook(); let changed = false; for (const t of B.tickets) if (t.status === 'open' && t.expiresAt <= now) { t.status = 'expired'; changed = true; } if (changed) save();
  const byAge = B.tickets.slice().reverse(); /* the book is newest first; the loop serves the oldest first */ const open = byAge.filter(t => t.status === 'open'); const paid = byAge.filter(t => t.status === 'paid'); if (!open.length && !paid.length) return { open: 0, paid: 0 };
  const c = reads || await chain(); let hits = null;
  if (open.length) { try { hits = await c.scanMemos(); } catch (e) { log(`🤖 agent: memo scan · ${clip(e?.message || e, 120)}`); } }
  if (hits) for (const t of open) { const h = hits.find(x => String(x.memo || '').includes(t.memo) && !x.err); if (h) { try { await confirmTicket(t.id, { signature: h.signature, now, fetchParsed: c.fetchParsed }); log(`🤖 agent: ticket ${t.id} paid by ${t.wallet.slice(0, 6)}… · ${h.signature}`); } catch (e) { log(`🤖 agent: ticket ${t.id} · ${clip(e?.message || e, 120)}`); } } }
  const next = byAge.find(t => t.status === 'paid'); if (next) await launchTicket(next, { now, log, launch: launch || (p => liveLaunch(p, { pinMetadata })) });
  return { open: open.length, paid: B.tickets.filter(t => t.status === 'paid').length };
}
let timer = null;
export function startAgentLoop({ log = console.log, pinMetadata, everyMs = 30_000 } = {}) {
  if (timer) return () => {}; readBook(); const tick = async () => { try { await agentTick({ log, pinMetadata }); } catch (e) { log(`🤖 agent: ${clip(e?.message || e, 120)}`); } timer = setTimeout(tick, everyMs); timer.unref?.(); };
  timer = setTimeout(tick, 8_000); timer.unref?.(); log(`🤖 agent launches: on · ticket ${AGENT.priceSol()} SOL · ${AGENT.ttlMin()} min`); return () => { clearTimeout(timer); timer = null; };
}

// ---------------------------------------------------------------- what the plugin reads first
export function capabilities({ quotes, payTo = '', demo = false, xmoney = false, block0 = null /* 0️⃣ SOLANA_ECON.block0, handed in: this module stays free of dbc.mjs */ } = {}) {
  return { ok: true, version: AGENT.version, site: AGENT.site(), demo, launch: { enabled: AGENT.enabled(), price: { sol: AGENT.priceSol(), lamports: AGENT.priceLamports() }, payTo, memoPrefix: 'ember:launch:', ttlMin: AGENT.ttlMin(), modules: agentModules({ xmoney }).map(id => ({ id, label: MODE_LABEL[id] || id, blurb: MODE_BLURB[id] || '', ...(id === 'xmoney' ? { needs: ['x_handle'] } : {}) })), xmoney, feePct: FEE_BPS.map(x => x / 100), graduateUsd: GRADUATE_USD, custodial: 'the platform wallet is the on-chain creator and payer; the paying wallet is the creator on the record, paid by the keeper', ...(block0?.every ? { block0: { feeBps: Number(block0.feeBps), rule: `every coin launched here charges ${Number(block0.feeBps) / 100}% on any swap that lands in its creation block (block 0) and the fee picked at launch from the next block on; the pool itself charges it, to every wallet. A buy placed after ember_launch_status says launched is in a later block and pays the normal fee` } } : {}) /* 0️⃣ */ }, trade: { slippageBps: { default: 300, min: 50, max: 1500 }, payWith: 'the pair token by default; SOL or USDC on any pair (routed through Jupiter)', anyToken: true, swapFeeBps: Math.max(0, Math.min(200, Math.round(Number(process.env.AGENT_SWAP_FEE_BPS) || 0))), wallet: ['token', 'swap', 'send', 'receive', 'balances', 'history'] }, perps: { venue: 'jupiter-perps', markets: ['SOL', 'ETH', 'BTC'], payWith: ['SOL', 'USDC'], leverage: { min: 1.1, max: Number(process.env.AGENT_PERP_MAX_LEVERAGE || 100) }, minCollateralUsd: 10, tpsl: true, tools: ['markets', 'positions', 'open', 'tpsl', 'close', 'collateral', 'cancel'] }, private: { venue: 'solana-privacy-rings', status: '/api/solana/agent/private', switchedOn: on(process.env.EMBER_AGENT_PRIVATE) || demo, tools: ['status', 'join', 'unlock', 'session', 'balance', 'history', 'deposit', 'send', 'withdraw', 'consolidate', 'swap', 'proposal'], hides: 'the amount and the token of a private send; never the sender or the recipient' } /* 🕶 solana/agent-private.mjs; `status` says whether the seed and the Helius key are there too */, pairs: pairRows(quotes), sorts: AGENT_SORTS };
}

// ---------------------------------------------------------------- trades: one unsigned transaction for the user's wallet (live)
/** A buy or a sell for `sender`, amounts in human units. Returns { transactionBase64, versioned, venue, quote, coin, pay }. Throws in words. */
export async function prepareTrade({ sender, pool, side, amount, payWith = '', receive = '', slippageBps = 300 } = {}) {
  const D = await import('./dbc.mjs'); if (!isPubkey(sender)) throw new Error('sender: the Solana address PayBox will sign with (base58)');
  const l = D.listLaunches().find(x => x.pool === pool || x.mint === pool || String(x.symbol || '').toUpperCase() === String(pool || '').toUpperCase());
  if (!l) { const AT = await import('./agent-tokens.mjs'); return AT.prepareAnyTrade({ sender, side, token: pool, amount, payWith, receive, slippageBps }); } /* 🪙 ui.321: not an Ember coin: any Solana token, through Jupiter */
  const row = (await D.listMarkets()).find(r => r.pool === l.pool) || null; const graduated = Boolean(l.dammPool || l.graduatedAt || row?.graduated); const sb = clampSlippage(slippageBps); const base = D.SOLANA_ECON.baseDecimals; const coin = { symbol: l.symbol, name: l.name, pool: l.pool, mint: l.mint, page: `${AGENT.site()}/t/${l.mint}`, graduated };
  const quotes = D.loadQuoteRegistry().quotes; const qdec = n(l.quoteDecimals ?? quotes.find(q => q.mint === l.quoteMint)?.decimals ?? 9);
  if (side === 'sell') { const raw = toRaw(amount, base); const pay = { ticker: l.quoteTicker, mint: l.quoteMint, decimals: qdec };
    if (graduated) { const r = await D.prepareEntrySwap({ owner: sender, inputMint: l.mint, outputMint: l.quoteMint, amountIn: raw, slippageBps: sb }); return { transactionBase64: r.transaction, versioned: true, venue: 'jupiter', coin, pay, quote: { amountIn: fromRaw(raw, base), amountOut: fromRaw(r.outAmount, qdec), minimumAmountOut: fromRaw(r.outAmount, qdec), priceImpactPct: n(r.priceImpactPct), route: r.route } }; }
    const r = await D.prepareSwap({ owner: sender, pool: l.pool, amountIn: raw, swapBaseForQuote: true, slippageBps: sb, config: l.config }); return { transactionBase64: r.transaction, versioned: Boolean(r.versioned), venue: 'curve', coin, pay, quote: { amountIn: fromRaw(raw, base), amountOut: fromRaw(r.quote.amountOut, qdec), minimumAmountOut: fromRaw(r.quote.minimumAmountOut, qdec), feeRaw: r.quote.fee } }; }
  if (side !== 'buy') throw new Error('side: buy or sell');
  const want = String(payWith || '').trim(); const pq = !want || want.toUpperCase() === String(l.quoteTicker).toUpperCase() || want === l.quoteMint ? null : resolvePair(quotes, want) || (want.toUpperCase() === 'SOL' ? { ticker: 'SOL', mint: WSOL, decimals: 9 } : want.toUpperCase() === 'USDC' ? { ticker: 'USDC', mint: USDC, decimals: 6 } : null);
  if (want && !pq && want.toUpperCase() !== String(l.quoteTicker).toUpperCase() && want !== l.quoteMint) throw new Error(`pay_with: ${want} is not a pair Ember knows; use the coin's pair (${l.quoteTicker}), SOL or USDC`);
  const pay = pq ? { ticker: pq.ticker, mint: pq.mint, decimals: n(pq.decimals) } : { ticker: l.quoteTicker, mint: l.quoteMint, decimals: qdec }; const raw = toRaw(amount, pay.decimals);
  if (graduated) { const r = await D.prepareEntrySwap({ owner: sender, inputMint: pay.mint, outputMint: l.mint, amountIn: raw, slippageBps: sb }); return { transactionBase64: r.transaction, versioned: true, venue: 'jupiter', coin, pay, quote: { amountIn: fromRaw(raw, pay.decimals), amountOut: fromRaw(r.outAmount, base), minimumAmountOut: fromRaw(r.outAmount, base), priceImpactPct: n(r.priceImpactPct), route: r.route } }; }
  if (pay.mint === l.quoteMint) { const r = await D.prepareSwap({ owner: sender, pool: l.pool, amountIn: raw, swapBaseForQuote: false, slippageBps: sb, config: l.config }); return { transactionBase64: r.transaction, versioned: Boolean(r.versioned), venue: 'curve', coin, pay, quote: { amountIn: fromRaw(raw, pay.decimals), amountOut: fromRaw(r.quote.amountOut, base), minimumAmountOut: fromRaw(r.quote.minimumAmountOut, base), feeRaw: r.quote.fee } }; }
  const R = await import('./router.mjs'); const r = await R.buildRoutedBuy({ owner: sender, inputMint: pay.mint, quoteMint: l.quoteMint, amountIn: raw, slippageBps: sb, quoteTicker: l.quoteTicker, inputTicker: pay.ticker, buildBuyIxs: (q, o) => D.buyInstructions({ owner: sender, pool: l.pool, amountIn: q, slippageBps: sb, config: l.config, ...(o || {}) }), direct: l.hook ? null : (({ slippageBps: s2, minOut }) => D.prepareEntrySwap({ owner: sender, inputMint: pay.mint, outputMint: l.mint, amountIn: raw, slippageBps: s2, minOut })) });
  return { transactionBase64: r.transaction, versioned: true, venue: r.via === 'jupiter' ? 'jupiter' : 'curve+jupiter', coin, pay, quote: { amountIn: fromRaw(raw, pay.decimals), amountOut: fromRaw(r.expectedOut, base), minimumAmountOut: fromRaw(r.minimumAmountOut, base), quoteAmount: fromRaw(r.quoteAmount, qdec), quoteTicker: l.quoteTicker, route: r.route } };
}

/** The figures of a trade without a wallet: what `amount` buys or sells right now. Same resolution as prepareTrade, no transaction. */
export async function quoteTrade({ pool, side, amount, payWith = '', receive = '', slippageBps = 300 } = {}) {
  const D = await import('./dbc.mjs'); const l = D.listLaunches().find(x => x.pool === pool || x.mint === pool || String(x.symbol || '').toUpperCase() === String(pool || '').toUpperCase());
  if (!l) { const AT = await import('./agent-tokens.mjs'); return AT.quoteAnyTrade({ side, token: pool, amount, payWith, receive, slippageBps }); } /* 🪙 ui.321 */
  const row = (await D.listMarkets()).find(r => r.pool === l.pool) || null; const graduated = Boolean(l.dammPool || l.graduatedAt || row?.graduated); const sb = clampSlippage(slippageBps); const base = D.SOLANA_ECON.baseDecimals; const coin = { symbol: l.symbol, name: l.name, pool: l.pool, mint: l.mint, page: `${AGENT.site()}/t/${l.mint}`, graduated, priceUsd: n(row?.priceUsd) };
  const quotes = D.loadQuoteRegistry().quotes; const qdec = n(l.quoteDecimals ?? quotes.find(q => q.mint === l.quoteMint)?.decimals ?? 9);
  if (side === 'sell') { const raw = toRaw(amount, base); const pay = { ticker: l.quoteTicker, mint: l.quoteMint, decimals: qdec };
    if (graduated) { const r = await D.jupiterQuote({ inputMint: l.mint, outputMint: l.quoteMint, amountIn: raw, slippageBps: sb }); return { venue: 'jupiter', coin, pay, quote: { amountIn: fromRaw(raw, base), amountOut: fromRaw(r.outAmount, qdec), route: r.route } }; }
    const q = await D.quoteSwap({ pool: l.pool, amountIn: raw, swapBaseForQuote: true, slippageBps: sb, config: l.config }); return { venue: 'curve', coin, pay, quote: { amountIn: fromRaw(raw, base), amountOut: fromRaw(q.amountOut, qdec), minimumAmountOut: fromRaw(q.minimumAmountOut, qdec), feeRaw: q.fee } }; }
  if (side !== 'buy') throw new Error('side: buy or sell');
  const want = String(payWith || '').trim(); const pq = !want || want.toUpperCase() === String(l.quoteTicker).toUpperCase() || want === l.quoteMint ? null : resolvePair(quotes, want) || (want.toUpperCase() === 'SOL' ? { ticker: 'SOL', mint: WSOL, decimals: 9 } : want.toUpperCase() === 'USDC' ? { ticker: 'USDC', mint: USDC, decimals: 6 } : null);
  if (want && !pq && want.toUpperCase() !== String(l.quoteTicker).toUpperCase() && want !== l.quoteMint) throw new Error(`pay_with: ${want} is not a pair Ember knows; use the coin's pair (${l.quoteTicker}), SOL or USDC`);
  const pay = pq ? { ticker: pq.ticker, mint: pq.mint, decimals: n(pq.decimals) } : { ticker: l.quoteTicker, mint: l.quoteMint, decimals: qdec }; const raw = toRaw(amount, pay.decimals);
  if (graduated) { const r = await D.jupiterQuote({ inputMint: pay.mint, outputMint: l.mint, amountIn: raw, slippageBps: sb }); return { venue: 'jupiter', coin, pay, quote: { amountIn: fromRaw(raw, pay.decimals), amountOut: fromRaw(r.outAmount, base), route: r.route } }; }
  let quoteRaw = raw, leg = null; if (pay.mint !== l.quoteMint) { leg = await D.jupiterQuote({ inputMint: pay.mint, outputMint: l.quoteMint, amountIn: raw, slippageBps: sb }); quoteRaw = leg.outAmount; }
  const q = await D.quoteSwap({ pool: l.pool, amountIn: quoteRaw, swapBaseForQuote: false, slippageBps: sb, config: l.config });
  return { venue: leg ? 'curve+jupiter' : 'curve', coin, pay, quote: { amountIn: fromRaw(raw, pay.decimals), ...(leg ? { quoteAmount: fromRaw(quoteRaw, qdec), quoteTicker: l.quoteTicker, route: leg.route } : {}), amountOut: fromRaw(q.amountOut, base), minimumAmountOut: fromRaw(q.minimumAmountOut, base), feeRaw: q.fee, ...(q.guard?.over ? { guard: 'over the per-wallet cap' } : {}) } };
}
/** 🪙 ui.321: the any-token demo lives in agent-tokens.mjs; it registers itself here to keep the import graph one-way (agent-tokens imports this module). */
export const demoAnyTradeRef = { fn: () => { throw new Error('unknown coin: pass its pool, mint or symbol'); } };
/** The demo quote: the figures of demoTrade without the transaction. */
export function demoQuote(args, rows) { const r = demoTrade({ ...args, sender: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' }, rows); return { venue: 'demo', coin: r.coin, pay: r.pay, quote: r.quote, demo: true }; }

// ---------------------------------------------------------------- 💵 ui.290: X Money, read for an agent
/** What a handle has earned on Ember and whether PayBox can pay it. `resolve` is the seam (the live one asks PayBox); the ledger comes from xmoney.mjs. */
export async function xmoneyView(handle, { resolve = null, view = null, enabled = null } = {}) {
  const h = normX(handle); if (!isX(h)) throw new Error('handle: an X handle, 1 to 15 letters, digits or _');
  const XM = !view || enabled === null ? await import('./xmoney.mjs') : null; const on = enabled === null ? XM.XMONEY.enabled : enabled; const v = (view || XM.handleView)(h);
  let paybox = { checked: false, payable: null, wallet: '' }; if (resolve) { try { const r = await resolve(h); paybox = { checked: true, payable: Boolean(r?.found && r?.solana), wallet: String(r?.solana || '') }; } catch (e) { paybox = { checked: false, payable: null, wallet: '', error: clip(e?.message || e, 120) }; } }
  const coins = (v?.coins || []).map(c => ({ symbol: c.symbol || '', pool: c.pool || '', grossUsd: n(c.grossUsd), netUsd: n(c.netUsd), rounds: n(c.rounds) }));
  return { handle: h, url: `https://x.com/${h}`, enabled: on, paybox, earned: { grossUsd: n(v?.grossUsd), netUsd: n(v?.netUsd), paidUsd: n(v?.paidUsd), unpaidUsd: n(v?.unpaidUsd), queuedUsd: n(v?.queuedUsd), nextMilestoneUsd: n(v?.next), toNextUsd: n(v?.toNext), coins: coins.length, lastPaidAt: n(v?.lastPaidAt) }, coinsList: coins.slice(0, 12), optedOut: Boolean(v?.optOut), note: on ? 'the creator side of an X Money coin is swapped to USDC and booked to the handle; payouts fire at milestones and go to the wallet the handle connected in PayBox' : 'X Money is not open on this server' };
}

// ---------------------------------------------------------------- the demo: the same shapes, nothing on chain
/** A demo trade: the figures from the demo row, the transaction a harmless memo from the sender (the shape PayBox gets, never a swap). */
export function demoTrade({ sender, pool, side, amount, payWith = '', receive = '', slippageBps = 300 } = {}, rows = []) {
  if (!isPubkey(sender)) throw new Error('sender: the Solana address PayBox will sign with (base58)');
  const r = rows.find(x => x.pool === pool || x.mint === pool || String(x.symbol || '').toUpperCase() === String(pool || '').toUpperCase());
  if (!r) return demoAnyTradeRef.fn({ sender, side, token: pool, amount, payWith, receive, slippageBps }, rows); /* 🪙 ui.321: the demo's any-token path (agent-tokens.mjs) */
  if (side !== 'buy' && side !== 'sell') throw new Error('side: buy or sell'); const sb = clampSlippage(slippageBps); const coin = { symbol: r.symbol, name: r.name, pool: r.pool, mint: r.mint, page: `${AGENT.site()}/t/${r.mint}`, graduated: Boolean(r.graduated) };
  const want = String(payWith || '').trim().toUpperCase(); const pay = side === 'sell' || !want || want === String(r.quoteTicker).toUpperCase() ? { ticker: r.quoteTicker, mint: r.quoteMint, decimals: n(r.quoteDecimals) || 9 } : want === 'SOL' ? { ticker: 'SOL', mint: WSOL, decimals: 9 } : want === 'USDC' ? { ticker: 'USDC', mint: USDC, decimals: 6 } : null; if (!pay) throw new Error(`pay_with: ${want} is not a pair Ember knows; use the coin's pair (${r.quoteTicker}), SOL or USDC`);
  const raw = toRaw(amount, side === 'sell' ? 6 : pay.decimals); const payUsd = pay.mint === WSOL ? 212.4 : pay.mint === USDC ? 1 : n(r.quoteUsd) || 1; const px = n(r.priceUsd) || 1e-5;
  const out = side === 'buy' ? (Number(amount) * payUsd * (1 - n(r.feeBps) / 10_000)) / px : Number(amount) * px * (1 - n(r.feeBps) / 10_000) / payUsd; const min = out * (1 - sb / 10_000);
  const tx = new Transaction({ feePayer: new PublicKey(sender), recentBlockhash: PLACEHOLDER_BLOCKHASH }); tx.add(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(`ember demo ${side} ${r.symbol}`, 'utf8') }));
  return { transactionBase64: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), versioned: false, venue: 'demo', coin, pay, quote: { amountIn: String(amount), amountOut: out.toFixed(side === 'buy' ? 2 : 6), minimumAmountOut: min.toFixed(side === 'buy' ? 2 : 6), feePct: n(r.feeBps) / 100 }, demo: true, note: 'demo figures: the transaction is a memo, nothing here trades' };
}
/** A demo ticket pays itself a minute after it opens and launches half a minute later. */
export function demoAdvance(t, { now = _deps.now() } = {}) {
  if (t.status === 'open' && now >= t.createdAt + 60 && t.expiresAt > now) { t.status = 'paid'; t.paidAt = t.createdAt + 60; t.paidSig = 'demo'; t.paidLamports = t.lamports; save(); }
  if (t.status === 'paid' && now >= t.createdAt + 90) { t.status = 'launched'; t.launchedAt = now; t.mint = `DemoMint${t.id}00000000000000000000000000000`.slice(0, 44); t.pool = `DemoPool${t.id}00000000000000000000000000000`.slice(0, 44); t.signature = 'demo'; save(); }
  else if (t.status === 'open' && t.expiresAt <= now) { t.status = 'expired'; save(); }
  return t;
}
