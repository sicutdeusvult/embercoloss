import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { t } from '../lib/i18n'
import { useDocumentTitle } from '../lib/hooks'
import { config } from '../lib/config'

export const LEGAL = { company: 'Ember', site: 'https://embercurve.fun', email: 'ember@embercurve.fun', x: 'https://x.com/embercurve', xHandle: '@embercurve', updated: '2026-09-14' }

function Legal({ title, intro, sections }: { title: string; intro: string; sections: Array<[string, string[]]> }) {
  useDocumentTitle(`${title} · ${config.siteName}`)
  return <div className="wrap page legal"><h1>{title}</h1><p className="muted">{t('Last updated {d}', { d: LEGAL.updated })} · {LEGAL.site}</p><p>{intro}</p>
    {sections.map(([h, ps]) => <section key={h}><h2>{h}</h2>{ps.map((p, i) => <p key={i}>{p}</p>)}</section>)}
    <p className="muted">{t('Questions: {e}', { e: LEGAL.email })} · <a href={LEGAL.x} target="_blank" rel="noreferrer">{LEGAL.xHandle}</a></p></div>
}

export function PrivacyPage() {
  return <Legal title={t('Privacy Policy')} intro={t('This policy explains what Ember (embercurve.fun) collects when you use the site, how it is used, and who it is shared with. Ember is a non-custodial interface to public Solana programs; most of what you do here is public blockchain data by nature.')} sections={[
    [t('What we collect'), [
      t('Wallet addresses you connect or paste, and the public on-chain activity tied to them (launches, trades, payouts, votes). This data is public on Solana; we index it to show it to you.'),
      t('If you sign in with X: your X username, display name, profile picture and X user ID, provided by Privy after you authorise the login. We do not receive your X password or private messages.'),
      t('Technical data needed to run the site: IP address, browser type, pages requested, and error logs, kept in server logs for a short time.'),
      t('Preferences stored in your browser (language, theme, watchlist, cookie choice). These stay on your device.'),
    ]],
    [t('How we use it'), [
      t('To operate the launchpad: show markets, route fee payouts to the wallets and @handles creators chose, run the Council and the notification bell.'),
      t('To link an X account to a wallet so fee shares sent to an @handle can be claimed, and to show a creator\'s @handle on the coins they launch.'),
      t('To keep the site secure and reliable: rate limiting, abuse prevention, debugging.'),
      t('We do not sell personal data and we do not build advertising profiles.'),
    ]],
    [t('Third parties we share data with'), [
      t('X (Twitter): when you use Sign in with X, X and Privy process your login. Pages may contain X embeds or share buttons; opening them sends your request to X, which may set its own cookies and pixels under X\'s privacy policy.'),
      t('Privy (privy.io): authentication and embedded wallet provider for X sign-in. Privy stores your X identity and manages the wallet keys under its own privacy policy.'),
      t('Solana RPC and data providers (Helius, GetBlock, QuickNode, Jupiter, Meteora): every on-chain read and transaction you send passes through public infrastructure; they see your wallet address and IP.'),
      t('Hosting (Render) and image storage (IPFS via our upload service) for the site and coin artwork.'),
    ]],
    [t('Cookies and tracking'), [
      t('Ember itself uses only essential storage: your preferences and a session token when you sign in with X. We do not run advertising pixels. X embeds and Sign in with X may set third-party cookies or pixels; the cookie notice lets you keep those off until you choose to use them.'),
    ]],
    [t('Your rights'), [
      t('You can disconnect a wallet or sign out of X at any time; unlinking an X account removes the @handle from your coins. Blockchain data cannot be deleted. For access, correction or deletion of the data we hold off-chain, email {e}.', { e: LEGAL.email }),
      t('EU/UK users: we rely on legitimate interest to operate the service and on your consent for third-party cookies. You can withdraw consent from the cookie notice at the bottom of any page.'),
    ]],
    [t('Changes'), [t('We update this page when the service changes and note the date at the top.')]],
  ]} />
}

