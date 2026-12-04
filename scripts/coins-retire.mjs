// 🪦 Retire coins that never found a market (ui.99), or bring one back. Runs against the server (signed with the platform key), dry by default.
//   npm run coins:retire                                  plan: every coin the policy would retire now (lifetime volume under $500, older than 3 d, under $10 parked) and why the rest stay
//   npm run coins:retire -- --go                          retire them (their parked dust is booked to the platform treasury)
//   npm run coins:retire -- --max-volume 1000 --after-days 7 [--go]
//   npm run coins:retire -- <coin>[,<coin>] --force --go  retire these by hand whatever their volume or age (featured, graduated, Conviction and Stock Basket coins are still refused)
//   npm run coins:retire -- --list                        the retired coins
//   npm run coins:retire -- <coin> --revive               back into the keeper's rounds and the market list
// Retired coins keep their page, ledger and holders; the keeper and the market list skip them. The same policy runs on its own once per keeper tick.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['max-volume', 'after-days', 'site']);
const go = flag('go'), list = flag('list'), revive = flag('revive'), force = flag('force');
const SITE = (opt('site') || process.env.SITE_URL || process.env.PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 4173}`).replace(/\/$/, '');
const D = await import('../solana/dbc.mjs'); const { pickLaunch } = await import('./pick-launch.mjs'); const all = D.listLaunchesAll();
const coins = id ? String(id).split(',').map(x => x.trim()).filter(Boolean).map(x => pickLaunch(x, all)) : [];
const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
const mint = revive && coins[0] ? coins[0].mint : '-'; const message = `Ember · admin op · coins-retire · ${mint} · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
const body = { wallet, signature, message, mint, go, list, force, ...(revive ? { revive: coins[0]?.mint } : {}), ...(coins.length && !revive ? { pools: coins.map(l => l.pool) } : {}), ...(opt('max-volume') !== undefined ? { maxVolumeUsd: Number(opt('max-volume')) } : {}), ...(opt('after-days') !== undefined ? { afterDays: Number(opt('after-days')) } : {}) };
let r; try { const res = await fetch(`${SITE}/api/solana/admin/op/coins-retire`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) }); r = await res.json().catch(() => ({})); if (!res.ok) throw new Error(`${SITE} answered HTTP ${res.status}: ${r.error || ''}`); } catch (e) { console.log(`✗ cannot reach the server at ${SITE}: ${String(e?.message || e)}\nRun this in the Render shell with the service up, or pass --site https://embercurve.fun`); process.exit(2); }
const usd = v => `$${Number(v || 0).toFixed(2)}`;
if (r.rows) { for (const x of r.rows) console.log(`  ${x.symbol.padEnd(12)} ${x.mode.padEnd(8)} retired ${new Date(x.at * 1000).toISOString().slice(0, 10)} · lifetime volume ${usd(x.volumeUsd)} · ${x.reason} · ${x.mint}`); }
if (r.plan) { const p = r.plan; if (p.retire.length) { console.log(`\n  ${go ? 'retired' : 'would retire'} (${p.retire.length}):`); for (const x of p.retire) console.log(`    ${x.symbol.padEnd(12)} ${x.mode.padEnd(8)} ${x.ageDays.toFixed(0).padStart(4)} d · volume ${usd(x.volumeUsd).padStart(9)} · parked ${usd(x.parkedUsd)} ${x.quoteTicker} · ${x.mint}`); }
  const kept = p.kept.filter(k => !/already retired|featured|graduated|younger/.test(k.reason)); if (kept.length && (coins.length || flag('why'))) { console.log(`\n  kept (${kept.length}):`); for (const x of kept.slice(0, 60)) console.log(`    ${x.symbol.padEnd(12)} ${x.reason}`); }
  const why = {}; for (const k of p.kept) { const key = k.reason.replace(/\$[\d.]+/g, '$N').replace(/\d+ d/, 'N d'); why[key] = (why[key] || 0) + 1; } console.log(`\n  kept, by reason: ${Object.entries(why).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} × ${k}`).join(' · ')}`); }
for (const line of r.lines || []) console.log(`  ${line}`);
console.log(`\n${r.ok ? (go || revive ? '✅' : 'DRY RUN ·') : '✗'} ${r.result}${!go && !list && !revive && r.ok ? '\nAdd --go to retire them.' : ''}`);
process.exit(r.ok ? 0 : 2);
