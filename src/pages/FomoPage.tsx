import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { t } from '../lib/i18n'
import { api, type FomoBoard, type FomoBoardCoin, type FomoBoardCoinLite, type FomoBoardTrader } from '../lib/api'
import { config } from '../lib/config'
import { Avatar, Icon, PairTag, Skel } from '../components/ui'
import { FomoPic } from '../components/Launch'
import { VerifiedBadge } from '../components/Curated'
import { ago, num, pct, short, usd } from '../lib/format'
import { useDocumentTitle, usePoll } from '../lib/hooks'
import { useWallet } from '@solana/wallet-adapter-react'

/* 👀 /fomo: the fomode leaderboard. Only coins launched with the fomode👀 module appear here, and the people ranked are not the
   deployers (they get nothing) but the FOMO traders those coins pay. Two views of the same money: by trader (the sum over their coins)
   and by coin. Amounts come from the ledger in USD at the time each payout was booked. */

type Tab = 'traders' | 'coins'
type Sort = 'paid' | 'day' | 'new' | 'coins'
const fmtN = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K` : String(Math.round(n))
const lastPaid = (at: number) => (at ? t('last paid {a} ago', { a: ago(at) }) : t('nothing paid yet'))

function Figure({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'up' }) {
  return <div className={`fb-fig${tone ? ` ${tone}` : ''}`}><span className="fb-fig-v">{value}</span><span className="fb-fig-l">{label}</span>{sub ? <span className="fb-fig-s">{sub}</span> : null}</div>
}
function Rank({ n }: { n: number }) { return <span className={`fb-rank${n <= 3 ? ` top r${n}` : ''}`} aria-label={t('Rank {n}', { n })}>{n <= 3 ? ['🥇', '🥈', '🥉'][n - 1] : `#${n}`}</span> }
function CoinChip({ c }: { c: FomoBoardCoinLite }) {
  return <Link to={c.route} className={`fb-chip${c.flame ? ' flame' : ''}`} title={c.flame ? t('{n}: Flame {p}, {p}% of the supply at graduation, fees to holders', { n: c.name, p: c.flamePct || 60 }) : c.name}><Avatar name={c.symbol} image={c.image} size={22} square /><b>${c.symbol}</b>{c.flame ? <em>🔥</em> : null}<span>{usd(c.totalUsd)}</span>{c.graduated ? <i className="grad" title={t('Graduated')}>✓</i> : <i className="prog" style={{ ['--p' as string]: `${Math.round((c.progress || 0) * 100)}%` }} title={t('{p} to graduation', { p: pct(c.progress) })} />}</Link>
}

