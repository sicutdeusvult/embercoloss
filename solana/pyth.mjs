// Pyth's on-chain push oracle, read through Ember's own RPC: the sponsored BTC / SOL / ETH price-feed accounts and the PriceUpdateV2
// decoder. YOLO (solana/yolo-venue.mjs, chainMark) reads a mark from here when Hermes has no key; nothing else is needed, no third party.
// The feed ids are Pyth's (hex); each is env-overridable (SOLANA_PYTH_FEED_BTC=<hex> / SOLANA_PYTH_ACCOUNT_BTC=<address>, also SOL and ETH).
import { PublicKey } from '@solana/web3.js';

/** Pyth's push oracle on mainnet; a sponsored price feed account is PDA([shard 0 u16 LE, feed id], push oracle). */
export const PYTH_PUSH_ORACLE = new PublicKey(String(process.env.SOLANA_PYTH_PUSH_ORACLE || 'pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT').trim());
const FEED_DEFAULTS = { btc: { label: 'BTC/USD', id: 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43', account: '4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo' }, sol: { label: 'SOL/USD', id: 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d', account: '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE' }, eth: { label: 'ETH/USD', id: 'ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace', account: '42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC' } };
export function pythFeedAccount(feedIdHex, shard = 0) { const sh = Buffer.alloc(2); sh.writeUInt16LE(shard); return PublicKey.findProgramAddressSync([sh, Buffer.from(feedIdHex, 'hex')], PYTH_PUSH_ORACLE)[0]; }
/** The feeds: { btc, sol, eth } → { label, id (hex), account }. Env overrides are read at call time. */
export function pythFeeds() {
  const out = {}; for (const [k, d] of Object.entries(FEED_DEFAULTS)) { const id = String(process.env[`SOLANA_PYTH_FEED_${k.toUpperCase()}`] || d.id).trim().replace(/^0x/, '').toLowerCase(); const acct = String(process.env[`SOLANA_PYTH_ACCOUNT_${k.toUpperCase()}`] || '').trim() || (id === d.id ? d.account : pythFeedAccount(id).toBase58()); out[k] = { label: d.label, id, account: acct }; }
  return out;
}
/** A Pyth PriceUpdateV2 account → { price (bigint, 1e-8 units), expo, publishTime, conf, feedId } or null when it is not one, or not the feed asked for. */
export function decodePyth(d, feedIdHex) {
  if (!d || d.length < 101) return null; const b = Buffer.from(d); const m = b[40] === 0 ? 42 : 41; if (b.length < m + 60) return null;
  if (feedIdHex && b.subarray(m, m + 32).toString('hex') !== String(feedIdHex).toLowerCase()) return null;
  const raw = b.readBigInt64LE(m + 32); const conf = b.readBigUInt64LE(m + 40); const expo = b.readInt32LE(m + 48); const publishTime = Number(b.readBigInt64LE(m + 52));
  let price = raw; let e = expo; while (e < -8) { price /= 10n; e++; } while (e > -8) { price *= 10n; e--; }
  return { price, expo, publishTime, conf, feedId: b.subarray(m, m + 32).toString('hex') };
}
