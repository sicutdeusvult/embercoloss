// Adopt a coin that exists on-chain (a Dynamic Bonding Curve pool created with Ember's config) but is missing from the launch
// file - e.g. a launch whose submit call errored after the transaction had already landed.
//   npm run solana:adopt -- <mint> [--mode keep|holders|...] [--holders 5000] [--name "..."] [--symbol XYZ] [--image URL] [--x URL] [--website URL]
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const mint = args[0]; const arg = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] ?? '') : undefined; };
if (!mint || mint.startsWith('--')) { console.log('usage: npm run solana:adopt -- <mint> [--mode keep] [--holders 10000] [--name ..] [--symbol ..] [--image ..] [--x ..] [--website ..]'); process.exit(1); }
const D = await import('../solana/dbc.mjs');
const row = await D.adoptLaunch({ mint, mode: arg('--mode') || 'keep', holdersBps: Number(arg('--holders') || 10_000), name: arg('--name'), symbol: arg('--symbol'), image: arg('--image'), description: arg('--description'), links: { x: arg('--x') || '', website: arg('--website') || '', telegram: arg('--telegram') || '' } });
console.log(`✅ adopted ${row.name} (${row.symbol}) · pool ${row.pool} · pair ${row.quoteTicker} · tax ${row.feeBps / 100}% · module ${row.mode} · creator ${row.creatorWallet}\n   live at /t/${row.mint} within 15 s - the keeper claims and routes it from the next tick`);
