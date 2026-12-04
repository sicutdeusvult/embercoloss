// 📐 Basis doctor: a live check of everything the perps desk reads, from this machine. The tests and the smoke run on fixtures; this is
// the other half. It asks Phoenix's real API the questions the desk asks, through the SAME code the server runs
// (solana/phoenix-data.mjs, solana/basis.mjs), and says in words what came back: the shape of each answer, the unit each figure was
// read in and why, and whether a quote can be made. A field Phoenix names or scales differently than the code expects shows up here
// as a FAIL or a WARN with the field's name, not on the page as a wrong number. Nothing is built, signed or sent; about fifteen requests.
//
//   npm run basis:doctor                       the checks, in words
//   npm run basis:doctor -- --market BTC       the per-market checks on another market (default: SOL)
//   npm run basis:doctor -- --wallet <addr>    also read a wallet's Phoenix account, and try the guarded open for it WITHOUT building
//   npm run basis:doctor -- --build            with --wallet: also build the order and simulate it (needs SOLANA_RPC_URL; signs and sends nothing)
//   npm run basis:doctor -- --json             the report as one JSON document (shapes and readings; there is no secret to leak: Basis has no key)
//   npm run basis:doctor -- --out report.json  also write that document to a file (UTF-8, whatever the shell), to send to whoever is checking the shapes
import { writeFileSync } from 'node:fs';
import { loadProjectEnv } from './load-env.mjs';

