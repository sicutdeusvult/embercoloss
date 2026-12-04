import { TOKEN, TOKEN2022, SYSTEM, SOL, USDC, decimalRaw } from '../solana/emberwallet-core.mjs';
export { TOKEN, TOKEN2022, SYSTEM, SOL, USDC };
export const W = 'keeper', E = 'EMBER', ATA = 'keeper-ember', POOL = 'pool-ember', INPUT = 'input-mint', RWA = 'RWA-8-decimals';
export const SINCE = Date.parse('2026-09-09T00:00:00Z') / 1000;
export const bal = (accountIndex, mint, owner, amount, decimals = 6) => ({ accountIndex, mint, owner, uiTokenAmount: { amount: decimalRaw(amount, decimals), decimals, uiAmount: Number(amount) } });
export const transfer = (source, destination, amount, mint = E, decimals = 6, programId = TOKEN) => ({ programId, program: programId === TOKEN2022 ? 'spl-token-2022' : 'spl-token', parsed: { type: 'transferChecked', info: { source, destination, mint, tokenAmount: { amount: decimalRaw(amount, decimals), decimals } } } });
export const burn = (account, amount, mint = E, programId = TOKEN) => ({ programId, program: 'spl-token', parsed: { type: 'burnChecked', info: { account, mint, tokenAmount: { amount: decimalRaw(amount), decimals: 6 } } } });
export const rootSwap = { programId: 'a-real-router-id-is-not-required-by-the-parser', parsed: { type: 'swap', info: {} } };
export function tx({ keys = [W, ATA, POOL], pre = [], post = [], outer = [], inner = [], preL, postL, fee = 5000, at = SINCE + 100, signature, err = null, version = 'legacy', logs = [] } = {}) {
  const defaults = keys.map(k => k === W ? 10_000_000_000 : 2_039_280), after = [...defaults]; if (keys[0] === W) after[0] -= fee;
  return { blockTime: at, slot: at, version, transaction: { signatures: signature ? [signature] : [], message: { accountKeys: keys.map(pubkey => ({ pubkey })), instructions: outer } }, meta: { err, fee, preTokenBalances: pre, postTokenBalances: post, preBalances: preL || defaults, postBalances: postL || after, innerInstructions: inner, logMessages: logs } };
}
export function swap({ input = USDC, inputDecimals = 6, amount = '4000', ember = '12345.000001', account = ATA, burnAll = false, at = SINCE + 100, signature, extraOuter = [], feePayer = W } = {}) {
  const keys = feePayer === W ? [W, account, POOL, 'keeper-input', 'pool-input'] : [feePayer, W, account, POOL, 'keeper-input', 'pool-input'];
  const i = k => keys.indexOf(k);
  return tx({ keys, signature, at,
    pre: [bal(i(account), E, W, 0), bal(i(POOL), E, 'pool', ember), bal(i('keeper-input'), input, W, amount, inputDecimals), bal(i('pool-input'), input, 'pool', 0, inputDecimals)],
    post: [bal(i(account), E, W, burnAll ? 0 : ember), bal(i(POOL), E, 'pool', 0), bal(i('keeper-input'), input, W, 0, inputDecimals), bal(i('pool-input'), input, 'pool', amount, inputDecimals)],
    outer: [rootSwap, ...(burnAll ? [burn(account, ember)] : []), ...extraOuter],
    inner: [{ index: 0, instructions: [transfer('keeper-input', 'pool-input', amount, input, inputDecimals), transfer(POOL, account, ember)] }],
  });
}
export const burning = (signature, at = SINCE + 100) => tx({ signature, at, pre: [bal(1, E, W, 100)], post: [bal(1, E, W, 99)], outer: [burn(ATA, 1)] });
export function rpcHistory(rows, transactions, { pageCap = Infinity, fail = new Map(), calls = [] } = {}) {
  return {
    async fetchSignatures(address, opts) {
      calls.push({ method: 'signatures', address, ...opts });
      const all = typeof rows === 'function' ? rows(address) : rows;
      let i = opts.before ? all.findIndex(r => r.signature === opts.before) + 1 : 0;
      if (opts.before && i === 0) throw new Error('unknown cursor');
      return all.slice(i, i + Math.min(opts.limit, pageCap));
    },
    async fetchTransactions(sigs) {
      calls.push({ method: 'transactions', sigs });
      return sigs.map(s => { const n = fail.get(s) || 0; if (n) { fail.set(s, n - 1); return null; } return transactions[s] || null; });
    },
  };
}
