// 👛 Lens, a wallet: any Solana address read the way Lens reads a token, for the Ember Seeker app. A phone scans an address, a link to a
// wallet's page or a Solana Pay request, and one call answers what a balance cannot: what is in it, how much of that could be sold for
// what it says it is worth, what the wallet made, and what it did this week. Read only: nothing is connected and nothing is signed.
//
// Everything in the answer is Coingecko's, through its four wallet endpoints (solana/coingecko.mjs; the Analyst plan and above; all
// four cover Solana since 1 December 2026):
//   balances    every holding with its price, its value, its change over a day and the dollars in its token's pools
//   pnl         what the wallet took out and what it is sitting on, token by token, counted from the swaps Coingecko indexed
//   trades      its swaps of the last seven days
//   transfers   the tokens that came in and went out in the same seven days (the native coin's transfers are not in Coingecko's list)
// and one thing is Lens's own reading of those figures, said as such wherever it shows:
//   the way out  a holding is worth its balance at the last price only if somebody pays that price for all of it. Each holding's value
//                is set against the dollars in its token's pools as if they were one constant-product pool with half of them on the
//                paying side: selling V dollars of a token into Q dollars pays V*Q/(Q+V). It is an estimate (a concentrated pool can
//                pay more near the price, an empty side less), it is called one, and a holding with no pool figure is left out of
//                it, never counted in full.
//
// The module keeps Lens's three rules. Nothing is advice: a finding is a fact with a level beside it. Nothing is invented: a token
// with no price is worth nothing here, not a guess. Nothing reads as clean by omission: a part that could not be read is a line in
// `gaps`. A reading costs four requests (five for a wallet of over a hundred tokens), is kept LENS_WALLET_SEC, and counts as one of
// the wallets this server reads fresh in a minute and in a day (CG.walletGate): an address is something anybody may type.
//
//   LENS_WALLET_SEC      how long one wallet's reading is kept (60)
import * as CG from './coingecko.mjs';
import { _deps, LensError, isAddress, attribution, money, pctText, span, WSOL, USDC, USDT } from './lens.mjs'; /* the clock and the environment are Lens's own seam (`_deps`), so one swap serves both files in a test */

/** Where the levels turn. `okPct` and `stuckPct`: how much of a holding's value a sale of all of it would give up, by the estimate above. */
export const WALLET_RULES = Object.freeze({ okPct: 2, stuckPct: 20, dustUsd: 1, lineUsd: 100, oneWarnPct: 50, outWarnPct: 90, outBadPct: 50, days: 7, shown: 40, activity: 30, pages: 2 });
/** Tokens that are dollars: a wallet "all in one token" that is a dollar is not a concentration worth a warning. */
export const DOLLARS = Object.freeze({ [USDC]: 'USDC', [USDT]: 'USDT', '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo': 'PYUSD', USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB: 'USD1', '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH': 'USDG', USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA: 'USDS', JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD: 'JupUSD' });
export const WALLET_NOTE = 'A reading of public data, not advice. A holding\'s value is its balance at the last price, and a price is not a sale.';
const fin = v => typeof v === 'number' && Number.isFinite(v); const pos = v => fin(v) && v > 0; const nowS = () => Math.floor(_deps.now() / 1000);
const round = (v, d = 2) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null); const cut = a => `${String(a).slice(0, 4)}…${String(a).slice(-4)}`;
const publicError = e => CG.scrub(String(e?.message || e).replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, '(an address)'));
const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- what was scanned
const B58 = '[1-9A-HJ-NP-Za-km-z]'; const ADDRESS_IN = new RegExp(`(?<!${B58})${B58}{32,44}(?!${B58})`, 'g'); const addressesIn = text => [...String(text || '').matchAll(ADDRESS_IN)].map(m => m[0]).filter(isAddress);
const WALLET_PARAMS = ['address', 'wallet', 'owner', 'account', 'recipient', 'pubkey', 'user'];
/**
 * What a camera, a clipboard or a share handed over, as a wallet to read. Pure.
 *   { kind: 'wallet', address, from }   an address, a link to a wallet's page (an explorer, a portfolio), a Solana Pay request (the wallet it pays)
 *   { kind: 'none', reason }            nothing to read, and why
 * An address says nothing about what it is: a token's mint read as a wallet is a wallet that holds nothing, and the answer says so.
 */
