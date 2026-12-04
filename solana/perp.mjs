// 🎯 Conviction - the perp-backed launch module. "Fees that take a position."
//
// The creator picks a market, a side and a leverage tier at launch. Every round the module's share of the creator side is
// swapped to USDC and pushed into the coin's OWN isolated venue sub-account as collateral. The keeper runs a fixed policy:
//   open      once ≥ $20 of collateral has accrued → open at the chosen side × leverage
//   top-up    healthy position: add as collateral AND size (same leverage) · underwater: add as collateral ONLY
//   harvest   every time unrealized PnL rises 25% of collateral above the last high-water mark → close 20%,
//             realized profit leaves the venue and is split 50% holders · 30% coin buyback & burn · 20% $EMBER burn
//   liquidate the venue may liquidate a position; the keeper records it, notifies the Council, and reopens after $50 of fresh
//             collateral. Three liquidations in 30 days → the coin falls back to the Holders module.
// Caps: ≤ $1,000 new notional per tick · one venue action per coin per tick · Base tiers 2× / 3× / 5× only.
//
// VENUES. Every venue call goes through an adapter (§ venue). `paper` simulates fills at the venue's live mark price and is
// the default until EMBER_PERP_LIVE=1 - the whole product (launch, card, arena, ledger) runs on real prices while the live
// adapter is wired and verified on mainnet with the platform key. The policy is identical in both modes.
// EMBER_PERP_VENUE=jupiter (ui.74, the default): Jupiter Perpetuals against the JLP pool, markets SOL / ETH / wBTC, one derived wallet per
// coin (solana/perp-jupiter.mjs). EMBER_PERP_VENUE=phoenix: Phoenix Perpetuals (solana/perp-phoenix.mjs), its own market list.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';

