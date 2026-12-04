// 🪟 The Discount Window: a Stock Basket that buys a stock only at or under par.
//
// A Stock Basket coin's pot buys its basket every hour, whatever the stocks cost against the shares they stand for. A Discount Window
// coin is the same coin with a gate in front of every buy: Parity (solana/parity.mjs) says where each tokenized stock stands against
// its share, and a stock is bought this round only if the whole cost of its slice, the pool's premium and the slice's own price
// impact together, is within the cap the creator picked. A stock whose window is closed is not bought and its slice is not spent on
// another stock that round: it stays in the pot, and the next round cuts the whole pot again. Over time the pot therefore goes to the
// stocks that trade at or under their shares. Every round writes what it saw and why it bought or waited, for anyone to read.
//
// Launching one is launching `mode: 'window'` with the basket's assets plus `windowCapBps` and `windowSessions`; the coin is stored as
// a Stock Basket (`mode: 'basket'`) that carries `window: { capBps, sessions }`, so the vault, the claims, the pushes, the admin page
// and every script of the basket work on it unchanged. The only code of the money path this module touches is the hook in
// solana/basket.mjs runBasketRound, which asks `windowRound` which assets may be bought, buys them through `windowSwap` instead of the
// basket's own swap, and hands the fills to `settleWindowRound`.
//
// Two checks stand between the pot and a buy. The gate (`windowRound`) judges the pools: the premium Parity reads plus the slice's own
// price impact against the cap. The swap (`windowSwap`) then judges the trade that would actually be signed: Jupiter's quote for the
// slice has to fill within the cap against the share, and the slippage the chain enforces is the room left under the cap. The
// basket's own swap allows 3% and widens on a retry; a window buy is one attempt at the cap or nothing.
//
// It fails closed. No Coingecko key, a desk that cannot be read, a stale or missing reference, an unknown multiplier, a market that is
// not in an allowed session, pools that disagree, thin depth, a pot token that cannot be valued, a quote over the cap: each is a
// reason to wait, and the pot is carried.
//
//   EMBER_WINDOW=1               opens the module for launches and switches its gate on (default off; needs COINGECKO_API_KEY)
//   EMBER_WINDOW_SLIPPAGE_BPS    the most slippage a window buy asks for, 10 to 300 (50); the room under the cap can only shrink it
//   EMBER_WINDOW_LOG             rounds kept per coin (100)
import fs from 'node:fs';
import path from 'node:path';
import * as C from './parity-core.mjs';
import { cgConfigured } from './coingecko.mjs';

const on = v => /^(1|true|yes|on)$/i.test(String(v ?? '').trim());
export const WINDOW = {
  get enabled() { return on(process.env.EMBER_WINDOW); },
  /** The caps a creator may pick, in basis points over the share (negative: only at a discount), size included. */
  caps: Object.freeze([-50, -25, 0, 25, 50, 100]), defaultCapBps: 25,
  /** The sessions a creator may pick. `extended` adds the pre-market and the after hours; `any` buys around the clock (the reference is the last print). */
  sessions: Object.freeze({ regular: ['regular'], extended: ['regular', 'pre', 'post'], any: ['regular', 'pre', 'post', 'overnight', 'closed'] }), defaultSessions: 'regular',
  get maxLog() { const n = Number(process.env.EMBER_WINDOW_LOG); return Number.isFinite(n) && n >= 10 ? Math.min(1000, Math.floor(n)) : 100; },
  /** The most slippage a window buy asks for. The room under the cap can only shrink it, and nothing widens it. */
  get slippageBps() { const n = Number(process.env.EMBER_WINDOW_SLIPPAGE_BPS); return Number.isFinite(n) && n >= 10 ? Math.min(300, Math.floor(n)) : 50; },
};
/** Is the module open on this server, and if not, why (the studio shows the reason). */
export function windowReady() { if (!WINDOW.enabled) return { enabled: false, ready: false, why: 'The Discount Window is switched off on this server (EMBER_WINDOW).' }; if (!cgConfigured()) return { enabled: true, ready: false, why: 'The Discount Window needs Parity, and Parity needs a Coingecko API key on this server.' }; return { enabled: true, ready: true, why: '' }; }
/** The window's part of a launch: `windowCapBps` (one of WINDOW.caps) and `windowSessions` (a key of WINDOW.sessions). Pure. */
export function normalizeWindow(input) {
  const errors = []; let capBps = WINDOW.defaultCapBps; const rawCap = input?.windowCapBps ?? input?.window?.capBps;
  if (rawCap !== undefined && rawCap !== null && rawCap !== '') { const v = Math.round(Number(rawCap)); if (WINDOW.caps.includes(v)) capBps = v; else errors.push(`Discount Window: the cap is one of ${WINDOW.caps.map(c => C.bpsText(c)).join(', ')}`); }
  let sessions = WINDOW.defaultSessions; const rawS = input?.windowSessions ?? input?.window?.sessions; if (rawS !== undefined && rawS !== null && rawS !== '') { const v = String(rawS).trim().toLowerCase(); if (WINDOW.sessions[v]) sessions = v; else errors.push(`Discount Window: the sessions are one of ${Object.keys(WINDOW.sessions).join(', ')}`); }
  return { window: { capBps, sessions }, errors };
}
/** A launch is refused unless every asset of its basket is on Parity's desk right now (a token the desk does not carry has no share to be bought under), and unless the desk can be
 *  read at all: a module that depends on the gate does not open a coin it cannot yet judge. */
