import { useState } from 'react'
import { t, locale } from '../lib/i18n'
import { api } from '../lib/api'
import type { ChainRecent } from '../lib/api'
import { config } from '../lib/config'
import { ago, num, usd, NONE, short } from '../lib/format'
import { useData, usePoll } from '../lib/hooks'

const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(locale(), { month: 'short', day: 'numeric', timeZone: 'UTC' })
const k = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 0 })

/** ui.137: the keeper wallet live, from the chain: today so far, the scan's state and the newest transactions, polled every 45 s (the server's own
 *  pass is configured by EMBER_WALLET_LIVE_MS). What a buy was paid with is named by the pair registry, priced the way the day table prices it. */
function LiveWallet() {
  const w = usePoll(() => api.emberWallet(), 45_000).data; const { quotes } = useData()
  if (!w || !w.txs) return null
  const today = new Date().toISOString().slice(0, 10); const d = w.days.find(x => x.day === today); const tick = (m: string) => quotes.find(q => q.mint === m)?.ticker || short(m, 4)
  const line = (r: ChainRecent) => { const parts: string[] = []
    if (r.bought > 0) parts.push(t('bought {n} $EMBER with {w}', { n: k(r.bought), w: r.spent.length ? r.spent.map(x => `${num(x.amount, x.amount < 1 ? 4 : 2)} ${tick(x.mint)}`).join(' + ') + (r.spent.some(x => x.usd > 0) ? ` (${usd(r.spent.reduce((a, x) => a + x.usd, 0))})` : '') : '?' }))
    if (r.burned > 0) parts.push(t('burned {n}', { n: k(r.burned) })); if (r.paid > 0) parts.push(t('paid {n} to {w} wallets', { n: k(r.paid), w: r.paidTo })); if (r.received > 0) parts.push(t('received {n}', { n: k(r.received) })); if (r.sold > 0) parts.push(t('SOLD {n}', { n: k(r.sold) }))
    return parts.join(' · ') }
  const pending = (w.unread || 0) + (w.unreadable || 0)
  return <div className="live-wallet" style={{ marginBottom: 12 }}>
    <div className="row" style={{ alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}><span><span className="live-dot" aria-hidden="true" />{t('Keeper wallet, live from the chain')}</span><b className="muted" style={{ fontWeight: 500 }}>{t('today so far')}: {d ? t('bought {b} $EMBER ({u}) · burned {x} · {n} transactions', { b: k(d.bought), u: usd(d.boughtUsd), x: k(d.burned), n: k(d.txs) }) : t('nothing yet')} · {t('updated {t} ago', { t: ago(w.updatedAt) })}{pending ? <> · <span style={{ color: 'var(--orange)' }}>{t('{n} not read yet', { n: k(pending) })}</span></> : null}{!w.complete ? <> · <span style={{ color: 'var(--orange)' }}>{t('still scanning back (reached {d})', { d: w.reachedAt ? day(new Date(w.reachedAt * 1000).toISOString().slice(0, 10)) : '…' })}</span></> : null}</b></div>
    {w.recent?.length ? <div className="live-list">{w.recent.slice(0, 8).map(r => <div key={r.sig} className={r.sold > 0 ? 'bad' : r.burned > 0 ? 'burn' : r.bought > 0 ? 'buy' : ''}><span className="muted mono">{ago(r.at)}</span><span>{line(r)}</span><a href={config.explorer(r.sig)} target="_blank" rel="noreferrer" title={r.sig}>↗</a></div>)}</div> : null}
  </div>
}

/** "Ember since launch": totals, then every UTC day - launches, volume, fees, platform revenue, payouts, and the $EMBER bought & burned. */
export function HistorySection() {
  const h = usePoll(() => api.history(), 120_000).data; const [show, setShow] = useState(14)
  if (!h || !h.days.length) return null
  const T = h.totals; const e = T.ember; const devBuy = h.dev?.boughtUsd || 0; const burnShare = T.revenueUsd > 0 ? (devBuy / T.revenueUsd) * 100 : 0
  return <>
    <div className="section-h"><h2>{t('Ember since launch')}</h2><span className="muted">{t('since {d} · all time · UTC days', { d: h.since ? day(h.since) : NONE })}</span></div>
    <div className="kpis six" style={{ marginTop: 0 }}>
      <div className="kpi"><div className="k">{t('Coins launched')}</div><div className="v">{k(T.launches)}</div><div className="s">{t('{n} graduated to DAMM v2', { n: k(h.graduated ?? T.graduations) })}</div></div>
      <div className="kpi"><div className="k">{t('All-time volume')}</div><div className="v">{usd(T.volumeUsd)}</div><div className="s">{(T.jupVolumeUsd || 0) > 0 ? t('Jupiter launchpad stats · {p} on Ember pools', { p: usd(T.poolVolumeUsd || 0) }) : t('implied by fees ÷ tax rate')}</div></div>
      <div className="kpi"><div className="k">{t('Trading fees')}</div><div className="v">{usd(T.feesUsd)}</div><div className="s">{t('claimed from Meteora pools')}</div></div>
      <div className="kpi"><div className="k">{t('Platform revenue')}</div><div className="v">{usd(T.revenueUsd)}</div><div className="s">{devBuy > 0 ? t('20% of fees · dev wallet bought {v} of $EMBER ({p})', { v: usd(devBuy), p: `${burnShare.toFixed(1)}%` }) : t('20% of fees')}</div></div>
      <div className="kpi"><div className="k">{t('Paid out by modules')}</div><div className="v">{usd(T.paidUsd)}</div><div className="s">{t('{a} recipients · {b} winners', { a: k(T.recipients), b: k(T.winners) })}</div></div>
      <div className="kpi"><div className="k">{t('$EMBER burned')}</div><div className="v">{k(Math.max(e.burned, h.emberSupply?.burned || 0))}</div><div className="s">{t('{a} Booster · {b} scheduled · {c} dev wallet', { a: k(e.boosterBurned), b: k(e.scheduledBurned), c: k(e.devBurned) })}{(h.emberSupply?.burned || 0) > e.burned ? <> · {t('{d} other burns on chain', { d: k((h.emberSupply?.burned || 0) - e.burned) })}</> : null}</div></div>
    </div>
    <LiveWallet />
    {h.chain ? <div className="note" style={{ marginBottom: 12 }}>⛓️ <b>{t('Keeper wallet, on-chain since {d}:', { d: day(h.chain.since) })}</b> {t('bought {b} $EMBER ({u}), burned {x}, holding {h} now', { b: k(h.chain.totals.bought), u: usd(h.chain.totals.boughtUsd), x: k(h.chain.totals.burned), h: k(h.chain.balance) })}{h.chain.totals.sold > 0 ? <> · <b style={{ color: 'var(--down)' }}>{t('sold {s}', { s: k(h.chain.totals.sold) })}</b></> : null} · {h.chain.complete ? t('{n} transactions, complete', { n: k(h.chain.txs) }) : t('{n} transactions, still scanning back (reached {d})', { n: k(h.chain.txs), d: h.chain.reachedAt ? day(new Date(h.chain.reachedAt * 1000).toISOString().slice(0, 10)) : '…' })}{(h.chain.unread || 0) + (h.chain.unreadable || 0) > 0 ? <> · <b style={{ color: 'var(--orange)' }}>{t('{n} not read yet', { n: k((h.chain.unread || 0) + (h.chain.unreadable || 0)) })}</b></> : null}{h.chain.updatedAt ? <> · {t('updated {t} ago', { t: ago(h.chain.updatedAt) })}</> : null}{h.chain.lastError ? <> · ⚠️ <span className="mono">{h.chain.lastError}</span></> : null}. {t('The two right-hand columns show these chain figures when they exist for the day (hover for the ledger\'s).')}</div> : null}
    <div className="tbl his" style={{ marginBottom: 12 }}>
      <div className="tr th"><div>{t('Day')}</div><div>{t('Launches')}</div><div>{t('Volume')}</div><div>{t('Fees')}</div><div>{t('Platform 20%')}</div><div>{t('Paid out')}</div><div>{t('$EMBER bought')}</div><div>{t('$EMBER burned')}</div></div>
      {h.days.slice(0, show).map(x => <div key={x.day} className="tr">
        <div className="cell" data-l={t('Day')}><b>{day(x.day)}</b>{x.graduations ? <small className="muted"> · {t('{n} graduated', { n: x.graduations })}</small> : null}</div>
        <div className="cell" data-l={t('Launches')}>{x.launches || NONE}</div>
        <div className="cell" data-l={t('Volume')}>{usd(x.volumeUsd)}</div>
        <div className="cell" data-l={t('Fees')}>{usd(x.feesUsd)}</div>
        <div className="cell" data-l={t('Platform 20%')}>{usd(x.revenueUsd)}</div>
        <div className="cell" data-l={t('Paid out')}>{usd(x.paidUsd)}<small className="muted"> · {t('{n} rounds', { n: x.rounds })}</small></div>
        <div className="cell" data-l={t('$EMBER bought')}>{x.ember.chain && !x.ember.chain.partial ? <span title={t('on-chain: {n} $EMBER in {b} buys · ledger: {l}', { n: k(x.ember.chain.bought), b: x.ember.chain.buys, l: x.ember.boughtUsd ? usd(x.ember.boughtUsd) : NONE })}>{x.ember.chain.bought ? <>{usd(x.ember.chain.boughtUsd)}<small className="muted"> · {k(x.ember.chain.bought)}{x.ember.chain.open ? ` · ${t('so far')}` : ''}</small></> : NONE}</span> : <>{x.ember.boughtUsd ? usd(x.ember.boughtUsd) : NONE}{x.ember.chain?.partial ? <small className="muted" title={t('the chain scan has not walked through this day yet; the ledger figure is shown')}> · ⛓ {t('scanning')}</small> : null}</>}</div>
        <div className="cell" data-l={t('$EMBER burned')}>{x.ember.chain && !x.ember.chain.partial ? <span title={t('on-chain: {n} burns · ledger: {l}', { n: x.ember.chain.burns, l: k(x.ember.burned) })}>{x.ember.chain.burned ? <b style={{ color: 'var(--coral)' }}>🔥 {k(x.ember.chain.burned)}</b> : NONE}{Math.abs(x.ember.chain.burned - x.ember.burned) > 1 ? <small className="muted"> · {t('ledger {l}', { l: k(x.ember.burned) })}</small> : null}</span> : <>{x.ember.burned ? <b style={{ color: 'var(--coral)' }}>🔥 {k(x.ember.burned)}</b> : NONE}{x.ember.chain?.partial ? <small className="muted"> · ⛓ {t('scanning')}</small> : null}</>}</div>
      </div>)}
    </div>
    <div className="hstack" style={{ gap: 10, marginBottom: 30, flexWrap: 'wrap' }}>
      {h.days.length > show ? <button type="button" className="btn btn-ghost" onClick={() => setShow(s => s + 30)}>{t('Show more days')}</button> : null}
      <a className="btn btn-ghost" href="/api/solana/history?format=csv" download="ember-history.csv">{t('Download CSV')}</a>
      <a className="btn btn-ghost" href="/api/solana/history" target="_blank" rel="noreferrer">{t('JSON')}</a>
      <span className="muted" style={{ fontSize: 12 }}>{t('Every number comes from the public ledgers: /api/solana/payouts, /api/solana/burnplan, /api/solana/devwallet.')}</span>
    </div>
  </>
}

/** The tracked dev wallet and everything it did with $EMBER - bought, burned, still held - from its token-account history. */
export function DevWalletSection() {
  const w = usePoll(() => api.devWallet(), 60_000).data
  if (!w || !w.wallet) return null
  const KIND: Record<string, string> = { buy: t('bought'), sell: t('sold'), burn: t('burned 🔥'), in: t('received'), out: t('sent') }
  return <>
    <div className="section-h"><h2>{t('Dev wallet · $EMBER')}</h2><span className="muted"><a href={`https://solscan.io/account/${w.wallet}`} target="_blank" rel="noreferrer" className="mono">{w.wallet.slice(0, 6)}…{w.wallet.slice(-6)}</a> · {w.backfilled ? t('full history') : t('history still loading')} · {w.updatedAt ? t('updated {t} ago', { t: ago(w.updatedAt) }) : t('first pass pending')}</span></div>
    {w.needsHelius ? <div className="note" style={{ marginBottom: 12 }}>⚠️ {t('This wallet moves $EMBER thousands of times an hour paying holders, so a plain RPC walk can never reach its swaps and burns. Add a Helius API key (HELIUS_API_KEY) and the tracker switches to swap/burn-only history automatically.')}</div> : null}
    {w.lastError ? <div className="note" style={{ marginBottom: 12 }}>⚠️ {t('Tracker error')}: <span className="mono">{w.lastError}</span> · {t('run `npm run devwallet` on the server to see the full picture.')}</div> : null}
    <div className="kpis" style={{ marginTop: 0 }}>
      <div className="kpi"><div className="k">{t('$EMBER bought')}</div><div className="v" style={{ color: 'var(--up)' }}>{k(w.bought)}</div><div className="s">{w.boughtUsd ? t('≈ {v} at the time · {n} buys', { v: usd(w.boughtUsd), n: w.buys ?? 0 }) : t('{n} buys', { n: w.buys ?? 0 })}</div></div>
      <div className="kpi"><div className="k">{t('$EMBER burned')}</div><div className="v" style={{ color: 'var(--coral)' }}>{k(w.burned)}</div><div className="s">{t('{n} burn instructions signed by this wallet', { n: w.burns ?? 0 })}</div></div>
      <div className="kpi"><div className="k">{t('Holding now')}</div><div className="v">{k(w.balance)}</div><div className="s">{w.sold ? t('swapped out {n}', { n: k(w.sold) }) : t('never sold')}</div></div>
      <div className="kpi"><div className="k">{w.source === 'helius' ? t('Swaps & burns') : t('Transactions')}</div><div className="v">{w.txs}</div><div className="s">{w.firstAt ? t('since {d}', { d: new Date(w.firstAt * 1000).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }) }) : ''}</div></div>
    </div>
    {w.entries.length ? <div className="paylist card" style={{ padding: '4px 16px', marginBottom: 30 }}>{w.entries.slice(0, 12).map(x => <div key={x.sig}><span>{KIND[x.kind] || x.kind} · {ago(x.at)} {t('ago')}</span><b>{num(x.amount, 0)} EMBER{x.usd ? <small className="muted"> · {usd(x.usd)}</small> : null} <a href={config.explorer(x.sig)} target="_blank" rel="noreferrer">↗</a></b></div>)}</div> : null}
  </>
}
