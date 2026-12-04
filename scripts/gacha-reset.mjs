// 🎴 Gacha books reset (ui.183, ui.186): when a coin's pot says USDC the wallet does not hold, or when every Gacha coin must start over. Dry by
// default. Runs INSIDE the server (this script asks it, signed with the platform key), so it never races the keeper's files; refused while a round runs.
//   npm run gacha:reset -- <mint|symbol|pool> [--go]                  the books: USDC on hand → $0, refund counter → 0; rounds, cards, the hall all stay
//   npm run gacha:reset -- <coin> --usdc 120.50 [--go]                the books, with the USDC the wallet really holds for this coin
//   npm run gacha:reset -- <coin> --pot [--go]                        ui.186: the books AND the pot: the fees waiting in it are written off, the next claim
//                                                                     starts it from $0, as if the coin had just launched (rounds and cards stay)
//   npm run gacha:reset -- <coin> --wipe [--go]                       everything: round 0, no cards, no round rows, paid-but-unrevealed packs dropped,
//                                                                     the coin's pulls set aside in the archive file (`<pool>@wiped-<ts>`); the hall starts empty
//   npm run gacha:reset -- --all [--pot] [--wipe] [--go]              ui.186: every live Gacha coin, one after the other
//   … --reason "why"                                                  kept in the coin's history and the ledger note
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['usdc', 'reason', 'site']); const go = flag('go'); const wipe = flag('wipe'); const pot = flag('pot'); const all = flag('all');
if (!id && !all) { console.log('usage: npm run gacha:reset -- <mint|symbol|pool> [--usdc USD] [--pot] [--wipe] [--reason "why"] [--go] | --all [--pot] [--wipe] [--go]'); process.exit(1); }
const SITE = (opt('site') || process.env.SITE_URL || process.env.PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 4173}`).replace(/\/$/, '');
const D = await import('../solana/dbc.mjs'); const G = await import('../solana/gacha.mjs'); const md = await import('../solana/modes.mjs'); const { pickLaunch } = await import('./pick-launch.mjs');
const launches = D.listLaunchesAll(); const list = all ? launches.filter(l => l.mode === 'gacha' && !l.retired) : [pickLaunch(id, launches)];
if (!list.length) { console.log('no Gacha coin'); process.exit(0); }
const usdc = opt('usdc') !== undefined && opt('usdc') !== '' ? Number(opt('usdc')) : 0; if (all && usdc) { console.log('--usdc goes with one coin, not --all'); process.exit(1); }
const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
let bad = 0;
for (const l of list) {
  if (l.mode !== 'gacha') { console.log(`✗ ${l.symbol} is not a Gacha coin (${l.mode})`); bad++; continue; }
  const row = md.readModeState()[l.pool] || {}; const g = G.stateOf(row); const pending = Number(row.pendingRaw || 0) / 10 ** (l.quoteDecimals || 9);
  console.log(`\n${l.symbol} · ${l.mint} · pot ${pending.toFixed(2)} ${l.quoteTicker} pending + $${(Number(g.usdcRaw || 0) / 1e6).toFixed(2)} USDC on hand · spent $${(Number(g.spentUsdcRaw || 0) / 1e6).toFixed(2)} · ${g.packsOpened || 0} pack(s) opened · round ${g.round || 0} · ${g.cards?.length || 0} card(s) · ${g.pendingMemos?.length || 0} pending · ${G.pullsOf(l.pool).length} in the archive`);
  try { console.log(`→ ${G.resetGachaState(g, { usdcUsd: usdc, wipe }).note}${pot && pending > 0 ? `; the pot's ${pending.toFixed(2)} ${l.quoteTicker} written off` : ''}`); } catch (e) { console.log(`✗ ${String(e?.message || e)}`); bad++; continue; }
  const message = `Ember · admin op · gacha-reset · ${l.mint} · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
  const r = await fetch(`${SITE}/api/solana/admin/op/gacha-reset`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ wallet, signature, message, mint: l.mint, usdc, wipe, pot, reason: opt('reason') || '', dry: !go }), signal: AbortSignal.timeout(60_000) }).catch(e => { throw new Error(`${SITE} unreachable: ${e?.message || e}`); });
  const j = await r.json().catch(() => ({})); if (!r.ok) { console.log(`✗ ${SITE} → HTTP ${r.status}${j.error ? ` · ${j.error}` : ''}`); bad++; continue; }
  console.log(`${j.ok ? (go ? '✅' : 'DRY RUN ·') : '✗'} ${j.result}`); if (!j.ok) bad++;
}
console.log(`\n${list.length} coin(s).${!go ? ' Add --go to apply.' : ' The next round starts from here.'}`); process.exit(bad ? 2 : 0);
