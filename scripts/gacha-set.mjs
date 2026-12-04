// 🎴 Gacha settings after launch (ui.177): Turbo on or off, the packs per round, the whale bar, the module share. Dry by default. Runs INSIDE the
// server (this script asks it, signed with the platform key), so it never races the keeper's files; the next round uses the new settings.
//   npm run gacha:set -- <mint|symbol|pool> --turbo on|off [--go]           Turbo: a Common is sold back on the spot, the USDC returns to the pot
//   npm run gacha:set -- <coin> --max-packs 20 [--go]                        packs per round for this coin (1 to SOLANA_GACHA_MAX_PACKS_CAP, 30)
//   npm run gacha:set -- <coin> --whale 5000 [--go]                          the whale bar (0 = the priciest open machine)
//   npm run gacha:set -- <coin> --share-bps 10000 [--go]                     the module share of each claim (1000 to 10000)
//   npm run gacha:set -- <coin> --bonus 200 [--go]                            🎁 ui.225: a one-time USDC top-up of the coin's pack fund; the wallet's
//                                                                             free USDC (balance minus everything owed) must cover it
//   … --reason "why"                                                         kept in the coin's history and the ledger note
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['turbo', 'max-packs', 'whale', 'share-bps', 'bonus', 'reason', 'site']); const go = flag('go');
if (!id) { console.log('usage: npm run gacha:set -- <mint|symbol|pool> [--turbo on|off] [--max-packs N] [--whale USD] [--share-bps N] [--bonus USD] [--reason "why"] [--go]'); process.exit(1); }
const SITE = (opt('site') || process.env.SITE_URL || process.env.PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 4173}`).replace(/\/$/, '');
const D = await import('../solana/dbc.mjs'); const G = await import('../solana/gacha.mjs'); const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunchesAll());
/* 🎁 ui.225: --bonus goes to its own op (it moves the coin's USDC books, not its settings); the server checks the wallet's free USDC first */
if (opt('bonus') !== undefined && opt('bonus') !== '') {
  const usd = Number(opt('bonus')); if (!Number.isFinite(usd) || !(usd > 0)) { console.log('--bonus takes a dollar amount over 0'); process.exit(1); }
  const kp2 = D.platformKeypair(); const wallet2 = kp2.publicKey.toBase58(); const nacl2 = (await import('tweetnacl')).default; const bs582 = (await import('bs58')).default;
  const message2 = `Ember · admin op · gacha-bonus · ${l.mint} · ${wallet2} · ${Math.floor(Date.now() / 60000)}`; const signature2 = bs582.encode(nacl2.sign.detached(Buffer.from(message2, 'utf8'), kp2.secretKey));
  const r2 = await fetch(`${SITE}/api/solana/admin/op/gacha-bonus`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ wallet: wallet2, signature: signature2, message: message2, mint: l.mint, usd, reason: opt('reason') || '', dry: !go }), signal: AbortSignal.timeout(60_000) }).catch(e => { throw new Error(`${SITE} is not answering (${String(e?.message || e)}): run this on the machine that runs the server, with the server up`); });
  const j2 = await r2.json().catch(() => ({})); if (!r2.ok) { console.log(`✗ ${SITE} → HTTP ${r2.status}${j2.error ? ` · ${j2.error}` : ''}`); process.exit(2); }
  console.log(`${j2.ok ? (go ? '✅' : 'DRY RUN ·') : '✗'} ${j2.result}${!go && j2.ok ? '\nAdd --go to apply it.' : ''}`); process.exit(j2.ok ? 0 : 2);
}
const patch = { ...(opt('turbo') ? { turbo: opt('turbo') } : {}), ...(opt('max-packs') ? { maxPacks: Number(opt('max-packs')) } : {}), ...(opt('whale') !== undefined && opt('whale') !== '' ? { whaleUsd: Number(opt('whale')) } : {}), ...(opt('share-bps') ? { shareBps: Number(opt('share-bps')) } : {}) };
if (!Object.keys(patch).length) { console.log('nothing to set: pass --turbo, --max-packs, --whale, --share-bps or --bonus'); process.exit(1); }
console.log(`${l.symbol} · ${l.mint} · ${l.gachaPack || '?'} · turbo ${l.gachaTurbo ? 'on' : 'off'} · max packs ${G.maxPacksFor(l)} · whale $${Number(l.gachaWhaleUsd || 0) || 'priciest'} · share ${l.gachaShareBps ? l.gachaShareBps / 100 + '%' : 'default'}`);
try { G.applyGachaSettings(l, patch); } catch (e) { console.log(`✗ ${String(e?.message || e)}`); process.exit(2); }
const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
const message = `Ember · admin op · gacha-set · ${l.mint} · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
const r = await fetch(`${SITE}/api/solana/admin/op/gacha-set`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ wallet, signature, message, mint: l.mint, patch, reason: opt('reason') || '', dry: !go }), signal: AbortSignal.timeout(60_000) }).catch(e => { throw new Error(`${SITE} is not answering (${String(e?.message || e)}): run this on the machine that runs the server, with the server up`); });
const j = await r.json().catch(() => ({})); if (!r.ok) { console.log(`✗ ${SITE} → HTTP ${r.status}${j.error ? ` · ${j.error}` : ''}`); process.exit(2); }
console.log(`${j.ok ? (go ? '✅' : 'DRY RUN ·') : '✗'} ${j.result}${!go && j.ok && j.changes?.length ? '\nAdd --go to apply it.' : ''}`); process.exit(j.ok ? 0 : 2);
