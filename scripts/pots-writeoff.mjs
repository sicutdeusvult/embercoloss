// ✂️ Write off a creator / module pot the platform wallet cannot back (ui.99). Seen live: five keep-mode coins refused on every round with
// "0x1 (insufficient funds)": the books said the creator was owed X of the pair token, the wallet held less, and the keeper simulated the same
// refused transfer three times per round, every round. This zeroes the pot and records a `writeoff` ledger row saying why; new fees start a new pot.
//   npm run pots:writeoff -- <coin>[,<coin>]          what would be written off (dry)
//   npm run pots:writeoff -- <coin>[,<coin>] --go     do it
//   npm run pots:writeoff -- --auto [--go]            every coin whose last visits ended in "insufficient funds"
//   npm run pots:writeoff -- --all-usdc [--go]         ✂️ ui.225: EVERY USDC-paired pot of EVERY module → $0 (the operator's clean slate when the
//                                                      books across coins say more USDC than the wallet holds); each writeoff gets its ledger row
// Runs against the server, signed with the platform key.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['site']);
const go = flag('go'), auto = flag('auto'), allUsdc = flag('all-usdc');
if (!id && !auto && !allUsdc) { console.log('usage: npm run pots:writeoff -- <coin>[,<coin>] [--go] · npm run pots:writeoff -- --auto [--go] · npm run pots:writeoff -- --all-usdc [--go]'); process.exit(1); }
const SITE = (opt('site') || process.env.SITE_URL || process.env.PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 4173}`).replace(/\/$/, '');
const D = await import('../solana/dbc.mjs'); const { pickLaunch } = await import('./pick-launch.mjs'); const all = D.listLaunchesAll();
const coins = id ? String(id).split(',').map(x => x.trim()).filter(Boolean).map(x => pickLaunch(x, all)) : [];
const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
const message = `Ember · admin op · pots-writeoff · - · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
const body = { wallet, signature, message, mint: '-', go, auto, allUsdc, pools: coins.map(l => l.pool) };
let r; try { const res = await fetch(`${SITE}/api/solana/admin/op/pots-writeoff`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) }); r = await res.json().catch(() => ({})); if (!res.ok) throw new Error(`${SITE} answered HTTP ${res.status}: ${r.error || ''}`); } catch (e) { console.log(`✗ cannot reach the server at ${SITE}: ${String(e?.message || e)}\nRun this in the Render shell with the service up, or pass --site https://embercurve.fun`); process.exit(2); }
for (const x of r.rows || []) console.log(`  ${x.symbol.padEnd(12)} ${x.mode.padEnd(8)} ${x.amount} ${x.quoteTicker} ≈ $${Number(x.usd).toFixed(2)} · ${x.streak} refused visit(s) · ${x.lastError.slice(0, 70) || x.reason}`);
for (const line of r.lines || []) console.log(`  ${line}`);
console.log(`\n${r.ok ? (go ? '✅' : 'DRY RUN ·') : '✗'} ${r.result}${!go && r.ok && r.rows?.length ? '\nAdd --go to write them off. The amount is booked as a `writeoff` row on the coin\'s ledger; nothing moves on chain.' : ''}`);
process.exit(r.ok ? 0 : 2);
