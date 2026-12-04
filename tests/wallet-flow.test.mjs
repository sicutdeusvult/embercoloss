/** The wallet picker's decisions (src/solana/walletFlow.ts): what is listed where, when the button connects, and when it lets go. Pure, no browser. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { connectError, insideWalletApp, listWallets, MWA_NAME, pendingAction, phoneOutsideWallet, rowHint } from '../src/solana/walletFlow.ts';

const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
const IN_PHANTOM = IPHONE + ' Phantom/24.20.0';
const rows = (...xs) => xs.map(([name, readyState]) => ({ name, readyState }));

test('desktop: installed wallets first, Solflare web wallet offered, missing ones offered for download, no deep links', () => {
  const l = listWallets(rows(['Solflare', 'Loadable'], ['Phantom', 'Installed'], ['Backpack', 'Installed']), DESKTOP);
  assert.deepEqual(l.rows.map(r => [r.name, r.kind]), [['Phantom', 'installed'], ['Backpack', 'installed'], ['Solflare', 'web']]);
  assert.equal(l.deepLinks, false); assert.deepEqual(l.missing.map(m => m.name), ['Solflare'], 'the web wallet is not the extension: still offered for download');
});
test('desktop with nothing installed: the web wallet is listed, every known wallet is offered', () => {
  const l = listWallets(rows(['Solflare', 'Loadable']), DESKTOP); assert.deepEqual(l.rows.map(r => r.kind), ['web']); assert.deepEqual(l.missing.map(m => m.name), ['Phantom', 'Backpack', 'Solflare']);
});
test('iPhone Safari: the web wallet is hidden (a dead end there), the deep links show, nothing is offered for download', () => {
  const l = listWallets(rows(['Solflare', 'Loadable']), IPHONE); assert.deepEqual(l.rows, []); assert.equal(l.deepLinks, true); assert.deepEqual(l.missing, []);
  assert.equal(phoneOutsideWallet(IPHONE), true); assert.equal(insideWalletApp(IPHONE), false);
});
test('inside Phantom\'s in-app browser: the injected wallet is listed and there are no deep links', () => {
  const l = listWallets(rows(['Phantom', 'Installed'], ['Solflare', 'Loadable']), IN_PHANTOM); assert.deepEqual(l.rows.map(r => [r.name, r.kind]), [['Phantom', 'installed']]); assert.equal(l.deepLinks, false); assert.equal(phoneOutsideWallet(IN_PHANTOM), false);
});
test('Android Chrome: the phone\'s wallet chooser (Mobile Wallet Adapter) is listed as such, the web wallet is not, deep links show while nothing is installed', () => {
  const l = listWallets(rows([MWA_NAME, 'Loadable'], ['Solflare', 'Loadable']), ANDROID); assert.deepEqual(l.rows.map(r => [r.name, r.kind]), [[MWA_NAME, 'phone']]); assert.equal(l.deepLinks, true);
  assert.equal(rowHint('phone'), 'Wallet app on this phone'); assert.equal(rowHint('web'), 'Opens the web wallet'); assert.equal(rowHint('installed'), 'Detected');
  const inApp = listWallets(rows(['Phantom', 'Installed'], [MWA_NAME, 'Loadable']), ANDROID + ' Phantom/24.20.0'); assert.equal(inApp.deepLinks, false); assert.deepEqual(inApp.rows.map(r => r.name), ['Phantom', MWA_NAME]);
});
test('a wallet that is not detected or unsupported is never listed', () => {
  const l = listWallets(rows(['Ledger', 'NotDetected'], ['Old', 'Unsupported'], ['Phantom', 'Installed']), DESKTOP); assert.deepEqual(l.rows.map(r => r.name), ['Phantom']);
});

const T = 1_000_000;
test('a pick waits for the provider to apply the selection, then connects exactly once', () => {
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: null, connecting: false, connected: false, now: T + 100 }), 'wait', 'the selection takes a render');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Phantom', connecting: false, connected: false, now: T + 200 }), 'connect');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Phantom', connecting: true, connected: false, now: T + 900 }), 'wait', 'a connection in flight (ours or the provider\'s auto-connect) is left alone');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Phantom', connecting: false, connected: true, now: T + 1200 }), 'done');
});
test('the provider dropping the selection (a failed silent connect, a cancel in the wallet) releases the button instead of leaving it stuck', () => {
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: null, connecting: false, connected: false, now: T + 1400 }), 'wait');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: null, connecting: false, connected: false, now: T + 1600 }), 'dropped');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Solflare', connecting: true, connected: false, now: T + 5000 }), 'dropped', 'another wallet took the selection');
});
test('a wallet that never answers times out with a message rather than a spinner forever (ui.300: two minutes, Phantom\'s first-time prompts take longer than the old 25 s)', () => {
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Phantom', connecting: true, connected: false, now: T + 24_000 }), 'wait');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Phantom', connecting: true, connected: false, now: T + 26_000 }), 'wait', 'twenty-six seconds is still waiting');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Phantom', connecting: true, connected: false, now: T + 119_000 }), 'wait');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Phantom', connecting: true, connected: false, now: T + 121_000 }), 'timeout');
  assert.equal(pendingAction({ pending: 'Phantom', since: T, selected: 'Phantom', connecting: false, connected: true, now: T + 121_000 }), 'done', 'a late approval still lands: done beats timeout');
  assert.equal(pendingAction({ pending: null, since: T, selected: 'Phantom', connecting: true, connected: false, now: T + 99_000 }), 'wait', 'nothing pending: nothing to do');
});
test('errors in plain words: a cancel, a missing wallet, a request already open, and Phantom\'s domain block with the way through', () => {
  assert.equal(connectError(new Error('User rejected the request.')), 'You cancelled in the wallet.');
  assert.equal(connectError(new Error('WalletNotReadyError: not ready')), 'That wallet is not installed in this browser.');
  assert.match(connectError(new Error('Request blocked: this dApp could be malicious')), /Proceed anyway.*Solflare or Backpack/);
  assert.match(connectError(new Error('A request is already pending')), /still showing an earlier request/);
  assert.equal(connectError(''), 'Connection was cancelled.'); assert.equal(connectError(new Error('x'.repeat(300))).length, 140);
});
