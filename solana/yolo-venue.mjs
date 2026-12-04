// 🎰 ui.271 · YOLO, Jupiter Labs' 500x–1,000x venue on Solana (jup.ag/yolo): SOL, BTC and ETH long or short against the House, JupUSD collateral
// and payout. This file is the venue as the docs describe it (docs.jup.ag/user-docs/labs/yolo, October 2026) and the one place the module talks to it:
//   · the math the program applies: the bust price one leverage-th from entry, the 0.2 bp deadband, the profit adjustment 0.9·size·d²/(d+c),
//     the 2% win fee, rounding down. All pure, all tested, so the coin page can show the estimated payout the venue will actually make.
//   · the oracle: Pyth's Hermes feed for the marks (the app's chart uses Pyth; fills happen at the onchain DOVES price, so a mark is indicative).
//   · the API (ui.272, read from the app's own traffic on 15 October 2026): https://yolo-api.jup.ag. GET /markets (paused, minMargin, bankroll,
//     debt, per-market open interest and caps), GET /users/{wallet} (queued, positions, claims), GET /trades?limit=&after= (the global feed),
//     POST /transactions/build { action: open | close | …, owner, market, leverage, long, margin, transactionVersion: 1 } which answers
//     { buildToken, positionId, serializedTxBase64, txMetadata }: a transaction v1 with two empty signature slots, the trader's and the House
//     co-signer's. The trader signs and POSTs the signed bytes back with the buildToken to /transactions/execute (ui.273, from the app's
//     code): the House co-signs and submits, answering { txid, status: Processing | Completed | Failed, error? }; GET /requests/{txid} follows
//     it. GET /history/{wallet} is the wallet's own event log (open, close, liquidation with the amount paid). Every path and body is
//     overridable by env and by a JSON file (YOLO_API_FILE).
// Nothing here reads a private key: the mill passes a signer in.
import { VersionedTransaction, Transaction, PublicKey } from '@solana/web3.js';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { pythFeeds, decodePyth } from './pyth.mjs'; /* the on-chain Pyth reader */
const env = k => String(process.env[k] || '').trim();
export const JUPUSD_MINT = 'JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD';
export const YOLO = {
  app: 'https://jup.ag/yolo', leaderboard: 'https://jup.ag/yolo/leaderboard', explorer: 'https://solscan.io',
  program: env('YOLO_PROGRAM') || 'yoLovHV5eT4DNPMG2Bu1NLmq8nVygEAPrNT1Rx6vWFA',   /* the YOLO program (from the open transaction the app built) */
  cosigner: env('YOLO_COSIGNER') || 'A2rCQdCqQB4wu72x9Q7iq1QugtdZmcyWsiSPfgfZzu2u', /* the House's co-signer: the second signature slot of every open and close */
  doves: 'DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e',                              /* the DOVES oracle program: the signed fill price rides inside the transaction */
  markets: { SOL: { pyth: 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d', symbol: 'SOL', band: [20, 2000] }, BTC: { pyth: 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43', symbol: 'BTC', band: [20_000, 400_000] }, ETH: { pyth: 'ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace', symbol: 'ETH', band: [500, 20_000] } },
  /* the market accounts a position row names (`market` is a public key there); BTC from the capture, the others learned from our own opens or set by env */
  marketAccounts: { BTC: env('YOLO_MARKET_BTC') || 'BXQQo2VTJV2upjdA6qFMGBY3uMyTMnRmaZjPCB5ZVmr7', SOL: env('YOLO_MARKET_SOL') || 'Ew8sRjpuBttpmhSUeaAn4dLAegWnz55AuafVcGuojCPS', ETH: env('YOLO_MARKET_ETH') || '' },
  /* the marks: Pyth's Hermes needs an API key since August 2026 (PYTH_API_KEY, a Bearer token; the host moved to pyth.dourolabs.app/hermes); without one the
     lane and the coin page read Jupiter's perps API (market-stats per mint, the same oracle family as the venue's DOVES fills), and the venue's own last fills as the last resort */
  perpsApi: env('YOLO_PERPS_API') || 'https://perps-api.jup.ag/v1',
  perpsMints: { SOL: 'So11111111111111111111111111111111111111112', BTC: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', ETH: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs' },
  pythKey: env('PYTH_API_KEY') || '',
  priceScale: Number(env('YOLO_PRICE_SCALE') || 1e12), /* entryPrice "82224291503270000" is 82,224.29150327: 12 decimals; checked against the mark on every decode */
  usdScale: 1e6,                                        /* margin, notional, bankroll, debt, minMargin, queued: JupUSD's 6 decimals */
  leverages: [500, 600, 700, 800, 900, 1000],
  minCollateralUsd: 5, maxPositionUsd: 1_000_000,
  deadband: 0.00002,                     /* a move of 0.2 bp or less pays nothing */
  c: 1_157_299 / 6_109_485_000,          /* the adjustment constant, about 0.0189% */
  adjust: 0.9, feeBps: 200,              /* adjusted profit never exceeds 90% of the linear profit; 2% of it is the fee */
  finalitySec: 15,                       /* a closed position finalizes onchain in about 15 seconds */
  hermes: env('YOLO_HERMES') || (env('PYTH_API_KEY') ? 'https://pyth.dourolabs.app/hermes' : 'https://hermes.pyth.network'),
  api: {
    base: env('YOLO_API_BASE') || 'https://yolo-api.jup.ag',
    markets: env('YOLO_API_MARKETS') || '/markets',
    user: env('YOLO_API_USER') || '/users/{wallet}',
    trades: env('YOLO_API_TRADES') || '/trades?limit={limit}',                 /* the global feed ({ cursor, trades: [{ id, signature, kind, market, owner, side, margin, notional, leverage, price, executedAt, amount, queued, heldFor }] }); `&after={seq}` pages forward */
    events: env('YOLO_API_EVENTS') || '/history/{wallet}?limit={limit}',       /* the wallet's event log: [{ signature, event_index, slot, data: { id, kind: 0 open | 1 close | 2 liquidation, owner, price, amount, isLong, margin, market, queued, notional, executedAt } }] */
    closed: env('YOLO_API_CLOSED') || '/history/{wallet}/positions?limit={limit}', /* the app's closed-positions view (pnl, exitPrice, payout, liquidated, closedAt) */
    userTrades: env('YOLO_API_USER_TRADES') || '',                             /* an override for `history()`; empty = the event log */
    build: env('YOLO_API_BUILD') || '/transactions/build',
    send: env('YOLO_API_SEND') || '/transactions/execute',                     /* the step after signing: the signed bytes + buildToken; the House co-signs and submits */
    sendBody: env('YOLO_API_SEND_BODY') || '{"serializedTxBase64":"{tx}","buildToken":"{token}"}', /* {token} and {tx} are filled in */
    request: env('YOLO_API_REQUEST') || '/requests/{txid}',                    /* { txid, status: Processing | Completed | Failed, error?: execution_failed | execution_window_elapsed } */
    closeBody: env('YOLO_API_CLOSE_BODY') || '',                               /* {owner} {id} {address} {market} {version}; empty = the app's own body: { action: "close", owner, market, position, transactionVersion } */
    txVersion: /^\d$/.test(env('YOLO_TX_VERSION')) ? Number(env('YOLO_TX_VERSION')) : 1, /* the service builds 0 or 1; the app asks 1 when the wallet can sign it */
    executeWaitMs: Number(env('YOLO_EXECUTE_WAIT_MS') || 45_000),              /* how long signAndSend follows a Processing request before handing it to the RPC check */
    flow: env('YOLO_API_FLOW') || 'sign-then-api', /* 'sign-then-api': sign, then POST to `send` for the co-signature; 'sign-then-rpc': the answer was already co-signed, we send it to the RPC */
    key: env('YOLO_API_KEY') || '',
  },
};
/** YOLO_API_FILE: a JSON object merged over YOLO.api (base, paths, bodies, flow, and `fields`: how answers spell things), so a hunt's findings apply without a deploy. */
export function loadApiOverrides(file = env('YOLO_API_FILE')) { if (!file) return YOLO.api; try { const fs = require('node:fs'); const o = JSON.parse(fs.readFileSync(file, 'utf8')); if (o.marketAccounts) Object.assign(YOLO.marketAccounts, o.marketAccounts); if (o.priceScale) YOLO.priceScale = Number(o.priceScale); Object.assign(YOLO.api, o); return YOLO.api; } catch { return YOLO.api; } }
import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);
export const marketOf = m => (YOLO.markets[String(m || '').toUpperCase()] ? String(m).toUpperCase() : null);

