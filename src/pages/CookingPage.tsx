import { useMemo } from 'react'
import { t } from '../lib/i18n'
import { Link } from 'react-router-dom'
import { Avatar, Countdown, ModeTag, PairTag, Ring, Skel } from '../components/ui'
import { MODE_META } from '../lib/api'
import { config } from '../lib/config'
import { NONE, ago, num, pct, usd } from '../lib/format'
import { useData, useDocumentTitle, useLocalState } from '../lib/hooks'
import { PageHero, PhTab } from '../components/redesign/PageHero'

export default function CookingPage() {
  const { markets, loading } = useData(); useDocumentTitle(`Cooking · ${config.siteName}`)
  const [sort, setSort] = useLocalState<'closest' | 'newest'>('ember-cook-sort', 'closest')
  const rows = useMemo(() => markets.filter(m => !m.error && !m.graduated && !m.notCooking).sort((a, b) => sort === 'closest' ? (((b.progress || 0) - (a.progress || 0)) || ((b.createdAt || 0) - (a.createdAt || 0))) : ((b.createdAt || 0) - (a.createdAt || 0))), [markets, sort])
  const king = useMemo(() => [...markets].filter(m => !m.graduated && !m.error && !m.notCooking).sort((a, b) => (b.progress || 0) - (a.progress || 0))[0], [markets])
  const grads = markets.filter(m => m.graduated).length
  return <div className="wrap page">
    <PageHero emoji="🔥" eyebrow={t('ON THE CURVE, RIGHT NOW')} title={t('Cooking')} className="cooking-hero"
      sub={t('Every coin still on its bonding curve, racing for graduation. The bar fills, the curve completes, the liquidity locks.')}
      stats={[{ v: rows.length, l: t('cooking') }, { v: king ? pct(king.progress || 0) : NONE, l: t('closest') }, { v: grads, l: t('graduated') }]}
      tabs={<>{([['closest', t('Closest to graduation')], ['newest', t('Newest')]] as const).map(([id, label]) => <PhTab key={id} on={sort === id} onClick={() => setSort(id)}>{label}</PhTab>)}</>} />
    {king ? <Link to={king.route} className="route" style={{ display: 'block', marginBottom: 18, background: 'linear-gradient(120deg, color-mix(in srgb, var(--gold) 28%, var(--sur)), var(--sur))' }}><div className="k"><span>👑</span>{t('Closest to graduation')} · {king.name}<span className="cd">{MODE_META[king.mode].verb} <Countdown to={king.module?.nextRunAt} prefix={t('in') ? t('in') + ' ' : ''} suffix={t('in-suffix')} /></span></div><div className="hstack" style={{ gap: 14 }}><Ring p={king.progress || 0} /><div><div className="big">{usd(king.marketCapUsd)} <small className="muted" style={{ fontSize: 14, fontFamily: 'var(--font)', fontWeight: 500 }}>{t('of {v}', { v: usd(king.graduateUsd) })}</small></div><div className="sub">{t('paired with')} <b>{king.quoteTicker}</b> · {t('{n} holders', { n: num(king.holders, 0) })} · {t('{v} volume', { v: usd(king.volume24hUsd) })}</div></div></div></Link> : null}
    <div className="tbl cooking">
      {loading && !markets.length ? [0, 1, 2].map(i => <div key={i} className="tr"><Skel w={200} /></div>) : null}
      {!loading && !rows.length ? <div className="empty"><b>{t('Nothing cooking yet')}</b><Link to="/launch" style={{ color: 'var(--coral)', fontWeight: 600 }}>{t('Light the first one →')}</Link></div> : null}
      {rows.map(m => <Link key={m.pool} to={m.route} className="tr">
        <div className="tk"><Avatar name={m.symbol} image={m.image} size={40} square /><div style={{ minWidth: 0 }}><div className="nm">{m.name}<small>{m.symbol}</small></div><div className="meta"><PairTag ticker={m.quoteTicker} icon={m.quoteIcon} override={m.quoteIconOverride} small /><ModeTag mode={m.mode} holdersBps={m.holdersBps} small /><span className="tag live" style={{ height: 20, fontSize: 11 }}>{ago(m.createdAt)} {t('ago')}</span></div></div></div>
        <div className="cell c-mc" data-l={t('Market cap')}><div className="big">{usd(m.marketCapUsd)}</div><div className="sm">{m.noGraduation ? t('Uniswap v3 · 1%') : t('{p}% of {v}', { p: Math.round((m.progress || 0) * 100), v: usd(m.graduateUsd) })}</div></div>
        <div className="cell c-vol" data-l={t('Volume')}><div className="big">{usd(m.volume24hUsd)}</div><div className="sm">{t('{n} trades', { n: m.trades24h || 0 })}</div></div>
        <div className="cell c-fees" data-l={t('Holders')}><div className="big">{num(m.holders, 0)}</div><div className="sm">{t('holders')}</div></div>
        <div className="cell c-hold" data-l={t('Next payout')}><div className="big"><Countdown to={m.module?.nextRunAt} /></div><div className="sm">{MODE_META[m.mode].verb.toLowerCase()}</div></div>
        <div className="c-tr"><Ring p={m.progress || 0} /></div>
      </Link>)}
    </div>
  </div>
}
