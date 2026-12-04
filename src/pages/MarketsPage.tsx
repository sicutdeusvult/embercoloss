import { Link, useSearchParams } from 'react-router-dom'
import { MarketExplorer } from '../components/redesign/MarketExplorer'
import { Glyph } from '../components/redesign/Glyph'
import { useData, useDocumentTitle } from '../lib/hooks'
import { t } from '../lib/i18n'
import { config } from '../lib/config'
import { Billboard } from '../components/Floor' /* 🏛 ui.270: the Billboard strip, a seat paid for by a coin's own fees (ui.332: it moved here from Discover) */
import { isHearth } from '../lib/look'
import { HearthMarkets } from '../components/look/HearthMarkets'
export default function MarketsPage() {
  useDocumentTitle(`Markets · ${config.siteName}`)
  const { markets, error, loading } = useData(); const [sp] = useSearchParams()
  if (isHearth()) return <HearthMarkets initialView={sp.get('view') === 'watch' ? 'watch' : 'all'} /> /* the Hearth look draws its own markets: figures, the trending five, flame charts; the filters are the shared ones */
  return <div className="wrap page redesigned-page markets-wide"><div className="page-heading"><div><span className="eyebrow">{t('THE EMBER ECOSYSTEM')}</span><h1>{t('Find your next spark')}<span className="coral-dot">.</span></h1><p>{t('Every coin. Every pair. A whole world of possibilities.')}</p></div><Link to="/launch" className="btn btn-cta"><Glyph name="plus" />{t('Create a coin')}</Link></div>{config.demo && <div className="demo-notice"><Glyph name="info" size={15} />{t('Preview environment. Market data is illustrative; real transactions are disabled.')}</div>}<Billboard /><MarketExplorer markets={markets} loading={loading} error={error} initialView={sp.get('view') === 'watch' ? 'watch' : 'all'} /></div>
}
