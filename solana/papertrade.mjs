// 🏭 ui.260 · Papertrade (papertrade.xyz) client: synthetic BTC/ETH perps on HyperEVM, priced at Hyperliquid's BBO, up to 1000x. Every write
// is an EIP-712 intent signed locally and POSTed to the relayer (`/intents`); reads are public. No API key, no builder code; the relayer pays gas.
// Session keys (30 days) may open and close only; withdrawals and the $PAPER actions are signed by the main key.
//
// Everything in here follows the protocol as it runs on mainnet, cross-checked against three sources that agree with each other and with the
// chain: the community SDK's protocol reference (nirholas/papertrade-sdk, docs/PROTOCOL.md, every number verified against live data), two
// Close intents decoded from HyperEVM tx 0xde30ba04...f1d9 (they recover to the trader's registered session key under the domain below, and
// their intent ids match the relayer's: both are pinned in scripts/test-modules.mjs), and the PaperStaking DOMAIN_SEPARATOR the contract
// reports on chain. The exchange domain name really is the literal string "String". PAPER_TYPES_FILE still exists as an escape hatch (a JSON
// `{ domains, types, actions, reads }` merged over the tables) but nothing here is a guess any more, except the leaderboard-name message,
// which the venue does not document: see `nameMessage` and PAPER_NAME_MESSAGE.
import { parseSignature, hashTypedData, hashDomain, keccak256, concat, toBytes, recoverAddress, encodeFunctionData, createPublicClient, http } from 'viem';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const env = k => String(process.env[k] || '').trim();
const lc = s => String(s || '').toLowerCase();
export const CONTRACTS = {
  exchange: '0x6cd5661646289FB6E65EA5C032310fDEd797D0a2',
  batchExecutor: '0x233Ff29b239abc1D7748605dA9b205C3e008626E',
  depositProxyFactory: '0x1629b7D46bef6E13FF754174FC9F32dEa309b38F',
  coreDepositWallet: '0x6b9e773128f453f5c2c60935ee2de2cbc5390a24',   // Circle's HyperEVM → HyperCore USDC bridge (depositFor)
  paperToken: '0xe40f17915DAa230324030003A197cdAEf2261C0e',
  paperStaking: '0xAAd6c7b0CC3014FC80FfEDAe0Ed7Ce5967b0F016',
  usdc: '0xb88339CB7199b77E23DB6E890353E22632Ba630f',
  timelock: '0xB915Fa41e824D6aA31BB833Ee81220C0F2c8EA0F',
  multisig: '0x696292762fD5AC3677a45EdBe54EAECE4194d1F6',
};
/** Circle CCTP v2, the way into HyperCore: a burn whose mint recipient is Circle's CctpForwarder on HyperEVM, with a 56-byte `cctp-forward` hook
 *  naming the HyperCore recipient and the dex (spot = 0xffffffff). The forwarder credits the recipient on HyperCore spot; nothing to sign on EVM. */