export function parseWallet(input) {
  const text = String(input ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 600); if (!text) return { kind: 'none', text, reason: 'Nothing was scanned. Paste a wallet address, or a link to a wallet\'s page.' };
  if (isAddress(text)) return { kind: 'wallet', text, address: text, from: 'an address' };
  let u = null; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : /^[\w-]+(\.[\w-]+)+\//.test(text) ? `https://${text}` : ''); } catch { u = null; }
  if (u && u.protocol === 'solana:') { const who = u.pathname.replace(/^\/+/, ''); if (isAddress(who)) return { kind: 'wallet', text, address: who, from: 'a Solana Pay request' }; return { kind: 'none', text, reason: 'That Solana Pay request names no wallet that can be read.' }; }
  if (u && /^https?:$/.test(u.protocol)) {
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    for (const k of WALLET_PARAMS) { const a = addressesIn(u.searchParams.get(k) || ''); if (a.length) return { kind: 'wallet', text, address: a[0], from: host }; }
    const segs = u.pathname.split('/').filter(Boolean); for (let i = segs.length - 1; i >= 0; i--) { const a = addressesIn(segs[i]); if (a.length) return { kind: 'wallet', text, address: a[a.length - 1], from: host }; }
    const any = addressesIn(`${u.search}${u.hash}`); if (any.length) return { kind: 'wallet', text, address: any[any.length - 1], from: host };
    return { kind: 'none', text, reason: `That link (${host}) carries no wallet address. Open the wallet's page and share that, or paste its address.` };
  }
  const found = addressesIn(text); if (found.length) return { kind: 'wallet', text, address: found[found.length - 1], from: 'text' };
  return { kind: 'none', text, reason: 'No wallet address in that. Paste a Solana address, or a link to a wallet\'s page.' };
}

// ---------------------------------------------------------------- the way out, and the holdings
/**
 * What a sale of all of one holding would fetch, by the estimate in this file's header. Pure.
 *   { usd, lossPct, level }   level: 'liquid' (it gives up less than okPct), 'heavy', 'stuck' (stuckPct or more), 'unknown' (priced, and
 *                             Coingecko sent no pool figure), 'unpriced' (no price: worth nothing here). The native coin is taken as liquid.
 */
export function exitOf({ valueUsd, poolsUsd, type = '' }, rules = WALLET_RULES) {
  if (!pos(valueUsd)) return { usd: fin(valueUsd) ? 0 : null, lossPct: null, level: fin(valueUsd) ? 'liquid' : 'unpriced' };
  if (type === 'native') return { usd: round(valueUsd), lossPct: 0, level: 'liquid' };
  if (!fin(poolsUsd)) return { usd: null, lossPct: null, level: 'unknown' }; if (!(poolsUsd > 0)) return { usd: 0, lossPct: 100, level: 'stuck' };
  const q = poolsUsd / 2; const usd = valueUsd * q / (q + valueUsd); const loss = (1 - usd / valueUsd) * 100;
  return { usd: round(usd), lossPct: round(loss), level: loss < rules.okPct ? 'liquid' : loss < rules.stuckPct ? 'heavy' : 'stuck' };
}
/**
 * The holdings as rows, the most valuable first and the unpriced last, with what the wallet adds up to. Pure.
 * `bal` is CG.walletBalances()'s answer, `stats` a Map mint → the token's line in CG.walletPnl().
 */