export const PERP = {
  enabled: process.env.EMBER_PERP_ENABLED === '1', venue: /^phoenix$/i.test(String(process.env.EMBER_PERP_VENUE || '')) ? 'phoenix' : 'jupiter', live: process.env.EMBER_PERP_LIVE === '1',
  apiBase: String(process.env.EMBER_PERP_API || 'https://perp-api.phoenix.trade'),
  tiers: (process.env.EMBER_PERP_TIERS || '2,3,5').split(',').map(Number).filter(n => n >= 1 && n <= 10),
  openUsd: Number(process.env.EMBER_PERP_OPEN_USD || 20), reopenUsd: Number(process.env.EMBER_PERP_REOPEN_USD || 50),
  harvestStepPct: Number(process.env.EMBER_PERP_HARVEST_STEP_PCT || 25), harvestClosePct: Number(process.env.EMBER_PERP_HARVEST_CLOSE_PCT || 20),
  maxNotionalPerTick: Number(process.env.EMBER_PERP_MAX_NOTIONAL_TICK || 1000), maxLiquidations30d: Number(process.env.EMBER_PERP_MAX_LIQ_30D || 3),
  profitSplit: { holders: 0.5, burn: 0.3, ember: 0.2 },
  /* What happens to a position when a Council vote moves the coin OFF Conviction (live venue; paper always closes, nothing real is on a venue):
     block  = the vote is refused while the coin has money on the venue (default, safest)
     manage = the vote passes; the position keeps being harvested and watched, but is never closed and never topped up
     close  = the vote passes; the position is closed, the money withdrawn and handed to the new module. A failed step falls back to manage and retries. */
  unwind: ['block', 'manage', 'close'].includes(String(process.env.EMBER_PERP_UNWIND || '').toLowerCase()) ? String(process.env.EMBER_PERP_UNWIND).toLowerCase() : 'block',
  /* cross margin shares one account: a close asks for the coin's equity by Ember's ledger, less this cushion for fill slippage and fees, so it never takes another coin's collateral */
  unwindHaircutBps: Math.min(1000, Math.max(0, Number(process.env.EMBER_PERP_UNWIND_HAIRCUT_BPS ?? 100))),
};
const file = () => path.resolve(process.env.EMBER_PERP_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-perp.json'));
let state = null;
let stateMtime = 0;
const load = () => { let mt = 0; try { mt = fs.statSync(file()).mtimeMs; } catch {} if (!state || (mt && mt !== stateMtime)) { state = readJsonSafe(file(), null) || { coins: {}, markets: { at: 0, list: [] } }; stateMtime = mt; } return state; }; // re-read when another process (perp:step, the keeper) wrote it
const save = () => { try { fs.mkdirSync(path.dirname(file()), { recursive: true }); atomicWrite(file(), JSON.stringify(state)); try { stateMtime = fs.statSync(file()).mtimeMs; } catch {} } catch {} };
export const _resetForTest = () => { state = { coins: {}, markets: { at: 0, list: [] } }; try { stateMtime = fs.statSync(file()).mtimeMs; } catch { stateMtime = 0; } }; /* also pin the mtime, or the first load() re-reads whatever an earlier run left on disk */

// ---------------------------------------------------------------- markets
/** Markets the creator can pick. Fetched from the venue hourly; a built-in list keeps the launch studio working when the API is down. */
export const BUILTIN_MARKETS = [
  { symbol: 'BTC', name: 'Bitcoin', kind: 'crypto', maxLev: 40 }, { symbol: 'ETH', name: 'Ethereum', kind: 'crypto', maxLev: 25 }, { symbol: 'SOL', name: 'Solana', kind: 'crypto', maxLev: 25 },
  { symbol: 'HYPE', name: 'Hyperliquid', kind: 'crypto', maxLev: 10 }, { symbol: 'DOGE', name: 'Dogecoin', kind: 'crypto', maxLev: 10 }, { symbol: 'XRP', name: 'XRP', kind: 'crypto', maxLev: 10 }, { symbol: 'ZEC', name: 'Zcash', kind: 'crypto', maxLev: 10 }, { symbol: 'FARTCOIN', name: 'Fartcoin', kind: 'meme', maxLev: 5 },
  { symbol: 'NVDA', name: 'Nvidia', kind: 'stock', maxLev: 10 }, { symbol: 'TSLA', name: 'Tesla', kind: 'stock', maxLev: 10 }, { symbol: 'AAPL', name: 'Apple', kind: 'stock', maxLev: 10 }, { symbol: 'GOOGL', name: 'Alphabet', kind: 'stock', maxLev: 10 }, { symbol: 'MSFT', name: 'Microsoft', kind: 'stock', maxLev: 10 }, { symbol: 'META', name: 'Meta', kind: 'stock', maxLev: 10 }, { symbol: 'AMZN', name: 'Amazon', kind: 'stock', maxLev: 10 }, { symbol: 'SPCX', name: 'SpaceX (pre-IPO)', kind: 'stock', maxLev: 5 },
  { symbol: 'GOLD', name: 'Gold', kind: 'commodity', maxLev: 20 }, { symbol: 'SILVER', name: 'Silver', kind: 'commodity', maxLev: 10 }, { symbol: 'WTI', name: 'Crude oil', kind: 'commodity', maxLev: 10 },
];
let jupMarkets = null; /* filled on first import of the adapter; a static list, so the studio never waits on it */
export function marketList() { if (PERP.venue === 'jupiter') return jupMarkets || [{ symbol: 'SOL', name: 'Solana', kind: 'crypto', maxLev: 250 }, { symbol: 'ETH', name: 'Ethereum (wETH)', kind: 'crypto', maxLev: 250 }, { symbol: 'BTC', name: 'Bitcoin (wBTC)', kind: 'crypto', maxLev: 250 }]; const st = load(); return st.markets.list.length ? st.markets.list : BUILTIN_MARKETS; }
export function marketOf(symbol) { return marketList().find(m => m.symbol === String(symbol || '').toUpperCase()) || null; }
export async function refreshMarkets() {
  if (PERP.venue === 'jupiter') return marketList(); /* Jupiter's JLP markets are fixed: SOL, ETH, wBTC */
  const st = load(); if (Date.now() - (st.markets.at || 0) < 3_600_000) return marketList();
  try { const r = await fetch(`${PERP.apiBase}/v1/markets`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(String(r.status)); const j = await r.json(); const arr = Array.isArray(j) ? j : j.markets || j.data || [];
    const list = arr.map(m => ({ symbol: String(m.symbol || m.baseSymbol || m.name || '').replace(/[-_]?PERP$/i, '').toUpperCase(), name: String(m.name || m.symbol || ''), kind: /USD|USDT|USDC/.test(String(m.quoteSymbol || '')) && m.assetClass ? String(m.assetClass).toLowerCase() : BUILTIN_MARKETS.find(b => b.symbol === String(m.symbol || '').replace(/[-_]?PERP$/i, '').toUpperCase())?.kind || 'crypto', maxLev: Number(m.maxLeverage || m.max_leverage || 10), isolated: m.isolatedMargin !== false })).filter(m => m.symbol && m.isolated !== false);
    if (list.length) { st.markets = { at: Date.now(), list }; save(); } } catch { st.markets.at = Date.now() - 3_000_000; } // retry in 10 min
  return marketList();
}

// ---------------------------------------------------------------- policy (pure)
/* 🎯 ui.236: per-coin policy. A harvest preset picks when profit is skimmed and how hard; a profit preset picks where it goes.
 * 'standard' = the envs and the split Conviction always had, so every coin launched before this behaves exactly as before. */
export const PERP_HARVEST = { steady: { stepPct: 15, closePct: 35 }, degen: { stepPct: 60, closePct: 10 } };
export const harvestFor = c => PERP_HARVEST[String(c?.harvest || '')] || { stepPct: PERP.harvestStepPct, closePct: PERP.harvestClosePct };
export const PERP_PROFIT = { holders: { holders: 0.8, burn: 0.1, ember: 0.1 }, burner: { holders: 0.2, burn: 0.6, ember: 0.2 } };
export const profitFor = c => PERP_PROFIT[String(c?.profit || '')] || PERP.profitSplit;
/** Validate the creator's choice at launch. */
export function normalizePerp(input = {}) {
  const errors = []; if (!PERP.enabled) errors.push('Conviction is not open for launches yet'); const market = String(input.perpMarket || '').toUpperCase(); const side = String(input.perpSide || 'long').toLowerCase(); const lev = Number(input.perpLev || 3); const bps = Math.round(Number(input.convictionBps ?? 7000));
  const m = marketOf(market); if (!m) errors.push('perpMarket must be a market the venue lists');
  if (!['long', 'short'].includes(side)) errors.push('perpSide must be long or short');
  if (!PERP.tiers.includes(lev)) errors.push(`perpLev must be one of ${PERP.tiers.join(', ')}`); else if (m && lev > m.maxLev) errors.push(`${market} allows at most ${m.maxLev}×`);
  if (!(bps >= 5000 && bps <= 10_000)) errors.push('convictionBps must be between 5000 (50%) and 10000 (100%)');
  const harvest = String(input.perpHarvest || 'standard'); if (!['steady', 'standard', 'degen'].includes(harvest)) errors.push('perpHarvest must be steady, standard or degen');
  const profit = String(input.perpProfit || 'standard'); if (!['standard', 'holders', 'burner'].includes(profit)) errors.push('perpProfit must be standard, holders or burner');
  return { perpMarket: market, perpSide: side, perpLev: lev, convictionBps: Math.min(10_000, Math.max(5000, bps || 7000)), perpHarvest: harvest, perpProfit: profit, errors };
}
/** Unrealized PnL and equity of a position at a mark price. */
export function markPosition(pos, mark) {
  if (!pos || !pos.size) return { pnl: 0, equity: pos?.collateral || 0, notional: 0, liq: 0 };
  const dir = pos.side === 'long' ? 1 : -1; const pnl = (mark - pos.entry) * pos.size * dir; const equity = pos.collateral + pnl; const notional = pos.size * mark;
  const liq = pos.side === 'long' ? pos.entry * (1 - 1 / pos.lev * 0.95) : pos.entry * (1 + 1 / pos.lev * 0.95); // venue liquidates ~5% before equity hits zero
  return { pnl, equity, notional, liq };
}
/** One policy decision, given the coin's state, fresh USDC to add and the mark. Returns actions for the venue adapter. */
export function decide(coin, addUsd, mark, now = Math.floor(Date.now() / 1000)) {
  const a = []; const pos = coin.position; const liq30 = (coin.liquidations || []).filter(t => now - t < 30 * 86400).length;
  if (liq30 >= PERP.maxLiquidations30d) return { actions: [], fallback: true, reason: `${liq30} liquidations in 30 days` };
  if (!pos) { const reserve = (coin.reserve || 0) + addUsd; const need = (coin.liquidations || []).length ? PERP.reopenUsd : PERP.openUsd; if (reserve >= need) a.push({ type: 'open', collateral: reserve, side: coin.side, lev: coin.lev, mark }); else a.push({ type: 'reserve', usd: reserve }); return { actions: a }; }
  const mk = markPosition(pos, mark);
  // harvest first: unrealized rose harvestStepPct of collateral above the high-water mark → close harvestClosePct, realize
  const hv = harvestFor(coin); const hwm = pos.hwm || 0; const step = pos.collateral * hv.stepPct / 100;
  if (mk.pnl - hwm >= step && mk.pnl > 0) { const pct = hv.closePct / 100; a.push({ type: 'harvest', closePct: pct, realized: mk.pnl * pct, newHwm: mk.pnl * (1 - pct), mark }); }
  const parked = exposure(coin).venueReserveUsd; /* USDC deposited for a fill the venue never confirmed (ui.74): it joins the next top-up. USDC still in the platform wallet is deposited by step() first */
  if (addUsd + parked > 0) { const add = addUsd + parked; const underwater = mk.pnl < 0; const notionalAdd = underwater ? 0 : Math.min(add * pos.lev, PERP.maxNotionalPerTick); a.push({ type: 'topup', collateral: add, notionalAdd, underwater, mark, reserveUsed: parked }); }
  return { actions: a };
}
/** How much of a harvest may be paid out. On a live venue that is what verifiably LEFT it (`withdrawn`), never what was asked for (`realized`): a cross-margin
 *  withdrawal can be partial while other coins' positions need the collateral, and it can fail. Paper has no withdrawal. Pure. */
export function harvestRoutable(h, live) { const asked = Math.max(0, Number(h?.realized || 0)); if (!live || h?.withdrawn == null) return asked; return Math.min(asked, Math.max(0, Number(h.withdrawn || 0))); }
/** What a coin still has at stake. A live reserve is ON THE VENUE unless a deposit failed: only then is that amount counted in `reserveWallet` (USDC still in the
 *  platform wallet). The old `reserveOnVenue` flag was never set by a normal deposit, so it must not be trusted to mean "in the wallet". */
export function exposure(coin) { const open = Boolean(coin?.position); const reserveUsd = Math.max(0, Number(coin?.reserve || 0)); const walletUsd = Math.min(reserveUsd, Math.max(0, Number(coin?.reserveWallet || 0))); const venueReserveUsd = reserveUsd - walletUsd; return { open, reserveUsd, walletUsd, venueReserveUsd, onVenue: open || venueReserveUsd > 0, any: open || reserveUsd > 0 }; }
/** How a coin that has LEFT Conviction is handled. 'block' only refuses new votes, so a coin that is already out is still looked after. */
export const unwindMode = () => (!PERP.live || PERP.unwind === 'close') ? 'close' : 'manage';
/** Why the Council cannot change this coin's module right now ('' = it can). */
export function moduleChangeBlocked(coin) { return PERP.live && PERP.unwind === 'block' && exposure(coin).onVenue ? 'This coin still has money in its Conviction position. The position has to be closed before the Council can change the module.' : ''; }
/** One decision for a coin that left Conviction (pure). It NEVER opens and NEVER adds money. */
export function decideUnwind(coin, mark, mode = 'manage', now = Math.floor(Date.now() / 1000)) {
  const pos = coin?.position; const e = exposure(coin); const r = e.reserveUsd; const fromWallet = e.walletUsd > 0 ? [{ type: 'withdraw', usd: e.walletUsd, onVenue: false, mark }] : []; const idle = [...fromWallet, ...(e.venueReserveUsd > 0 ? [{ type: 'withdraw', usd: e.venueReserveUsd, onVenue: true, mark }] : [])];
  if (mode === 'close') { if (pos) { const equity = Math.max(0, markPosition(pos, mark).equity); return { actions: [{ type: 'close', unwind: true, equity, realized: equity * (1 - PERP.unwindHaircutBps / 10_000), mark }] }; } return { actions: idle, done: !idle.length }; }
  if (!pos) return { actions: fromWallet, done: !r }; /* manage: USDC that never reached the venue is released; a reserve ON the venue is left alone */
  return { actions: decide({ ...coin, liquidations: [] }, 0, mark, now).actions.filter(a => a.type === 'harvest') };
}
/** Apply venue-confirmed actions to the coin's state (pure). */
export function applyActions(coin, actions, now) {
  const c = { ...coin, position: coin.position ? { ...coin.position } : null, history: [...(coin.history || [])] };
  for (const x of actions) {
    if (x.type === 'reserve') { c.reserve = x.usd; }
    else if (x.type === 'open') { c.reserve = 0; c.reserveOnVenue = false; c.reserveWallet = 0; c.position = { side: x.side, lev: x.lev, collateral: x.collateral, size: x.collateral * x.lev / x.mark, entry: x.mark, hwm: 0, openedAt: now }; c.history.push({ at: now, type: 'open', usd: x.collateral, mark: x.mark, sig: x.sig }); if (x.lots) c.lots = String(x.lots); }
    else if (x.type === 'topup') { const p = c.position; if (x.reserveUsed > 0) { c.reserve = Math.max(0, (c.reserve || 0) - x.reserveUsed); if (!c.reserve) { c.reserveOnVenue = false; c.reserveWallet = 0; } } if (x.notionalAdd > 0) { const addSize = x.notionalAdd / x.mark; p.entry = (p.entry * p.size + x.mark * addSize) / (p.size + addSize); p.size += addSize; } p.collateral += x.collateral; c.history.push({ at: now, type: 'topup', usd: x.collateral, notional: x.notionalAdd, underwater: x.underwater, mark: x.mark, sig: x.sig }); if (x.lots && x.notionalAdd > 0 && BigInt(String(c.lots || '0')) > 0n) c.lots = (BigInt(String(c.lots)) + BigInt(String(x.lots))).toString(); } /* only ADD to a known count. A position opened before 1.34.1 has none: starting one here would be a partial figure that looks complete, and a close would then send a real order for a fraction of the position while the whole of it is booked as closed. Unknown stays 0 (close and harvest refuse) until npm run perp:lots stores the full figure */
    else if (x.type === 'harvest') { const p = c.position; p.size *= 1 - x.closePct; p.collateral *= 1 - x.closePct; p.hwm = x.newHwm; c.realized = (c.realized || 0) + x.realized; if (x.withdrawn != null && Number(x.withdrawn) < Number(x.realized) && c.position) c.position.collateral += Number(x.realized) - Math.max(0, Number(x.withdrawn)); /* profit the venue did not pay out is still on it, and still this coin's */ c.history.push({ at: now, type: 'harvest', usd: x.realized, mark: x.mark, sig: x.sig, split: x.split }); }
    else if (x.type === 'liquidated') { c.liquidations = [...(c.liquidations || []), now]; c.history.push({ at: now, type: 'liquidated', usd: c.position?.collateral || 0, mark: x.mark }); c.position = null; c.reserve = 0; c.reserveWallet = 0; c.lots = '0'; }
    else if (x.type === 'close') { const p = c.position; const mk = markPosition(p, x.mark); const prevReserve = Math.max(0, Number(c.reserve || 0)); const prevWallet = Math.min(prevReserve, Math.max(0, Number(c.reserveWallet || 0))); /* ui.78: a reserve that sat beside the position (USDC on the venue a fill never used, or in the wallet after a failed deposit) is not touched by the close order and stays booked; it used to be dropped from the books here */
      c.realized = (c.realized || 0) + Math.max(0, mk.pnl); c.history.push({ at: now, type: 'close', usd: mk.equity, mark: x.mark, sig: x.sig, ...(x.unwind ? { withdrawn: x.withdrawn || 0, withdrawSig: x.withdrawSig || '' } : {}) }); c.position = null; c.reserve = Math.max(0, mk.equity) + prevReserve;
      if (x.unwind) { const left = x.paper ? 0 : Math.max(0, (x.realized || 0) - (x.withdrawn || 0)); c.reserve = (left < 1 ? 0 : left) + (x.paper ? 0 : prevReserve); c.reserveWallet = x.paper ? 0 : prevWallet; c.reserveOnVenue = c.reserve - c.reserveWallet > 0; c.unwoundUsd = (c.unwoundUsd || 0) + (x.withdrawn || 0); } } /* whatever could not be withdrawn yet stays booked as a reserve ON the venue and is retried */
    else if (x.type === 'withdraw') { const got = x.paper ? 0 : Math.max(0, Number(x.withdrawn || 0)); const left = x.paper ? 0 : Math.max(0, (c.reserve || 0) - got); c.reserve = left < 1 ? 0 : left; if (!c.reserve) c.reserveOnVenue = false; c.reserveWallet = x.paper || !c.reserve ? 0 : x.local ? Math.max(0, (c.reserveWallet || 0) - got) : (c.reserveWallet || 0); c.unwoundUsd = (c.unwoundUsd || 0) + got; if (got > 0) c.history.push({ at: now, type: 'withdraw', usd: got, sig: x.sig || '' }); }
  }
  if (c.history.length > 200) c.history = c.history.slice(-200); return c;
}

// ---------------------------------------------------------------- venue adapters
/** Live mark price for a market symbol. Venue API first; falls back to Jupiter for assets that exist as Solana tokens. */
export async function markPrice(symbol) {
  const s = String(symbol).toUpperCase();
  if (PERP.venue !== 'jupiter') try { const r = await fetch(`${PERP.apiBase}/v1/markets/${encodeURIComponent(s + '-PERP')}/ticker`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) }); if (r.ok) { const j = await r.json(); const p = Number(j.markPrice || j.mark || j.price || j.last || 0); if (p > 0) return p; } } catch {}
  try { const { jupiterUsdPrice, loadQuoteRegistry } = await import('./dbc.mjs'); const MINTS = { SOL: 'So11111111111111111111111111111111111111112', BTC: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', ETH: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs' };
    let mint = MINTS[s]; if (!mint) { const q = loadQuoteRegistry().quotes.find(x => String(x.ticker || '').toUpperCase().replace(/X$/, '') === s || String(x.ticker || '').toUpperCase() === s); mint = q?.mint; }
    if (mint) { const p = await jupiterUsdPrice(mint); if (p > 0) return p; } } catch {}
  return 0;
}
const adapters = {
  /** Paper venue: fills at mark, no chain calls. Position lives only in our state; `sig` is empty so the UI marks it as simulated. */
  paper: { name: 'paper', async ensureAccount() { return { account: 'paper' }; }, async deposit() { return { sig: '' }; }, async execute(actions) { return actions.map(a => ({ ...a, sig: '' })); }, async checkLiquidated(coin, mark) { const mk = markPosition(coin.position, mark); return coin.position && mk.equity <= coin.position.collateral * 0.05; }, explorer(coin) { return ''; } },
  /** Phoenix Perpetuals (program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih). One ISOLATED sub-account per coin under the platform
   *  authority: trader PDA = [pda_index, subaccount_index]. The SDK calls below are the spike: they must be wired and verified on
   *  mainnet with the platform key before EMBER_PERP_LIVE=1 is set; until then every call refuses loudly rather than pretending. */
  phoenix: {
    name: 'phoenix',
    async ensureAccount(coin) { throw new Error('phoenix adapter: ensureAccount not wired. Run the spike (see solana/perp.mjs)'); },
    async deposit(coin, usd) { throw new Error('phoenix adapter: deposit not wired'); },
    async execute(actions, coin) { throw new Error('phoenix adapter: execute not wired'); },
    async checkLiquidated(coin, mark) { throw new Error('phoenix adapter: checkLiquidated not wired'); },
    explorer(coin) { return coin.account ? `https://phoenix.trade/account/${coin.account}` : ''; },
  },
};
let liveAdapter = null, liveAdapterError = '', testVenue = null;
export const _setVenueForTest = v => { testVenue = v; };
if (PERP.venue === 'jupiter') { try { const J = await import('./perp-jupiter.mjs'); liveAdapter = J.jupiterAdapter; jupMarkets = J.JUP_MARKETS; } catch (e) { liveAdapterError = String(e?.message || e); console.log(`  🎯 live Jupiter adapter failed to load: ${liveAdapterError.slice(0, 160)}`); } }
else try { liveAdapter = (await import('./perp-phoenix.mjs')).phoenixAdapter; } catch (e) { liveAdapterError = String(e?.message || e); console.log(`  🎯 live Phoenix adapter failed to load: ${liveAdapterError.slice(0, 160)}`); }
export const liveVenueStatus = () => ({ loaded: Boolean(liveAdapter), error: liveAdapterError });
/** A coin keeps the venue it opened on (ui.74): a Phoenix coin stays on Phoenix after the default moved to Jupiter, and the other way round. */
let otherAdapter = null, otherAdapterError = '';
export const venueFor = coin => { const want = String(coin?.venue || ''); if (testVenue || !PERP.live || !want || want === 'paper' || want === PERP.venue) return venue(); if (otherAdapter?.name === want) return otherAdapter; if (!otherAdapterError) { import(want === 'phoenix' ? './perp-phoenix.mjs' : './perp-jupiter.mjs').then(m => { otherAdapter = want === 'phoenix' ? m.phoenixAdapter : m.jupiterAdapter; }).catch(e => { otherAdapterError = String(e?.message || e); }); } return otherAdapter?.name === want ? otherAdapter : { ...adapters.phoenix, name: want, async deposit() { throw new Error(`${want} adapter not loaded yet${otherAdapterError ? `: ${otherAdapterError}` : ' (loading, retry next tick)'}`); }, async execute() { throw new Error(`${want} adapter not loaded yet${otherAdapterError ? `: ${otherAdapterError}` : ' (loading, retry next tick)'}`); }, async checkLiquidated() { return false; }, async ensureAccount() { throw new Error(`${want} adapter not loaded yet`); } }; };
export const venue = () => { if (testVenue) return testVenue; if (!PERP.live) return adapters.paper; if (liveAdapter) return liveAdapter; return { ...adapters.phoenix, name: PERP.venue, async deposit() { throw new Error(`live ${PERP.venue} adapter not loaded: ${liveAdapterError || 'unknown import error'}. Run: npm ls @ellipsis-labs/rise`); }, async execute() { throw new Error(`live Phoenix adapter not loaded: ${liveAdapterError || 'unknown import error'}`); } }; };

