// ui.257 · THE TOLL: a transfer fee on the coin itself (Token-2022 TransferFeeConfig, written by Meteora's create_config2 at launch, program 0.2.2).
// Every transfer of the coin, anywhere (its curve, its DAMM v2 pool, Jupiter, Raydium, a wallet send), withholds the toll in the coin inside
// the receiving token account. The toll belongs to the partner (Ember), so the keeper can collect it: harvest the withheld amounts to the mint
// (permissionless), withdraw them from the mint to the platform's account (the withheld authority), and route what came in by the coin's module:
//   tollgate   → burn it: the supply shrinks on every transfer, on every venue, forever
//   reflection → pay it to the holders, pro-rata by balance, in the coin (the transfers pay the toll again; the next round collects it)
//   turnstile  → one holder takes the whole pot, drawn like the SuperLotto (tickets = floor(sqrt(balance)) + 1) from a finalized blockhash
// The module's pool-fee side (the creator share of the trading fee, in the pair token) is routed by modes.mjs as the module's twin: burn,
// holders, lotto. This file only moves the coin the toll withheld. Rounds run every 15 minutes on the wall-clock grid, like every module.
// State lives in the mode state under `${pool}#toll`; the ledger gets a row per round; the feed gets an event.
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createHarvestWithheldTokensToMintInstruction, createWithdrawWithheldTokensFromMintInstruction, createBurnCheckedInstruction, createTransferCheckedInstruction, getMint, getTransferFeeConfig, unpackAccount, getTransferFeeAmount, getAccount } from '@solana/spl-token';
import { solanaConnection, platformKeypair, jupiterUsdPrice, SOLANA_ECON } from './dbc.mjs';
import { heliusEndpoint, rpcEndpoints, rpcRaw } from './rpc.mjs'; /* 🛣️ ui.282 */
import { send, holdersOf, drawWinners, readModeState, writeModeState } from './modes.mjs';
import { recordPayout, recordWalletPayouts } from './ledger.mjs';
import { payable } from './authorities.mjs';
import { emit } from './events.mjs';

export const TOLL = {
  intervalMin: Number(process.env.SOLANA_TOLL_MINUTES || 15),
  harvestPerTx: 28,                               // token accounts per harvest transaction (each is one account key; 28 keeps the packet well under 1232 bytes)
  maxAccounts: Number(process.env.SOLANA_TOLL_MAX_ACCOUNTS || 4000), // the most withheld-bearing accounts one round harvests (largest first)
  minUsd: { burn: 0, holders: Number(process.env.SOLANA_TOLL_HOLDERS_MIN_USD || 5), lotto: Number(process.env.SOLANA_TOLL_LOTTO_MIN_USD || 5) }, // the pot waits below this
  maxRecipients: Number(process.env.SOLANA_TOLL_MAX_RECIPIENTS || 2000),
};
/** Which route a toll module's toll takes. Pure. */
export const TOLL_ROUTES = { tollgate: 'burn', reflection: 'holders', turnstile: 'lotto' };
export const isTollMode = mode => Object.prototype.hasOwnProperty.call(TOLL_ROUTES, String(mode || ''));
/** The route a coin's toll takes: its toll module's, or burn for a toll coin moved off the family by an admin override (the toll lives in the mint, so it is still withheld; burning it favours nobody). Pure. */
export const tollRouteOf = l => Number(l?.toll?.bps) > 0 ? (l.mode === 'friends' ? (l.friendsToll === 'burn' ? 'burn' : 'holders') /* 👾 ui.314: the creator's dial */ : TOLL_ROUTES[l.mode] || 'burn') : null;
/** The pool-fee twin of a toll module (what modes.mjs runs for the creator share, in the pair token). Pure. */
export const TOLL_TWIN = { tollgate: 'burn', reflection: 'holders', turnstile: 'lotto', friends: 'holders' };
const BASE_DEC = Number(SOLANA_ECON?.baseDecimals ?? 6);
const key = pool => `${pool}#toll`;
/** The toll state of a coin, as the page reads it. Pure over the mode state. */
export function tollStateOf(pool, state = readModeState()) { const s = state[key(pool)] || {}; return { harvestedRaw: s.harvestedRaw || '0', burnedRaw: s.burnedRaw || '0', paidRaw: s.paidRaw || '0', rounds: Number(s.rounds || 0), lastRunAt: Number(s.lastRunAt || 0), lastRaw: s.lastRaw || '0', lastRecipients: Number(s.lastRecipients || 0), lastWinner: s.lastWinner || '', lastSignature: s.lastSignature || '', lastError: s.lastError || '', lastErrorAt: Number(s.lastErrorAt || 0), pendingRaw: s.pendingRaw || '0' }; }

