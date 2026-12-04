// 🔥 The keeper wallet's $EMBER, from the chain (ui.126). Every transaction that touched one of the platform wallet's $EMBER token accounts
// since EMBER_WALLET_SINCE (2026-09-09 00:00 UTC) is read once, classified from the wallet's point of view and kept on disk, so the day table
// on /meteora and the audit script show what actually happened, not what the ledger remembered:
//   bought     $EMBER came in and SOL or another token left the wallet in the same transaction (a swap: buybacks, Booster, holder rounds
//              paid in $EMBER, Deep Pool zaps); `spent` says what was paid and the day's price from the fee ledger gives the dollars
//   burned     a Burn / BurnChecked on $EMBER from one of our accounts (the buyback module, Booster coins, the scheduled plan, the surplus burn)
//   paid       $EMBER sent to other wallets with nothing coming back (holder rounds, escrow claims, basket, splits)
//   received   $EMBER in with nothing spent (fee claims from $EMBER-paired pools, transfers in)
//   sold       $EMBER out with SOL or a token coming in (must stay 0: $EMBER is never sold)
// One transaction can carry more than one of these (a buy then a burn in one tx); every field is kept.
// The scan is resumable: newest signatures first each pass (from the head down to the record: see walkHead), then a backfill slice back to
// `since` within a time budget, so the keeper adds a slice every tick and `npm run ember:wallet` finishes the rest in one run. A signature that
// could not be read is kept as `unread` and retried, never dropped; once a day (and on every CLI run) the whole history is swept for holes (ui.134).
// Two things keep it honest when a pass succeeds and records nothing: the head of the history is held against a second node (the cross-check),
// and the balance, which comes from the keeper's own nodes, is held against the record (the balance watch).
// Nothing here signs anything.
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey, Connection } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { solanaConnection, jupiterUsdPrice, platformPubkey, FEATURED_MINTS } from './dbc.mjs';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import { heliusEndpoint, rpcPrimary } from './rpc.mjs';