// ---------------------------------------------------------------- per-coin engine
export function coinState(pool) { const st = load(); return st.coins[pool] || null; }
/** 🧹 ui.304: every coin the module ever booked (the sweep walks them all). */
export function allCoins() { return Object.values(load().coins || {}); }
export function ensureCoin(l) { const st = load(); if (!st.coins[l.pool]) { st.coins[l.pool] = { pool: l.pool, mint: l.mint, symbol: l.symbol, market: l.perpMarket, side: l.perpSide, lev: l.perpLev, convictionBps: l.convictionBps || 7000, harvest: l.perpHarvest || 'standard', profit: l.perpProfit || 'standard', reserve: 0, position: null, realized: 0, paidHoldersUsd: 0, burnUsd: 0, emberUsd: 0, history: [], liquidations: [], account: '', venue: venue().name, createdAt: Math.floor(Date.now() / 1000) }; save(); } return st.coins[l.pool]; }
/**
 * One round for a Conviction coin: `addUsd` is the USDC this round pushed into the position (0 on a mark-only tick).
 * Returns what happened; realized profit (if any) is returned for the caller to route 50/30/20 and record.
 */
export async function step(l, addUsd = 0, { log = () => {}, unwind = '', mark: markIn = 0, migration = false } = {}) {
  if (unwind) addUsd = 0; /* a coin that left Conviction never gets new money */
  const st = load(); const coin = unwind ? st.coins[l.pool] : ensureCoin(l); if (!coin) return { idle: true, unwound: { venueUsd: 0, localUsd: 0, done: true } }; const now = Math.floor(Date.now() / 1000);
  // ui.78: while a venue migration is under way only the migration itself may touch the venue. Fresh USDC a fee round brings is booked as a wallet reserve
  // (it is still in the platform wallet) and joins the position on the new venue once the migration is done.
  if (migrationActive(coin) && !migration) { if (addUsd > 0) { coin.reserve = (coin.reserve || 0) + addUsd; coin.reserveWallet = (coin.reserveWallet || 0) + addUsd; save(); } return { idle: true, skipped: `venue migration in progress (${coin.migration.from} → ${coin.migration.to}, stage ${coin.migration.stage})`, reserve: coin.reserve }; }
  const v = venueFor(coin); if (!coin.venue) coin.venue = v.name;
  const mark = markIn > 0 ? markIn : await markPrice(coin.market); if (!(mark > 0)) { if (addUsd > 0) { coin.reserve = (coin.reserve || 0) + addUsd; coin.reserveWallet = (coin.reserveWallet || 0) + addUsd; save(); } return { skipped: 'no mark price', reserve: coin.reserve }; }
  if (coin.position && await v.checkLiquidated(coin, mark)) { st.coins[l.pool] = applyActions(coin, [{ type: 'liquidated', mark }], now); save(); log(`  🎯 ${l.symbol}: position liquidated at ${mark}`); return { liquidated: true, mark }; }
  // remember the venue's own liquidation price for the card, so it never shows the optimistic formula estimate once the position has drifted
  if (coin.position && typeof v.livePosition === 'function') { try { const lp = await v.livePosition(coin); if (lp?.liq > 0) { coin.venueLiq = lp.liq; coin.venueLiqAt = now; } } catch {} }
  if (!unwind && PERP.live && coin.position && exposure(coin).walletUsd > 0) { const owed = exposure(coin).walletUsd; try { await v.deposit(coin, owed); coin.reserveWallet = 0; coin.reserveOnVenue = true; coin.lastError = ''; } catch (e) { coin.lastError = `deposit (retry of parked $${Number(owed).toFixed(2)}): ${String(e?.message || e).slice(0, 140)}`; coin.lastErrorAt = now; } } /* ui.74: parked wallet USDC reaches the venue before the top-up is sized */
  const d = unwind ? decideUnwind(coin, mark, unwind, now) : decide(coin, addUsd, mark, now);
  if (d.fallback) { save(); return { fallback: true, reason: d.reason, mark }; }
  if (!d.actions.length) { coin.lastMark = mark; coin.lastMarkAt = now; if (coin.lastError && /no position sub-account/.test(coin.lastError)) { coin.lastError = ''; coin.lastErrorAt = 0; } /* a stale guard message clears on any clean idle step */ if (coin.position) { const mk1 = markPosition(coin.position, mark); coin.marks = [...(coin.marks || []), { t: now, p: coin.position.collateral ? (mk1.pnl / coin.position.collateral) * 100 : 0 }].slice(-40); } save(); return { idle: true, mark, ...(unwind ? { unwound: { venueUsd: 0, localUsd: 0, done: Boolean(d.done) } } : {}) }; }
  if (addUsd > 0 && !coin.account) { try { const acc = await v.ensureAccount(coin); coin.account = acc.account || ''; } catch (e) { coin.reserve = (coin.reserve || 0) + addUsd; coin.reserveWallet = (coin.reserveWallet || 0) + addUsd; save(); return { error: String(e?.message || e), mark }; } }
  if (addUsd > 0) { try { await v.deposit(coin, addUsd); coin.lastError = ''; } catch (e) { coin.reserve = (coin.reserve || 0) + addUsd; coin.reserveWallet = (coin.reserveWallet || 0) + addUsd; coin.lastError = `deposit: ${String(e?.message || e).slice(0, 140)}`; coin.lastErrorAt = now; save(); return { error: String(e?.message || e), mark }; } }
  // money parked by an earlier FAILED deposit is still in the platform wallet: put exactly that on the venue before deciding to open. (Until 1.34.1 this keyed off
  // `reserveOnVenue`, which a normal deposit never set, so a reserve built over two rounds was deposited twice, the second time out of the wallet's other USDC.)
  if (!unwind && !coin.position && exposure(coin).walletUsd > 0 && PERP.live) { const owed = exposure(coin).walletUsd; try { await v.deposit(coin, owed); coin.reserveWallet = 0; coin.reserveOnVenue = true; coin.lastError = ''; } catch (e) { coin.lastError = `deposit (retry of parked $${Number(owed).toFixed(2)}): ${String(e?.message || e).slice(0, 140)}`; coin.lastErrorAt = now; save(); return { error: String(e?.message || e), mark }; } }
  const local = d.actions.filter(a => a.type === 'withdraw' && !a.onVenue); const viaVenue = d.actions.filter(a => !local.includes(a));
  let done; try { done = [...(viaVenue.length ? await v.execute(viaVenue, coin) : []), ...local.map(a => ({ ...a, sig: '', withdrawn: a.usd, local: true }))]; if (!PERP.live) done = done.map(x => (x.type === 'close' && x.unwind) || x.type === 'withdraw' ? { ...x, paper: true, withdrawn: 0 } : x);
    const ghost = PERP.live ? done.find(x => (x.type === 'close' || x.type === 'harvest') && !x.sig) : null; /* the adapter answers a position it has no lot count for with { sig: '', realized: 0 } and sends nothing */
    if (ghost) throw new Error(`the venue sent no ${ghost.type} order${BigInt(String(coin.lots || '0')) > 0n ? '' : ' (no lot count on record for this position, see npm run perp:lots)'}. Nothing was booked`);
    coin.lastError = ''; coin.lastErrorAt = 0; save(); } catch (e) { if (addUsd > 0 && PERP.live) { coin.reserve = (coin.reserve || 0) + addUsd; coin.reserveOnVenue = true; } /* ui.74: the deposit went through, the fill did not: the money is on the venue side and joins the next open / top-up, never forgotten */ coin.lastError = `${d.actions.map(a => a.type).join('+')}: ${String(e?.message || e).slice(0, 140)}`; coin.lastErrorAt = now; save(); return { error: String(e?.message || e), mark }; }
  const harvest = done.find(x => x.type === 'harvest'); if (harvest) { const got = harvestRoutable(harvest, PERP.live); harvest.routable = got; const px = profitFor(coin); harvest.split = { holders: got * px.holders, burn: got * px.burn, ember: got * px.ember }; }
  const next = applyActions(coin, done, now); const mk2 = markPosition(next.position, mark); next.marks = [...(coin.marks || []), { t: now, p: next.position?.collateral ? (mk2.pnl / next.position.collateral) * 100 : 0 }].slice(-40);
  st.coins[l.pool] = { ...next, lastMark: mark, lastMarkAt: now }; save();
  const out = { actions: done, mark, harvest: harvest ? harvest.split : null, position: st.coins[l.pool].position };
  if (unwind) { const sum = f => done.filter(f).reduce((n, x) => n + Math.max(0, Number(x.withdrawn || 0)), 0); out.unwound = { venueUsd: sum(x => !x.local && !x.paper && (x.type === 'close' || x.type === 'withdraw')), localUsd: sum(x => x.local && !x.paper), done: !exposure(st.coins[l.pool]).any }; }
  return out;
}
/* 🏛️ ui.236 The Flip: a passed Council vote turns the coin's conviction around. The flag is consumed by the keeper's perp lane:
 * with a position open, the whole position is closed through the same path a module change uses (realize at mark, withdraw), the
 * money comes home as the coin's reserve, and the next threshold opens the OTHER side. With no position, the side just turns. */