const hostOf = url => { try { return new URL(url).hostname; } catch { return String(url); } }; const clip = e => String(e?.message || e).slice(0, 140);
/** 🛣️ ui.282: every token account of the mint (raw bytes), by whichever source answers. Some providers answer getProgramAccounts on the token programs with
 *  "Method disabled" (the public RPC, most shared plans), so the scan is no longer one call on the primary: Helius DAS getTokenAccounts first (exact, paginated,
 *  zero balances included since a sold-out account still holds its withheld toll; the addresses, then the bytes 100 at a time), then getProgramAccounts on
 *  every endpoint of the pool, and last getTokenLargestAccounts (the 20 biggest accounts: the pool vaults and the top holders, where most of the toll sits),
 *  flagged `partial`. Throws with every reason when nothing answers. The sources are injectable for the suite. */
export async function tokenAccountsOfMint(conn, mint, { das = heliusEndpoint(), dasFetch = (endpoint, body) => rpcRaw(body, { endpoint }), endpoints = () => rpcEndpoints().map(e => e.url), maxPages = 60 } = {}) {
  const mintPk = new PublicKey(mint); const errors = [];
  const bytesOf = async addresses => { const out = []; for (let i = 0; i < addresses.length; i += 100) { const chunk = addresses.slice(i, i + 100); const infos = await conn.getMultipleAccountsInfo(chunk, 'confirmed'); infos.forEach((info, k) => { if (info) out.push({ pubkey: chunk[k], account: info }); }); } return out; };
  if (das) { try { const addrs = []; let cursor; for (let page = 0; page < maxPages; page++) { const body = { jsonrpc: '2.0', id: 'toll', method: 'getTokenAccounts', params: { mint: mintPk.toBase58(), limit: 1000, options: { showZeroBalance: true }, ...(cursor ? { cursor } : {}) } }; const r = JSON.parse((await dasFetch(das, body)).text); if (r?.error || !r?.result?.token_accounts) throw new Error(r?.error?.message || 'no DAS result'); for (const a of r.result.token_accounts) addrs.push(new PublicKey(a.address)); cursor = r.result.cursor; if (!cursor || r.result.token_accounts.length < 1000) break; } return { accounts: await bytesOf(addrs), source: 'das', partial: false, errors }; } catch (e) { errors.push(`DAS: ${clip(e)}`); } }
  const urls = [...new Set([conn.rpcEndpoint, ...endpoints()])].filter(Boolean);
  for (const url of urls) { try { const c = url === conn.rpcEndpoint ? conn : new Connection(url, 'confirmed'); const accounts = await c.getProgramAccounts(TOKEN_2022_PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: mintPk.toBase58() } }], commitment: 'confirmed' }); return { accounts, source: hostOf(url), partial: false, errors }; } catch (e) { errors.push(`${hostOf(url)}: ${clip(e)}`); } }
  try { const largest = await conn.getTokenLargestAccounts(mintPk, 'confirmed'); return { accounts: await bytesOf(largest.value.map(a => a.address)), source: 'largest', partial: true, errors }; } catch (e) { errors.push(`largest: ${clip(e)}`); }
  throw new Error(`cannot list the token accounts of ${mintPk.toBase58().slice(0, 6)}…: no DAS endpoint in the pool and no RPC allows a token-program scan · ${errors.join(' · ')}`);
}
/** Every token account of the mint that holds withheld toll, largest first: the raw bytes carry the TransferFeeAmount extension. RPC. */
export async function withheldAccounts(conn, mint, { limit = TOLL.maxAccounts, sources = {} } = {}) {
  const { accounts, source, partial, errors } = await tokenAccountsOfMint(conn, mint, sources);
  const out = [];
  for (const a of accounts) { try { const acc = unpackAccount(a.pubkey, a.account, TOKEN_2022_PROGRAM_ID); const fee = getTransferFeeAmount(acc); const w = BigInt(fee?.withheldAmount ?? 0n); if (w > 0n) out.push({ address: a.pubkey.toBase58(), withheld: w }); } catch {} }
  out.sort((x, y) => (y.withheld > x.withheld ? 1 : y.withheld < x.withheld ? -1 : 0));
  return { accounts: out.slice(0, limit), scanned: accounts.length, total: out.reduce((s, x) => s + x.withheld, 0n), truncated: out.length > limit, source, partial, errors };
}
/** What the toll can collect right now: the withheld amounts on accounts plus what earlier harvests parked on the mint. RPC. */
export async function tollDue(conn, mint) {
  const m = await getMint(conn, new PublicKey(mint), 'confirmed', TOKEN_2022_PROGRAM_ID); const cfg = getTransferFeeConfig(m);
  const onMint = BigInt(cfg?.withheldAmount ?? 0n); const bps = Number(cfg?.newerTransferFee?.transferFeeBasisPoints ?? cfg?.olderTransferFee?.transferFeeBasisPoints ?? 0);
  const { accounts, total, scanned, truncated, source, partial } = await withheldAccounts(conn, mint);
  return { bps, onMintRaw: onMint, onAccountsRaw: total, totalRaw: onMint + total, accounts, scanned, truncated, source, partial, authority: cfg?.withdrawWithheldAuthority?.toBase58?.() || '' };
}
/** Harvest the withheld toll to the mint (permissionless, chunked) and withdraw it from the mint to the signer's account (the withheld authority).
 *  Returns the raw amount that landed in the account (measured, never assumed) and the signatures. */
