/* 📐 /basis: every perpetual on Phoenix against the index it tracks, what funding pays and to whom, what your size costs on the real
   book, and how far a position sits from its liquidation in days of the market's own movement. Three views of one board (the desk,
   Carry, how the numbers are made) and a page per market at /basis/<asset> with the ticket and the guarded open.
   The figures are Phoenix's, read by this server from its public API (no key); a server that cannot reach it shows why and not one
   number. Components: components/Basis*.tsx. */
import { NavLink, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { config } from '../lib/config'
import { useDocumentTitle, usePoll } from '../lib/hooks'
import { Skel } from '../components/ui'
import { Board, SourceNote } from '../components/Basis'
import { MarketView } from '../components/BasisMarket'
import { CarryView, Method } from '../components/BasisCarry'

type View = 'board' | 'carry' | 'method'
const VIEWS: Array<{ id: View; to: string; label: string }> = [{ id: 'board', to: '/basis', label: 'The desk' }, { id: 'carry', to: '/basis/carry', label: 'Carry' }, { id: 'method', to: '/basis/method', label: 'How it is made' }]

export default function BasisPage({ view = 'board' }: { view?: View }) {
  const { market } = useParams(); useDocumentTitle(`${market ? `${market.toUpperCase()} · ` : ''}${t('Basis')} · ${config.siteName}`)
  const r = usePoll(() => api.basis(), 6000, [], !market); const d = r.data
  if (market) return <div className="wrap page bss"><MarketView id={market} /></div>
  return <div className="wrap page bss">
    <header className="page-heading bss-heading">
      <div><h1>{t('Basis')}</h1><p>{t('Every perpetual on Phoenix against the index it tracks: the gap, what funding pays and to whom, what your size costs on the real book, and how far a position sits from its liquidation.')}</p></div>
    </header>
    {d && d.live ? <SourceNote s={d.source} /> : null}
    <nav className="tabs bss-tabs" aria-label={t('Basis views')}>{VIEWS.map(v => <NavLink key={v.id} to={v.to} end className={({ isActive }) => (isActive ? 'on' : '')}>{t(v.label)}</NavLink>)}</nav>
    {!d ? (r.error ? <div className="bss-off"><h2>{t('The desk did not answer')}</h2><p>{r.error}</p><button type="button" className="btn btn-soft" onClick={r.refresh}>{t('Try again')}</button></div> : <div className="bss-loading"><Skel h={64} /><Skel h={44} /><Skel h={360} /></div>)
      : !d.live ? <div className="bss-off"><h2>{t('The desk cannot be read right now')}</h2><p>{d.reason}</p><button type="button" className="btn btn-soft" onClick={r.refresh}>{t('Try again')}</button><p className="bss-fine">{t('Without live data this page shows nothing: no sample prices, no made-up funding.')}</p></div>
      : view === 'carry' ? <CarryView b={d} /> : view === 'method' ? <Method b={d} /> : <Board b={d} />}
  </div>
}