export const CCTP = { hyperEvmDomain: 19, solanaDomain: 5, forwarder: '0xb21D281DEdb17AE5B501F6AA8256fe38C4e45757', tokenMessengerV2: '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d', spotDex: 4294967295, perpDex: 0, fastFinality: 1000 };
export const PT = {
  relayer: env('PAPER_RELAYER_URL') || 'https://exchange.papertrade.xyz',
  app: 'https://exchange.papertrade.xyz',
  explorer: 'https://hyperevmscan.io',
  rpc: env('HYPEREVM_RPC_URL') || 'https://rpc.hyperliquid.xyz/evm',
  rpcFallbacks: ['https://rpc.hypurrscan.io'],
  chainId: 999,
  hlInfo: 'https://api.hyperliquid.xyz/info', hlExchange: 'https://api.hyperliquid.xyz/exchange',
  usdcCoreSystemAddress: '0x2000000000000000000000000000000000000000',  // HyperCore → HyperEVM for USDC (the relayer's onward leg uses it)
  wad: 18, usdcDecimals: 6,
  minMarginUsd: 10, minNotionalUsd: 10_000, minDepositUsd: 10, minWithdrawUsd: 10, activationUsd: 1, gasAllowanceUsd: 0.1, sessionKeyDays: 30, intentTtlS: 3600, closeBatch: 12,
  markets: { BTC: 0, ETH: 1 }, priceScale: { BTC: 10, ETH: 100 },
  paceMs: 200, timeoutMs: 35_000,
};
export const DOMAINS = {
  exchange: { name: 'String', version: '1', chainId: PT.chainId, verifyingContract: CONTRACTS.exchange },
  staking: { name: 'PaperStaking', version: '1', chainId: PT.chainId, verifyingContract: CONTRACTS.paperStaking },
  cancel: { name: 'PaperTrade Intent Cancel', version: '2', chainId: PT.chainId, verifyingContract: CONTRACTS.exchange },
};
/** The EIP-712 primary types, verbatim. */
export const TYPES = {
  RegisterSessionKey: [['user', 'address'], ['key', 'address'], ['expiry', 'uint64'], ['feeAddress', 'address'], ['nonce', 'uint256'], ['deadline', 'uint64']],
  OpenPosition: [['user', 'address'], ['instrumentId', 'uint32'], ['isLong', 'bool'], ['size', 'uint128'], ['leverage', 'uint32'], ['useDebt', 'bool'], ['nonce', 'uint256'], ['deadline', 'uint64']],
  Close: [['user', 'address'], ['positionIds', 'uint256[]'], ['nonce', 'uint256'], ['deadline', 'uint64']],
  WithdrawToCore: [['user', 'address'], ['amount', 'uint256'], ['nonce', 'uint256'], ['deadline', 'uint64']],
  Stake: [['user', 'address'], ['amount', 'uint256'], ['nonce', 'uint256'], ['deadline', 'uint64']],
  Unstake: [['user', 'address'], ['amount', 'uint256'], ['nonce', 'uint256'], ['deadline', 'uint64']],
  Claim: [['user', 'address'], ['nonce', 'uint256'], ['deadline', 'uint64']],
  Distribute: [['user', 'address'], ['nonce', 'uint256'], ['deadline', 'uint64']],
  CancelIntent: [['user', 'address'], ['intentId', 'bytes32'], ['deadline', 'uint256']],
};
/** The relayer's actions: which type, which domain, which key signs, which nonce lane. `paperDistribute` exists but only the venue's keeper may send it. */
export const ACTIONS = {
  registerSessionKey: { type: 'RegisterSessionKey', domain: 'exchange', signer: 'main', lane: 'session' },
  openPosition: { type: 'OpenPosition', domain: 'exchange', signer: 'session', lane: 'session' },
  closePositions: { type: 'Close', domain: 'exchange', signer: 'session', lane: 'session' },
  withdrawToCore: { type: 'WithdrawToCore', domain: 'exchange', signer: 'main', lane: 'session' },
  paperStake: { type: 'Stake', domain: 'staking', signer: 'main', lane: 'paper' },
  paperUnstake: { type: 'Unstake', domain: 'staking', signer: 'main', lane: 'paper' },
  paperClaim: { type: 'Claim', domain: 'staking', signer: 'main', lane: 'paper' },
  cancel: { type: 'CancelIntent', domain: 'cancel', signer: 'intent', lane: 'session' },
};
/** Public reads (paths relative to the relayer; `{addr}` is the account, lowercase). Query strings must be canonical (sorted, each key once). */
export const READS = {
  ready: '/query/ready', health: '/relayer/health', trading: '/state/trading', summary: '/query/protocol/summary', recent: '/query/protocol/trades/recent',
  placement: '/state/leaderboard/accounts/{addr}', leaderboard: '/state/leaderboard/accounts', funding: '/query/accounts/{addr}/funding',
  trades: '/query/accounts/{addr}/trades', cashflows: '/query/accounts/{addr}/cashflows', staking: '/query/accounts/{addr}/staking', badges: '/query/accounts/{addr}/leaderboard-badges',
  live: '/state/user/live', intents: '/intents', depositCheck: '/funding/deposits/check', name: '/query/leaderboard/name', nameOf: '/query/leaderboard/name/{addr}',
};
/** PAPER_TYPES_FILE: a JSON `{ domains?, types?, actions?, reads? }` merged over the tables above. The escape hatch, not the plan. */
export function loadOverrides(file = env('PAPER_TYPES_FILE')) {
  if (!file) return { domains: DOMAINS, types: TYPES, actions: ACTIONS, reads: READS, source: 'built-in' };
  const j = JSON.parse(readFileSync(file, 'utf8'));
  const actions = { ...ACTIONS }; for (const [k, v] of Object.entries(j.actions || {})) actions[k] = { ...(ACTIONS[k] || {}), ...v };
  return { domains: { ...DOMAINS, ...(j.domains || {}) }, types: { ...TYPES, ...(j.types || {}) }, actions, reads: { ...READS, ...(j.reads || {}) }, source: file };
}

/* ───────────────────────────── units ───────────────────────────── */
/** USD → wad (18 decimals; every margin, balance and PnL on the venue), exact to the micro-dollar. Pure. */
export const toWad = usd => BigInt(Math.round(Number(usd) * 1e6)) * 10n ** 12n;
export const fromWad = raw => { const v = BigInt(raw ?? 0); const neg = v < 0n; const a = neg ? -v : v; const n = Number(a / 10n ** 12n) / 1e6; return neg ? -n : n; };
export const toIntentAmount = toWad; export const fromIntentAmount = fromWad;
/** USD → USDC units (6 decimals: deposits, withdrawals, on-chain balances). Pure. */
export const toUsdc6 = usd => BigInt(Math.round(Number(usd) * 1e6));
export const fromUsdc6 = raw => Number(BigInt(raw ?? 0)) / 1e6;
/** USDC units as the decimal string HyperCore actions carry, trailing zeros trimmed. Pure. */
export const coreAmount = raw => { const v = BigInt(raw); const frac = String(v % 1_000_000n).padStart(6, '0').replace(/0+$/, ''); return `${v / 1_000_000n}${frac ? `.${frac}` : ''}`; };
export const instrumentOf = market => { const i = PT.markets[String(market || '').toUpperCase()]; if (i === undefined) throw new Error(`papertrade: unknown market ${market}`); return i; };
export const marketOf = id => Object.keys(PT.markets).find(k => PT.markets[k] === Number(id)) || String(id);
export const deadlineIn = (seconds = PT.intentTtlS, nowMs = Date.now()) => BigInt(Math.floor(nowMs / 1000) + seconds);

/* ───────────────────────────── nonces ───────────────────────────── */
/** Nonces only need to be unique per (user, lane); the venue's own client seeds each lane at a random 24-bit value times 256 and counts up. The
 *  lane state lives wherever the caller keeps it (`store[lane]`, a decimal string), so a restart never reuses one. Pure given `rng`. */
export const seedNonce = (rng = randomBytes) => { const b = rng(3); const r = ((b[0] << 16) | (b[1] << 8) | b[2]) || 1; return BigInt(r) * 256n; };
export const laneOf = (action, tables = loadOverrides()) => tables.actions[action]?.lane || (String(action).startsWith('paper') ? 'paper' : 'session');
export function nextNonce(store, action, { rng = randomBytes, tables = loadOverrides() } = {}) {
  const lane = laneOf(action, tables); const cur = store[lane]; const next = cur && /^\d+$/.test(String(cur)) ? BigInt(cur) + 1n : seedNonce(rng); store[lane] = next.toString(); return next;
}

