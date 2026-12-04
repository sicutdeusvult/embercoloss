// Record a Daily Jackpot that was paid on-chain but lost from state (e.g. a deploy overlap), so it isn't drawn twice.
//   npm run jackpot:record -- --pool <pool-or-mint> --winner <wallet> --amount <ui amount> --sig <signature> [--at <unix>]
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { listLaunches, jupiterUsdPrice } from '../solana/dbc.mjs';
import { readModeState, writeModeState, utcDay } from '../solana/modes.mjs';
import { recordPayout, recordWalletPayouts, listPayoutsAll } from '../solana/ledger.mjs';
const args = process.argv.slice(2); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const key = val('--pool', ''), winner = val('--winner', ''), amount = Number(val('--amount', 0)), sig = val('--sig', ''); const at = Number(val('--at', Math.floor(Date.now() / 1000)));
const l = listLaunches().find(x => x.pool === key || x.mint === key); if (!l || !winner || !(amount > 0) || !sig) { console.error('usage: --pool <pool-or-mint> --winner <wallet> --amount <n> --sig <signature>'); process.exit(1); }
if (listPayoutsAll().some(r => r.kind === 'jackpot' && r.signature === sig)) { console.log('already recorded'); process.exit(0); }
const usd = amount * (await jupiterUsdPrice(l.quoteMint).catch(() => 0)); const dec = l.quoteDecimals || 9; const st = readModeState(); const ps = st[l.pool] ||= {};
const paidRaw = BigInt(Math.round(amount * 10 ** dec)); const cur = BigInt(ps.jackpotRaw || '0'); ps.jackpotRaw = (cur > paidRaw ? cur - paidRaw : 0n).toString(); ps.jackpotDay = utcDay(at); ps.jackpotsPaid = Number(ps.jackpotsPaid || 0) + 1; ps.lastJackpot = { wallet: winner, amount, usd, at, signature: sig }; writeModeState(st);
recordPayout({ mode: 'lotto', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd: usd / amount, kind: 'jackpot', amount, paidQuote: amount, winners: [{ wallet: winner, amount, signature: sig }], day: utcDay(at), claimed: 0, signature: sig, at, note: 'recorded after deploy overlap' });
recordWalletPayouts([{ wallet: winner, amount, usd, unit: 'quote', kind: 'jackpot', round: utcDay(at), pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: sig, at }]);
console.log(`${l.symbol}: jackpot recorded · ${amount} ${l.quoteTicker} ($${usd.toFixed(2)}) → ${winner} · pot now ${(Number(ps.jackpotRaw) / 10 ** dec).toFixed(6)} ${l.quoteTicker} · next draw after 00:00 UTC tomorrow`); process.exit(0);
