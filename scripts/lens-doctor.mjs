// 🔎🔔 Lens doctor: a live check of everything Lens and Watch read, from this machine, with this machine's own Coingecko key.
// The tests and the smoke run on fixtures; this is the other half. It calls the real Coingecko API (and a Solana RPC when one is set)
// through the SAME code the server runs (solana/coingecko.mjs, solana/lens.mjs), so a field Coingecko names differently than the code
// expects, or an endpoint the key's plan does not open, shows up here as a FAIL with its name and not on a phone as a missing card.
// It also checks the two things the code takes on trust from Coingecko's reference pages: that a trade's block number is its Solana
// slot, and that the range endpoint reaches a token's first minute. It also walks the screener: Coingecko's megafilter for coins held
// to Solana, with bounds whose effect can be checked in the answer. And it reads a wallet: the four wallet endpoints, on the wallet
// behind one of the trades it has just read, so that swap must be in the wallet's own trades. Nothing is bought, built or signed;
// about fifty requests.
//
//   npm run lens:doctor                          the checks, in words: on BONK, and on a Solana pool opened in the last two hours
//   npm run lens:doctor -- --token <mint|link>   the per-token checks on another token
//   npm run lens:doctor -- --wallet <address|link>   read this wallet in place of the one behind a trade
//   npm run lens:doctor -- --push "ExponentPushToken[...]"   also send one test notification through Expo's push service
//                                                (the phone shows its token in the app: Watch, then "This phone")
//   npm run lens:doctor -- --json                the report as one JSON document
//
// The key comes from the environment or from .env (COINGECKO_API_KEY). It is never printed: not in a line, not in an error, not in
// the JSON. The last check reads everything this script wrote and fails if the key is in it.
import { loadProjectEnv } from './load-env.mjs';

if (process.env.EMBER_NO_ENV_FILE !== '1') loadProjectEnv();
const args = process.argv.slice(2); const flag = k => args.includes(k); const opt = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] || '') : ''; };
const asJson = flag('--json'); const CG = await import('../solana/coingecko.mjs'); const L = await import('../solana/lens.mjs'); const W = await import('../solana/watch.mjs');
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

