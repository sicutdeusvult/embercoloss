// Writes tests/fixtures/emberwallet-frozen.json: the scan's state file as the release that froze leaves it (tests/emberwallet-scan.test.mjs starts
// from it). It has to be run from a checkout of that release, commit 5cf0b34 or any tree whose solana/emberwallet.mjs still has `walkForward`:
// that release's own scan reads a small fake chain, a node then answers "Signature not found" for the cursor and nothing for the head, and
// ordinary passes follow while four more transactions land. Nothing in the file is written by hand. On a tree with the fix it refuses to write.
//   git worktree add /tmp/ember-frozen 5cf0b34 && ln -s "$PWD/node_modules" /tmp/ember-frozen/node_modules
//   (cd /tmp/ember-frozen && node "$OLDPWD/tests/fixtures/make-emberwallet-frozen.mjs" "$OLDPWD/tests/fixtures/emberwallet-frozen.json")
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const outFile = process.argv[2]; if (!outFile) { console.error('give the path of the fixture to write'); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ew-fixture-')); process.env.EMBER_WALLET_FILE = path.join(dir, 'ew.json'); process.env.SOLANA_LAUNCHES_FILE = path.join(dir, 'launches.json'); process.env.SOLANA_RPC_URL ||= 'https://x.invalid';
for (const k of ['EMBER_WALLET_SINCE', 'EMBER_MINT', 'EMBER_WALLET_AUDIT_WALLET', 'EMBER_WALLET_RPC_URLS', 'EMBER_WALLET_FALLBACK_URL']) delete process.env[k]; process.env.EMBER_WALLET_SWEEP_HOURS = '24';
const EWm = await import(pathToFileURL(path.join(process.cwd(), 'solana/emberwallet.mjs')).href);
const E = EWm.EW.mint, W = EWm.EW.wallet, SINCE = EWm.EW.since; const ATA = 'US517G5965aydkZ46HS38QLi7UQiSojurfbQfKCELFx'; /* thirty-two bytes of seven: the account the fixture's cursor is filed under, nobody's */
const hist = []; let t = SINCE + 86400; const put = signature => { t += 60; hist.unshift({ signature, blockTime: t, err: null }); }; const land = (k, tag) => { for (let i = 0; i < k; i++) put(`${tag}${i}`); };
for (let i = 1; i <= 60; i++) put(`s${i}`);
const tx = sig => ({ blockTime: hist.find(h => h.signature === sig).blockTime, transaction: { message: { accountKeys: [{ pubkey: W }, { pubkey: ATA }], instructions: [{ program: 'spl-token', parsed: { type: 'burnChecked', info: { account: ATA, mint: E, tokenAmount: { uiAmount: 1, decimals: 6 } } } }] } }, meta: { err: null, fee: 5000, preBalances: [1e9, 0], postBalances: [1e9 - 5000, 0], preTokenBalances: [{ accountIndex: 1, mint: E, owner: W, uiTokenAmount: { uiAmount: 10, decimals: 6 } }], postTokenBalances: [{ accountIndex: 1, mint: E, owner: W, uiTokenAmount: { uiAmount: 9, decimals: 6 } }], innerInstructions: [] } });
const k = { lostUntil: false, emptyHead: false };
const conn = { async getSignaturesForAddress(_pk, { until, before, limit = 1000 } = {}) { if (until && k.lostUntil) { k.lostUntil = false; throw new Error(`Signature not found: ${until}`); } if (limit === 1 && k.emptyHead) { k.emptyHead = false; return []; } let rows = hist; if (before) { const i = rows.findIndex(r => r.signature === before); rows = i >= 0 ? rows.slice(i + 1) : []; } if (until) { const i = rows.findIndex(r => r.signature === until); if (i >= 0) rows = rows.slice(0, i); } return rows.slice(0, limit); },
  async getParsedTransactions(sigs) { return sigs.map(tx); }, async getParsedTransaction(sig) { return tx(sig); }, async getTokenAccountBalance() { return { value: { uiAmount: 136215.607277 } }; } };
const deps = { pool: conn, lanes: [{ url: 'https://scan', host: 'scan', conn, lim: EWm.makeLimiter(1e6) }], accounts: [ATA], fallback: null };
const disk = () => JSON.parse(fs.readFileSync(process.env.EMBER_WALLET_FILE, 'utf8')); const say = (label, s) => console.log(`${label.padEnd(64)} on chain ${String(hist.length).padStart(3)} · on record ${String(s.txs).padStart(3)} · cursor.newest ${JSON.stringify(disk().cursor[ATA].newest)} · lastError ${JSON.stringify(s.lastError)}`);
let s = await EWm.refreshEmberWallet({ full: true, deps }); say('1. the first run reads the whole history', s);
land(3, 'a'); s = await EWm.refreshEmberWallet({ deps }); say('2. three more land, an ordinary pass', s);
land(2, 'b'); k.lostUntil = true; k.emptyHead = true; s = await EWm.refreshEmberWallet({ deps }); say('3. the node does not know the cursor, then lists nothing for the head', s);
for (let i = 0; i < 4; i++) { put(`c${i}`); s = await EWm.refreshEmberWallet({ deps }); say(`4.${i + 1} one more lands, an ordinary pass`, s); }
if (!(s.txs === 65 && hist.length === 69 && disk().cursor[ATA].newest === '' && s.lastError === '' && s.unread === 0)) { console.error('this checkout does not freeze: not writing a fixture'); process.exit(1); }
fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.copyFileSync(process.env.EMBER_WALLET_FILE, outFile); console.log(`\nwrote ${outFile} (${fs.statSync(outFile).size} bytes): 69 transactions on chain, 65 on record, every pass a success`);
fs.rmSync(dir, { recursive: true, force: true }); process.exit(0);