/* ───────────────────────────── the math (pure) ───────────────────────────── */
/** The move against you that liquidates: one leverage-th, as a fraction (0.001 at 1,000x). */
export const moveToBust = leverage => 1 / Number(leverage || 1);
/** The bust price of a position. */
export const bustPrice = (entry, leverage, isLong) => (isLong ? entry * (1 - moveToBust(leverage)) : entry * (1 + moveToBust(leverage)));
/** The move in your favour, as a fraction of the entry (negative when against you). */
export const moveFor = (entry, mark, isLong) => (!(entry > 0) || !(mark > 0) ? 0 : isLong ? mark / entry - 1 : 1 - mark / entry);
/** The raw PnL in % of collateral (linear, before the House's adjustment); capped at -100 (the bust). */
export const rawPnlPct = (p, mark) => Math.max(-100, moveFor(Number(p.entry), mark, Boolean(p.isLong)) * Number(p.leverage || 1) * 100);
/** What a winning move pays, after the deadband, the adjustment and the fee: the docs' formula, rounded down to 0.000001 JupUSD. `sizeUsd` is the position size. */
export function profitFor(sizeUsd, move) {
  const m = Number(move); if (!(m > YOLO.deadband) || !(sizeUsd > 0)) return 0;
  const d = m - YOLO.deadband; const adjusted = YOLO.adjust * sizeUsd * d * d / (d + YOLO.c); const fee = adjusted * YOLO.feeBps / 10_000;
  return Math.floor((adjusted - fee) * 1e6) / 1e6;
}
/** What the trader loses on a move against them, up to the collateral (the bust). */
export const lossFor = (sizeUsd, move, collateralUsd) => Math.min(Number(collateralUsd), Math.ceil(Math.max(0, -Number(move)) * Number(sizeUsd) * 1e6) / 1e6);
/** The estimated result of closing a position at `mark`: { pnlUsd (what changes in the wallet, net), payoutUsd (collateral back + profit), busted }. */
/** At or beyond the bust price (a hair of floating-point slack, so the exact bust price counts as the venue counts it). */
export const bustedAt = (p, mark) => moveFor(Number(p.entry), mark, Boolean(p.isLong)) <= -moveToBust(p.leverage) + 1e-12;
export function estimateClose(p, mark) {
  const size = Number(p.sizeUsd || Number(p.collateralUsd) * Number(p.leverage)); const move = moveFor(Number(p.entry), mark, Boolean(p.isLong)); const busted = bustedAt(p, mark);
  if (busted) return { pnlUsd: -Number(p.collateralUsd), payoutUsd: 0, busted: true, move };
  if (move > 0) { const profit = profitFor(size, move); return { pnlUsd: profit, payoutUsd: Number(p.collateralUsd) + profit, busted: false, move, linearUsd: size * move }; }
  const loss = lossFor(size, move, p.collateralUsd); return { pnlUsd: -loss, payoutUsd: Number(p.collateralUsd) - loss, busted: false, move };
}
/** The docs' table at $10,000 (10 JupUSD at 1,000x): 0.01% → $0.21, 0.05% → $3.04, 0.1% → $7.24, 0.2% → $15.94, 1% → $86.38. */
export const DOC_EXAMPLES = [[0.0001, 0.21], [0.0005, 3.04], [0.001, 7.24], [0.002, 15.94], [0.01, 86.38]];
export function selfCheck() { const bad = DOC_EXAMPLES.filter(([m, usd]) => Math.abs(profitFor(10_000, m) - usd) > 0.011); if (bad.length) throw new Error(`YOLO profit formula drifted from the docs: ${JSON.stringify(bad)}`); if (Math.abs(bustPrice(100, 1000, true) - 99.9) > 1e-9 || Math.abs(bustPrice(100, 500, false) - 100.2) > 1e-9) throw new Error('bust price'); return true; }
/** The collateral one round risks: Deploy% of the bank, never under $5, never more than the bank or the venue's size cap. null when the bank cannot. Pure. */
export function roundCollateral(bankUsd, deployBps, leverage, { minUsd = YOLO.minCollateralUsd, maxPositionUsd = YOLO.maxPositionUsd } = {}) {
  let c = Math.floor(Number(bankUsd) * Number(deployBps) / 10_000 * 100) / 100; if (c < minUsd) c = minUsd; const cap = Math.floor(maxPositionUsd / Number(leverage) * 100) / 100; if (c > cap) c = cap;
  return c <= Number(bankUsd) + 1e-9 ? c : null;
}

