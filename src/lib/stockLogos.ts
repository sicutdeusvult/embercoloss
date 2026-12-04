/** Local, offline-safe stock identity assets. Only registered quote records are used for pairing. */
const LOGOS: Record<string, string> = {
  AAPL: 'apple', NVDA: 'nvidia', TSLA: 'tesla', MSFT: 'microsoft', GOOGL: 'google', GOOG: 'google',
  AMZN: 'amazon', META: 'meta', COIN: 'coinbase', HOOD: 'robinhood', SPY: 'spy', QQQ: 'spy', TQQQ: 'spy',
  BTC: 'bitcoin', ETH: 'ethereum', WETH: 'ethereum',
}
/** Locally bundled PNG logos, keyed by ticker (issuer-provided art in public/quote-logos). Some tokens were registered with a
 *  mint-derived ticker (SEEKER shows as SKRb, INJ as 1NJMq), so both the intended ticker and that raw one map to the same file. */
const PNG_LOGOS: Record<string, string> = {
  WIF: 'wif', PENGU: 'pengu', POPCAT: 'popcat', TRUMP: 'trump',
  FARTCOIN: 'fartcoin', PNUT: 'pnut', MOODENG: 'moodeng', JUP: 'jup',
  SEEKER: 'seeker', SKRB: 'seeker', CARD: 'card', INJ: 'inj', '1NJMQ': 'inj',
}
export function localStockLogo(ticker?: string | null) {
  const upper = (typeof ticker === 'string' ? ticker : '').trim().toUpperCase() /* asked for every avatar: a missing ticker has no logo, it does not throw */
  if (upper === 'SOL') return '/quote-logos/sol.svg'
  if (upper === 'USDC') return '/quote-logos/usdc.svg'
  if (upper === 'USDG') return '/quote-logos/usdg.svg' /* Global Dollar */
  if (upper === 'EMBER') return '/brand/ember-192.png'
  if (PNG_LOGOS[upper]) return `/quote-logos/${PNG_LOGOS[upper]}.png`
  const key = upper.replace(/(X|ON|PRE)$/, '')
  const name = LOGOS[upper] || LOGOS[key]
  return name ? `/quote-logos/stocks/${name}.svg` : undefined
}
