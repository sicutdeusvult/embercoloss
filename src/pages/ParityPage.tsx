/* ⚖️ /parity: what every tokenized stock on Solana costs against the share it stands for. Five views of one board (the desk, the
   movers laid over it, the Discount Window tried on it, a wallet's stocks, how the numbers are made) and a page per token at
   /parity/<symbol or mint>.
   The token side of every figure is Coingecko's (onchain prices, pools, depth, volume, trades, the real-world-asset map), read by this
   server with its own key; a server without a key shows why the desk is off and not one number. Components: components/Parity*.tsx. */
import { NavLink, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { config } from '../lib/config'
import { useDocumentTitle, usePoll } from '../lib/hooks'
import { Skel } from '../components/ui'
import { Board, FixtureNote, SessionPill } from '../components/Parity'
import { AssetView } from '../components/ParityAsset'
import { Movers } from '../components/ParityMovers'
import { Method, WindowSim } from '../components/ParityWindow'
import { Wallets } from '../components/ParityWallet'

type View = 'board' | 'movers' | 'window' | 'mine' | 'method'
const VIEWS: Array<{ id: View; to: string; label: string }> = [{ id: 'board', to: '/parity', label: 'The desk' }, { id: 'movers', to: '/parity/movers', label: 'Movers' }, { id: 'window', to: '/parity/window', label: 'Discount Window' }, { id: 'mine', to: '/parity/wallet', label: 'Wallets' }, { id: 'method', to: '/parity/method', label: 'How it is made' }]

export default function ParityPage({ view = 'board' }: { view?: View }) {
  const { asset } = useParams(); useDocumentTitle(`${asset ? `${asset} · ` : ''}${t('Parity')} · ${config.siteName}`)
  const r = usePoll(() => api.parity(), 20_000, [], !asset); const d = r.data
  if (asset) return <div className="wrap page pty"><AssetView id={asset} /></div>
  return <div className="wrap page pty">
    <header className="page-heading pty-heading">
      <div><h1>{t('Parity')}</h1><p>{t('What every tokenized stock on Solana costs against the share it stands for, pool by pool, and how much of it you can buy before you move it.')}</p></div>
      {d && d.live ? <SessionPill session={d.session} /> : null}
    </header>
    {d && d.live ? <FixtureNote a={d.attribution} /> : null}
    <nav className="tabs pty-tabs" aria-label={t('Parity views')}>{VIEWS.map(v => <NavLink key={v.id} to={v.to} end={v.id !== 'mine' /* a wallet's own page (/parity/wallet/<address>) is still this tab */} className={({ isActive }) => (isActive ? 'on' : '')}>{t(v.label)}</NavLink>)}</nav>
    {!d ? (r.error ? <div className="pty-off"><h2>{t('The desk did not answer')}</h2><p>{r.error}</p><button type="button" className="btn btn-soft" onClick={r.refresh}>{t('Try again')}</button></div> : <div className="pty-loading"><Skel h={130} /><Skel h={44} /><Skel h={320} /></div>)
      : !d.live ? <div className="pty-off">
        <h2>{d.code === 'NO_KEY' ? t('The desk is off on this server') : t('The desk cannot be read right now')}</h2><p>{d.reason}</p>
        {d.code === 'NO_KEY' ? <ol><li>{t('Get a Coingecko API key (any paid plan, or the free Demo plan).')}</li><li>{t('Put it in the server’s environment as COINGECKO_API_KEY (a line in .env works).')}</li><li>{t('Restart the server. The desk is live at once, on the demo too.')}</li></ol> : <button type="button" className="btn btn-soft" onClick={r.refresh}>{t('Try again')}</button>}
        <p className="pty-fine">{t('Without live data this page shows nothing: no sample prices, no made-up gaps.')}</p>
      </div>
      : view === 'movers' ? <Movers b={d} /> : view === 'window' ? <WindowSim b={d} /> : view === 'mine' ? <Wallets b={d} /> : view === 'method' ? <Method b={d} /> : <Board b={d} />}
  </div>
}