export function requestFlip(pool, side, { by = '' } = {}) { const st = load(); const c = st.coins[pool]; if (!c) throw new Error('no Conviction state for this coin'); if (!['long', 'short'].includes(side)) throw new Error('side must be long or short'); c.flipTo = side; c.history = [...(c.history || []), { type: 'flip-vote', at: Math.floor(Date.now() / 1000), to: side, by }].slice(-60); save(); return { pool, side }; }
export async function flipStep(l, { log = () => {} } = {}) {
  const st = load(); const coin = st.coins[l.pool]; if (!coin?.flipTo || !['long', 'short'].includes(coin.flipTo)) return null;
  const nowS = Math.floor(Date.now() / 1000);
  if (coin.flipTo === coin.side) { delete coin.flipTo; save(); return { flipped: coin.side, already: true }; }
  if (!coin.position) { const to = coin.flipTo; coin.side = to; delete coin.flipTo; coin.history = [...(coin.history || []), { type: 'flip', at: nowS, to, note: 'no position open: the side turns, the next threshold opens it' }].slice(-60); save(); log(`  🎯 ${l.symbol}: The Flip - now ${to.toUpperCase()}; the next threshold opens it`); return { flipped: to, closed: 0 }; }
  const r = await step(l, 0, { unwind: 'close', log });
  const st2 = load(); const c2 = st2.coins[l.pool]; if (!c2) return r;
  if (c2.position) { log(`  🎯 ${l.symbol}: The Flip waits - the close did not finish (${String(r?.error || 'retried next tick').slice(0, 80)})`); return { ...r, flipped: false }; }
  const got = Math.max(0, Number(r?.unwound?.venueUsd || 0)) + Math.max(0, Number(r?.unwound?.localUsd || 0));
  const to = c2.flipTo || coin.flipTo; c2.side = to; delete c2.flipTo;
  if (got > 0) { c2.reserve = (c2.reserve || 0) + got; c2.reserveWallet = (c2.reserveWallet || 0) + got; }
  c2.history = [...(c2.history || []), { type: 'flip', at: nowS, to, realized: got }].slice(-60); save();
  log(`  🎯 ${l.symbol}: The Flip - position closed ($${got.toFixed(2)} home), now ${to.toUpperCase()}; the reserve reopens it`);
  return { ...r, flipped: to, closed: got };
}
// ---------------------------------------------------------------- repair: a close that was booked but never sent (1.34.0 wind-down on a position with no lot count)
/** The bogus entry, if this coin has one: a 'close' with no signature and nothing withdrawn, booked last, leaving no position. Pure. */
export function phantomClose(coin) { const h = coin?.history || []; if (coin?.position || !h.length) return null; let i = h.length - 1; while (i >= 0 && h[i].type === 'withdraw' && !(h[i].usd > 0)) i--; const e = h[i]; return e && e.type === 'close' && !e.sig && !(e.withdrawn > 0) ? { index: i, entry: e } : null; }
/** Rebuild the position by replaying the coin's own history from its last open up to (not including) `upTo`. Pure. null when the open has scrolled out of the 200-entry history. */
export function replayPosition(coin, upTo) {
  const h = (coin?.history || []).slice(0, upTo); let start = -1; for (let i = h.length - 1; i >= 0; i--) { if (h[i].type === 'open') { start = i; break; } if (h[i].type === 'close' || h[i].type === 'liquidated') break; } if (start < 0) return null;
  let c = { side: coin.side, lev: coin.lev, reserve: 0, position: null, history: [] };
  for (const e of h.slice(start)) {
    if (e.type === 'open') c = applyActions(c, [{ type: 'open', side: coin.side, lev: coin.lev, collateral: e.usd, mark: e.mark }], e.at);
    else if (e.type === 'topup') c = applyActions(c, [{ type: 'topup', collateral: e.usd, notionalAdd: e.notional || 0, underwater: e.underwater, mark: e.mark }], e.at);
    else if (e.type === 'harvest') { const pct = PERP.harvestClosePct / 100; const pnl = markPosition(c.position, e.mark).pnl; c = applyActions(c, [{ type: 'harvest', closePct: pct, realized: e.usd, newHwm: pnl * (1 - pct), mark: e.mark }], e.at); }
  }
  return c.position;
}
/** Undo a phantom close. The rebuilt position must reproduce the equity the bogus entry itself recorded, to the cent, or nothing is changed. Pure: returns the repaired coin. */
export function undoPhantomClose(coin, manual = null, now = Math.floor(Date.now() / 1000)) {
  const ph = phantomClose(coin); if (!ph) return { ok: false, why: 'this coin has no close that was booked without being sent' };
  let position = replayPosition(coin, ph.index), source = 'replayed from the coin\'s own history';
  if (!position && manual) { const { collateral, size, entry } = manual; if (!(collateral > 0 && size > 0 && entry > 0)) return { ok: false, why: '--collateral, --size and --entry must all be positive numbers' }; position = { side: coin.side, lev: coin.lev, collateral, size, entry, hwm: 0, openedAt: ph.entry.at }; source = 'entered by hand'; }
  if (!position) return { ok: false, why: 'the opening entry has scrolled out of the history (it keeps the last 200), so it cannot be replayed. Pass --collateral, --size and --entry by hand' };
  const equity = markPosition(position, ph.entry.mark).equity; const diff = Math.abs(equity - Number(ph.entry.usd || 0)); if (diff > 0.01) return { ok: false, why: `the rebuilt position is worth $${equity.toFixed(2)} at the recorded mark, but the bogus close recorded $${Number(ph.entry.usd || 0).toFixed(2)}. Refusing to write a position that does not match`, position };
  const history = (coin.history || []).filter((e, i) => i !== ph.index && !(i > ph.index && e.type === 'withdraw' && !(e.usd > 0)));
  /* rounds that ran while the position was wrongly booked as closed deposited fresh USDC and booked it as a reserve. It backs the position: book it as a collateral-only top-up, never drop it */
  const accrued = Math.max(0, Number(coin.reserve || 0)); if (accrued > 0) { position = { ...position, collateral: position.collateral + accrued }; history.push({ at: now, type: 'topup', usd: accrued, notional: 0, underwater: false, mark: ph.entry.mark, sig: '', note: 'reserve accrued while the position was wrongly booked as closed' }); }
  return { ok: true, source, position, equity, accrued, mark: ph.entry.mark, coin: { ...coin, position, history, reserve: 0, reserveOnVenue: false } };
}
/** Apply undoPhantomClose to the state file. */
export function repairPhantomClose(pool, { go = false, manual = null } = {}) { const st = load(); const c = st.coins[pool]; if (!c) return { ok: false, why: 'this coin has no Conviction record' }; const r = undoPhantomClose(c, manual); if (r.ok && go) { st.coins[pool] = r.coin; save(); } return r; }
/** ui.185: a position the operator closed BY HAND on the venue (Jupiter's UI with the coin's wallet). The keeper's next step sees no position on chain and
 *  books a LIQUIDATION (reserve 0, one strike toward the 30-day cap, the reopen floor instead of the open floor), while the collateral and the profit are
 *  sitting in the coin's trading wallet, unbooked, so the next open would take only the new fees. This puts the books right. Pure given its inputs:
 *  `walletUsd` is the USDC the coin wallet holds now, `chainOpen` whether the venue still has a position. Returns { ok, coin, changes[] } or { ok: false, why }.
 *  - position on record, none on chain → a manual close (history `close`, `manual: true`), never a liquidation;
 *  - a liquidation the keeper booked for that close (the last entry) → forgiven: it becomes the manual close, the strike is taken off the 30-day count;
 *  - the wallet's USDC → the coin's reserve on the venue side, so the next round opens with it (plus that round's fees), at the normal open floor. */
