// 🎰 YOLO hunter v2 (ui.272). Reads the venue's own app and API the way a browser does, where jup.ag is reachable (the Render shell):
//   node scripts/yolo-hunt.mjs                       → yolo-hunt.txt (the report) and yolo-chunk-*.js (the app chunks that talk to the API)
//   node scripts/yolo-hunt.mjs --wallet <address>    → also reads that wallet's positions, claims and trades (any address; read only)
// v2 follows Vite's lazy chunks (the first run found only the 30 KB bootstrap: the API client lives in a chunk it imports later), prints the
// code around every API call (hosts, paths, request bodies, the step after the wallet signs), and asks the API itself what it accepts:
// GET on the known and the likely paths, and POST /transactions/build with bodies that cannot build anything (the validator's answer names the
// fields and the actions). Nothing here signs or sends a transaction.
import fs from 'node:fs';
const args = process.argv.slice(2); const argOf = (f, d = '') => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const WALLET = argOf('--wallet', 'BpeDPbTTEHHnnHYkFs9zws8mX14SDaqgQn5TKhSBm3Ag'); /* the wallet of the first capture; any address works for reading */
const API = argOf('--api', 'https://yolo-api.jup.ag');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const get = async (url, accept = '*/*') => { const r = await fetch(url, { headers: { 'user-agent': UA, accept, 'accept-language': 'en-US,en;q=0.9', origin: 'https://jup.ag', referer: 'https://jup.ag/' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) }); const text = await r.text(); return { status: r.status, text, url: r.url }; };
const post = async (url, body) => { const r = await fetch(url, { method: 'POST', headers: { 'user-agent': UA, accept: 'application/json', 'content-type': 'application/json', origin: 'https://jup.ag', referer: 'https://jup.ag/' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) }); const text = await r.text(); return { status: r.status, text }; };
const out = []; const say = s => { out.push(s); console.log(s); };
const uniq = a => [...new Set(a)]; const flat = s => String(s).replace(/\s+/g, ' ');