export function readHoldings(bal, stats = new Map(), rules = WALLET_RULES) {
  const list = (bal?.holdings || []).filter(h => h.mint && (pos(h.balance) || (h.balance === null && /^[1-9]\d*$/.test(h.balanceRaw || ''))));
  const priced = list.filter(h => pos(h.valueUsd)); const sumRead = priced.reduce((a, h) => a + h.valueUsd, 0); const total = pos(bal?.totalUsd) ? Math.max(bal.totalUsd, sumRead) : sumRead;
  const rows = list.map(h => { const st = stats.get(h.mint); const exit = exitOf({ valueUsd: h.valueUsd, poolsUsd: h.reserveUsd, type: h.type });
    return { mint: h.mint, symbol: h.symbol, name: h.name, type: h.type === 'native' ? 'native' : 'spl', coingeckoId: h.coinId || '', balance: h.balance, priceUsd: h.priceUsd, valueUsd: round(h.valueUsd), sharePct: pos(h.valueUsd) && total > 0 ? round(h.valueUsd / total * 100) : null, change24hPct: round(h.change24hPct), poolsUsd: round(h.reserveUsd), exit,
      pnl: st ? { avgBuyUsd: st.avgBuyUsd, buys: st.buys, sells: st.sells, boughtUsd: st.boughtUsd, soldUsd: st.soldUsd, realizedUsd: st.realizedUsd, unrealizedUsd: st.unrealizedUsd } : null }; })
    .sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  const known = rows.filter(r => pos(r.valueUsd) && fin(r.exit.usd)); const knownUsd = known.reduce((a, r) => a + r.valueUsd, 0); const exitUsd = known.reduce((a, r) => a + r.exit.usd, 0); const unknownUsd = rows.filter(r => r.exit.level === 'unknown').reduce((a, r) => a + r.valueUsd, 0);
  const day = priced.filter(h => fin(h.change24hPct) && h.change24hPct > -100); const dayUsd = day.reduce((a, h) => a + (h.valueUsd - h.valueUsd / (1 + h.change24hPct / 100)), 0); const dayBase = day.reduce((a, h) => a + h.valueUsd / (1 + h.change24hPct / 100), 0);
  const share = f => (total > 0 ? round(rows.filter(f).reduce((a, r) => a + (r.valueUsd || 0), 0) / total * 100) : null); const top = rows.filter(r => pos(r.valueUsd));
  const held = fin(bal?.totalHoldings) ? Math.max(bal.totalHoldings, list.length) : list.length;
  return { rows: rows.slice(0, rules.shown), rest: { count: Math.max(0, held - Math.min(rows.length, rules.shown)), valueUsd: round(Math.max(0, total - rows.slice(0, rules.shown).reduce((a, r) => a + (r.valueUsd || 0), 0))) },
    totals: { valueUsd: round(total), holdings: held, read: list.length, priced: priced.length, unpriced: list.length - priced.length, dayUsd: day.length ? round(dayUsd) : null, dayPct: dayBase > 0 ? round(dayUsd / dayBase * 100) : null,
      exitUsd: known.length ? round(exitUsd) : null, exitOfUsd: known.length ? round(knownUsd) : null, exitPct: knownUsd > 0 ? round(exitUsd / knownUsd * 100) : null, exitUnknownUsd: round(unknownUsd) },
    allocation: { top: top[0] ? { mint: top[0].mint, symbol: top[0].symbol, pct: top[0].sharePct } : null, top3Pct: total > 0 ? round(top.slice(0, 3).reduce((a, r) => a + r.valueUsd, 0) / total * 100) : null, solPct: share(r => r.type === 'native' || r.mint === WSOL), dollarsPct: share(r => Boolean(DOLLARS[r.mint])) } };
}

// ---------------------------------------------------------------- what it did
/** The week's swaps and transfers as one list, the newest first. A transfer that is a leg of a swap already listed is not said twice. Pure. */
export function readActivity(trades, transfers, names = new Map(), rules = WALLET_RULES) {
  const sym = m => names.get(m) || (m === WSOL ? 'SOL' : DOLLARS[m] || ''); const tx = new Set((trades || []).map(t => t.tx).filter(Boolean)); const out = [];
  for (const t of trades || []) out.push({ kind: 'swap', at: t.at, tx: t.tx, gave: { mint: t.gaveMint, symbol: sym(t.gaveMint), amount: t.gaveAmount }, got: { mint: t.gotMint, symbol: sym(t.gotMint), amount: t.gotAmount }, usd: round(t.usd), dex: t.dex });
  for (const x of transfers || []) { if (x.tx && tx.has(x.tx)) continue; out.push({ kind: x.direction === 'out' ? 'out' : 'in', at: x.at, tx: x.tx, mint: x.mint, symbol: x.symbol || sym(x.mint), amount: x.amount, other: x.direction === 'out' ? x.to : x.from }); }
  out.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)); const n = k => out.filter(x => x.kind === k).length;
  return { rows: out.slice(0, rules.activity), more: Math.max(0, out.length - rules.activity), swaps: n('swap'), in: n('in'), out: n('out'), lastAt: out[0]?.at ?? null };
}

// ---------------------------------------------------------------- the findings and the verdict
const ORDER = { bad: 0, warn: 1, good: 2, info: 3 };
/**
 * Every fact worth a line, with its level and its source. Pure. `f` is { holdings (readHoldings), pnl, activity, came, now }, each part
 * null when it was not read.
 *   bad    most of what the wallet says it is worth could not be sold for it
 *   warn   something to weigh: a holding too large for its pools, one token carrying the wallet
 *   good   a check that came back clean
 *   info   a fact with no judgement in it
 */
