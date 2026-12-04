// Inspect / fix a coin's Daily Jackpot state.
//   npm run jackpot:fix -- <pool-or-mint>                          → show pot, last draw, day flag
//   npm run jackpot:fix -- <pool-or-mint> --reset                  → mark today as drawn and empty the pot (use after a draw that was paid but lost from state)
//   npm run jackpot:fix -- <pool-or-mint> --reset --paid 0.94 [--winner <w> --sig <s>]   → same, but subtract only the paid amount and record the winner
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { listLaunches, jupiterUsdPrice } from '../solana/dbc.mjs';
import { readModeState, writeModeState, utcDay } from '../solana/modes.mjs';
import { recordPayout, recordWalletPayouts } from '../solana/ledger.mjs';
const args = process.argv.slice(2); const key = args.find(a => !a.startsWith('--')); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const l = listLaunches().find(x => x.pool === key || x.mint === key); if (!l) { console.error('usage: npm run jackpot:fix -- <pool-or-mint> [--reset] [--paid <n>] [--winner <w>] [--sig <s>]'); process.exit(1); }
const dec = l.quoteDecimals || 9; const st = readModeState(); const ps = st[l.pool] ||= {}; const now = Math.floor(Date.now() / 1000); const today = utcDay(now);
const show = () => console.log(`${l.symbol} · pool ${l.pool}\n  pot ${(Number(ps.jackpotRaw || 0) / 10 ** dec).toFixed(6)} ${l.quoteTicker} · jackpotDay ${ps.jackpotDay || 0} (today ${today}${Number(ps.jackpotDay || 0) === today ? ' - already drawn today' : ' - NOT drawn today: the next lotto round would draw it'}) · paid so far ${ps.jackpotsPaid || 0}${ps.lastJackpot ? ` · last ${ps.lastJackpot.amount} → ${ps.lastJackpot.wallet} ${new Date(ps.lastJackpot.at * 1000).toISOString().slice(0, 16)}` : ''}`);
show(); if (!args.includes('--reset')) process.exit(0);
const paid = Number(val('--paid', 0)); const winner = val('--winner', ''); const sig = val('--sig', ''); const cur = BigInt(ps.jackpotRaw || '0'); const paidRaw = paid > 0 ? BigInt(Math.round(paid * 10 ** dec)) : cur;
ps.jackpotRaw = (cur > paidRaw ? cur - paidRaw : 0n).toString(); ps.jackpotDay = today;
if (paid > 0) { const usd = paid * (await jupiterUsdPrice(l.quoteMint).catch(() => 0)); ps.jackpotsPaid = Number(ps.jackpotsPaid || 0) + 1; ps.lastJackpot = { wallet: winner || '', amount: paid, usd, at: now, signature: sig };
  if (winner) { recordPayout({ mode: 'lotto', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd: usd / paid, kind: 'jackpot', amount: paid, paidQuote: paid, winners: [{ wallet: winner, amount: paid, signature: sig }], day: today, claimed: 0, signature: sig, at: now, note: 'recorded manually' }); recordWalletPayouts([{ wallet: winner, amount: paid, usd, unit: 'quote', kind: 'jackpot', round: today, pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: sig, at: now }]); } }
writeModeState(st); console.log('\nafter:'); show(); process.exit(0);
