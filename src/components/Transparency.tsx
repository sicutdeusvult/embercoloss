import { useMemo } from 'react'
import { t, locale } from '../lib/i18n'
import { api } from '../lib/api'
import type { ChainRecent, Transparency, TransparencyDay } from '../lib/api'
import { config } from '../lib/config'
import { ago, num, usd, NONE, short } from '../lib/format'
import { useData, useNow, usePoll } from '../lib/hooks'

const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(locale(), { month: 'short', day: 'numeric', timeZone: 'UTC' })
const k = (n: number) => Math.round(n).toLocaleString(undefined, { maximumFractionDigits: 0 })
const pctOf = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(0)}%` : NONE)

/** ui.139: the transparency page's body. Polled every 30 s: today so far, the day table since the transparency start (platform share, creators, modules,
 *  the keeper wallet's $EMBER buys and burns from the chain), the keeper wallet's newest transactions, and the fee policy explained in dollars. */
export function TransparencySection() {
  const r = usePoll(() => api.transparency(), 30_000); const v: Transparency | null | undefined = r.data; useNow(1000); const { quotes } = useData()
  const today = useMemo(() => v?.days.find(d => d.open) || null, [v])
  if (!v) return <div className="tsp-loading">{t('Reading the ledger…')}</div>
  const T = v.totals; const tick = (m: string) => quotes.find(q => q.mint === m)?.ticker || short(m, 4)
  const notWhole = t('not whole yet: the chain record of this day is still being read'); const mark = today?.chainPartial ? ' · ⛓' : '' /* a nought the scan has not looked for is not shown as a nought */
  return <>
    <div className="section-h"><h2>{t('Transparency')}</h2><span className="muted"><span className="live-dot" aria-hidden="true" />{t('live · every 30 s · from the ledger and the chain · since {d} · UTC days', { d: day(v.sinceDay) })} · {t('updated {t} ago', { t: ago(v.updatedAt) })}</span></div>
    <div className="tsp-today">
      <Tile label={t('Platform share today')} value={usd(today?.platformUsd || 0)} sub={t('of {f} in fees claimed · {n} claims', { f: usd(today?.feesUsd || 0), n: k(today?.claims || 0) })} tone="platform" />
      <Tile label={t('Paid to creators today')} value={usd(today?.creatorsUsd || 0)} sub={t('{n} payouts to Keep it / Split wallets', { n: k(today?.creatorPayouts || 0) })} tone="creator" />
      <Tile label={t('Paid by modules today')} value={usd(today?.modulesUsd || 0)} sub={t('{n} payouts · holders, lotto, jackpots, burns, pools…', { n: k(today?.modulePayouts || 0) })} tone="module" />
      <Tile label={t('$EMBER bought today')} value={`${k(today?.emberBought || 0)}`} sub={t('{u} spent by the keeper wallet · {n} buys', { u: usd(today?.emberBoughtUsd || 0), n: k(today?.emberBuys || 0) }) + mark} tone="buy" />
      <Tile label={t('$EMBER burned today')} value={`${k(today?.emberBurned || 0)}`} sub={t('{n} burns · gone forever', { n: k(today?.emberBurns || 0) }) + mark} tone="burn" />
    </div>
    {v.wallet?.catchingUpFrom ? <p className="fine" style={{ color: 'var(--orange)', marginBottom: 10 }}>⛓ {t('The keeper wallet\'s transactions since {d} are still being read from the chain: $EMBER bought and burned are not whole yet on the days marked ⛓.', { d: day(new Date(v.wallet.catchingUpFrom * 1000).toISOString().slice(0, 10)) })}</p> : null}
    <div className="tbl tsp" style={{ marginBottom: 14 }}>
      <div className="tr th"><div>{t('Day')}</div><div>{t('Fees claimed')}</div><div>{t('Platform share')}</div><div>{t('Paid to creators')}</div><div>{t('Paid by modules')}</div><div>{t('$EMBER bought')}</div><div>{t('$EMBER burned')}</div></div>
      {v.days.map(x => <Row key={x.day} x={x} />)}
      <div className="tr total"><div className="cell" data-l={t('Total')}><b>{t('Total since {d}', { d: day(v.sinceDay) })}</b></div><div className="cell" data-l={t('Fees claimed')}><b>{usd(T.feesUsd)}</b></div><div className="cell" data-l={t('Platform share')}><b>{usd(T.platformUsd)}</b><small className="muted"> · {pctOf(T.platformUsd, T.feesUsd)}</small></div><div className="cell" data-l={t('Paid to creators')}><b>{usd(T.creatorsUsd)}</b></div><div className="cell" data-l={t('Paid by modules')}><b>{usd(T.modulesUsd)}</b></div><div className="cell" data-l={t('$EMBER bought')}><b>{k(T.emberBought)}</b><small className="muted"> · {usd(T.emberBoughtUsd)}</small>{v.wallet?.catchingUpFrom ? <small className="muted" title={notWhole}> · ⛓</small> : null}</div><div className="cell" data-l={t('$EMBER burned')}><b className="burn">{k(T.emberBurned)}</b>{v.wallet?.catchingUpFrom ? <small className="muted" title={notWhole}> · ⛓</small> : null}</div></div>
    </div>
    <p className="fine" style={{ marginBottom: 26 }}>{t('Fees claimed is what Ember claimed from its pools that day, after Meteora\'s share. Platform share is the platform\'s part of every claim, at the split of that coin\'s module. Paid to creators is every payout to a Keep it / Split wallet or an X handle; paid by modules is every payout to holders, lotto and jackpot winners, bounties, burns, pools and vaults. $EMBER bought and burned are read from the keeper wallet on chain, whatever the buy was paid with.')}</p>
    {v.wallet ? <div className="live-wallet" style={{ marginBottom: 30 }}>
      <div className="row" style={{ alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}><span><span className="live-dot" aria-hidden="true" />{t('Keeper wallet, live from the chain')}</span><b className="muted" style={{ fontWeight: 500 }}>{short(v.wallet.wallet, 6)} · {t('holding {h} $EMBER', { h: k(v.wallet.balance) })} · {t('updated {t} ago', { t: ago(v.wallet.updatedAt) })}{v.wallet.unread ? <> · <span style={{ color: 'var(--orange)' }}>{t('{n} not read yet', { n: k(v.wallet.unread) })}</span></> : null}</b></div>
      {v.wallet.recent.length ? <div className="live-list">{v.wallet.recent.map(x => <div key={x.sig} className={x.sold > 0 ? 'bad' : x.burned > 0 ? 'burn' : x.bought > 0 ? 'buy' : ''}><span className="muted mono">{ago(x.at)}</span><span>{line(x, tick)}</span><a href={config.explorer(x.sig)} target="_blank" rel="noreferrer" title={x.sig}>↗</a></div>)}</div> : <div className="fine">{t('Nothing yet.')}</div>}
    </div> : null}
    {/* ui.203: the fee-split model table was removed from this page; /how carries the split with a visual instead */}
  </>
}
function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) { return <div className={`tsp-tile ${tone}`}><div className="k">{label}</div><div className="v">{value}</div><div className="s">{sub}</div></div> }
function Row({ x }: { x: TransparencyDay }) {
  return <div className={`tr${x.open ? ' open' : ''}`}>
    <div className="cell" data-l={t('Day')}><b>{day(x.day)}</b>{x.open ? <small className="muted"> · {t('so far')}</small> : null}</div>
    <div className="cell" data-l={t('Fees claimed')}>{usd(x.feesUsd)}<small className="muted"> · {k(x.claims)}</small></div>
    <div className="cell" data-l={t('Platform share')}><b>{usd(x.platformUsd)}</b><small className="muted"> · {pctOf(x.platformUsd, x.feesUsd)}</small></div>
    <div className="cell" data-l={t('Paid to creators')}>{usd(x.creatorsUsd)}<small className="muted"> · {k(x.creatorPayouts)}</small></div>
    <div className="cell" data-l={t('Paid by modules')}>{usd(x.modulesUsd)}<small className="muted"> · {k(x.modulePayouts)}</small></div>
    <div className="cell" data-l={t('$EMBER bought')}>{k(x.emberBought)}<small className="muted"> · {usd(x.emberBoughtUsd)}</small>{x.chainPartial ? <small className="muted" title={t('not whole yet: the chain record of this day is still being read')}> · ⛓</small> : null}</div>
    <div className="cell" data-l={t('$EMBER burned')}><b className="burn">🔥 {k(x.emberBurned)}</b>{x.chainPartial ? <small className="muted" title={t('not whole yet: the chain record of this day is still being read')}> · ⛓</small> : null}</div>
  </div>
}
function line(x: ChainRecent, tick: (m: string) => string) {
  const parts: string[] = []
  if (x.bought > 0) parts.push(t('bought {n} $EMBER with {w}', { n: k(x.bought), w: x.spent.length ? x.spent.map(s => `${num(s.amount, s.amount < 1 ? 4 : 2)} ${tick(s.mint)}`).join(' + ') + (x.spent.some(s => s.usd > 0) ? ` (${usd(x.spent.reduce((a, s) => a + s.usd, 0))})` : '') : '?' }))
  if (x.burned > 0) parts.push(t('burned {n}', { n: k(x.burned) })); if (x.paid > 0) parts.push(t('paid {n} to {w} wallets', { n: k(x.paid), w: x.paidTo })); if (x.received > 0) parts.push(t('received {n}', { n: k(x.received) })); if (x.sold > 0) parts.push(t('SOLD {n}', { n: k(x.sold) }))
  return parts.join(' · ')
}