export function rebookManualClose(coin, { walletUsd = 0, chainOpen = false, now = Math.floor(Date.now() / 1000) } = {}) {
  if (!coin) return { ok: false, why: 'this coin has no Conviction record' }; if (coin.venue === 'paper') return { ok: false, why: 'a paper coin has no venue wallet to rebook' }; if (coin.venue && coin.venue !== 'jupiter') return { ok: false, why: `rebook knows the Jupiter venue only (this coin is on ${coin.venue})` };
  if (chainOpen) return { ok: false, why: 'the venue still has a position for this coin: nothing was closed by hand (perp:step runs it as usual)' }; if (migrationActive(coin)) return { ok: false, why: 'a venue migration is under way; let it finish first' };
  const c = { ...coin, history: [...(coin.history || [])], liquidations: [...(coin.liquidations || [])] }; const changes = []; const usd = Math.max(0, Number(walletUsd) || 0);
  if (c.position) { changes.push(`position ${c.side} ${c.market} ${c.lev}x (collateral $${Number(c.position.collateral || 0).toFixed(2)}) booked as closed by hand`); c.history.push({ at: now, type: 'close', manual: true, usd, mark: Number(c.lastMark || c.position.entry || 0), sig: '' }); c.position = null; c.lots = '0'; delete c.venueLiq; delete c.venueLiqAt; }
  else { const last = c.history[c.history.length - 1]; if (last && last.type === 'liquidated' && usd >= 1) { c.history[c.history.length - 1] = { ...last, type: 'close', manual: true, forgiven: true, usd }; const i = c.liquidations.lastIndexOf(last.at); if (i >= 0) c.liquidations.splice(i, 1); else if (c.liquidations.length) c.liquidations.pop(); changes.push(`the liquidation the keeper booked at ${new Date(last.at * 1000).toISOString().slice(0, 16)} was a close by hand: forgiven (${c.liquidations.length} strike(s) left in the 30-day count)`); } }
  const before = Math.max(0, Number(coin.reserve || 0)); const after = usd < 1 ? 0 : usd; if (Math.abs(after - before) >= 0.01 || (after > 0 && (Number(coin.reserveWallet || 0) > 0 || !coin.reserveOnVenue))) { c.reserve = after; c.reserveWallet = 0; c.reserveOnVenue = c.reserve > 0; changes.push(`reserve $${before.toFixed(2)} → $${c.reserve.toFixed(2)} (the coin wallet's USDC, on the venue side)`); }
  if (c.lastError) { changes.push(`last error cleared ("${String(c.lastError).slice(0, 60)}")`); c.lastError = ''; c.lastErrorAt = 0; }
  const need = c.liquidations.length ? PERP.reopenUsd : PERP.openUsd; const next = c.reserve >= need ? `the next round opens ${c.side} ${c.market} ${c.lev}x with $${c.reserve.toFixed(2)} plus that round's fees` : `the next round reserves: $${c.reserve.toFixed(2)} is under the $${need} ${c.liquidations.length ? 'reopen' : 'open'} floor, fees top it up until it opens`;
  return { ok: true, coin: c, changes, next, reserve: c.reserve, strikes: c.liquidations.length };
}
export function rebookManualCloseOnFile(pool, { walletUsd, chainOpen, go = false } = {}) { const st = load(); const r = rebookManualClose(st.coins[pool], { walletUsd, chainOpen }); if (r.ok && go) { st.coins[pool] = r.coin; save(); } return r; }
/** The venue sizes orders in lots: lots = floor(size x 10^baseLotsDecimals), exactly how the adapter converts an order (usdToBaseLots). Pure. */
export function lotsFromSize(size, baseLotsDecimals) { const n = Math.floor(Number(size || 0) * 10 ** Number(baseLotsDecimals || 0)); return BigInt(Math.max(0, Number.isFinite(n) ? n : 0)); }
/** Every live Ember coin holding `market`, with its lots by Ember's ledger. A cross account shows them as ONE position, so the NET total is what to compare with the venue. Pure. */
export function marketLots(coins, market, baseLotsDecimals) { const rows = (coins || []).filter(c => c?.position && c.venue !== 'paper' && String(c.market).toUpperCase() === String(market).toUpperCase()).map(c => ({ pool: c.pool, symbol: c.symbol, side: c.side, lots: lotsFromSize(c.position.size, baseLotsDecimals) })); const net = rows.reduce((n, r) => n + (r.side === 'long' ? r.lots : -r.lots), 0n); return { rows, net, mixed: new Set(rows.map(r => r.side)).size > 1 }; }
/** Record the lot count of a position opened before lots were tracked (see npm run perp:lots). */
export function setLots(pool, lots) { const st = load(); const c = st.coins[pool]; if (!c) return false; c.lots = BigInt(String(lots)).toString(); save(); return true; }
export function recordProfitRouting(pool, { holdersUsd = 0, burnUsd = 0, emberUsd = 0 }) { const st = load(); const c = st.coins[pool]; if (!c) return; c.paidHoldersUsd = (c.paidHoldersUsd || 0) + holdersUsd; c.burnUsd = (c.burnUsd || 0) + burnUsd; c.emberUsd = (c.emberUsd || 0) + emberUsd; save(); }