export async function assertWindowAssets(mints) {
  const list = [...new Set((mints || []).map(String))]; if (!list.length) throw new Error('Discount Window: pick at least one tokenized stock for the basket');
  let rows; try { rows = (await _deps.board()).rows; } catch (e) { throw new Error(`Discount Window: Parity cannot be read right now (${String(e?.message || e).replace(/https?:\/\/\S+/g, '(an address)').slice(0, 100)}), so the basket cannot be checked. Try again in a minute.`); }
  const known = new Map(rows.map(r => [r.mint, r])); const missing = list.filter(m => !known.has(m));
  if (missing.length) throw new Error(`Discount Window: ${missing.length === 1 ? 'one asset is' : `${missing.length} assets are`} not on Parity's desk (${missing.map(m => m.slice(0, 6)).join(', ')}). The basket of a Discount Window holds tokenized stocks the desk carries: a token without a share has no par to be bought under.`);
  return list.map(m => known.get(m).symbol);
}
/** A coin's window as stored, read defensively (a record edited by hand must not open a wider window than the module offers). Pure. */
export function windowOf(l) { const w = l?.window; if (!w || typeof w !== 'object') return null; const n = normalizeWindow({ windowCapBps: w.capBps, windowSessions: w.sessions }); return n.errors.length ? { capBps: WINDOW.defaultCapBps, sessions: WINDOW.defaultSessions } : n.window; }

/**
 * One round's decisions, from a board. Pure.
 *   rows, session   Parity's board
 *   assets          [{ mint, ticker }] the stocks that could be bought this round (priced and routable)
 *   potUsd          what the round may spend; every asset's slice is potUsd / assets.length, and a slice that is not spent stays in the pot
 */
export function planWindow(rows, session, { assets, potUsd, capBps = WINDOW.defaultCapBps, sessions = WINDOW.defaultSessions, at = 0 } = {}) {
  const list = (assets || []).filter(a => a?.mint); const sliceUsd = list.length && potUsd > 0 ? potUsd / list.length : 0; const allowed = WINDOW.sessions[sessions] || WINDOW.sessions.regular; const byMint = new Map((rows || []).map(r => [r.mint, r]));
  const decisions = list.map(a => { const row = byMint.get(a.mint) || null; const g = row ? C.gate(row, { sizeUsd: sliceUsd, capBps, sessions: allowed, session }) : { ok: false, premiumBps: null, impactBps: null, effectiveBps: null, reasons: [{ code: 'not-on-desk', text: 'Parity does not carry this token, so it has no par to be bought under.' }] };
    return { mint: a.mint, ticker: row?.symbol || a.ticker || a.mint.slice(0, 6), underlying: row?.underlying || '', ok: g.ok, premiumBps: g.premiumBps, impactBps: g.impactBps, effectiveBps: g.effectiveBps, reference: row?.reference ? { usd: row.reference.usd, source: row.reference.source, ageS: row.reference.ageS } : null, codes: g.reasons.map(r => r.code), reasons: g.reasons, why: g.reasons.map(r => r.text).join(' ') }; });
  const open = decisions.filter(d => d.ok).length;
  return { at, session: session?.id || '', sessionLabel: session?.label || '', capBps, sessions, potUsd: Math.round(potUsd * 100) / 100, sliceUsd: Math.round(sliceUsd * 100) / 100, assets: list.length, open, closed: list.length - open, spendUsd: Math.round(sliceUsd * open * 100) / 100, carryUsd: Math.round(sliceUsd * (list.length - open) * 100) / 100, decisions };
}
/** A round in which nothing may be bought, with one reason for every asset (the desk could not be read, the module is off). Pure. */
export function closedPlan(assets, { potUsd, capBps, sessions, at = 0, code, text }) {
  const list = (assets || []).filter(a => a?.mint); const sliceUsd = list.length && potUsd > 0 ? potUsd / list.length : 0;
  return { at, session: '', sessionLabel: '', capBps, sessions, potUsd: Math.round(potUsd * 100) / 100, sliceUsd: Math.round(sliceUsd * 100) / 100, assets: list.length, open: 0, closed: list.length, spendUsd: 0, carryUsd: Math.round(potUsd * 100) / 100, error: text,
    decisions: list.map(a => ({ mint: a.mint, ticker: a.ticker || a.mint.slice(0, 6), underlying: '', ok: false, premiumBps: null, impactBps: null, effectiveBps: null, reference: null, codes: [code], reasons: [{ code, text }], why: text })) };
}

