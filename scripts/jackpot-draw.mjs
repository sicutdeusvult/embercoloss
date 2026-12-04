// 🎰 Why a coin's Daily Jackpot has not paid, and the draw on demand (ui.133). The jackpot draws once a day, at the first keeper tick after 00:00 UTC
// (SOLANA_JACKPOT_UTC_HOUR). A draw that ends without a payment used to leave no trace when the round had nothing else to say; from ui.133 the state
// keeps the last failed try with its reason, a wallet short of the pair token no longer burns the day, and this prints it all. Read-only without --go.
//   npm run jackpot:draw -- <mint|symbol|pool>          pot, day flag, last winner, last failed try, wallet balance vs the pot and every other pot in that token, the wallet today's seed picks
//   npm run jackpot:draw -- <coin> --go                 draw NOW and pay, today's flag or not (the ledger still refuses a second payment for the same UTC day)
// Needs SOLANA_PLATFORM_KEYPAIR for --go. Run it in the Render shell, where the state lives.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag } = parseArgs(process.argv, []); const go = flag('go');
if (!id) { console.log('usage: npm run jackpot:draw -- <mint|symbol|pool> [--go]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunchesAll());
if (l.mode !== 'lotto') { console.log(`${l.symbol} is a ${l.mode} coin: only SuperLotto coins have a Daily Jackpot`); process.exit(1); }
const f = (raw, dec, d = 6) => (Number(BigInt(raw || '0')) / 10 ** dec).toLocaleString('en-US', { maximumFractionDigits: d }); const usd = n => `$${Number(n || 0).toFixed(2)}`;
const ago = t => { if (!t) return 'never'; const d = Math.max(0, Math.floor(Date.now() / 1000) - t); return d < 3600 ? `${Math.floor(d / 60)} min ago` : d < 86400 ? `${(d / 3600).toFixed(1)} h ago` : `${(d / 86400).toFixed(1)} d ago`; };
const day = d => new Date(Number(d) * 86400_000 + M.JACKPOT_UTC_HOUR * 3600_000).toISOString().slice(0, 10);
const v = await M.drawJackpotNow(l, { go: false });
console.log(`${l.symbol} · Daily Jackpot · pays in ${v.ticker}${v.paused ? ' · PAUSED (no draw while paused)' : ''}${v.custody ? ' · IN CUSTODY (no draw)' : ''}${v.frozen ? ' · ROUTING FROZEN (no draw)' : ''}`);
console.log(`  pot          ${f(v.jackpotRaw, v.dec)} ${v.ticker} (${usd(v.jackpotUsd)})`);
console.log(`  today (UTC)  ${day(v.today)} · day flag ${v.jackpotDay ? day(v.jackpotDay) : 'never'}${v.drawnToday ? ' · already drawn or tried today: the keeper waits for tomorrow' : ' · not drawn today yet: the keeper tries at its next tick'} · ledger payments today: ${v.paidToday}`);
console.log(`  last paid    ${v.lastJackpot ? `${ago(v.lastJackpot.at)} · ${v.lastJackpot.amount} ${v.ticker} (${usd(v.lastJackpot.usd)}) → ${v.lastJackpot.wallet}${v.lastJackpot.signature ? ` · ${v.lastJackpot.signature}` : ''}` : 'never'}`);
console.log(`  last try     ${v.jackpotTry ? `${ago(v.jackpotTry.at)} (${day(v.jackpotTry.day)}) · ${v.jackpotTry.action} · ${v.jackpotTry.reason}${v.jackpotTry.winner ? ` · drawn ${v.jackpotTry.winner}` : ''}` : 'nothing recorded (tries before ui.133 left no trace)'}`);
console.log(`  wallet       holds ${f(v.heldRaw, v.dec)} ${v.ticker} · every pot and owed share in ${v.ticker} across the site: ${f(v.owedRaw, v.dec)} (this jackpot included)${v.short ? `\n  ⚠️ SHORT: the wallet holds less ${v.ticker} than this pot. The pot is an entry in the state; the tokens left the wallet (a manual swap, a sweep, another module). Send ${f((BigInt(v.jackpotRaw) - BigInt(v.heldRaw)).toString(), v.dec)} ${v.ticker} to ${D.platformPubkey().toBase58()} and the keeper pays at its next tick (or run this with --go)` : BigInt(v.owedRaw) > BigInt(v.heldRaw) ? `\n  ⚠️ the wallet covers this pot but not everything owed in ${v.ticker}: ${f((BigInt(v.owedRaw) - BigInt(v.heldRaw)).toString(), v.dec)} ${v.ticker} missing across the site` : ''}`);
console.log(`  holders      ${v.holders}${v.preview ? ` · today's seed (block ${v.preview.blockhash.slice(0, 8)}) picks ${v.preview.wallet} with ${v.preview.tickets} of ${v.preview.totalTickets} tickets` : v.jackpotUsd < 1 ? ' · pot under $1: nothing to draw' : ' · none found (the draw rolls over)'}`);
if (!go) { console.log(v.paidToday ? '\n(paid today already: nothing to do)' : v.short ? '\n(top the wallet up first; --go would find it short too)' : v.jackpotUsd < 1 ? '\n(nothing to draw)' : `\nadd --go to draw and pay ${f(v.jackpotRaw, v.dec)} ${v.ticker} now`); process.exit(0); }
const r = await M.drawJackpotNow(l, { go: true, log: m => console.log(m) });
console.log(r.action === 'jackpot-paid' ? `\n✅ paid ${usd(r.jackpotUsd)} to ${r.winner} · ${r.signature}` : `\n${r.action}${r.error ? ` · ${r.error}` : ''}`); process.exit(r.action === 'jackpot-paid' ? 0 : 1);