export function walletFindings(f, rules = WALLET_RULES) {
  const out = []; const add = (id, level, title, text, source) => out.push({ id, level, title, text, source }); const h = f.holdings; const now = f.now ?? nowS(); if (!h) return out; const t = h.totals;
  if (!t.read) { add('empty', 'info', 'Nothing here', 'This address holds no token Coingecko can see on Solana. If it is a token or a pool and not a wallet, read it as one.', 'Coingecko'); return out; }
  add('worth', 'info', `${money(t.valueUsd)} at the last prices`, `${plural(t.holdings, 'token', 'tokens')}, ${t.priced} with a price${fin(t.dayPct) ? `; what it holds now is ${t.dayPct >= 0 ? 'up' : 'down'} ${pctText(Math.abs(t.dayPct))} over a day` : ''}.`, 'Coingecko');
  if (fin(t.exitPct) && t.exitOfUsd >= rules.dustUsd) {
    const lvl = t.exitPct < rules.outBadPct ? 'bad' : t.exitPct < rules.outWarnPct ? 'warn' : 'good'; const part = t.exitUnknownUsd >= rules.dustUsd ? ` (${money(t.exitUnknownUsd)} more has no pool figure and is left out)` : '';
    add('exit', lvl, lvl === 'good' ? 'Nearly all of it could be sold at these prices' : `About ${money(t.exitUsd)} of ${money(t.exitOfUsd)} could come out`, `Sold into the pools as they stand, about ${money(t.exitUsd)} of the ${money(t.exitOfUsd)} would come out (${pctText(t.exitPct)})${part}. An estimate from the dollars in each token's pools.`, 'Lens, from Coingecko\'s pool figures');
  }
  for (const r of h.rows.filter(x => (x.exit.level === 'stuck' || x.exit.level === 'heavy') && x.valueUsd >= rules.lineUsd).slice(0, 3))
    add(`out:${r.mint}`, 'warn', `${r.symbol || cut(r.mint)}: larger than its pools can pay`, `${money(r.valueUsd)} of ${r.symbol || cut(r.mint)} at the last price, and ${money(r.poolsUsd)} in all its pools: selling it all would give up about ${pctText(r.exit.lossPct)}.`, 'Lens, from Coingecko\'s pool figures');
  const top = h.allocation.top; if (top && fin(top.pct) && top.pct >= rules.oneWarnPct && t.valueUsd >= rules.lineUsd) { const row = h.rows.find(r => r.mint === top.mint); const plain = row && (row.type === 'native' || row.mint === WSOL || DOLLARS[row.mint]);
    add('one', plain ? 'info' : 'warn', `${pctText(top.pct)} of it is ${top.symbol || cut(top.mint)}`, plain ? `${top.symbol} is ${pctText(top.pct)} of what this wallet holds.` : `One token, ${top.symbol || cut(top.mint)}, is ${pctText(top.pct)} of what this wallet holds: its price is most of the wallet's value.`, 'Coingecko'); }
  if (t.unpriced > 0) add('unpriced', 'info', `${plural(t.unpriced, 'token has', 'tokens have')} no price`, `Coingecko has no price for ${plural(t.unpriced, 'token', 'tokens')} here: ${t.unpriced === 1 ? 'it counts' : 'they count'} as nothing, not as a guess.`, 'Coingecko');
  if (f.pnl) { const p = f.pnl; const sign = v => `${v >= 0 ? '+' : '-'}${money(Math.abs(v))}`;
    if (fin(p.realizedUsd) || fin(p.unrealizedUsd)) add('pnl', 'info', `${fin(p.realizedUsd) && p.realizedUsd !== 0 ? `${sign(p.realizedUsd)} taken out` : 'Nothing taken out yet'}${fin(p.unrealizedUsd) && p.unrealizedUsd !== 0 ? `, ${sign(p.unrealizedUsd)} on paper` : ''}`, `Coingecko's count over the ${plural(p.tokens ?? p.stats?.length ?? 0, 'token', 'tokens')} this wallet swapped${p.complete === false ? ' (the ones it made the most on were read)' : ''}. A token that came in by transfer has no buying price in it.`, 'Coingecko'); }
  if (f.came && f.came.length) add('came', 'info', `${plural(f.came.length, 'holding', 'holdings')} came in by transfer`, `${f.came.slice(0, 4).map(x => x.symbol || cut(x.mint)).join(', ')}${f.came.length > 4 ? ' and others' : ''} arrived this week by transfer, and Coingecko has no swap in which this wallet bought ${f.came.length === 1 ? 'it' : 'them'}.`, 'Coingecko');
  if (f.activity) { const a = f.activity; const moves = a.swaps + a.in + a.out + (a.more || 0);
    add('activity', 'info', moves ? `${plural(a.swaps, 'swap', 'swaps')} in ${rules.days} days` : `Nothing moved in ${rules.days} days`, moves ? `${plural(a.swaps, 'swap', 'swaps')}, ${a.in} in and ${a.out} out by transfer${fin(a.lastAt) ? `; the last ${span(Math.max(0, now - a.lastAt))} ago` : ''}.` : `No swap and no token transfer in the last ${rules.days} days.`, 'Coingecko'); }
  return out.map((x, i) => ({ ...x, i })).sort((a, b) => ORDER[a.level] - ORDER[b.level] || a.i - b.i).map(({ i, ...x }) => x);
}
/** The findings counted. Pure. A wallet that holds nothing, or one whose way out could not be estimated, is not called clean. */
export function walletVerdict(findings, gaps = []) {
  const n = l => findings.filter(x => x.level === l).length; const bad = n('bad'), warn = n('warn'), good = n('good'); const has = id => findings.some(x => x.id === id);
  const level = bad ? 'bad' : warn ? 'warn' : has('empty') || !has('exit') ? 'unknown' : 'good'; const lead = findings.filter(x => x.level === (bad ? 'bad' : 'warn')).slice(0, 2).map(x => x.title);
  const headline = level === 'bad' ? 'Worth less than it says' : level === 'warn' ? (warn === 1 ? 'One thing to weigh' : `${warn} things to weigh`) : level === 'good' ? 'What it says it is worth, it could sell' : has('empty') ? 'Nothing to read' : 'Too little to go on';
  const summary = level === 'unknown' ? (has('empty') ? 'This address holds nothing Coingecko can see on Solana.' : `What this wallet could sell for could not be estimated${gaps.length ? ` (${gaps.length} part${gaps.length === 1 ? '' : 's'} missing)` : ''}.`) : level === 'good' ? findings.find(x => x.id === 'exit').text : `${lead.join('. ')}.`;
  return { level, headline, summary, counts: { bad, warn, good, info: n('info'), gaps: gaps.length }, incomplete: gaps.length > 0, note: WALLET_NOTE };
}

