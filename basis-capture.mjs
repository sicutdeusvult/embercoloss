#!/usr/bin/env node
// basis-capture.mjs · records what the live Basis desk answers right now, so the demo video and the preview images can be rendered
// on real market data instead of test fixtures.
//
//   node basis-capture.mjs                                   (reads https://embercurve.fun)
//   node basis-capture.mjs http://127.0.0.1:4173             (or a local Ember)
//   node basis-capture.mjs --wallet <address>                (also asks the guarded open for that wallet: see below)
//
// What it does: requests to public pages of your own Ember, the same ones a visitor's browser makes, about 350 of them, paced under
// the server's rate limits; it takes five to seven minutes, most of it waiting for the board to read every market's book. It writes
// ONE file next to itself: basis-capture.json.
// What it does not do: it sends no key, signs nothing and sends no transaction. Without --wallet it only reads (GET).
// With --wallet <address> (a wallet that has an account on Phoenix) it also asks POST /api/solana/basis/open three times for that
// wallet: inside the limits, too close to liquidation, and under a cost cap too tight to meet. On a full server the first answer carries an UNSIGNED transaction, built and simulated;
// nothing can happen with it without the wallet's signature, and its blockhash is dead a minute later. The address goes into the
// file (it is public on chain); the balances the answer carries are blanked before the file is written.
// Needs Node 18 or newer. No dependencies.

import { writeFileSync } from 'node:fs';

const RAW = process.argv.slice(2); const opt = k => { const i = RAW.indexOf(k); return i >= 0 ? String(RAW[i + 1] || '') : ''; };
const WALLET = opt('--wallet'); const OUT = opt('--out') || 'basis-capture.json'; const FLAGS = new Set(RAW.filter(a => a.startsWith('--')));
const ARGS = RAW.filter((a, i) => !a.startsWith('--') && !['--wallet', '--out'].includes(RAW[i - 1]));
const BASE = String(ARGS[0] || 'https://embercurve.fun').replace(/\/+$/, '');
const TIMEOUT_MS = 30_000; const sleep = ms => new Promise(r => setTimeout(r, ms)); const enc = encodeURIComponent; const say = s => process.stdout.write(`${s}\n`);
/* the server's limits, per visitor: 120 reads a minute, 90 quotes a minute, 30 opens a minute. Each kind keeps its own pace under them. */
const PACE = { read: 560, quote: 760, open: 2400, picture: 200, shell: 260 }; const lastAt = {};