/* ───────────────────────────── typed data ───────────────────────────── */
/** A field in wire form: uints as decimal strings, addresses and bytes as lowercase hex, bools as bools, arrays element-wise. Pure. */
export function toWire(type, value) {
  if (type.endsWith('[]')) { if (!Array.isArray(value)) throw new TypeError(`papertrade: ${type} wants an array`); return value.map(v => toWire(type.slice(0, -2), v)); }
  if (type === 'bool') { if (typeof value !== 'boolean') throw new TypeError('papertrade: a bool field wants true or false'); return value; }
  if (type.startsWith('uint')) { const n = BigInt(value); if (n < 0n) throw new RangeError(`papertrade: ${type} cannot be negative`); return n.toString(); }
  const s = String(value); if (!/^0x[0-9a-fA-F]*$/.test(s)) throw new TypeError(`papertrade: ${type} wants hex`); return s.toLowerCase();
}
const fromWire = (type, v) => (type.endsWith('[]') ? v.map(x => fromWire(type.slice(0, -2), x)) : type.startsWith('uint') ? BigInt(v) : v);
/** The whole message in wire form (every field present). Pure. */
export function wireMessage(primaryType, message, tables = loadOverrides()) {
  const fields = tables.types[primaryType]; if (!fields) throw new Error(`papertrade: unknown type ${primaryType}`);
  const out = {}; for (const [n, t] of fields) { if (message[n] === undefined) throw new Error(`papertrade: ${primaryType} is missing ${n}`); out[n] = toWire(t, message[n]); } return out;
}
/** The exact typed data the key signs (viem shape, bigint uints). Pure. */
export function typedDataFor(action, message, tables = loadOverrides()) {
  const spec = tables.actions[action]; if (!spec) throw new Error(`papertrade: unknown action ${action}`);
  const fields = tables.types[spec.type]; const wire = wireMessage(spec.type, message, tables); const msg = {}; for (const [n, t] of fields) msg[n] = fromWire(t, wire[n]);
  return { domain: tables.domains[spec.domain], types: { [spec.type]: fields.map(([name, type]) => ({ name, type })) }, primaryType: spec.type, message: msg, wire };
}
export const hashIntent = (action, message, tables) => { const td = typedDataFor(action, message, tables); return hashTypedData({ domain: td.domain, types: td.types, primaryType: td.primaryType, message: td.message }); };
const INTENT_ID_PREFIX_HASH = keccak256(toBytes('papertrade:intent-id:v2'));
/** intentId = keccak256(keccak256("papertrade:intent-id:v2") ++ digest ++ signer), what the relayer records. Pure. */
export const intentIdOf = (digest, signer) => keccak256(concat([INTENT_ID_PREFIX_HASH, digest, lc(signer)]));
/** Who signed a wire intent (v/r/s in the body), and its intent id, exactly as the relayer recomputes them. */
export async function inspectSigned(action, signed, tables = loadOverrides()) {
  const digest = hashIntent(action, signed, tables); const signer = lc(await recoverAddress({ hash: digest, signature: { r: signed.r, s: signed.s, v: BigInt(signed.v) } })); return { digest, signer, intentId: intentIdOf(digest, signer) };
}
/** Sign an action with a viem account and shape it the way `/intents` wants: `{ action, signed: { ...wire, v: '27'|'28', r, s } }`. */
export async function signAction(account, action, message, tables = loadOverrides()) {
  const td = typedDataFor(action, message, tables); const signature = await account.signTypedData({ domain: td.domain, types: td.types, primaryType: td.primaryType, message: td.message });
  const { r, s, v, yParity } = parseSignature(signature); const vv = v !== undefined ? Number(v) : 27 + Number(yParity ?? 0);
  const digest = hashTypedData({ domain: td.domain, types: td.types, primaryType: td.primaryType, message: td.message });
  return { action, signed: { ...td.wire, v: String(vv), r: lc(r), s: lc(s) }, signature, typedData: td, intentId: intentIdOf(digest, account.address) };
}
export const signIntent = signAction;
/** The domain separators (the staking one is pinned against the contract's DOMAIN_SEPARATOR). Pure. */
export const domainSeparator = (d = DOMAINS.staking) => hashDomain({ domain: { ...d, chainId: BigInt(d.chainId) }, types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }] } });

/* ───────────────────────────── HyperCore actions (the onward leg of a withdrawal) ───────────────────────────── */
export const HYPERCORE_DOMAIN = chainId => ({ name: 'HyperliquidSignTransaction', version: '1', chainId, verifyingContract: '0x0000000000000000000000000000000000000000' });
export const HYPERCORE_TYPES = {
  'HyperliquidTransaction:SendAsset': [{ name: 'hyperliquidChain', type: 'string' }, { name: 'destination', type: 'string' }, { name: 'sourceDex', type: 'string' }, { name: 'destinationDex', type: 'string' }, { name: 'token', type: 'string' }, { name: 'amount', type: 'string' }, { name: 'fromSubAccount', type: 'string' }, { name: 'nonce', type: 'uint64' }],
  'HyperliquidTransaction:SpotSend': [{ name: 'hyperliquidChain', type: 'string' }, { name: 'destination', type: 'string' }, { name: 'token', type: 'string' }, { name: 'amount', type: 'string' }, { name: 'time', type: 'uint64' }],
};
/** The sendAsset that moves `amount6` USDC from the account's HyperCore spot to `destination` (the USDC system address = HyperEVM). Pure. */
export function sendAssetUsdc({ destination, amount6, nonce, chainId = PT.chainId }) {
  const message = { hyperliquidChain: 'Mainnet', destination: lc(destination), sourceDex: 'spot', destinationDex: 'spot', token: 'USDC', amount: coreAmount(amount6), fromSubAccount: '', nonce: BigInt(nonce) };
  return { primaryType: 'HyperliquidTransaction:SendAsset', domain: HYPERCORE_DOMAIN(chainId), message, action: { type: 'sendAsset', signatureChainId: `0x${chainId.toString(16)}`, ...message, nonce: Number(nonce) } };
}
export async function signHyperCore(account, built) {
  const sig = await account.signTypedData({ domain: built.domain, types: { [built.primaryType]: HYPERCORE_TYPES[built.primaryType] }, primaryType: built.primaryType, message: built.message });
  const { r, s, v, yParity } = parseSignature(sig); return { r: lc(r), s: lc(s), v: v !== undefined ? Number(v) : 27 + Number(yParity ?? 0), signature: sig };
}
/** A withdrawal: `amount6` leaves the balance; the activation fee (1 USDC on an account that never withdrew and has no HyperCore account) and,
 *  on the `hyperevm` route, the 0.1 USDC gas allowance come off it; the rest lands on the account's own HyperEVM address, forwarded by the relayer
 *  with the wallet-signed onward sendAsset. Returns the message and the `extra` the POST carries. `route` 'hypercore' leaves it on HyperCore spot. */