// ---------------------------------------------------------------- one wallet, read
const views = new Map(); const inflight = new Map();
/** Forget every reading (tests). */
export function lensWalletReset() { views.clear(); inflight.clear(); }
const keptMs = () => Math.max(10, Math.min(900, Number(_deps.env().LENS_WALLET_SEC) || 60)) * 1000;
const part = async (what, p) => { try { return { ok: true, value: await p }; } catch (e) { return { ok: false, what, error: publicError(e), refused: e?.status === 401 || e?.status === 403 }; } };
const gapOf = (r, what) => (r.ok ? '' : r.refused ? `Coingecko refuses this server's key for the wallet's ${what} (${r.error}).` : `The wallet's ${what} could not be read just now: ${r.error}`);
async function readWallet(address, ctx) {
  CG.walletGate(); const rules = WALLET_RULES;
  const [bal, pn, tr, tf] = await Promise.all([CG.walletBalances(address, { pages: rules.pages }), part('PnL', CG.walletPnl(address)), part('trades', CG.walletTrades(address, { perPage: 100 })), part('transfers', CG.walletTransfers(address, { perPage: 100 }))]);
  const stats = new Map((pn.ok ? pn.value.stats : []).map(x => [x.mint, x])); const holdings = readHoldings(bal, stats); const gaps = [gapOf(pn, 'PnL'), gapOf(tr, 'trades'), gapOf(tf, 'transfers')].filter(Boolean);
  if (!bal.complete) gaps.push(`This wallet holds more than ${bal.holdings.length} tokens: the ${bal.holdings.length} most valuable were read, and Coingecko's total still counts the rest.`);
  if (tr.ok && !tr.value.complete) gaps.push(`More than ${tr.value.trades.length} swaps in ${rules.days} days: the latest ${tr.value.trades.length} were read.`); if (tf.ok && !tf.value.complete) gaps.push(`More than ${tf.value.transfers.length} transfers in ${rules.days} days: the latest ${tf.value.transfers.length} were read.`);
  const names = new Map(); for (const h of bal.holdings) if (h.symbol) names.set(h.mint, h.symbol); for (const x of stats.values()) if (x.symbol && !names.has(x.mint)) names.set(x.mint, x.symbol); if (tf.ok) for (const x of tf.value.transfers) if (x.symbol && !names.has(x.mint)) names.set(x.mint, x.symbol);
  const activity = tr.ok || tf.ok ? readActivity(tr.ok ? tr.value.trades : [], tf.ok ? tf.value.transfers : [], names) : null;
  /* a holding that came in by transfer this week and that the wallet never bought in a swap Coingecko indexed */
  const swapped = new Set(tr.ok ? tr.value.trades.map(t => t.gotMint) : []); const came = pn.ok && tf.ok ? holdings.rows.filter(r => r.type !== 'native' && !DOLLARS[r.mint] && !stats.has(r.mint) && !swapped.has(r.mint) && tf.value.transfers.some(x => x.direction === 'in' && x.mint === r.mint)).map(r => ({ mint: r.mint, symbol: r.symbol })) : [];
  const best = pn.ok ? [...pn.value.stats].filter(x => pos(x.realizedUsd)).sort((a, b) => b.realizedUsd - a.realizedUsd).slice(0, 3) : []; const worst = pn.ok ? [...pn.value.stats].filter(x => fin(x.realizedUsd) && x.realizedUsd < 0).sort((a, b) => a.realizedUsd - b.realizedUsd).slice(0, 3) : [];
  const line = x => ({ mint: x.mint, symbol: x.symbol, realizedUsd: x.realizedUsd, unrealizedUsd: x.unrealizedUsd, boughtUsd: x.boughtUsd, soldUsd: x.soldUsd });
  const pnl = pn.ok ? { realizedUsd: pn.value.realizedUsd, unrealizedUsd: pn.value.unrealizedUsd, tokens: pn.value.tokens, complete: pn.value.complete, best: best.map(line), worst: worst.map(line) } : null;
  const findings = walletFindings({ holdings, pnl, activity, came, now: nowS() }); const verdict = walletVerdict(findings, gaps);
  return { ok: true, kind: 'wallet', ...(ctx.demo ? { demo: true } : {}), address, at: nowS(), updatedAt: bal.updatedAt, verdict, findings, totals: holdings.totals, allocation: holdings.allocation, holdings: holdings.rows, rest: holdings.rest, pnl, activity, came, gaps, read: { pnl: pn.ok, trades: tr.ok, transfers: tf.ok },
    rules: { okPct: WALLET_RULES.okPct, stuckPct: WALLET_RULES.stuckPct, days: WALLET_RULES.days }, source: 'Coingecko wallet endpoints (balances, PnL, trades, transfers)', attribution: attribution() };
}
/**
 * The whole thing: whatever was scanned, read as a wallet. `ctx.demo` marks a demo server.
 * Throws a LensError that says what to do next when nothing in the scan is an address; a Coingecko error when the holdings cannot be
 * read at all (the reading stands on them: PnL, trades and transfers that cannot be read are lines in `gaps`).
 */
