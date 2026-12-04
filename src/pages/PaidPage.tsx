import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { useDocumentTitle, usePoll } from '../lib/hooks'
import { config } from '../lib/config'
import { useX } from '../components/X'
import { ago, usd, NONE } from '../lib/format'

export default function PaidPage() {
  useDocumentTitle(`${t('Paid by handle')} · ${config.siteName}`)
  const r = usePoll(() => api.xPaid().catch(e => { if (/404|paused/i.test(String(e?.message || e))) return { paused: true } as unknown as Awaited<ReturnType<typeof api.xPaid>>; throw e }), 30_000); const d = r.data && !(r.data as unknown as { paused?: boolean }).paused ? r.data : null; const paused = Boolean((r.data as unknown as { paused?: boolean })?.paused); const x = useX()
  if (paused) return <div className="wrap page"><div className="holdcard card" style={{ textAlign: 'center', padding: 40, margin: '40px auto', maxWidth: 560 }}><h1>{t('Paid by')} <span className="grad">@handle</span></h1><p className="muted">{t('This page is paused for now. Fees sent to @handles still accrue and can be claimed from the Portfolio page after signing in with X.')}</p><Link to="/markets" className="btn btn-ink">{t('Back to markets')}</Link></div></div>
  return <div className="wrap page paid">
    <div className="hero small" style={{ textAlign: 'center' }}>
      <h1>{t('Paid by')} <span className="grad">@handle</span></h1>
      <p className="muted" style={{ maxWidth: 620, margin: '6px auto 0' }}>{t('Creators send a share of their coin\'s fees to X handles. If you\'re on Ember, it lands every round. If you\'re not, it waits here under your name. Sign in with X and it\'s yours. Every payment is a public transaction.')}</p>
      {!x.identity ? <div style={{ marginTop: 14 }}><button type="button" className="btn btn-cta" onClick={x.login}>{t('Sign in with X to check your handle')}</button></div> : null}
    </div>
    {d ? <>
      <div className="stats4" style={{ marginTop: 18 }}>
        <div className="stat"><small>{t('Handles paid')}</small><b>{d.totals.handles.toLocaleString()}</b></div>
        <div className="stat"><small>{t('Waiting to be claimed')}</small><b>{usd(d.totals.waitingUsd)}</b></div>
        <div className="stat"><small>{t('Claimed by handles')}</small><b>{usd(d.totals.claimedUsd)}</b></div>
        <div className="stat"><small>{t('Paid directly (linked)')}</small><b>{usd(d.totals.paidUsd)}</b></div>
      </div>
      <div className="card" style={{ marginTop: 18, padding: 0, overflow: 'hidden' }}>
        <div className="tbl paidtbl">
          <div className="tr th"><div className="cell">{t('Handle')}</div><div className="cell">{t('Waiting')}</div><div className="cell">{t('Claimed')}</div><div className="cell">{t('Paid directly')}</div><div className="cell">{t('From')}</div><div className="cell">{t('Last')}</div></div>
          {d.handles.map(h => <div key={h.handle} className={`tr ${h.waitingUsd > 0 ? 'waiting' : ''}`}>
            <div className="cell" data-l={t('Handle')}><a href={`https://x.com/${h.handle}`} target="_blank" rel="noreferrer" className="handle">@{h.handle}</a> {h.linked ? <span className="tag ok" title={t('Signed in on Ember, paid straight to their wallet')}>✓</span> : <span className="tag" title={t('Not on Ember yet, held for them')}>🪪</span>}</div>
            <div className="cell" data-l={t('Waiting')}>{h.waitingUsd > 0 ? <b className="warm">{usd(h.waitingUsd)}</b> : <span className="muted">{NONE}</span>}{h.waiting.length ? <small className="muted"> {h.waiting.map(w => `${w.ui.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${w.ticker}`).join(' · ')}</small> : null}</div>
            <div className="cell" data-l={t('Claimed')}>{h.claimedUsd > 0 ? usd(h.claimedUsd) : <span className="muted">{NONE}</span>}</div>
            <div className="cell" data-l={t('Paid directly')}>{h.paidUsd > 0 ? usd(h.paidUsd) : <span className="muted">{NONE}</span>}</div>
            <div className="cell" data-l={t('From')}>{h.coins.map(c => <span key={c} className="tag">${c}</span>)}</div>
            <div className="cell muted" data-l={t('Last')}>{h.last ? ago(h.last) : NONE}</div>
          </div>)}
          {!d.handles.length ? <div className="tr"><div className="cell muted" style={{ gridColumn: '1 / -1' }}>{t('No handle has been named yet. The first Split to an @handle appears here.')}</div></div> : null}
        </div>
      </div>
      <h2 style={{ marginTop: 26 }}>{t('Receipts')}</h2>
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="tbl paidtbl receipts">
          <div className="tr th"><div className="cell">{t('When')}</div><div className="cell">{t('Handle')}</div><div className="cell">{t('What')}</div><div className="cell">{t('Amount')}</div><div className="cell">{t('Transaction')}</div></div>
          {d.receipts.map((r, i) => <div key={i} className="tr">
            <div className="cell muted" data-l={t('When')}>{ago(r.at)}</div>
            <div className="cell" data-l={t('Handle')}><a href={`https://x.com/${r.handle}`} target="_blank" rel="noreferrer" className="handle">@{r.handle}</a></div>
            <div className="cell" data-l={t('What')}>{r.kind === 'claim' ? t('claimed on Ember') : t('paid every round from {s}', { s: `$${r.symbol || ''}` })}</div>
            <div className="cell" data-l={t('Amount')}><b>{usd(r.usd)}</b> <small className="muted">{r.amount.toLocaleString(undefined, { maximumFractionDigits: 4 })} {r.ticker}</small></div>
            <div className="cell" data-l={t('Transaction')}>{r.signature ? <a href={`https://solscan.io/tx/${r.signature}`} target="_blank" rel="noreferrer">{r.signature.slice(0, 8)}… ↗</a> : NONE}</div>
          </div>)}
        </div>
      </div>
      <p className="fine" style={{ marginTop: 14 }}>{t('Handles are named by creators in the Split module. Ember pays in the coin\'s pair token; nothing is converted to fiat and Ember never holds a claim longer than it takes you to sign in.')} <Link to="/how">{t('How fees work')}</Link></p>
    </> : <div style={{ padding: 30 }} className="muted">{t('Loading…')}</div>}
  </div>
}
