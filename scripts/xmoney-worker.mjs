// 💵 X Money payout worker (ui.119): sends what is due through X Money's own web flow with a browser, since X Money has no API.
// It runs on the operator's machine (a Mac or a small VPS with a browser), never on Render: the X account and its security key live there.
// The page flow is not fixed by X, so the clicks live in a steps file you write once from the real X Money screen (XMONEY_WORKER_STEPS,
// default .data/xmoney-steps.json), see the sample printed by --sample. The worker never guesses a selector.
//   npm run xmoney:worker -- --dry              log in (a persistent profile keeps the session), walk the steps for every due payout, stop before the final step
//   npm run xmoney:worker -- --go               send, read the receipt, book it (npm run xmoney:queue -- sent … under the hood) and post the notice
//   npm run xmoney:worker -- --one <id> --go    a single payout
//   npm run xmoney:worker -- --login            open the profile and wait 5 minutes so you can sign in to X (and enrol the security key) by hand
//   npm run xmoney:worker -- --sample           print a sample steps file
// Env: EMBER_SITE (https://embercurve.fun) + XMONEY_WORKER_KEYPAIR (the secret key of a wallet listed in SOLANA_ADMIN_WALLETS, base58 or a JSON
//      array; it signs the same per-minute admin messages the desk page signs, so the ledger on the server is the one that changes; keep it in
//      the shell env of that machine only, never in a file in this repository). Without it the worker uses the ledger file on this box.
//      XMONEY_WORKER_PROFILE (browser profile dir, default .data/xmoney-profile), XMONEY_WORKER_STEPS, XMONEY_WORKER_MAX (payouts per run, 10),
//      XMONEY_WORKER_MAX_USD (per run, 500). A CDP virtual authenticator is attached when XMONEY_WORKER_VIRTUAL_KEY=1 so a resident passkey
//      can live in the profile; otherwise plug the real security key in and the browser asks for it at the final step.
// Steps: [{ "action": "goto"|"click"|"fill"|"press"|"wait"|"expect"|"receipt", "selector": "…", "value": "…", "final": true }]
//   {handle} and {usd} are replaced in value/selector; "receipt" reads the text (or href, or the page URL when selector is "url") of the
//   confirmation into the ledger; the step with "final": true is the one that sends: --dry stops right before it.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { flag, opt } = parseArgs(process.argv, ['one']);
const root = fileURLToPath(new URL('../', import.meta.url)); const go = flag('go'); const dry = !go;
const SAMPLE = [
  { action: 'goto', value: 'https://x.com/i/money' },
  { action: 'click', selector: 'text=Send' },
  { action: 'fill', selector: 'input[placeholder*="Search"]', value: '@{handle}' },
  { action: 'click', selector: 'text=@{handle}' },
  { action: 'fill', selector: 'input[inputmode="decimal"]', value: '{usd}' },
  { action: 'click', selector: 'text=Continue' },
  { action: 'expect', selector: 'text=@{handle}' },
  { action: 'click', selector: 'text=Send ${usd}', final: true },
  { action: 'wait', value: '3000' },
  { action: 'receipt', selector: 'url' }
];
if (flag('sample')) { console.log(JSON.stringify(SAMPLE, null, 2)); process.exit(0); }
const usd = n => `$${Number(n || 0).toFixed(2)}`;
/** The desk: the server's ledger through signed admin ops when XMONEY_WORKER_KEYPAIR is set, else the ledger file on this box. */
async function openDesk() {
  const secret = String(process.env.XMONEY_WORKER_KEYPAIR || '').trim();
  if (!secret) { const XM = await import('../solana/xmoney.mjs'); return { where: `ledger file on this box (${XM.XMONEY.file})`, due: async () => XM.queue({ status: 'due' }), sending: async id => XM.markSending(id, { by }), sent: async (id, receipt) => { const r = XM.markSent(id, { receipt, by }); return { item: r, notice: XM.noticeText({ handle: r.handle, usd: Number(r.sentUsd ?? r.usd), coins: r.coins || [], receipt: r.receipt }), posted: '' }; } }; }
  const { Keypair } = await import('@solana/web3.js'); const bs58 = (await import('bs58')).default; const nacl = (await import('tweetnacl')).default;
  const kp = Keypair.fromSecretKey(secret.startsWith('[') ? Uint8Array.from(JSON.parse(secret)) : bs58.decode(secret)); const wallet = kp.publicKey.toBase58(); const site = String(process.env.EMBER_SITE || 'https://embercurve.fun').replace(/\/$/, '');
  const op = async (name, body) => { const message = `Ember · admin op · ${name} · - · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey)); const r = await fetch(`${site}/api/solana/admin/op/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet, signature, message, mint: '-', ...body }) }); const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error(j.error || j.result || `HTTP ${r.status}`); return j; };
  return { where: `${site} as ${wallet.slice(0, 6)}…`, due: async () => { const r = await fetch(`${site}/api/solana/admin/xmoney?wallet=${wallet}`); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return (j.due || []).filter(q => q.status === 'due'); }, sending: async id => (await op('xmoney-sending', { id })).item, sent: async (id, receipt) => { const j = await op('xmoney-sent', { id, receipt }); return { item: j.item, notice: j.notice, posted: j.posted || '' }; } };
}
const by = `worker:${process.env.USER || 'operator'}`; const desk = await openDesk(); console.log(`desk: ${desk.where}`);
async function loadPlaywright() {
  const specs = ['playwright']; for (const d of [process.env.PLAYWRIGHT_DIR, join(root, '..', 'pyro', 'e2e')]) if (d && existsSync(join(d, 'node_modules', 'playwright', 'index.mjs'))) specs.push(pathToFileURL(join(d, 'node_modules', 'playwright', 'index.mjs')).href);
  for (const s of specs) { try { return await import(s); } catch {} } return null;
}
const pw = await loadPlaywright(); if (!pw) { console.error('playwright is not installed here (npm i -D playwright, or PLAYWRIGHT_DIR=<project with it>). The worker runs on your machine, not on Render.'); process.exit(1); }
const profile = String(process.env.XMONEY_WORKER_PROFILE || join(root, '.data', 'xmoney-profile')); mkdirSync(profile, { recursive: true });
const stepsFile = String(process.env.XMONEY_WORKER_STEPS || join(root, '.data', 'xmoney-steps.json'));
const ctx = await pw.chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 1200, height: 900 }, args: ['--disable-blink-features=AutomationControlled'] });
const page = ctx.pages()[0] || (await ctx.newPage());
if (process.env.XMONEY_WORKER_VIRTUAL_KEY === '1') { const cdp = await ctx.newCDPSession(page); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } }); console.log('virtual authenticator attached (enrol it once as the X security key with --login)'); }
if (flag('login')) { await page.goto('https://x.com/login'); console.log('sign in to X in the window (and enrol the security key under Settings → Security). The session is kept in', profile); await page.waitForTimeout(5 * 60_000); await ctx.close(); process.exit(0); }
if (!existsSync(stepsFile)) { console.error(`no steps file at ${stepsFile}. Write it from the real X Money screen (npm run xmoney:worker -- --sample prints a starting point) and set XMONEY_WORKER_STEPS.`); await ctx.close(); process.exit(1); }
const steps = JSON.parse(readFileSync(stepsFile, 'utf8')); if (!Array.isArray(steps) || !steps.some(s => s.final)) { console.error('the steps file needs an array with one step marked "final": true (the click that sends)'); await ctx.close(); process.exit(1); }
const max = Number(process.env.XMONEY_WORKER_MAX || 10); const maxUsd = Number(process.env.XMONEY_WORKER_MAX_USD || 500);
let due = await desk.due(); if (opt('one')) due = due.filter(q => q.id === opt('one'));
if (!due.length) { console.log('nothing due'); await ctx.close(); process.exit(0); }
console.log(`${due.length} due · ${dry ? 'DRY: stops before the final step, books nothing' : 'LIVE: sends, books, posts'} · max ${max} payouts / ${usd(maxUsd)} this run`);
const fill = (s, q) => String(s || '').replaceAll('{handle}', q.handle).replaceAll('{usd}', Number(q.usd).toFixed(2));
let n = 0, sum = 0;
for (const q of due) {
  if (n >= max || sum + q.usd > maxUsd) { console.log(`stop: run limit reached (${n} payouts, ${usd(sum)})`); break; }
  console.log(`\n${q.id}: ${usd(q.usd)} → @${q.handle}`); let receipt = '';
  if (!dry) await desk.sending(q.id);
  try {
    for (const s of steps) {
      if (s.final && dry) { console.log('  (dry) would click the final step now:', fill(s.selector, q)); break; }
      const sel = fill(s.selector, q), val = fill(s.value, q);
      if (s.action === 'goto') await page.goto(val, { waitUntil: 'domcontentloaded' });
      else if (s.action === 'click') await page.locator(sel).first().click({ timeout: 20_000 });
      else if (s.action === 'fill') await page.locator(sel).first().fill(val, { timeout: 20_000 });
      else if (s.action === 'press') await page.keyboard.press(val);
      else if (s.action === 'wait') await page.waitForTimeout(Number(val) || 1000);
      else if (s.action === 'expect') await page.locator(sel).first().waitFor({ state: 'visible', timeout: 20_000 });
      else if (s.action === 'receipt') receipt = sel === 'url' ? page.url() : (await page.locator(sel).first().getAttribute('href')) || (await page.locator(sel).first().innerText()).trim();
      else throw new Error(`unknown step action ${s.action}`);
      console.log(`  ${s.action} ${sel || val}${s.final ? '  ← sent' : ''}`);
    }
    if (dry) { console.log('  dry: not booked'); n++; sum += q.usd; continue; }
    if (!receipt) receipt = `worker ${new Date().toISOString()}`;
    const { item: r, notice, posted } = await desk.sent(q.id, receipt); n++; sum += q.usd; console.log(`  booked ${usd(r.sentUsd ?? r.usd)} · receipt ${receipt}`);
    if (posted) console.log(`  notice posted ${posted}`);
    else { try { const P = await import('../solana/xpost.mjs'); if (P.xPostEnabled()) { const t = await P.postTweet(notice); console.log(`  notice posted ${t.id}`); } else console.log(`  X posting off here; the server posts it when EMBER_X_NOTIFY is on, else post by hand:\n${notice}`); } catch (e) { console.log(`  X post failed: ${e?.message || e}\n${notice}`); } }
  } catch (e) {
    console.log(`  FAILED at the flow: ${e?.message || e}`); await page.screenshot({ path: join(profile, `fail-${q.id}.png`) }).catch(() => {});
    if (!dry) { console.log(`  left as "sending": check X Money by hand, then  npm run xmoney:queue -- sent ${q.id} --receipt … --go   or  returned ${q.id} --go`); break; }
  }
}
console.log(`\n${n} payout(s) ${dry ? 'walked' : 'sent'} · ${usd(sum)}`); await ctx.close();
