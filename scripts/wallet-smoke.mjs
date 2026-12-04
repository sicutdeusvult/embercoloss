#!/usr/bin/env node
// Wallet smoke: a real browser (Playwright Chromium) against the demo server, with a mock Wallet Standard wallet injected the way
// Phantom, Backpack, Solflare and the rest register themselves. It walks the connection surface visitors complain about:
// detection (before and after page load), connect, the session surviving a reload, disconnect from our side and from the
// wallet's side, reconnecting afterwards, a cancelled connect releasing the button, a wallet that never answers, and the
// phone cases (iPhone Safari with no wallet, inside a wallet's in-app browser, Android's wallet chooser).
//
//   npm run wallet:smoke              (needs `npm run build` first, and playwright: `npm i -D playwright` or PLAYWRIGHT_DIR=<a project that has it>)
//   node scripts/wallet-smoke.mjs --if-available   (skips, exit 0, when playwright or Chromium is not there: the check gate on a box without a browser)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

const root = fileURLToPath(new URL('../', import.meta.url)); const ifAvailable = process.argv.includes('--if-available'); const quick = process.argv.includes('--quick');
async function loadPlaywright() {
  const specs = ['playwright']; for (const d of [process.env.PLAYWRIGHT_DIR, join(root, '..', 'pyro', 'e2e')]) if (d && existsSync(join(d, 'node_modules', 'playwright', 'index.mjs'))) specs.push(pathToFileURL(join(d, 'node_modules', 'playwright', 'index.mjs')).href);
  for (const s of specs) { try { return await import(s); } catch {} } return null;
}
const pw = await loadPlaywright();
if (!pw) { const msg = 'wallet smoke: playwright is not installed (npm i -D playwright, or PLAYWRIGHT_DIR=<project with it>)'; if (ifAvailable) { console.log(`SKIP ${msg}`); process.exit(0); } console.error(msg); process.exit(1); }
if (!existsSync(join(root, 'dist', 'index.html'))) { const msg = 'wallet smoke: dist/ is missing, run `npm run build` first'; if (ifAvailable) { console.log(`SKIP ${msg}`); process.exit(0); } console.error(msg); process.exit(1); }
{ const { statSync, readdirSync } = await import('node:fs'); const newest = dir => readdirSync(dir, { withFileTypes: true, recursive: true }).filter(e => e.isFile()).reduce((m, e) => Math.max(m, statSync(join(e.parentPath || e.path, e.name)).mtimeMs), 0); const src = Math.max(newest(join(root, 'src')), statSync(join(root, 'index.html')).mtimeMs); const built = statSync(join(root, 'dist', 'index.html')).mtimeMs; if (src > built) console.log('NOTE wallet smoke: src/ is newer than dist/ (run `npm run build` first); the checks below run against the OLD build'); }
const exe = process.env.PLAYWRIGHT_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
let browser; try { browser = await pw.chromium.launch(exe ? { executablePath: exe } : {}).catch(() => pw.chromium.launch()); } catch (e) { const msg = `wallet smoke: Chromium could not start (${String(e?.message || e).split('\n')[0].slice(0, 120)})`; if (ifAvailable) { console.log(`SKIP ${msg}`); process.exit(0); } console.error(msg); process.exit(1); }