// ---------------------------------------------------------------- venue migration (ui.78): Phoenix → Jupiter
// A position cannot move between venues. The migration closes it where it is, waits for the USDC to verifiably reach the platform wallet,
// flips the coin to the new venue and opens the same side × leverage there with exactly that USDC. Nothing goes through the coin's pot:
// no swap to the pair token, nothing to holders, the whole equity (less the venue's close fee and the cross-margin cushion) becomes the
// new collateral. Every stage is written on the coin (`migration`), so a run that stops halfway (Jupiter's keeper did not fill, RPC down)
// resumes at the stage it reached instead of closing or opening twice; step() keeps the keeper away from the coin meanwhile.
export const MIGRATION_TARGETS = { jupiter: { markets: ['SOL', 'ETH', 'BTC'], normalize: s => String(s || '').toUpperCase().replace(/-PERP$/, '').replace(/^W(BTC|ETH)$/, '$1') } };
export const migrationActive = coin => Boolean(coin?.migration?.stage && !['done', 'aborted'].includes(coin.migration.stage));
/** Can this coin move to `to`, and what is at stake? Pure. */
export function migrationPlan(coin, to = 'jupiter', mark = 0) {
  const t = MIGRATION_TARGETS[to]; if (!t) return { ok: false, why: `unknown venue "${to}" (jupiter)` };
  if (!coin) return { ok: false, why: 'this coin has no Conviction record: it never had a position' };
  const resume = migrationActive(coin) && coin.migration.to === to; /* a run that stopped halfway: the coin may already carry the new venue label */
  const from = resume ? String(coin.migration.from) : String(coin.venue || 'phoenix'); if (!resume && from === to) return { ok: false, why: `this coin is already on ${to}` };
  if (from === 'paper') return { ok: false, why: 'a paper position is not on any venue; there is nothing to move' };
  const market = resume ? String(coin.migration.market) : t.normalize(coin.market); if (!t.markets.includes(market)) return { ok: false, why: `${to} has no ${coin.market} market (it lists ${t.markets.join(', ')}). The coin's market was fixed at launch; it cannot move` };
  if (PERP.live && coin.position && (resume ? coin.migration.stage === 'close' : from === 'phoenix') && !(BigInt(String(coin.lots || '0')) > 0n)) return { ok: false, why: 'no lot count on record for this position, so Phoenix cannot size the close order. Run: npm run perp:lots -- <coin>   (then come back)' };
  const e = exposure(coin); const at = mark > 0 ? mark : Number(coin.lastMark || 0); const mk = coin.position && at > 0 ? markPosition(coin.position, at) : null;
  return { ok: true, from, to, market, marketWas: coin.market, open: Boolean(coin.position), side: coin.side, lev: coin.lev, collateralUsd: coin.position?.collateral || 0, equityUsd: mk ? Math.max(0, mk.equity) : (coin.position?.collateral || 0), pnlUsd: mk ? mk.pnl : 0, reserveUsd: e.reserveUsd, walletUsd: e.walletUsd, lastMark: at, resume: resume ? coin.migration.stage : '' };
}
async function platformUsdcRaw() { const { solanaConnection, platformKeypair, USDC_MINT } = await import('./dbc.mjs'); const { getAccount, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } = await import('@solana/spl-token'); const { PublicKey } = await import('@solana/web3.js'); try { return (await getAccount(solanaConnection(), getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), platformKeypair().publicKey), 'confirmed', TOKEN_PROGRAM_ID)).amount; } catch { return 0n; } }
/** Run (or resume) the migration of one coin. `l` must be paused by the caller (the script does it): an unpaused coin's next fee round would push new money
 *  while the position is in flight. Returns { ok, stage, why?, plan, migration }. `deps` are injectable for tests: balance() → platform USDC raw, step(). */
