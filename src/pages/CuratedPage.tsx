import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { t, locale } from '../lib/i18n'
import { Avatar, ModeTag, PairTag, Skel } from '../components/ui'
import { Hallmark, curatedDate } from '../components/Curated'
import type { Market } from '../lib/api'
import { config } from '../lib/config'
import { NONE, num, pct, usd } from '../lib/format'
import { useData, useDocumentTitle } from '../lib/hooks'

/* Curated launches. Not a grid of identical cards: each coin gets one wide plate, and the thing only this page has is the curator's note (why Ember Curve
   picked it), set large. The newest pick leads. The only motion on the page is the seal striking once on load. */

const paidToHolders = (m: Market) => Number(m.allTime?.paidUsd || 0)

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="cp-fig"><span className="cp-fig-v">{value}</span><span className="cp-fig-l">{label}</span>{sub ? <span className="cp-fig-s">{sub}</span> : null}</div>
}

function Plate({ m, lead }: { m: Market; lead?: boolean }) {
  const links = [m.links?.website ? { href: m.links.website, label: t('Website') } : null, m.links?.x ? { href: m.links.x, label: 'X' } : null, m.links?.telegram ? { href: m.links.telegram, label: 'Telegram' } : null, m.links?.discord ? { href: m.links.discord, label: 'Discord' } : null].filter(Boolean) as { href: string; label: string }[]
  return <article className={`cplate${lead ? ' lead' : ''}`}>
    <Link to={m.route} className="cp-id" aria-label={t('Open {s}', { s: m.symbol })}>
      <span className="cp-av"><Avatar name={m.symbol} image={m.image} size={lead ? 104 : 76} square /><i className="cp-seal"><Hallmark size={lead ? 40 : 32} /></i></span>
    </Link>
    <div className="cp-main">
      <header className="cp-head">
        <h2><Link to={m.route}>{m.name}</Link><small>${m.symbol}</small></h2>
        <div className="cp-tags"><PairTag ticker={m.quoteTicker} icon={m.quoteIcon} override={m.quoteIconOverride} small /><ModeTag mode={m.mode} holdersBps={m.holdersBps} badge={m.listed?.badge} color={m.listed?.color} />{m.graduated ? <span className="tag">{t('Graduated')}</span> : null}</div>
      </header>
      {m.curatedNote ? <blockquote className="cp-note">{m.curatedNote}</blockquote> : null}
      {m.description ? <p className="cp-desc">{m.description}</p> : null}
      <div className="cp-figs">
        <Figure label={t('Market cap')} value={usd(m.marketCapUsd)} sub={m.graduated ? (m.dlmm ? t('DLMM Pro · locked LP') : t('DAMM v2 · locked LP')) : t('{p} to {v}', { p: pct(m.progress), v: usd(m.graduateUsd) })} />
        <Figure label={t('24h volume')} value={usd(m.volume24hUsd)} />
        <Figure label={t('Holders')} value={m.holders ? `${num(m.holders, 0)}${m.holdersCapped ? '+' : ''}` : NONE} />
        <Figure label={t('Paid out by its module')} value={usd(paidToHolders(m))} sub={m.allTime?.rounds ? t('{n} rounds', { n: num(m.allTime.rounds, 0) }) : undefined} />
      </div>
      {!m.graduated ? <div className="cp-curve" role="img" aria-label={t('{p} of the way to graduation', { p: pct(m.progress) })}><i style={{ width: `${Math.round((m.progress || 0) * 100)}%` }} /></div> : null}
      <footer className="cp-foot">
        <span className="cp-links">{links.map(x => <a key={x.label} href={x.href} target="_blank" rel="noopener noreferrer">{x.label}</a>)}</span>
        {m.curatedAt ? <span className="cp-when">{t('Curated {d}', { d: curatedDate(m.curatedAt) })}</span> : null}
        <Link to={m.route} className="btn btn-cta cp-trade">{t('Trade {s}', { s: m.symbol })}</Link>
      </footer>
    </div>
  </article>
}

export default function CuratedPage() {
  const { markets, loading } = useData(); useDocumentTitle(`${t('Curated')} · ${config.siteName}`)
  const rows = useMemo(() => markets.filter(m => m.curated && !m.error).sort((a, b) => (b.curatedAt || 0) - (a.curatedAt || 0)), [markets])
  const paid = rows.reduce((n, m) => n + paidToHolders(m), 0)
  const rounds = rows.reduce((n, m) => n + Number(m.allTime?.rounds || 0), 0)
  const holders = rows.reduce((n, m) => n + Number(m.holders || 0), 0)
  return <div className="wrap page curated-page">
    <section className="cp-hero slim">
      <div className="ph-glow" aria-hidden="true" /><div className="ph-dots" aria-hidden="true" />
      <div className="cp-hero-seal"><Hallmark size={104} strike /></div>
      <div className="cp-hero-body">
        <span className="ph-eyebrow"><i />{t('HAND-PICKED, ON THE RECORD')}</span>
        <h1>{t('Curated by Ember Curve')}</h1>
        <p className="cp-lede">{t('Anyone can launch on Ember. These are the coins our team looked into and chose to put our mark on.')}{' '}{rows.length ? <>{rows.length === 1 ? t('One coin carries the mark so far.') : t('{n} coins carry the mark so far.', { n: rows.length })}{paid > 0 ? `${locale().startsWith('zh') ? '' : ' '}${t('Together their modules have paid out {v}.', { v: usd(paid) })}` : ''}</> : null}</p>
      </div>
      <div className="ph-stats cp-stats"><div><b>{rows.length}</b><span>{t('with the mark')}</span></div><div><b>{usd(paid)}</b><span>{t('paid out')}</span></div><div><b>{num(rounds, 0)}</b><span>{t('rounds')}</span></div><div><b>{num(holders, 0)}</b><span>{t('Holders')}</span></div></div>
    </section>
    <div className="cp-standards">
      <div className="cp-std"><span className="cp-std-ic">🔍</span><b>{t('The people')}</b><p>{t('We know who is behind the coin and have talked with them before the mark goes on.')}</p></div>
      <div className="cp-std"><span className="cp-std-ic">🧾</span><b>{t('The fees')}</b><p>{t('Its fee routing is checked against the public ledger: what was promised is what is paid.')}</p></div>
      <div className="cp-std"><span className="cp-std-ic">📜</span><b>{t('The record')}</b><p>{t('It has done what it said it would. The mark is reviewed and can be taken away.')}</p></div>
    </div>
    <p className="cp-disclaimer fine">{t('The mark is our opinion of a project. It is not financial advice and it is not a promise about price. Curated coins can go to zero like any other coin. The mark can be taken away.')}</p>

    {loading && !markets.length ? <div className="cplates">{[0, 1].map(i => <div key={i} className="cplate skel"><Skel w={76} h={76} /><div style={{ flex: 1 }}><Skel w={220} h={22} /><br /><Skel w={'80%'} h={16} /><br /><Skel w={'60%'} h={16} /></div></div>)}</div>
      : rows.length ? <div className="cplates">{rows.map((m, i) => <Plate key={m.pool} m={m} lead={i === 0} />)}</div>
        : <div className="cp-empty"><Hallmark size={64} /><h2>{t('No coin carries the mark yet')}</h2><p>{t('The first curated launches will appear here. Every coin on Ember is still open to trade on the markets page.')}</p><Link to="/markets" className="btn btn-ghost">{t('Browse all markets')}</Link></div>}
  </div>
}