if (process.env.EMBER_NO_ENV_FILE !== '1') loadProjectEnv();
const args = process.argv.slice(2); const flag = k => args.includes(k); const opt = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] || '') : ''; };
const asJson = flag('--json'); const P = await import('../solana/phoenix-data.mjs'); const B = await import('../solana/basis.mjs'); const C = await import('../solana/basis-core.mjs');
const report = []; const say = s => { if (!asJson) console.log(s); };
/** Words fit to print: an address is its host, and an RPC address with a key in it never appears. */
const clean = s => String(s ?? '').replace(/\b(https?|wss?):\/\/([^\s/'"<>)]+)[^\s'"<>)]*/gi, (_, proto, host) => `${proto}://${host.replace(/^[^@]*@/, '')}/…`);
const note = (status, name, text, data = undefined) => { report.push({ check: name, status, text: clean(text), ...(data === undefined ? {} : { data }) }); say(`  ${status.padEnd(4)}  ${name.padEnd(10)} ${clean(text)}`); };
/** Run one check. `fn` answers the words for a PASS, or { warn } / { skip } / { fail } (with `data`); a throw is a FAIL with the reason. */
async function check(name, fn) { try { const r = await fn(); if (r && typeof r === 'object' && (r.warn || r.skip || r.fail)) note(r.fail ? 'FAIL' : r.warn ? 'WARN' : 'SKIP', name, r.fail || r.warn || r.skip, r.data); else if (r && typeof r === 'object') note('PASS', name, r.pass, r.data); else note('PASS', name, r); } catch (e) { note('FAIL', name, e?.message || String(e)); } }
const keysOf = o => (o && typeof o === 'object' ? Object.keys(o).sort() : []); const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v); const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const n = (v, d = 4) => (Number.isFinite(v) ? Number(v.toPrecision(d)) : null);

const want = (opt('--market') || 'SOL').toUpperCase(); const cfg = P.phxConfig(); const src = B.source();
say(`Basis doctor · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`); say(`  reads ${clean(cfg.base)}${src.fixture ? '  (NOT Phoenix: test fixtures)' : ''}; nothing is built, signed or sent\n`);

let markets = [], rawMarkets = [], stats = [], rawStats = [], funding = new Map(), rawFunding = null, units = null, me = null;
await check('terms', async () => {
  const r = await P.phxGet('/v1/view/exchange/markets', {}, { ttlMs: 0, family: 'markets' }); rawMarkets = Array.isArray(r.body) ? r.body : r.body?.markets || []; markets = (await P.markets()).markets; me = markets.find(m => m.base === want) || null;
  const raw = rawMarkets.find(m => P.baseOf(m.symbol) === want) || rawMarkets[0]; const statuses = {}; for (const m of rawMarkets) statuses[m.marketStatus] = (statuses[m.marketStatus] || 0) + 1;
  const data = { count: rawMarkets.length, listed: markets.length, statuses, symbolForm: /PERP$/i.test(String(rawMarkets[0]?.symbol)) ? 'SOL-PERP' : 'SOL', keys: keysOf(raw), sample: raw ? { symbol: raw.symbol, tickSize: raw.tickSize, baseLotsDecimals: raw.baseLotsDecimals, takerFee: raw.takerFee, makerFee: raw.makerFee, leverageTiers: raw.leverageTiers, riskFactors: raw.riskFactors, fundingIntervalSeconds: raw.fundingIntervalSeconds, fundingPeriodSeconds: raw.fundingPeriodSeconds, maxFundingRatePerIntervalPercentage: raw.maxFundingRatePerIntervalPercentage, commodityMetadata: raw.commodityMetadata ?? null, metadataKeys: keysOf(raw.metadata), statsSnapshot: raw.statsSnapshot ?? null } : null, rwa: markets.filter(m => m.rwa).length, afterHours: markets.filter(m => m.hours?.afterHours).length, noMaintenance: markets.filter(m => m.maintBps === null).map(m => m.base), noTiers: markets.filter(m => !m.tiers.length).map(m => m.base), logoHosts: [...new Set(markets.map(m => { try { return new URL(m.logo).host; } catch { return ''; } }).filter(Boolean))] };
  if (!me) return { fail: `Phoenix lists ${markets.length} markets and ${want} is not one of them (try --market with one of: ${markets.slice(0, 8).map(m => m.base).join(', ')}).`, data };
  if (data.noMaintenance.length || data.noTiers.length) return { warn: `${markets.length} markets; the maintenance factor or the tiers could not be read for ${[...data.noMaintenance, ...data.noTiers].slice(0, 6).join(', ')}: those markets get no liquidation price.`, data };
  return { pass: `${markets.length} markets (${data.rwa} real-world, ${data.afterHours} with their exchange closed now), symbols written like ${data.symbolForm}. ${want}: a tick of $${C.tickUsd(me)}, lots of ${10 ** -me.lotDecimals}, ${me.maxLeverage}x in its first tier, maintenance ${me.maintBps / 100}% of the initial margin.`, data };
});
await check('prices', async () => {
  const r = await P.phxGet('/v1/markets/stats/latest', {}, { ttlMs: 0, family: 'stats' }); rawStats = Array.isArray(r.body) ? r.body : r.body?.markets || []; stats = (await P.stats()).stats; const s = stats.find(x => P.baseOf(x.symbol) === want); const raw = rawStats.find(x => P.baseOf(x.symbol) === want) || rawStats[0];
  const oiRatio = me && s && me.oiBase > 0 && s.oiRaw > 0 ? s.oiRaw / me.oiBase : null; const data = { count: rawStats.length, keys: keysOf(raw), sample: raw || null, ageS: s?.at ? Math.round(Date.now() / 1000 - s.at) : null, openInterestOverTermsSnapshot: n(oiRatio), openInterestReadsAs: oiRatio === null ? 'unknown' : Math.abs(oiRatio - 1) < 0.2 ? 'base units' : s && Math.abs(oiRatio / s.mark - 1) < 0.2 ? 'dollars' : 'neither (the desk uses the terms snapshot, in base lots)' };
  if (!s) return { fail: `No live figures for ${want}.`, data }; if (!(s.index > 0)) return { fail: `${want} has a mark of ${s.mark} and no oracle price: there is no basis to show.`, data };
  if (data.ageS !== null && data.ageS > 120) return { warn: `${want}: mark ${s.mark}, index ${s.index}, but the figures are ${data.ageS} seconds old.`, data };
  return { pass: `${stats.length} markets priced. ${want}: mark ${s.mark}, index ${s.index}, basis ${n(C.basisBps(s.mark, s.index), 3)} bps, ${data.ageS} seconds old.`, data };
});
await check('funding', async () => {
  const end = Date.now(); const r = await P.phxGet('/v1/funding/overview', { startTime: end - 48 * 3_600_000, endTime: end, perMarketLimit: 60 }, { ttlMs: 0, family: 'funding', timeoutMs: 15_000 }); rawFunding = r.body; const series = r.body?.series || []; const mine = series.find(x => P.baseOf(x.symbol) === want) || series[0];
  funding = (await P.funding({ intervals: new Map(markets.map(m => [m.symbol, m.fundingIntervalS])) })).funding; const pts = funding.get(me?.symbol) || []; const raw = mine?.points || []; const times = raw.map(p => P.timeS(p.timestamp)).filter(Boolean);
  const gaps = []; for (let i = 1; i < times.length; i += 1) gaps.push(Math.abs(times[i] - times[i - 1])); const agree = []; let signs = 0, signed = 0; for (const p of raw) { const cash = P.num(p.fundingAmountPerUnit), mark = P.num(p.markPrice), rate = P.num(p.fundingRate); if (cash && mark > 0 && rate) { agree.push(Math.abs(rate) / Math.abs(cash / mark)); signed += 1; if (Math.sign(rate) === Math.sign(cash)) signs += 1; } }
  const data = { series: series.length, points: raw.length, keys: keysOf(raw[0]), first: raw[0] || null, last: raw.at(-1) || null, timestampType: typeOf(raw[0]?.timestamp), order: times.length > 1 ? (times[0] < times.at(-1) ? 'oldest first' : 'newest first') : 'unknown', intervalS: median(gaps), rateOverCashByMark: n(median(agree)), signsAgree: signed ? `${signs} of ${signed}` : 'no point with both', weekPoints: pts.length };
  if (!pts.length) return { fail: `No settled funding for ${want}: the desk would show no carry.`, data }; const f = C.fundingStats(pts, { nowS: Date.now() / 1000, intervalS: me?.fundingIntervalS || 3600 });
  const off = data.rateOverCashByMark !== null && Math.abs(data.rateOverCashByMark - 1) > 0.1; const late = f.ageS > 2 * (me?.fundingIntervalS || 3600) + 600;
  if (data.intervalS && me && Math.abs(data.intervalS - me.fundingIntervalS) > 60) return { warn: `Funding points are ${data.intervalS} seconds apart and the market's terms say ${me.fundingIntervalS}: the hourly rate would be scaled wrongly.`, data };
  if (late) return { warn: `The newest settled funding of ${want} is ${Math.round(f.ageS / 60)} minutes old.`, data };
  return { pass: `${series.length} markets, ${pts.length} hours for ${want} (${data.order}, every ${data.intervalS} s). Last hour ${n(f.last.perHour * 1e4, 4)} bps, a day's average ${f.avg24h === null ? 'not covered' : `${n(f.avg24h * 1e4, 4)} bps an hour`}, the sign held for ${f.streakH} hours.${off ? ` Note: the venue's own rate field is ${data.rateOverCashByMark} times cash over mark; the desk uses the cash.` : ' The venue\'s rate field agrees with cash over mark.'}`, data };
});
await check('units', async () => {
  units = P.readUnits({ markets, stats, funding }); const data = { fee: units.fee, fundingNow: units.fundingNow, eightOverCurrent: n(units.eightOverCurrent), takerRaw: me?.takerRaw ?? null };
  if (!units.fee.unit) return { fail: `The taker fee's unit cannot be read from the figures (median raw value ${units.fee.median}; ${units.fee.fits.length ? `it fits ${units.fee.fits.join(' and ')}` : 'it fits neither a decimal nor a percent of 1 to 10 bps'}). The desk shows no cost. Set EMBER_PHOENIX_FEE_UNIT=decimal or percent once you know.`, data };
  const fee = `The taker fee is a ${units.fee.unit}${units.fee.forced ? ' (set by EMBER_PHOENIX_FEE_UNIT)' : ''}: ${want} pays ${n(me.takerRaw * units.fee.k, 3)} bps.`;
  if (!units.fundingNow.unit) return { warn: `${fee} The live funding rate's unit could not be settled (${units.fundingNow.n} markets to compare, ${units.fundingNow.fits.join(' and ') || 'no'} fit): the board shows the last settled hour instead of the hour in progress.`, data };
  return { pass: `${fee} The live funding rate is a ${units.fundingNow.unit} per eight hours (eight hour rate over current rate: ${data.eightOverCurrent}).`, data };
});
let book = null;
await check('book', async () => {
  if (!me) return { skip: 'no market' }; const got = await P.book(me.symbol, { ttlMs: 0 }); book = got.book; const top = C.bookTop(book); const s = stats.find(x => x.symbol === me.symbol); let plain = null; try { plain = P.bookOf((await P.phxGet(`/v1/view/orderbook/${encodeURIComponent(me.symbol)}`, {}, { ttlMs: 0, family: 'book' })).body); } catch {}
  const usdOf = side => Math.round(C.bookSide(book, side).reduce((a, l) => a + l[0] * l[1], 0)); const whole = book.bids.length + book.asks.length >= 20 && [...book.bids, ...book.asks].every(l => Number.isInteger(l[1])); /* a real book in units has fractions somewhere among twenty levels */
  const data = { bids: book.bids.length, asks: book.asks.length, top: [book.bids[0] || null, book.asks[0] || null], mid: top.mid, venueMid: book.mid, spreadBps: n(top.spreadBps, 3), crossed: top.crossed, bidUsd: usdOf('sell'), askUsd: usdOf('buy'), sizesAllWhole: whole, withoutSplines: plain ? { bids: plain.bids.length, asks: plain.asks.length } : null, midVsMarkBps: s && top.mid ? n(C.basisBps(top.mid, s.mark), 3) : null };
  if (!book.bids.length || !book.asks.length) return { fail: `${want}'s book came back with ${book.bids.length} bids and ${book.asks.length} asks.`, data };
  if (data.midVsMarkBps !== null && Math.abs(data.midVsMarkBps) > 100) return { warn: `${want}'s book mid is ${data.midVsMarkBps} bps from its mark: are the levels [price in dollars, size in units]?`, data };
  if (whole && me.lotDecimals > 0) return { warn: `${want}: every size in the book is a whole number although a lot is ${10 ** -me.lotDecimals}: the sizes may be in lots, not units. Depth $${data.askUsd.toLocaleString('en-US')} on the ask if they are units.`, data };
  return { pass: `${want}: ${book.bids.length} bids and ${book.asks.length} asks, a spread of ${data.spreadBps} bps, $${data.bidUsd.toLocaleString('en-US')} bid and $${data.askUsd.toLocaleString('en-US')} offered${plain ? ` (${plain.bids.length}/${plain.asks.length} levels when the switch for the makers' quotes is left out)` : ''}; the mid sits ${data.midVsMarkBps} bps from the mark.`, data };
});
let sigma = null;
await check('movement', async () => {
  if (!me) return { skip: 'no market' }; const r = await P.phxGet(`/v1/candles/${encodeURIComponent(me.symbol)}`, { timeframe: '1h', limit: 168 }, { ttlMs: 0, family: 'candles' }); const raw = Array.isArray(r.body) ? r.body : []; const cs = P.candleRows(raw); sigma = C.sigmaDaily(cs);
  const data = { count: raw.length, keys: keysOf(raw[0]), first: raw[0] || null, timeReadsAs: raw[0] ? (Number(raw[0].time) > 1e11 ? 'milliseconds' : 'seconds') : 'unknown', order: cs.length > 1 && raw[0] && P.timeS(raw[0].time) === cs[0].t ? 'oldest first' : 'newest first', intervalS: cs.length > 1 ? median(cs.slice(1).map((c, i) => c.t - cs[i].t)) : null, sigmaDayPct: n(sigma * 100, 4) };
  if (sigma === null) return { warn: `${raw.length} hourly candles for ${want}: not enough to measure a day of movement, so the guard cannot quote a chance of liquidation there.`, data };
  return { pass: `${cs.length} hourly candles (${data.timeReadsAs}, ${data.order}). ${want} moves ${data.sigmaDayPct}% on a normal day.`, data };
});
await check('jupiter', async () => { if (!B.basisConfig().jupiter) return { skip: 'EMBER_BASIS_JUPITER=0' }; if (!String(process.env.SOLANA_RPC_URL || process.env.EMBER_BASIS_JUPITER_URL || '').trim()) return { skip: 'no SOLANA_RPC_URL here: Jupiter Perps is read from the chain. The desk works without it.' }; const list = await B._deps.jupiter(); if (!list.length) return { warn: 'the chain read came back empty' }; return { pass: `${list.map(m => `${m.symbol} ${m.mark} (borrow ${n(m.borrowPerHour.long * 24 * 1e4, 3)} / ${n(m.borrowPerHour.short * 24 * 1e4, 3)} bps a day long / short)`).join(', ')}.`, data: list.map(m => ({ symbol: m.symbol, mark: m.mark, openBps: m.openBps, impactScalarUsd: m.impactScalarUsd, borrowPerHour: m.borrowPerHour, maintRatio: m.maintRatio })) }; });
await check('ticket', async () => {
  if (!me) return { skip: 'no market' }; const t = await B.quoteFor({ market: want, side: 'long', usd: 1000, leverage: 2, days: 1 }); const p = t.phoenix; const data = { ok: p.ok, reasons: p.reasons, entry: p.entry, carry: p.carry, liq: p.liq, order: p.order ?? null, compare: t.compare };
  if (!p.ok) return { warn: `A $1,000 long of ${want} at 2x for a day is refused: ${p.reasons.map(r => r.text).join(' ')}`, data };
  return { pass: `A $1,000 long of ${want} at 2x for a day: ${p.entry.totalBps} bps to get in (${p.entry.slipBps} of price, ${p.entry.feeBps} of fee), ${p.carry.perDayBps} bps a day of carry, liquidation at ${p.liq.price} (${p.liq.sigmas} days of normal movement, ${p.liq.touchPct}% within the day). The order: ${p.order.lots} lots, a limit of ${p.order.limitTicks} ticks ($${p.order.limitAt}).${t.jupiter ? ` On Jupiter Perps the same costs ${t.jupiter.entry.totalBps} bps to open.` : ''}`, data };
});
const wallet = opt('--wallet');
if (wallet) await check('wallet', async () => {
  const O = await import('../solana/basis-order.mjs'); const w = await O.walletView(wallet, { demo: !String(process.env.SOLANA_RPC_URL || '').trim() }); const data = { exists: w.exists, canOpen: w.canOpen, state: w.state, account: w.account, collateralUsd: w.collateralUsd, freeUsd: w.freeUsd, positions: w.positions?.length ?? 0, feeMultiplier: w.feeMultiplier, walletUsdc: w.walletUsdc };
  if (!w.exists) return { warn: w.note, data }; if (!w.canOpen) return { warn: w.note, data };
  let line = `Account ${w.account.slice(0, 6)}…: $${w.collateralUsd} of collateral, $${w.freeUsd} free, ${w.positions.length} position${w.positions.length === 1 ? '' : 's'}${w.feeMultiplier !== 1 ? `, fees at ${w.feeMultiplier}x` : ''}.`;
  try { const built = await O.prepareOpen({ sender: wallet, market: want, side: 'long', usd: 20, leverage: 2, days: 1 }, { demo: !flag('--build') }); line += built.demo ? ' A $20 long passes the guard (not built: add --build to build and simulate it).' : ` A $20 long was built and simulated (${built.simulated.units} compute units); nothing was signed or sent.`; data.open = { demo: Boolean(built.demo), promise: built.promise, deposit: built.deposit, simulated: built.simulated ?? null }; }
  catch (e) { data.open = { code: e.code, reasons: e.reasons || [] }; return { warn: `${line} A $20 long is refused: ${(e.reasons || []).map(r => r.text).join(' ') || e.message}`, data }; }
  return { pass: line, data };
});
const usage = P.phxUsage(); const fails = report.filter(r => r.status === 'FAIL').length, warns = report.filter(r => r.status === 'WARN').length;
const verdict = fails ? `NOT READY: ${fails} check${fails === 1 ? '' : 's'} failed.` : warns ? `READY, with ${warns} thing${warns === 1 ? '' : 's'} to look at.` : 'READY: the desk reads this venue as the code expects.';
say(`\n${verdict}  (${usage.calls} requests, ${usage.throttled} throttled)`);
const doc = { at: new Date().toISOString(), api: clean(cfg.base), fixture: src.fixture, market: want, verdict, checks: report, requests: usage.calls };
if (asJson) console.log(JSON.stringify(doc, null, 2));
const outFile = opt('--out'); if (outFile) { writeFileSync(outFile, JSON.stringify(doc, null, 2)); say(`Wrote ${outFile}: the shapes and readings above, and no secret (Basis has no key; a wallet address given with --wallet is in it).`); }
process.exit(fails ? 1 : 0);