export async function buildWithdraw(account, { amount6, route = 'hyperevm', activationFee6 = 0n, nonce, nowMs = Date.now(), chainId = PT.chainId }) {
  const sent = BigInt(amount6) - BigInt(activationFee6); const min = toUsdc6(PT.minWithdrawUsd);
  if (sent < min) throw new Error(`papertrade: withdraw at least ${coreAmount(min + BigInt(activationFee6))} USDC`);
  const gas = route === 'hyperevm' ? toUsdc6(PT.gasAllowanceUsd) : 0n; let onward;
  if (route === 'hyperevm') { const onNonce = BigInt(nowMs); const built = sendAssetUsdc({ destination: PT.usdcCoreSystemAddress, amount6: sent - gas, nonce: onNonce, chainId }); const sig = await signHyperCore(account, built); onward = { nonce: String(onNonce), maximumFee: '0', createRecipient: false, signature: { v: String(sig.v), r: sig.r, s: sig.s } }; }
  return { message: { user: lc(account.address), amount: sent, nonce, deadline: deadlineIn(PT.intentTtlS, nowMs) }, extra: { withdrawal: { route, ...(onward ? { onward } : {}) } }, sent6: sent, receive6: sent - gas };
}

/* ───────────────────────────── the deposit hook (Solana → HyperCore in one burn) ───────────────────────────── */
export const pad32 = address => '0x' + '0'.repeat(24) + lc(address).slice(2);
/** The 56-byte `cctp-forward` hook: magic (24) + version 0 (4) + payload length 24 (4) + the HyperCore recipient (20) + the dex (4). Pure. */
export function forwardHookData(recipient, dex = CCTP.spotDex) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(recipient))) throw new Error('papertrade: the hook wants an EVM address');
  const magic = Buffer.from('cctp-forward', 'ascii').toString('hex').padEnd(48, '0'); return '0x' + magic + '00000000' + '00000018' + lc(recipient).slice(2) + Number(dex).toString(16).padStart(8, '0');
}
/** Read a hook back (what the probe prints, what the suite checks). Pure. */
export function parseHookData(hex) {
  const h = String(hex).replace(/^0x/, ''); if (h.length !== 112) return null; const magic = Buffer.from(h.slice(0, 24), 'hex').toString('ascii');
  return { magic, version: parseInt(h.slice(48, 56), 16), length: parseInt(h.slice(56, 64), 16), recipient: '0x' + h.slice(64, 104), dex: parseInt(h.slice(104, 112), 16) };
}

/* ───────────────────────────── the leaderboard name ───────────────────────────── */
/** `POST /query/leaderboard/name` takes `{ address, action: 'set', name, signature, signedAtMs }` and answers `{ ok, leaderboardName, nextNameChangeAtMs,
 *  changed }` (observed in the app). What the wallet signs is not documented: the default below is a reading, PAPER_NAME_MESSAGE replaces it without
 *  code (placeholders {address} {name} {action} {signedAtMs}; `\n` for new lines; a template starting with `{` is signed as JSON). A rejected
 *  signature on rehearsal day is the one thing left to learn from the venue. */
export const NAME_RULES = { maxLen: 24, pattern: /^[\p{L}\p{M}\p{N} ._-]{1,24}$/u, venue: 'Use 1-24 letters, numbers, spaces, dots, underscores, or dashes.' }; /* the venue's own rule, from its app: NFKC-normalised, spaces collapsed, trimmed, 1 to 24 of letters, marks, numbers, space, dot, underscore, dash */
/** The text the venue's own app signs for a leaderboard name (read from its bundle, queries-DjK-w0Fb.js, on 15 October 2026):
 *  `["Papertrade leaderboard name", "Address: <lowercase>", "Action: <set|clear>", "Name: <name>", "Timestamp: <ms>", "", "This signature only updates your public leaderboard display name."].join("\n")`. */
