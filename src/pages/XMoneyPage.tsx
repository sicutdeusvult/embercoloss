// 💵 /xmoney (ui.119): what X Money has paid, to whom, what is waiting, and the opt-out for handles that would rather not be paid.
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { useDocumentTitle, usePoll } from '../lib/hooks'
import { config } from '../lib/config'
import { usd, NONE } from '../lib/format'
import { PayoutRows, XMoneyOptOut, XMONEY_COLOR } from '../components/XMoney'

const money = (n: number) => usd(n, { compact: false })
export default function XMoneyPage() {
  useDocumentTitle(`${t('Paid on X Money')} · ${config.siteName}`)
  const r = usePoll(() => api.xmoney(), 30_000); const d = r.data
  return <div className="wrap page paid xmoney-page">
    <div className="hero small" style={{ textAlign: 'center' }}>
      <h1>{t('Paid on')} <span className="grad">X Money</span></h1>
      <p className="muted" style={{ maxWidth: 640, margin: '6px auto 0' }}>{t('A creator names any X handle when the coin launches. Every trade of that coin pays the handle, in dollars: the fees are swapped to USDC every round and booked under the handle, and at each milestone ({ms}, then every $1,000) the keeper sends the balance on-chain, straight to the wallet MoonPay\'s PayBox links to that X account, with the transaction as the public receipt.', { ms: (d?.totals.milestones || [5, 10, 20, 50, 100, 250, 500, 1000]).map(x => `$${x}`).join(', ') })}</p>
      <p className="fine" style={{ maxWidth: 640, margin: '8px auto 0' }}>{t('Ember keeps {c}% of the module side; the other {n}% is the handle\'s. To claim, the handle opens the PayBox app, connects their X account and turns on "Let people pay me" (it is off by default); until then the money waits here, booked, and goes out the day they do.', { c: Math.round((d?.totals.cutBps ?? 3000) / 100), n: 100 - Math.round((d?.totals.cutBps ?? 3000) / 100) })} <Link to="/launch">{t('Launch a coin that pays someone')}</Link></p>
    </div>
    {d ? <>
      <div className="stats4" style={{ marginTop: 18 }}>
        <div className="stat"><small>{t('Handles named')}</small><b>{d.totals.handles.toLocaleString()}</b><small className="muted">{t('{n} coins', { n: d.totals.coins })}</small></div>
        <div className="stat"><small>{t('Booked to handles')}</small><b>{money(d.totals.netUsd)}</b><small className="muted">{t('gross {g}', { g: money(d.totals.grossUsd) })}</small></div>
        <div className="stat"><small>{t('Sent on X Money')}</small><b style={{ color: XMONEY_COLOR }}>{money(d.totals.paidUsd)}</b><small className="muted">{t('{n} sends', { n: d.totals.sends })}</small></div>
        <div className="stat"><small>{t('Waiting for a milestone')}</small><b>{money(d.totals.unpaidUsd)}</b><small className="muted">{d.totals.due ? t('{n} due now', { n: d.totals.due }) : t('none due')}</small></div>
      </div>
      <div className="card" style={{ marginTop: 18, padding: 0, overflow: 'hidden' }}>
        <div className="tbl paidtbl">
          <div className="tr th"><div className="cell">{t('Handle')}</div><div className="cell">{t('Booked')}</div><div className="cell">{t('Sent')}</div><div className="cell">{t('Waiting')}</div><div className="cell">{t('From')}</div><div className="cell">{t('Next')}</div></div>
          {d.top.map(h => <div key={h.handle} className={`tr ${h.unpaidUsd > 0 ? 'waiting' : ''}`}>
            <div className="cell" data-l={t('Handle')}><a href={h.url} target="_blank" rel="noreferrer" className="handle">@{h.handle}</a></div>
            <div className="cell" data-l={t('Booked')}>{money(h.netUsd)}</div>
            <div className="cell" data-l={t('Sent')}>{h.paidUsd > 0 ? money(h.paidUsd) : <span className="muted">{NONE}</span>}</div>
            <div className="cell" data-l={t('Waiting')}>{h.unpaidUsd > 0 ? <b className="warm">{money(h.unpaidUsd)}</b> : <span className="muted">{NONE}</span>}</div>
            <div className="cell" data-l={t('From')}>{h.coins.map(c => <Link key={c.mint} to={c.route} className="tag">${c.symbol}</Link>)}</div>
            <div className="cell muted" data-l={t('Next')}>${h.next}</div>
          </div>)}
          {!d.top.length ? <div className="tr"><div className="cell muted" style={{ gridColumn: '1 / -1' }}>{t('No handle has been named yet. The first X Money coin appears here.')}</div></div> : null}
        </div>
      </div>
      <h2 style={{ marginTop: 26 }}>{t('Receipts')}</h2>
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="tbl paidtbl receipts"><div className="tr th"><div className="cell">{t('When')}</div><div className="cell">{t('Handle')}</div><div className="cell">{t('Amount')}</div><div className="cell">{t('From')}</div><div className="cell">{t('Receipt')}</div></div><PayoutRows rows={d.recent} /></div>
      </div>
      <XMoneyOptOut />
      <p className="fine" style={{ marginTop: 14 }}>{t('Handles are named by creators in the X Money module. Ember converts the fees to USDC on-chain, and the keeper pays each milestone straight to the wallet PayBox resolves for the handle; every send is booked with its transaction the moment it lands.')} <Link to="/how">{t('How fees work')}</Link> · <Link to="/paid">{t('Paid by @handle (on-chain)')}</Link></p>
    </> : <div style={{ padding: 30 }} className="muted">{r.error ? `✗ ${r.error}` : t('Loading…')}</div>}
  </div>
}
