// 📊 Chain metrics (ui.89): the launchpad's all-time volume and fees read from the pools THEMSELVES, not inferred from what the keeper
// claimed. Every Meteora DBC pool keeps lifetime counters (metrics.totalTradingQuoteFee, totalProtocolQuoteFee, and the base-side twins)
// and every DAMM v2 pool keeps its own (metrics.totalLpBFee, totalProtocolBFee, and the A-side twins). Fees are a fixed
// share of every trade, so volume = fees / fee rate, pool by pool, for every coin the launchpad ever created: the ones whose fees were
// never large enough for a keeper round count too. Read hourly in batches of 100 accounts (getMultipleAccountsInfo, no program scan),
// converted at the pair token's current USD price, and kept in <data dir>/solana-chain-metrics.json. stats.mjs and the market rows
// take the larger of this and the ledger-derived figure, so nothing that was counted before can go down.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { block0Counted, block0Waiting, volumeWithBlock0 } from './block0.mjs'; /* 0️⃣ a Block 0 coin's creation block paid 90%, not the tax */

const file = () => path.resolve(process.env.SOLANA_CHAIN_METRICS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-chain-metrics.json'));
let cache = null, cacheMtime = 0;
const mt = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
/** The last snapshot ({ at, totals, pools }) or null. Re-read when the file changes (another process may have written it). */
export function chainMetrics() { const f = file(); const m = mt(f); if (!m) { cache = null; return null; } if (!cache || m !== cacheMtime) { cache = readJsonSafe(f, null); cacheMtime = m; } return cache; }
export const chainMetricsFor = pool => chainMetrics()?.pools?.[pool] || null;
const bn = v => { try { return BigInt(v?.toString?.() ?? v ?? 0); } catch { return 0n; } };
const ui = (raw, dec) => Number(raw) / 10 ** Number(dec || 0);
/** Lifetime volume of a pool from its fee counters. Pure: { feesQuote, protocolQuote, volumeQuote } in quote UI units.
 *  0️⃣ `block0` is what a Block 0 coin's creation block put into those counters (block0Counted): that part was charged 90%, so it is counted at what
 *  was really traded there and only the rest at fees / tax. 'unread' (the coin carries the fee and its creation block is still on its way into the
 *  record) reads no volume from the counters at all, rather than 45 times what a bundle traded. A record that is no longer waited for (block0Waiting)
 *  is null here: the counters are read as they stand, so no coin sits at zero for good. */
export function volumeFromFees({ tradingQuoteRaw, protocolQuoteRaw, feeBps, quoteDecimals, block0 = null }) {
  const trading = ui(bn(tradingQuoteRaw), quoteDecimals), protocol = ui(bn(protocolQuoteRaw), quoteDecimals); const rate = Number(feeBps) / 10_000; const fees = trading + protocol;
  const volumeQuote = block0 === 'unread' ? 0 : block0 ? volumeWithBlock0({ fees, rate, b0Fees: block0.feesQuote, b0Volume: block0.volumeQuote }) : rate > 0 ? fees / rate : 0;
  return { tradingQuote: trading, protocolQuote: protocol, feesQuote: fees, volumeQuote };
}
const FEE_DENOM = 1_000_000_000; // Meteora fee numerators are over 1e9

/** Read every pool once and write the snapshot. Read-only RPC. Returns the snapshot. */
export async function refreshChainMetrics({ log = () => {}, launches: given, write = true, deps = {} } = {}) {
  const D = await import('./dbc.mjs'); const { PublicKey } = await import('@solana/web3.js'); const conn = deps.conn || D.solanaConnection(); const launches = (given || D.listLaunches()).filter(l => l.pool && l.mint && l.engine !== 'dlmm' /* 🟣 a DLMM Pro pool keeps no lifetime counters: its figures come from the ledger and the trades */);
  if (!given && !deps.conn) { try { await D.sweepBlock0({ log }); } catch (e) { log(`[block0] sweep: ${String(e?.message || e).slice(0, 100)}`); } } /* 0️⃣ creation blocks still to be read are read first, so the counters below are corrected by their records */
  let decodeCurve = deps.decodeCurve, decodeDamm = deps.decodeDamm;
  if (!decodeCurve) { const dbcCoder = D.dbcClient().state.program.coder.accounts; decodeCurve = data => { for (const name of ['virtualPool', 'transferHookPool']) { try { return dbcCoder.decode(name, data); } catch {} } return null; }; }
  if (!decodeDamm) { let dammCoder = null; try { dammCoder = (await import('./damm.mjs')).cpAmm()._program.coder.accounts; } catch {} decodeDamm = data => { if (!dammCoder) return null; try { return dammCoder.decode('pool', data); } catch { return null; } }; }
  const quoteMints = [...new Set(launches.map(l => l.quoteMint))]; let prices = new Map(); try { prices = deps.prices ? await deps.prices(quoteMints) : await D.jupiterUsdPrices(quoteMints); } catch {} let ref = new Map(); try { ref = new Map(D.loadQuoteRegistry().quotes.map(q => [q.mint, Number(q.usdPrice || 0)])); } catch {} const nowPrice = mint => Number(prices.get(mint) || ref.get(mint) || 0);
  // The pair token's price WHEN the fees were earned, not today's: the keeper priced every claim at claim time, so a pool's claimed USD over its claimed
  // quote is the average price its fees were worth. A pool nothing was ever claimed from (or a wild ratio) falls back to the current price.
  let byPool = {}; try { byPool = deps.byPool || (await import('./ledger.mjs')).allTimeTotals().byPool || {}; } catch {}
  const priceOf = l => { const now = nowPrice(l.quoteMint); const t = byPool[l.pool]; const q = Number(t?.claimedQuote || 0), u = Number(t?.claimedUsd || 0); if (q > 0 && u > 0) { const avg = u / q; if (!(now > 0) || (avg > now / 20 && avg < now * 20)) return avg; } return now; };
  const pools = {}; let curves = 0, damms = 0, missing = 0;
  // curves: 100 accounts per call
  for (let i = 0; i < launches.length; i += 100) {
    const chunk = launches.slice(i, i + 100); let infos = []; try { infos = await conn.getMultipleAccountsInfo(chunk.map(l => new PublicKey(l.pool))); } catch (e) { log(`[chain-metrics] curves ${i}: ${String(e?.message || e).slice(0, 80)}`); continue; }
    chunk.forEach((l, k) => { const info = infos[k]; const raw = info?.data ? decodeCurve(info.data) : null; const vp = raw?.poolState || raw; /* the IDL wraps the account: virtualPool = { poolState } */ if (!vp) { missing++; return; } const m = vp.metrics || {}; const dec = Number(l.quoteDecimals ?? 9); const quoteUsd = priceOf(l);
      const v = volumeFromFees({ tradingQuoteRaw: m.totalTradingQuoteFee, protocolQuoteRaw: m.totalProtocolQuoteFee, feeBps: l.feeBps || 200, quoteDecimals: dec, block0: l.block0?.on ? (block0Counted(l) || (block0Waiting(l) ? 'unread' : null)) : null });
      pools[l.pool] = { symbol: l.symbol, mint: l.mint, quoteMint: l.quoteMint, quoteUsd, priced: byPool[l.pool]?.claimedQuote > 0 ? 'ledger-average' : 'now', feeBps: Number(l.feeBps || 200), migrated: Boolean(Number(vp.isMigrated)), curve: { ...v, tradingBaseRaw: bn(m.totalTradingBaseFee).toString(), protocolBaseRaw: bn(m.totalProtocolBaseFee).toString() }, damm: null, volumeQuote: v.volumeQuote, feesQuote: v.feesQuote, protocolQuote: v.protocolQuote, volumeUsd: v.volumeQuote * quoteUsd, feesUsd: v.feesQuote * quoteUsd, protocolUsd: v.protocolQuote * quoteUsd }; curves++; });
  }
  // graduated coins: the DAMM v2 pool the curve migrated into (address known once the market row saw it)
  const grads = launches.filter(l => l.dammPool && pools[l.pool]);
  for (let i = 0; i < grads.length; i += 100) {
    const chunk = grads.slice(i, i + 100); let infos = []; try { infos = await conn.getMultipleAccountsInfo(chunk.map(l => new PublicKey(l.dammPool))); } catch (e) { log(`[chain-metrics] damm ${i}: ${String(e?.message || e).slice(0, 80)}`); continue; }
    chunk.forEach((l, k) => { const info = infos[k]; const st = info?.data ? decodeDamm(info.data) : null; if (!st) return; const p = pools[l.pool]; const m = st.metrics || {}; const dec = Number(l.quoteDecimals ?? 9);
      const quoteIsB = st.tokenBMint?.toBase58?.() === l.quoteMint || !st.tokenAMint?.toBase58 || st.tokenAMint.toBase58() === l.mint; const feesQuoteRaw = quoteIsB ? bn(m.totalLpBFee) + bn(m.totalProtocolBFee) : bn(m.totalLpAFee) + bn(m.totalProtocolAFee); /* DAMM v2: the LP fee (which carries the partner share) plus the protocol fee is the whole trading fee */ const protocolRaw = quoteIsB ? bn(m.totalProtocolBFee) : bn(m.totalProtocolAFee);
      const num = Number(st.poolFees?.baseFee?.cliffFeeNumerator?.toString?.() || 0); const feeBps = num > 0 ? Math.round((num / FEE_DENOM) * 10_000) : Number(l.dammFeeBps || D.SOLANA_ECON.dammFeeBps || 0); const rate = feeBps / 10_000;
      const feesQuote = ui(feesQuoteRaw, dec), protocolQuote = ui(protocolRaw, dec); const volumeQuote = rate > 0 ? feesQuote / rate : 0;
      p.damm = { pool: l.dammPool, feeBps, feesQuote, protocolQuote, volumeQuote, collectFeeMode: Number(st.collectFeeMode ?? 0) }; p.volumeQuote += volumeQuote; p.feesQuote += feesQuote; p.protocolQuote += protocolQuote; p.volumeUsd = p.volumeQuote * p.quoteUsd; p.feesUsd = p.feesQuote * p.quoteUsd; p.protocolUsd = p.protocolQuote * p.quoteUsd; damms++; });
  }
  const rows = Object.values(pools); const sum = k => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const snap = { at: Math.floor(Date.now() / 1000), totals: { volumeUsd: sum('volumeUsd'), feesUsd: sum('feesUsd'), protocolUsd: sum('protocolUsd'), curveVolumeUsd: rows.reduce((a, r) => a + r.curve.volumeQuote * r.quoteUsd, 0), dammVolumeUsd: rows.reduce((a, r) => a + (r.damm ? r.damm.volumeQuote * r.quoteUsd : 0), 0), pools: curves, dammPools: damms, missing, launches: launches.length }, pools };
  if (write) { try { atomicWrite(file(), JSON.stringify(snap)); } catch (e) { log(`[chain-metrics] write: ${String(e?.message || e)}`); } cache = snap; cacheMtime = mt(file()); }
  log(`[chain-metrics] ${curves} curves + ${damms} DAMM pools · all-time volume $${(snap.totals.volumeUsd / 1e6).toFixed(2)}M · fees $${(snap.totals.feesUsd / 1e3).toFixed(1)}K (protocol $${(snap.totals.protocolUsd / 1e3).toFixed(1)}K)${missing ? ` · ${missing} pools not decodable` : ''}`);
  return snap;
}
let timer = null;
/** Hourly refresh in the server process; the first read happens 90 s after boot so it never competes with the market warm-up. */
export function startChainMetricsLoop({ log = console.log } = {}) {
  if (timer) return; const tick = async () => { try { await refreshChainMetrics({ log }); try { await (await import('./stats.mjs')).computeStats(); } catch {} /* the Meteora page picks the new counters up at once */ } catch (e) { log(`[chain-metrics] ${String(e?.message || e).slice(0, 120)}`); } timer = setTimeout(tick, Number(process.env.SOLANA_CHAIN_METRICS_MINUTES || 60) * 60_000); timer.unref?.(); };
  timer = setTimeout(tick, 90_000); timer.unref?.(); return () => { clearTimeout(timer); timer = null; };
}
