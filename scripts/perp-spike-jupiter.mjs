// Conviction spike on Jupiter Perps - the live path, one step at a time, with real money (small). Run on the server (or with the
// production env) so the platform key can fund the coin wallet. Every step prints the signature and the position the chain shows.
//   npm run perp:spike:jupiter -- --view                      the spike coin's derived wallet, its balances and its position (no transactions)
//   npm run perp:spike:jupiter -- --deposit 20                20 USDC platform wallet → the spike coin's wallet (+ SOL for fees if it has none)
//   npm run perp:spike:jupiter -- --open SOL long 2 20        open 2× long SOL with $20 collateral (request, then wait for Jupiter's keeper)
//   npm run perp:spike:jupiter -- --topup 5                   add $5 collateral without new size (deposit it first)
//   npm run perp:spike:jupiter -- --harvest 0.2               close 20% of the position; the collateral comes back, is swapped to USDC, sent to the platform wallet
//   npm run perp:spike:jupiter -- --close                     close everything the same way
//   npm run perp:spike:jupiter -- --withdraw                  USDC still sitting in the coin wallet → platform wallet
// When --open, --topup, --harvest and --close all print a signature and the chain shows the change, set EMBER_PERP_LIVE=1: the module uses exactly these calls.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import fs from 'node:fs';
const args = process.argv.slice(2); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const J = await import('../solana/perp-jupiter.mjs'); const ad = J.jupiterAdapter;
const stateFile = new URL('../.data/perp-spike-jupiter.json', import.meta.url); const saved = (() => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } })();
const coin = { pool: 'spike-jupiter', mint: 'spike', symbol: 'SPIKE', market: (args.includes('--open') ? val('--open') : saved.market || 'SOL').toUpperCase(), side: args.includes('--open') ? String(args[args.indexOf('--open') + 2] || 'long') : saved.side || 'long', lev: args.includes('--open') ? Number(args[args.indexOf('--open') + 3] || 2) : saved.lev || 2, position: saved.position || null, account: saved.account || '', lastMark: 0 };
const persist = () => { try { fs.mkdirSync(new URL('../.data/', import.meta.url), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify({ market: coin.market, side: coin.side, lev: coin.lev, position: coin.position, account: coin.account })); } catch {} };
const { markPrice } = await import('../solana/perp.mjs');
const kp = await J.coinKeypair(coin.pool); coin.account = kp.publicKey.toBase58();
const show = async () => {
  const { solanaConnection } = await import('../solana/dbc.mjs'); const conn = solanaConnection(); const sol = await conn.getBalance(kp.publicKey) / 1e9;
  const { getAccount, getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const { PublicKey } = await import('@solana/web3.js');
  const usdc = await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), kp.publicKey, true)).then(a => Number(a.amount) / 1e6).catch(() => 0);
  const lp = await J.livePositionOf(kp.publicKey, coin.market, coin.side).catch(e => ({ error: String(e?.message || e) }));
  console.log(`spike coin wallet ${coin.account} (derived from the master secret + pool "${coin.pool}") · ${sol.toFixed(4)} SOL · ${usdc.toFixed(2)} USDC · market ${coin.side} ${coin.market} ${coin.lev}×`);
  console.log(`  position on chain: ${lp ? (lp.error ? `error ${lp.error}` : `size $${lp.sizeUsd.toFixed(2)} · collateral $${lp.collateralUsd.toFixed(2)} · entry ${lp.entry.toFixed(4)} · liq ${lp.liq.toFixed(4)} · borrow fee so far $${lp.borrowFeeUsd.toFixed(4)} · ${lp.address}`) : 'none'}`);
  console.log(`  https://solscan.io/account/${coin.account}`);
};
console.log(`Jupiter Perps · program ${J.JUP.programId} · pool ${J.JUP.pool} · wait ${J.JUP.waitMs / 1000}s · slippage ${J.JUP.slippageBps} bps`);
if (args.includes('--view')) { await show(); process.exit(0); }
if (args.includes('--deposit')) { const usd = Number(val('--deposit', 20)); const r = await ad.deposit(coin, usd); console.log(`deposited $${usd} → ${r.sig}`); persist(); await show(); process.exit(0); }
if (args.includes('--open')) { const usd = Number(args[args.indexOf('--open') + 4] || 20); const mark = await markPrice(coin.market); if (!(mark > 0)) throw new Error('no mark price'); await ad.ensureAccount(coin);
  const out = await ad.execute([{ type: 'open', collateral: usd, side: coin.side, lev: coin.lev, mark }], coin); const o = out[0]; console.log(`open → ${o.sig || '(no signature)'}${o.adopted ? ' (adopted a position already on chain)' : ''} · entry ${o.mark} · collateral $${o.collateral}`);
  coin.position = { side: coin.side, lev: coin.lev, collateral: o.collateral, size: o.collateral * coin.lev / o.mark, entry: o.mark, hwm: 0 }; persist(); await show(); process.exit(0); }
if (args.includes('--topup')) { const usd = Number(val('--topup', 5)); const mark = await markPrice(coin.market); const out = await ad.execute([{ type: 'topup', collateral: usd, notionalAdd: 0, underwater: true, mark }], coin); console.log(`top-up (collateral only) → ${out[0].sig || '(nothing sent)'} ${out[0].note || ''}`); if (coin.position) coin.position.collateral += out[0].collateral || 0; persist(); await show(); process.exit(0); }
if (args.includes('--harvest')) { const pct = Number(val('--harvest', 0.2)); const mark = await markPrice(coin.market); coin.position = coin.position || { size: 1 }; const out = await ad.execute([{ type: 'harvest', closePct: pct, realized: 0, newHwm: 0, mark }], coin); const h = out[0]; console.log(`harvest ${pct * 100}% → ${h.sig || '(nothing sent)'} · swap ${h.swapSig || '-'} · to platform ${h.withdrawSig || '-'} · withdrawn $${Number(h.withdrawn || 0).toFixed(2)} ${h.note || ''}`); persist(); await show(); process.exit(0); }
if (args.includes('--close')) { const mark = await markPrice(coin.market); coin.position = coin.position || { size: 1 }; const out = await ad.execute([{ type: 'close', realized: 0, mark }], coin); const c = out[0]; console.log(`close → ${c.sig || '(nothing sent)'} · swap ${c.swapSig || '-'} · to platform ${c.withdrawSig || '-'} · withdrawn $${Number(c.withdrawn || 0).toFixed(2)} ${c.note || ''}`); coin.position = null; persist(); await show(); process.exit(0); }
if (args.includes('--withdraw')) { const out = await ad.execute([{ type: 'withdraw', usd: 1e9, onVenue: true }], coin); console.log(`withdraw → ${out[0].sig || '(nothing to move)'} · $${Number(out[0].withdrawn || 0).toFixed(2)} to the platform wallet`); await show(); process.exit(0); }
console.log('usage: see the header of scripts/perp-spike-jupiter.mjs');