export async function lensWallet(input, ctx = {}) {
  const scan = parseWallet(input); if (scan.kind !== 'wallet') throw new LensError(scan.reason, { status: 400, code: 'NOTHING' }); const a = scan.address; const scanned = { kind: 'wallet', from: scan.from };
  /* the wallet endpoints are a paid plan's: a Demo key is not asked at all (each ask would be one of its 10,000 calls a month, spent on a refusal) */
  const cfg = CG.cgConfig(_deps.env()); if (cfg.configured && cfg.plan === 'demo') throw new LensError('Reading a wallet needs a paid Coingecko plan (Analyst or above): this server runs on a Demo key.', { status: 403, code: 'PLAN' });
  const hit = views.get(a); if (hit && _deps.now() - hit.at < keptMs()) return { ...hit.view, cached: true, scanned };
  if (inflight.has(a)) return { ...(await inflight.get(a)), scanned };
  const run = readWallet(a, ctx).then(view => { if (views.size >= 400) views.clear(); views.set(a, { at: _deps.now(), view }); return view; }).finally(() => inflight.delete(a));
  inflight.set(a, run); return { ...(await run), scanned };
}
/** Is the wallet reading on here, and where its levels turn (never the key). */
export function walletStatus() { const cfg = CG.cgConfig(_deps.env()); return { available: cfg.configured && cfg.plan !== 'demo', keptSec: keptMs() / 1000, perMin: CG.walletReadsPerMin(_deps.env()), perDay: CG.walletReadsPerDay(_deps.env()), readToday: CG.walletReadsToday(), rules: WALLET_RULES, note: WALLET_NOTE }; }
