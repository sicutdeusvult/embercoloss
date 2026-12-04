import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type BurnPlan } from '../lib/api'
import { config } from '../lib/config'
import { t } from '../lib/i18n'
import { ago, num, usd } from '../lib/format'
import { useData, usePoll } from '../lib/hooks'
import { Avatar, Countdown } from './ui'
import { CountUp } from './Council2'

const fmt = (n: number) => n.toLocaleString()
/** Homepage strip while the scheduled $EMBER burn runs. */
export function BurnPromo() {
  const s = usePoll(() => api.burnplan(), 30_000).data; const { marketOf, totals } = useData(); const ember = s ? marketOf(s.mint) : undefined; const boosted = totals?.emberBurned || 0
  const [trail, setTrail] = useState(false); const prevBurned = useRef<number | null>(null)
  useEffect(() => { const b = s?.burned ?? null; if (b === null) return; if (prevBurned.current !== null && b > prevBurned.current) { setTrail(true); const id = setTimeout(() => setTrail(false), 1400); return () => clearTimeout(id) } prevBurned.current = b }, [s?.burned])
  if (!s || !s.enabled || !s.active) return null
  return <Link to={ember?.route || '/'} className="bpromo"><span className="bpromo-fire">🔥</span><span className="bpromo-t"><b>{t('Burning {t} $EMBER', { t: `${(s.total / 1e6).toFixed(0)}M` })}</b><small>{t('{b} burned so far · {n} of {s} burns · every {m} minutes, on-chain', { b: fmt(s.burned), n: s.burns, s: s.slots, m: s.slotMin || 15 })}{s.previousBurned ? ` · ${t('{p} burned in earlier campaigns', { p: fmt(s.previousBurned) })}` : ''}{boosted > 0 ? ` · 🚀 ${t('{n} burned by Booster coins', { n: fmt(Math.round(boosted)) })}` : ''}</small><span className={`gauge burnmeter ${trail ? 'trail' : ''}`} style={{ margin: '6px 0 0' }}><i style={{ width: `${Math.min(100, (s.burned / s.total) * 100)}%`, background: 'linear-gradient(90deg, var(--gold), var(--coral))' }} /></span></span>{s.next ? <span className="bpromo-r"><b>{t('next: {a}', { a: fmt(s.next.amount) })}</b><small><Countdown to={s.next.at} zero={t('now…')} /></small></span> : null}</Link>
}
/** ui.125: the surplus burn rows: what the platform wallet has burned from its free $EMBER above the floor. */
function SurplusRows({ sp }: { sp: NonNullable<BurnPlan['surplus']> }) {
  return <>
    <div className="row"><span>{t('Surplus burned')}</span><b>{fmt(sp.burned)} $EMBER · {sp.burns} {t('burns')}</b></div>
    {sp.lastAt ? <div className="row"><span>{t('Last surplus burn')}</span><b>{fmt(sp.lastAmount)} $EMBER · {ago(sp.lastAt)}{sp.lastSig ? <> · <a href={`https://solscan.io/tx/${sp.lastSig}`} target="_blank" rel="noreferrer">tx ↗</a></> : null}</b></div> : null}
    {(sp.extraBuys || 0) > 0 ? <div className="row"><span>{t('Extra buys & burns')}</span><b>{fmt(Math.round(sp.extraBought || 0))} $EMBER · {(sp.extraSpentSol || 0).toFixed(2)} SOL · {sp.extraBuys} {t('buys')}{sp.extraLastAt ? <> · {ago(sp.extraLastAt)}</> : null}</b></div> : null}
    <div className="fine">{sp.reserveOwed ? t('Beside the fee buybacks, the platform wallet burns an extra {s} $EMBER every 3 minutes from what it holds above everything it owes and a {f} $EMBER floor.', { s: sp.sizes.join(' / '), f: fmt(sp.floor) }) : t('Beside the fee buybacks, the platform wallet burns an extra {s} $EMBER every 3 minutes from what it holds above a {f} $EMBER floor.', { s: sp.sizes.join(' / '), f: fmt(sp.floor) })}{(sp.extraBuySol || 0) > 0 ? <> {t('Every pass also spends {n} SOL on $EMBER and burns it.', { n: sp.extraBuySol || 0 })}</> : null}</div>
  </>
}
/** Coin-page card on $EMBER: progress, next burn, recent burns with signatures. */
export function BurnCard({ mint }: { mint: string }) {
  const s = usePoll(() => api.burnplan(), 30_000).data
  if (!s || s.mint !== mint) return null
  const sp = s.surplus
  if (!s.enabled) return sp && sp.burns > 0 ? <div className="ticket burncard"><div className="th2"><span>🔥</span>{t('Surplus burn')}<small className="muted" style={{ marginLeft: 'auto', fontWeight: 500 }}>{t('every 3 minutes')}</small></div><div className="tb"><SurplusRows sp={sp} /></div></div> : null
  const pct = Math.min(100, (s.burned / s.total) * 100)
  return <div className="ticket burncard"><div className="th2"><span>🔥</span>{t('Scheduled burn')}<small className="muted" style={{ marginLeft: 'auto', fontWeight: 500 }}>{s.active ? t('running') : s.burned >= s.total ? t('complete') : t('starts {t}', { t: new Date(s.start * 1000).toUTCString().slice(5, 22) })}</small></div>
    <div className="tb">
      <div className="cdbig"><span className="cdn" style={{ color: 'var(--coral)' }}>{fmt(s.burned)}</span><small>{t('of {t} $EMBER burned', { t: fmt(s.total) })}</small></div>
      <div className="gauge" style={{ margin: '8px 0 6px' }}><i style={{ width: `${pct}%`, background: 'linear-gradient(90deg, var(--gold), var(--coral))' }} /></div>
      <div className="row"><span>{t('Burns done')}</span><b>{s.burns} / {s.slots}</b></div>
      {sp && sp.burns > 0 ? <SurplusRows sp={sp} /> : null}
      {s.next ? <div className="row"><span>{t('Next burn')}</span><b>{fmt(s.next.amount)} $EMBER · <Countdown to={s.next.at} zero={t('now…')} /></b></div> : null}
      {s.previousBurned ? <div className="row"><span>{t('All campaigns')}</span><b>{fmt(s.allTimeBurned || s.burned)} $EMBER</b></div> : null}
      <div className="row"><span>{t('Ends')}</span><b>{new Date(s.end * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</b></div>
      {s.upcoming.length ? <div className="fine" style={{ marginTop: 6 }}>{t('Coming up')}: {s.upcoming.map(u => fmt(u.amount)).join(' · ')}</div> : null}
      {s.recent.length ? <div className="paylist" style={{ marginTop: 10 }}>{s.recent.slice(0, 8).map((r, i) => <div key={i}><span className="muted">{ago(r.at)} {t('ago')}</span><b><Avatar name="EMBER" image="/brand/ember.png" size={14} /> {fmt(r.amount)} $EMBER{r.extra ? <small className="muted"> · {t('extra')}</small> : r.forced ? <small className="muted"> · {t('early')}</small> : null} <a href={config.explorer(r.sig)} target="_blank" rel="noreferrer">↗</a></b></div>)}</div> : null}
      <div className="fine" style={{ marginTop: 8 }}>{t('Sizes vary from 300 to 50,000+ per burn; the schedule was generated once from seed {s} and sums to exactly {t}. Every burn is an SPL burn from the platform wallet with its signature.', { s: s.seed.slice(0, 8), t: fmt(s.total) })}</div>
    </div></div>
}
export const _num = num

/** Homepage strip for the platform coin's Buyback & burn: the pot charging toward the next burn, then a boom when a burn lands. */
export function BuybackStrip() {
  const { markets, totals } = useData(); const m = markets.find(x => x.featured); const s = m?.module
  const last = usePoll(() => (m ? api.payouts({ pool: m.pool, kind: 'burn', limit: 1 }) : Promise.resolve({ payouts: [] })), 20_000, [m?.pool], Boolean(m)).data?.payouts?.[0]
  const [boom, setBoom] = useState(false); const prev = useRef<string | null>(null)
  useEffect(() => { const k = last?.signature || null; if (prev.current && k && k !== prev.current) { setBoom(true); const id = setTimeout(() => setBoom(false), 2600); return () => clearTimeout(id) } prev.current = k }, [last?.signature])
  if (!m || m.mode !== 'burn' || !s) return null
  const dec = m.quoteDecimals || 9; const potUsd = (Number(s.pendingRaw) / 10 ** dec) * (m.quoteUsd || 0); const floor = s.minRoundUsd || 10; const pct = Math.min(100, (potUsd / Math.max(floor, 1)) * 100)
  const burnedAll = Number(s.burnedRaw || 0) / 1e6; const lastUsd = last ? Number(last.amount || 0) * (m.quoteUsd || 0) : 0
  return <Link to={m.route} className={`bpromo buyback ${boom ? 'boom' : ''}`} aria-label={t('Buyback & burn')}>
    <span className={`flame ${potUsd >= floor ? 'charged' : 'charging'}`} style={{ ['--charge' as string]: `${pct}%` }}>🔥</span>
    <div className="bpromo-t"><b>{t('Buying back & burning {s}', { s: m.symbol })}{boom ? <span className="boomtag">{t('BURNED')}</span> : null}</b>
      <small>{last ? t('last burn {n} {s} ≈ {v} · {t} ago', { n: num(last.burned || 0, 0), s: last.burnSymbol || m.symbol, v: usd(lastUsd), t: ago(last.at) }) : t('first burn once the pot reaches {v}', { v: usd(floor, { compact: false }) })} · <CountUp value={burnedAll} format={n => num(n, 0)} /> {t('{s} burned by buybacks', { s: m.symbol })}{totals?.emberBurned ? ` · 🚀 ${t('{n} burned by Booster coins', { n: num(totals.emberBurned, 0) })}` : ''}</small>
      <span className={`gauge burnmeter ${boom ? 'trail' : ''}`} style={{ margin: '6px 0 0' }}><i style={{ width: `${potUsd >= floor ? 100 : pct}%`, background: 'linear-gradient(90deg, var(--gold), var(--coral))' }} /></span></div>
    <div className="bpromo-r"><b>{potUsd >= floor ? <>{t('burning in')} <Countdown to={s.nextRunAt} zero={t('now…')} /></> : t('pot {p}% of {v}', { p: Math.floor(pct), v: usd(floor, { compact: false }) })}</b><small>{usd(potUsd)} {t('in the pot')}</small></div>
  </Link>
}
