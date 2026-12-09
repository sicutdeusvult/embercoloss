// 🪝 ui.193 Solana Actions (Blinks): buy any Ember coin from a tweet, a Telegram bot, a wallet, any Blink client. The spec (dialect, v2):
//   GET  /api/actions/buy/<mint>            → the action: icon, title, description, the buttons (preset amounts + a free amount)
//   POST /api/actions/buy/<mint>?amount=N   → { account } in, { transaction } out: the same unsigned swap Ember's own trade panel signs
//   GET  /actions.json                      → maps the public coin page (/t/<mint>) to the action, so the page URL itself unfurls as a Blink
// Ember builds the transaction (the same curve swap the trade panel signs); a refused pre-check comes back as the Blink's error message, before anyone signs. Pure where it can be (tests).
import { PublicKey } from '@solana/web3.js';

export const ACTION_VERSION = '2.4';
export const BLOCKCHAIN_IDS = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'; /* CAIP-2 mainnet */
/** The headers every action response carries: open CORS (any Blink client), the spec's version and chain ids. */
export const ACTION_HEADERS = {
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization, content-encoding, accept-encoding, x-accept-action-version, x-accept-blockchain-ids',
  'access-control-expose-headers': 'x-action-version, x-blockchain-ids', 'x-action-version': ACTION_VERSION, 'x-blockchain-ids': BLOCKCHAIN_IDS, 'cache-control': 'no-store',
};
/** actions.json: the public coin page and the API path both resolve to the action. */
export const ACTIONS_JSON = { rules: [{ pathPattern: '/t/*', apiPath: '/api/actions/buy/*' }, { pathPattern: '/api/actions/**', apiPath: '/api/actions/**' }] };
/** The preset buttons for a quote token: SOL in SOL, stables in units, anything else in units too. Pure. */
export function presetsFor(quoteTicker) { const t = String(quoteTicker || 'SOL').toUpperCase(); return t === 'SOL' ? [0.1, 0.5, 1] : ['USDC', 'USDT', 'USD1', 'PYUSD'].includes(t) ? [10, 50, 100] : [1, 10, 100]; }
/** The action a GET answers for a coin row (the market row Ember serves). Pure. `base` is the site origin, `image` an absolute image URL or ''. */
export function buyAction(m, { base, image = '' }) {
  const q = String(m.quoteTicker || 'SOL'); const api = `${base}/api/actions/buy/${m.mint}`; const onDlmm = m.engine === 'dlmm'; /* 🟣 a coin in a DLMM Pro launch pool graduates inside it: the same pool, the same swap, before and after */ const lifted = Boolean(m.graduated) && !onDlmm;
  const title = `Buy $${m.symbol} on Ember`; const description = `${m.name} · ${m.quoteTicker} pair · ${m.mode || 'keep'} module. ${lifted ? 'Graduated: trade it on Jupiter or DAMM v2.' : onDlmm && m.graduated ? `Graduated, and trading in its own Meteora DLMM Pro pool at $${Math.round(Number(m.marketCapUsd || 0)).toLocaleString()} market cap. Ember builds the swap.` : `Live on its curve at $${Math.round(Number(m.marketCapUsd || 0)).toLocaleString()} market cap. Ember builds the swap.`}`.trim();
  const icon = image || `${base}/brand/ember.png`;
  if (lifted) return { type: 'action', icon, title, description, label: 'Graduated', disabled: true, error: { message: `$${m.symbol} completed its curve: trade it on Jupiter or its DAMM v2 pool.` } };
  const actions = [...presetsFor(q).map(a => ({ type: 'transaction', label: `${a} ${q}`, href: `${api}?amount=${a}` })), { type: 'transaction', label: `Buy $${m.symbol}`, href: `${api}?amount={amount}`, parameters: [{ type: 'number', name: 'amount', label: `${q} to spend`, required: true, min: 0 }] }];
  return { type: 'action', icon, title, description, label: `Buy $${m.symbol}`, links: { actions } };
}
/** A POST body's account, validated. */
export function accountOf(body) { try { return new PublicKey(String(body?.account || '').trim()).toBase58(); } catch { return ''; } }
/** The raw amount of the quote token for a POST, or 0n for a bad input. Pure. */
export function rawAmount(amount, quoteDecimals) { const n = Number(amount); if (!Number.isFinite(n) || n <= 0 || n > 1e9) return 0n; return BigInt(Math.round(n * 10 ** Number(quoteDecimals || 9))); }
/** The POST answer for a prepared swap. Pure. */
export const postResponse = (prepared, m, amount) => ({ type: 'transaction', transaction: prepared.transaction, message: `Buying $${m.symbol} with ${amount} ${m.quoteTicker}${prepared.quote?.amountOut ? ` · about ${(Number(prepared.quote.amountOut) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 0 })} $${m.symbol}` : ''}` });