export const NAME_MESSAGE = 'Papertrade leaderboard name\nAddress: {address}\nAction: {action}\nName: {name}\nTimestamp: {signedAtMs}\n\nThis signature only updates your public leaderboard display name.';
export const NAME_TEMPLATES = [
  NAME_MESSAGE,
  'Papertrade leaderboard name\naction: {action}\naddress: {address}\nname: {name}\nsignedAt: {signedAtMs}',
  '{"address":"{address}","action":"{action}","name":"{name}","signedAtMs":{signedAtMs}}',
  '{"action":"{action}","address":"{address}","name":"{name}","signedAtMs":{signedAtMs}}',
  'papertrade:leaderboard-name:{action}:{address}:{name}:{signedAtMs}',
  'papertrade:leaderboard-name:v1\n{action}\n{address}\n{name}\n{signedAtMs}',
  'Set leaderboard name\n\nName: {name}\nAddress: {address}\nSigned at: {signedAtMs}',
  'Papertrade\n\nSet leaderboard name to "{name}"\n\nAddress: {address}\nTimestamp: {signedAtMs}',
  '{action}:{name}:{signedAtMs}',
  '{address}:{action}:{name}:{signedAtMs}',
  '{name}\n{signedAtMs}',
];
/** A template the operator found live (`npm run mill -- name <coin> --set <name> --try-formats`) is kept next to the rehearsal record; PAPER_NAME_MESSAGE still wins. */
export const nameTemplateFile = () => env('PAPER_NAME_TEMPLATE_FILE') || `${env('SOLANA_LAUNCHES_FILE') ? env('SOLANA_LAUNCHES_FILE').replace(/[^/\\]+$/, '') : '.data/'}paper-name-template.txt`;
export function savedNameTemplate() { try { return readFileSync(nameTemplateFile(), 'utf8').replace(/\r?\n$/, '') || ''; } catch { return ''; } }
export function nameMessage({ address, name, action = 'set', signedAtMs }, template = env('PAPER_NAME_MESSAGE') || savedNameTemplate() || NAME_MESSAGE) {
  const clean = String(name).normalize('NFKC').replace(/\s+/gu, ' ').trim(); /* what the app sends and signs */
  const fill = s => s.replace(/\\n/g, '\n').replace(/\{address\}/g, lc(address)).replace(/\{Address\}/g, String(address)).replace(/\{name\}/g, clean).replace(/\{action\}/g, action).replace(/\{signedAtMs\}/g, String(signedAtMs));
  return fill(template);
}
export async function signName(account, { name, action = 'set', signedAtMs = Date.now(), template } = {}) {
  const clean = String(name).normalize('NFKC').replace(/\s+/gu, ' ').trim(); const message = nameMessage({ address: account.address, name: clean, action, signedAtMs }, template); const signature = await account.signMessage({ message });
  return { address: lc(account.address), action, name: clean, signature, signedAtMs, message };
}
/** The names a coin tries, in order: the pattern (default `ember.{symbol}`), then the other spellings the venue allows, every one clipped to its length. No spaces: a name is also a search term. Pure. */
export function nameCandidates(symbol, pattern = env('PAPER_NAME_PATTERN') || 'ember.{symbol}') {
  const sym = String(symbol || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 16) || 'coin'; const raw = [pattern.replace(/\{symbol\}/g, sym), `ember_${sym}`, `ember-${sym}`, `ember${sym}`];
  const out = []; for (const n of raw) { const c = n.replace(/[^A-Za-z0-9._-]/g, '').slice(0, NAME_RULES.maxLen); if (c && NAME_RULES.pattern.test(c) && !out.includes(c)) out.push(c); } return out;
}

