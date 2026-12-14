// TEST FIXTURES: Coingecko's four wallet endpoints, answered from a hand-written wallet. Nothing here is market data. This file
// imports nothing, so the Parity fixtures can use it where no dependency is installed (the workflow's `source` job), and the Lens
// fixtures use the same function: one stand-in for the wallet endpoints, not two that could drift apart.
//
// The shapes and the rules follow the reference pages (docs.coingecko.com/reference/onchain-wallets-overview, read on 14 December 2026):
//   GET /onchain/wallets/{address}/balances   networks (required), sort value_usd_desc|value_usd_asc, token_type native|non_native,
//                                             value_usd_min, reserve_in_usd_min, page, per_page (50 unless sent, 100 at most).
//                                             The totals cover what passed the filters; a token with no price has a null price and value;
//                                             a token that cannot be resolved has a null balance and its raw units
//   GET /onchain/wallets/{address}/pnl        networks (required), sort realized_pnl_usd_desc|unrealized_pnl_usd_desc|total_buy_usd_desc|
//                                             total_sell_usd_desc, page, per_page (100 unless sent, 300 at most)
//   GET /onchain/networks/{network}/wallets/{address}/trades      token, from, to, include_anomalous, cursor, per_page (100, 300 at most)
//   GET /onchain/networks/{network}/wallets/{address}/transfers   token, direction in|out, from, to, cursor, per_page
//                                             Both: `from` and `to` together or neither (one alone is a 400), a window of 30 days at most,
//                                             the last 7 days when neither is sent, newest first, `meta.next_cursor` null on the last page,
//                                             a cursor that is not one of theirs is a 400
const iso = s => new Date(s * 1000).toISOString();
const ok = body => ({ status: 200, body }); const bad = (status, title) => ({ status, body: { errors: [{ status: String(status), title }] } });
const str = v => (v === null || v === undefined ? null : String(v));
const stamp = v => { const s = String(v || ''); if (/^\d+$/.test(s)) return Number(s); const t = Date.parse(/T/.test(s) ? `${s.length === 16 ? `${s}:00` : s}Z`.replace(/ZZ$/, 'Z') : `${s}T00:00:00Z`); return Number.isFinite(t) ? Math.floor(t / 1000) : NaN; };

/**
 * The window a list is asked for, by the reference page's rules. → { from, to } in unix seconds, or { error } for a 400.
 */