const report = []; const lines = []; const say = s => { lines.push(s); if (!asJson) console.log(s); };
/** Words fit to print: never the key, and a URL is its host. */
const clean = s => { let t = String(s ?? ''); const key = CG.cgConfig().key; if (key) t = t.split(key).join('[key]'); return t.replace(/x_cg_(pro|demo)_api_key=[^&\s"']+/gi, 'x_cg_$1_api_key=[key]').replace(/CG-[A-Za-z0-9]{16,}/g, '[key]').replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, u => { try { return new URL(u).host; } catch { return '(an address)'; } }); };
const note = (status, name, text, data = undefined) => { report.push({ check: name, status, text: clean(text), ...(data === undefined ? {} : { data }) }); say(`  ${status.padEnd(4)}  ${name.padEnd(10)} ${clean(text)}`); };
/** Run one check. `fn` answers the words for a PASS, or { warn } / { skip } / { fail }; a throw is a FAIL with the reason. */
async function check(name, fn) { try { const r = await fn(); if (r && typeof r === 'object' && (r.warn || r.skip || r.fail)) note(r.fail ? 'FAIL' : r.warn ? 'WARN' : 'SKIP', name, r.fail || r.warn || r.skip); else note('PASS', name, typeof r === 'string' ? r : r?.text || 'ok'); return r; } catch (e) { note('FAIL', name, String(e?.message || e)); return null; } }
const n = v => Number(v || 0).toLocaleString('en-US'); const when = s => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ');
const planHint = e => (e instanceof CG.CgError && (e.status === 401 || e.status === 403) ? ' This endpoint needs the Analyst plan or above: the hackathon key is one.' : '');

say(`Lens doctor · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
const cfg = CG.cgConfig();
await check('key', () => (cfg.configured ? `set (never printed) · ${cfg.plan} plan at ${new URL(cfg.base).host} · ${cfg.rpm} requests a minute budgeted` : { fail: 'COINGECKO_API_KEY is not set. Put it in .env (COINGECKO_API_KEY=...) or in the environment and run this again.' }));
if (!cfg.configured) { if (asJson) console.log(JSON.stringify({ ok: false, report }, null, 2)); process.exit(1); }
const real = /(^|\.)coingecko\.com$/i.test(new URL(cfg.base).host); if (!real) note('WARN', 'key', `COINGECKO_API_BASE points at ${new URL(cfg.base).host}, not at Coingecko: this run checks that host, and the app will say "test fixtures"`);
await check('ping', async () => `Coingecko answers: "${(await CG.ping()).said}"`);
await check('plan', async () => { if (cfg.plan === 'demo') return { warn: 'a Demo key: the holders, a token\'s trades in a range and the liquidity events are Analyst plan and above, so Lens will show them as missing and never call a token clean.' }; const k = await CG.keyUsage(); return `${k.plan} · ${n(k.rateLimitPerMinute)} requests a minute · ${n(k.remainingThisMonth)} of ${n(k.monthlyCredit)} calls left this month`; });

// ---- the chain, when this machine has an RPC: the mint account, and two things checked against it
const rpcUrl = (await import('../solana/rpc.mjs')).rpcPrimary(); let conn = null; if (rpcUrl) { const { Connection } = await import('@solana/web3.js'); conn = new Connection(rpcUrl, 'confirmed'); }
await check('rpc', async () => { if (!conn) return { warn: 'no SOLANA_RPC_URL here: the mint account is not read (Lens then shows Coingecko\'s own reading of the authorities and says so), and two checks below are skipped.' }; return `slot ${n(await conn.getSlot())} at ${new URL(rpcUrl).host}`; });

// ---- one token, every source
let scan = L.parseScan(opt('--token') || BONK); let mint = scan.kind === 'address' ? scan.address : '';
await check('token', async () => { if (scan.kind !== 'address') { const r = await L.resolveScan(scan, {}); if (!r.mint) return { fail: `"${opt('--token')}" fits several tokens: pass the address` }; mint = r.mint; } const m = await CG.tokensMulti([mint]); const t = m.tokens.get(mint); if (!t) { const d = await CG.poolDetail(mint, '', { quotes: L.QUOTES }).catch(() => null); if (d?.pool?.token?.mint) { mint = d.pool.token.mint; return `a pool address: its token is ${d.pool.token.symbol} (${mint})`; } return { fail: `Coingecko lists no token at ${mint} on Solana` }; }
  return `${t.symbol} (${t.name}) · $${t.priceUsd} · $${n(Math.round(t.reserveUsd || 0))} in its pools · $${n(Math.round(t.volume24hUsd || 0))} traded in 24 h`; });
const info = await check('info', async () => { const i = await CG.tokenInfo(mint); const miss = ['mintAuthority', 'freezeAuthority', 'honeypot'].filter(k => i[k] === null); const text = `mint authority "${i.mintAuthority}", freeze authority "${i.freezeAuthority}", honeypot "${i.honeypot}" · score ${i.gtScore} · ${n(i.holders)} holders · developer ${i.developer ? `${i.developer.slice(0, 6)}… holding ${i.developerPct}%` : 'not named'}${i.launchpad ? ` · launchpad ${i.launchpad.graduationPct}% ${i.launchpad.completed ? 'graduated' : 'on its curve'}` : ''}`; return miss.length ? { warn: `${text}. Not sent: ${miss.join(', ')}` } : { text, data: i }; });
const pools = await check('pools', async () => { const p = await CG.tokenPools(mint); if (!p.pools.length) return { fail: 'Coingecko lists no pool for it' }; const oldest = Math.min(...p.pools.map(x => x.createdAt).filter(Boolean)); const deep = [...p.pools].sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0))[0]; return { text: `${p.pools.length} pool(s), the deepest on ${deep.dexName} ($${n(Math.round(deep.reserveUsd || 0))}) · the oldest opened ${when(oldest)} UTC`, data: { main: deep.address, oldest } }; });
const main = pools?.data?.main || '';
if (main) await check('pool', async () => { const d = (await CG.poolDetail(main, mint, { quotes: L.QUOTES })).pool; const sides = d.buyUsd && Number.isFinite(d.buyUsd.h1) && Number.isFinite(d.sellUsd?.h1); const text = `${d.name} on ${d.dexName} · fee ${d.feePct}% · locked ${d.lockedPct === null ? 'not given' : `${d.lockedPct}%`} · last hour: ${sides ? `$${n(Math.round(d.buyUsd.h1))} bought, $${n(Math.round(d.sellUsd.h1))} sold` : 'no volume by side'}`; return sides ? text : { warn: `${text}. Coingecko sent no buy and sell volume (include_volume_breakdown): Lens cannot say when sellers are ahead.` }; });
const holders = await check('holders', async () => { try { const h = await CG.topHolders(mint, { holders: 40, pnl: true }); if (!h.holders.length) return { warn: 'Coingecko sent an empty holders list for this token' }; const withPnl = h.holders.filter(x => x.realizedUsd !== null || x.unrealizedUsd !== null).length; const named = h.holders.filter(x => x.label).length;
    return { text: `${h.holders.length} holders, the largest ${h.holders[0].pct}% · ${named} with a name from Coingecko · ${withPnl} with their gain or loss · updated ${when(h.updatedAt)} UTC`, data: h.holders }; } catch (e) { throw new Error(`${e.message}.${planHint(e)}`); } });
if (holders?.data && conn) await check('owners', async () => { const list = holders.data.slice(0, 10).map(h => h.address); const m = await L._deps.owners(list).catch(async () => { const { PublicKey } = await import('@solana/web3.js'); const infos = await conn.getMultipleAccountsInfo(list.map(a => new PublicKey(a))); return new Map(list.map((a, i) => [a, { program: infos[i]?.owner.toBase58() || '', tokenOwner: '' }])); });
  const tok = list.filter(a => m.get(a)?.tokenOwner || /^Token/.test(m.get(a)?.program || '')).length; const rows = L.classifyHolders(holders.data.slice(0, 10), { owners: m }); const kinds = rows.reduce((o, r) => ({ ...o, [r.kind]: (o[r.kind] || 0) + 1 }), {});
  const text = `of the ten largest: ${Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(', ')}`; return tok ? { warn: `${text}. ${tok} of the addresses Coingecko sent are token accounts, not their owners: Lens reads each as its owner (one RPC call a reading).` } : `${text} · the addresses are owners, as Lens expects`; });
if (main) await check('liquidity', async () => { try { const e = await CG.poolLiquidityEvents(main, { perPage: 50 }); if (!e.covered) return { skip: 'the main pool is not on PumpSwap or Meteora DAMM v2: Coingecko keeps no liquidity events for it, and Lens says so on the card' }; const r = L.readLiquidity(e, {}); return `${e.events.length} event(s) · last 24 h: $${n(Math.round(r.added24hUsd))} added, $${n(Math.round(r.removed24hUsd))} removed`; } catch (e) { throw new Error(`${e.message}.${planHint(e)}`); } });

// ---- the trades: the block of a trade is its slot, and the order they come in
const latest = await check('trades', async () => { try { const t = await CG.tokenTrades(mint, { pages: 1, perPage: 50 }); if (!t.trades.length) return { warn: 'no trade in the last 24 hours for this token' }; const blocks = t.trades.filter(x => Number.isFinite(x.block)).length; const seqs = t.trades.filter(x => Number.isFinite(x.seq)).length;
    const text = `${t.trades.length} trade(s) · sent ${t.order === 'desc' ? 'newest first' : t.order === 'asc' ? 'oldest first' : 'in no order that can be told'} · ${blocks} with a block number, ${seqs} with their place in it`; if (blocks < t.trades.length) return { fail: `${text}. Without a block number Lens reads the first trades by the second, not by the block.` }; return { text, data: t.trades }; } catch (e) { throw new Error(`${e.message}.${planHint(e)}`); } });
if (latest?.data && conn) await check('slot', async () => { const t = latest.data[latest.data.length - 1]; const tx = await conn.getTransaction(t.tx, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }); if (!tx) return { warn: `the RPC does not have transaction ${t.tx.slice(0, 8)}… (yet): run the doctor again` }; return tx.slot === t.block ? `a trade's block number is its Solana slot (${n(t.block)}), so "the first block" in Lens is one slot` : { fail: `Coingecko says block ${n(t.block)} for a trade the chain has in slot ${n(tx.slot)}: Lens's "first block" would not be a slot. Tell the developer.` }; });

// ---- a token's first minute: the reading Lens is for, on a pool opened in the last two hours
const feed = await check('feed', async () => { const [tr, nw] = await Promise.all([L.lensFeed('trending', { duration: '1h', limit: 20 }), L.lensFeed('new', { limit: 40 })]); if (!tr.rows.length || !nw.rows.length) return { warn: `trending: ${tr.rows.length} token(s), new: ${nw.rows.length}` }; return { text: `trending: ${tr.rows.length} tokens (first: ${tr.rows[0].symbol}) · new: ${nw.rows.length} (newest opened ${when(nw.rows[0].createdAt)} UTC)`, data: nw.rows }; });
const now = Math.floor(Date.now() / 1000); const young = (feed?.data || []).filter(r => r.createdAt && now - r.createdAt > 300 && now - r.createdAt < 7200 && (r.buys1h || 0) > 0).sort((a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0))[0] || null;
if (!young) note('SKIP', 'first', 'no pool between five minutes and two hours old with a trade in Coingecko\'s newest list right now: run the doctor again in a few minutes');
else await check('first', async () => { try { const r = await CG.tokenTradesRange(young.mint, { from: young.createdAt, to: young.createdAt + L.FIRST.windowS, pages: 4 }); const s = L.sliceFirst(r.trades, { openedAt: young.createdAt });
    if (!s) return { fail: `${young.symbol} opened ${when(young.createdAt)} UTC and Coingecko's range endpoint holds no trade from its first two minutes: Lens could not say who got in first on a new token.` };
    const text = `${young.symbol} (opened ${when(young.createdAt)} UTC): ${r.trades.length} trade(s) in its first two minutes${r.complete ? '' : `, more than the ${r.pages} pages read`} · sent ${r.order === 'desc' ? 'newest first' : r.order === 'asc' ? 'oldest first' : 'in one block'} · the first ${s.secondsAfterOpen} s after the pool opened · first block: ${s.rings.block.wallets} wallet(s), ${s.rings.block.buys} buy(s)`;
    return s.secondsAfterOpen > 60 ? { warn: `${text}. The first trade Coingecko holds is over a minute after the pool opened: its earliest trades may be missing.` } : text; } catch (e) { throw new Error(`${e.message}.${planHint(e)}`); } });

// ---- the screener: Coingecko's megafilter for coins, held to Solana (a paid plan's endpoint: Analyst and above)
if (cfg.plan === 'demo') note('SKIP', 'megafilter', 'a Demo key: the megafilter is for paid plans (Analyst and above), so the app\'s screens answer 403 with that reason. Trending and New are not touched.');
else {
  const mf = await check('megafilter', async () => { try {
    const f = { platform: CG.NETWORK, marketCapMin: 1_000_000, volumeMin: 250_000, order: 'volume_desc', changes: ['1h', '24h', '7d', '30d'] }; const r = await CG.coinsMegafilter(f, { ttlMs: 0 });
    if (!r.coins.length) return { fail: 'no coin on Solana with a market cap of $1 million and $250,000 traded came back: the bounds were not read as the reference page says they are' };
    const out = r.coins.filter(c => !(c.marketCapUsd >= f.marketCapMin) || !(c.volume24hUsd >= f.volumeMin)); if (out.length) return { fail: `${out.length} of the ${r.coins.length} coins are outside the bounds that were sent (${out[0].symbol}: market cap $${n(Math.round(out[0].marketCapUsd || 0))}, $${n(Math.round(out[0].volume24hUsd || 0))} traded): the filters' names are not what Coingecko reads` };
    const sorted = r.coins.every((c, i) => !i || (r.coins[i - 1].volume24hUsd ?? 0) >= (c.volume24hUsd ?? 0)); const c = r.coins[0]; const carried = ['1h', '24h', '7d', '30d'].filter(d => c.changePct[d] !== undefined);
    const text = `${r.total === null ? `${r.coins.length} coins on the first page` : `${n(r.total)} coins on Solana pass (market cap $1M or more, $250K or more traded)`} · the most traded: ${c.symbol} ($${n(Math.round(c.volume24hUsd || 0))}) · its change over ${carried.join(', ') || 'no window'} came with it`;
    const warns = [r.total === null ? 'Coingecko sent no `total` header, so the app pages on by whether a page came back full' : '', sorted ? '' : 'the rows did not come in the order asked for (the most traded first)', carried.length < 4 ? `the change over ${['1h', '24h', '7d', '30d'].filter(d => !carried.includes(d)).join(', ')} did not come` : ''].filter(Boolean);
    return warns.length ? { warn: `${text}. ${warns.join('; ')}.`, data: r.coins } : { text, data: r.coins }; } catch (e) { throw new Error(`${e.message}.${planHint(e)}`); } });
  if (mf?.data) await check('coin ids', async () => { const m = await CG.coinSolanaMints(); const found = mf.data.filter(c => m.byId.get(c.id)); const text = `${n(m.byId.size)} coins on coingecko.com have a token on Solana · ${found.length} of the ${mf.data.length} screened coins are among them`;
    return found.length < mf.data.length ? { warn: `${text}. The others are read one by one, a request each: ${mf.data.filter(c => !m.byId.get(c.id)).slice(0, 4).map(c => c.id).join(', ')}` } : text; });
  await check('screen', async () => { const v = await L.lensScreen({ preset: 'small' }, {}); const text = `"${v.title}" (${v.words.join('; ')}): ${v.rows.length} row(s)${v.total === null ? '' : ` of ${n(v.total)}`}${v.rows[0] ? `, the first ${v.rows[0].symbol} with $${n(Math.round(v.rows[0].liquidityUsd || 0))} in its pools` : ''} · left out: ${v.leftOut.noMint} with no mint, ${v.leftOut.noPool} with no pool, ${v.leftOut.thin} with less than $${n(v.liqMinUsd)} in its pools on Solana`;
    if (!v.rows.length) return { warn: `${text}. Nothing passes this screen right now.` }; return v.gaps.length ? { warn: `${text}. ${v.gaps.join(' ')}` } : text; });
}

// ---- the whole reading, as the phone gets it
const reading = async (what, q) => check(what, async () => { const v = await L.lens(q, {}); if (v.candidates) return { fail: 'a name several tokens share' }; const c = v.verdict.counts; const text = `${v.token.symbol}: "${v.verdict.headline}" · ${c.bad} red, ${c.warn} to weigh, ${c.good} clean · who got in first: ${v.first.status}${v.first.status === 'ok' ? ` (${v.first.rings.block.wallets} wallet(s) in the first ${v.first.unit})` : ''} · sources: ${v.sources.map(s => s.name).join(', ')}`; return v.gaps.length ? { warn: `${text}. Not read: ${v.gaps.join(' | ')}` } : text; });
if (mint) await reading('lens', mint); if (young) await reading('lens new', young.mint);

// ---- 👛 a wallet: Coingecko's four wallet endpoints (what it holds, what it made, its swaps, its transfers) through the code the app's
// wallet reading runs. With no --wallet, the wallet behind the oldest of the trades read above: that swap is in the token's own trades,
// so it must be in the wallet's, on the same side, and that is checked. A paid plan's endpoints (Analyst and above).
const LW = await import('../solana/lens-wallet.mjs');
if (cfg.plan === 'demo') note('SKIP', 'wallet', 'a Demo key: the wallet endpoints are for paid plans (Analyst and above), so the wallet reading answers 403 with that reason. Nothing else in the app reads them.');
else await check('wallet', async () => {
  const given = opt('--wallet'); let who = '', seen = null;
  if (given) { const s = LW.parseWallet(given); if (s.kind !== 'wallet') return { fail: `--wallet: ${s.reason}` }; who = s.address; }
  else { seen = [...(latest?.data || [])].filter(t => L.isAddress(t.wallet) && t.tx && (t.side === 'buy' || t.side === 'sell')).sort((x, y) => (x.at ?? 0) - (y.at ?? 0) || (x.block ?? 0) - (y.block ?? 0) || (x.seq ?? 0) - (y.seq ?? 0))[0] || null; who = seen?.wallet || ''; }
  if (!who) return { skip: 'no wallet to read: no trade above names one. Pass --wallet <address or link>.' };
  let v; try { v = await LW.lensWallet(who, {}); } catch (e) { throw new Error(`${e.message}.${planHint(e)}`); }
  const T = v.totals; const usd = x => (Number.isFinite(x) ? `$${n(Math.round(x))}` : 'no figure');
  const text = `${who.slice(0, 4)}…${who.slice(-4)}${seen ? ' (behind the oldest trade read above)' : ''}: "${v.verdict.headline}" · ${n(T.holdings)} holding(s), ${usd(T.valueUsd)} by Coingecko's count, ${n(T.priced)} with a price · ${T.exitUsd === null ? 'no holding whose way out can be judged' : `its pools could pay about ${usd(T.exitUsd)} of ${usd(T.exitOfUsd)}`} · ${v.read.pnl ? `PnL over ${n(v.pnl.tokens)} token(s)` : 'PnL NOT read'} · ${v.read.trades ? `${n(v.activity.swaps)} swap(s)` : 'swaps NOT read'}, ${v.read.transfers ? `${n(v.activity.in)} in and ${n(v.activity.out)} out by transfer` : 'transfers NOT read'} in ${LW.WALLET_RULES.days} days`;
  const warns = [...v.gaps];
  if (T.read && !v.holdings.some(h => h.type === 'native')) warns.push('No native-coin row came back (token_type "native"): either this wallet holds no SOL, or Coingecko does not send the native coin here and a wallet\'s SOL is left out of its reading.');
  if (T.read && !T.priced) warns.push('Not one of its holdings came with a price: if this wallet holds anything that trades, a balance\'s price is not where the reference page puts it.');
  let same = '';
  if (seen && v.read.trades) {
    /* the swap as the wallet's side tells it: in the reading's own list, or (a wallet with more swaps than the list shows) asked for by its token */
    let side = ''; const row = v.activity.rows.find(a => a.kind === 'swap' && a.tx === seen.tx); if (row) side = row.got.mint === mint ? 'buy' : row.gave.mint === mint ? 'sell' : 'other';
    if (!row) { const more = await CG.walletTrades(who, { token: mint, perPage: 100 }).catch(() => null); const t = more?.trades.find(x => x.tx === seen.tx); if (t) side = t.gotMint === mint ? 'buy' : t.gaveMint === mint ? 'sell' : 'other'; }
    if (!side) warns.push(`The token's own trades show this wallet in ${seen.tx.slice(0, 8)}… (${when(seen.at)} UTC) and the wallet's trades do not hold that swap: the wallet trades endpoint is behind, or it is not reading this network as its reference page says. Run the doctor again.`);
    else if (side !== seen.side) return { fail: `${text}. The swap ${seen.tx.slice(0, 8)}… is a ${seen.side} of the token in the token's own trades, and the wallet's trades name its sides another way (from_token_address is not what the wallet gave): the wallet reading would say bought where it sold.` };
    else same = ` · the swap the token's own trades show (${seen.tx.slice(0, 8)}…) is in the wallet's trades, on the same side`;
  }
  return warns.length ? { warn: `${text}${same}. ${warns.join(' ')}` } : `${text}${same}`;
});

// ---- Watch: the rounds' read, and (when asked) one real push
await check('watch', async () => { const m = await CG.tokensMulti([mint, ...(young ? [young.mint] : [])], { ttlMs: 0 }); return `a round reads ${m.tokens.size} watched token(s) in one request · Watch is ${W.watchOn() ? 'on' : 'OFF (SOLANA_WATCH=0)'}, push ${W.pushOn() ? 'through Expo' : 'OFF (WATCH_PUSH=0)'}, a round every ${W.watchStatus().everyS} s`; });
const pushTo = opt('--push');
if (pushTo) await check('push', async () => { if (!W.isPushToken(pushTo)) return { fail: 'that is not an Expo push token: it reads ExponentPushToken[...] and the app shows it under Watch, "This phone"' }; const [t] = await W._deps.push([{ to: pushTo, title: 'Ember Watch: the doctor says hello', body: 'If this reached the phone, alerts will too.', sound: 'default', priority: 'high', channelId: 'alerts', data: { type: 'watch', kind: 'test', mint: '', symbol: '' } }]);
  if (t?.status === 'ok') return 'Expo took the notification: look at the phone'; return { fail: `Expo refused it: ${t?.message || 'no reason given'}${t?.details?.error ? ` (${t.details.error})` : ''}${/credential|FCM|InvalidCredentials/i.test(JSON.stringify(t || {})) ? '. The app\'s Firebase key is not uploaded to Expo yet: see docs/lens.md, "Push".' : ''}` }; });
else note('SKIP', 'push', 'no --push "ExponentPushToken[...]" given: no notification sent');

const u = CG.cgUsage(); say(`  ${u.calls} request(s) to Coingecko, ${u.errors} failed, ${u.retried} retried`);
const key = cfg.key; const leaked = key && (lines.join('\n').includes(key) || JSON.stringify(report).includes(key)); note(leaked ? 'FAIL' : 'PASS', 'secrecy', leaked ? 'THE KEY IS IN THIS OUTPUT: do not share it, and tell the developer' : 'the key is in nothing this script wrote');
const fails = report.filter(r => r.status === 'FAIL').length, warns = report.filter(r => r.status === 'WARN').length;
say(`\n${fails ? `${fails} check(s) FAILED` : 'Every check passed'}${warns ? `, ${warns} warning(s)` : ''}.`);
if (asJson) console.log(JSON.stringify({ ok: !fails, fails, warns, report: report.map(({ data, ...r }) => r) }, null, 2));
process.exit(fails ? 1 : 0);
