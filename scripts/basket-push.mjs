// 🧺 Push waiting basket claims by hand (ui.90 / ui.94). The hourly round only pushes what is worth BASKET.pushMinUsd (existing token account) or
// BASKET.ataMinUsd (account to create, platform pays the rent); everything smaller waits for the holder to claim. This sends it anyway, per WALLET:
// a wallet is delivered to only when everything it is owed adds up to $2 or more (--wallet-min-usd, SOLANA_BASKET_MANUAL_WALLET_MIN_USD); under
// that nothing is sent to it. Dry by default: prints the plan (wallets, deliveries, value, token accounts to create and their rent). Runs INSIDE
// the server (this script asks it, signed with the platform key) as a job under the coin's lock, books every transaction the moment it lands,
// and follows the job here. Ctrl-C only stops the display: use --stop to stop the job.
//   npm run basket:push -- <mint|symbol|pool>                          plan for one coin (wallets owed $2+)
//   npm run basket:push -- <coin> --go                                 send it
//   npm run basket:push -- <coin> --wallet-min-usd 5 --go              only wallets owed $5 or more
//   npm run basket:push -- <coin> --min-usd 0.5 --ata-min-usd 2 --go   per-entry floors on top: skip entries under $0.50, and under $2 when an account must be created
//   npm run basket:push -- <coin> --wallet <W>[,<W>] --go              only these holders (the wallet floor still applies unless --wallet-min-usd 0)
//   npm run basket:push -- all [--go]                                  every Stock Basket coin
//   npm run basket:push -- --stop                                      stop the running job (it finishes the transaction in flight and books it)
//   npm run basket:push -- <coin> --reconcile [--since 360] [--go]     book deliveries an interrupted push already sent (scans the platform's transactions of the last N minutes)
//   … --retry-failed                                                  also the deliveries the token program refused in the last 24 h (frozen / restricted accounts)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['min-usd', 'ata-min-usd', 'wallet-min-usd', 'wallet', 'site', 'since']);
const go = flag('go'); const stop = flag('stop'); const reconcile = flag('reconcile');
if (!id && !stop) { console.log('usage: npm run basket:push -- <mint|symbol|pool>|all [--wallet-min-usd 2] [--min-usd X] [--ata-min-usd Y] [--wallet W,W] [--reconcile --since 360] [--go] · npm run basket:push -- --stop'); process.exit(1); }
const SITE = (opt('site') || process.env.SITE_URL || process.env.PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 4173}`).replace(/\/$/, '');
const D = await import('../solana/dbc.mjs'); const { pickLaunch } = await import('./pick-launch.mjs'); const l = !id || id === 'all' ? null : pickLaunch(id, D.listLaunchesAll()); const mint = stop ? '-' : l ? l.mint : 'all';
const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
const message = `Ember · admin op · basket-push · ${mint} · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
const walletMin = opt('wallet-min-usd') === undefined ? undefined : Math.max(0, Number(opt('wallet-min-usd')) || 0);
const body = { wallet, signature, message, mint, go, stop, action: reconcile ? 'reconcile' : 'push', sinceMin: Number(opt('since')) || 360, minUsd: Number(opt('min-usd')) || 0, ataMinUsd: Number(opt('ata-min-usd')) || 0, ...(walletMin === undefined ? {} : { walletMinUsd: walletMin }), wallets: String(opt('wallet') || '').split(',').map(s => s.trim()).filter(Boolean), retryFailed: flag('retry-failed') };
if (stop) { const res = await fetch(`${SITE}/api/solana/admin/op/basket-push`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) }).catch(e => { console.log(`✗ cannot reach the server at ${SITE}: ${String(e?.message || e)}`); process.exit(2); }); const r = await res.json().catch(() => ({})); console.log(`${r.ok ? '✅' : '✗'} ${r.result || r.error}`); process.exit(r.ok ? 0 : 2); }
console.log(`${l ? `${l.symbol} · ${l.mint}` : 'every Stock Basket coin'} · ${reconcile ? (go ? 'RECONCILING (booking what was already sent)' : 'reconcile, dry run') : go ? 'PUSHING' : 'dry run'}${reconcile ? ` · last ${body.sinceMin} min` : ` · wallet floor $${walletMin === undefined ? '2 (default)' : walletMin} · entry floors $${body.minUsd} (account exists) / $${body.ataMinUsd} (account to create)`}${body.wallets.length ? ` · only ${body.wallets.length} wallet(s)` : ''}`);
const unreachable = e => { console.log(`✗ cannot reach the server at ${SITE}: ${String(e?.message || e)}\nRun this in the Render shell with the service up (it needs PORT in the environment), or pass --site https://embercurve.fun`); process.exit(2); };
let start; try { const res = await fetch(`${SITE}/api/solana/admin/op/basket-push`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) }); start = await res.json().catch(() => ({})); if (!res.ok) throw new Error(`${SITE} → HTTP ${res.status}${start.error ? ` · ${start.error}` : ''}`); } catch (e) { unreachable(e); }
if (!start.ok || !start.job) { console.log(`✗ ${start.result || start.error || 'could not start'}`); process.exit(2); }
console.log(`  ${start.result}`);
// the push runs inside the server; follow it here until it is done (a long run cannot drop this connection: each poll is its own short request)
let r = null; let shown = 0; const t0 = Date.now();
while (!r?.done) { await new Promise(x => setTimeout(x, 3000)); let j; try { const res = await fetch(`${SITE}/api/solana/admin/basket/push?wallet=${wallet}&job=${start.job}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) }); j = await res.json().catch(() => ({})); if (!res.ok) throw new Error(`HTTP ${res.status} ${j.error || ''}`); } catch (e) { if (Date.now() - t0 > 3 * 3600_000) unreachable(e); continue; }
  for (const line of j.lines.slice(shown)) console.log(`  ${line}`); shown = j.lines.length; r = j; if (!j.done && Date.now() - t0 > 6 * 3600_000) { console.log('✗ still running after 6 h; the job keeps going on the server, poll /api/solana/admin/basket/push?job=' + start.job); process.exit(2); } }
const usd = v => `$${Number(v || 0).toFixed(2)}`;
for (const x of r.results || []) { if (x.error || !x.rows) continue; const rows = x.rows.slice(0, 40); if (!rows.length) continue; console.log(`\n  ${x.symbol}: ${reconcile ? (x.dry ? 'would book' : 'booked') : x.dry ? 'would send' : 'sent'} (first ${rows.length} of ${x.deliveries || x.pushed || x.booked})`); for (const w of rows) console.log(`    ${w.wallet.slice(0, 4)}…${w.wallet.slice(-4)}  ${String(w.ticker).padEnd(8)} ${w.amount.toFixed(6).padStart(14)}  ${usd(w.usd).padStart(9)}${w.createAta ? '  + token account' : ''}${w.sig ? `  ${w.sig.slice(0, 10)}…` : ''}`); if (x.sigs?.length) console.log(`    tx: ${x.sigs.slice(0, 6).map(s => `https://solscan.io/tx/${s}`).join('\n        ')}`);
  if (!reconcile && x.dry && x.rentSol > 0 && x.rentSol * 200 > x.usd) console.log(`    ⚠ rent for ${x.atas} new token accounts (${x.rentSol.toFixed(3)} SOL) is worth more than the $${x.usd.toFixed(2)} being delivered; raise --wallet-min-usd or --ata-min-usd if that is not what you want`); }
console.log(`\n${r.ok ? (go ? '✅' : 'DRY RUN ·') : '✗'} ${r.result} · ${Math.round((Date.now() - t0) / 1000)} s${!go && r.ok ? (reconcile ? '\nAdd --go to book it.' : '\nAdd --go to send it. Every delivery is booked on the ledger the moment its transaction lands and shows in the holder\'s bell and wallet page. Stop a running push with: npm run basket:push -- --stop') : ''}`);
process.exit(r.ok ? 0 : 2);
