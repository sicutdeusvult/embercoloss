// Self-repair. Nothing in normal operation should need an operator. Whatever a money path could not finish, or could not CONFIRM, is settled here by the keeper,
// every tick, against the chain:
//   1. lot counts      a live position with none gets it from Ember's own books, when the venue holds at least that much
//   2. unconfirmed     a swap that was sent but never confirmed is looked up on-chain: landed -> booked from what the chain says arrived · failed on-chain or
//                      provably never landed -> put back to be retried · anything less certain -> left alone, checked again next tick
//   3. owed            money whose swap was never sent is retried now, not "with the next harvest"
//   4. unbooked        a Conviction withdrawal whose proceeds were never booked (1.34.3, X0X) is traced to its swap and credited
// Rules that make this safe to run unattended: every DECISION is a pure function (tested), every credit is keyed by the swap's signature (it cannot be booked twice),
// "not found" only ever means "never landed" when the SAME node could show a transaction known to have landed (many RPC plans keep no history and answer null for
// everything), and the work per tick is bounded.
import { Connection, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { rpcEndpoints } from './rpc.mjs';
import { readModeState, writeModeState, walletDelta, signaturesInWindow, routeHarvest, settleUnwindUsdc } from './modes.mjs';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** A transaction can only land while its blockhash is valid (about 90 seconds). Wait far longer than that before calling it dead. */
export const NEVER_LANDS_AFTER_S = 900;
export const historyUrls = () => [...new Set([process.env.SOLANA_HISTORY_RPC_URL, ...rpcEndpoints().map(e => e.url), 'https://api.mainnet-beta.solana.com'].map(u => String(u || '').trim()).filter(u => /^https?:\/\//i.test(u)))];

/** What to do with a swap that was sent but not confirmed. `found` = { tx } | { missing: true, proven: boolean }. Pure. */
export function decideStuck(item, found, now) {
  if (found?.tx) return found.tx.meta?.err ? { action: 'retry', why: 'it failed on-chain, so nothing moved' } : { action: 'book' };
  if (found?.missing && found.proven && now - Number(item?.at || 0) > NEVER_LANDS_AFTER_S) return { action: 'retry', why: 'it never landed: the node shows the withdrawal from the same moment but not this swap' };
  return { action: 'wait' };
}
/** Lot counts for live positions that have none. `rows` = every Ember coin on one market: { pool, lots (by the books), known }. Filled only when the venue holds AT LEAST
 *  what the books say in total: a reduce-only order for a coin's own lots can then never close more than exists. If the venue holds LESS, something is wrong
 *  (a liquidation the books missed) and nothing is filled. Pure. */
export function decideLots(rows, venueLots) {
  const total = rows.reduce((n, r) => n + BigInt(r.lots), 0n); const tol = total / 100n > 2n ? total / 100n : 2n; const have = BigInt(venueLots);
  if (have + tol < total) return { fill: [], why: `the venue holds ${have} lots but the books say ${total}` };
  return { fill: rows.filter(r => !r.known && BigInt(r.lots) > 0n).map(r => ({ pool: r.pool, lots: BigInt(r.lots) })) };
}
/** What a confirmed swap paid the platform wallet, or null when the transaction is not a USDC -> pair-token swap by that wallet. Pure. */
export function swapReceipt(tx, wallet, pairMint) { const spent = walletDelta(tx, wallet, USDC); const got = walletDelta(tx, wallet, pairMint); return spent !== null && spent < 0n && got !== null && got > 0n ? { spentRaw: -spent, receivedRaw: got } : null; }

const TXOPT = { maxSupportedTransactionVersion: 255, commitment: 'confirmed' };
async function lookup(sig, control, { urls, connect }) {
  let proven = false; for (const url of urls) { const c = connect(url); try { const tx = await c.getTransaction(sig, TXOPT); if (tx) return { tx }; } catch { continue; }
    if (control && !proven) { try { if (await c.getTransaction(control, TXOPT)) proven = true; } catch {} } }
  return { missing: true, proven };
}
/** The platform wallet's swap that followed a withdrawal: the transaction in the minutes after `at` that spent exactly `usdcRaw`. { sig, tx } | { none: true } (searched, nothing)
 *  | { unknown: true } (could not search far enough: says NOTHING about whether it happened). */
async function findSwap({ wallet, at, usdcRaw }, { urls, connect }) {
  const ata = getAssociatedTokenAddressSync(new PublicKey(USDC), new PublicKey(wallet)); let covered = false;
  for (const url of urls) { const c = connect(url); let infos = [], before, pages = 0; try { while (pages++ < 12) { const page = await c.getSignaturesForAddress(ata, { limit: 1000, before }); if (!page.length) break; infos.push(...page); before = page[page.length - 1].signature; if (Number(page[page.length - 1].blockTime || 0) < at - 120) break; } } catch { continue; }
    if (!infos.length) continue; if (Number(infos[infos.length - 1].blockTime || 0) <= at) covered = true;
    for (const sig of signaturesInWindow(infos, at)) { let tx = null; try { tx = await c.getTransaction(sig, TXOPT); } catch {} if (tx && !tx.meta?.err && walletDelta(tx, wallet, USDC) === -usdcRaw) return { sig, tx }; } }
  return covered ? { none: true } : { unknown: true };
}

const credit = (state, key, mainKey, sig, raw) => { const main = state[mainKey] ||= {}; if (main.credits?.[sig]) return false; const pot = state[key] ||= { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 }; pot.pendingRaw = (BigInt(pot.pendingRaw || '0') + raw).toString(); main.credits = { ...(main.credits || {}), [sig]: raw.toString() }; return true; };

/**
 * One self-repair pass. `deps` exists so the whole thing can be tested without a chain: { live, wallet, launches, coinState, setLots, venueView, connect, urls, platform,
 * routeOwed, settleUsdc, now }. Returns what it did (also logged), and never throws.
 */
export async function selfRepair({ log = () => {}, deps = {}, maxLookups = 6 } = {}) {
  const did = { lots: [], booked: [], retried: [], waiting: 0, owed: [], errors: [] }; const now = deps.now || Math.floor(Date.now() / 1000);
  try {
    const D = deps.launches ? null : await import('./dbc.mjs'); const P = await import('./perp.mjs'); const launches = deps.launches || D.listLaunches(); const coinState = deps.coinState || P.coinState; const live = deps.live ?? P.PERP.live;
    const net = { urls: deps.urls || historyUrls(), connect: deps.connect || (url => new Connection(url, 'confirmed')) }; const byPool = new Map(launches.map(l => [l.pool, l])); let wallet = deps.wallet || ''; if (!wallet) { try { wallet = (D || await import('./dbc.mjs')).platformPubkey().toBase58(); } catch {} }

    /* 1. lot counts */
    if (live) { const open = launches.map(l => ({ l, c: coinState(l.pool) })).filter(({ c }) => c?.position && c.venue !== 'paper'); const need = new Set(open.filter(({ c }) => !(BigInt(String(c.lots || '0')) > 0n)).map(({ c }) => String(c.market).toUpperCase()));
      for (const market of need) { try { const view = deps.venueView ? await deps.venueView(market) : await (await import('./perp-phoenix.mjs')).venueMarketView(market, 0); const rows = open.filter(({ c }) => String(c.market).toUpperCase() === market).map(({ l, c }) => ({ pool: l.pool, symbol: l.symbol, lots: P.lotsFromSize(c.position.size, view.baseLotsDecimals), known: BigInt(String(c.lots || '0')) > 0n }));
          const venueLots = BigInt(Math.abs(Math.trunc(Number(view.venuePosition?.positionSize?.value ?? view.venuePosition?.positionSize ?? 0)))); const d = decideLots(rows, venueLots);
          if (d.why) { log(`  🔧 ${market}: lot counts NOT filled · ${d.why}`); continue; } for (const f of d.fill) { (deps.setLots || P.setLots)(f.pool, f.lots); did.lots.push({ pool: f.pool, lots: f.lots.toString() }); log(`  🔧 ${byPool.get(f.pool)?.symbol}: lot count filled from the books (${f.lots}; the venue holds ${venueLots} on ${market})`); } } catch (e) { did.errors.push(`lots ${market}: ${String(e?.message || e).slice(0, 80)}`); } } }

    /* 2. swaps that were sent but never confirmed */
    let looked = 0; const state = readModeState(); let dirty = false;
    for (const [pool, ps] of Object.entries(state)) { const l = byPool.get(pool); if (!l || (!ps?.harvestStuck?.length && !ps?.unwindUnbooked?.length)) continue;
      for (const [field, potKey] of [['harvestStuck', `${pool}#holders`], ['unwindUnbooked', pool]]) { const keep = [];
        for (const it of ps[field] || []) { if (!it.sig || looked >= maxLookups || !wallet) { keep.push(it); did.waiting++; continue; } looked++; const found = await lookup(it.sig, it.control, net); const d = decideStuck(it, found, now);
          if (d.action === 'book') { const r = swapReceipt(found.tx, wallet, l.quoteMint); if (!r) { keep.push({ ...it, err: 'landed, but it is not a USDC swap by the platform wallet' }); did.waiting++; continue; } const fresh = credit(state, potKey, pool, it.sig, r.receivedRaw); dirty = true; did.booked.push({ pool, sig: it.sig, raw: r.receivedRaw.toString(), fresh }); log(`  🔧 ${l.symbol}: the $${Number(it.usd).toFixed(2)} swap DID land · ${Number(r.receivedRaw) / 10 ** (l.quoteDecimals || 9)} ${l.quoteTicker || ''} booked to ${field === 'harvestStuck' ? 'the holder pot' : 'the pot'}${fresh ? '' : ' (already booked)'}`); }
          else if (d.action === 'retry') { dirty = true; if (field === 'harvestStuck') { const owed = state[pool].harvestOwed ||= {}; const leg = it.leg === 'ember' ? 'ember' : it.leg === 'burn' ? 'burn' : 'holders'; owed[leg] = Number(owed[leg] || 0) + Number(it.usd || 0); } else state[pool].unwindUsdcRaw = (BigInt(state[pool].unwindUsdcRaw || '0') + BigInt(Math.floor(Number(it.usd || 0) * 1e6))).toString(); did.retried.push({ pool, sig: it.sig, why: d.why }); log(`  🔧 ${l.symbol}: the $${Number(it.usd).toFixed(2)} swap ${d.why}. It will be sent again`); }
          else { keep.push(it); did.waiting++; } }
        if ((ps[field] || []).length !== keep.length) { dirty = true; } if (keep.length) state[pool][field] = keep; else delete state[pool][field]; } }
    if (dirty) writeModeState(state);

    /* 4. a Conviction withdrawal whose proceeds were never booked: trace it to its swap. (Before 3, so what it finds still-unswapped is sent in this same pass.) */
    if (wallet) { const st2 = readModeState(); let traced = 0; for (const l of launches) { if (traced >= 1) break; const c = coinState(l.pool); const ps = st2[l.pool] ||= {}; const done = ps.settledWithdrawals || {};
        for (const h of (c?.history || []).filter(x => x.type === 'close' && x.withdrawSig && Number(x.withdrawn || 0) > 0 && !done[x.withdrawSig])) { if (traced >= 1) break; if (Number(ps.traceTriedAt?.[h.withdrawSig] || 0) > now - 600) continue; traced++; const usdcRaw = BigInt(Math.round(Number(h.withdrawn) * 1e6)); const f = await findSwap({ wallet, at: Number(h.at), usdcRaw }, net); ps.traceTriedAt = { ...(ps.traceTriedAt || {}), [h.withdrawSig]: now };
          if (f.sig) { const r = swapReceipt(f.tx, wallet, l.quoteMint); if (r) { const fresh = credit(st2, l.pool, l.pool, f.sig, r.receivedRaw); ps.settledWithdrawals = { ...done, [h.withdrawSig]: f.sig }; did.booked.push({ pool: l.pool, sig: f.sig, raw: r.receivedRaw.toString(), fresh, traced: true }); log(`  🔧 ${l.symbol}: traced the $${Number(h.withdrawn).toFixed(2)} it took out of its position to swap ${f.sig} · ${Number(r.receivedRaw) / 10 ** (l.quoteDecimals || 9)} ${l.quoteTicker || ''} booked to its pot${fresh ? '' : ' (already booked)'}`); } }
          else if (f.none) { ps.unwindUsdcRaw = (BigInt(ps.unwindUsdcRaw || '0') + usdcRaw).toString(); ps.settledWithdrawals = { ...done, [h.withdrawSig]: 'unswapped' }; did.retried.push({ pool: l.pool, why: 'the USDC was never swapped' }); log(`  🔧 ${l.symbol}: the $${Number(h.withdrawn).toFixed(2)} it took out of its position was never swapped. It is swapped for its pot now`); }
          else did.waiting++; } } writeModeState(st2); }

    /* 3. money whose swap was never sent: now, not "with the next harvest" */
    if (live) { const st3 = readModeState(); for (const l of launches) { const ps = st3[l.pool]; if (!ps) continue;
        if (ps.harvestOwed && Object.values(ps.harvestOwed).some(v => Number(v) > 0)) { try { const r = deps.routeOwed ? await deps.routeOwed(l) : await (async () => { const D2 = await import('./dbc.mjs'); const usd = await D2.jupiterUsdPrice(l.quoteMint); return routeHarvest(l, { holders: 0, burn: 0, ember: 0 }, D2.platformKeypair(), l.quoteDecimals || 9, usd, now); })(); did.owed.push({ pool: l.pool, kind: 'harvest', out: r }); } catch (e) { did.errors.push(`owed ${l.symbol}: ${String(e?.message || e).slice(0, 80)}`); } }
        if (l.mode === 'perp' && BigInt(ps.unwindUsdcRaw || '0') > 0n) { try { const r = deps.settleUsdc ? await deps.settleUsdc(l, BigInt(ps.unwindUsdcRaw)) : await settleUnwindUsdc(l, BigInt(ps.unwindUsdcRaw), (await import('./dbc.mjs')).platformKeypair(), { log }); did.owed.push({ pool: l.pool, kind: 'unwind', out: r }); } catch (e) { did.errors.push(`usdc ${l.symbol}: ${String(e?.message || e).slice(0, 80)}`); } } } }
  } catch (e) { did.errors.push(String(e?.message || e).slice(0, 120)); }
  if (did.errors.length) log(`  🔧 self-repair: ${did.errors.join(' · ')}`);
  return did;
}