/* ───────────────────────────── the HTTP client ───────────────────────────── */
/** The API rejects a query string that is not canonical: each key once, sorted, URLSearchParams-encoded, nothing empty. Pure. */
export function canonicalQuery(params = {}) {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const qs = new URLSearchParams(entries).toString(); return qs ? `?${qs}` : '';
}
/** Parse a server-sent-events body into `[{ event, data }]`. Pure. */
export function parseSse(text) {
  const out = []; for (const block of String(text).split(/\r?\n\r?\n/)) { let event = 'message'; const data = []; for (const line of block.split(/\r?\n/)) { if (line.startsWith('event:')) event = line.slice(6).trim(); else if (line.startsWith('data:')) data.push(line.slice(5).trim()); } if (data.length) out.push({ event, data: data.join('\n') }); } return out;
}
const RELAYER_ERRORS = { invalid_intent: 'the signed intent was malformed or failed validation', deadline_expired: 'the deadline passed before the intent reached the relayer', unauthorized_intent: 'the signer is not authorized for this account (session key expired or never registered)', intent_conflict: 'an intent with this nonce already exists', admission_rejected: 'the exchange did not admit it', below_minimum_paper_stake: 'under the minimum $PAPER stake', below_minimum_withdrawal: 'under the minimum withdrawal', intake_action_paused: 'this action is paused by the venue', rate_limited: 'rate limited', invalid_onward: 'the onward leg was refused' };
/** The relayer: paced, retried, canonical queries, `{ code, reason, message }` errors surfaced with their status. `fetchImpl` is injectable. */
export function makeRelayer({ baseUrl = PT.relayer, fetchImpl = globalThis.fetch, tables = loadOverrides(), log = () => {}, agent = 'ember-paper-mill' } = {}) {
  let last = 0; const pace = async () => { const wait = last + PT.paceMs - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait)); last = Date.now(); };
  const call = async (method, path, body, { accept = 'application/json', timeoutMs = PT.timeoutMs } = {}) => {
    let err = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await pace(); const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetchImpl(baseUrl + path, { method, headers: { accept, 'user-agent': agent, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctl.signal });
        if (res.status === 429 || res.status >= 500) { const ra = Number(res.headers?.get?.('retry-after')); err = new Error(`papertrade ${method} ${path}: ${res.status}`); err.status = res.status; await res.text().catch(() => ''); if (attempt < 2) { await new Promise(r => setTimeout(r, ra > 0 ? Math.min(ra * 1000, 5000) : 500 * 2 ** attempt)); continue; } throw err; }
        const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
        if (!res.ok || json?.ok === false || (json?.error && json?.code)) { const code = String(json?.code || json?.error || `http_${res.status}`); const e = new Error(`papertrade ${method} ${path}: ${res.status} ${code}${json?.reason ? ` (${json.reason})` : ''}${RELAYER_ERRORS[code] ? `: ${RELAYER_ERRORS[code]}` : json?.message ? `: ${String(json.message).slice(0, 160)}` : ''}`); e.status = res.status; e.code = code; e.reason = json?.reason; e.body = json; throw e; }
        return json;
      } catch (e) { if (e?.status && e.status < 500 && e.status !== 429) throw e; err = e; if (attempt < 2) await new Promise(r => setTimeout(r, [500, 1500, 4000][attempt])); } finally { clearTimeout(t); }
    }
    throw err || new Error('papertrade: unreachable');
  };
  const path = (key, vars = {}, params) => { let p = tables.reads[key]; if (!p) throw new Error(`papertrade: unknown read ${key}`); for (const [k, v] of Object.entries(vars)) p = p.replace(`{${k}}`, encodeURIComponent(lc(v))); return p + canonicalQuery(params); };
  const R = {
    baseUrl, tables, raw: call,
    get: (p, params) => call('GET', p + canonicalQuery(params)), post: (p, body) => call('POST', p, body),
    read: (key, vars, params) => call('GET', path(key, vars, params)),
    /** Sign and submit. The receipt echoes `action` and `intentId`; a mismatch is an error. */
    submit: async (account, action, message, extra = {}) => {
      const s = await signAction(account, action, message, tables); log(`→ ${action}`); const r = await call('POST', tables.reads.intents, { action, signed: s.signed, ...extra });
      if (r?.intentId && lc(r.intentId) !== lc(s.intentId)) throw new Error(`papertrade: the relayer answered intent ${r.intentId}, we computed ${s.intentId}`); return { ...r, intentId: r?.intentId || s.intentId, intent: s };
    },
    cancel: async (sessionAccount, user, intentId, nowMs = Date.now()) => { const s = await signAction(sessionAccount, 'cancel', { user: lc(user), intentId, deadline: deadlineIn(PT.intentTtlS, nowMs) }, tables); const { intentId: _omit, ...body } = s.signed; return call('POST', `${tables.reads.intents}/${lc(intentId)}/cancel`, body); },
    retryOnward: intentId => call('POST', `${tables.reads.intents}/${lc(intentId)}/onward`, {}),
    /** The account's deposit proxy (HyperCore), registered with the relayer so it watches it. Safe to repeat. */
    depositProxy: async user => { const j = await call('POST', tables.reads.depositCheck, { user: lc(user) }); const p = j?.proxy || j?.depositAddress || j?.address; if (!/^0x[0-9a-fA-F]{40}$/.test(String(p))) throw new Error(`papertrade: deposit check answered without a proxy: ${JSON.stringify(j).slice(0, 120)}`); return p; },
    /** The wallet's live state: the first `wallet` event of the SSE stream is a full snapshot. */
    walletState: async (addr, { timeoutMs = 15_000 } = {}) => {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetchImpl(`${baseUrl}${tables.reads.live}?wallet=${lc(addr)}`, { headers: { accept: 'text/event-stream', 'user-agent': agent }, signal: ctl.signal });
        if (!res.ok) { const e = new Error(`papertrade wallet stream: ${res.status}`); e.status = res.status; throw e; }
        if (!res.body?.getReader) { const ev = parseSse(await res.text()).find(x => x.event === 'wallet'); if (!ev) throw new Error('papertrade: no wallet snapshot'); return decodeWallet(JSON.parse(ev.data)); }
        const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
        for (;;) { const { value, done } = await reader.read(); if (value) buf += dec.decode(value, { stream: true }); const ev = parseSse(buf.slice(0, buf.lastIndexOf('\n\n') + 2)).find(x => x.event === 'wallet'); if (ev) { ctl.abort(); return decodeWallet(JSON.parse(ev.data)); } if (done) throw new Error('papertrade: the wallet stream ended without a snapshot'); }
      } finally { clearTimeout(t); }
    },
    trading: async () => decodeTrading(await call('GET', tables.reads.trading)),
    summary: () => call('GET', tables.reads.summary),
    placement: (addr, window = 'all') => call('GET', path('placement', { addr }, { window })),
    funding: addr => call('GET', path('funding', { addr })),
    trades: (addr, { cursor, filter = 'all' } = {}) => call('GET', path('trades', { addr }, { cursor, filter, limit: 75 })).then(j => ({ items: (j?.items || []).map(decodeTradeRow), nextCursor: j?.nextCursor || null })),
    /** The leaderboard name: set (wallet-signed) and read (from the account's placement row). */
    setName: async (account, name, opts = {}) => { const body = await signName(account, { name, ...opts }); log(`→ leaderboard name ${name}`); const { message: _m, ...wire } = body; const r = await call('POST', tables.reads.name, wire); return { ...r, message: body.message }; },
    getName: async addr => { const j = await call('GET', path('nameOf', { addr })).catch(() => null); if (j && Object.prototype.hasOwnProperty.call(j, 'leaderboardName')) return j.leaderboardName || null; const p = await call('GET', path('placement', { addr }, { window: 'all' })).catch(() => null); return p?.selfRow?.leaderboardName || null; },
  };
  return R;
}