/** One address in a fixed spelling: the path, then its query with the names sorted and the values decoded. A POST adds its body, keys sorted. */
const keyOf = pathAndQuery => { const u = new URL(pathAndQuery, 'http://x'); const q = [...u.searchParams.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&'); return `${u.pathname}${q ? `?${q}` : ''}`; };
const postKeyOf = (path, body) => `POST ${path} ${JSON.stringify(Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined).sort((a, b) => (a[0] < b[0] ? -1 : 1))))}`;

const answers = {}; const failed = []; let asked = 0;
const pictureType = buf => (buf.length > 11 && buf[0] === 0x89 && buf[1] === 0x50 ? 'image/png' : buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf.subarray(0, 4).toString('latin1') === 'GIF8' ? 'image/gif' : buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : buf.subarray(0, 5).toString('latin1') === '<?xml' || buf.subarray(0, 4).toString('latin1') === '<svg' ? 'image/svg+xml' : '');
async function ask(pathAndQuery, { kind = 'read', binary = false, quiet = false, fresh = false, body = null } = {}) {
  const key = body ? postKeyOf(pathAndQuery, body) : keyOf(pathAndQuery); if (answers[key] && !fresh) return answers[key];
  const tries = binary ? 2 : 5; // a picture is not worth waiting for: one retry, a short one
  for (let attempt = 0; attempt < tries; attempt++) {
    const wait = PACE[kind] - (Date.now() - (lastAt[kind] || 0)); if (wait > 0) await sleep(wait); lastAt[kind] = Date.now(); asked++;
    try {
      const r = await fetch(BASE + pathAndQuery, { method: body ? 'POST' : 'GET', headers: { accept: binary ? 'image/*,*/*' : 'application/json', 'user-agent': 'ember-basis-capture/1 (the operator, recording the desk for its demo)', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(binary ? 12_000 : TIMEOUT_MS), redirect: 'follow' });
      if (r.status === 429 || (r.status >= 500 && r.status !== 502 && !binary)) { await sleep(2500 * (attempt + 1)); continue; }
      const type = r.headers.get('content-type') || '';
      // a live stream (the site's line of trades) never ends: keep what arrives in the first four seconds and hang up
      if (/event-stream/i.test(type)) { let text = ''; const reader = r.body.getReader(); const dec = new TextDecoder(); const until = Date.now() + 4000;
        try { while (Date.now() < until) { const step = await Promise.race([reader.read(), sleep(Math.max(1, until - Date.now())).then(() => null)]); if (!step || step.done) break; text += dec.decode(step.value, { stream: true }); if (text.length > 400_000) break; } } catch { /* what arrived is what is kept */ }
        reader.cancel().catch(() => {}); answers[key] = { status: r.status, type, body: text, stream: true }; return answers[key]; }
      if (binary) { const buf = Buffer.from(await r.arrayBuffer()); const k = /^image\//.test(type) ? type : pictureType(buf); if (!r.ok || !k || buf.length > 1_200_000) { answers[key] = { status: r.ok ? 415 : r.status, type: 'application/json', body: '{"error":"not captured"}' }; return answers[key]; } answers[key] = { status: 200, type: k, base64: buf.toString('base64') }; return answers[key]; }
      const text = await r.text(); answers[key] = { status: r.status, type: type || 'application/json', body: text }; if (!r.ok && r.status !== 409 && !quiet) failed.push(`${r.status} ${key.slice(0, 110)}`); return answers[key];
    } catch (e) { if (binary) { answers[key] = { status: 504, type: 'application/json', body: '{"error":"not captured"}' }; return answers[key]; } if (attempt === tries - 1) { failed.push(`no answer: ${key.slice(0, 110)} (${String(e?.message || e).slice(0, 60)})`); answers[key] = { status: 599, type: 'application/json', body: JSON.stringify({ error: 'no answer when the desk was recorded' }) }; return answers[key]; } await sleep(1200 * (attempt + 1)); }
  }
  if (binary) { answers[key] = { status: 504, type: 'application/json', body: '{"error":"not captured"}' }; return answers[key]; }
  failed.push(`gave up: ${key.slice(0, 110)}`); answers[key] = { status: 599, type: 'application/json', body: JSON.stringify({ error: 'no answer when the desk was recorded' }) }; return answers[key];
}
const json = async (p, o) => { const a = await ask(p, o); try { return JSON.parse(a.body); } catch { return null; } };
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const quoteUrl = (market, side, usd, leverage, days, cap = 15, risk = 5) => `/api/solana/basis/quote?market=${enc(market)}&side=${side}&usd=${usd}&leverage=${leverage}&days=${days}&cap=${cap}&risk=${risk}`;
const carryUrl = (leverage, market = '', pot = 1000) => `/api/solana/basis/carry?leverage=${leverage}${market ? `&market=${enc(market)}&pot=${pot}` : ''}`;

say(`Recording the Basis desk at ${BASE}`);

// ---------------------------------------------------------------- the board, once every market's book has been read
// The board answers at once with marks and funding; the cost of a size arrives market by market as the server reads each book
// behind it (a few a second, while somebody is looking). So the board is asked again every few seconds until the books are in.
let board = null; const started = Date.now(); let seen = -1, stillSince = Date.now();
for (;;) {
  board = await json('/api/solana/basis', { fresh: true });
  if (!board || board.live !== true || !Array.isArray(board.rows) || !board.rows.length) {
    const x = answers[keyOf('/api/solana/basis')]; const why = board?.reason || board?.error || (x && x.status !== 200 ? `the site answered ${x.status} to /api/solana/basis` : 'no board came back');
    say(`\nThe desk is not live there: ${why}\nNothing was written. If it answered 404, the release with Basis is not the one deployed there yet;\notherwise run  node scripts/basis-doctor.mjs  on that server: it says what Phoenix answers.`); process.exit(1);
  }
  if (seen < 0) { say(`  the board: ${board.rows.length} markets · ${board.source?.text || 'no source line'} · fee read as ${board.venues?.phoenix?.units?.fee || '?'}, live funding as ${board.venues?.phoenix?.units?.fundingNow || '?'}`);
    if (board.source?.fixture) { if (!FLAGS.has('--allow-fixtures')) { say('\nThis server reads a test upstream, not Phoenix: its figures are not market data. Nothing was written.\nPoint the script at the live site (no argument) or at a local Ember started with  npm run start:demo .'); process.exit(1); } say('  (a test upstream: this recording is good for a draft only, and it says so inside)'); } }
  const withBook = board.rows.filter(r => r.cost).length, withSigma = board.rows.filter(r => r.sigmaDayPct !== null).length; const have = withBook + withSigma;
  if (have !== seen) { seen = have; stillSince = Date.now(); process.stdout.write(`\r  reading the books behind the board: ${withBook} of ${board.rows.length} books, ${withSigma} weeks of candles   `); }
  if (withBook >= board.rows.length * 0.97 && withSigma >= board.rows.length * 0.9) break;
  if (Date.now() - started > 330_000 || Date.now() - stillSince > 60_000) { say('\n  (some books did not come: the film shows those rows as the site does, without a cost)'); break; }
  await sleep(3000);
}
say('');
const rows = board.rows; const open = rows.filter(r => r.status === 'active' && !r.afterHours);
const byVolume = [...open].sort((a, b) => num(b.volumeUsd) - num(a.volumeUsd));
// the market the film opens: one Jupiter Perps lists too (so the two venues stand side by side), the busiest of those; else the busiest with a book
const hero = byVolume.find(r => r.jupiter && r.cost && r.cost.buyBps !== null && r.sigmaDayPct !== null) || byVolume.find(r => r.cost && r.cost.buyBps !== null && r.sigmaDayPct !== null) || byVolume[0];
if (!hero) { say('No open market with a book to record. Nothing was written.'); process.exit(1); }
const paidLong = [...open].filter(r => r.funding?.sign < 0 && num(r.volumeUsd) > 0).sort((a, b) => num(a.funding.avg24hBpsH ?? a.funding.lastBpsH) - num(b.funding.avg24hBpsH ?? b.funding.lastBpsH))[0];
const realWorld = byVolume.find(r => r.kind === 'rwa' && r.cost && r.cost.buyBps !== null); const closed = [...rows].filter(r => r.afterHours && r.status === 'active').sort((a, b) => num(b.volumeUsd) - num(a.volumeUsd))[0];
const uniq = list => { const s = new Set(); return list.filter(r => r && !s.has(r.symbol) && s.add(r.symbol)); };
const opened = uniq([hero, realWorld, paidLong, closed, ...byVolume.slice(0, 8)]);
say(`  the film opens ${hero.symbol} (mark ${hero.mark}, funding ${hero.funding?.nowBpsH ?? hero.funding?.lastBpsH} bps an hour, ${hero.maxLeverage}x at most)${realWorld ? ` · a real-world market: ${realWorld.symbol}` : ''}${paidLong ? ` · longs are paid on ${paidLong.symbol}` : ''}`);

// ---------------------------------------------------------------- the market's page and the ticket, in the order the film uses them
await ask(`/api/solana/basis/market/${enc(hero.symbol)}`, { fresh: true });
const levOf = r => Math.max(1, Math.min(100, Math.floor(num(r.maxLeverage)) || 1)); const M = levOf(hero); const LEVS = Array.from({ length: M }, (_, i) => i + 1); let quotes = 0;
const q = async (side, usd, lev, days, { cap = 15, risk = 5, market = hero.id, hours = false } = {}) => { quotes++; return json(`${quoteUrl(market, side, usd, lev, days, cap, risk)}${hours ? '&hours=any' : ''}`, { kind: 'quote', quiet: true }); };
const L0 = Math.min(2, M); await q('long', 1000, L0, 7); // what the ticket asks the moment the page opens
const long7 = []; for (const L of LEVS) long7.push(await q('long', 10_000, L, 7)); // the leverage slider, end to end
const okAt = list => list.map((x, i) => (x?.phoenix?.ok ? LEVS[i] : 0)).filter(Boolean); const liqAt = list => list.map((x, i) => (x?.phoenix && !x.phoenix.ok && x.phoenix.reasons?.some(r => r.code === 'liq') ? LEVS[i] : 0)).filter(Boolean);
const lok = Math.max(0, ...okAt(long7)) || L0; const lbad = liqAt(long7).find(L => L > lok) || liqAt(long7)[0] || 0;
say(`  the ticket: a $10,000 long of ${hero.symbol} for a week passes the guard up to ${lok}x${lbad ? ` and is refused from ${lbad}x (too close to liquidation)` : ' (no leverage it allows is too close to liquidation)'}`);
const short7 = []; for (const L of LEVS) short7.push(await q('short', 10_000, L, 7));
const sok = Math.max(0, ...okAt(short7)) || 1; const Lc = Math.max(1, Math.min(lok, sok)); // a leverage at which both sides pass
for (const usd of [1000, 5000, 50_000]) { for (const L of new Set([L0, Lc])) await q('long', usd, L, 7); await q('short', usd, Lc, 7); } // the size buttons
for (const d of [1, 3, 30]) for (const L of new Set([Lc, lok, lbad || lok])) { await q('long', 10_000, L, d); await q('short', 10_000, L, d); } // the days
for (const cap of [0, 1, 3, 5, 30]) { await q('long', 10_000, Lc, 7, { cap }); await q('short', 10_000, Lc, 7, { cap }); } // the cost limit, typed
for (const risk of [1, 10, 25]) for (const L of new Set([lok, lbad || lok])) await q('long', 10_000, L, 7, { risk }); // the risk limit, typed
say(`  ${quotes} quotes on ${hero.symbol}'s book (a short passes up to ${sok}x; both sides pass at ${Lc}x)`);
for (const r of opened) if (r.symbol !== hero.symbol) { await ask(`/api/solana/basis/market/${enc(r.symbol)}`); await q('long', 1000, Math.min(2, levOf(r)), 7, { market: r.id }); if (r.kind === 'rwa') await q('long', 1000, Math.min(2, levOf(r)), 7, { market: r.id, hours: true }); }
say(`  ${opened.length} market pages: ${opened.map(r => r.symbol).join(', ')}`);

// ---------------------------------------------------------------- Carry
const ranks = {}; for (const L of [2, 1, 3]) ranks[L] = await json(carryUrl(L));
const rank = ranks[2]?.rows || []; const auto = rank.find(r => r.spot && r.action === 'open') || rank.find(r => r.spot) || null; // the market the page opens on its own
const carryMarkets = uniq([auto, ...rank.filter(r => r.spot), ...rank.slice(0, 2), rank.find(r => r.sign < 0)].filter(Boolean)).slice(0, 7); let sims = 0;
for (const r of carryMarkets) { for (const pot of [1000, 5000]) for (const L of [2, 1, 3]) { await ask(carryUrl(L, r.symbol, pot)); sims++; } for (const pot of [50, 500, 10_000]) { await ask(carryUrl(2, r.symbol, pot)); sims++; } }
say(`  Carry: the ranking at three leverages, ${sims} replays on ${carryMarkets.map(r => r.symbol).join(', ') || 'no market'}`);
const status = await json('/api/solana/basis/status');

// ---------------------------------------------------------------- the guarded open, for the wallet named (optional)
let opens = null;
if (WALLET) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(WALLET)) { say('\n--wallet takes a Solana address (base58). Nothing was written.'); process.exit(1); }
  const body = (lev, extra = {}) => ({ sender: WALLET, market: hero.id, side: 'long', usd: 10_000, leverage: lev, days: 7, cap_bps: 15, risk_pct: 5, ...extra });
  const inside = await ask('/api/solana/basis/open', { kind: 'open', body: body(lok), quiet: true }); const outside = await ask('/api/solana/basis/open', { kind: 'open', body: body(lbad || M), quiet: true }); const tight = await ask('/api/solana/basis/open', { kind: 'open', body: body(lok, { cap_bps: 3 }), quiet: true });
  const read = a => { try { return JSON.parse(a.body); } catch { return {}; } }; const a = read(inside), b = read(outside);
  // the wallet's balances are nobody's business: the film shows the order and its promise, not what the account holds
  for (const x of [inside, outside, tight]) { try { const j = JSON.parse(x.body); if (j.wallet) { j.wallet.freeUsd = null; j.wallet.walletUsdc = null; } x.body = JSON.stringify(j); } catch { /* kept as it came */ } }
  opens = { wallet: WALLET, lok, lbad: lbad || M, inside: { status: inside.status, built: Boolean(a.transactionBase64), demo: Boolean(a.demo), code: a.code || '' }, outside: { status: outside.status, code: b.code || '' } };
  say(`  the guarded open for ${WALLET.slice(0, 4)}…${WALLET.slice(-4)}: at ${lok}x ${a.transactionBase64 ? 'BUILT and simulated (unsigned)' : a.demo ? 'passed the guard (this server builds no transaction)' : `not built (${a.code || inside.status}): ${(a.reasons || []).map(r => r.text).join(' ').slice(0, 200) || a.error || ''}`} · at ${lbad || M}x refused (${b.code || outside.status})`);
}

// ---------------------------------------------------------------- the pages around it, and the pictures
for (const p of ['/api/solana/markets', '/api/solana/quotes', '/api/solana/x/config', '/api/solana/feed', '/api/solana/billboard']) await ask(p, { kind: 'shell', quiet: true });
const images = new Set(); const logoOf = u => (/^https:\/\//.test(String(u || '')) ? `/api/logo?u=${enc(u)}` : /^\/(img|api\/logo)/.test(String(u || '')) ? String(u) : '');
const marketPictures = new Set(); for (const r of rows) { const p = logoOf(r.logo); if (p) { images.add(p); marketPictures.add(p); } }
for (const k of Object.keys(answers)) { const a = answers[k]; if (!a.body || !/^\/api\/solana\/(markets|feed|billboard|quotes)/.test(k)) continue; let n = 0; for (const m of a.body.matchAll(/"((?:\/img\/|\/api\/logo\?u=)[^"\\]{3,400})"/g)) { images.add(m[1]); if (++n > 90) break; } for (const m of a.body.matchAll(/"(?:image|icon|logo|logoURI)"\s*:\s*"(https:\/\/[^"\\]{8,300})"/g)) { images.add(logoOf(m[1])); if (++n > 90) break; } }
say(`  ${images.size} pictures…`); let pictures = 0, misses = 0, pictureChars = 0; const picturesBy = Date.now() + 200_000;
for (const p of [...images].slice(0, 400)) {
  if (Date.now() > picturesBy || misses >= 25) { say('  (the pictures are slow to come: the film will draw the rest as initials)'); break; }
  if (pictureChars > 17_000_000) { say('  (enough pictures for one file: the film will draw the rest as initials)'); break; } // the file has to stay small enough to attach
  const a = await ask(p, { kind: 'picture', binary: true, quiet: true }); if (a.base64) { pictures++; misses = 0; pictureChars += a.base64.length; } else misses++;
}
const got = [...marketPictures].filter(p => answers[keyOf(p)]?.base64).length; say(`  market pictures: ${got} of ${marketPictures.size}`);
// the board once more, so the film's first look is the newest one and carries every book that was read meanwhile
const lastBoard = await json('/api/solana/basis', { fresh: true }); if (lastBoard?.live === true) board = lastBoard;

// ---------------------------------------------------------------- write it
const capture = {
  what: 'A recording of the public answers of an Ember server, for rendering the Basis demo on real market data. No key; nothing signed or sent.',
  kind: 'basis', version: 1, base: BASE, at: Math.floor(Date.now() / 1000), boardAt: board.at, source: board.source || null, demo: status?.demo ?? null, building: status?.building ?? null, units: board.venues?.phoenix?.units || null,
  plan: { hero: { symbol: hero.symbol, id: hero.id, maxLeverage: M, mark: hero.mark }, L0, lok, lbad, sok, Lc, levs: LEVS, opened: opened.map(r => r.symbol), realWorld: realWorld?.symbol || '', paidLong: paidLong?.symbol || '', closed: closed?.symbol || '', carry: { auto: auto?.symbol || '', markets: carryMarkets.map(r => r.symbol) }, jupiter: Boolean(hero.jupiter), opens },
  counts: { asked, answers: Object.keys(answers).length, markets: rows.length, books: board.rows.filter(r => r.cost).length, quotes, sims, pictures, marketPictures: marketPictures.size, marketPicturesGot: got }, failed, answers,
};
const text = JSON.stringify(capture);
if (/[?&](api[-_]?key|token|secret)=[A-Za-z0-9_-]{12,}/i.test(text)) { say('\nSomething shaped like a key in an address is in the answers. Nothing was written. That should never happen: tell me before anything else.'); process.exit(2); }
writeFileSync(OUT, text);
say(`\nWrote ${OUT}: ${(text.length / 1_048_576).toFixed(1)} MB, ${Object.keys(answers).length} answers from ${asked} requests${failed.length ? `, ${failed.length} without an answer` : ''}.`);
if (failed.length) say(`  Without an answer (the film leaves those views out):\n    ${failed.slice(0, 8).join('\n    ')}${failed.length > 8 ? `\n    … and ${failed.length - 8} more` : ''}`);
if (board.source?.fixture) say('  A test upstream: every figure in this file is invented. A film made from it is watermarked as a draft.');
else if (status?.demo) say('  This is a demo server: the Basis figures are live, but its coins and its line of trades are samples and its header says DEMO.\n  For the film of the real site, deploy the release and run this again with no address.');
if (!hero.jupiter) say('  Jupiter Perps was not read there (it needs an RPC on the server), so the film cannot set the two venues side by side.');
if (!WALLET) say('  Without --wallet the film shows the guard refusing and passing a position, but not an order being built.\n  To show that too: node basis-capture.mjs --wallet <an address with a Phoenix account>');
say('Attach that file to the chat.');