// ---------------------------------------------------------------- the log: what each round saw
export const _deps = {
  /* `need`: the basket's own tokens, so the board counts every pool of each before the round is judged (solana/parity.mjs, the pool census) */
  board: async (need = null) => (await import('./parity.mjs')).board({ need }), now: () => Date.now(), dir: () => path.resolve(process.env.DATA_DIR || '.data', 'window'),
  /** Coingecko's onchain price of the pot's token (SOL or USDC), in dollars. */
  payPrice: async mint => (await import('./parity.mjs')).payPriceUsd(mint),
  /** Jupiter's quote for the slice: { amountOutRaw }. The keeper's own swaps carry no platform fee. */
  quote: async ({ inputMint, outputMint, amountInRaw, slippageBps }) => { const q = await (await import('./dbc.mjs')).jupiterQuote({ inputMint, outputMint, amountIn: amountInRaw, slippageBps }); return { amountOutRaw: String(q.amountOut), minimumAmountOutRaw: String(q.minimumAmountOut), priceImpactPct: Number(q.priceImpactPct) || 0 }; },
  /** The swap Jupiter builds for the slice at that slippage: { transaction, amountOutRaw, minimumAmountOutRaw, slippageBps }. */
  build: async ({ owner, inputMint, outputMint, amountInRaw, slippageBps }) => { const r = await (await import('./dbc.mjs')).prepareEntrySwap({ owner, inputMint, outputMint, amountIn: amountInRaw, slippageBps }); if (r.skip) throw new Error('no route'); return { transaction: r.transaction, amountOutRaw: String(r.outAmount), minimumAmountOutRaw: String(r.minimumAmountOut), slippageBps: Number(r.slippageBps) || slippageBps, priceImpactPct: Number(r.priceImpactPct) || 0 }; },
  /** Sign with the platform wallet and send, once: the signature. */
  send: async (transactionBase64, platform) => { const [{ VersionedTransaction }, M] = await Promise.all([import('@solana/web3.js'), import('./modes.mjs')]); return M.send(VersionedTransaction.deserialize(Buffer.from(transactionBase64, 'base64')), [platform]); },
};
const fileOf = pool => path.join(_deps.dir(), `${String(pool).replace(/[^1-9A-HJ-NP-Za-km-z]/g, '').slice(0, 64) || 'unknown'}.json`);
export function readWindowLog(pool) { try { const d = JSON.parse(fs.readFileSync(fileOf(pool), 'utf8')); return { rounds: Array.isArray(d?.rounds) ? d.rounds : [], totals: d?.totals && typeof d.totals === 'object' ? d.totals : { rounds: 0, bought: 0, waited: 0 } }; } catch { return { rounds: [], totals: { rounds: 0, bought: 0, waited: 0 } }; } }
const saveLog = (pool, cur) => { fs.mkdirSync(_deps.dir(), { recursive: true }); const tmp = `${fileOf(pool)}.tmp`; fs.writeFileSync(tmp, JSON.stringify(cur)); fs.renameSync(tmp, fileOf(pool)); };
/** A round's decisions join the log when the gate has spoken: a stock that waited is counted now, a stock that was bought is counted when its fill is booked (settleWindowRound). */
function writeWindowLog(pool, plan) {
  const cur = readWindowLog(pool); cur.rounds = [...cur.rounds, plan].slice(-WINDOW.maxLog); cur.totals = { rounds: Number(cur.totals.rounds || 0) + 1, bought: Number(cur.totals.bought || 0), waited: Number(cur.totals.waited || 0) + plan.closed };
  saveLog(pool, cur);
}
/**
 * What the buys of a round came to, written onto that round in the log. `fills`: one per stock whose window the gate opened,
 *   { mint, ok, sig, gotRaw, decimals, paidUsd, multiplier, referenceUsd, quoteBps, worstBps, slippageBps }  a buy that landed
 *   { mint, ok: false, code, error }                                                                          a buy that did not (the quote was over the cap, the swap failed)
 * The realized premium is worked out from what arrived in the wallet, not from the quote. Answers the round, or null when it is not in the log.
 */