export async function harvestToll(l, { signer = platformKeypair(), dry = false, log = () => {}, due = null } = {}) {
  const conn = solanaConnection(); const mint = new PublicKey(l.mint); const d = due || await tollDue(conn, l.mint);
  if (d.totalRaw <= 0n) return { harvestedRaw: 0n, signatures: [], due: d };
  if (d.authority && d.authority !== signer.publicKey.toBase58()) throw new Error(`the toll's withheld authority is ${d.authority.slice(0, 8)}…, not this wallet: the keeper cannot withdraw it`);
  const ata = getAssociatedTokenAddressSync(mint, signer.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const before = await getAccount(conn, ata, 'confirmed', TOKEN_2022_PROGRAM_ID).then(a => a.amount).catch(() => 0n);
  if (dry) { log(`  ${l.symbol} · toll: (dry) would harvest ${Number(d.totalRaw) / 10 ** BASE_DEC} ${l.symbol} from ${d.accounts.length} account(s) via ${d.source}${d.partial ? ' (the 20 largest only)' : ''}${d.onMintRaw > 0n ? ` (+${Number(d.onMintRaw) / 10 ** BASE_DEC} on the mint)` : ''}`); return { harvestedRaw: d.totalRaw, signatures: [], due: d, dry: true }; }
  const signatures = [];
  for (let i = 0; i < d.accounts.length; i += TOLL.harvestPerTx) {
    const chunk = d.accounts.slice(i, i + TOLL.harvestPerTx); const tx = new Transaction().add(createHarvestWithheldTokensToMintInstruction(mint, chunk.map(a => new PublicKey(a.address)), TOKEN_2022_PROGRAM_ID));
    try { signatures.push(await send(tx, [signer])); } catch (e) { log(`  ${l.symbol} · toll: harvest chunk ${i / TOLL.harvestPerTx + 1} failed · ${String(e?.message || e).slice(0, 100)}`); }
  }
  const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(signer.publicKey, ata, signer.publicKey, mint, TOKEN_2022_PROGRAM_ID), createWithdrawWithheldTokensFromMintInstruction(mint, ata, signer.publicKey, [], TOKEN_2022_PROGRAM_ID));
  signatures.push(await send(tx, [signer]));
  const after = await getAccount(conn, ata, 'confirmed', TOKEN_2022_PROGRAM_ID).then(a => a.amount).catch(() => before);
  return { harvestedRaw: after > before ? after - before : 0n, signatures, due: d };
}
/** Pay the coin itself to many holders (Token-2022 transfers, 6 per transaction). A holder has an account for the coin by definition; one that
 *  holds through something other than its associated account is paid to that account only if it exists, otherwise carried. */