export async function migrateVenue(l, { to = 'jupiter', log = () => {}, dry = false, mark = 0, deps = {} } = {}) {
  const D = { balance: platformUsdcRaw, step: (...a) => step(...a), now: () => Math.floor(Date.now() / 1000), arrived: async (b, a, c) => (await import('./modes.mjs')).arrivedUsdc(b, a, c), ...deps };
  const cur = () => load().coins[l.pool]; let coin = cur(); const plan = migrationPlan(coin, to, mark); if (!plan.ok) return { ok: false, why: plan.why, plan };
  const now = D.now();
  if (!PERP.live) { /* paper: nothing sits on a venue, so the coin just changes its label and its market symbol */
    if (dry) return { ok: true, dry: true, plan, stage: 'flip', wouldDo: ['flip the venue label (paper: nothing is on a venue)'] };
    coin.venue = to; coin.market = plan.market; coin.account = ''; delete coin.subaccountIndex; coin.lots = '0'; coin.history = [...(coin.history || []), { at: now, type: 'migrated', from: plan.from, to, usd: 0, sig: '' }].slice(-200); coin.migration = { from: plan.from, to, market: plan.market, startedAt: now, stage: 'done', doneAt: now, closedUsd: 0, arrivedUsd: 0, depositedUsd: 0, steps: [], paper: true }; save();
    return { ok: true, stage: 'done', plan, migration: coin.migration };
  }
  if (!l?.paused) return { ok: false, why: `${l?.symbol || 'the coin'} is not paused. Pause it first (the migrate script does this), or its next fee round pushes new money while the position is in flight`, plan };
  const resume = plan.resume; if (dry) { const stage = resume || 'close'; const wouldDo = stage === 'close' ? [plan.open ? `close the ${plan.side} ${plan.marketWas} ${plan.lev}x on ${plan.from} and withdraw ≈ $${(plan.equityUsd * (1 - PERP.unwindHaircutBps / 10_000)).toFixed(2)}` : `withdraw the $${plan.reserveUsd.toFixed(2)} reserve from ${plan.from}`, `flip the coin to ${to}${plan.marketWas !== plan.market ? ` (market ${plan.marketWas} → ${plan.market})` : ''}`, `deposit what arrived into the coin's ${to} wallet and open ${plan.side} ${plan.market} ${plan.lev}x`] : stage === 'flip' ? [`flip the coin to ${to}`, `deposit $${(coin.migration.arrivedUsd - coin.migration.depositedUsd).toFixed(2)} and open on ${to}`] : [`resume at stage "${stage}"`]; return { ok: true, dry: true, plan, stage, resume: Boolean(resume), wouldDo }; }
  if (!resume) { coin.migration = { from: plan.from, to, market: plan.market, marketWas: plan.marketWas, startedAt: now, stage: 'close', closedUsd: 0, arrivedUsd: 0, shortUsd: 0, depositedUsd: 0, steps: [] }; save(); log(`  🎯 ${l.symbol}: migration ${plan.from} → ${to} started`); }
  const M = () => cur().migration; const out = { ok: true, plan };
  // 1. CLOSE on the source venue until nothing is left there. Each pass is one unwind tick in `close` mode: close the position and withdraw, then withdraw any reserve.
  if (M().stage === 'close') {
    for (let i = 0; i < 4 && exposure(cur()).any; i++) {
      const before = await D.balance(); const r = await D.step(l, 0, { log, unwind: 'close', mark, migration: true });
      coin = cur(); const m = coin.migration; const claimed = Number(r?.unwound?.venueUsd || 0); const localUsd = Number(r?.unwound?.localUsd || 0);
      if (claimed > 0) { const a = await D.arrived(before, await D.balance(), claimed); m.arrivedUsd += Number(a.arrived) / 1e6; if (a.short > 0n) { m.shortUsd = (m.shortUsd || 0) + Number(a.short) / 1e6; log(`  🎯 ${l.symbol}: ${plan.from} reported $${claimed.toFixed(2)} withdrawn but only $${(Number(a.arrived) / 1e6).toFixed(2)} reached the platform wallet; the rest is NOT moved on (check the perp wallet)`); } }
      m.arrivedUsd += localUsd; m.closedUsd += claimed + localUsd; m.steps.push({ at: D.now(), stage: 'close', actions: (r?.actions || []).map(a => a.type), sigs: (r?.actions || []).map(a => a.sig || a.withdrawSig || '').filter(Boolean), claimed, local: localUsd, error: r?.error || '', liquidated: Boolean(r?.liquidated) }); if (r?.error) m.lastError = r.error; else delete m.lastError; save();
      if (r?.error) return { ...out, ok: false, stage: 'close', why: `close on ${plan.from}: ${r.error}. Nothing was flipped; run again to retry`, migration: m };
      if (r?.skipped) return { ...out, ok: false, stage: 'close', why: `close on ${plan.from}: ${r.skipped}. Run again`, migration: m };
      if (r?.liquidated) log(`  🎯 ${l.symbol}: the position was liquidated on ${plan.from} before it could be closed; whatever is left is withdrawn`);
      if (!(r?.actions || []).length && !r?.liquidated) break;
    }
    coin = cur(); if (exposure(coin).any) { const e = exposure(coin); save(); return { ...out, ok: false, stage: 'close', why: `${plan.from} still holds $${e.reserveUsd.toFixed(2)} of this coin${coin.position ? ' and the position is still open' : ''}. Run again; it resumes here`, migration: coin.migration }; }
    coin.migration.stage = 'flip'; save();
  }
  // 2. FLIP: the coin now trades on the new venue. Its old sub-account, lot count and venue liquidation price mean nothing there.
  if (M().stage === 'flip') {
    coin = cur(); const m = coin.migration; coin.venue = to; coin.market = plan.market; coin.account = ''; delete coin.subaccountIndex; coin.lots = '0'; coin.venueLiq = 0; coin.venueLiqAt = 0; coin.reserve = 0; coin.reserveWallet = 0; coin.reserveOnVenue = false; coin.lastError = ''; coin.lastErrorAt = 0;
    coin.history = [...(coin.history || []), { at: D.now(), type: 'migrated', from: plan.from, to, usd: m.arrivedUsd, sig: m.steps.map(s => s.sigs?.[0] || '').find(Boolean) || '' }].slice(-200); m.stage = 'open'; m.flippedAt = D.now(); save(); log(`  🎯 ${l.symbol}: now on ${to} (${plan.market} ${coin.side} ${coin.lev}x) · $${m.arrivedUsd.toFixed(2)} USDC in the platform wallet to move over`);
  }
  // 3. OPEN on the new venue with exactly what arrived. One normal step: derive the coin wallet, fund gas, deposit the USDC, open at side × leverage.
  //    Whatever the step could not finish is booked by the step itself (a failed deposit → wallet reserve, a fill the keeper never made → reserve on the venue),
  //    so a second run passes 0 and lets the engine finish from the coin's own books.
  if (M().stage === 'open') {
    coin = cur(); const m = coin.migration; const addUsd = Math.max(0, Math.round((m.arrivedUsd - m.depositedUsd) * 100) / 100);
    if (addUsd < 1 && !exposure(coin).any && !coin.position) { m.stage = 'done'; m.doneAt = D.now(); m.note = 'nothing arrived from the source venue, so there is nothing to open; the next fee round starts the position on the new venue'; save(); return { ...out, stage: 'done', migration: m }; }
    m.depositedUsd = m.arrivedUsd; save(); /* booked BEFORE the step: from here on the coin's own reserve books track the money, whatever the step manages */
    let r; try { r = await D.step(l, addUsd, { log, mark, migration: true }); } catch (e) { coin = cur(); if (addUsd > 0) { coin.reserve = (coin.reserve || 0) + addUsd; coin.reserveWallet = (coin.reserveWallet || 0) + addUsd; } coin.migration.lastError = String(e?.message || e).slice(0, 160); save(); return { ...out, ok: false, stage: 'open', why: `open on ${to}: ${String(e?.message || e).slice(0, 160)}. The USDC is booked as this coin's reserve; run again`, migration: coin.migration }; }
    coin = cur(); const m2 = coin.migration; m2.steps.push({ at: D.now(), stage: 'open', addUsd, actions: (r?.actions || []).map(a => a.type), sigs: (r?.actions || []).map(a => a.sig || '').filter(Boolean), error: r?.error || '', skipped: r?.skipped || '' });
    if (r?.error || r?.skipped) { m2.lastError = r.error || r.skipped; save(); return { ...out, ok: false, stage: 'open', why: `open on ${to}: ${r.error || r.skipped}. The USDC is booked as this coin's reserve on ${to}; run again and the engine opens from it`, migration: m2 }; }
    delete m2.lastError; m2.stage = 'done'; m2.doneAt = D.now(); m2.openSig = (r?.actions || []).find(a => a.type === 'open')?.sig || ''; m2.collateralUsd = coin.position?.collateral || 0; if (!coin.position) m2.note = `below the $${(coin.liquidations || []).length ? PERP.reopenUsd : PERP.openUsd} open floor: $${Number(coin.reserve || 0).toFixed(2)} waits in the coin's ${to} wallet as a reserve and opens with the next fees`; save();
    log(`  🎯 ${l.symbol}: migration done · ${coin.position ? `${coin.side} ${coin.market} ${coin.lev}x open on ${to} with $${coin.position.collateral.toFixed(2)} collateral` : m2.note}`);
  }
  coin = cur(); return { ...out, stage: coin.migration.stage, migration: coin.migration, position: coin.position };
}
/** Book a migration's shortfall (USDC the source venue reported withdrawn that did not show up as a balance change of the platform wallet) as the coin's
 *  wallet reserve, so the engine deposits it and tops the position up on its next step. Only after an operator has checked the money IS in the platform
 *  wallet (a concurrent outflow during the migration, another coin's deposit or a USDC-paired round, hides it from the before/after measurement). */
