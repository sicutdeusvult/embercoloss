// Update a coin's description / links on Ember (the on-chain metadata is immutable; this is what the site shows).
//   npm run coin:meta -- <mint|symbol> --description "..." --x https://x.com/handle --website https://... --telegram https://t.me/...
//   npm run coin:meta -- <mint|symbol> --show
//   npm run coin:meta -- <mint|symbol> --resume | --pause      admin: un-park / park the creator side
//   npm run coin:meta -- <mint|symbol> --damm-fee 300          record the DAMM v2 pool fee (bps) when Meteora changed it on-chain, so volume and copy are right
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const id = args[0]; const arg = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] ?? '') : undefined; };
if (!id) { console.log('usage: npm run coin:meta -- <mint|symbol> --description "..." --x URL --website URL --telegram URL'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const { pickLaunch } = await import('./pick-launch.mjs'); const all = D.listLaunchesAll(); const l = pickLaunch(id, all);
if (arg('--image') !== undefined) { l.image = String(arg('--image')).trim(); D.saveLaunches(all); D.invalidateMarkets?.(); console.log(`✅ ${l.symbol}: logo set`); }
if (arg('--damm-fee') !== undefined) { const bps = Math.round(Number(arg('--damm-fee'))); if (!(bps >= 10 && bps <= 1000)) { console.log('--damm-fee must be 10–1000 bps'); process.exit(1); } l.dammFeeBps = bps; D.saveLaunches(all); D.invalidateMarkets?.(); console.log(`✅ ${l.symbol}: post-graduation fee recorded as ${bps / 100}%`); if (!args.some(a => a.startsWith('--description') || /^--(x|website|telegram|discord|resume|pause)$/.test(a))) process.exit(0); }
if (args.includes('--resume') || args.includes('--pause')) { l.paused = args.includes('--pause'); D.saveLaunches(all); D.invalidateMarkets?.(); console.log(`✅ ${l.symbol}: ${l.paused ? 'PAUSED - rounds park the creator side' : 'RESUMED - the next round pays the whole parked pot'}`); if (!args.some(a => a.startsWith('--description') || /^--(x|website|telegram|discord)$/.test(a))) process.exit(0); }
if (args.includes('--show')) { console.log(JSON.stringify({ name: l.name, symbol: l.symbol, description: l.description, links: l.links }, null, 2)); process.exit(0); }
const clean = u => { const s = String(u || '').trim(); if (!s) return ''; return /^https?:\/\//i.test(s) ? s : `https://${s.replace(/^\/+/, '')}`; };
const d = arg('--description'); if (d !== undefined) l.description = d.slice(0, 1200);
l.links = { ...(l.links || {}) }; for (const k of ['x', 'website', 'telegram', 'discord']) { const v = arg(`--${k}`); if (v !== undefined) l.links[k] = clean(v); }
D.saveLaunches(all); D.invalidateMarkets?.(); console.log(`✅ ${l.symbol}: description ${l.description ? `(${l.description.length} chars)` : '(empty)'} · links ${JSON.stringify(l.links)} - live on the coin page within 15 s`);