export function TermsPage() {
  return <Legal title={t('Terms of Service')} intro={t('By using embercurve.fun you agree to these terms. If you do not agree, do not use the site.')} sections={[
    [t('What Ember is'), [
      t('Ember is a software interface to Meteora\'s Dynamic Bonding Curve and DAMM v2 programs on Solana. Coins are created by their creators, not by Ember. Ember is the fee partner on pools launched here and routes fees according to rules the creator chose at launch and holders may change by vote.'),
      t('Ember is non-custodial. You control your wallet and sign every transaction. The keeper wallet holds fees only while routing them, and every payout is a public transaction.'),
    ]],
    [t('Risks'), [
      t('Crypto assets are volatile and can lose all value. Bonding curves, buybacks, lotteries, leveraged positions and any other module can result in loss. Nothing on this site is investment, financial, legal or tax advice. Do your own research and never risk more than you can afford to lose.'),
      t('Smart contracts and infrastructure can fail. Ember provides the service as is, without warranties, and is not liable for losses arising from blockchain congestion, program bugs, third-party outages, or your own transactions.'),
    ]],
    [t('Your responsibilities'), [
      t('You are responsible for complying with the laws of your jurisdiction, including any restrictions on crypto assets, gambling-like features or securities. Tokenized stocks on Ember are issued by third parties under their own terms.'),
      t('You may not use Ember to launch coins that infringe others\' rights, impersonate people or brands, or defraud users. We may hide such coins from the interface; the on-chain assets remain.'),
      t('Automated abuse, exploitation of bugs, or attempts to interfere with the service are prohibited.'),
    ]],
    [t('Fees'), [t('Trading taxes are set per coin (1–3%) and split between the creator side, the platform and Meteora; the exact split is shown on every coin page. Ember charges no launch fee beyond Solana network costs.')]],
    [t('Governing law'), [t('These terms are governed by the laws applicable to the operator\'s place of business. Disputes are handled in that jurisdiction unless mandatory consumer law says otherwise.')]],
    [t('Contact'), [t('Questions about these terms: {e}.', { e: LEGAL.email })]],
  ]} />
}

export function ContactPage() {
  useDocumentTitle(`${t('Contact')} · ${config.siteName}`)
  return <div className="wrap page legal"><h1>{t('Contact')}</h1>
    <p>{t('Ember is the team behind embercurve.fun. Reach us any of these ways; we answer within a business day.')}</p>
    <div className="card" style={{ padding: 18, maxWidth: 560 }}>
      <div className="row"><span>{t('Email')}</span><b><a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a></b></div>
      <div className="row"><span>X</span><b><a href={LEGAL.x} target="_blank" rel="noreferrer">{LEGAL.xHandle}</a></b></div>
      <div className="row"><span>{t('Website')}</span><b><a href={LEGAL.site}>embercurve.fun</a></b></div>
      <div className="row"><span>{t('Business')}</span><b>Ember · embercurve.fun</b></div>
    </div>
    <p className="muted" style={{ marginTop: 14 }}>{t('For a specific coin, include its contract address. For a payout question, include your wallet address. "Did I get paid?" on the site shows every payout with its transaction.')}</p>
    <p><Link to="/privacy">{t('Privacy Policy')}</Link> · <Link to="/terms">{t('Terms of Service')}</Link></p></div>
}

/** Cookie / tracking notice. Essential storage is always on; third-party (X embeds, Sign in with X) waits for consent. */
export function CookieNotice() {
  const [choice, setChoice] = useState<string>(() => { try { return localStorage.getItem('ember-cookies') || '' } catch { return '' } })
  useEffect(() => { try { if (choice) localStorage.setItem('ember-cookies', choice) } catch {} }, [choice])
  if (choice) return null
  return <div className="cookie card" role="dialog" aria-live="polite">
    <div><b>{t('Cookies & tracking')}</b><div className="muted" style={{ fontSize: 12.5 }}>{t('Ember uses essential storage only. Sign in with X and X embeds may set third-party cookies or pixels. Choose what you allow.')} <Link to="/privacy">{t('Privacy Policy')}</Link></div></div>
    <div className="hstack" style={{ gap: 8 }}><button type="button" className="btn btn-ghost" onClick={() => setChoice('essential')}>{t('Essential only')}</button><button type="button" className="btn btn-cta" onClick={() => setChoice('all')}>{t('Allow all')}</button></div>
  </div>
}
export const cookieChoice = () => { try { return localStorage.getItem('ember-cookies') || '' } catch { return '' } }