/* ───────────────────────────── decoders ───────────────────────────── */
/** The wallet snapshot, named. Pure. */
export function decodeWallet(s) {
  const n = fromWad; const pos = (s.openPositions || []).map(t => ({ id: String(t[0]), instrumentId: Number(t[1]), market: marketOf(t[1]), isLong: Boolean(t[2]), useDebt: Boolean(t[3]), entryRaw: String(t[4]), marginUsd: n(t[5]), leverage: Number(t[6]), bustRaw: String(t[7]), openedAt: Math.floor(Number(t[8]) / 1000), intentId: t[9] ? lc(t[9]) : null }));
  const pending = (s.operations || []).map(o => ({ intentId: lc(o[0]), action: String(o[1]), instrumentId: o[2], isLong: o[3], amount: o[5], leverage: o[6], acceptedAt: Math.floor(Number(o[7]) / 1000), deadline: Number(o[8]), positionIds: o[9] }));
  const keys = {}; for (const [k, exp] of s.sessionKeys || []) keys[lc(k)] = Number(exp);
  const lt = s.lifetime || {};
  return { address: lc(s.address), block: Number(s.indexedThroughBlock || 0), balanceUsd: n(s.balance), availableUsd: n(s.funds?.availableBalance ?? s.balance), queuedUsd: n(s.queued), lockedUsd: n(s.locked), paperUnstaked: n(s.paper?.balance), paperStaked: n(s.paper?.staked), paperRaw: { balance: String(s.paper?.balance ?? '0'), staked: String(s.paper?.staked ?? '0'), pendingBase: String(s.paper?.pendingBase ?? '0'), rewardDebt: String(s.paper?.rewardDebt ?? '0') },
    lifetime: { depositedUsd: n(lt.depositedRaw), withdrawnUsd: n(lt.withdrawnRaw), realizedPnlUsd: n(lt.realizedPnlRaw), feesPaidUsd: n(lt.feesPaidRaw), tradedUsd: n(lt.tradedNotionalRaw), rewardsClaimedUsd: n(lt.paperRewardsClaimedRaw) }, sessionKeys: keys, positions: pos, pending, revision: Number(s.accountRevision || 0) };
}
/** `/state/trading`, named: the minimums, the pause flags, which intents the relayer takes, the instruments. Pure. */
export function decodeTrading(raw) {
  const [, minStake = '0', , disabled = []] = raw?.intake || []; const inst = {};
  for (const t of raw?.instruments || []) inst[String(t[1])] = { id: Number(t[0]), priceScale: Number(t[3]), active: Boolean(t[4]), paused: Boolean(t[5]), openable: Boolean(t[4]) && !t[5] && !t[6] && !t[7] && !t[8], maxLeverage: Number(t[14]), maxNotionalUsd: fromWad(t[15] || 0), bustBuffer: fromWad(t[16] || 0) };
  return { paused: Boolean(raw?.tradingPaused), minMarginUsd: fromWad(raw?.minimumTradeSizeRaw || 0), minNotionalUsd: fromWad(raw?.minimumOpenNotionalRaw || 0), accRewardPerShare: String(raw?.accRewardPerShareRaw || '0'), minStakePaper: fromWad(minStake), pausedActions: Array.isArray(disabled) ? disabled.map(String) : [], instruments: inst };
}
/** One closed trade from `/query/accounts/{addr}/trades`: the net PnL (the win fee comes off), the $PAPER minted, when. Pure. */
export function decodeTradeRow(t) {
  const adj = fromWad(t.adjustedPnlRaw || 0); const fee = fromWad(t.userPaidFeeRaw || 0); const liquidated = String(t.kind) === 'Liquidated';
  return { id: String(t.positionId), instrumentId: Number(t.instrumentId), market: String(t.symbol || marketOf(t.instrumentId)), isLong: Boolean(t.isLong), marginUsd: fromWad(t.marginRaw || 0), leverage: Number(t.leverage), pnlUsd: adj - fee, paperMinted: fromWad(t.paperMintedRaw || 0), closedAt: Math.floor(Number(t.timestampMs || 0) / 1000), openedAt: Math.floor(Number(t.openedAtMs || 0) / 1000), liquidated, txHash: String(t.txHash || '') };
}
/** The claimable USDC: pendingBase + staked * accRewardPerShare / 1e27 - rewardDebt (the precision is 1e27), exact against the contract. Pure. */
export function pendingRewardOf(paperRaw, accRewardPerShare) { const v = BigInt(paperRaw.pendingBase || 0) + BigInt(paperRaw.staked || 0) * BigInt(accRewardPerShare || 0) / 10n ** 27n - BigInt(paperRaw.rewardDebt || 0); return v > 0n ? fromWad(v) : 0; }
/** The venue's $PAPER mint rate per dollar lost: 100 while the tracked LP is under $2M, then decays with the tail. Pure. */
export function paperRateOf(summary) { const p = summary?.paper || {}; const lp = fromWad(p.trackedLp || 0); const cliff = fromWad(p.cliff || toWad(2_000_000)); if (lp < cliff) return 100; const S = fromWad(p.decay || toWad(120_000_000)); const H = fromWad(p.tailProgress || 0); return Math.round(100 * (S / (S + H)) ** 2 * 100) / 100; }

