// TEST FIXTURES: Coingecko's megafilter for coins (GET /coins/megafilter), answered from a list of hand-written coins. Nothing here is
// market data. This file imports nothing, so the fixtures of Parity (which must run without the dependencies installed) and of Lens
// and Watch (which are mirrored into the Seeker app's repository) can both stand on it.
const iso = s => new Date(s * 1000).toISOString();
const round2 = v => Math.round(v * 100) / 100;
const WINDOWS = ['1h', '24h', '7d', '14d', '30d']; const CHANGES = [...WINDOWS, '200d', '1y'];
const ORDERS = { market_cap: c => c.market_cap, volume: c => c.total_volume, fdv: c => c.fully_diluted_valuation, market_cap_fdv_ratio: c => c.market_cap_fdv_ratio, price: c => c.current_price, ...Object.fromEntries(WINDOWS.map(d => [`price_change_percentage_${d}`, c => c._ch[d]])) };
/**
 * The megafilter for coins as its reference page states it (docs.coingecko.com/reference/coins-megafilter, read on 11 December 2026): `vs_currency` is required; the
 * bounds are inclusive and in US dollars; a change bound needs its duration (a 400 without); a chain's filter leaves out coins of other chains and an unknown chain
 * answers an empty list; twenty coins a page in the order asked for (market cap, the largest first, by default; a coin with no figure for the order goes last), and
 * the count of all that match in the `total` header. The change by window comes back only for the windows `price_change_percentage` names.
 */
export function megafilterAnswer(all, q) {
  if (!q.get('vs_currency')) return { status: 400, body: { error: 'Missing parameter vs_currency' } };
  const n = k => (q.get(k) === null || q.get(k) === '' ? null : Number(q.get(k))); const dur = q.get('price_change_percentage_duration'); const cmin = n('price_change_percentage_min'), cmax = n('price_change_percentage_max');
  if ((cmin !== null || cmax !== null) && !WINDOWS.includes(dur)) return { status: 400, body: { error: 'price_change_percentage_duration is required when price_change_percentage_min or price_change_percentage_max is set' } };
  const order = q.get('order') || 'market_cap_desc'; const om = /^(.+)_(asc|desc)$/.exec(order); if (!om || !ORDERS[om[1]]) return { status: 400, body: { error: `invalid order ${order}` } };
  for (const k of ['market_cap_fdv_ratio_min', 'market_cap_fdv_ratio_max']) { const v = n(k); if (v !== null && !(v >= 0 && v <= 1)) return { status: 400, body: { error: `${k} must be between 0 and 1` } }; }
  const platform = q.get('asset_platform_id'), category = q.get('category'); const between = (v, lo, hi) => v !== null && v !== undefined && (lo === null || v >= lo) && (hi === null || v <= hi); const bounded = (lo, hi) => lo !== null || hi !== null;
  let rows = all.filter(c => (!platform || c._platform === platform) && (!category || c._cats.includes(category)) && !q.get('exchange_id'));
  for (const [k, pick] of [['market_cap_usd', c => c.market_cap], ['volume_usd', c => c.total_volume], ['price_usd', c => c.current_price], ['fdv_usd', c => c.fully_diluted_valuation], ['market_cap_fdv_ratio', c => c.market_cap_fdv_ratio]]) { const lo = n(`${k}_min`), hi = n(`${k}_max`); if (bounded(lo, hi)) rows = rows.filter(c => between(pick(c), lo, hi)); }
  if (bounded(cmin, cmax)) rows = rows.filter(c => between(c._ch[dur], cmin, cmax));
  const pick = ORDERS[om[1]]; const dir = om[2] === 'asc' ? 1 : -1; rows = [...rows].sort((a, b) => { const x = pick(a), y = pick(b); if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1; if (y === null || y === undefined) return -1; return (x - y) * dir; });
  const want = String(q.get('price_change_percentage') || '').split(',').map(s => s.trim()).filter(d => CHANGES.includes(d)); const page = Math.max(1, Number(q.get('page') || 1)); const total = rows.length;
  const body = rows.slice((page - 1) * 20, page * 20).map(({ _platform, _cats, _ch, ...c }) => ({ ...c, ...Object.fromEntries(want.map(d => [`price_change_percentage_${d}_in_currency`, _ch[d] ?? null])), ...(q.get('sparkline') === 'true' ? { sparkline_in_7d: { price: Array.from({ length: 24 }, (_, i) => c.current_price * (1 - (_ch['7d'] || 0) / 100 * (1 - i / 23))) } } : {}) }));
  return { status: 200, body, headers: { total: String(total), 'per-page': '20' } };
}
/** One coin in the megafilter's shape, from a fixture's own figures: `coin` is { mc, fdv, vol, ch: the change by window, cats: its category ids, rank }, `platform` the chain its token is on ('' for none). The fields with an underscore are what megafilterAnswer filters on and never sends. */
export function megafilterCoinOf({ id, symbol, name, image, price: px, supply, platform, coin: c }, t) {
  const d24 = c.ch['24h'] ?? null;
  return { _platform: platform, _cats: c.cats || [], _ch: c.ch, id, symbol: String(symbol).toLowerCase(), name, image, current_price: px, market_cap: c.mc, market_cap_rank: c.rank ?? null, fully_diluted_valuation: c.fdv, total_volume: c.vol, high_24h: px * 1.05, low_24h: px * 0.95,
    price_change_24h: d24 === null ? null : px - px / (1 + d24 / 100), price_change_percentage_24h: d24, market_cap_change_24h: d24 === null ? null : c.mc - c.mc / (1 + d24 / 100), market_cap_change_percentage_24h: d24, circulating_supply: c.mc / px, total_supply: supply, max_supply: supply,
    ath: px * 3, ath_change_percentage: -66.7, ath_date: iso(t - 200 * 86_400), atl: px / 10, atl_change_percentage: 900, atl_date: iso(t - 400 * 86_400), roi: null, last_updated: iso(t - 30), market_cap_fdv_ratio: round2(c.mc / c.fdv) };
}
