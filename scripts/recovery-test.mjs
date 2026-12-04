// Smoke-test recovery mode WITHOUT moving money (default) - or with a tiny real amount.
//   npm run recovery:test                         → target pool + position, and a simulated add-liquidity from current balances
//   npm run recovery:test -- --usd 2              → really swaps ~$2 of MET half into EMBER and adds both to the pool (one small tx set)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const usd = Number(args[args.indexOf('--usd') + 1] || 0) || 0;
const R = await import('../solana/recovery.mjs'); const D = await import('../solana/dbc.mjs');
const t = await R.recoveryTarget(); console.log(`recovery mode: ${R.RECOVERY.on() ? 'ON' : 'off'} · pool ${t.poolPk.toBase58()} · position ${t.pos.position.toBase58()} · owner ${t.owner.publicKey.toBase58()}`);
console.log(`pool tokens: A ${t.st.tokenAMint.toBase58().slice(0, 6)}… B ${t.st.tokenBMint.toBase58().slice(0, 6)}… · liquidity ${t.st.liquidity?.toString?.()}`);
if (!usd) { const dry = await R.addToPool({ emberRaw: 1_000_000n, metRaw: 100_000n, dry: true }); console.log(`simulated add (1 EMBER + 0.1 MET): ${dry.sim || JSON.stringify(dry)}`); console.log('add --usd 2 to run a real tiny recovery from MET in the wallet'); process.exit(0); }
const metUsd = await D.jupiterUsdPrice(R.RECOVERY.metMint); const raw = BigInt(Math.round(usd / metUsd * 1e6));
const r = await R.recoverPile({ mint: R.RECOVERY.metMint, ticker: 'MET', decimals: 6, raw, symbol: 'TEST', log: console.log }); console.log(JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
