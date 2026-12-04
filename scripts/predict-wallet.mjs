// 🔮 Predict: the coin's own prediction wallet. It is DERIVED (HMAC-SHA512) from the master secret (EMBER_PREDICT_SEED, else EMBER_PERP_JUP_SEED,
// else the platform key) and the coin's pool address, so nothing is stored anywhere: whoever holds the seed can recompute it, today or in a year.
//   npm run predict:wallet -- <mint|symbol|pool>            the address, its SOL and USDC balances, the Solscan link, and the positions on record
//   npm run predict:wallet -- <coin> --secret                ALSO print the secret key (base58 and JSON array). Only in a private shell; never in a
//                                                            screenshot, a chat, or a ticket. Importing it into Phantom gives that wallet full control
//                                                            of the coin's stake and prizes, and the keeper keeps trading from it regardless.
//   npm run predict:wallet -- all                            every Predict coin's address (no secrets)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag } = parseArgs(process.argv);
if (!id) { console.log('usage: npm run predict:wallet -- <mint|symbol|pool> [--secret]   |   npm run predict:wallet -- all'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const PR = await import('../solana/predict.mjs');
const source = process.env.EMBER_PREDICT_SEED ? 'EMBER_PREDICT_SEED' : process.env.EMBER_PERP_JUP_SEED ? 'EMBER_PERP_JUP_SEED' : 'the platform key';
if (id === 'all') { const rows = D.listLaunches().filter(l => l.mode === 'predict' || PR.coinState(l.pool)); if (!rows.length) console.log('no Predict coin on this server'); for (const l of rows) { const kp = await PR.coinKeypair(l.pool); console.log(`${l.symbol.padEnd(10)} ${kp.publicKey.toBase58()}   ${l.mint}`); } console.log(`\n(derived from ${source}; back that secret up, never rotate it while a position is open)`); process.exit(0); }
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
const c = PR.coinState(l.pool); const kp = await PR.coinKeypair(l.pool); const address = kp.publicKey.toBase58();
console.log(`${l.symbol} · ${l.mint}\nPredict wallet : ${address}   (derived from ${source} + pool ${l.pool.slice(0, 8)}…)\nSolscan        : https://solscan.io/account/${address}\nmode           : ${PR.PREDICT.live ? 'LIVE, orders are sent from this wallet' : 'paper, nothing is sent; the stake stays parked in the platform wallet'}`);
if (c) { console.log(`on record      : ${c.wallet || '(address not written yet, the next keeper tick does it)'}${c.wallet && c.wallet !== address ? '   ← DIFFERS from the derived address: the seed changed since this coin started (restore the old seed before going live)' : ''} · ${(c.positions || []).length} open position(s) · ${(c.history || []).length} settled · $${Number(c.stats?.paidHoldersUsd || 0).toFixed(2)} paid to holders${c.usdcParkedUsd ? ` · $${Number(c.usdcParkedUsd).toFixed(2)} USDC parked in the wallet` : ''}${c.prizeOwedUsd ? ` · $${Number(c.prizeOwedUsd).toFixed(2)} prize owed to the holder pot` : ''}`); for (const p of c.positions || []) console.log(`  · ${p.side.toUpperCase()} ${p.title} · $${Number(p.costUsd).toFixed(2)} · ${Number(p.contracts).toFixed(2)} contracts${p.positionPubkey ? ` · position ${p.positionPubkey}` : ''}${p.paper ? ' · paper' : ''}`); }
else console.log('on record      : this coin has no Predict record yet');
try { const { PublicKey, LAMPORTS_PER_SOL } = await import('@solana/web3.js'); const { getAccount, getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const conn = D.solanaConnection();
  const sol = await conn.getBalance(kp.publicKey); let usdc = 0n; try { usdc = (await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(D.USDC_MINT), kp.publicKey))).amount; } catch {}
  console.log(`balances       : ${(sol / LAMPORTS_PER_SOL).toFixed(4)} SOL (fees) · ${(Number(usdc) / 1e6).toFixed(2)} USDC (a stake waiting for its order, or a prize waiting to go home)`);
} catch (e) { console.log(`balances       : (RPC) ${String(e?.message || e).slice(0, 100)}`); }
if (flag('secret')) { const bs58 = (await import('bs58')).default; console.log(`\nSECRET (base58): ${bs58.encode(kp.secretKey)}\nSECRET (json)  : [${Array.from(kp.secretKey).join(',')}]\nKeep it off screenshots and chats. Anyone with it controls this coin's stake and prizes.`); }
else console.log('\nadd --secret to print the private key (only in a private shell).');