export function settleWindowRound(pool, at, fills) {
  const cur = readWindowLog(pool); const i = cur.rounds.map(r => r.at).lastIndexOf(at); if (i < 0) return null; const round = cur.rounds[i]; let bought = 0, missed = 0; const r2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
  for (const f of fills || []) { const d = round.decisions.find(x => x.mint === f.mint); if (!d || d.fill) continue;
    if (f.ok) { const tokens = Number(f.gotRaw || 0) / 10 ** Number(f.decimals || 0); d.fill = { bought: true, sig: String(f.sig || ''), tokens, paidUsd: r2(f.paidUsd), realizedBps: r2(C.fillPremiumBps({ paidUsd: f.paidUsd, tokens, multiplier: f.multiplier, referenceUsd: f.referenceUsd })), quoteBps: r2(f.quoteBps), worstBps: r2(f.worstBps), slippageBps: Number(f.slippageBps) || null }; bought++; }
    else { d.fill = { bought: false, code: String(f.code || 'swap'), error: String(f.error || 'the buy did not land').slice(0, 200) }; missed++; } }
  round.bought = bought; round.missed = missed; round.spentUsd = r2(round.decisions.reduce((a, d) => a + (d.fill?.bought ? Number(d.fill.paidUsd) || 0 : 0), 0));
  cur.totals = { rounds: Number(cur.totals.rounds || 0), bought: Number(cur.totals.bought || 0) + bought, waited: Number(cur.totals.waited || 0) + missed }; saveLog(pool, cur); return round;
}
/**
 * The gate for one round of a Discount Window coin. Never throws: whatever goes wrong, the answer is a plan in which nothing is bought.
 *   l        the coin (its `window` is the configuration)
 *   assets   [{ mint, ticker }] what the basket could buy this round
 *   potUsd   the round's budget in USD (the pot and Ember's top-up)
 * Answers { allow: Set<mint>, slices: assets.length, plan, rows: Map<mint, board row> } (the rows of the open windows: what `windowSwap` holds each buy against).
 */
export async function windowRound(l, assets, { potUsd, log = () => {}, record = true } = {}) {
  const w = windowOf(l) || { capBps: WINDOW.defaultCapBps, sessions: WINDOW.defaultSessions }; const at = Math.floor(_deps.now() / 1000); const ready = windowReady(); let plan; const rows = new Map();
  if (!ready.ready) plan = closedPlan(assets, { potUsd, ...w, at, code: 'module-off', text: `${ready.why} Nothing is bought without the gate.` });
  else { try { const b = await _deps.board(assets.map(a => a.mint)); for (const r of b.rows || []) rows.set(r.mint, r); plan = planWindow(b.rows, b.session, { assets, potUsd, ...w, at }); } catch (e) { plan = closedPlan(assets, { potUsd, ...w, at, code: 'desk-unreadable', text: `Parity could not be read (${String(e?.message || e).replace(/https?:\/\/\S+/g, '(an address)').slice(0, 120)}): nothing is bought blind.` }); } }
  for (const d of plan.decisions) log(`  🪟 ${l?.symbol || ''}: ${d.ticker} ${d.ok ? `open at ${C.bpsText(d.effectiveBps)} (cap ${C.bpsText(plan.capBps)})` : `closed · ${d.why}`}`);
  if (record && l?.pool) { try { writeWindowLog(l.pool, plan); } catch (e) { log(`  🪟 ${l?.symbol || ''}: the round's log could not be written · ${String(e?.message || e).slice(0, 80)}`); } }
  const allow = new Set(plan.decisions.filter(d => d.ok).map(d => d.mint));
  return { allow, slices: plan.assets, plan, rows: new Map([...rows].filter(([m]) => allow.has(m))) };
}
/** A buy that the cap refused at the quote. `window.code` says why; nothing was signed. */
const closedAtQuote = (code, text, extra = {}) => Object.assign(new Error(`window closed at the quote (${code}): ${text}`), { window: { code, text, ...extra } });
/**
 * One buy for the keeper, held to the cap. The gate judged the pools; this judges the swap itself:
 *   1. the slice is valued in dollars at Coingecko's onchain price of the pot's token;
 *   2. Jupiter's quote for the slice has to fill within the cap against the share (shares = tokens × the token's multiplier);
 *   3. the swap is built with the room under the cap as its slippage, and the worst it could fill is checked on what Jupiter built;
 *   4. it is signed and sent once. Nothing is retried wider: a buy that cannot land inside the cap waits for the next round.
 * Throws (nothing sent) with `error.window = { code, text }` when the cap says no; any other error is Jupiter's or the chain's.
 * Answers { sig, spentRaw, leftRaw, window: { paidUsd, multiplier, referenceUsd, quoteBps, worstBps, slippageBps } }.
 */