/* ───────── 1. the app: the page, its scripts, and every chunk they import (Vite's lazy chunks included) ───────── */
const page = await get('https://jup.ag/yolo/?market=SOL', 'text/html,application/xhtml+xml');
say(`page ${page.status} ${page.url} ${page.text.length} bytes`);
const html = page.text; const origin = new URL(page.url).origin;
const abs = (ref, from) => { try { return new URL(ref, from).href; } catch { return ''; } };
const scripts = uniq([...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+\.js)"/g)].map(m => abs(m[1], page.url)).filter(u => u && !/cloudflareinsights|googletagmanager|gtag|segment|sentry/.test(u)));
say(`scripts in the page: ${scripts.length}`); for (const s of scripts) say('  ' + s);
const chunkRefs = (js, from) => uniq([...js.matchAll(/["'`]((?:\.{1,2}\/|\/)?(?:[A-Za-z0-9_.@\[\]-]+\/)*(?:assets|chunks|static)\/[A-Za-z0-9_.@\[\]-]+\.js)["'`]/g)].map(m => m[1]).map(r => abs(r.startsWith('/') || r.startsWith('.') ? r : `./${r}`, from)).filter(Boolean));
const seen = new Map(); const queue = [...scripts]; const LIMIT = 120;
while (queue.length && seen.size < LIMIT) {
  const u = queue.shift(); if (seen.has(u)) continue;
  let js = ''; try { const r = await get(u); js = r.status === 200 ? r.text : ''; if (r.status !== 200) say(`  ${r.status} ${u}`); } catch (e) { say(`  skip ${u}: ${e.message}`); }
  seen.set(u, js); if (!js) continue;
  const refs = chunkRefs(js, u).filter(r => !seen.has(r)); for (const r of refs) queue.push(r);
}
say(`chunks fetched: ${seen.size} (${[...seen.values()].reduce((a, s) => a + s.length, 0)} bytes)`);
const NEEDLES = [/yolo-api/i, /transactions\/build/i, /buildToken/, /serializedTx/i, /transactionVersion/, /yoLovHV5eT4DNPMG2Bu1NLmq8nVygEAPrNT1Rx6vWFA/, /DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e/, /JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD/, /\/users\//, /\/trades/, /\/markets/, /action["']?\s*:\s*["'](?:open|close|claim)/];
const hits = [...seen.entries()].map(([u, js]) => ({ u, js, score: NEEDLES.reduce((a, re) => a + (re.test(js) ? 1 : 0), 0) })).filter(h => h.score > 0).sort((a, b) => b.score - a.score);
say(`chunks that talk about the venue: ${hits.length}`);
for (const [i, h] of hits.slice(0, 8).entries()) { const f = `yolo-chunk-${i}.js`; fs.writeFileSync(f, h.js); say(`  wrote ${f} (${h.js.length} bytes, score ${h.score}) ← ${h.u}`); }

/* ───────── 2. the code around every API call ───────── */
const ctx = (js, re, before = 360, after = 520, max = 12) => { const outs = []; const taken = new Set(); for (const m of js.matchAll(re)) { const k = Math.floor(m.index / 400); if (taken.has(k)) continue; taken.add(k); outs.push('  …' + flat(js.slice(Math.max(0, m.index - before), m.index + after)) + '…'); if (outs.length >= max) break; } return outs; };
for (const h of hits.slice(0, 8)) {
  say(`\n===== ${h.u}`);
  say('string literals with hosts and paths:'); for (const s of uniq([...h.js.matchAll(/["'`]((?:https?:)?\/\/[^"'`\s]{4,160}|\/(?:users|trades|markets|transactions|positions|claims|leaderboard|history|stats|prices|auth|health)[^"'`\s]{0,80})["'`]/g)].map(m => m[1]))) say('  ' + s);
  say('base58 ids (program, market, mint, co-signer):'); for (const m of h.js.matchAll(/["']([1-9A-HJ-NP-Za-km-z]{32,44})["']/g)) { const c = flat(h.js.slice(Math.max(0, m.index - 90), m.index + 70)); if (/yolo|program|market|house|cosign|signer|mint|jupusd|doves|oracle|pyth|SOL|BTC|ETH/i.test(c)) say(`  ${m[1]}   ← ${c.slice(0, 150)}`); }
  say('around transactions/build (the open, close and claim bodies):'); for (const s of ctx(h.js, /transactions\/build/g, 500, 700)) say(s);
  say('around buildToken (what happens after the wallet signs):'); for (const s of ctx(h.js, /buildToken/g, 400, 600)) say(s);
  say('around serializedTx / signTransaction / sendRawTransaction / transactionVersion:'); for (const s of ctx(h.js, /serializedTx|signTransaction|signAllTransactions|sendRawTransaction|sendTransaction\(|transactionVersion|VersionedTransaction\.deserialize|deserialize\(/g, 260, 420, 10)) say(s);
  say('around /users/ and /trades and /markets (the readers, the query params, the row shapes):'); for (const s of ctx(h.js, /\/users\/|\/trades|\/markets|\/leaderboard|\/claims|\/positions/g, 200, 420, 12)) say(s);
  say('around action: open/close/claim:'); for (const s of ctx(h.js, /action["']?\s*:\s*["'](?:open|close|claim)/g, 300, 500, 8)) say(s);
  say('field names used on a position or a trade (entryPrice, margin, notional, pnl, exit, liquidat…):'); say('  ' + uniq([...h.js.matchAll(/\.(entryPrice|exitPrice|closePrice|margin|notional|isLong|pnl|realizedPnl|payout|liquidated|isLiquidated|busted|queued|queueNumber|claimable|claims|updateTime|openTime|closeTime|createdAt|closedAt|positionId|buildToken|serializedTxBase64|txMetadata|lastValidBlockHeight|bankroll|debt|minMargin|maxPositionOi|maxMarketOi|longOi|shortOi|volume24h|totalVolume|owner|market|leverage|side|size|amount|fee|signature|txid|txId)\b/g)].map(m => m[1])).join(' '));
}

/* ───────── 3. the API itself: what the known paths answer, which likely paths exist, what the validator wants ───────── */
say('\n===== the API (read only)');
const show = async (path, accept = 'application/json') => { try { const r = await get(`${API}${path}`, accept); say(`GET ${r.status} ${path}\n  ${flat(r.text).slice(0, 1200)}`); return r; } catch (e) { say(`GET ERR ${path} ${e.message.slice(0, 100)}`); return null; } };
for (const p of ['/markets', '/trades?limit=3', `/users/${WALLET}`, '/', '/health', '/openapi.json', '/swagger.json', '/docs', '/v1', '/leaderboard', '/leaderboard?limit=3', '/stats', '/prices', '/markets/BTC', '/markets/SOL', '/house', '/config', '/claims', `/claims?owner=${WALLET}`, `/users/${WALLET}/trades`, `/users/${WALLET}/trades?limit=3`, `/users/${WALLET}/history`, `/users/${WALLET}/positions`, `/users/${WALLET}/claims`, `/trades?owner=${WALLET}&limit=3`, `/trades?user=${WALLET}&limit=3`, `/trades?wallet=${WALLET}&limit=3`, `/trades?address=${WALLET}&limit=3`, `/positions?owner=${WALLET}`, `/positions/${WALLET}`, `/history/${WALLET}`, `/history?owner=${WALLET}`]) await show(p);
say('\nPOST /transactions/build with bodies that cannot build (the validator names the fields and the actions):');
for (const body of [{}, { action: 'bogus' }, { action: 'open' }, { action: 'close' }, { action: 'close', owner: WALLET }, { action: 'close', owner: WALLET, transactionVersion: 1 }, { action: 'close', owner: WALLET, positionId: '1', transactionVersion: 1 }, { action: 'close', owner: WALLET, position: '11111111111111111111111111111111', transactionVersion: 1 }, { action: 'claim' }, { action: 'claim', owner: WALLET, transactionVersion: 1 }, { action: 'open', owner: WALLET, market: 'SOL', leverage: 500, long: true, margin: '1', transactionVersion: 1 }, { action: 'open', owner: WALLET, market: 'SOL', leverage: 500, long: true, margin: '5000000', transactionVersion: 0 }]) {
  try { const r = await post(`${API}/transactions/build`, body); say(`POST ${r.status} ${JSON.stringify(body)}\n  ${flat(r.text).slice(0, 700)}`); } catch (e) { say(`POST ERR ${JSON.stringify(body)} ${e.message.slice(0, 100)}`); }
}
say('\nPOST candidates for the step after signing (an empty body: 404 says the path is not there, 400 says what it wants):');
for (const p of ['/transactions/send', '/transactions/submit', '/transactions/execute', '/transactions/sign', '/transactions/cosign', '/transactions/broadcast', '/transactions/confirm', '/transactions/finalize', '/transactions/relay', '/transactions/complete', '/transactions', '/send', '/submit', '/execute']) {
  try { const r = await post(`${API}${p}`, {}); say(`POST ${r.status} ${p}  ${flat(r.text).slice(0, 300)}`); } catch (e) { say(`POST ERR ${p} ${e.message.slice(0, 100)}`); }
}
fs.writeFileSync('yolo-hunt.txt', out.join('\n')); console.log('\nwrote yolo-hunt.txt');
