import { Link } from 'react-router-dom'
import { t } from '../lib/i18n'
import { config } from '../lib/config'
import { useDocumentTitle } from '../lib/hooks'
import { ArenaTable } from '../components/Conviction'
import { ModeIcon } from '../components/ui'

/** /arena - the Conviction leaderboard: coins backed by a live position, ranked by profit paid to holders. */
export default function ArenaPage() {
  useDocumentTitle(`${t('Conviction Arena')} · ${config.siteName}`)
  return <div className="wrap page">
    <div className="section-h"><h1><ModeIcon mode="perp" size={30} /> {t('Conviction Arena')}</h1><span className="muted">{t('coins backed by a live position · ranked by profit paid to holders · updates every 5 min')}</span></div>
    <p className="muted" style={{ maxWidth: 720, marginTop: -6 }}>{t('Every coin here chose the Conviction module: its fees become collateral for a position on Jupiter Perps, long or short the asset it believes in (SOL, ETH or wBTC). Every +25% is harvested and paid out: 50% to holders, 30% to buy & burn the coin, 20% to burn $EMBER. The ones that are underwater keep adding collateral until the market turns; the ones that get liquidated rebuild from fresh fees.')}</p>
    <ArenaTable />
    <p className="muted" style={{ fontSize: 13, marginTop: 14 }}>{t('Leverage cuts both ways. A Base-tier position on the wrong side of a big move can be liquidated by the venue; nothing here is financial advice.')} <Link to="/launch">{t('Launch a Conviction coin →')}</Link></p>
  </div>
}