// ---------------------------------------------------------------- the demo server
const port = await new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`; const data = mkdtempSync(join(tmpdir(), 'ember-wallet-smoke-'));
const env = { ...process.env, EMBER_NO_ENV_FILE: '1', SOLANA_DEMO: '1', SOLANA_DEMO_FALLBACK: '0', SOLANA_READ_ONLY: '1', SOLANA_KEEPER_ENABLED: '0', SOLANA_PLATFORM_KEYPAIR: '', SOLANA_PLATFORM_PUBKEY: '', SOLANA_RPC_URL: '', SOLANA_RPC_URLS: '', SOLANA_RPC_WS_URL: '', EMERGENCY_FEES_ENABLED: '0', EMERGENCY_FEES_AUTO_EXECUTE: '0', EMERGENCY_FEES_DIR: join(data, 'emergency'), DATA_DIR: data, IMAGE_DIR: join(data, 'images'), SOLANA_LAUNCHES_FILE: join(data, 'launches.json'), SOLANA_FORUM_DIR: join(data, 'forum'), PINATA_JWT: '', PUBLIC_BASE_URL: '', HOST: '127.0.0.1', PORT: String(port), WALLET_NOTICE: 'Heads-up: a test notice for the wallet modal <b>plain</b>' };
let child = null; const logs = [];
async function start() { child = spawn(process.execPath, ['server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] }); child.stdout.on('data', d => logs.push(String(d))); child.stderr.on('data', d => logs.push(String(d))); for (let i = 0; i < 150; i++) { try { const r = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); } throw new Error(`server did not start\n${logs.join('')}`); }
async function stop() { if (!child) return; const c = child; child = null; await new Promise(r => { c.once('exit', r); c.kill('SIGTERM'); setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 8000).unref(); }); }

// ---------------------------------------------------------------- the mock wallet (runs inside the page)
const KP = nacl.sign.keyPair(); const PUBKEY = Array.from(KP.publicKey); const ADDRESS = bs58.encode(KP.publicKey); const SHORT = `${ADDRESS.slice(0, 4)}…${ADDRESS.slice(-4)}`;
const ICON = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#7c5cff"/></svg>').toString('base64');
/** Registers a Wallet Standard wallet named `cfg.name` after `cfg.delayMs`. Its behaviour is steered through localStorage flags so a test can flip them between clicks. */
function mockWalletScript(cfg) {
  return `(() => {
    const cfg = ${JSON.stringify(cfg)}; const flag = k => localStorage.getItem('__mock_' + k) === '1'; const calls = JSON.parse(localStorage.getItem('__mock_calls') || '[]'); const note = (...a) => { calls.push(a); localStorage.setItem('__mock_calls', JSON.stringify(calls)); };
    const chains = ['solana:mainnet', 'solana:devnet']; const listeners = new Set();
    const account = { address: cfg.address, publicKey: Uint8Array.from(cfg.publicKey), chains, features: ['solana:signMessage', 'solana:signTransaction', 'solana:signAndSendTransaction'], label: cfg.name, icon: cfg.icon };
    const wallet = { version: '1.0.0', name: cfg.name, icon: cfg.icon, chains, accounts: [], features: {
      'standard:connect': { version: '1.0.0', connect: async (input) => { note('connect', Boolean(input && input.silent)); if (input && input.silent && !flag('trusted')) throw new Error('not trusted'); if (flag('reject')) throw new Error('User rejected the request.'); if (flag('hang')) await new Promise(() => {}); localStorage.setItem('__mock_trusted', '1'); wallet.accounts = [account]; emit(); return { accounts: wallet.accounts }; } },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => { note('disconnect'); if (flag('disconnectFails')) throw new Error('the wallet did not answer'); wallet.accounts = []; localStorage.removeItem('__mock_trusted'); emit(); } },
      'standard:events': { version: '1.0.0', on: (event, listener) => { listeners.add(listener); return () => listeners.delete(listener); } },
      'solana:signMessage': { version: '1.0.0', signMessage: async (...inputs) => { note('signMessage'); return inputs.map(i => ({ signedMessage: i.message, signature: new Uint8Array(64) })); } },
      'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signTransaction: async (...inputs) => { note('signTransaction'); return inputs.map(i => ({ signedTransaction: i.transaction })); } },
      'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signAndSendTransaction: async (...inputs) => { note('signAndSendTransaction'); return inputs.map(() => ({ signature: new Uint8Array(64) })); } },
    } };
    function emit() { for (const l of listeners) l({ accounts: wallet.accounts }); }
    window.__mockWalletSide = { disconnect() { wallet.accounts = []; localStorage.removeItem('__mock_trusted'); emit(); } };
    const register = api => { try { api.register(wallet); } catch {} };
    const go = () => { window.addEventListener('wallet-standard:app-ready', e => register(e.detail)); window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register })); };
    if (cfg.delayMs) setTimeout(go, cfg.delayMs); else go();
  })();`;
}
const UA = {
  desktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36',
};
let n = 0; const pass = s => { n++; console.log(`PASS ${s}`); };
async function ctx({ ua = UA.desktop, mock = { name: 'Mock Wallet' }, mobile = false } = {}) {
  const c = await browser.newContext({ userAgent: ua, viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile });
  if (mock) await c.addInitScript(mockWalletScript({ address: ADDRESS, publicKey: PUBKEY, icon: ICON, delayMs: 0, ...mock }));
  const page = await c.newPage(); page.on('pageerror', e => logs.push(`[pageerror] ${e.message}\n`)); return { c, page };
}
const idle = page => page.locator('[data-wallet="idle"]:visible').first(); const connectedBtn = page => page.locator('[data-wallet="connected"]:visible').first();
const row = (page, name) => page.locator(`[data-wallet-row="${name}"]`); const errBox = page => page.locator('[data-wallet-error]');
const calls = page => page.evaluate(() => JSON.parse(localStorage.getItem('__mock_calls') || '[]')); const setFlag = (page, k, v) => page.evaluate(([k, v]) => { if (v) localStorage.setItem('__mock_' + k, '1'); else localStorage.removeItem('__mock_' + k); }, [k, v]);
const walletName = page => page.evaluate(() => localStorage.getItem('walletName'));
async function openModal(page) { await idle(page).click(); await page.locator('.wmodal').waitFor({ state: 'visible', timeout: 5000 }); }

try {
  await start();
  // 1. desktop: the mock is listed as detected, a click connects, the button shows the address, the session is remembered
  { const { c, page } = await ctx(); await page.goto(base + '/markets', { waitUntil: 'load' });
    await openModal(page); await row(page, 'Mock Wallet').waitFor({ timeout: 5000 }); assert.match(await row(page, 'Mock Wallet').innerText(), /Detected/); assert.equal(await row(page, 'Solflare').count(), 1, 'the Solflare web wallet is offered on desktop'); assert.match(await row(page, 'Solflare').innerText(), /Opens the web wallet/); assert.equal(await page.locator('[data-wallet-notice]').innerText(), 'Heads-up: a test notice for the wallet modal <b>plain</b>', 'WALLET_NOTICE reaches the modal as plain text');
    await row(page, 'Mock Wallet').click(); await connectedBtn(page).waitFor({ timeout: 8000 }); assert.equal(await connectedBtn(page).innerText(), SHORT); assert.equal(await page.locator('.wmodal').count(), 0, 'the modal closes on connect'); assert.equal(await walletName(page), JSON.stringify('Mock Wallet'));
    const cs = await calls(page); assert.equal(cs.filter(x => x[0] === 'connect').length, 1, `connected exactly once (${JSON.stringify(cs)})`); assert.equal(cs[0][1], false, 'a click is a real connect, not a silent one'); pass('desktop: detected, connected on one click, exactly one connect request, session remembered');
    // 2. a reload keeps the session without a prompt (silent auto-connect to a wallet that trusts the site)
    await page.reload({ waitUntil: 'load' }); await connectedBtn(page).waitFor({ timeout: 8000 }); const cs2 = await calls(page); assert.deepEqual(cs2.at(-1), ['connect', true], 'the reload connected silently'); assert.equal(await page.locator('.wmodal').count(), 0); pass('reload: the session comes back silently, no prompt');
    // 3. disconnect from our side: the wallet is told, the selection is forgotten, no auto-reconnect on the next load
    await connectedBtn(page).click(); await idle(page).waitFor({ timeout: 5000 }); assert.equal(await walletName(page), null, 'the selection is forgotten'); assert.ok((await calls(page)).some(x => x[0] === 'disconnect'), 'the wallet was told');
    await page.reload({ waitUntil: 'load' }); await idle(page).waitFor({ timeout: 5000 }); assert.equal(await page.locator('[data-wallet="connected"]').count(), 0, 'no reconnect after a disconnect'); pass('disconnect: forgotten here and in the wallet, and a reload stays disconnected');
    // 4. reconnect after a disconnect
    await openModal(page); await row(page, 'Mock Wallet').click(); await connectedBtn(page).waitFor({ timeout: 8000 }); pass('reconnect after a disconnect works on the first click');
    // 5. the wallet ends the session on its side (account switched away, session revoked): the page follows within a moment
    await page.evaluate(() => window.__mockWalletSide.disconnect()); await idle(page).waitFor({ timeout: 5000 }); pass('a disconnect from the wallet\'s side shows on the page at once');
    // 6. a cancelled connect shows why and releases the button; the next click connects
    await setFlag(page, 'reject', true); await openModal(page); await row(page, 'Mock Wallet').click(); await errBox(page).waitFor({ timeout: 8000 }); assert.equal(await errBox(page).innerText(), 'You cancelled in the wallet.'); await page.waitForFunction(() => { const b = document.querySelector('[data-wallet-row="Mock Wallet"]'); return b && !b.disabled; }, null, { timeout: 5000 });
    await setFlag(page, 'reject', false); await row(page, 'Mock Wallet').click(); await connectedBtn(page).waitFor({ timeout: 8000 }); pass('a cancel in the wallet says so, releases the button, and the next click connects');
    // 7. the wallet refuses to disconnect: the page forgets the session anyway and says so
    await setFlag(page, 'disconnectFails', true); await connectedBtn(page).click(); await idle(page).waitFor({ timeout: 8000 }); assert.equal(await walletName(page), null); await setFlag(page, 'disconnectFails', false); pass('a wallet that fails to disconnect is still forgotten by the page (no stuck "connected")');
    await c.close(); }
  // 8. a wallet that registers after the page loaded (an extension injecting late) appears in an open modal
  { const { c, page } = await ctx({ mock: { name: 'Late Wallet', delayMs: 1500 } }); await page.goto(base + '/markets', { waitUntil: 'domcontentloaded' }); await openModal(page);
    await row(page, 'Late Wallet').waitFor({ timeout: 6000 }); assert.match(await row(page, 'Late Wallet').innerText(), /Detected/); await row(page, 'Late Wallet').click(); await connectedBtn(page).waitFor({ timeout: 8000 }); pass('a wallet registering after page load shows up in the open modal and connects'); await c.close(); }
  // 9. iPhone Safari with no wallet: deep links into the wallet apps, no dead "web wallet" row
  { const { c, page } = await ctx({ ua: UA.iphone, mock: null, mobile: true }); await page.goto(base + '/markets', { waitUntil: 'load' }); await openModal(page);
    await page.locator('[data-wallet-deeplinks]').waitFor({ timeout: 5000 }); assert.equal(await row(page, 'Solflare').count(), 0, 'the Solflare web wallet is not offered on a phone'); const hrefs = await page.locator('[data-wallet-deeplinks] a').evaluateAll(as => as.map(a => a.getAttribute('href'))); assert.equal(hrefs.length, 3); assert.ok(hrefs[0].startsWith('https://phantom.app/ul/browse/'), hrefs[0]); assert.ok(hrefs[0].includes(encodeURIComponent(base + '/markets')), 'the deep link carries this page'); pass('iPhone Safari: "open in Phantom / Backpack / Solflare" deep links, no web-wallet dead end'); await c.close(); }
  // 10. inside Phantom's in-app browser on a phone: the injected wallet is listed, no deep links
  { const { c, page } = await ctx({ ua: UA.iphone + ' Phantom/24.20.0', mock: { name: 'Phantom' }, mobile: true }); await page.goto(base + '/markets', { waitUntil: 'load' }); await openModal(page);
    await row(page, 'Phantom').waitFor({ timeout: 5000 }); assert.equal(await page.locator('[data-wallet-deeplinks]').count(), 0); assert.equal(await row(page, 'Solflare').count(), 0); await row(page, 'Phantom').click(); await connectedBtn(page).waitFor({ timeout: 8000 }); pass('inside a wallet\'s in-app browser: the wallet is listed alone and connects'); await c.close(); }
  // 11. Android Chrome with no extension: the phone's wallet chooser is offered under a plain name, plus the deep links
  { const { c, page } = await ctx({ ua: UA.android, mock: null, mobile: true }); await page.goto(base + '/markets', { waitUntil: 'load' }); await openModal(page);
    await page.locator('[data-wallet-deeplinks]').waitFor({ timeout: 5000 }); const mwa = row(page, 'Mobile Wallet Adapter'); if (await mwa.count()) { assert.match(await mwa.innerText(), /Wallet app on this phone/); pass('Android: the wallet chooser is listed as "Wallet app on this phone"'); } else pass('Android: deep links shown (no wallet chooser registered in this build)'); assert.equal(await row(page, 'Solflare').count(), 0); await c.close(); }
  // 12. a wallet that never answers: the button comes back with a message instead of spinning forever
  if (!quick) { const { c, page } = await ctx(); await page.goto(base + '/markets', { waitUntil: 'load' }); await setFlag(page, 'hang', true); await openModal(page); await row(page, 'Mock Wallet').click();
    await errBox(page).waitFor({ timeout: 125_000 }); assert.match(await errBox(page).innerText(), /has not answered yet/); await page.waitForFunction(() => { const b = document.querySelector('[data-wallet-row="Mock Wallet"]'); return b && !b.disabled; }, null, { timeout: 5000 }); pass('a wallet that never answers releases the button after the timeout, with a message'); await c.close(); }
  const errs = logs.filter(l => l.startsWith('[pageerror]')); assert.deepEqual(errs, [], `page errors:\n${errs.join('')}`);
  console.log(`\n${n} wallet checks passed in a real browser against the demo server.`);
} catch (e) { console.error(`\nFAIL after ${n} checks: ${e?.stack || e}\n--- server log tail ---\n${logs.slice(-30).join('')}`); process.exitCode = 1; }
finally { await browser.close().catch(() => {}); await stop(); rmSync(data, { recursive: true, force: true }); }
