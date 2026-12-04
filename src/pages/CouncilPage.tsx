import { t } from '../lib/i18n'
import { config } from '../lib/config'
import { useDocumentTitle } from '../lib/hooks'
import { CouncilFeed } from '../components/Council2'

/** /council - every open vote across Ember, closing soonest first. */
export default function CouncilPage() {
  useDocumentTitle(`${t('Council')} · ${config.siteName}`)
  return <div className="wrap page">
    <div className="section-h"><h1>🏛️ {t('Council')}</h1><span className="muted">{t('every open vote on the site · results apply the moment a window ends')}</span></div>
    <p className="muted" style={{ maxWidth: 720, marginTop: -6 }}>{t('Holders govern their coins here: switch the fee module, change the holder share, hand the creator side to a new leader (CTO), pause or resume the creator side, update the links, and on a fomode👀 coin change the trader, send the fees to the holders or leave fomode. Signed votes, no gas. Weight is the smaller of your balance when you voted and when the vote closes.')}</p>
    <CouncilFeed />
  </div>
}