export async function windowSwap({ inputMint, inputDecimals, outputMint, outputDecimals, amountRaw, platform, row, capBps, wantSlippageBps = WINDOW.slippageBps } = {}) {
  const amt = BigInt(amountRaw || 0); if (amt <= 0n) throw closedAtQuote('no-size', 'There is nothing to spend.');
  const multiplier = Number(row?.multiplier?.value); const referenceUsd = Number(row?.reference?.usd);
  if (!(multiplier > 0) || !(referenceUsd > 0) || !Number.isInteger(outputDecimals) || !Number.isInteger(inputDecimals)) throw closedAtQuote('no-reference', 'The share\'s price, the multiplier or the decimals are missing, so the fill cannot be compared with the share.');
  const price = await _deps.payPrice(inputMint); if (!(price > 0)) throw closedAtQuote('no-value', 'The pot\'s token could not be valued in dollars just now, so the fill cannot be compared with the share.');
  const paidUsd = Number(amt) / 10 ** inputDecimals * price; const tokensOf = raw => Number(raw) / 10 ** outputDecimals; const fillOf = raw => C.fillPremiumBps({ paidUsd, tokens: tokensOf(raw), multiplier, referenceUsd });
  const q = await _deps.quote({ inputMint, outputMint, amountInRaw: amt.toString(), slippageBps: wantSlippageBps });
  const g = C.quoteGuard({ paidUsd, tokens: tokensOf(q.amountOutRaw), multiplier, referenceUsd, capBps, wantSlippageBps }); if (!g.ok) throw closedAtQuote(g.code, g.text, { quoteBps: g.fillBps });
  const tx = await _deps.build({ owner: platform.publicKey.toBase58(), inputMint, outputMint, amountInRaw: amt.toString(), slippageBps: g.slippageBps });
  const quoteBps = fillOf(tx.amountOutRaw); const worstBps = fillOf(tx.minimumAmountOutRaw);
  if (!tx.transaction || !Number.isFinite(worstBps) || worstBps > capBps + 1) throw closedAtQuote('over-cap', `The swap Jupiter built could fill ${C.bpsText(worstBps)} against the share at worst: over the cap of ${C.bpsText(capBps)}.`, { quoteBps, worstBps });
  const sig = await _deps.send(tx.transaction, platform);
  return { sig, spentRaw: amt, leftRaw: 0n, window: { paidUsd, multiplier, referenceUsd, quoteBps, worstBps, slippageBps: Number(tx.slippageBps) || g.slippageBps } };
}
/** What a coin's page shows: the configuration in words, the last round, the rounds before it, the totals. */
export function windowView(l, { limit = 24 } = {}) {
  const w = windowOf(l); if (!w) return null; const log = readWindowLog(l.pool); const rounds = log.rounds.slice(-Math.max(1, Math.min(WINDOW.maxLog, limit))).reverse();
  return { capBps: w.capBps, capText: C.bpsText(w.capBps), sessions: w.sessions, sessionIds: WINDOW.sessions[w.sessions], ready: windowReady(), last: rounds[0] || null, rounds, totals: log.totals };
}
