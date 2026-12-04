import { Link } from 'react-router-dom'
import { t } from '../../lib/i18n'
import { WalletButton } from '../../solana/WalletButton'
import { Glyph } from './Glyph'

/** Disconnected portfolio state. Holdings remain in the original wallet-backed page. */
export function WalletLanding() {
  return <section className="wallet-landing">
    <div className="wallet-landing-art" aria-hidden="true"><span className="wallet-orbit orbit-a" /><span className="wallet-orbit orbit-b" /><div className="wallet-illustration"><Glyph name="wallet" size={60} /><img src="/brand/ember-64.png" alt="" width={38} height={41} /></div><span className="wallet-spark spark-a">✦</span><span className="wallet-spark spark-b">✦</span></div>
    <span className="eyebrow">{t('YOUR LITTLE CORNER OF EMBER')}</span>
    <h1>{t('All your sparks.')}<br /><span className="accent-text">{t('One portfolio.')}</span></h1>
    <p>{t('Your holdings, your launches, and the rewards you earn. Connect your wallet to bring everything together.')}</p>
    <div className="wallet-landing-actions"><WalletButton className="btn btn-cta btn-lg" /><Link to="/w" className="btn btn-ghost btn-lg">{t('Look up an address')}<Glyph name="arrow" size={16} /></Link></div>
    <div className="wallet-landing-note"><Glyph name="shield" size={14} />{t('Your keys stay yours. Connecting does not authorize a transaction.')}</div>
    <div className="wallet-benefits">{[['chart', 'Your holdings', 'Every Ember coin in your wallet.'], ['flame', 'Your creations', 'Track the coins you brought to life.'], ['gift', 'Your rewards', 'See payouts with on-chain receipts.']].map(([icon, title, text]) => <div key={title}><Glyph name={icon as 'chart' | 'flame' | 'gift'} size={20} /><b>{t(title)}</b><small>{t(text)}</small></div>)}</div>
  </section>
}
