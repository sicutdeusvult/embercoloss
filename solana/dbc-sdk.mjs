// ui.257 · The Meteora DBC SDK, one shape for two generations. Program 0.2.2 landed on 2026-10-16 (11:00 UTC+8) with SDK 2.0.0 (ui.278 runs it), which moves
// the quote helpers behind one `swapQuote`, moves the curve math to `./math`, adds `createConfig2` (a base-mint transfer fee, quote mints
// with a transfer fee behind a token badge) and makes every quote on a Token-2022 quote mint demand the mint and the epoch. Everything
// Ember calls goes through here, so the cutover is a package bump (`npm i @meteora-ag/dynamic-bonding-curve-sdk@2.0.0`) and nothing else:
// the same code runs on 1.5.x today and on 2.0.0 after the bump. `flavor()` says which one is installed; `npm run dbc:v2` prints the rest.
import BN from 'bn.js';
import { Connection, PublicKey } from '@solana/web3.js';
import { getMint, getTransferFeeConfig, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import * as SDK from '@meteora-ag/dynamic-bonding-curve-sdk';

/* the curve math: on the root in 1.5.x, under ./math in 2.0 (the subpath only exists there) */
let MATH = SDK;
try { if (typeof SDK.calculateQuoteToBaseFromAmountIn !== 'function') MATH = await import('@meteora-ag/dynamic-bonding-curve-sdk/math'); } catch { MATH = SDK; }

/** 'v1' (1.5.x: swapQuoteExactIn on the root) or 'v2' (2.0: swapQuote on the root, createConfig2 on the partner service). Pure over the installed module. */
export function flavor(sdk = SDK) { return typeof sdk.swapQuoteExactIn === 'function' && typeof sdk.swapQuotePartialFill === 'function' ? 'v1' : 'v2'; }
export const isV2 = (sdk = SDK) => flavor(sdk) === 'v2';
/** The installed package version, for reports. */
export async function installedVersion() { try { const { createRequire } = await import('node:module'); const fs = await import('node:fs'); const path = await import('node:path'); let dir = path.dirname(createRequire(import.meta.url).resolve('@meteora-ag/dynamic-bonding-curve-sdk')); for (let i = 0; i < 4; i++) { const pj = path.join(dir, 'package.json'); if (fs.existsSync(pj)) { const j = JSON.parse(fs.readFileSync(pj, 'utf8')); if (j.name === '@meteora-ag/dynamic-bonding-curve-sdk') return String(j.version || ''); } dir = path.dirname(dir); } return ''; } catch { return ''; } }

/* both generations read the pool through the `{ poolState }` wrapper the state service returns (2.0's beginSwapQuote reads virtualPool.poolState.quoteReserve) */
const wrapped = st => (st && st.poolState ? st : { poolState: st });
/** One result shape for both generations: the fields Ember reads, whichever helper produced them. */
function normalizeQuote(q, amountIn) {
  if (!q) return q;
  /* 1.5.x: includedFeeInputAmount is the input with the trading fee in it (the amount sent); 2.0 names that includedTransferFeeAmountIn and
     calls the post-trading-fee figure actualInputAmount. Ember reads the amount sent. */
  const included = q.includedFeeInputAmount ?? q.includedTransferFeeAmountIn ?? new BN(String(amountIn));
  return { ...q, includedFeeInputAmount: included, outputAmount: q.outputAmount ?? q.amountOut, amountLeft: q.amountLeft ?? new BN(0) };
}

/** Exact-in quote on the curve. `fees` is the transfer-fee context a 2.0 quote needs on a Token-2022 quote mint (see transferFeesFor); ignored on 1.5.x. */
export function quoteExactIn(st, cfg, swapBaseForQuote, amountIn, slippageBps, hasReferral, point, eligible = false, fees = {}, sdk = SDK) {
  const amt = BN.isBN(amountIn) ? amountIn : new BN(String(amountIn));
  if (flavor(sdk) === 'v1') return normalizeQuote(sdk.swapQuoteExactIn(wrapped(st), cfg, swapBaseForQuote, amt, slippageBps, hasReferral, point, eligible), amt);
  return normalizeQuote(sdk.swapQuote(wrapped(st), cfg, swapBaseForQuote, amt, slippageBps, hasReferral, point, eligible, fees), amt);
}
/** Partial-fill quote (the buy that completes the curve). 2.0 keeps it on the pool service, so a client is needed there. */
export function quotePartialFill(st, cfg, swapBaseForQuote, amountIn, slippageBps, hasReferral, point, eligible = false, fees = {}, { client = null, sdk = SDK } = {}) {
  const amt = BN.isBN(amountIn) ? amountIn : new BN(String(amountIn));
  if (flavor(sdk) === 'v1') return normalizeQuote(sdk.swapQuotePartialFill(wrapped(st), cfg, swapBaseForQuote, amt, slippageBps, hasReferral, point, eligible), amt);
  const c = client || offlineClient(sdk); /* pure math: the service only needs to exist */
  return normalizeQuote(c.pool.swapQuote2({ virtualPool: wrapped(st), config: cfg, swapBaseForQuote, hasReferral, eligibleForFirstSwapWithMinFee: eligible, currentPoint: point, slippageBps, swapMode: sdk.SwapMode.PartialFill, amountIn: amt, ...fees }), amt);
}
const offlineClients = new WeakMap();
function offlineClient(sdk) { let c = offlineClients.get(sdk); if (!c) { const conn = new Connection('https://no-network.invalid', { fetch: () => { throw new Error('no network'); } }); c = new sdk.DynamicBondingCurveClient(conn, 'confirmed'); offlineClients.set(sdk, c); } return c; }
/** The curve walk (tokens out for quote in from a sqrt price), wherever the installed SDK keeps it. */
export function quoteToBaseFromAmountIn(curveParams, sqrtStart, amountIn, stop) { return MATH.calculateQuoteToBaseFromAmountIn(curveParams, sqrtStart, amountIn, stop); }
export const getPriceFromSqrtPrice = (...a) => (SDK.getPriceFromSqrtPrice || MATH.getPriceFromSqrtPrice)(...a);

/** The transfer-fee context a quote needs. 2.0: the quote mint account, the base mint when the config flags a base fee, and the current epoch
 *  (`getSwapQuoteTransferFees`); a quote on a Token-2022 quote mint throws without it. 1.5.x: nothing. Cached per config for a minute: the
 *  epoch changes every two to three days and a mint's fee schedule is per epoch, so a minute is never stale. */
const feeCtx = new Map();
export async function transferFeesFor(connection, cfg, { baseMint = null, maxAgeMs = 60_000, sdk = SDK } = {}) {
  if (flavor(sdk) === 'v1' || typeof sdk.getSwapQuoteTransferFees !== 'function') return {};
  const key = `${String(cfg?.quoteMint || '')}|${baseMint ? String(baseMint) : ''}`; const hit = feeCtx.get(key); if (hit && Date.now() - hit.at < maxAgeMs) return hit.v;
  const v = await sdk.getSwapQuoteTransferFees(connection, cfg, baseMint ? { baseMint: new PublicKey(String(baseMint)) } : {});
  feeCtx.set(key, { at: Date.now(), v }); return v;
}
export const _resetFeeContextForTest = () => feeCtx.clear();

/** What a quote mint's transfer-fee extension says, in the program's terms. Pure over the parsed mint (or null when the mint is not Token-2022).
 *   fee:          basis points this epoch (and next), max fee in raw units
 *   authority:    'none' (no extension) | 'revoked' (fee config authority null) | 'live' (someone can change the fee)
 *   needsConfig2: the config must be made with create_config2 + a token badge (a non-zero fee, or a live authority): program 0.2.2 only
 *   permissionless: no badge needed (no extension, or zero fee with the authority revoked)
 *   hook:         a transfer hook (Ember never pairs with those) */
export function classifyQuoteFee(mint) {
  if (!mint) return classifyFeeConfig(null);
  let cfg = null; try { cfg = getTransferFeeConfig(mint); } catch { cfg = null; }
  return classifyFeeConfig(cfg);
}
/** The same verdict over a parsed TransferFeeConfig (or null: no extension). Pure. */
export function classifyFeeConfig(cfg) {
  if (!cfg) return { fee: { bps: 0, nextBps: 0, maxFee: '0' }, authority: 'none', needsConfig2: false, permissionless: true, hook: false };
  const bps = Number(cfg.olderTransferFee?.transferFeeBasisPoints ?? 0), nextBps = Number(cfg.newerTransferFee?.transferFeeBasisPoints ?? bps);
  const maxFee = String(cfg.newerTransferFee?.maximumFee ?? cfg.olderTransferFee?.maximumFee ?? 0n);
  const live = Boolean(cfg.transferFeeConfigAuthority && !cfg.transferFeeConfigAuthority.equals(PublicKey.default));
  const nonZero = bps > 0 || nextBps > 0;
  return { fee: { bps, nextBps, maxFee }, authority: live ? 'live' : 'revoked', needsConfig2: nonZero || live, permissionless: !nonZero && !live, hook: false };
}
/** Read a quote mint and classify it (RPC). Plain SPL mints are permissionless by definition. */
export async function quoteFeeState(connection, mintStr) {
  const pk = new PublicKey(mintStr); const info = await connection.getAccountInfo(pk); if (!info) throw new Error('mint account not found');
  if (!info.owner.equals(TOKEN_2022_PROGRAM_ID)) return { ...classifyQuoteFee(null), tokenProgram: 'spl' };
  const m = await getMint(connection, pk, 'confirmed', TOKEN_2022_PROGRAM_ID);
  return { ...classifyQuoteFee(m), tokenProgram: 'token-2022' };
}

/** Does the installed SDK know create_config2? (2.0 only.) */
export const hasCreateConfig2 = client => typeof (client ? client.partner?.createConfig2 : SDK.PartnerService?.prototype?.createConfig2) === 'function'; /* no client: the installed SDK's own partner service (needs no RPC) */
/** `DBC_CONFIG_V2`: 'auto' (default: create_config2 whenever the SDK has it and the program answers it), '1' (always), '0' (never: legacy create_config). */
export const configV2Policy = () => { const v = String(process.env.DBC_CONFIG_V2 || 'auto').trim().toLowerCase(); return v === '1' || v === 'true' || v === 'on' ? 'always' : v === '0' || v === 'false' || v === 'off' ? 'never' : 'auto'; };
/* the program's own answer to an instruction it does not have yet: Anchor's fallback error (101 / 0x65 "InstructionFallbackNotFound") or a
   deserialization failure (102 "InstructionDidNotDeserialize") when the old program reads create_config2's bytes as something else */
export const looksLikeUnknownInstruction = err => { const s = JSON.stringify(err ?? '') + String(err?.message || ''); return /InstructionFallbackNotFound|Fallback functions are not supported|InstructionDidNotDeserialize|\b101\b|\b102\b|"Custom":101|"Custom":102/.test(s); };
let v2Seen = { ok: null, at: 0 }; // what the program last said about create_config2: true once a v2 config simulated clean, false after an unknown-instruction answer (10 min)
export const programKnowsConfig2 = () => (v2Seen.ok === false && Date.now() - v2Seen.at < 10 * 60_000 ? false : v2Seen.ok === true ? true : null);
export const rememberConfig2 = ok => { v2Seen = { ok, at: Date.now() }; };
export const _resetConfig2MemoryForTest = () => { v2Seen = { ok: null, at: 0 }; };

/** The base-mint transfer fee block for create_config2: the toll, withheld to the partner (Ember claims it and the keeper routes it), the fee
 *  authority revoked at migration (Immutable: the toll is a rule, not a dial). Pure. */
export function transferFeeParams(bps, sdk = SDK) {
  const n = Number(bps); if (!Number.isInteger(n) || n <= 0 || n > 1000) throw new Error(`transfer fee must be 1..1000 basis points, got ${bps}`);
  const WA = sdk.TransferFeeWithheldAuthority || { Partner: 0, Creator: 1 }; const MO = sdk.MigratedTransferFeeAuthorityOption || { Immutable: 0, RevokeZeroFee: 1, Creator: 2, Partner: 3 };
  return { transferFeeBasisPoints: n, withheldAuthority: WA.Partner, migratedTransferFeeAuthorityOption: MO.Immutable };
}
/** Build the config transaction the way the installed SDK and the program allow.
 *   hookProgram    → createConfigWithTransferHook (a Curve Guard coin; never with a transfer fee or a fee quote: the program refuses both)
 *   transferFeeBps → createConfig2 (SDK 2.0 + program 0.2.2); refused in words otherwise
 *   quoteNeedsV2   → createConfig2 when available, else refused in words (the quote mint charges a fee or keeps a live fee authority)
 *   otherwise      → createConfig2 when the policy and the program allow (its configs are version 1), createConfig when not
 *  Returns { tx, via } with via one of 'hook' | 'config2' | 'config'. */
export async function buildConfigTx(client, params, { hookProgram = null, transferFeeBps = 0, quoteNeedsV2 = false, sdk = SDK } = {}) {
  if (hookProgram) {
    if (transferFeeBps > 0) throw new Error('a transfer-hook coin cannot also carry a transfer fee (Meteora: create_config_with_transfer_hook takes no fee)');
    if (quoteNeedsV2) throw new Error('a transfer-hook coin cannot be paired with a quote mint that charges a transfer fee (Meteora: create_config_with_transfer_hook refuses it)');
    return { tx: await client.partner.createConfigWithTransferHook({ ...params, transferHookProgram: hookProgram }), via: 'hook' };
  }
  const can2 = hasCreateConfig2(client); const policy = configV2Policy(); const known = programKnowsConfig2();
  if (transferFeeBps > 0 || quoteNeedsV2) {
    if (!can2) throw new Error(`${transferFeeBps > 0 ? 'a transfer fee on the coin' : 'this pair token'} needs Meteora DBC 0.2.2 (create_config2): bump @meteora-ag/dynamic-bonding-curve-sdk to 2.0.0 (the program is live since 2026-10-16)`);
    if (policy === 'never') throw new Error('DBC_CONFIG_V2=0 forbids create_config2, which this launch needs (a transfer fee on the coin or on the pair token)');
    if (known === false) throw new Error('Meteora DBC 0.2.2 is not live on this cluster yet (create_config2 answered "unknown instruction" minutes ago): this launch needs it (the program is live on mainnet since 2026-10-16; check the RPC\'s cluster)');
    return { tx: await client.partner.createConfig2({ ...params, transferFeeParameters: transferFeeBps > 0 ? transferFeeParams(transferFeeBps, sdk) : null }), via: 'config2' };
  }
  const use2 = can2 && (policy === 'always' || (policy === 'auto' && known !== false));
  if (use2) return { tx: await client.partner.createConfig2({ ...params, transferFeeParameters: null }), via: 'config2' };
  return { tx: await client.partner.createConfig(params), via: 'config' };
}
/** The Anchor program behind a client service: `getProgram()` on 1.5.x, the `program` field on 2.0. */
export const programOf = svc => (typeof svc?.getProgram === 'function' ? svc.getProgram() : svc?.program);
/** The DAMM v2 migration metadata PDA (seed "damm_v2" + pool, both generations): 2.0 keeps the helper private. */
export const deriveDammV2MigrationMetadataAddress = pool => (typeof SDK.deriveDammV2MigrationMetadataAddress === 'function' ? SDK.deriveDammV2MigrationMetadataAddress(pool) : PublicKey.findProgramAddressSync([Buffer.from('damm_v2'), new PublicKey(pool).toBuffer()], SDK.DYNAMIC_BONDING_CURVE_PROGRAM_ID)[0]);
/** Is this a transfer-hook program Ember may name on a config: not the default key, not the DBC or token programs, and executable on this cluster. 2.0 dropped the root helper. */
export async function transferHookProgramExecutable(connection, program) {
  if (typeof SDK.validateTransferHookProgramExecutable === 'function') return SDK.validateTransferHookProgramExecutable(connection, program);
  const pk = new PublicKey(program); const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
  if (pk.equals(PublicKey.default) || pk.equals(SDK.DYNAMIC_BONDING_CURVE_PROGRAM_ID) || pk.equals(TOKEN_PROGRAM) || pk.equals(TOKEN_2022_PROGRAM_ID)) return false;
  const info = await connection.getAccountInfo(pk); return Boolean(info?.executable);
}
export { SDK as sdk, MATH as math };
