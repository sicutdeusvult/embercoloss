// 🧺 Trim every Stock Basket coin to the allowlist (ui.100): the ten stocks and six crypto names a basket may hold from now on. A dropped
// asset is never bought again for that coin; its slice goes to the assets the coin keeps (a round buys one equal slice per asset). What was
// already bought stays in the vault and stays claimable. The keeper does the same once per tick; this previews it, or applies it now.
//   npm run basket:trim            what every basket coin would drop and keep
//   npm run basket:trim -- --go    apply now
// Runs against the server, signed with the platform key. The list: SOLANA_BASKET_ALLOWLIST (default in solana/basket.mjs), "*" = everything.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { flag, opt } = parseArgs(process.argv, ['site']); const go = flag('go');
const SITE = (opt('site') || process.env.SITE_URL || process.env.PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 4173}`).replace(/\/$/, '');
const D = await import('../solana/dbc.mjs'); const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
const message = `Ember · admin op · basket-trim · - · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
let r; try { const res = await fetch(`${SITE}/api/solana/admin/op/basket-trim`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ wallet, signature, message, mint: '-', go }), signal: AbortSignal.timeout(120_000) }); r = await res.json().catch(() => ({})); if (!res.ok) throw new Error(`${SITE} answered HTTP ${res.status}: ${r.error || ''}`); } catch (e) { console.log(`✗ cannot reach the server at ${SITE}: ${String(e?.message || e)}\nRun this in the Render shell with the service up, or pass --site https://embercurve.fun`); process.exit(2); }
for (const x of r.rows || []) console.log(`  ${x.symbol.padEnd(12)} ${String(x.before).padStart(2)} → ${String(x.after).padStart(2)} assets · keeps ${x.kept.join(', ') || (x.refilled ? 'nothing (refilled with the whole list)' : '')} · drops ${x.dropped.join(', ')}`);
for (const line of r.lines || []) console.log(`  ${line}`);
console.log(`\n${r.ok ? (go ? '✅' : 'DRY RUN ·') : '✗'} ${r.result}${!go && r.ok && r.rows?.length ? '\nAdd --go to apply now (the keeper applies it on its next tick anyway).' : ''}`);
process.exit(r.ok ? 0 : 2);