/* ───────────────────────────── the marks (Pyth with a key, Jupiter's perps API, the venue's own fills) ───────────────────────────── */
const parsePyth = row => { const p = row?.price; if (!p) return null; const px = Number(p.price) * 10 ** Number(p.expo); return Number.isFinite(px) && px > 0 ? { price: px, at: Number(p.publish_time) || 0, conf: Number(p.conf) * 10 ** Number(p.expo) } : null; };
/** The latest Pyth prices for the markets asked ({ SOL: 105.85, … }), one request. */
export async function pythMarks(markets = Object.keys(YOLO.markets), { fetchImpl = fetch, hermes = YOLO.hermes } = {}) {
  const ids = markets.map(m => YOLO.markets[m]?.pyth).filter(Boolean); if (!ids.length) return {};
  const r = await fetchImpl(`${hermes}/v2/updates/price/latest?${ids.map(id => `ids[]=${id}`).join('&')}&parsed=true`, { headers: { accept: 'application/json', ...(YOLO.pythKey ? { authorization: `Bearer ${YOLO.pythKey}` } : {}) }, signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(`pyth ${r.status}${r.status === 401 ? ' (Hermes needs PYTH_API_KEY since August 2026)' : ''}`);
  const j = await r.json(); const out = {}; for (const row of j?.parsed || []) { const id = String(row.id || '').replace(/^0x/, ''); const m = markets.find(x => YOLO.markets[x]?.pyth === id); const v = parsePyth(row); if (m && v) out[m] = v.price; }
  return out;
}
/** Jupiter's perps API: one market-stats call per market ({ price: "123.45" } as a decimal string). No key. */
const BROWSER_HEADERS = { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', origin: 'https://jup.ag', referer: 'https://jup.ag/' };
export async function perpsMarks(markets = Object.keys(YOLO.markets), { fetchImpl = fetch, base = YOLO.perpsApi } = {}) {
  const out = {}; await Promise.all(markets.map(async m => { const mint = YOLO.perpsMints[m]; if (!mint) return; const r = await fetchImpl(`${base}/market-stats?mint=${mint}`, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(`perps ${r.status}`); const j = await r.json(); const px = Number(j?.price); if (Number.isFinite(px) && px > 0) out[m] = px; }));
  if (!Object.keys(out).length) throw new Error('perps: no prices'); return out;
}
/** The venue's own feed: the last fill per market (the DOVES price the House traded at; stale when a market is quiet). */
export async function feedMarks(rows, markets = Object.keys(YOLO.markets)) { const out = {}; for (const t of rows) { const m = marketOf(t.market); if (!m || out[m] || !markets.includes(m)) continue; const px = priceOf(t.price, { market: m }).price; if (px > 0) out[m] = px; } return out; }
/** Pyth's on-chain push accounts (BTC / ETH / SOL, solana/pyth.mjs) through our RPC: a mark older than 90 s or wider than 10 bps stays out. No key, no third party.
 *  { price1e8, usd, publishTime, confBps } or null. */
const CHAIN_FEED = { BTC: 'btc', ETH: 'eth', SOL: 'sol' }; const CHAIN_STALE_S = 90; const CHAIN_MAX_CONF_BPS = 10;
export async function chainMark(market, { connection } = {}) {
  const f = pythFeeds()[CHAIN_FEED[market] || '']; if (!f) return null;
  const conn = connection || (await import('./dbc.mjs')).solanaConnection();
  const info = await conn.getAccountInfo(new PublicKey(f.account)).catch(() => null); if (!info?.data) return null;
  const p = decodePyth(info.data, f.id); if (!p || !(p.price > 0n)) return null;
  if (Math.floor(Date.now() / 1000) - p.publishTime > CHAIN_STALE_S) return null;
  const confBps = Number(p.conf * 10_000n / p.price); if (confBps > CHAIN_MAX_CONF_BPS) return null;
  return { price1e8: p.price.toString(), usd: Number(p.price) / 1e8, publishTime: p.publishTime, confBps };
}
export async function chainMarks(markets = Object.keys(YOLO.markets)) {
  const out = {}; await Promise.all(markets.map(async m => { const r = await chainMark(m).catch(() => null); if (r?.usd > 0) out[m] = r.usd; }));
  if (!Object.keys(out).length) throw new Error('chain: no fresh Pyth account'); return out;
}
/** The marks, from the first source that answers: Hermes when a key is set (or a custom host), Jupiter's perps API, Pyth's on-chain accounts, the venue's fills. Returns { marks, source }. */
export async function anyMarks(markets = Object.keys(YOLO.markets), { fetchImpl = fetch, feed = null, chain = chainMarks, log = () => {} } = {}) {
  const tried = [];
  if (YOLO.pythKey || env('YOLO_HERMES')) { try { const marks = await pythMarks(markets, { fetchImpl }); if (Object.keys(marks).length) return { marks, source: 'pyth' }; } catch (e) { tried.push(`pyth: ${String(e.message).slice(0, 60)}`); } }
  try { const marks = await perpsMarks(markets, { fetchImpl }); return { marks, source: 'perps' }; } catch (e) { tried.push(`perps: ${String(e.message).slice(0, 60)}`); }
  if (chain) { try { const marks = await chain(markets); if (Object.keys(marks).length) return { marks, source: 'chain', tried }; } catch (e) { tried.push(`chain: ${String(e.message).slice(0, 60)}`); } }
  if (feed) { try { const marks = await feedMarks(await feed(), markets); if (Object.keys(marks).length) return { marks, source: 'feed', tried }; } catch (e) { tried.push(`feed: ${String(e.message).slice(0, 60)}`); } }
  const e = new Error(`no marks: ${tried.join(' · ')}`); e.tried = tried; log(e.message); throw e;
}


/* ───────────────────────────── the API (the trade service), as the app uses it ───────────────────────────── */
/** Tolerant field access: the first key present. The app's own spellings come first; `YOLO.api.fields` can pin others. */
const F = { id: ['id', 'positionId', 'position_id'], address: ['address', 'position', 'positionAddress', 'pubkey'], owner: ['owner', 'wallet', 'user', 'trader'], market: ['market', 'symbol', 'asset'], isLong: ['isLong', 'is_long', 'long'], side: ['side', 'direction'], collateral: ['margin', 'collateral', 'collateralUsd', 'collateral_usd'], size: ['notional', 'size', 'sizeUsd', 'size_usd'], leverage: ['leverage', 'lev'], entry: ['entryPrice', 'entry_price', 'entry', 'openPrice'], exit: ['exitPrice', 'closePrice', 'exit_price', 'exit'], bust: ['bustPrice', 'bust_price', 'liquidationPrice'], openedAt: ['updateTime', 'openTime', 'openedAt', 'opened_at', 'createdAt'], pnl: ['pnl', 'pnlUsd', 'realizedPnl', 'profit'], payout: ['payout', 'paidUsd', 'paid', 'amount'], liquidated: ['liquidated', 'isLiquidated', 'busted'], queued: ['queued', 'isQueued', 'queueNumber', 'queue_number'], closedAt: ['closeTime', 'closedAt', 'closed_at', 'executedAt', 'time', 'timestamp'], seq: ['seq', 'sequence', 'cursor', 'index'], tx: ['serializedTxBase64', 'serializedTransaction', 'transaction', 'tx', 'swapTransaction'], token: ['buildToken', 'token'], positionId: ['positionId', 'position_id', 'id'], signature: ['signature', 'txid', 'txId', 'sig', 'transactionSignature'] };
export const pick = (o, keys) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };
const n = v => (v === undefined || v === null || v === '' ? 0 : Number(v));
/** A JupUSD amount as the API writes it (a 6-decimal integer string) in dollars; a small plain number is taken as dollars already. */
export const usdOf = v => (typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) / YOLO.usdScale : n(v));
export const rawUsd = usd => Math.round(Number(usd) * YOLO.usdScale).toString();
/** The market a position row means: by its market account when known, else by where its entry price lands (the marks when given, the bands otherwise). */
export function marketOfRow(raw, { marks = null, entry = 0 } = {}) {
  const m = pick(raw, F.market); const sym = marketOf(m); if (sym) return sym;
  const acct = String(m || ''); for (const [k, v] of Object.entries(YOLO.marketAccounts)) if (v && v === acct) return k;
  const px = entry || priceOf(pick(raw, F.entry), { marks }).price; if (!(px > 0)) return null;
  if (marks) { let best = null; for (const k of Object.keys(YOLO.markets)) { const mk = Number(marks[k] || 0); if (mk > 0 && Math.abs(px / mk - 1) < 0.3 && (!best || Math.abs(px / mk - 1) < best.d)) best = { k, d: Math.abs(px / mk - 1) }; } if (best) return best.k; }
  for (const [k, v] of Object.entries(YOLO.markets)) if (px >= v.band[0] && px <= v.band[1]) return k;
  return null;
}
/** Remember a market account once one of our own opens shows it (the row names the account, we know the market we asked for). */
export function learnMarketAccount(symbol, account) { if (symbol && account && YOLO.markets[symbol] && !YOLO.marketAccounts[symbol]) YOLO.marketAccounts[symbol] = String(account); }
/** A price as the API writes it. 12 decimals by the capture; the scale is checked against the mark (or the market's band) so a change cannot pass unnoticed. */
export function priceOf(v, { market = null, marks = null } = {}) {
  if (v === undefined || v === null || v === '') return { price: 0, scale: YOLO.priceScale };
  if (typeof v === 'number' && v < 1e7) return { price: v, scale: 1 };
  const raw = Number(v); const scales = [YOLO.priceScale, 1e12, 1e10, 1e9, 1e8, 1e6, 1];
  const fits = (px, sym) => { const mk = marks ? Number(marks[sym] || 0) : 0; if (mk > 0) return Math.abs(px / mk - 1) < 0.3; const b = YOLO.markets[sym]?.band; return b ? px >= b[0] && px <= b[1] : false; };
  const syms = market ? [market] : Object.keys(YOLO.markets);
  for (const s of scales) { const px = raw / s; if (syms.some(sym => fits(px, sym))) return { price: px, scale: s }; }
  return { price: raw / YOLO.priceScale, scale: YOLO.priceScale, unchecked: true };
}
export const tsOf = v => { if (!v) return 0; if (typeof v === 'string' && !/^\d+$/.test(v)) { const t = Date.parse(v); return Number.isFinite(t) ? Math.floor(t / 1000) : 0; } const x = Number(v); return x > 1e12 ? Math.floor(x / 1000) : Math.floor(x); };
const boolOf = v => v !== undefined && v !== null && v !== false && v !== 0 && String(v) !== 'false' && String(v) !== '0';
/** A position as the mill keeps it, from a /users row ({ address, owner, market, id, isLong, margin, notional, entryPrice, updateTime }). Amounts in USD. */
export function decodePosition(raw, { marks = null, fields = YOLO.api.fields || {} } = {}) {
  const k = key => (fields[key] ? [fields[key], ...(F[key] || [])] : F[key]);
  const collateralUsd = usdOf(pick(raw, k('collateral'))); const sizeUsd = usdOf(pick(raw, k('size'))); const leverage = n(pick(raw, k('leverage'))) || (collateralUsd > 0 && sizeUsd > 0 ? Math.round(sizeUsd / collateralUsd) : 0);
  const isLongV = pick(raw, k('isLong')); const side = pick(raw, k('side')); const long = isLongV !== undefined ? boolOf(isLongV) : /long|buy/i.test(String(side || ''));
  const market = marketOfRow(raw, { marks }); const entry = priceOf(pick(raw, k('entry')), { market, marks }).price;
  return { id: String(pick(raw, k('id')) ?? ''), address: String(pick(raw, k('address')) ?? ''), owner: String(pick(raw, k('owner')) ?? ''), marketAccount: String(pick(raw, F.market) ?? ''), market, isLong: long, collateralUsd, sizeUsd: sizeUsd || collateralUsd * leverage, leverage, entry, bust: n(pick(raw, k('bust'))) || (entry > 0 && leverage > 0 ? bustPrice(entry, leverage, long) : 0), openedAt: tsOf(pick(raw, k('openedAt'))) };
}
/** A row of the feed ({ id: "<signature>:<index>", signature, kind: open | close | liquidation, market, owner, side, margin, notional, leverage, price, executedAt, amount, queued, heldFor }) or any
 *  closed-trade row the app might spell differently. `amount` is what the House paid on a close (0 on a liquidation), `queued` what it owes instead. */
export function decodeTrade(raw, { marks = null, fields = YOLO.api.fields || {} } = {}) {
  const k = key => (fields[key] ? [fields[key], ...(F[key] || [])] : F[key]); const p = decodePosition(raw, { marks, fields }); const kind = String(raw?.kind ?? '').toLowerCase();
  const price = raw?.price !== undefined ? priceOf(raw.price, { market: p.market, marks }).price : 0; const pnl = pick(raw, k('pnl')); const liq = pick(raw, k('liquidated')); const q = pick(raw, k('queued'));
  const isClose = kind === 'close' || kind.startsWith('liquidat') || (!kind && (pnl !== undefined || liq !== undefined || pick(raw, k('closedAt')) !== undefined));
  const queuedUsd = typeof q === 'string' ? usdOf(q) : 0; const payoutUsd = usdOf(pick(raw, k('payout')));
  const liquidated = kind.startsWith('liquidat') || boolOf(liq) || (isClose && kind && payoutUsd === 0 && queuedUsd === 0 && pnl === undefined);
  const pnlUsd = pnl !== undefined ? usdOf(pnl) : isClose ? payoutUsd + queuedUsd - p.collateralUsd : 0;
  return { ...p, kind: kind || (pnl !== undefined ? 'close' : ''), entry: kind === 'open' && price ? price : p.entry, openedAt: kind === 'open' ? tsOf(pick(raw, ['executedAt', 'time'])) || p.openedAt : p.openedAt, exit: isClose && price ? price : priceOf(pick(raw, k('exit')), { market: p.market, marks }).price, pnlUsd, payoutUsd: isClose ? payoutUsd : 0, queuedUsd, queued: queuedUsd > 0 || (typeof q === 'boolean' && q) || (typeof q === 'number' && q > 1), queueNumber: typeof q === 'number' && q > 1 ? q : 0, liquidated: Boolean(liquidated), closedAt: isClose ? tsOf(pick(raw, k('closedAt'))) : 0, executedAt: tsOf(pick(raw, ['executedAt', 'time'])), signature: String(raw?.signature || ''), heldFor: raw?.heldFor === null || raw?.heldFor === undefined ? null : Number(raw.heldFor) };
}
const EVENT_KINDS = { 0: 'open', 1: 'close', 2: 'liquidation' };
/** A row of the wallet's event log ({ signature, event_index, slot, data: { id, kind, owner, price, amount, isLong, margin, market, queued, notional, executedAt } }). null for a row without data. */
export function decodeEvent(raw, { marks = null } = {}) {
  const d = raw?.data; if (!d || typeof d !== 'object') return null; const kind = typeof d.kind === 'number' ? EVENT_KINDS[d.kind] || `kind-${d.kind}` : String(d.kind || '');
  const t = decodeTrade({ ...d, kind, signature: raw.signature }, { marks }); return { ...t, slot: Number(raw.slot || 0), eventIndex: Number(raw.event_index || 0), kindCode: typeof d.kind === 'number' ? d.kind : null };
}
/** The closed trades a wallet's event log describes: one row per position that has a close or a liquidation, with its open's entry and collateral. */
export function closedFromEvents(events) {
  const opens = new Map(); for (const e of events) if (e.kind === 'open') opens.set(e.id, e);
  const out = []; for (const e of events) { if (e.kind !== 'close' && e.kind !== 'liquidation') continue; const o = opens.get(e.id); out.push({ ...e, entry: o?.entry || e.entry, openedAt: o?.executedAt || e.openedAt, collateralUsd: e.collateralUsd || o?.collateralUsd || 0 }); }
  return out;
}
/** GET /markets as the mill reads it: the House (bankroll, debt = queued payouts, paused, the minimum margin) and each market's open interest and caps. */
export function decodeMarkets(j) {
  const markets = {}; for (const m of Array.isArray(j?.markets) ? j.markets : []) { const sym = marketOf(m.symbol); if (!sym) continue; markets[sym] = { longOiUsd: usdOf(m.longOi), shortOiUsd: usdOf(m.shortOi), maxPositionUsd: usdOf(m.maxPositionOi), maxMarketUsd: usdOf(m.maxMarketOi), volume24hUsd: n(m.volume24h), totalVolumeUsd: n(m.totalVolume), account: String(m.address || m.account || m.pubkey || '') }; if (markets[sym].account) learnMarketAccount(sym, markets[sym].account); }
  return { paused: boolOf(j?.paused), minCollateralUsd: usdOf(j?.minMargin) || YOLO.minCollateralUsd, bankrollUsd: usdOf(j?.bankroll), queuedUsd: usdOf(j?.debt), markets, raw: j };
}
/** GET /users/{wallet} as the mill reads it. */
export function decodeUser(j, { marks = null } = {}) {
  const rows = Array.isArray(j?.positions) ? j.positions : Array.isArray(j) ? j : []; const claims = Array.isArray(j?.claims) ? j.claims : [];
  return { queuedUsd: usdOf(j?.queued), positions: rows.map(r => decodePosition(r, { marks })).filter(p => p.market), claims: claims.map(c => ({ address: String(pick(c, F.address) ?? ''), usd: usdOf(pick(c, ['amount', 'payout', 'usd', 'value'])), id: String(pick(c, F.id) ?? ''), raw: c })), raw: j };
}
const listOf = j => (Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.trades) ? j.trades : Array.isArray(j?.positions) ? j.positions : Array.isArray(j?.history) ? j.history : Array.isArray(j?.items) ? j.items : Array.isArray(j?.rows) ? j.rows : []);
/** What room a side has on a market, from /markets. */
export const sideRoomUsd = (house, market, isLong) => { const m = house?.markets?.[market]; if (!m || !(m.maxMarketUsd > 0)) return Infinity; return Math.max(0, m.maxMarketUsd - (isLong ? m.longOiUsd : m.shortOiUsd)); };

/* ───────────────────────────── the transaction: look, sign ───────────────────────────── */
const OPEN_DISC = '87802f4d0f98f031'; /* the YOLO program's open instruction (from the capture); its args: positionId u64, time i64 (the build's second), margin u64, leverage u16, long u8 */
/** What a built transaction contains, before anything signs it: its version, the signers, the programs, the YOLO open args, the DOVES price. Throws on bytes that are not a transaction. */
export function inspectTx(bytes, { marks = null } = {}) {
  const b = Buffer.from(bytes); let vt; try { vt = VersionedTransaction.deserialize(b); } catch (e) { throw new Error(`not a transaction: ${e.message}`); }
  const msg = vt.message; const keys = msg.staticAccountKeys.map(k => k.toBase58()); const nSig = msg.header.numRequiredSignatures; const signers = keys.slice(0, nSig);
  const programs = []; let open = null; let price = 0;
  for (const ix of msg.compiledInstructions) {
    const prog = keys[ix.programIdIndex]; programs.push(prog); const d = Buffer.from(ix.data);
    if (prog === YOLO.program && d.length >= 35 && d.subarray(0, 8).toString('hex') === OPEN_DISC) open = { positionId: d.readBigUInt64LE(8).toString(), at: Number(d.readBigInt64LE(16)), marginUsd: Number(d.readBigUInt64LE(24)) / YOLO.usdScale, leverage: d.readUInt16LE(32), isLong: d[34] === 1 };
  }
  /* the DOVES fill price: the Ed25519 precompile instruction says where the oracle's signed message sits (offsets into another instruction's data); the price is the u64 at +20 of it, 8 decimals, the time the u64 at +4 in microseconds */
  const ed = msg.compiledInstructions.find(ix => keys[ix.programIdIndex] === 'Ed25519SigVerify111111111111111111111111111'); let dovesAt = 0;
  if (ed) { const d = Buffer.from(ed.data); if (d.length >= 16 && d[0] >= 1) { const msgOff = d.readUInt16LE(10), msgSize = d.readUInt16LE(12), msgIx = d.readUInt16LE(14); const src = msg.compiledInstructions[msgIx]; const sd = src ? Buffer.from(src.data) : null; if (sd && msgSize >= 28 && msgOff + msgSize <= sd.length) { const m = sd.subarray(msgOff, msgOff + msgSize); const px = Number(m.readBigUInt64LE(20)) / 1e8; const ok = Object.keys(YOLO.markets).some(k => { const mk = marks ? Number(marks[k] || 0) : 0; return mk > 0 ? Math.abs(px / mk - 1) < 0.05 : px >= YOLO.markets[k].band[0] && px <= YOLO.markets[k].band[1]; }); if (ok) { price = px; dovesAt = Math.floor(Number(m.readBigUInt64LE(4)) / 1e6); } } } }
  const filled = vt.signatures.map(s => !Buffer.from(s).every(x => x === 0));
  return { version: msg.version, bytes: b.length, signers, numSigners: nSig, signed: filled, cosignerIsSigner: signers.includes(YOLO.cosigner), programs: [...new Set(programs)], yoloProgram: programs.includes(YOLO.program), open, dovesPrice: price, dovesAt, blockhash: msg.recentBlockhash, computeUnitLimit: msg.transactionConfig?.computeUnitLimit ?? null };
}
/** The built open transaction says what we asked, no more: our wallet signs, the YOLO program is called with our margin, leverage and side. Throws otherwise. */
export function checkOpenTx(bytes, { owner, collateralUsd, leverage, isLong, marks = null, blockhash = '' }) {
  const t = inspectTx(bytes, { marks }); const bad = [];
  if (t.signers[0] !== owner) bad.push(`the coin wallet ${owner} is not the first signer (${t.signers.join(', ')})`);
  if (t.numSigners !== 2) bad.push(`${t.numSigners} signers, not the trader and the House`);
  if (blockhash && t.blockhash !== blockhash) bad.push(`the blockhash is not the one the service announced`);
  if (!t.yoloProgram) bad.push(`the YOLO program is not called (${t.programs.join(', ')})`);
  if (!t.open) bad.push('no open instruction found'); else {
    if (Math.abs(t.open.marginUsd - Number(collateralUsd)) > 0.000001) bad.push(`margin $${t.open.marginUsd} is not the $${collateralUsd} asked`);
    if (t.open.leverage !== Number(leverage)) bad.push(`leverage ${t.open.leverage}x is not the ${leverage}x asked`);
    if (t.open.isLong !== Boolean(isLong)) bad.push(`side ${t.open.isLong ? 'long' : 'short'} is not the ${isLong ? 'long' : 'short'} asked`);
  }
  for (const p of t.programs) if (![YOLO.program, YOLO.doves, 'Ed25519SigVerify111111111111111111111111111', 'ComputeBudget111111111111111111111111111111', '11111111111111111111111111111111', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'].includes(p)) bad.push(`an unexpected program is called: ${p}`);
  if (bad.length) throw new Error(`the built transaction is not what we asked: ${bad.join('; ')}`);
  return t;
}
/** Sign a built transaction with the coin's keypair: transaction v1 (message first, the signatures after it; web3.js 1.99 reads it but cannot write it), v0 or legacy. Returns the signed bytes. */
export function signTx(bytes, keypair) {
  const b = Buffer.from(bytes);
  if (b[0] === 0x81) {
    const vt = VersionedTransaction.deserialize(b); const nSig = vt.message.header.numRequiredSignatures; const msgLen = b.length - 64 * nSig; if (msgLen <= 0) throw new Error('transaction v1: too short for its signatures');
    const idx = vt.message.staticAccountKeys.slice(0, nSig).findIndex(k => k.equals(keypair.publicKey)); if (idx < 0) throw new Error(`the coin wallet ${keypair.publicKey.toBase58()} is not a signer of this transaction`);
    const sig = nacl.sign.detached(b.subarray(0, msgLen), keypair.secretKey); const out = Buffer.from(b); Buffer.from(sig).copy(out, msgLen + 64 * idx); return out;
  }
  try { const vt = VersionedTransaction.deserialize(b); vt.sign([keypair]); return Buffer.from(vt.serialize()); } catch { const lt = Transaction.from(b); lt.partialSign(keypair); return lt.serialize({ requireAllSignatures: false }); }
}
/** The signature of a signed transaction (the first slot), for logs and the ledger. */
export function signatureOf(bytes) { const b = Buffer.from(bytes); const vt = VersionedTransaction.deserialize(b); const s = Buffer.from(vt.signatures[0] || []); if (!s.length || s.every(x => x === 0)) return ''; return bs58.encode(s); }
const fill = (tpl, vars) => JSON.parse(tpl.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '').replace(/["\\]/g, '')));

/** The client. `sendRaw(bytes)` sends to the RPC and returns the signature (the mill's), used when the flow is sign-then-rpc. */
export function makeVenue({ fetchImpl = fetch, log = () => {}, api = loadApiOverrides() } = {}) {
  const url = (path, vars = {}) => `${api.base}${path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String(vars[k] ?? '')))}`;
  const headers = (json = false) => ({ ...BROWSER_HEADERS, ...(json ? { 'content-type': 'application/json' } : {}), ...(api.key ? { 'x-api-key': api.key } : {}) });
  async function call(method, path, { vars = {}, body = null } = {}) {
    const u = url(path, vars); const r = await fetchImpl(u, { method, headers: headers(Boolean(body)), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) }); const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
    if (!r.ok) { const e = new Error(`yolo ${method} ${path.split('?')[0]}: ${r.status}${j?.error ? ` ${String(typeof j.error === 'string' ? j.error : JSON.stringify(j.error)).slice(0, 160)}` : ''}${j?.message ? ` ${String(j.message).slice(0, 200)}` : ''}${!j && text ? ` ${text.slice(0, 120)}` : ''}`); e.status = r.status; e.body = j ?? text; throw e; }
    return j ?? text;
  }
  const fields = api.fields || {}; let marksCache = { at: 0, marks: null, source: '' };
  const feed = async () => { const j = await call('GET', api.trades, { vars: { limit: 60 } }); return listOf(j); };
  const marksSoft = async () => { if (Date.now() - marksCache.at < 5_000 && marksCache.marks) return marksCache.marks; try { const r = await anyMarks(Object.keys(YOLO.markets), { fetchImpl, feed, log }); marksCache = { at: Date.now(), marks: r.marks, source: r.source }; } catch { if (!marksCache.marks) return null; } return marksCache.marks; };
  const built = j => { const tx = pick(j, fields.tx ? [fields.tx, ...F.tx] : F.tx); if (!tx) throw new Error(`yolo build: no transaction in the answer (${JSON.stringify(j).slice(0, 160)})`); return { tx: String(tx), token: String(pick(j, F.token) ?? ''), positionId: String(pick(j, F.positionId) ?? ''), meta: j?.txMetadata || null, raw: j }; };
  const tryBodies = async (bodies) => { let last = null; for (const body of bodies) { try { return built(await call('POST', api.build, { body })); } catch (e) { last = e; if (e.status && e.status !== 400 && e.status !== 422) throw e; } } throw last || new Error('yolo build: no body accepted'); };
  return {
    api, call, marks: marksSoft, marksSource: () => marksCache.source,
    /** The House and the markets, one call. */
    async markets() { return decodeMarkets(await call('GET', api.markets)); },
    async house() { return this.markets(); },
    /** The wallet at the venue: queued profit, open positions, claims. */
    async user(wallet) { return decodeUser(await call('GET', api.user, { vars: { wallet } }), { marks: await marksSoft() }); },
    async positions(wallet) { return (await this.user(wallet)).positions; },
    /** The feed. `after` pages forward from a sequence number. */
    async trades({ limit = 100, after = null } = {}) { const path = `${api.trades}${after !== null && after !== undefined ? `&after=${encodeURIComponent(String(after))}` : ''}`; const j = await call('GET', path, { vars: { limit } }); return listOf(j).map(r => decodeTrade(r, { marks: marksCache.marks })); },
    /** The wallet's event log, newest first: [{ id, kind: 'open' | 'close' | 'liquidation', … }]. */
    async events(wallet, { limit = 100 } = {}) { const j = await call('GET', api.events, { vars: { wallet, limit } }); return listOf(j).map(r => decodeEvent(r, { marks: marksCache.marks })).filter(Boolean); },
    /** A wallet's closed trades, exact, from its event log (an override path when YOLO_API_USER_TRADES names one). Empty when the venue cannot say: the mill then books from the wallet's balance. */
    async history(wallet) {
      if (api.userTrades) { const j = await call('GET', api.userTrades, { vars: { wallet, limit: 100 } }); return listOf(j).map(r => decodeTrade(r, { marks: marksCache.marks })); }
      try { return closedFromEvents(await this.events(wallet)); } catch (e) { log(`history: ${String(e.message).slice(0, 120)}`); return []; }
    },
    /** Ask the service for the open transaction: { tx, token, positionId, meta }. The body is the app's own. */
    async openTx({ wallet, market, isLong, collateralUsd, leverage }) {
      const body = { action: 'open', owner: wallet, market: marketOf(market), leverage: Number(leverage), long: Boolean(isLong), margin: rawUsd(collateralUsd), transactionVersion: api.txVersion };
      return built(await call('POST', api.build, { body }));
    },
    /** The close transaction: the app's own body names the market and the position's account. The account is looked up from /users when the caller only has the id. */
    async closeTx({ wallet, positionId = '', address = '', market = '' }) {
      let acct = address; let sym = marketOf(market);
      if (!acct || !sym) { const u = await this.user(wallet); const p = u.positions.find(x => (acct && x.address === acct) || (positionId && String(x.id) === String(positionId))); if (!p) throw Object.assign(new Error(`yolo close: position ${positionId || acct} is not open on the venue`), { code: 'position_not_found' }); acct = p.address; sym = p.market; }
      const vars = { owner: wallet, id: positionId, address: acct, market: sym, version: api.txVersion };
      const body = api.closeBody ? fill(api.closeBody, vars) : { action: 'close', owner: wallet, market: sym, position: acct, transactionVersion: api.txVersion };
      return built(await call('POST', api.build, { body }));
    },
    /** A request's status at the service: { txid, status, error }. */
    async request(txid) { const j = await call('GET', api.request, { vars: { txid } }); return { txid: String(j?.txid || txid), status: String(j?.status || ''), error: j?.error ? String(j.error) : '' }; },
    /** Sign with the coin's keypair and finish the way the flow says. sign-then-api (the venue's): the signed bytes and the buildToken to /transactions/execute, where the
     *  House co-signs and submits; the answer's txid must be our own signature; Processing is followed on /requests/{txid} for `executeWaitMs`, then handed to `confirm`
     *  (the RPC's word) when given. sign-then-rpc: straight to the RPC. Returns the signature. Throws on Failed (execution_failed, execution_window_elapsed). */
    async signAndSend(b, keypair, { sendRaw, confirm, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
      const txB64 = typeof b === 'string' ? b : b.tx; const token = typeof b === 'string' ? '' : b.token; const lastValid = b?.meta?.lastValidBlockHeight ? Number(b.meta.lastValidBlockHeight) : undefined;
      const signed = signTx(Buffer.from(txB64, 'base64'), keypair); const sig = signatureOf(signed);
      if (api.flow !== 'sign-then-api') { if (!sendRaw) throw new Error('sign-then-rpc needs sendRaw'); return sendRaw(signed, lastValid ? { lastValidBlockHeight: lastValid } : {}); }
      if (!api.send) throw new Error('the step after signing is not pinned (YOLO_API_SEND)');
      const j = await call('POST', api.send, { body: fill(api.sendBody, { token, tx: signed.toString('base64') }) });
      let r = { txid: String(pick(j, F.signature) || j?.txid || sig), status: String(j?.status || 'Completed'), error: j?.error ? String(j.error) : '' };
      if (r.txid !== sig) throw new Error(`yolo execute: the service answered for ${r.txid.slice(0, 12)}…, not our ${sig.slice(0, 12)}… (mismatched transaction)`);
      const started = Date.now();
      while (r.status === 'Processing' && Date.now() - started < api.executeWaitMs) { await sleep(2000); try { r = await this.request(sig); } catch (e) { if (e.status === 404) break; log(`request: ${String(e.message).slice(0, 80)}`); } }
      if (r.status === 'Completed') return sig;
      if (r.status === 'Failed' && r.error !== 'execution_window_elapsed') throw Object.assign(new Error(`yolo execute: ${r.error || 'failed'}`), { code: r.error || 'execution_failed', sig });
      if (confirm) { const ok = await confirm(sig, { lastValidBlockHeight: lastValid }); if (ok) return sig; throw Object.assign(new Error(`yolo execute: ${r.error || 'not confirmed on chain'} (${sig.slice(0, 12)}…)`), { code: r.error || 'execution_window_elapsed', sig }); }
      if (r.status === 'Failed') throw Object.assign(new Error(`yolo execute: ${r.error}`), { code: r.error, sig });
      return sig; /* still Processing and no RPC check at hand: the caller watches the venue for the position */
    },
  };
}
