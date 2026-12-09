import { useEffect, useMemo, useRef, useState } from 'react'
import { t, locale } from '../lib/i18n'
import { Link } from 'react-router-dom'
import { Avatar, Skel } from '../components/ui'
import { api, type MeteoraStats } from '../lib/api'
import { TransparencySection } from '../components/Transparency'
import { Spark } from '../components/Council2'
import { config } from '../lib/config'
import { ago, mmss, num, usd } from '../lib/format'
import { useData, useDocumentTitle, useNow, usePoll } from '../lib/hooks'
import { PhTab } from '../components/redesign/PageHero'

const MET_MINT = 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL'
/** Number that eases from its previous value to the new one when the hourly snapshot changes. */
function Rolling({ value, fmt }: { value: number; fmt: (v: number) => string }) {
  const [shown, setShown] = useState(value); const from = useRef(value)
  useEffect(() => { const start = from.current, delta = value - start; if (!delta) return; const t0 = performance.now(); let raf = 0; const step = (t: number) => { const k = Math.min(1, (t - t0) / 900); const e = 1 - Math.pow(1 - k, 3); setShown(start + delta * e); if (k < 1) raf = requestAnimationFrame(step); else from.current = value }; raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf) }, [value])
  return <>{fmt(shown)}</>
}
function EmberBurnBar() {
  const s = usePoll(() => api.emberSupply(), 120_000).data; const [shown, setShown] = useState(0)
  useEffect(() => { if (!s?.burned) return; const target = s.burned; const t0 = performance.now(); const from = shown; let raf = 0; const step = (t: number) => { const k = Math.min(1, (t - t0) / 1400); const e = 1 - Math.pow(1 - k, 3); setShown(from + (target - from) * e); if (k < 1) raf = requestAnimationFrame(step) }; raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf) }, [s?.burned]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!s?.burned) return null
  const pct = s.burnedPct; const barPct = Math.min(100, Math.max(3, pct * 20)) // the bar is a scaled meter: 5% of supply fills it
  return <div className="bpromo buyback burnbar" style={{ margin: '12px 0 18px' }}>
    <span className="flame charged">🔥</span>
    <div className="bpromo-t"><b>{t('$EMBER burned since launch')}</b><small>{t('{n} $EMBER · {p}% of the 1B supply · circulating {c}', { n: Math.round(shown).toLocaleString(), p: pct.toFixed(3), c: Math.round(s.circulating).toLocaleString() })}</small><div className="burnmeter" style={{ margin: '6px 0 0' }}><i style={{ width: `${barPct}%` }} /></div></div>
    <div className="bpromo-r"><b>{(shown / 1e6).toFixed(2)}M</b><small>{t('gone forever')}</small></div>
  </div>
}
export default function MeteoraPage() {
  useDocumentTitle(`Meteora × Ember · ${config.siteName}`); const { quoteOf } = useData(); const met = quoteOf(MET_MINT)
  const r = usePoll(() => api.meteoraStats(), 60_000); const d: MeteoraStats | null = r.data && !r.data.warming ? r.data : null; const now = useNow(1000)
  const [tab, setTab] = useState<'overview' | 'transparency'>('overview')
  const hist = usePoll(() => api.history(), 300_000).data; const days = useMemo(() => [...(hist?.days || [])].reverse().slice(-14), [hist])
  const series = (k: 'volumeUsd' | 'feesUsd' | 'paidUsd' | 'meteora') => days.map(x => (k === 'meteora' ? x.feesUsd * 0.25 : x[k]))
  const jupDaily = useMemo(() => (d?.jup?.daily || []).slice(-14).map(x => x.volume), [d])
  const sparks: number[][] = [jupDaily.length >= 2 ? jupDaily : series('volumeUsd'), series('feesUsd'), series('paidUsd'), series('meteora')]
  const trend = (a: number[]) => (a.length >= 2 && a[a.length - 2] > 0 ? ((a[a.length - 1] - a[a.length - 2]) / a[a.length - 2]) * 100 : 0)
  const big = useMemo(() => d ? [
    [d.jup ? t('Volume on Ember tokens') : t('Volume on Meteora'), d.totals.volumeUsd, usd, d.jup ? ((d.totals.dlmm?.pools || 0) > 0 ? t('{v} in the last 24h · Jupiter launchpad stats · {p} of it on Ember\'s own pools ({c} curves, {d} DAMM v2, {x} DLMM Pro)', { v: usd(d.totals.volume24hUsd), p: usd(d.totals.poolVolumeUsd || 0, { compact: true }), c: usd(d.totals.onChain?.curveVolumeUsd || 0, { compact: true }), d: usd(d.totals.onChain?.dammVolumeUsd || 0, { compact: true }), x: usd(d.totals.dlmm?.volumeUsd || 0, { compact: true }) }) : t('{v} in the last 24h · Jupiter launchpad stats · {p} of it on Ember\'s own pools ({c} curves, {d} DAMM v2)', { v: usd(d.totals.volume24hUsd), p: usd(d.totals.poolVolumeUsd || 0, { compact: true }), c: usd(d.totals.onChain?.curveVolumeUsd || 0, { compact: true }), d: usd(d.totals.onChain?.dammVolumeUsd || 0, { compact: true }) })) : d.totals.onChain ? ((d.totals.dlmm?.pools || 0) > 0 ? t('{v} in the last 24h · {c} on curves, {d} on DAMM v2, {x} on DLMM Pro', { v: usd(d.totals.volume24hUsd), c: usd(d.totals.onChain.curveVolumeUsd, { compact: true }), d: usd(d.totals.onChain.dammVolumeUsd, { compact: true }), x: usd(d.totals.dlmm?.volumeUsd || 0, { compact: true }) }) : t('{v} in the last 24h · {c} on curves, {d} on DAMM v2', { v: usd(d.totals.volume24hUsd), c: usd(d.totals.onChain.curveVolumeUsd, { compact: true }), d: usd(d.totals.onChain.dammVolumeUsd, { compact: true }) })) : t('{v} in the last 24h', { v: usd(d.totals.volume24hUsd) })],
    [t('Trading fees on Ember pools'), d.totals.feesUsd, usd, ((d.totals.dlmm?.pools || 0) > 0 ? t('{v} in the last 24h · read from the lifetime fee counters of every curve and DAMM v2 pool, and from the keeper\'s claims on the DLMM Pro pools', { v: usd(d.totals.fees24hUsd) }) : t('{v} in the last 24h · read from the lifetime fee counters of every curve and DAMM v2 pool', { v: usd(d.totals.fees24hUsd) }))],
    [t('Fees shared with holders & co'), d.totals.paidOutUsd, usd, t('{a} holder payouts · {b} lotto winners', { a: num(d.activity.holderPayouts, 0), b: num(d.activity.lottoWinners, 0) })],
    [d.totals.onChain?.protocolUsd ? t('Meteora protocol fees') : t('Meteora protocol fees (est.)'), d.totals.meteoraProtocolUsd, usd, d.totals.onChain?.protocolUsd ? ((d.totals.dlmm?.pools || 0) > 0 ? t('what the curves and DAMM v2 pools booked for the Meteora protocol on chain, plus {p}% of the fees of the DLMM Pro pools', { p: Math.round((1 - (d.totals.dlmm?.liquidityShare ?? 0.8)) * 100) }) : t('what the pools booked for the Meteora protocol, on chain')) : t('{p}% of trading fees go to the Meteora protocol', { p: Math.round(d.totals.meteoraProtocolShare * 100) })],
  ] as Array<[string, number, (v: number) => string, string]> : [], [d])
  return <div className="wrap page met-page">
    <section className="page-hero met-hero">
      <div className="ph-glow" aria-hidden="true" /><div className="ph-dots" aria-hidden="true" />
      <div className="ph-row">
        <div className="met-lockup" aria-hidden="true"><span className="met-b"><Avatar name="MET" image={met?.icon} size={30} /></span><i>×</i><span className="met-b ember"><img src="/brand/ember-64.png" width={30} height={32} alt="" /></span></div>
        <div className="ph-copy">
          <span className="ph-eyebrow"><i /><a href="https://www.meteora.ag" target="_blank" rel="noreferrer">meteora.ag</a><b>×</b><Link to="/markets">embercurve.fun</Link></span>
          <h1>{t('Built on Meteora')}<span className="coral-dot">.</span></h1>
          <p>{t('Every Ember coin lives on Meteora: new launches in a DLMM Pro pool they graduate inside, earlier ones on a curve that graduated into locked DAMM v2 liquidity. What that has generated, and where every fee went, live:')}</p>
        </div>
        {d ? <div className="ph-stats"><div><b>{usd(d.totals.volumeUsd)}</b><span>{t('Volume')}</span></div><div><b>{usd(d.totals.feesUsd)}</b><span>{t('Fees')}</span></div><div><b>{num(d.activity.coins, 0)}</b><span>{t('Coins')}</span></div></div> : null}
      </div>
      <div className="ph-foot"><div className="ph-tabs" style={{ marginLeft: 0 }}><PhTab on={tab === 'overview'} onClick={() => setTab('overview')}>{t('Overview')}</PhTab><PhTab on={tab === 'transparency'} onClick={() => setTab('transparency')}>{t('Transparency')}</PhTab></div>
        {d ? <span className="met-snapline">{t('Snapshot {a} ago · next refresh in {b} · counting since {c}', { a: ago(d.computedAt), b: mmss(Math.max(0, d.nextAt - now / 1000)), c: new Date(d.since * 1000).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }) })}</span> : null}</div>
    </section>
    {tab === 'overview' ? <>
      <EmberBurnBar />
      <div className="bigstats">{d ? big.map(([k, v, f, sub], i) => { const sp = sparks[i] || []; const tr = trend(sp); return <div key={k} className="bigstat"><div className="k">{k}</div><div className="v"><Rolling value={v} fmt={f} />{sp.length >= 2 ? <span className={`trend ${tr >= 0 ? 'up' : 'down'}`} title={t('vs the previous day')}>{tr >= 0 ? '↗' : '↘'} {Math.abs(tr).toFixed(0)}%</span> : null}</div><div className="s">{sub}</div>{sp.length >= 2 ? <div className="sparkbg"><Spark points={sp} color={tr >= 0 ? 'var(--up)' : 'var(--down)'} w={110} h={30} /></div> : null}</div> }) : [0, 1, 2, 3].map(i => <div key={i} className="bigstat"><Skel w={120} h={14} /><div style={{ marginTop: 10 }}><Skel w={150} h={30} /></div></div>)}</div>
      {d?.jup ? <p className="fine">{t('volume per Jupiter launchpad stats (#{r} of {n} launchpads by 30d volume, read {a} ago)', { r: d.jup.rank, n: d.jup.launchpads, a: ago(d.jup.at) })}{d.totals.onChain ? <> · {((d.totals.dlmm?.pools || 0) > 0 ? t('fees read from the lifetime counters of every pool ({n} curves, {m} DAMM v2 pools) and from the keeper\'s claims on {k} DLMM Pro pools, refreshed hourly', { n: num(d.totals.onChain.pools, 0), m: num(d.totals.onChain.dammPools, 0), k: num(d.totals.dlmm?.pools || 0, 0) }) : t('fees read from the lifetime counters of every pool ({n} curves, {m} DAMM v2 pools), refreshed hourly', { n: num(d.totals.onChain.pools, 0), m: num(d.totals.onChain.dammPools, 0) }))}</> : null}</p> : null}
      {d ? <p className="fine">{d.jup ? t("Volume, traders and market share come from Jupiter's launchpad statistics (datapi.jup.ag), which count every trade of an Ember token Jupiter indexed on any venue; that is the figure jup.ag shows for Ember. Trading fees are read from the lifetime counters of Ember's own curves and DAMM v2 pools, so they cover exactly the volume that paid Ember a fee. Meteora protocol fees are what the pools booked on chain; Solana network fees are an estimate (≈0.00012 SOL per transaction); transaction counts are a lower bound.") : t("Volume and fees are derived from the on-chain fee claims recorded in Ember's ledger (exact) with the trade index as a floor. Meteora protocol fees and Solana network fees are estimates ({p}% of trading fees; ≈0.00012 SOL per transaction). Unique traders and transaction counts are lower bounds: only what Ember observed.", { p: Math.round(d.totals.meteoraProtocolShare * 100) })}{(d.totals.dlmm?.pools || 0) > 0 ? ` ${t('A DLMM Pro launch pool keeps no lifetime counters: its fees are the keeper\'s claims from the pool\'s locked liquidity divided by the {s}% of every fee that liquidity earns, and its volume is those fees divided by the coin\'s tax, with the trade index as a floor.', { s: Math.round((d.totals.dlmm?.liquidityShare ?? 0.8) * 100) })}` : ''}</p> : null}
    </> : <TransparencySection />}
  </div>
}
