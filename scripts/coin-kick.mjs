// Kick one coin: claim everything it has waiting (curve fees, DAMM v2 position fees), then run its round RIGHT NOW with a
// $10 floor instead of the normal one - for coins whose pot has been sitting under the floor or whose slot keeps slipping.
//   npm run coin:kick -- <mint|symbol|pool>            claim + pay now
//   npm run coin:kick -- <mint|symbol|pool> --dry      show what it would do
//   npm run coin:kick -- <mint|symbol|pool> --local    ui.183: run in this process even when the server (SITE_URL / PUBLIC_URL / --site) is up; by default a live kick runs inside the server
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
//   npm run coin:kick -- --mode gacha [--dry]          ui.167: every live coin of one module, one after the other (a Gacha coin still needs one pack in its pot)
const argv = process.argv.slice(2); const dry = argv.includes('--dry'); const mi = argv.indexOf('--mode'); const modeAll = mi > -1 ? String(argv[mi + 1] || '') : ''; const id = argv.filter((a, i) => !a.startsWith('--') && (mi < 0 || i !== mi + 1))[0]; /* ui.180: with no --mode, mi is -1 and `i !== mi + 1` used to drop argv[0], the coin itself */
if (!id && !modeAll) { console.log('usage: npm run coin:kick -- <mint|symbol|pool> [--dry] | --mode <module> [--dry]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const K = await import('../solana/keeper.mjs'); const M = await import('../solana/modes.mjs');
const kickOne = async l => K.runKeeperOnce({ only: l.pool, dry, kick: true, log: console.log });
/* ui.183: when the server is up (SITE_URL / PUBLIC_URL, or --site), a kick runs INSIDE it through the signed admin op `kick`, so one process runs rounds and
   writes the module state: a kick in its own process next to the server's keeper could book the other's USDC and overwrite its round. --local forces this process.
   In --mode the coins run here as before. */
const si = argv.indexOf('--site'); const SITE = (si > -1 ? String(argv[si + 1] || '') : (process.env.SITE_URL || process.env.PUBLIC_URL || '')).replace(/\/$/, '');
let serverUp = false; if (!dry && !argv.includes('--local') && SITE) { try { serverUp = (await fetch(`${SITE}/healthz`, { signal: AbortSignal.timeout(5_000) })).ok; } catch {} }
if (modeAll) { if (!M.MODES[modeAll]) { console.log(`unknown module ${modeAll} (${Object.keys(M.MODES).join(', ')})`); process.exit(1); } const list = D.listLaunchesAll().filter(x => x.mode === modeAll && !x.retired && !x.paused && !x.custody); console.log(`${list.length} live ${modeAll} coin(s): ${list.map(x => x.symbol).join(', ') || 'none'}`); let bad = 0;
  for (const l of list) { const b = M.modeStats(l.pool, l.mode, l); console.log(`\n⚡ ${l.symbol} · pending ${Number(b.pendingRaw) / 10 ** (l.quoteDecimals || 9)} ${l.quoteTicker}`);
    try { const out = await kickOne(l); const r = out[0] || {}; if (r.error) bad++; console.log(`  → ${dry ? '(dry) ' : ''}claimed ${r.claimed || 0} · routed ${r.routed || 0} · ${r.error ? `ERROR ${r.error}` : r.action || r.reason || 'no action'}${r.claimError ? ` · ⚠️ ${r.claimError}` : ''}`); } catch (e) { bad++; console.log(`  → ERROR ${String(e?.message || e).slice(0, 200)}`); } }
  process.exit(bad ? 1 : 0); }
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunchesAll());
if (serverUp) { const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
    const message = `Ember · admin op · kick · ${l.mint} · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
    console.log(`${l.symbol} · kicking through the server at ${SITE} (one process runs rounds; --local to run here instead)`); const r = await fetch(`${SITE}/api/solana/admin/op/kick`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ wallet, signature, message, mint: l.mint }), signal: AbortSignal.timeout(15 * 60_000) }).catch(e => { throw new Error(`${SITE} unreachable: ${e?.message || e}`); });
    const j = await r.json().catch(() => ({})); if (!r.ok) { console.log(`✗ ${SITE} → HTTP ${r.status}${j.error ? ` · ${j.error}` : ''}`); process.exit(2); } for (const line of j.lines || []) console.log(line); console.log(`${j.ok ? '✅' : '✗'} ${j.result}`); process.exit(j.ok ? 0 : 2); }
else if (!dry && !argv.includes('--local') && SITE) console.log(`${SITE} is not answering; running the kick in this process`);
const before = M.modeStats(l.pool, l.mode, l); console.log(`${l.symbol} · ${l.mode}${l.holdersBps ? ` ${l.holdersBps / 100}%` : ''} · pending before: ${Number(before.pendingRaw) / 10 ** (l.quoteDecimals || 9)} ${l.quoteTicker}${l.paused ? ' · PAUSED (use coin:meta --resume first)' : ''}`);
const out = await kickOne(l);
const r = out[0] || {}; const after = M.modeStats(l.pool, l.mode, l);
console.log(`\n${dry ? '(dry) ' : ''}claimed ${r.claimed || 0} · routed ${r.routed || 0} · ${r.error ? `ERROR ${r.error}` : r.action || r.reason || 'no action'}${r.claimError ? ` · ⚠️ ${r.claimError}` : ''} · pending after: ${Number(after.pendingRaw) / 10 ** (l.quoteDecimals || 9)} ${l.quoteTicker}${after.lastRecipients ? ` · last round paid ${after.lastRecipients}` : ''}`);