export const EW = {
  get mint() { return String(process.env.EMBER_MINT || FEATURED_MINTS[0] || '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6'); },
  get wallet() { const w = String(process.env.EMBER_WALLET_AUDIT_WALLET || '').trim(); if (w) return w; try { return platformPubkey().toBase58(); } catch { return 'GZjYfGyUNQfDChcQ66Gc3ZMcQqPEisyRYe1nPyQhP9bp'; } },
  get since() { const v = String(process.env.EMBER_WALLET_SINCE || '2026-09-09T00:00:00Z'); const n = Number(v); if (n > 1e9) return Math.floor(n); const d = Date.parse(v); return Number.isFinite(d) ? Math.floor(d / 1000) : 0; },
  decimals: 6,
  get batch() { return Math.max(1, Number(process.env.EMBER_WALLET_BATCH || 10)); },
  get concurrency() { return Math.max(1, Number(process.env.EMBER_WALLET_CONCURRENCY || 2)); },
  /** ui.130: the scan's own endpoints, never the keeper's pool. EMBER_WALLET_RPC_URLS = url|rps,url|rps (an entry without rps gets EMBER_WALLET_RPS, 5).
   *  The first entry pages the signature history, so it must keep the whole history (a GetBlock "limitless" or a Helius endpoint). Without the
   *  variable: the Helius endpoint of the pool, else SOLANA_RPC_URL, at EMBER_WALLET_RPS. */
  get endpoints() { const dflt = Math.max(1, Number(process.env.EMBER_WALLET_RPS || 5)); const raw = String(process.env.EMBER_WALLET_RPC_URLS || process.env.EMBER_WALLET_RPC_URL || '').split(',').map(x => x.trim()).filter(Boolean); const list = raw.map(e => { const [url, rps] = e.split('|'); return { url: url.trim(), rps: Number(rps) > 0 ? Number(rps) : dflt }; }).filter(e => /^https?:\/\//.test(e.url)); if (list.length) return list; const url = heliusEndpoint() || rpcPrimary(); return url ? [{ url, rps: dflt }] : []; },
  /** ui.135: the lane that reads what the scan lanes return nothing for (a node that does not keep that transaction). EMBER_WALLET_FALLBACK_URL=url|rps,
   *  else the Helius endpoint of the keeper's pool (or its primary) at EMBER_WALLET_FALLBACK_RPS (2): it only ever reads the unread ones, never pages. */
  get fallback() { const rps = Math.max(1, Number(process.env.EMBER_WALLET_FALLBACK_RPS || 2)); const raw = String(process.env.EMBER_WALLET_FALLBACK_URL || '').trim(); if (raw) { const [url, r] = raw.split('|'); return /^https?:\/\//.test(url.trim()) ? { url: url.trim(), rps: Number(r) > 0 ? Number(r) : rps } : null; } const url = heliusEndpoint() || rpcPrimary(); if (!url || this.endpoints.some(e => e.url === url)) return null; return { url, rps }; },
  /** ui.137: the live pass reads the newest signatures every EMBER_WALLET_LIVE_MS (20 s) and refreshes the view when something landed. 0 = off (the keeper tick alone). */
  get liveMs() { const v = process.env.EMBER_WALLET_LIVE_MS; return v === undefined || v === '' ? 20_000 : Math.max(0, Number(v) || 0); },
  /** ui.134: every EMBER_WALLET_SWEEP_HOURS (24) the keeper re-walks the whole signature history in slices, reading only what is missing or unread. 0 = off. */
  get sweepHours() { const v = process.env.EMBER_WALLET_SWEEP_HOURS; return v === undefined || v === '' ? 24 : Math.max(0, Number(v) || 0); },
  /** The cross-check: every EMBER_WALLET_CROSS_MIN (10) minutes the fallback lane is asked for the head of the history as well as the scan lane (one small
   *  request), and on every pass while the balance watch says the record is behind. A node that has stopped following the chain answers every request and
   *  lists nothing new. 0 = only when the scan lane lists nothing, lists less than the record holds, or the balance watch is up. */
  get crossMin() { const v = process.env.EMBER_WALLET_CROSS_MIN; return v === undefined || v === '' ? 10 : Math.max(0, Number(v) || 0); },
  /** The balance watch: the wallet's $EMBER balance moving more than EMBER_WALLET_BEHIND_MIN (20) minutes after the newest transaction any scan node has
   *  listed means the record is behind, and the days from there on are marked as not whole. 0 = off. */
  get behindMin() { const v = process.env.EMBER_WALLET_BEHIND_MIN; return v === undefined || v === '' ? 20 : Math.max(0, Number(v) || 0); },
  /** How a batch of N transactions is charged against the rps: 'elements' (N requests, what GetBlock and Helius count) or 'request' (one). */
  get batchCost() { return String(process.env.EMBER_WALLET_BATCH_COST || 'elements') === 'request' ? 'request' : 'elements'; },
};
/** A token bucket per endpoint: `take(n)` waits until n requests fit in the endpoint's rps, and a 429 rests the endpoint for a growing while. */
export function makeLimiter(rps, now = () => Date.now()) {
  let tokens = rps, last = now(), restUntil = 0, rests = 0;
  const refill = () => { const t = now(); tokens = Math.min(rps, tokens + ((t - last) / 1000) * rps); last = t; };
  return { rps, async take(n = 1) { for (;;) { refill(); const t = now(); if (t < restUntil) { await sleep(Math.min(restUntil - t, 1000)); continue; } if (tokens >= Math.min(n, rps)) { tokens -= n; return; } await sleep(Math.max(20, Math.ceil(((Math.min(n, rps) - tokens) / rps) * 1000))); } },
    rest(ms) { rests++; restUntil = now() + Math.min(60_000, ms || 3000 * 2 ** Math.min(rests - 1, 4)); return restUntil; }, calm() { rests = 0; }, get resting() { return now() < restUntil; }, get ready() { refill(); return now() >= restUntil ? tokens : -1; } };
}
const SOL = 'So11111111111111111111111111111111111111112';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const file = () => path.resolve(process.env.EMBER_WALLET_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-emberwallet.json'));
let state = null, mt = 0;
const empty = () => ({ wallet: EW.wallet, mint: EW.mint, since: EW.since, entries: {}, accounts: [], cursor: {}, balance: 0, updatedAt: 0, lastError: '' });
const load = () => { let m = 0; try { m = fs.statSync(file()).mtimeMs; } catch {} if (!state || (m && m !== mt)) { state = readJsonSafe(file(), null) || empty(); mt = m; } if (state.wallet !== EW.wallet || state.mint !== EW.mint || Number(state.since) !== EW.since) state = empty(); state.entries ||= {}; state.cursor ||= {}; return state; };
const save = () => { try { fs.mkdirSync(path.dirname(file()), { recursive: true }); atomicWrite(file(), JSON.stringify(state)); try { mt = fs.statSync(file()).mtimeMs; } catch {} } catch {} };
export const _resetForTest = () => { state = empty(); };
const dayOf = t => new Date(Number(t) * 1000).toISOString().slice(0, 10);
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** The wallet's $EMBER token accounts (the ATA and any other account it owns for the mint). */
export async function emberAccounts(conn = solanaConnection()) {
  const mint = new PublicKey(EW.mint), owner = new PublicKey(EW.wallet); const info = await conn.getAccountInfo(mint); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const set = new Set([getAssociatedTokenAddressSync(mint, owner, false, program).toBase58()]); try { const r = await conn.getTokenAccountsByOwner(owner, { mint }, 'confirmed'); for (const v of r.value) set.add(v.pubkey.toBase58()); } catch {}
  return { accounts: [...set], program };
}

/** Classify one parsed transaction from the wallet's point of view. Pure. `mine` is the set of our $EMBER token accounts.
 *  Returns null when none of them moved and nothing was burned. Amounts in whole tokens. */
export function classify(tx, mine, { wallet = EW.wallet, mint = EW.mint, decimals = EW.decimals } = {}) {
  if (!tx?.meta || tx.meta.err) return null;
  const keys = tx.transaction.message.accountKeys.map(k => k.pubkey?.toBase58?.() || String(k.pubkey || k));
  const ownerOf = new Map(); const mintOf = new Map(); for (const b of [...(tx.meta.preTokenBalances || []), ...(tx.meta.postTokenBalances || [])]) { const acc = keys[b.accountIndex]; if (acc) { if (b.owner) ownerOf.set(acc, b.owner); if (b.mint) mintOf.set(acc, b.mint); } }
  const ui = b => { const u = b?.uiTokenAmount || {}; return u.uiAmount ?? (u.amount !== undefined ? Number(u.amount) / 10 ** Number(u.decimals ?? decimals) : 0); };
  const delta = new Map(); for (const b of tx.meta.preTokenBalances || []) delta.set(b.accountIndex, -ui(b)); for (const b of tx.meta.postTokenBalances || []) delta.set(b.accountIndex, (delta.get(b.accountIndex) || 0) + ui(b));
  let emberDelta = 0; const others = new Map(); /* mint → delta of our other token accounts */
  for (const [i, d] of delta) { const acc = keys[i]; if (!d) continue; if (mine.has(acc)) emberDelta += d; else if (ownerOf.get(acc) === wallet && mintOf.get(acc) && mintOf.get(acc) !== mint) others.set(mintOf.get(acc), (others.get(mintOf.get(acc)) || 0) + d); }
  const ixs = [...(tx.transaction.message.instructions || []), ...(tx.meta.innerInstructions || []).flatMap(x => x.instructions || [])].filter(ix => ix.parsed && /spl-token/.test(ix.program || ''));
  const amt = info => (info?.tokenAmount ? Number(info.tokenAmount.uiAmount ?? Number(info.tokenAmount.amount || 0) / 10 ** Number(info.tokenAmount.decimals ?? decimals)) : Number(info?.amount || 0) / 10 ** decimals);
  let burned = 0, out = 0, inn = 0; const toOwners = new Set();
  for (const ix of ixs) { const t = String(ix.parsed.type || ''); const info = ix.parsed.info || {};
    if (/^burn/i.test(t) && mine.has(info.account)) burned += amt(info);
    else if (/^transfer/i.test(t)) { if (mine.has(info.source) && !mine.has(info.destination)) { out += amt(info); toOwners.add(ownerOf.get(info.destination) || info.destination); } else if (mine.has(info.destination) && !mine.has(info.source)) inn += amt(info); } }
  if (!emberDelta && !burned && !out && !inn) return null;
  const wIdx = keys.indexOf(wallet); const solDelta = wIdx >= 0 ? (num(tx.meta.postBalances?.[wIdx]) - num(tx.meta.preBalances?.[wIdx]) + num(tx.meta.fee)) / 1e9 : 0; /* fee added back: what the wallet paid for the swap, not the network */
  // ui.127: everything the wallet paid in the transaction, every token (a stock, MET, USDC, a meme, SOL), each priced at the fold: a route through a stock
  // and USDC nets the middle legs to zero, so only what really left the wallet is listed; the fee is not a purchase
  const spentAll = [...others].filter(([, d]) => d < 0).map(([mint, d]) => ({ mint, amount: Math.round(-d * 1e9) / 1e9 })); if (solDelta < -0.0005) spentAll.push({ mint: SOL, amount: Math.round(-solDelta * 1e9) / 1e9 });
  const gotTok = [...others].filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1])[0];
  const spent = spentAll.length ? spentAll.sort((a, b) => b.amount - a.amount)[0] : null;
  const got = gotTok ? { mint: gotTok[0], amount: gotTok[1] } : solDelta > 0.0005 ? { mint: SOL, amount: solDelta } : null;
  const r = { burned: Math.round(burned * 1e6) / 1e6, bought: 0, spent: null, spentAll: [], paid: 0, paidTo: 0, received: 0, sold: 0, got: null };
  const emberIn = inn || (emberDelta + burned > 0 ? emberDelta + burned : 0);
  if (emberIn > 0) { if (spent) { r.bought = emberIn; r.spent = spent; r.spentAll = spentAll; } else r.received = emberIn; }
  const external = out; if (external > 0) { if (got && !spent) { r.sold = external; r.got = got; } else { r.paid = external; r.paidTo = toOwners.size; } }
  for (const k of ['bought', 'paid', 'received', 'sold']) r[k] = Math.round(r[k] * 1e6) / 1e6;
  return r;
}

/** The connection the scan walks history on: one endpoint with FULL history (Helius, or SOLANA_RPC_URL when there is no Helius), never the
 *  round-robin pool. Signature cursors and history depth differ between nodes: a page served by a node with shallow history came back short
 *  and the walk ended at Sep 26 (ui.128). Balances still come from the pool. */
let lanes = null; let lanesKey = '';
/** The scan lanes: one Connection + limiter per configured endpoint. The first lane pages history; every lane reads transactions. */
export function scanLanes() { const eps = EW.endpoints; const key = JSON.stringify(eps); if (!lanes || lanesKey !== key) { lanes = eps.map(e => ({ url: e.url, host: (() => { try { return new URL(e.url).host; } catch { return e.url.slice(0, 24); } })(), conn: new Connection(e.url, 'confirmed'), lim: makeLimiter(e.rps) })); lanesKey = key; } return lanes; }
export function scanConnection() { const l = scanLanes(); return l.length ? l[0].conn : solanaConnection(); }
let fb = null; let fbKey = '';
/** The fallback lane (null when none): reads only. */
export function fallbackLane() { const e = EW.fallback; const key = JSON.stringify(e); if (!e) return null; if (!fb || fbKey !== key) { fb = { url: e.url, host: (() => { try { return new URL(e.url).host; } catch { return e.url.slice(0, 24); } })(), conn: new Connection(e.url, 'confirmed'), lim: makeLimiter(e.rps), fallback: true }; fbKey = key; } return fb; }
const is429 = e => /429|Too Many|rate limit|limit exceeded/i.test(String(e?.message || e));
/** Fetch the parsed transactions behind a page of signatures, classify, store. A row without a blockTime is read anyway (its time comes from
 *  the transaction). Every read goes through a lane's limiter (a batch of N costs N at `elements`); a 429 rests that lane and the batch moves
 *  to another lane, or waits. Returns { n, oldestAt } where oldestAt is the oldest blockTime seen in the page. */
const UNREAD_TRIES = 6;
/** The highest transaction version the scan asks the node for: EMBER_WALLET_MAX_TX_VERSION (0), raised on its own when a node answers "version (N) is not supported". */
const txVersion = st => Math.max(Number(process.env.EMBER_WALLET_MAX_TX_VERSION || 0), Number(st?.maxTxVersion || 0));
/** A signature the scan could not read this pass (a failed batch, a node that returned null): kept as `unread` and retried by the next passes, never dropped (ui.134). */
const unread = (st, sig, at) => { const prev = st.entries[sig]; const tries = Number(prev?.tries || 0) + 1; st.entries[sig] = tries >= UNREAD_TRIES ? { at, skip: 'unreadable', tries } : { at, skip: 'unread', tries }; };
export const isUnread = e => Boolean(e && e.skip === 'unread');
async function ingest(ls, sigRows, mine, st, log) {
  const todo = sigRows.filter(s => !s.err && (!st.entries[s.signature] || isUnread(st.entries[s.signature])) && !(Number(s.blockTime || 0) > 0 && Number(s.blockTime) < EW.since)); const chunks = []; for (let i = 0; i < todo.length; i += EW.batch) chunks.push(todo.slice(i, i + EW.batch)); let k = 0, n = 0; let oldestAt = 0;
  const seen = t => { if (t > 0 && (!oldestAt || t < oldestAt)) oldestAt = t; }; for (const s of sigRows) seen(Number(s.blockTime || 0));
  /* the fallback lane (ui.135) is never picked for a first read: it serves the holes another lane left, and the unread retry */
  const pick = (avoid = null) => { const scan = ls.filter(l => !l.fallback); const pool = avoid ? ls.filter(l => l !== avoid) : scan.length ? scan : ls; const fbFirst = avoid ? pool.find(l => l.fallback) : null; return fbFirst || pool.reduce((best, l) => (l.lim.ready > (best?.lim.ready ?? -2) ? l : best), null) || pool[0]; };
  const parseOn = async (sigs, avoid) => { let lastErr = null; for (let a = 0; a < 8; a++) { const lane = pick(avoid); await lane.lim.take(EW.batchCost === 'request' ? 1 : sigs.length);
      try { const r = sigs.length === 1 ? [await lane.conn.getParsedTransaction(sigs[0], { maxSupportedTransactionVersion: txVersion(st), commitment: 'confirmed' })] : await lane.conn.getParsedTransactions(sigs, { maxSupportedTransactionVersion: txVersion(st), commitment: 'confirmed' }); lane.lim.calm(); if (Array.isArray(r) && r.length === sigs.length) return { txs: r, lane }; lastErr = new Error('short batch'); }
      catch (e) { lastErr = e; const v = String(e?.message || e).match(/Transaction version \((\d+)\) is not supported/i); if (v) { st.maxTxVersion = Math.max(txVersion(st), Number(v[1])); continue; } /* ui.137: a newer transaction version on chain: ask for it from now on */ if (is429(e)) { const until = lane.lim.rest(); st.rests = Number(st.rests || 0) + 1; if (ls.length === 1 || avoid) await sleep(Math.max(0, until - Date.now())); } else await sleep(500 * (a + 1)); } }
    throw lastErr || new Error('unreadable batch'); };
  /** ui.135: a node that keeps no history for a transaction answers null, not an error. When there is another lane, the nulls are asked of it
   *  right away (a GetBlock lane pages and reads the recent history, a Helius or archive lane serves what it cannot), so a second lane fills
   *  the gaps of the first in the same pass instead of leaving them unread for six passes. */
  const parse = async sigs => { const { txs, lane } = await parseOn(sigs, null); const holes = txs.map((t, i) => (t ? -1 : i)).filter(i => i >= 0); if (!holes.length || ls.length < 2) return txs;
    try { const r2 = await parseOn(holes.map(i => sigs[i]), lane); holes.forEach((i, j) => { if (r2.txs[j]) txs[i] = r2.txs[j]; }); } catch {} return txs; };
  const worker = async () => { while (k < chunks.length) { const ch = chunks[k++]; let txs = []; try { txs = await parse(ch.map(x => x.signature)); } catch (e) { st.lastError = `parse: ${String(e?.message || e).slice(0, 100)}`; for (const s of ch) unread(st, s.signature, Number(s.blockTime || 0)); continue; } /* ui.134: a batch that failed is retried next pass, not skipped */
    txs.forEach((tx, i) => { const s = ch[i]; const at = Number(s.blockTime || tx?.blockTime || 0); seen(at); if (!tx) { unread(st, s.signature, at); return; } if (!at) { unread(st, s.signature, 0); return; } /* no node gave a time for it, so it cannot be put on a day: asked again, never kept where the day table cannot see it */ if (at && at < EW.since) { st.entries[s.signature] = { at, skip: 'before since' }; return; } const c = classify(tx, mine); st.entries[s.signature] = c ? { at, ...c } : { at, skip: 'no ember movement' }; n++; }); } };
  await Promise.all(Array.from({ length: Math.min(EW.concurrency, chunks.length || 1) }, worker)); void log; return { n, oldestAt };
}

/** Where the record ends: the time of the newest transaction on record (one still waiting to be read does not count). */
export const newestOnRecord = st => { let m = 0; for (const e of Object.values(st?.entries || {})) { const a = Number(e?.at || 0); if (a > m && !isUnread(e)) m = a; } return m; };
/** The newest transaction any scan node has listed for the wallet, read or not yet. */
export const newestListed = st => { let m = 0; for (const e of Object.values(st?.entries || {})) { const a = Number(e?.at || 0); if (a > m) m = a; } return m; };
/** Which of two signature rows is the newer one: by slot, by time when a node gives no slot. */
const newerRow = (x, y) => { const sx = Number(x?.slot || 0), sy = Number(y?.slot || 0); return sx > 0 && sy > 0 ? sx > sy : Number(x?.blockTime || 0) > Number(y?.blockTime || 0); };
const stamp = t => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') : '?');
/** THE HEAD WALK. Every pass looks at the head of the account's history and reads down to where the record begins. It asks no node for
 *  `until`: a walk ends on the page that holds the cursor's own signature, else when it has gone strictly below the time of the newest
 *  transaction that was on record when the walk began (`cur.floorAt`), else at `since` or at the end of the history. So a node that does
 *  not know the cursor changes nothing.
 *  A walk that does not fit in one pass is kept (`cur.walk`: the head it started from, and the place it has reached) and every later pass
 *  does two things: it reads the page at the head, so what lands meanwhile is on record at once, and it takes the old walk further down,
 *  one page at the least, whatever the budget. The cursor moves only when the walk has reached the record, and then to a head below which
 *  everything has been read: nothing is ever stepped over. A list whose newest row is older than one already read comes from a node that
 *  is behind the chain: nothing is concluded from it and no cursor moves back to it.
 *  What it replaces (the forward walk of ui.134) asked the node for everything `until` the cursor. When a node did not know the cursor, the
 *  cursor was emptied; when that same pass was then cut short (the budget, a failed request, a restart), it stayed empty, and with an empty
 *  cursor on a wallet whose history begins after `since` no later pass looked at the head at all, nor swept: every pass succeeded, refreshed
 *  the balance and recorded nothing. The day table on /meteora showed no $EMBER bought or burned from 2026-11-02 on while the wallet went
 *  on buying and burning. It also ended a walk on the first page with nothing new on it, which stepped over whatever an earlier, cut-short
 *  pass had not read yet. Returns { added, pages, complete }. */
async function walkHead({ page, ls, mine, st, cur, log, t0, budgetMs, full }) {
  let added = 0, pages = 0; const read = async rows => { const r = await ingest(ls, rows, mine, st, log); added += r.n; pages++; save(); return r; }; const out = complete => ({ added, pages, complete });
  const holdsCursor = rows => Boolean(cur.newest) && rows.some(x => x.signature === cur.newest);
  const below = r => r.oldestAt > 0 && (r.oldestAt < EW.since || (cur.floorAt > 0 && r.oldestAt < cur.floorAt)); /* strictly below: every transaction of the floor's own second has been listed */
  const timeOf = row => Number(row?.blockTime || 0) || newestOnRecord(st);
  const olderThan = (rows, at) => rows.length > 0 && at > 0 && Number(rows[0].blockTime || 0) > 0 && Number(rows[0].blockTime) < at;
  const behind = () => { st.lastError = 'the scan node is behind the record: its newest transaction for the wallet is older than one already read'; return out(false); };
  if (!cur.walk && !cur.floorAt) { /* the ordinary pass: a glance at the head. Nothing new, or a few rows down to the cursor, is one small request */
    const peek = await page({ limit: 25, fill: true }); if (peek.lost) return out(false);
    if (!peek.length) return out(true); /* no node lists anything for the account: nothing new, as far as anyone can tell (the balance watch is what speaks up if that is wrong) */
    if (holdsCursor(peek)) { if (peek[0].signature !== cur.newest) { await read(peek); cur.newest = peek[0].signature; cur.newestAt = timeOf(peek[0]); } return out(true); }
    if (olderThan(peek, Number(cur.newestAt || 0))) return behind();
  }
  const floor0 = Number(cur.floorAt || 0) || Number(cur.newestAt || 0) || newestOnRecord(st); /* where the record ends, taken before this pass reads anything */
  const head = await page({ fill: true }); if (head.lost || !head.length) return out(false);
  if (!cur.walk) {
    if (olderThan(head, floor0) && !holdsCursor(head)) return behind();
    cur.floorAt = floor0; const r = await read(head);
    if (holdsCursor(head) || below(r) || head.length < 1000) { cur.newest = head[0].signature; cur.newestAt = timeOf(head[0]); delete cur.floorAt; return out(true); }
    cur.walk = { top: head[0].signature, topAt: Number(head[0].blockTime || 0), before: head[head.length - 1].signature }; save();
    if (Date.now() - t0 > budgetMs && !full) return out(false);
  } else if (!olderThan(head, Number(cur.walk.topAt || 0))) {
    const r = await read(head); /* everything between the old walk's head and this one is on record when this page reaches it: the walk will then end on this head */
    if (head.some(x => x.signature === cur.walk.top) || (r.oldestAt > 0 && cur.walk.topAt > 0 && r.oldestAt < cur.walk.topAt)) { cur.walk.top = head[0].signature; cur.walk.topAt = Number(head[0].blockTime || 0) || cur.walk.topAt; }
  }
  let complete = false;
  for (let p = 0; p < 400; p++) {
    const rows = await page({ before: cur.walk.before }); if (rows.lost) { delete cur.walk; break; } /* a place no lane knows: the next pass walks down from the head again, to the same floor (a page already on record costs one request and no reads) */
    if (!rows.length) { complete = true; break; }
    const g = await read(rows);
    if (holdsCursor(rows) || below(g) || rows.length < 1000) { complete = true; break; }
    cur.walk.before = rows[rows.length - 1].signature; save();
    if (full) log(`[emberwallet] catching up · ${pages} page(s) · reached ${stamp(g.oldestAt)} UTC · ${added} read`);
    if (Date.now() - t0 > budgetMs && !full) break;
  }
  if (complete) { cur.newest = cur.walk.top; cur.newestAt = Number(cur.walk.topAt || 0) || newestOnRecord(st); delete cur.walk; delete cur.floorAt; }
  return out(complete);
}
/** The sweep (ui.134): every signature page from the head down to `since`, reading only what is missing or unread, in slices that resume where
 *  the budget stopped them (`cur.sweepBefore`). It is a walk of its own now, after the head walk: while a sweep ran over several
 *  passes nothing new was read, and its end moved the cursor to the head, past whatever had landed meanwhile. Returns { added, pages, complete }. */
async function walkSweep({ page, ls, mine, st, cur, log, t0, budgetMs, full }) {
  let before = cur.sweepBefore || undefined; let added = 0, pages = 0, complete = false;
  for (let p = 0; p < 1000; p++) {
    const rows = await page(before ? { before } : { fill: true }); if (rows.lost) { before = undefined; break; } /* where it had got to is unknown to every lane: the next slice starts from the head */
    if (!rows.length) { complete = true; break; }
    const r = await ingest(ls, rows, mine, st, log); added += r.n; pages++; save();
    if (rows.length < 1000 || (r.oldestAt && r.oldestAt < EW.since)) { complete = true; break; }
    before = rows[rows.length - 1].signature;
    if (full) log(`[emberwallet] sweep · ${pages} page(s) · reached ${stamp(r.oldestAt)} UTC · ${added} read`);
    if (Date.now() - t0 > budgetMs && !full) break;
  }
  if (complete || !before) delete cur.sweepBefore; else cur.sweepBefore = before;
  return { added, pages, complete };
}
let running = null;
/** One pass at a time: the keeper tick, the live pass and the CLI share the file, so a second caller waits for the pass in flight and gets its status. */
export function refreshEmberWallet(opts = {}) { if (running) return running; running = refreshInner(opts).finally(() => { running = null; }); return running; }
async function refreshInner({ log = () => {}, budgetMs = 45_000, full = false, sweep = false, deps = {} } = {}) {
  const st = load(); const t0 = Date.now(); const nowS = () => Math.floor(deps.now ? Number(deps.now()) : Date.now() / 1000); st.lastRunAt = Math.floor(t0 / 1000); st.lastError = ''; st.rests = 0;
  try {
    const pool = deps.pool || solanaConnection(); const ls = deps.lanes || scanLanes(); if (!ls.length) throw new Error('no scan endpoint: set EMBER_WALLET_RPC_URLS (url|rps) or SOLANA_RPC_URL'); const head = ls[0]; const { accounts } = deps.accounts ? { accounts: deps.accounts } : await emberAccounts(pool); st.accounts = accounts; const mine = new Set(accounts); let added = 0; let pages = 0;
    st.lanes = ls.map(l => `${l.host} ${l.lim.rps}rps`);
    const sweepDue = cur => sweep || (EW.sweepHours > 0 && nowS() - Number(cur.sweptAt ?? st.sweptAt ?? 0) > EW.sweepHours * 3600); /* the keeper sweeps the whole history once a day, in slices, so a hole never lasts; each account keeps its own stamp, so one with nothing to sweep never makes the others start again */
    if (full && sweep) for (const [sig, e] of Object.entries(st.entries)) if (e?.skip === 'unreadable') st.entries[sig] = { at: e.at, skip: 'unread', tries: 0 }; /* a CLI sweep gives the given-up ones a fresh set of tries (a new lane may serve them) */
    const fbl = deps.fallback === undefined ? fallbackLane() : deps.fallback; st.fallback = fbl ? `${fbl.host} ${fbl.lim.rps}rps` : ''; const rl = fbl ? [...ls, fbl] : ls; /* ui.135: the read lanes; the fallback only ever gets the holes */
    const movedBefore = Number(st.movedAt || 0); const crossDue = Boolean(fbl) && (Number(st.behindFrom || 0) > 0 || (EW.crossMin > 0 && nowS() - Number(st.crossAt || 0) >= EW.crossMin * 60)); let crossTried = false, scanBehind = null, scanLevel = false; /* see `page` */
    { const pend = Object.entries(st.entries).filter(([, e]) => isUnread(e)).slice(0, full ? 100_000 : 300).map(([signature, e]) => ({ signature, blockTime: e.at })); if (pend.length) { const r = await ingest(fbl ? [fbl] : ls, pend, mine, st, log); added += r.n; if (fbl && r.n) log(`[emberwallet] ${r.n} transaction(s) the scan lane had nothing for, read from ${fbl.host}`); } } /* ui.134: what earlier passes could not read comes first; ui.135: on the fallback lane when there is one */
    for (const acc of accounts) {
      const pk = new PublicKey(acc); const cur = st.cursor[acc] ||= { newest: '', oldest: '', done: false }; if (cur.done && (!cur.oldestAt || cur.oldestAt > EW.since)) { cur.done = false; if (!cur.oldestAt) cur.oldest = ''; } /* a walk that ended early (a short page before ui.128, the scan node's retention before ui.137) resumes; one that lost its cursor restarts from the head, known pages cost one request each */
      /** One page of signatures on one lane: rows, or { lost: true } when the lane does not know the cursor. Throws after 6 tries. */
      const pageOn = async (lane, opts, tries = 6) => { for (let a = 0; a < tries; a++) { await lane.lim.take(1); try { const rows = await lane.conn.getSignaturesForAddress(pk, { limit: 1000, ...opts }, 'confirmed'); lane.lim.calm(); return rows; } catch (e) { const m = String(e?.message || e); if (/not found|invalid param/i.test(m) && (opts.before || opts.until)) return { lost: true }; if (is429(m)) { const until = lane.lim.rest(); st.rests = Number(st.rests || 0) + 1; await sleep(Math.max(0, until - Date.now())); continue; } if (a === tries - 1) throw e; await sleep(800 * (a + 1)); } } throw new Error(`rate limited on ${lane.host}: no page after ${tries} tries`); /* never an empty page: an empty page means the history ends there */ };
      /** ui.137: the scan lane pages first. A node that keeps ten days of history answers an empty page, or "cursor not found", where the wallet's history
       *  goes on: on a `before` walk (backfill, sweep) the fallback lane is asked the same page, from the same cursor (a signature is universal), so the
       *  walk crosses the scan node's retention instead of ending there with "complete". */
      /* A page FROM THE HEAD (`fill`) is held against the fallback lane when the scan node lists nothing, when its newest row is older than one
         already read, every EMBER_WALLET_CROSS_MIN as a cross-check, and on every pass while the balance watch says the record is behind.
         Whichever lane is further along gives the page. A node that has stopped following the chain still answers every request, with nothing
         new: asked alone, that reads as "nothing happened". `limit` asks for fewer rows. A place no lane knows comes back as an empty page
         marked `lost`, for the walker to act on; it used to empty the head cursor here, which is what stopped the scan (see walkHead). */
      const page = async ({ fill = false, ...opts }) => {
        const want = Number(opts.limit) > 0 ? Math.min(1000, Number(opts.limit)) : 1000; const both = Boolean((opts.before || fill) && fbl);
        if (!opts.before && both) {
          const a = await pageOn(head, opts); const readAt = Math.max(Number(cur.newestAt || 0), Number(cur.walk?.topAt || 0)); const stale = a.length > 0 && readAt > 0 && Number(a[0].blockTime || 0) > 0 && Number(a[0].blockTime) < readAt;
          let b = null; if (!a.length) { b = await pageOn(fbl, opts); crossTried = true; } else if (crossDue || stale) { crossTried = true; try { b = await pageOn(fbl, opts, 2); } catch (e) { st.lastError = `cross-check on ${fbl.host}: ${String(e?.message || e).slice(0, 80)}`; } } /* the cross-check is a second opinion: when it cannot be had, the scan lane's list stands */
          if (b && b.length && (!a.length || (!a.some(x => x.signature === b[0].signature) && newerRow(b[0], a[0])))) { if (a.length && nowS() - Number(b[0].blockTime || nowS()) > 90) scanBehind = { scanAt: Number(a[0].blockTime || 0), chainAt: Number(b[0].blockTime || 0) }; return b.slice(0, want); } /* the fallback lane is further along: its list is the head (a row that landed within the last 90 s is a race between two nodes, not a node that is behind) */
          if (a.length && !stale) scanLevel = true;
          if (!a.length || a.length >= want) return a.slice(0, want);
          const more = await pageOn(fbl, { ...opts, before: a[a.length - 1].signature }); return (more && more.lost ? a : a.concat(more)).slice(0, want); /* a short list from the scan node is where its history ends, not the wallet's: the fallback fills it up from that row */
        }
        const lanesFor = both ? [head, fbl] : [head]; let lost = 0; let rows = [];
        for (const lane of lanesFor) { const from = rows.length ? { ...opts, before: rows[rows.length - 1].signature } : opts; const r = await pageOn(lane, from); if (r && r.lost) { lost++; continue; } rows = rows.concat(r); if (rows.length >= want || !both) break; } /* a short page from the scan node is where its history ends, not the wallet's: the fallback fills it up from that row */
        const out = rows.slice(0, want);
        if (!rows.length && lost === lanesFor.length) { st.lastError = 'a cursor no lane knows, restarting that slice'; out.lost = true; if (opts.before && opts.before === cur.oldest) { cur.oldest = ''; cur.oldestAt = 0; } }
        return out;
      };
      // The head walk runs whenever the account has been walked before, whatever its cursors say (see walkHead). The sweep follows when one
      // is due and the head walk got down to the record: it reads only what is missing or unread, the cheap way to find holes without a reset.
      const known = Boolean(cur.newest || cur.oldest || cur.done || cur.floorAt || cur.walk);
      if (known) {
        const w = await walkHead({ page, ls: rl, mine, st, cur, log, t0, budgetMs, full }); added += w.added; pages += w.pages;
        if (w.complete && sweepDue(cur)) { const sw = await walkSweep({ page, ls: rl, mine, st, cur, log, t0, budgetMs, full }); added += sw.added; pages += sw.pages; if (sw.complete) cur.sweptAt = nowS(); }
      } /* nothing on record yet: the backfill below reads it all, the first sweep comes after */
      // backfill towards `since`
      while (!cur.done && (full || Date.now() - t0 < budgetMs)) {
        const rows = await page(cur.oldest ? { before: cur.oldest } : { fill: true }); if (rows.lost) break; /* the place it had reached is unknown to every lane: it restarts from the head on the next pass */ if (!rows.length) { cur.done = true; break; } if (!cur.newest) { cur.newest = rows[0].signature; cur.newestAt = Number(rows[0].blockTime || 0); }
        const r = await ingest(rl, rows, mine, st, log); added += r.n; pages++; const last = rows[rows.length - 1]; cur.oldest = last.signature; if (r.oldestAt) cur.oldestAt = r.oldestAt;
        if (r.oldestAt && r.oldestAt < EW.since) cur.done = true; /* a short page is not the end: only an empty page, or a page that reaches back past `since` */
        save(); if (full) log(`[emberwallet] ${Object.values(st.entries).filter(e => e && !e.skip).length} transactions on record · reached ${cur.oldestAt ? new Date(cur.oldestAt * 1000).toISOString().slice(0, 16).replace('T', ' ') : '?'} UTC${st.rests ? ` · ${st.rests} rate-limit rest(s)` : ''}`);
      }
    }
    { const stamps = accounts.map(a => st.cursor[a]).filter(c => c && (c.newest || c.oldest)).map(c => Number(c.sweptAt || 0)); if (stamps.length && Math.min(...stamps) > 0) st.sweptAt = Math.min(...stamps); } /* the oldest sweep among the accounts that have a history */
    if (crossTried) st.crossAt = nowS();
    if (scanBehind) { if (!st.scanBehindAt) { st.scanBehindAt = nowS(); log(`[emberwallet] the scan node ${head.host} is behind the chain: its newest transaction for the wallet is from ${stamp(scanBehind.scanAt)} UTC, ${fbl.host} lists one from ${stamp(scanBehind.chainAt)} UTC. The head of the history is read from ${fbl.host} until it catches up`); } }
    else if (scanLevel && st.scanBehindAt) { delete st.scanBehindAt; log(`[emberwallet] the scan node ${head.host} lists the head of the history again`); }
    let bal = 0, balOk = accounts.length > 0; for (const acc of accounts) { try { const b = await pool.getTokenAccountBalance(new PublicKey(acc), 'confirmed'); bal += Number(b.value.uiAmount || 0); } catch { balOk = false; } } st.balance = bal; st.updatedAt = Math.floor(Date.now() / 1000);
    /* THE BALANCE WATCH. The balance comes from the keeper's own nodes, the record from the scan's. When the balance had moved before this pass began
       and, after it, the newest transaction any scan node has listed is still more than EMBER_WALLET_BEHIND_MIN older than that move, something
       the wallet did is not on record, whatever the reason: the days from there on are marked as not whole, and the next passes cross-check.
       Every pass of the frozen scan (see walkHead) ended in success; this is what would have said so on the first day. */
    { const listed = newestListed(st); const was = Number(st.behindFrom || 0); const isBehind = EW.behindMin > 0 && movedBefore > 0 && listed > 0 && movedBefore - listed > EW.behindMin * 60;
      if (isBehind) { st.behindFrom = listed; st.lastError ||= `the balance moved at ${stamp(movedBefore)} UTC and no scan node lists a transaction after ${stamp(listed)} UTC`; if (!was) log(`[emberwallet] the wallet's $EMBER balance moved at ${stamp(movedBefore)} UTC and no scan node lists a transaction after ${stamp(listed)} UTC: the record is behind, the days from there on are marked as not whole`); }
      else if (was) { delete st.behindFrom; log('[emberwallet] the record has caught up with the balance'); }
      if (balOk) { if (st.balanceSeen !== undefined && Math.abs(bal - Number(st.balanceSeen)) > 1e-6) st.movedAt = nowS(); st.balanceSeen = bal; } }
    const stt = status(); if (added || pages) log(`[emberwallet] ${added} transaction(s) read for ${EW.wallet.slice(0, 6)}… · ${stt.txs} on record${stt.catchingUpFrom ? ` · ${stt.behindFrom ? 'behind since' : 'catching up from'} ${stamp(stt.catchingUpFrom)} UTC` : ''}${stt.complete ? ' · complete' : ` · still scanning back (reached ${stt.reachedAt ? new Date(stt.reachedAt * 1000).toISOString().slice(0, 10) : '?'})`}`);
  } catch (e) { st.lastError = String(e?.message || e).slice(0, 160); log(`[emberwallet] ${st.lastError}`); }
  save(); return status();
}
export function status() { const st = load(); const accs = st.accounts || []; const reachedRaw = Math.min(...accs.map(a => st.cursor[a]?.oldestAt || 0).filter(Boolean)); const reachedAt = Number.isFinite(reachedRaw) ? reachedRaw : 0; const done = accs.length > 0 && accs.every(a => st.cursor[a]?.done); const all = Object.values(st.entries); const complete = done && reachedAt > 0 && reachedAt <= st.since; /* ui.137: an unknown reach (0) was read as complete; it is not */ const behindFrom = Number(st.behindFrom || 0); const floors = accs.map(a => Number(st.cursor[a]?.floorAt || 0)).concat(behindFrom).filter(Boolean); const catchingUpFrom = floors.length ? Math.min(...floors) : 0; /* a head walk that has not reached the record yet, or a balance that moved with nothing listed for it: the days from here on are not whole */ return { newestAt: newestOnRecord(st), catchingUpFrom, behindFrom, scanBehindAt: Number(st.scanBehindAt || 0), wallet: st.wallet, mint: st.mint, since: st.since, sinceDay: dayOf(st.since), lanes: st.lanes || [], fallback: st.fallback || '', txs: all.filter(e => e && !e.skip).length, unread: all.filter(isUnread).length, unreadable: all.filter(e => e?.skip === 'unreadable').length, complete, reachedAt, balance: st.balance || 0, updatedAt: st.updatedAt || 0, lastRunAt: st.lastRunAt || 0, lastError: st.lastError || '' }; }

/** The day's price of a token: the median USD price the fee ledger recorded for that pair that day, else the nearest day, else Jupiter now. Pure over rows. */
export function priceOracle(rows, nowPrices = new Map()) {
  const byDayMint = new Map(); for (const r of rows) { if (r.kind !== 'claim' || !(Number(r.quoteUsd) > 0) || !r.at) continue; const k = `${dayOf(r.at)}|${r.quoteMint}`; (byDayMint.get(k) || byDayMint.set(k, []).get(k)).push(Number(r.quoteUsd)); }
  const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }; const table = new Map(); for (const [k, v] of byDayMint) table.set(k, med(v));
  const days = new Map(); for (const k of table.keys()) { const [d, m] = k.split('|'); (days.get(m) || days.set(m, []).get(m)).push(d); }
  return (mint, day) => { const hit = table.get(`${day}|${mint}`); if (hit) return { usd: hit, source: 'ledger' }; const ds = days.get(mint); if (ds?.length) { const near = ds.reduce((a, d) => (Math.abs(Date.parse(d) - Date.parse(day)) < Math.abs(Date.parse(a) - Date.parse(day)) ? d : a)); return { usd: table.get(`${near}|${mint}`), source: `ledger ${near}` }; } const now = nowPrices.get(mint); return now ? { usd: now, source: 'now' } : { usd: 0, source: 'none' }; };
}
/** The day table. Pure over the stored entries; `price(mint, day)` gives the dollars of what was spent. */
export function foldDays(entries, price = () => ({ usd: 0 }), since = EW.since) {
  const days = new Map(); const D = d => { let x = days.get(d); if (!x) { x = { day: d, bought: 0, boughtUsd: 0, buys: 0, burned: 0, burns: 0, paid: 0, paidTxs: 0, paidTo: 0, received: 0, sold: 0, txs: 0, spent: {}, priceSources: {} }; days.set(d, x); } return x; };
  for (const e of Object.values(entries)) { if (!e || e.skip || !e.at || e.at < since) continue; const x = D(dayOf(e.at)); x.txs++;
    if (e.bought) { x.bought += e.bought; x.buys++; for (const sp of (e.spentAll?.length ? e.spentAll : e.spent ? [e.spent] : [])) { const p = price(sp.mint, x.day); x.boughtUsd += sp.amount * (p.usd || 0); x.spent[sp.mint] = (x.spent[sp.mint] || 0) + sp.amount; x.priceSources[p.source] = (x.priceSources[p.source] || 0) + 1; } }
    if (e.burned) { x.burned += e.burned; x.burns++; } if (e.paid) { x.paid += e.paid; x.paidTxs++; x.paidTo += e.paidTo || 0; } if (e.received) x.received += e.received; if (e.sold) x.sold += e.sold; }
  const rows = [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1)); for (const x of rows) for (const k of ['bought', 'boughtUsd', 'burned', 'paid', 'received', 'sold']) x[k] = Math.round(x[k] * 100) / 100;
  const totals = rows.reduce((t, x) => { for (const k of ['bought', 'boughtUsd', 'buys', 'burned', 'burns', 'paid', 'paidTxs', 'paidTo', 'received', 'sold', 'txs']) t[k] += x[k]; return t; }, { bought: 0, boughtUsd: 0, buys: 0, burned: 0, burns: 0, paid: 0, paidTxs: 0, paidTo: 0, received: 0, sold: 0, txs: 0 });
  for (const k of ['bought', 'boughtUsd', 'burned', 'paid', 'received', 'sold']) totals[k] = Math.round(totals[k] * 100) / 100; return { days: rows, totals };
}
/** The public view: status, the day table and totals since `since`. Prices from the fee ledger, Jupiter for a mint the ledger never priced. */
let viewCache = { at: 0, v: null };
/** The last computed view, for the synchronous history fold (the keeper and the route refresh it). */
export function cachedView() { return viewCache.v; }
export async function emberWalletView({ nowPrices = null } = {}) {
  const st = load(); let rows = []; try { const L = await import('./ledger.mjs'); rows = L.listPayoutsAll(); } catch {}
  let np = nowPrices; if (!np) { np = new Map(); const mints = new Set(); for (const e of Object.values(st.entries)) { if (e?.spent?.mint) mints.add(e.spent.mint); for (const sp of e?.spentAll || []) mints.add(sp.mint); } for (const m of mints) { try { np.set(m, await jupiterUsdPrice(m)); } catch {} } }
  const price = priceOracle(rows, np); const v = foldDays(st.entries, price, st.since); const stt = status();
  // ui.137: the newest transactions with $EMBER movement, for the live strip on /meteora (what was paid, priced the same way as the day table)
  const recent = Object.entries(st.entries).filter(([, e]) => e && !e.skip && e.at >= st.since && (e.bought || e.burned || e.paid || e.received || e.sold)).sort((a, b) => b[1].at - a[1].at).slice(0, 40).map(([sig, e]) => ({ sig, at: e.at, bought: e.bought || 0, burned: e.burned || 0, paid: e.paid || 0, paidTo: e.paidTo || 0, received: e.received || 0, sold: e.sold || 0, spent: (e.spentAll?.length ? e.spentAll : e.spent ? [e.spent] : []).map(x => ({ mint: x.mint, amount: x.amount, usd: x.amount * (price(x.mint, dayOf(e.at)).usd || 0) })) }));
  // ui.127: a day the backfill has not walked through yet is partial (the scan runs newest first, so a day is whole once `reachedAt` is before its start); today is always open
  const today = dayOf(Math.floor(Date.now() / 1000)); for (const d of v.days) { const start = Math.floor(Date.parse(d.day + 'T00:00:00Z') / 1000); d.partial = (!stt.complete && stt.reachedAt > start) || (stt.catchingUpFrom > 0 && start + 86_400 > stt.catchingUpFrom); d.open = d.day === today; }
  const out = { ...stt, ...v, recent }; viewCache = { at: Date.now(), v: out }; return out;
}
let liveTimer = null;
/** ui.137: the live pass. Every EMBER_WALLET_LIVE_MS the newest signatures of the wallet are read (one request when nothing is new) and the view is
 *  recomputed when something landed (or once a minute), so the day table, the totals and the recent list on /meteora follow the wallet within
 *  seconds, keeper tick or not. Returns the stop function. */
export function startEmberWalletLive({ everyMs = EW.liveMs, log = () => {} } = {}) {
  if (liveTimer || !(everyMs > 0)) return () => {};
  let busy = false;
  const tick = async () => { if (busy) return; busy = true; try { const before = status().txs; const s = await refreshEmberWallet({ log, budgetMs: Math.min(15_000, everyMs) }); if (s.txs !== before || !viewCache.v || Date.now() - viewCache.at > 60_000) await emberWalletView(); } catch (e) { log(`[emberwallet] live: ${String(e?.message || e).slice(0, 100)}`); } finally { busy = false; } };
  liveTimer = setInterval(tick, everyMs); setTimeout(tick, 3000); return () => { clearInterval(liveTimer); liveTimer = null; };
}
