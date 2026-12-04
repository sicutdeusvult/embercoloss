// 🏛️ Council override (ui.84): pass a coin's OPEN proposal now, or set any module (or creator, pause, links, fomode trader) without a vote.
// Dry by default. The change is validated exactly like a proposal and applied through the same path a passed vote takes, so the side pots,
// the graduation airdrop, fomode, Conviction's wind-down rule and the coin's history all behave the same; the module tag, the card and the lists
// switch at once. Runs INSIDE the server (this script asks it, signed with the platform key), so it never races the keeper's own files.
//   npm run council:pass -- <mint|symbol|pool> [--go]                     pass the open proposal, whatever the tally
//   npm run council:set  -- <coin> --mode holders [--holders 10000] [--pay-mint <mint>] [--sol] [--go]
//   npm run council:set  -- <coin> --mode burn | lotto | lp | diamond | deep | booster | vault | keep [--go]
//   npm run council:set  -- <coin> --mode dip --dip 25 [--go]
//   npm run council:set  -- <coin> --mode split --splits <wallet>:5000,<wallet>:5000 [--go]
//   npm run council:set  -- <coin> --mode sister --sister <mint> [--go]
//   npm run council:set  -- <coin> --mode basket --assets NVDAx,AAPLx,MET [--go]     (tickers or mints from the basket catalog)
//   npm run council:set  -- <coin> --creator <wallet> | --pause | --resume | --fomo-trader <handle> | --fomo-fees holders|trader [--go]
//   npm run council:set  -- <coin> --custody [--keep-pay] | --release [--go]   🛟 the creator left: the module side goes to the Ember treasury until a CTO (a --creator change ends it too); --custody also resets a holders coin to its pair token unless --keep-pay
//   npm run council:set  -- <coin> --release [--pay-ember | --pay-mint <mint>] [--go]   the coin continues where it was: the pay token custody reset comes back by itself (custody from ui.123 on); for an older custody row name it with --pay-ember / --pay-mint
//   … --reason "why"                                                            kept in the history and the ledger note
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { args, id, flag, opt } = parseArgs(process.argv, ['mode', 'holders', 'pay-mint', 'dip', 'splits', 'sister', 'assets', 'creator', 'fomo-trader', 'fomo-fees', 'reason', 'site', 'vault-caps', 'vault-days']);
const cmd = process.env.COUNCIL_CMD || (args.includes('--pass') ? 'pass' : 'set'); const go = flag('go');
if (!id) { console.log(cmd === 'pass' ? 'usage: npm run council:pass -- <mint|symbol|pool> [--go]' : 'usage: npm run council:set -- <mint|symbol|pool> --mode <module> [options] [--go]   (see the header of scripts/council-admin.mjs)'); process.exit(1); }
const SITE = (opt('site') || process.env.SITE_URL || process.env.PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 4173}`).replace(/\/$/, '');
const D = await import('../solana/dbc.mjs'); const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
const post = async (op, body) => { const message = `Ember · admin op · ${op} · ${l.mint} · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
  const r = await fetch(`${SITE}/api/solana/admin/op/${op}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ wallet, signature, message, mint: l.mint, ...body }), signal: AbortSignal.timeout(60_000) }).catch(e => { throw new Error(`cannot reach the server at ${SITE}: ${String(e?.message || e)}. Run this in the Render shell, or pass --site https://embercurve.fun`); });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${SITE} → HTTP ${r.status}${j.error ? ` · ${j.error}` : ''}`); return j; };
console.log(`${l.symbol} · ${l.mint} · module now: ${l.mode}${l.paused ? ' (PAUSED)' : ''}`);
try {
  if (cmd === 'pass') { const r = await post('council-pass', { dry: !go }); console.log(`${r.ok ? (go ? '✅' : 'DRY RUN ·') : '✗'} ${r.result}${!go && r.ok ? '\nAdd --go to pass it.' : ''}`); process.exit(r.ok ? 0 : 2); }
  // build the change the way the coin page would
  let change;
  if (opt('creator')) change = { type: 'creator', wallet: opt('creator') };
  else if (flag('pause')) change = { type: 'pause' }; else if (flag('resume')) change = { type: 'resume' };
  else if (flag('custody')) change = { type: 'custody', on: true, resetPay: !flag('keep-pay'), reason: opt('reason') || 'the creator left' }; else if (flag('release')) change = { type: 'custody', on: false, reason: opt('reason') || '', ...(flag('pay-ember') ? { payMint: '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6' } : opt('pay-mint') ? { payMint: opt('pay-mint') } : {}) };
  else if (opt('fomo-trader')) change = { type: 'fomoTrader', handle: opt('fomo-trader') };
  else if (opt('fomo-fees')) change = { type: 'fomoFees', holders: opt('fomo-fees').toLowerCase() === 'holders' };
  else { const mode = opt('mode'); if (!mode) { console.log('pass --mode <module>, or --creator / --pause / --resume / --custody / --release / --fomo-trader / --fomo-fees'); process.exit(1); } change = { mode };
    if (mode === 'holders' || mode === 'bounty') { change.holdersBps = Number(opt('holders')) || 10000; change.payInQuote = !flag('sol'); if (opt('pay-mint')) change.payMint = opt('pay-mint'); }
    if (mode === 'dip') change.dipPct = Number(opt('dip')) || 25;
    if (mode === 'split') change.splits = String(opt('splits') || '').split(',').map(s => s.trim()).filter(Boolean).map(s => { const [w, b] = s.split(':'); return { wallet: w, bps: Number(b) || 0 }; });
    if (mode === 'sister') change.sisterMint = opt('sister');
    if (mode === 'vault') { if (opt('vault-caps')) change.vaultCaps = opt('vault-caps'); if (opt('vault-days')) change.vaultDays = Number(opt('vault-days')); }
    if (mode === 'basket') { const B = await import('../solana/basket.mjs'); const cat = B.basketCatalogAll(); const byT = new Map(cat.map(a => [String(a.ticker).toUpperCase(), a.mint])); const byM = new Set(cat.map(a => a.mint)); const unknown = []; change.basketAssets = String(opt('assets') || '').split(',').map(s => s.trim()).filter(Boolean).map(s => { if (byM.has(s)) return s; const m = byT.get(s.toUpperCase()); if (!m) unknown.push(s); return m; }).filter(Boolean); if (unknown.length) { console.log(`not in the basket catalog: ${unknown.join(', ')} (npm run basket:catalog)`); process.exit(1); } } }
  const r = await post('council-set', { change, reason: opt('reason'), dry: !go }); console.log(`${r.ok ? (go ? '✅' : 'DRY RUN ·') : '✗'} ${r.result}${!go && r.ok ? '\nAdd --go to apply it.' : ''}`); process.exit(r.ok ? 0 : 2);
} catch (e) { console.log(`✗ ${String(e?.message || e)}`); process.exit(2); }
