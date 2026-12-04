#!/usr/bin/env node
// parity-capture.mjs · records what the live Parity desk answers right now, so the demo video and the preview images can be
// rendered on real market data instead of test fixtures.
//
//   node parity-capture.mjs                          (reads https://embercurve.fun)
//   node parity-capture.mjs http://127.0.0.1:4173    (or a local Ember that runs with your Coingecko key)
//
// What it does: GET requests only, to public pages of your own Ember (the same ones a visitor's browser makes), about 450 of them,
// paced under the server's rate limit; it takes three to four minutes. It writes ONE file next to itself: parity-capture.json.
// What it does not do: it sends no key and no wallet, it posts nothing, it builds no transaction. The answers it saves are the
// public ones; it still checks them for anything shaped like a Coingecko key and refuses to write the file if it finds one.
// Needs Node 18 or newer. No dependencies.

import { writeFileSync } from 'node:fs';

const ARGS = process.argv.slice(2).filter(a => !a.startsWith('--')); const FLAGS = new Set(process.argv.slice(2).filter(a => a.startsWith('--')));
const BASE = String(ARGS[0] || 'https://embercurve.fun').replace(/\/+$/, '');
const OUT = ARGS[1] || 'parity-capture.json';
const PACE_MS = 260; const TIMEOUT_MS = 30_000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** One address in a fixed spelling: the path, then its query with the names sorted and the values decoded. */
const keyOf = pathAndQuery => { const u = new URL(pathAndQuery, 'http://x'); const q = [...u.searchParams.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&'); return `${u.pathname}${q ? `?${q}` : ''}`; };

const answers = {}; const failed = []; let asked = 0; let last = 0;
async function get(pathAndQuery, { binary = false, quiet = false } = {}) {
  const key = keyOf(pathAndQuery); if (answers[key]) return answers[key];
  const tries = binary ? 2 : 5; // a picture is not worth waiting for: one retry, a short one
  for (let attempt = 0; attempt < tries; attempt++) {
    const wait = PACE_MS - (Date.now() - last); if (wait > 0) await sleep(wait); last = Date.now(); asked++;
    try {
      const r = await fetch(BASE + pathAndQuery, { headers: { accept: binary ? 'image/*,*/*' : 'application/json', 'user-agent': 'ember-parity-capture/1 (the operator, recording the desk for its demo)' }, signal: AbortSignal.timeout(binary ? 12_000 : TIMEOUT_MS), redirect: 'follow' });
      if (r.status === 429 || (r.status >= 500 && !binary)) { await sleep(2500 * (attempt + 1)); continue; }
      const type = r.headers.get('content-type') || '';
      // a live stream (the site's line of trades) never ends: keep what arrives in the first four seconds and hang up
      if (/event-stream/i.test(type)) { let body = ''; const reader = r.body.getReader(); const dec = new TextDecoder(); const until = Date.now() + 4000;
        try { while (Date.now() < until) { const step = await Promise.race([reader.read(), sleep(Math.max(1, until - Date.now())).then(() => null)]); if (!step || step.done) break; body += dec.decode(step.value, { stream: true }); if (body.length > 400_000) break; } } catch { /* what arrived is what is kept */ }
        reader.cancel().catch(() => {}); answers[key] = { status: r.status, type, body, stream: true }; return answers[key]; }
      if (binary) { const buf = Buffer.from(await r.arrayBuffer()); if (!r.ok || !/^image\//.test(type) || buf.length > 600_000) { answers[key] = { status: r.ok ? 415 : r.status, type: 'application/json', body: '{"error":"not captured"}' }; return answers[key]; } answers[key] = { status: 200, type, base64: buf.toString('base64') }; return answers[key]; }
      const body = await r.text(); answers[key] = { status: r.status, type: type || 'application/json', body }; if (!r.ok && !quiet) failed.push(`${r.status} ${key.slice(0, 110)}`); return answers[key];
    } catch (e) { if (binary) { answers[key] = { status: 504, type: 'application/json', body: '{"error":"not captured"}' }; return answers[key]; } if (attempt === tries - 1) { failed.push(`no answer: ${key.slice(0, 110)} (${String(e?.message || e).slice(0, 60)})`); answers[key] = { status: 599, type: 'application/json', body: JSON.stringify({ error: 'no answer when the desk was recorded' }) }; return answers[key]; } await sleep(1500 * (attempt + 1)); }
  }
  if (binary) { answers[key] = { status: 504, type: 'application/json', body: '{"error":"not captured"}' }; return answers[key]; }
  failed.push(`gave up: ${key.slice(0, 110)}`); answers[key] = { status: 599, type: 'application/json', body: JSON.stringify({ error: 'no answer when the desk was recorded' }) }; return answers[key];
}
const json = async (p, o) => { const a = await get(p, o); try { return JSON.parse(a.body); } catch { return null; } };
const enc = encodeURIComponent; const say = s => process.stdout.write(`${s}\n`);

say(`Recording the Parity desk at ${BASE}`);

// ---------------------------------------------------------------- the desk itself
const board = await json('/api/solana/parity');
if (!board || board.live !== true || !Array.isArray(board.rows) || !board.rows.length) {
  const a = answers[keyOf('/api/solana/parity')]; const why = board?.reason || board?.error || (a && a.status !== 200 ? `the site answered ${a.status} to /api/solana/parity` : 'no board came back');
  say(`\nThe desk is not live there: ${why}.\nNothing was written. If the site itself is up, the server needs COINGECKO_API_KEY (npm run parity:doctor says what is missing);\nif it answered 404, the release with Parity is not the one deployed.`); process.exit(1);
}
const rows = board.rows; const status = await json('/api/solana/parity/status');
say(`  the board: ${rows.length} tokens · ${board.summary?.priced ?? '?'} priced · session ${board.session?.id || '?'} · ${board.attribution?.text || 'no attribution line'}`);
if (board.attribution?.fixture) {
  if (!FLAGS.has('--allow-fixtures')) { say('\nThis server reads a test upstream, not Coingecko: its figures are not market data. Nothing was written.\nPoint the script at the live site (no argument) or at a local Ember that runs with your key.'); process.exit(1); }
  say('  (a test upstream: this recording is good for a draft only, and it says so inside)');
}

// the pages around it (the shell asks for these on every page; the studio asks for the stock catalogue)
for (const p of ['/api/solana/markets', '/api/solana/quotes', '/api/solana/x/config', '/api/solana/feed', '/api/solana/billboard']) await get(p, { quiet: true });
const catalogue = await json('/api/solana/basket/assets', { quiet: true });

// ---------------------------------------------------------------- which tokens the film opens
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const buyable = rows.filter(r => r.level !== 'avoid' && num(r.liquidity?.pools) > 0);
const byVolume = [...buyable].sort((a, b) => num(b.volume24hUsd) - num(a.volume24hUsd));
const byDepth = [...rows].filter(r => r.level !== 'avoid').sort((a, b) => num(b.liquidity?.buySideUsd) - num(a.liquidity?.buySideUsd));
const discounted = [...buyable].filter(r => typeof r.premiumBps === 'number' && num(r.liquidity?.buySideUsd) >= 25_000).sort((a, b) => a.premiumBps - b.premiumBps);
const uniq = list => { const seen = new Set(); return list.filter(r => r && !seen.has(r.mint) && seen.add(r.mint)); };
// the token the film opens: a busy one with more than one pool when there is one (its page says more), else the busiest
const heroes = uniq([byVolume.find(r => num(r.liquidity?.pools) >= 2 && r.liquidity?.complete !== false), byVolume[0], byDepth[0], discounted[0]]).slice(0, 3);
const opened = uniq([...heroes, ...byVolume.slice(0, 10), ...discounted.slice(0, 3), ...[...rows].sort((a, b) => num(b.volume24hUsd) - num(a.volume24hUsd)).slice(0, 6)]);
say(`  opening ${opened.length} token pages (the film's own: ${heroes.map(r => r.symbol).join(', ') || 'none buyable'})`);
for (const r of opened) await get(`/api/solana/parity/asset/${enc(r.symbol)}`);

// ---------------------------------------------------------------- the ticket: sizes and caps the film tries
const AMOUNTS = ['250', '2500', '25000']; const CAPS = [-25, 0, 25, 50, 100]; const TICKET_SESSIONS = ['regular', 'any'];
let sizes = 0;
for (const r of heroes) {
  for (const sessions of TICKET_SESSIONS) for (const amount of AMOUNTS) for (const cap of CAPS) { await get(`/api/solana/parity/size?asset=${enc(r.mint)}&amount=${enc(amount)}&pay_with=USDC&side=buy&cap=${cap}&sessions=${enc(sessions)}`); sizes++; }
  for (const amount of AMOUNTS) { await get(`/api/solana/parity/size?asset=${enc(r.mint)}&amount=${enc(amount)}&pay_with=USDC&side=buy&cap=25&sessions=${enc('regular,pre,post')}`); await get(`/api/solana/parity/size?asset=${enc(r.mint)}&usd=${enc(amount)}&side=sell&cap=25&sessions=regular`); sizes += 2; }
  say(`  sized ${r.symbol}: ${AMOUNTS.length} amounts, ${CAPS.length} caps, the sessions`);
}

// ---------------------------------------------------------------- the Discount Window, tried on the board
const WINDOW_CAPS = [-50, -25, 0, 25, 50, 100]; const WINDOW_SESSIONS = ['regular', 'extended', 'any']; const POTS = [500, 2000];
const windowUrl = (assets, pot, cap, sessions) => `/api/solana/parity/window?assets=${enc(assets.join(','))}&pot=${pot}&cap=${cap}&sessions=${enc(sessions)}`;
const basket = byDepth.slice(0, 5).map(r => r.symbol); const sixth = byDepth[5]?.symbol || '';
if (basket.length) {
  for (const pot of POTS) for (const sessions of WINDOW_SESSIONS) for (const cap of WINDOW_CAPS) await get(windowUrl(basket, pot, cap, sessions));
  if (sixth) for (const sessions of WINDOW_SESSIONS) for (const cap of [25, 0]) await get(windowUrl([...basket, sixth], 500, cap, sessions));
  say(`  the Discount Window on ${basket.join(', ')}${sixth ? ` (and with ${sixth})` : ''}: ${WINDOW_CAPS.length} caps, ${WINDOW_SESSIONS.length} session rules, ${POTS.length} pots`);
}
// the studio's picker: the stocks the Stock Basket can buy AND the desk measures, the deepest first, picked one after another at $100 a stock
const rowOf = new Map(rows.map(r => [r.mint, r]));
const offered = (catalogue?.stocks || []).filter(a => rowOf.has(a.mint)).sort((a, b) => num(rowOf.get(b.mint)?.liquidity?.buySideUsd) - num(rowOf.get(a.mint)?.liquidity?.buySideUsd));
const picks = offered.slice(0, 3).map(a => a.mint);
for (let n = 1; n <= picks.length; n++) for (const sessions of ['regular', 'any']) for (const cap of [25, 0, -25, 50]) await get(windowUrl(picks.slice(0, n), 100 * n, cap, sessions));
if (picks.length) say(`  the launch studio's picker: ${offered.slice(0, 3).map(a => a.ticker).join(', ')}`);

// ---------------------------------------------------------------- pictures (they come through Ember's own logo route)
const images = new Set(); const logoOf = u => (/^https:\/\//.test(String(u || '')) ? `/api/logo?u=${enc(u)}` : /^\/(img|api\/logo)/.test(String(u || '')) ? String(u) : '');
const tokenPictures = new Set(); for (const r of rows) { const p = logoOf(r.icon); if (p) { images.add(p); tokenPictures.add(p); } }
for (const a of (catalogue?.stocks || []).slice(0, 80)) { const p = logoOf(a.icon); if (p) images.add(p); }
// and every picture address the shell's own answers already carry (coin logos on the markets and in the feed)
for (const k of Object.keys(answers)) { const a = answers[k]; if (!a.body || !/^\/api\/solana\/(markets|feed|billboard|quotes)/.test(k)) continue; let n = 0; for (const m of a.body.matchAll(/"((?:\/img\/|\/api\/logo\?u=)[^"\\]{3,400})"/g)) { images.add(m[1]); if (++n > 90) break; } for (const m of a.body.matchAll(/"(?:image|icon|logo|logoURI)"\s*:\s*"(https:\/\/[^"\\]{8,300})"/g)) { images.add(logoOf(m[1])); if (++n > 140) break; } }
say(`  ${images.size} pictures…`); let pictures = 0; let misses = 0; const picturesBy = Date.now() + 150_000;
for (const p of [...images].slice(0, 320)) {
  if (Date.now() > picturesBy || misses >= 15) { say('  (the pictures are slow to come: the film will draw the rest as initials)'); break; }
  const a = await get(p, { binary: true, quiet: true }); if (a.base64) { pictures++; misses = 0; } else misses++;
}
const tokenGot = [...tokenPictures].filter(p => answers[keyOf(p)]?.base64).length; const tokenRefused = [...tokenPictures].filter(p => answers[keyOf(p)]?.status === 403).length;
say(`  token pictures: ${tokenGot} of ${tokenPictures.size}${tokenRefused ? ` (the site refused ${tokenRefused} as addresses it does not know)` : ''}`);

// ---------------------------------------------------------------- write it
const capture = {
  what: 'A recording of the public answers of an Ember server, for rendering the Parity demo on real market data. GET only; no key, no wallet.',
  version: 1, base: BASE, at: Math.floor(Date.now() / 1000), boardAt: board.at, session: board.session || null, attribution: board.attribution || null,
  plan: { heroes: heroes.map(r => ({ symbol: r.symbol, mint: r.mint })), opened: opened.map(r => r.symbol), amounts: AMOUNTS, caps: CAPS, ticketSessions: TICKET_SESSIONS, basket, sixth, pots: POTS, windowCaps: WINDOW_CAPS, windowSessions: WINDOW_SESSIONS, studioPicks: picks, studioTickers: offered.slice(0, 3).map(a => a.ticker), windowReady: status?.window || null },
  counts: { asked, answers: Object.keys(answers).length, tokens: rows.length, pages: opened.length, sizes, pictures, tokenPictures: tokenPictures.size, tokenPicturesGot: tokenGot, tokenPicturesRefused: tokenRefused }, failed, answers,
};
const text = JSON.stringify(capture);
if (/CG-[A-Za-z0-9]{16,}/.test(text) || /x[-_]cg[-_](pro|demo)[-_]api[-_]key["']?\s*[:=]\s*["']?[A-Za-z0-9-]{12,}/i.test(text)) { say('\nSomething shaped like a Coingecko key is in the answers. Nothing was written. That should never happen: tell me before anything else.'); process.exit(2); }
writeFileSync(OUT, text);
const regular = board.session?.id === 'regular';
say(`\nWrote ${OUT}: ${(text.length / 1_048_576).toFixed(1)} MB, ${Object.keys(answers).length} answers from ${asked} requests${failed.length ? `, ${failed.length} without an answer` : ''}.`);
if (failed.length) say(`  Without an answer (the film leaves those views out):\n    ${failed.slice(0, 8).join('\n    ')}${failed.length > 8 ? `\n    … and ${failed.length - 8} more` : ''}`);
say(regular ? '  The US market is in its regular session: this is the best moment to record.' : `  The US market is in its ${board.session?.id || 'closed'} session, so the desk measures against a share price that is not moving and says so on every row.\n  It is a true picture and I can render it. For the liveliest one, run this again while the market is open (15:30 to 22:00 in Rome).`);
if (tokenRefused > 2) say(`  ${tokenRefused} tokens will show their initials instead of a logo, on the site and in the film. The small server fix that came with this script\n  lets the site serve them: deploy it and run this again if you want every logo.`);
say('Attach that file to the chat.');
