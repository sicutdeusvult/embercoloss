// 🎯 Conviction on Jupiter: the coin's own trading wallet. It is DERIVED (HMAC-SHA512) from the master secret (EMBER_PERP_JUP_SEED, else
// EMBER_PERP_KEYPAIR, else the platform key) and the coin's pool address, so nothing is stored anywhere: whoever holds the seed can recompute it.
//   npm run perp:wallet -- <mint|symbol|pool>             the address, its SOL and USDC balances, the Solscan link, and the position on chain
//   npm run perp:wallet -- all                            every Conviction coin's address, and whether it matches the one on record (no secrets)
//   npm run perp:wallet -- <coin> --secret                 ALSO print the secret key (base58 and JSON array). Only in a private shell; never in a
//                                                          screenshot, a chat, or a ticket. Importing it into Phantom gives that wallet full control
//                                                          of the coin's collateral, and the keeper keeps trading from it regardless.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag } = parseArgs(process.argv);
if (!id) { console.log('usage: npm run perp:wallet -- <mint|symbol|pool> [--secret]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const P = await import('../solana/perp.mjs'); const J = await import('../solana/perp-jupiter.mjs');
const source0 = process.env.EMBER_PERP_JUP_SEED ? 'EMBER_PERP_JUP_SEED' : process.env.EMBER_PERP_KEYPAIR ? 'EMBER_PERP_KEYPAIR' : 'the platform key';
if (id === 'all') { /* ui.199: the same overview predict:wallet has */ const rows = D.listLaunches().filter(l => l.mode === 'perp' || P.coinState(l.pool)); if (!rows.length) console.log('no Conviction coin on this server'); let differ = 0;
  for (const l of rows) { const c = P.coinState(l.pool); const addr = (await J.coinKeypair(l.pool)).publicKey.toBase58(); const venue = c?.venue || 'jupiter'; const bad = venue === 'jupiter' && c?.account && c.account !== addr; if (bad) differ++;
    console.log(`${String(l.symbol).padEnd(10)} ${addr}   ${venue}${venue !== 'jupiter' ? ' (trades from the shared venue wallet, not this one)' : ''}${bad ? `   ← on record ${c.account}: DIFFERS` : ''}${l.mode !== 'perp' ? '   (left Conviction, wind-down)' : ''}   ${l.mint}`); }
  console.log(`\n(derived from ${source0}; back that secret up, never rotate it while a position is open)${differ ? `\n⚠️  ${differ} coin(s) DIFFER from the address on record: the seed changed since they started. Restore the old seed before touching them.` : ''}`); process.exit(0); }
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
const c = P.coinState(l.pool); const source = process.env.EMBER_PERP_JUP_SEED ? 'EMBER_PERP_JUP_SEED' : process.env.EMBER_PERP_KEYPAIR ? 'EMBER_PERP_KEYPAIR' : 'the platform key';
const kp = await J.coinKeypair(l.pool); const address = kp.publicKey.toBase58();
console.log(`${l.symbol} · ${l.mint}\nJupiter wallet : ${address}   (derived from ${source} + pool ${l.pool.slice(0, 8)}…)\nSolscan        : https://solscan.io/account/${address}`);
if (c) { console.log(`on record      : venue ${c.venue || '?'} · account ${c.account || '(none yet)'}${c.account && c.account !== address ? '   ← DIFFERS from the derived address: the seed changed, or this coin is not on Jupiter' : ''}${c.migration ? ` · migrated ${c.migration.from} → ${c.migration.to} (stage ${c.migration.stage})` : ''}`); }
else console.log('on record      : this coin has no Conviction record yet');
try { const { PublicKey, LAMPORTS_PER_SOL } = await import('@solana/web3.js'); const { getAccount, getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const conn = D.solanaConnection();
  const sol = await conn.getBalance(kp.publicKey); let usdc = 0n; try { usdc = (await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(D.USDC_MINT), kp.publicKey))).amount; } catch {}
  console.log(`balances       : ${(sol / LAMPORTS_PER_SOL).toFixed(4)} SOL (fees) · ${(Number(usdc) / 1e6).toFixed(2)} USDC (waiting to become collateral)`);
  if (c?.market && c?.side) { try { const { position } = J.positionPda(kp.publicKey, c.market, c.side); console.log(`position PDA   : ${position.toBase58()}   https://solscan.io/account/${position.toBase58()}`); const lp = await J.livePositionOf(kp.publicKey, c.market, c.side); console.log(lp ? `on chain       : ${lp.side} ${c.market} · size $${Number(lp.sizeUsd).toFixed(2)} · collateral $${Number(lp.collateralUsd).toFixed(2)} · entry ${lp.entry} · liq ${lp.liq}` : 'on chain       : no open position'); } catch (e) { console.log(`position       : ${String(e?.message || e).slice(0, 100)}`); } }
} catch (e) { console.log(`balances       : (RPC) ${String(e?.message || e).slice(0, 100)}`); }
if (flag('secret') && c?.venue && c.venue !== 'jupiter') console.log(`\n⚠️  ${l.symbol} trades on ${c.venue}, from the shared venue wallet, NOT the derived wallet above: the secret below does not control its position.`);
if (flag('secret')) { const bs58 = (await import('bs58')).default; console.log(`\nSECRET (base58): ${bs58.encode(kp.secretKey)}\nSECRET (json)  : [${Array.from(kp.secretKey).join(',')}]\nKeep it off screenshots and chats. Anyone with it controls this coin's collateral.`); }
else console.log('\nadd --secret to print the private key (only in a private shell).');