function TraderCard({ x, lead }: { x: FomoBoardTrader; lead?: boolean }) {
  return <article className={`fb-card${lead ? ' lead' : ''}`}>
    <Rank n={x.rank} />
    <a href={x.x} target="_blank" rel="noreferrer" className="fb-who" aria-label={`@${x.handle}`}><FomoPic pic={x.pic} name={x.name || x.handle} size={lead ? 64 : 52} /></a>
    <div className="fb-main">
      <header className="fb-head">
        <h2><a href={x.x} target="_blank" rel="noreferrer">{x.name || `@${x.handle}`}</a><VerifiedBadge size={lead ? 18 : 15} /></h2>
        <a href={x.x} target="_blank" rel="noreferrer" className="fb-handle">@{x.handle} ↗</a>
      </header>
      <p className="fb-meta">{x.clan ? <span>{x.clan} #{x.clanRank}</span> : null}<span>{fmtN(x.followers)} {t('followers')}</span><span>{t('FOMO PnL')} {usd(x.pnl)}</span><span className="mono" title={x.wallet}>{short(x.wallet)}</span></p>
      <div className="fb-chips">{x.coins.map(c => <CoinChip key={c.pool} c={c} />)}</div>
    </div>
    <div className="fb-paid">
      <b>{usd(x.totalUsd)}</b><small>{t('received')}{x.airdropUsd > 0 ? ` · ${t('{v} of it airdropped', { v: usd(x.airdropUsd) })}` : ''}{x.holdersUsd ? ` · 🔥 ${t('{v} to holders', { v: usd(x.holdersUsd) })}` : ''}</small>
      <span className={x.paid24hUsd > 0 ? 'up' : ''}>{x.paid24hUsd > 0 ? `+${usd(x.paid24hUsd)}` : usd(0)} <em>{t('in 24h')}</em></span>
      <small>{x.coinsCount === 1 ? t('1 coin') : t('{n} coins', { n: x.coinsCount })} · {t('{n} rounds', { n: num(x.rounds, 0) })} · {lastPaid(x.lastPaidAt)}</small>
    </div>
  </article>
}

function CoinRow({ c }: { c: FomoBoardCoin }) {
  return <article className="fb-coin">
    <Rank n={c.rank} />
    <Link to={c.route} className="fb-coin-id"><Avatar name={c.symbol} image={c.image} size={44} square /><span><b>{c.name}</b><small>${c.symbol} <PairTag ticker={c.quoteTicker} small /></small></span></Link>
    <a href={c.fomo.x} target="_blank" rel="noreferrer" className="fb-coin-to"><em>{c.flame ? `🔥 ${t('for')}` : t('pays')}</em><FomoPic pic={c.fomo.pic} name={c.fomo.name || c.fomo.handle} size={28} /><span><b>{c.fomo.name || `@${c.fomo.handle}`} <VerifiedBadge size={13} label={false} /></b><small>@{c.fomo.handle}</small></span></a>
    <div className="fb-coin-paid"><b>{c.flame ? usd(c.holdersUsd || 0) : usd(c.totalUsd)}</b>{c.flame ? <small>{t('to holders')} · {t('{p}% of the supply to the trader at graduation', { p: c.fomo?.flamePct || c.flamePct || 60 })}</small> : null}<small>{c.paid24hUsd > 0 ? <i className="up">+{usd(c.paid24hUsd)} {t('in 24h')}</i> : `${usd(0)} ${t('in 24h')}`}</small><small>{t('{n} rounds', { n: num(c.rounds, 0) })} · {lastPaid(c.lastPaidAt)}</small></div>
    <div className="fb-coin-mkt"><b>{usd(c.marketCapUsd)}</b><small>{t('Market cap')} · {c.holders ? `${num(c.holders, 0)} ${t('holders')}` : t('no holders yet')}</small>{c.graduated ? <small className="grad">✓ {t('Graduated')} · {c.dlmm ? 'DLMM Pro' : 'DAMM v2'}</small> : <span className="fb-curve" role="img" aria-label={t('{p} of the way to graduation', { p: pct(c.progress) })}><i style={{ width: `${Math.round((c.progress || 0) * 100)}%` }} /></span>}</div>
    <Link to={c.route} className="btn btn-ghost fb-coin-go">{t('Trade')}</Link>
  </article>
}

export default function FomoPage() {
  useDocumentTitle(`fomode👀 · ${config.siteName}`)
  const { data, loading, error } = usePoll<FomoBoard>(() => api.fomoBoard(), 20_000)
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const me = usePoll(() => api.adminMe(owner), 60_000, [owner], Boolean(owner)) /* admins get a link to the directory panel */
  const [tab, setTab] = useState<Tab>('traders'); const [sort, setSort] = useState<Sort>('paid'); const [q, setQ] = useState('')
  const share = data ? data.shareBps / 100 : 80
  const needle = q.trim().toLowerCase()
  const traders = useMemo(() => {
    let rows = data?.traders || []
    if (needle) rows = rows.filter(x => [x.handle, x.name, x.clan, x.wallet, ...x.coins.flatMap(c => [c.symbol, c.name])].some(s => String(s || '').toLowerCase().includes(needle)))
    const by: Record<Sort, (a: FomoBoardTrader, b: FomoBoardTrader) => number> = { paid: (a, b) => b.totalUsd - a.totalUsd || a.rank - b.rank, day: (a, b) => b.paid24hUsd - a.paid24hUsd || a.rank - b.rank, new: (a, b) => b.firstCoinAt - a.firstCoinAt, coins: (a, b) => b.coinsCount - a.coinsCount || a.rank - b.rank }
    return [...rows].sort(by[sort])
  }, [data, needle, sort])
  const coins = useMemo(() => {
    let rows = data?.coins || []
    if (needle) rows = rows.filter(c => [c.symbol, c.name, c.fomo.handle, c.fomo.name, c.fomo.clan, c.mint].some(s => String(s || '').toLowerCase().includes(needle)))
    const by: Record<Sort, (a: FomoBoardCoin, b: FomoBoardCoin) => number> = { paid: (a, b) => b.totalUsd - a.totalUsd || a.rank - b.rank, day: (a, b) => b.paid24hUsd - a.paid24hUsd || a.rank - b.rank, new: (a, b) => b.createdAt - a.createdAt, coins: (a, b) => b.marketCapUsd - a.marketCapUsd }
    return [...rows].sort(by[sort])
  }, [data, needle, sort])
  const T = data?.totals
  const empty = data && !data.coins.length
  const paused = Boolean(data?.paused)
  return <div className="wrap page fomo-page">
    <section className="fb-hero">
      <div className="fb-hero-eyes" aria-hidden="true"><span>👀</span></div>
      <div className="fb-hero-body">
        <h1>{t('fomode👀 leaderboard')}</h1>
        <p className="fb-lede">{t('Coins launched for traders on the FOMO leaderboard, ranked by what each trader has received. The deployer gets nothing: {p}% of every claim goes to the trader, on the curve and after graduation, plus 10% of the supply at graduation.', { p: share })}</p>
        <div className="fb-figs">
          <Figure label={t('Paid to traders')} value={T ? usd(T.paidUsd) : '…'} sub={t('all-time, fees + airdrops')} tone="up" />
          <Figure label={t('Last 24h')} value={T ? usd(T.paid24hUsd) : '…'} />
          <Figure label={t('fomode coins')} value={T ? String(T.coins) : '…'} sub={T?.graduated ? t('{n} graduated', { n: T.graduated }) : undefined} />
          <Figure label={t('Traders paid')} value={T ? String(T.traders) : '…'} />
          <Figure label={t('24h volume')} value={T ? usd(T.volume24hUsd) : '…'} />
        </div>
        {paused ? <div className="fb-paused" role="status"><b>⏸ {t('Paused')}</b><span>{t('New fomode launches are paused by the operator. Coins already launched keep paying their trader.')}</span></div> : null}
        <div className="fb-cta">{paused ? <span className="btn btn-ghost fb-soon" aria-disabled="true">👀 {t('Launch a fomode coin')} · {t('paused')}</span> : <Link to="/launch" className="btn btn-cta">👀 {t('Launch a fomode coin')}</Link>}<a href="https://fomo.family" target="_blank" rel="noreferrer" className="btn btn-ghost">fomo.family ↗</a><Link to="/how#fomo" className="fb-how">{t('How a fomode coin works')}</Link>{me.data?.admin ? <Link to="/admin/fomo" className="fb-how">🛠 {t('Admin: directory & pause')}</Link> : null}</div>
      </div>
    </section>

    <div className="fb-rules" role="list"><span role="listitem">2% {t('tax')}</span><span role="listitem">$40K {t('graduation')}</span><span role="listitem">{t('{p}% of every claim to the trader', { p: share })}</span><span role="listitem">{t('10% of the supply airdropped at graduation')}</span><span role="listitem">🔥 {t('Flame 50 / 60: half or 60% of the supply, every fee to holders')}</span><span role="listitem">{t('wallet from fomo.family')}</span><span role="listitem">{t('holders can vote the trader, the fee route or a new module')}</span></div>

    <div className="fb-bar">
      <div className="tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === 'traders'} className={tab === 'traders' ? 'on' : ''} onClick={() => setTab('traders')}>{t('Traders')}{T ? <small>{T.traders}</small> : null}</button><button type="button" role="tab" aria-selected={tab === 'coins'} className={tab === 'coins' ? 'on' : ''} onClick={() => setTab('coins')}>{t('Coins')}{T ? <small>{T.coins}</small> : null}</button></div>
      <label className="pairsearch fb-search">{Icon.search()}<input placeholder={t('Search a trader, a clan or a coin')} value={q} onChange={e => setQ(e.target.value)} aria-label={t('Search')} /></label>
      <div className="tabs fb-sorts" role="tablist" aria-label={t('Sort')}>{([['paid', t('Top paid')], ['day', t('24h')], ['new', t('Newest')], ['coins', tab === 'traders' ? t('Most coins') : t('Market cap')]] as Array<[Sort, string]>).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={sort === id} className={sort === id ? 'on' : ''} onClick={() => setSort(id)}>{label}</button>)}</div>
    </div>

    {error && !data ? <div className="empty"><b>{t('Could not load the leaderboard')}</b><div className="muted">{error}</div></div>
      : loading && !data ? <div className="fb-list">{[0, 1, 2].map(i => <div key={i} className="fb-card skel"><Skel w={52} h={52} /><div style={{ flex: 1 }}><Skel w={200} h={20} /><br /><Skel w={'70%'} h={14} /></div><Skel w={110} h={30} /></div>)}</div>
        : empty ? <div className="fb-empty"><span aria-hidden="true">👀</span><h2>{t('No fomode coin has launched yet')}</h2><p>{paused ? t('Launches are paused right now. When they reopen: pick a trader on the FOMO leaderboard and every fee your coin makes goes to them, verified, automatically.') : t('Be the first: pick a trader on the FOMO leaderboard and every fee your coin makes goes to them, verified, automatically.')}</p>{paused ? null : <Link to="/launch" className="btn btn-cta">{t('Launch a fomode coin')}</Link>}</div>
          : tab === 'traders'
            ? (traders.length ? <div className="fb-list">{traders.map((x, i) => <TraderCard key={x.handle} x={x} lead={i === 0 && sort === 'paid' && !needle} />)}</div> : <div className="empty"><b>{t('No trader matches {q}', { q })}</b></div>)
            : (coins.length ? <div className="fb-list coins">{coins.map(c => <CoinRow key={c.pool} c={c} />)}</div> : <div className="empty"><b>{t('No coin matches {q}', { q })}</b></div>)}

    {data ? <p className="fb-foot muted">{t('Amounts are what the ledger booked, in USD at the time of each payout: {p}% of every claim on the curve and on DAMM v2, and the 10% airdrop priced at graduation. Updated {a} ago.', { p: share, a: ago(data.computedAt) })} {config.demo ? t('Demo figures.') : ''}</p> : null}
  </div>
}