export function bookMigrationShortfall(pool) { const st = load(); const c = st.coins[pool]; const short = Math.max(0, Number(c?.migration?.shortUsd || 0)); if (!c?.migration || c.migration.stage !== 'done') return { ok: false, why: 'no finished migration on this coin' }; if (short < 0.01) return { ok: false, why: 'this migration has no shortfall on record' };
  c.reserve = (c.reserve || 0) + short; c.reserveWallet = (c.reserveWallet || 0) + short; c.migration.bookedShortUsd = (c.migration.bookedShortUsd || 0) + short; c.migration.shortUsd = 0; c.history = [...(c.history || []), { at: Math.floor(Date.now() / 1000), type: 'reserve', usd: short, sig: '', note: 'migration shortfall booked as a wallet reserve' }].slice(-200); save(); return { ok: true, usd: short, reserve: c.reserve }; }
/** Give up on a migration record (only when nothing is in flight: no position, no reserve). The coin keeps whatever venue it is on. */
export function abortMigration(pool) { const st = load(); const c = st.coins[pool]; if (!c?.migration || !migrationActive(c)) return { ok: false, why: 'no migration in progress' }; if (exposure(c).any || c.position) return { ok: false, why: 'money is still in flight; finish the migration instead' }; c.migration.stage = 'aborted'; c.migration.abortedAt = Math.floor(Date.now() / 1000); save(); return { ok: true }; }

// ---------------------------------------------------------------- public views
export function publicCoin(pool) {
  const c = coinState(pool); if (!c) return null; const mark = c.lastMark || 0; const mk = markPosition(c.position, mark); const v = venueFor(c);
  const mig = c.migration && c.migration.stage === 'done' ? { from: c.migration.from, to: c.migration.to, at: Number(c.migration.doneAt || c.migration.flippedAt || 0), usd: Number(c.migration.arrivedUsd || 0), shortUsd: Number(c.migration.shortUsd || 0) } : null; /* ui.80: the emblem on the card */
  return { lastError: c.lastError || '', lastErrorAt: c.lastErrorAt || 0, market: c.market, side: c.side, lev: c.lev, convictionBps: c.convictionBps, venue: c.venue, paper: c.venue === 'paper', account: c.account || '', explorer: v.explorer(c), migration: mig, mark, markAt: c.lastMarkAt || 0, reserveUsd: c.reserve || 0,
    position: c.position ? { collateral: c.position.collateral, size: c.position.size, entry: c.position.entry, notional: mk.notional, pnl: mk.pnl, pnlPct: c.position.collateral > 0 ? (mk.pnl / c.position.collateral) * 100 : 0, equity: mk.equity, liq: c.venueLiq > 0 ? c.venueLiq : mk.liq, liqSource: c.venueLiq > 0 ? 'venue' : 'estimate', liqEstimate: mk.liq, hwm: c.position.hwm || 0, nextHarvestAt: (c.position.hwm || 0) + c.position.collateral * harvestFor(c).stepPct / 100, openedAt: c.position.openedAt } : null, flipTo: c.flipTo || '',
    realizedUsd: c.realized || 0, paidHoldersUsd: c.paidHoldersUsd || 0, burnUsd: c.burnUsd || 0, emberUsd: c.emberUsd || 0, harvests: (c.history || []).filter(h => h.type === 'harvest').length, liquidations: (c.liquidations || []).length, history: (c.history || []).slice(-12).reverse(), policy: { openUsd: PERP.openUsd, harvestStepPct: harvestFor(c).stepPct, harvestClosePct: harvestFor(c).closePct, profitSplit: profitFor(c), tiers: PERP.tiers, harvest: c.harvest || 'standard', profit: c.profit || 'standard' } };
}
/** The Arena: every Conviction coin, ranked by profit paid to holders, then by unrealized PnL. */
export function arena(marketRow) {
  const st = load(); const rows = Object.values(st.coins).map(c => { const m = marketRow?.(c.pool); const mk = markPosition(c.position, c.lastMark || 0); const now = Math.floor(Date.now() / 1000); return { pool: c.pool, mint: c.mint, symbol: c.symbol, name: m?.name || c.symbol, image: m?.image || '', route: m?.route || `/t/${c.mint}`, quoteTicker: m?.quoteTicker || '', market: c.market, side: c.side, lev: c.lev, paper: c.venue === 'paper', aliveS: now - (c.createdAt || now), open: Boolean(c.position), pnl: mk.pnl, pnlPct: c.position?.collateral ? (mk.pnl / c.position.collateral) * 100 : 0, collateral: c.position?.collateral || 0, paidHoldersUsd: c.paidHoldersUsd || 0, realizedUsd: c.realized || 0, harvests: (c.history || []).filter(h => h.type === 'harvest').length, liquidations: (c.liquidations || []).length, underwater: Boolean(c.position) && mk.pnl < 0, reserveUsd: c.reserve || 0, spark: (c.marks || []).map(x => x.p) }; });
  rows.sort((a, b) => b.paidHoldersUsd - a.paidHoldersUsd || b.pnl - a.pnl); return { computedAt: Math.floor(Date.now() / 1000), coins: rows, live: PERP.live, venue: PERP.venue };
}