export async function payBase(l, recipients, signer, { log = () => {} } = {}) {
  const conn = solanaConnection(); const mint = new PublicKey(l.mint); const from = getAssociatedTokenAddressSync(mint, signer.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const { isBlocked } = await import('./blacklist.mjs'); const me = signer.publicKey.toBase58(); const paid = [], carried = [];
  const rows = recipients.filter(r => r.raw > 0n && r.owner !== me && payable(r.owner) && !isBlocked(r.owner));
  const atas = rows.map(r => getAssociatedTokenAddressSync(mint, new PublicKey(r.owner), true, TOKEN_2022_PROGRAM_ID)); const infos = []; for (let i = 0; i < atas.length; i += 100) infos.push(...await conn.getMultipleAccountsInfo(atas.slice(i, i + 100)));
  const valid = []; rows.forEach((r, i) => { if (!infos[i]) { carried.push({ ...r, reason: 'no-token-account' }); return; } valid.push({ ...r, ata: atas[i] }); });
  for (let i = 0; i < valid.length; i += 6) {
    const chunk = valid.slice(i, i + 6); const tx = new Transaction(); for (const r of chunk) tx.add(createTransferCheckedInstruction(from, mint, r.ata, signer.publicKey, r.raw, BASE_DEC, [], TOKEN_2022_PROGRAM_ID));
    try { const sig = await send(tx, [signer]); for (const r of chunk) paid.push({ ...r, signature: sig }); } catch (e) { const why = String(e?.message || e).slice(0, 100); for (const r of chunk) carried.push({ ...r, reason: `send-failed: ${why}` }); log(`  ${l.symbol} · toll: a payout chunk failed · ${why}`); }
  }
  return { paid, carried };
}
const slotOf = (ts, intervalS) => Math.floor(ts / intervalS);
/** One toll round for one coin: due on the 15-minute grid, harvest what every account withheld, route it. Never throws into the keeper: the result carries the error. */
export async function tollTick(l, { dry = false, log = () => {}, kick = false } = {}) {
  const route = tollRouteOf(l); if (!route) return { action: 'not-a-toll-coin' };
  const now = Math.floor(Date.now() / 1000); const intervalS = Math.max(60, TOLL.intervalMin * 60); const state = readModeState(); const k = key(l.pool); const ps = state[k] || {};
  const save = patch => { if (dry) return; const st = readModeState(); st[k] = { ...(st[k] || {}), ...patch }; writeModeState(st); };
  if (!kick && slotOf(now, intervalS) === slotOf(Number(ps.lastRunAt || 0), intervalS)) return { action: 'waiting-interval', nextRunAt: (slotOf(now, intervalS) + 1) * intervalS };
  const conn = solanaConnection(); const signer = platformKeypair();
  try {
    const due = await tollDue(conn, l.mint); const priceUsd = await jupiterUsdPrice(l.mint).catch(() => 0);
    if (due.partial) log(`  ${l.symbol} · toll: no DAS endpoint in the RPC pool and no RPC allows a token-program scan: harvesting the 20 largest accounts only (the pool vaults and the top holders); add a Helius URL to SOLANA_RPC_URLS for every account`); /* 🛣️ ui.282 */
    const pendingRaw = BigInt(ps.pendingRaw || '0'); /* a pot a previous round harvested but could not route (below the floor, a failed payout) waits in the platform account */
    const potRaw = due.totalRaw + pendingRaw; const potUsd = Number(potRaw) / 10 ** BASE_DEC * (priceUsd || 0);
    if (potRaw <= 0n) { save({ lastRunAt: now }); return { action: 'nothing', nextRunAt: (slotOf(now, intervalS) + 1) * intervalS }; }
    if (potUsd < TOLL.minUsd[route] && !kick) { save({ lastRunAt: now, pendingRaw: pendingRaw.toString(), dueRaw: due.totalRaw.toString() }); return { action: 'below-minimum', potUsd, nextRunAt: (slotOf(now, intervalS) + 1) * intervalS }; }
    const h = await harvestToll(l, { signer, dry, log, due }); const raw = h.harvestedRaw + pendingRaw; if (raw <= 0n) { save({ lastRunAt: now }); return { action: 'nothing-harvested', signatures: h.signatures }; }
    if (dry) return { action: `would-${route}`, raw: raw.toString(), potUsd, accounts: due.accounts.length };
    const ui = Number(raw) / 10 ** BASE_DEC; const base = { mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: l.quoteDecimals, quoteUsd: 0, toll: true, tollBps: Number(l.toll.bps), baseUsd: priceUsd };
    const exclude = new Set([signer.publicKey.toBase58(), l.creatorWallet, l.pool, l.dammPool].filter(Boolean));
    let out;
    if (route === 'burn') {
      const ata = getAssociatedTokenAddressSync(new PublicKey(l.mint), signer.publicKey, false, TOKEN_2022_PROGRAM_ID);
      const sig = await send(new Transaction().add(createBurnCheckedInstruction(ata, new PublicKey(l.mint), signer.publicKey, raw, BASE_DEC, [], TOKEN_2022_PROGRAM_ID)), [signer]);
      recordPayout({ ...base, kind: 'burn', amount: 0, burned: ui, claimed: 0, signature: sig, at: now, note: `toll ${l.toll.bps / 100}%: ${ui.toLocaleString()} ${l.symbol} withheld on every transfer, burned` });
      save({ pendingRaw: '0', lastRunAt: now, rounds: Number(ps.rounds || 0) + 1, harvestedRaw: (BigInt(ps.harvestedRaw || '0') + h.harvestedRaw).toString(), burnedRaw: (BigInt(ps.burnedRaw || '0') + raw).toString(), lastRaw: raw.toString(), lastSignature: sig, lastError: '', dueRaw: '0' });
      emit({ kind: 'toll', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: ui * (priceUsd || 0), extra: { route, raw: raw.toString(), amount: ui, accounts: due.accounts.length } });
      out = { action: 'toll-burned', burned: raw.toString(), potUsd, signature: sig };
    } else {
      const holders = (await holdersOf(l.mint, exclude)).slice(0, TOLL.maxRecipients);
      if (!holders.length) { save({ pendingRaw: raw.toString(), lastRunAt: now, lastError: 'no holders to pay', lastErrorAt: now }); return { action: 'no-holders', potUsd }; }
      if (route === 'holders') {
        const total = holders.reduce((s, x) => s + x.amount, 0n); const recipients = holders.map(x => ({ owner: x.owner, raw: raw * x.amount / total })).filter(r => r.raw > 0n);
        const r = await payBase(l, recipients, signer, { log }); const paidRaw = r.paid.reduce((s, x) => s + x.raw, 0n); const carriedRaw = r.carried.reduce((s, x) => s + x.raw, 0n);
        recordPayout({ ...base, kind: 'holders', amount: 0, claimed: 0, recipients: r.paid.length, baseAmount: Number(paidRaw) / 10 ** BASE_DEC, signature: r.paid[0]?.signature || '', at: now, note: `toll ${l.toll.bps / 100}%: ${(Number(paidRaw) / 10 ** BASE_DEC).toLocaleString()} ${l.symbol} reflected to ${r.paid.length} holder(s)` });
        recordWalletPayouts(r.paid.map(x => ({ wallet: x.owner, amount: Number(x.raw) / 10 ** BASE_DEC, usd: Number(x.raw) / 10 ** BASE_DEC * (priceUsd || 0), unit: 'base', kind: 'holders', pool: l.pool, symbol: l.symbol, quoteTicker: l.symbol, signature: x.signature, at: now, note: 'toll reflection' })));
        save({ pendingRaw: carriedRaw.toString(), lastRunAt: now, rounds: Number(ps.rounds || 0) + 1, harvestedRaw: (BigInt(ps.harvestedRaw || '0') + h.harvestedRaw).toString(), paidRaw: (BigInt(ps.paidRaw || '0') + paidRaw).toString(), lastRaw: paidRaw.toString(), lastRecipients: r.paid.length, lastSignature: r.paid[0]?.signature || '', lastError: '', dueRaw: '0' });
        emit({ kind: 'toll', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(paidRaw) / 10 ** BASE_DEC * (priceUsd || 0), extra: { route, raw: paidRaw.toString(), amount: Number(paidRaw) / 10 ** BASE_DEC, recipients: r.paid.length } });
        out = { action: 'toll-reflected', paid: paidRaw.toString(), recipients: r.paid.length, carried: r.carried.length, potUsd };
      } else {
        const { blockhash } = await conn.getLatestBlockhash('finalized'); const round = Number(ps.rounds || 0) + 1; const draw = drawWinners(holders, { blockhash, pool: l.pool, round, n: 1, model: 'sqrt' }); const winner = draw.winners[0];
        const r = await payBase(l, [{ owner: winner.owner, raw }], signer, { log });
        if (!r.paid.length) { save({ pendingRaw: raw.toString(), lastRunAt: now, lastError: r.carried[0]?.reason || 'payout failed', lastErrorAt: now }); return { action: 'toll-lotto-failed', reason: r.carried[0]?.reason, potUsd }; }
        recordPayout({ ...base, kind: 'lotto', amount: 0, claimed: 0, recipients: 1, baseAmount: ui, winners: [{ wallet: winner.owner, amount: ui, tickets: winner.tickets }], signature: r.paid[0].signature, at: now, note: `toll ${l.toll.bps / 100}%: ${ui.toLocaleString()} ${l.symbol} to one holder, drawn from ${holders.length} (${draw.totalTickets ?? ''} tickets)` });
        recordWalletPayouts([{ wallet: winner.owner, amount: ui, usd: ui * (priceUsd || 0), unit: 'base', kind: 'lotto', pool: l.pool, symbol: l.symbol, quoteTicker: l.symbol, signature: r.paid[0].signature, at: now, note: 'turnstile' }]);
        save({ pendingRaw: '0', lastRunAt: now, rounds: round, harvestedRaw: (BigInt(ps.harvestedRaw || '0') + h.harvestedRaw).toString(), paidRaw: (BigInt(ps.paidRaw || '0') + raw).toString(), lastRaw: raw.toString(), lastRecipients: 1, lastWinner: winner.owner, lastSignature: r.paid[0].signature, lastError: '', dueRaw: '0' });
        emit({ kind: 'toll', pool: l.pool, mint: l.mint, symbol: l.symbol, wallet: winner.owner, usd: ui * (priceUsd || 0), extra: { route, raw: raw.toString(), amount: ui, winner: winner.owner, holders: holders.length } });
        out = { action: 'toll-won', winner: winner.owner, raw: raw.toString(), potUsd, signature: r.paid[0].signature };
      }
    }
    return out;
  } catch (e) {
    const msg = String(e?.message || e).slice(0, 160); save({ lastRunAt: now, lastError: msg, lastErrorAt: now }); log(`  ${l.symbol} · toll: ${msg}`); return { action: 'toll-error', error: msg };
  }
}
/** The toll block a coin's public view carries (pure over the state; the page reads it). */
export function tollView(l, state = readModeState()) {
  if (!(Number(l?.toll?.bps) > 0)) return null;
  const s = tollStateOf(l.pool, state); const intervalS = Math.max(60, TOLL.intervalMin * 60); const now = Math.floor(Date.now() / 1000); const slot = Math.floor(now / intervalS);
  return { bps: Number(l.toll.bps), route: tollRouteOf(l), twin: TOLL_TWIN[l.mode] || null, intervalMin: TOLL.intervalMin, nextRunAt: !s.lastRunAt || Math.floor(s.lastRunAt / intervalS) === slot ? (slot + 1) * intervalS : now, harvested: Number(s.harvestedRaw) / 10 ** BASE_DEC, burned: Number(s.burnedRaw) / 10 ** BASE_DEC, paid: Number(s.paidRaw) / 10 ** BASE_DEC, pending: Number(s.pendingRaw) / 10 ** BASE_DEC, rounds: s.rounds, lastRunAt: s.lastRunAt, last: Number(s.lastRaw) / 10 ** BASE_DEC, lastRecipients: s.lastRecipients, lastWinner: s.lastWinner, lastSignature: s.lastSignature, lastError: s.lastError };
}