/* ───────────────────────────── HyperEVM (viem) ───────────────────────────── */
const ERC20 = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] }, { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'o', type: 'address' }, { name: 's', type: 'address' }], outputs: [{ type: 'uint256' }] }, { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 's', type: 'address' }, { name: 'a', type: 'uint256' }], outputs: [{ type: 'bool' }] }];
const STAKING = [{ type: 'function', name: 'pendingReward', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] }, { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] }, { type: 'function', name: 'accRewardPerShare', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] }, { type: 'function', name: 'DOMAIN_SEPARATOR', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] }];
const FACTORY = [{ type: 'function', name: 'computeProxyAddress', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'address' }] }];
export const HYPEREVM_CHAIN = { id: PT.chainId, name: 'HyperEVM', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [PT.rpc, ...PT.rpcFallbacks] } }, blockExplorers: { default: { name: 'HyperEVMScan', url: PT.explorer } } };
/** Reads on HyperEVM (injectable client): USDC and HYPE balances, $PAPER unstaked and staked, the claimable USDC, the deposit proxy. */
export function makeChain({ publicClient = null, rpc = PT.rpc } = {}) {
  let client = publicClient; const get = () => { if (!client) client = createPublicClient({ chain: HYPEREVM_CHAIN, transport: http(rpc) }); return client; };
  const read = async (address, abi, functionName, args = []) => get().readContract({ address, abi, functionName, args });
  return {
    client: get,
    usdc: async addr => fromUsdc6(await read(CONTRACTS.usdc, ERC20, 'balanceOf', [addr])),
    usdcRaw: async addr => BigInt(await read(CONTRACTS.usdc, ERC20, 'balanceOf', [addr])),
    hype: async addr => Number(await get().getBalance({ address: addr })) / 1e18,
    paper: async addr => fromWad(await read(CONTRACTS.paperToken, ERC20, 'balanceOf', [addr])),
    paperRaw: async addr => BigInt(await read(CONTRACTS.paperToken, ERC20, 'balanceOf', [addr])),
    staked: async addr => fromWad(await read(CONTRACTS.paperStaking, STAKING, 'balanceOf', [addr])),
    pendingReward: async addr => fromWad(await read(CONTRACTS.paperStaking, STAKING, 'pendingReward', [addr])),
    domainSeparator: async () => read(CONTRACTS.paperStaking, STAKING, 'DOMAIN_SEPARATOR'),
    proxyOf: async user => read(CONTRACTS.depositProxyFactory, FACTORY, 'computeProxyAddress', [user]),
    allowance: async (owner, spender) => BigInt(await read(CONTRACTS.usdc, ERC20, 'allowance', [owner, spender])),
    approveData: (spender, amount) => encodeFunctionData({ abi: ERC20, functionName: 'approve', args: [spender, BigInt(amount)] }),
  };
}
/** HyperCore reads and the two user-signed sends (Hyperliquid's API): the spot USDC of an account, whether the account exists, a direct spotSend. */
export function makeCore({ fetchImpl = globalThis.fetch, info = PT.hlInfo, exchange = PT.hlExchange } = {}) {
  const post = async (url, body) => { const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await res.json().catch(() => null); if (!res.ok) throw Object.assign(new Error(`hyperliquid ${url}: ${res.status} ${JSON.stringify(j).slice(0, 160)}`), { status: res.status, retryAfter: Number(res.headers?.get?.('retry-after')) || 0 }); return j; };
  return {
    spotUsdc: async addr => { const j = await post(info, { type: 'spotClearinghouseState', user: addr }); const b = (j?.balances || []).find(x => x.coin === 'USDC'); return Number(b?.total || 0); },
    /** Hyperliquid's price per market, one call for all. ui.275: `allMids` (weight 2 of the 1,200 a minute an IP gets; a shared Render egress address
     *  ran into 429 on the 20-weight `metaAndAssetCtxs` every 30 s). The mid is what the mark tracks to the tick; the heavy call stays for a market the mids miss. */
    marks: async () => { const out = {}; try { const mids = await post(info, { type: 'allMids' }); for (const m of Object.keys(PT.markets)) { const v = Number(mids?.[m]); if (v > 0) out[m] = v; } } catch (e) { if (e?.status === 429) throw e; }
      if (Object.keys(out).length < Object.keys(PT.markets).length) { const j = await post(info, { type: 'metaAndAssetCtxs' }); for (const m of Object.keys(PT.markets)) { if (out[m]) continue; const i = (j?.[0]?.universe || []).findIndex(u => u.name === m); const c = j?.[1]?.[i]; if (c) out[m] = Number(c.markPx); } }
      return out; },
    /** The day's direction of a market from Hyperliquid's own context (mark against the previous day): +1, -1 or 0. */
    trend: async market => { const j = await post(info, { type: 'metaAndAssetCtxs' }); const i = (j?.[0]?.universe || []).findIndex(u => u.name === String(market).toUpperCase()); const c = j?.[1]?.[i]; if (!c) return 0; const mark = Number(c.markPx), prev = Number(c.prevDayPx); return mark > prev ? 1 : mark < prev ? -1 : 0; },
    sendAsset: async (account, { destination, amount6, chainId = PT.chainId }) => { const built = sendAssetUsdc({ destination, amount6, nonce: BigInt(Date.now()), chainId }); const sig = await signHyperCore(account, built); return post(exchange, { action: built.action, nonce: Number(built.message.nonce), signature: { r: sig.r, s: sig.s, v: sig.v } }); },
  };
}

/** The mainnet vectors every build re-checks: two Close intents batched in tx 0xde30ba04...f1d9 recover to the registered session key and to the
 *  intent ids the relayer recorded, and the staking domain hashes to the contract's separator. Pure. */
export const VECTORS = {
  sessionKey: '0x267187775a7d539f23a0fdeb673cc61163fbe111',
  closes: [
    { user: '0x49e96e255ba418d08e66c35b588e2f2f3766e1d0', positionIds: ['3969'], nonce: '1580842831', deadline: '1791657237', v: '28', r: '0x085663262127fce37fe74a64648221e1508c3f8ca59dbb2dd7dad071cdbd372e', s: '0x19745cb095da0755b02daab4196116d3520ef2e88167114b73672ede2f27ca89', intentId: '0x02a1a5609273b3567d6028c4d8c906de22b2bfbee0a59971c9b4660b94df950c' },
    { user: '0x49e96e255ba418d08e66c35b588e2f2f3766e1d0', positionIds: ['3912'], nonce: '1580842832', deadline: '1791657238', v: '27', r: '0xf2bc0f99a5110c476bd74d55e9212c4461ae833397b0ff180b9c061a46245b9c', s: '0x5392291625f7b0c93bf64f1b7422a71413b3508dee81f3b3975267f24fd622dd', intentId: '0x98d18aa5597ee213a0942dde0c29aa2fc0008c3e1f3b3e09984684458fec80e7' },
  ],
  stakingSeparator: '0x71706d56c8b436981e93987cd97df512528491b243c6d8d1614cad52659e7eb0',
};
export async function selfCheck(tables = loadOverrides()) {
  const out = [];
  for (const c of VECTORS.closes) { const { signer, intentId } = await inspectSigned('closePositions', c, tables); out.push({ name: `mainnet Close ${c.positionIds[0]} recovers to its session key`, ok: signer === VECTORS.sessionKey && intentId === c.intentId }); }
  out.push({ name: 'PaperStaking domain hashes to the on-chain separator', ok: domainSeparator(tables.domains.staking) === VECTORS.stakingSeparator });
  return { ok: out.every(x => x.ok), checks: out };
}
