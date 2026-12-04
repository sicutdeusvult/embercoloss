// The wallet picker's decisions, kept pure so they can be checked without a browser (tests/wallet-flow.test.mjs) and
// exercised in one (scripts/wallet-smoke.mjs). Nothing here touches React or the adapter packages.

export type Ready = 'Installed' | 'Loadable' | 'NotDetected' | 'Unsupported'
export interface WalletRow { name: string; readyState: Ready }
export const MWA_NAME = 'Mobile Wallet Adapter'
/** Wallet apps whose in-app browser injects a wallet: inside them the page is not "a phone browser without a wallet". */
const WALLET_APP_UA = /Phantom|Solflare|Backpack|OKApp|OKX|BitKeep|Bitget|Trust|CoinbaseWallet|Exodus|Glow|Nightly|MagicEden|Jupiter/i
export const isPhoneUa = (ua: string) => /Android|iPhone|iPad|iPod/i.test(ua)
export const insideWalletApp = (ua: string) => WALLET_APP_UA.test(ua)
/** A phone browser outside a wallet app: no extension can exist there, so the fix is to open the page inside the wallet's own browser. */
export const phoneOutsideWallet = (ua: string) => isPhoneUa(ua) && !insideWalletApp(ua)

export const KNOWN = [
  { name: 'Phantom', url: 'https://phantom.app/download', icon: 'https://phantom.app/img/phantom-icon-purple.png', open: (u: string, o: string) => `https://phantom.app/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(o)}` },
  { name: 'Backpack', url: 'https://backpack.app/download', icon: 'https://backpack.app/icon.png', open: (u: string, o: string) => `https://backpack.app/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(o)}` },
  { name: 'Solflare', url: 'https://solflare.com/download', icon: 'https://solflare.com/favicon.ico', open: (u: string, o: string) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(o)}` },
]

export interface WalletList {
  /** What the modal lists, in order: installed wallets first, then the ones that open a web wallet or the phone's wallet app. */
  rows: (WalletRow & { kind: 'installed' | 'web' | 'phone' })[]
  /** Show the "open this page inside your wallet" deep links (a phone browser with no installed wallet). */
  deepLinks: boolean
  /** Wallets to offer for download (desktop, not installed). */
  missing: typeof KNOWN
}
/**
 * The list a visitor sees. Installed wallets are always listed. A "Loadable" wallet is one that opens a web wallet (Solflare's)
 * or the phone's wallet app (the Mobile Wallet Adapter on Android): shown on desktop and on Android, hidden on a phone
 * browser where it cannot work (iOS Safari). Deep links appear on a phone browser outside a wallet app when nothing is installed.
 */
export function listWallets(rows: WalletRow[], ua: string): WalletList {
  const phone = phoneOutsideWallet(ua); const android = /Android/i.test(ua)
  const installed = rows.filter(w => w.readyState === 'Installed')
  const loadable = rows.filter(w => w.readyState === 'Loadable')
  const out: WalletList['rows'] = installed.map(w => ({ ...w, kind: 'installed' as const }))
  for (const w of loadable) {
    if (w.name === MWA_NAME) { if (android) out.push({ ...w, kind: 'phone' }); continue } /* the Android wallet chooser; on iOS there is no such thing */
    if (!isPhoneUa(ua)) out.push({ ...w, kind: 'web' }) /* Solflare's web wallet: fine on desktop, a dead end on any phone (inside a wallet app or not) */
  }
  const names = new Set(installed.map(w => w.name.toLowerCase()))
  const missing = phone ? [] : KNOWN.filter(k => ![...names].some(n => n.includes(k.name.toLowerCase())))
  return { rows: out, deepLinks: phone && installed.length === 0, missing }
}
/** What a row's label says under the wallet's name. */
export const rowHint = (kind: 'installed' | 'web' | 'phone') => kind === 'installed' ? 'Detected' : kind === 'phone' ? 'Wallet app on this phone' : 'Opens the web wallet'

export type PendingAction = 'wait' | 'connect' | 'done' | 'dropped' | 'timeout'
/**
 * The step after a wallet was picked. The provider applies the selection asynchronously and, with autoConnect on, may start
 * a connection of its own; the button must connect exactly once, and must never stay disabled when the provider drops the
 * selection (a silent auto-connect that failed, a cancel in the wallet) or the wallet never answers.
 */
/* ui.300: two minutes, not twenty-five seconds. Phantom's first-time prompts (and its "site under review, proceed anyway"
   interstitial) routinely took longer than the old window; the site then let go of the selection and the wallet's late
   approval landed on nothing, which read as "connect did nothing" until a refresh auto-connected. */
export const CONNECT_TIMEOUT_MS = 120_000
export function pendingAction({ pending, since, selected, connecting, connected, now, timeoutMs = CONNECT_TIMEOUT_MS, settleMs = 1_500 }: {
  pending: string | null; since: number; selected: string | null; connecting: boolean; connected: boolean; now: number; timeoutMs?: number; settleMs?: number
}): PendingAction {
  if (!pending) return 'wait'
  if (selected === pending && connected) return 'done'
  if (selected !== pending) return now - since > settleMs ? 'dropped' : 'wait' /* the selection takes a render to apply; after that, a different or empty selection means the provider let go of it */
  if (now - since > timeoutMs) return 'timeout'
  return connecting ? 'wait' : 'connect'
}
/** Wallet errors in plain words. Phantom's domain block is named so the visitor knows what to do rather than reading "Request blocked". */
export function connectError(e: unknown): string {
  const m = String((e as Error)?.message || e || '')
  if (/blocked|malicious|unsafe/i.test(m)) return 'Phantom blocked this request as a precaution while our domain is under its review. Choose "Proceed anyway" in Phantom, or connect with Solflare or Backpack.'
  if (/user rejected|rejected the request|cancel|denied|declined/i.test(m)) return 'You cancelled in the wallet.'
  if (/not ready|not detected|not installed/i.test(m)) return 'That wallet is not installed in this browser.'
  if (/already pending|pending request|request in progress/i.test(m)) return 'The wallet is still showing an earlier request. Open it, answer that one, then try again.'
  return (m || 'Connection was cancelled.').slice(0, 140)
}