function windowOf(q, t) {
  const f = q.get('from'), to = q.get('to'); if (!f && !to) return { from: t - 7 * 86_400, to: t };
  if (!f || !to) return { error: '`from` and `to` must be provided together' }; const a = stamp(f), b = stamp(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return { error: 'invalid date range' }; if (b - a > 30 * 86_400) return { error: 'the date range cannot exceed 30 days' };
  return { from: a, to: b };
}
/** A page of a list that pages by cursor: the cursor is the place to go on from, in a form nobody is meant to read. */
function pageOf(rows, q, max = 300, dflt = 100) {
  const per = Math.max(1, Math.min(max, Number(q.get('per_page')) || dflt)); const c = q.get('cursor'); let start = 0;
  if (c !== null && c !== '') { const m = /^fx_(\d+)_end$/.exec(c); if (!m) return { error: 'invalid cursor' }; start = Number(m[1]); }
  return { rows: rows.slice(start, start + per), next: start + per < rows.length ? `fx_${start + per}_end` : null };
}

/**
 * One of the four answers for one hand-written wallet.
 *   wallet.holdings   [{ mint, symbol, name, decimals, type ('native' or 'spl'), balance (null: could not be resolved), raw (when balance is null),
 *                        price (null: no price), change (24 h, percent), reserve (dollars in the token's pools), cg }]
 *   wallet.pnl        { tokens: [{ mint, symbol, name, decimals, realized, unrealized (null allowed), avgBuy, avgSell, buys, sells, bought, sold, boughtUsd, soldUsd }] }
 *   wallet.trades     [{ ago (seconds before now), kind, gave: [mint, amount, price], got: [mint, amount, price], usd, pool, dex, anomalous, tx }]
 *   wallet.transfers  [{ ago, dir ('in' | 'out'), mint, symbol, name, decimals, amount, other (the wallet on the other end), tx }]
 * `part` is 'balances' | 'pnl' | 'trades' | 'transfers'; `q` the request's URLSearchParams; `t` now in unix seconds.
 */
export function walletAnswer(wallet, address, part, q, t, network = 'solana') {
  const w = wallet || {}; const nets = String(q.get('networks') || '').split(',').filter(Boolean);
  if (part === 'balances') {
    if (!nets.length) return bad(400, 'networks is required'); const on = nets.includes(network);
    let rows = on ? (w.holdings || []).map(h => { const value = h.price === null || h.price === undefined || h.balance === null || h.balance === undefined ? null : h.balance * h.price; return { h, value }; }) : [];
    const type = q.get('token_type'); if (type === 'native') rows = rows.filter(r => r.h.type === 'native'); else if (type === 'non_native') rows = rows.filter(r => r.h.type !== 'native');
    const vmin = Number(q.get('value_usd_min')); if (vmin > 0) rows = rows.filter(r => r.value !== null && r.value >= vmin); const rmin = Number(q.get('reserve_in_usd_min')); if (rmin > 0) rows = rows.filter(r => Number(r.h.reserve) >= rmin);
    const asc = q.get('sort') === 'value_usd_asc'; rows.sort((a, b) => (asc ? 1 : -1) * ((a.value ?? -1) - (b.value ?? -1)));
    const total = rows.reduce((a, r) => a + (r.value || 0), 0); const per = Math.max(1, Math.min(100, Number(q.get('per_page')) || 50)); const page = Math.max(1, Number(q.get('page')) || 1);
    return ok({ data: { id: address, type: 'wallet_balance', attributes: { wallet_address: address, total_value_usd: String(total), total_holdings: rows.length, networks: rows.length ? [{ network, value_usd: String(total), holdings: rows.length, last_updated_at: iso(t - 40) }] : [],
      balances: rows.slice((page - 1) * per, page * per).map(({ h, value }) => ({ network, address: h.mint, token_type: h.type || 'spl', name: h.name, symbol: h.symbol, decimals: h.decimals ?? null, coingecko_coin_id: h.cg || null,
        balance_raw: h.raw !== undefined ? String(h.raw) : String(BigInt(Math.round((h.balance || 0) * 10 ** Math.min(6, h.decimals ?? 0))) * 10n ** BigInt(Math.max(0, (h.decimals ?? 0) - 6))), balance: str(h.balance),
        price_usd: str(h.price), value_usd: str(value), h24_price_change_percentage: str(h.change), total_reserve_in_usd: str(h.reserve) })) } } });
  }
  if (part === 'pnl') {
    if (!nets.length) return bad(400, 'networks is required'); const on = nets.includes(network); let rows = on ? [...(w.pnl?.tokens || [])] : [];
    const key = { realized_pnl_usd_desc: 'realized', unrealized_pnl_usd_desc: 'unrealized', total_buy_usd_desc: 'boughtUsd', total_sell_usd_desc: 'soldUsd' }[q.get('sort') || 'realized_pnl_usd_desc'] || 'realized'; rows.sort((a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity));
    const per = Math.max(1, Math.min(300, Number(q.get('per_page')) || 100)); const page = Math.max(1, Number(q.get('page')) || 1); const sum = k => rows.reduce((a, r) => a + (r[k] || 0), 0);
    return ok({ data: { id: address, type: 'wallet_pnl', attributes: { wallet_address: address, total_realized_pnl_usd: String(sum('realized')), total_unrealized_pnl_usd: String(sum('unrealized')), total_tokens: rows.length,
      networks: rows.length ? [{ network, realized_pnl_usd: String(sum('realized')), unrealized_pnl_usd: String(sum('unrealized')), tokens: rows.length }] : [],
      token_stats: rows.slice((page - 1) * per, page * per).map(x => ({ network, address: x.mint, name: x.name, symbol: x.symbol, decimals: x.decimals ?? null, realized_pnl_usd: String(x.realized ?? 0), unrealized_pnl_usd: str(x.unrealized), average_buy_price_usd: str(x.avgBuy ?? 0), average_sell_price_usd: str(x.avgSell ?? 0),
        total_buy_count: x.buys ?? 0, total_sell_count: x.sells ?? 0, total_buy_token_amount: String(x.bought ?? 0), total_sell_token_amount: String(x.sold ?? 0), total_buy_usd: String(x.boughtUsd ?? 0), total_sell_usd: String(x.soldUsd ?? 0) })) } } });
  }
  if (part === 'trades' || part === 'transfers') {
    const win = windowOf(q, t); if (win.error) return bad(400, win.error); const token = q.get('token') || '';
    if (part === 'trades') {
      let rows = (w.trades || []).map((x, i) => ({ x, i, at: t - x.ago })).filter(r => r.at >= win.from && r.at <= win.to); if (q.get('include_anomalous') !== 'true') rows = rows.filter(r => !r.x.anomalous);
      if (token) rows = rows.filter(r => r.x.gave[0] === token || r.x.got[0] === token); rows.sort((a, b) => b.at - a.at || a.i - b.i); const pg = pageOf(rows, q); if (pg.error) return bad(400, pg.error);
      return ok({ data: pg.rows.map(({ x, i, at }) => { const block = 300_000_000 - Math.floor(x.ago / 0.4); const tx = x.tx || `FxWalletTrade${i}`.padEnd(64, 'w'); return { id: `${network}_${block}_${tx}_${i}_${at}`, type: 'trade', attributes: { pool_address: x.pool || 'FxPool'.padEnd(44, '1'), pool_dex: x.dex || 'raydium-clmm', block_number: block, block_timestamp: iso(at), tx_hash: tx, tx_from_address: address, kind: x.kind,
        from_token_address: x.gave[0], to_token_address: x.got[0], from_token_amount: String(x.gave[1]), to_token_amount: String(x.got[1]), price_from_in_usd: String(x.gave[2]), price_to_in_usd: String(x.got[2]), price_from_in_currency_token: '1', price_to_in_currency_token: '1', volume_in_usd: String(x.usd), is_anomalous: Boolean(x.anomalous) } }; }), meta: { next_cursor: pg.next } });
    }
    let rows = (w.transfers || []).map((x, i) => ({ x, i, at: t - x.ago })).filter(r => r.at >= win.from && r.at <= win.to); const dir = q.get('direction'); if (dir === 'in' || dir === 'out') rows = rows.filter(r => r.x.dir === dir);
    if (token) rows = rows.filter(r => r.x.mint === token); rows.sort((a, b) => b.at - a.at || a.i - b.i); const pg = pageOf(rows, q); if (pg.error) return bad(400, pg.error);
    return ok({ data: pg.rows.map(({ x, i, at }) => { const block = 300_000_000 - Math.floor(x.ago / 0.4); const tx = x.tx || `FxWalletTransfer${i}`.padEnd(64, 'w'); const dec = x.decimals ?? 6; return { id: `${network}_${block}_${tx}_${i}`, type: 'token_transfer', attributes: { block_number: block, tx_hash: tx, direction: x.dir, token_address: x.mint,
      amount_raw: String(BigInt(Math.round(x.amount * 10 ** Math.min(6, dec))) * 10n ** BigInt(Math.max(0, dec - 6))), amount: String(x.amount), block_timestamp: iso(at), from_address: x.dir === 'in' ? x.other : address, to_address: x.dir === 'in' ? address : x.other, name: x.name, symbol: x.symbol, decimals: dec } }; }), meta: { next_cursor: pg.next } });
  }
  return bad(404, 'Not Found');
}
/** Which of the four a path asks for, and for which address: [part, address] or null. */
export function walletRoute(p, network = 'solana') {
  let m = /^\/onchain\/wallets\/([^/]+)\/(balances|pnl)$/.exec(p); if (m) return [m[2], decodeURIComponent(m[1])];
  m = new RegExp(`^/onchain/networks/${network}/wallets/([^/]+)/(trades|transfers)$`).exec(p); return m ? [m[2], decodeURIComponent(m[1])] : null;
}
