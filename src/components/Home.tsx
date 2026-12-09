import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { holderModuleBps, t, locale } from '../lib/i18n'
import { CuratedBadge, Hallmark, PayBoxBadge, PolyBadge, SeekerBadge, viaPayBox, viaPoly, viaSeeker } from './Curated'
import { Link } from 'react-router-dom'
import { MODE_META, type Market, type Mode, type Quote, type Totals } from '../lib/api'
import { ago, num, pct, price, usd } from '../lib/format'
import { useData, useIsMobile, useLocalState, useNow } from '../lib/hooks'
import { Avatar, Countdown, Icon, ModeIcon, ModeTag, PairTag, Ring, ScrollRow, Skel, Spark, Tabs, TaxTag, moduleSummary, pairShown } from './ui'
import { CountUp } from './Council2'
import { CreatorX } from './X'

const fmtQ = (v: number, t: string) => `${v.toLocaleString(undefined, { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 2 : 4 })} ${t}`

/** Where the fees went - all time (ledger totals), with the last 24h as context. */
export function FeeFlow({ markets, totals }: { markets: Market[]; totals: Totals | null }) {
  const ff = useMemo(() => {
    const day = markets.reduce((a, m) => a + (m.fees24hUsd || 0), 0)
    const est: Record<Mode, number> = { wall: 0, bedrock: 0, farm: 0, citadel: 0, redpacket: 0, blackout: 0, paper: 0, friends: 0, tollgate: 0, reflection: 0, turnstile: 0, ipobell: 0, earnings: 0, roadshow: 0, target: 0, billboard: 0, mosaic: 0, relay: 0, pulse: 0, yolo: 0, listed: 0, holders: 0, burn: 0, booster: 0, perp: 0, predict: 0, sister: 0, diamond: 0, vault: 0, lotto: 0, split: 0, keep: 0, dip: 0, bounty: 0, lp: 0, deep: 0, basket: 0, window: 0, fomo: 0, xmoney: 0, gacha: 0, ghost: 0, veil: 0 }; const claimShare = (m: Market) => (m.shareBps ?? (m.mode === 'basket' ? 9500 : m.mode === 'fomo' ? 8000 : m.mode === 'keep' || m.mode === 'split' ? 4000 : holderModuleBps())) / 10000 // the module's share of what Ember claims: 40% Keep it / Split, 60% holder modules, 95% Stock Basket
    let sideSum = 0, feeSum = 0; for (const m of markets) { const fees = m.allTime?.feesUsd || m.fees24hUsd || 0; est[m.mode] += fees * claimShare(m); sideSum += fees * claimShare(m); feeSum += fees }
    const sideFrac = feeSum > 0 ? sideSum / feeSum : holderModuleBps() / 10000
    const all = Math.max(totals?.claimedUsd || 0, markets.reduce((a, m) => a + (m.allTime?.feesUsd || 0), 0))
    const k = totals?.byKindUsd || {}; const paid = totals?.paidUsd || 0
    const by = { holders: paid > 0 ? k.holders || 0 : est.holders, burn: paid > 0 ? (k.burn || 0) : est.burn + est.dip, lotto: paid > 0 ? k.lotto || 0 : est.lotto, split: paid > 0 ? (k.payout || 0) + (k.bounty || 0) : est.split + est.keep + est.bounty + est.fomo }
    return { all, day, sideFrac, creators: all * sideFrac, platform: all * (1 - sideFrac), by, rounds: totals?.rounds || {}, recipients: totals?.recipients || 0, winners: totals?.winners || 0, since: totals?.since }
  }, [markets, totals])
  const outs: Array<{ id: 'holders' | 'burn' | 'lotto' | 'split'; color: string; label: string; sub: string }> = [
    { id: 'holders', color: 'var(--teal)', label: t('Holder rewards'), sub: t('{n} payouts · {r} rounds', { n: num(ff.recipients, 0), r: num(ff.rounds.holders, 0) }) },
    { id: 'burn', color: 'var(--coral)', label: t('Burns & dips'), sub: t('{n} burns', { n: num(ff.rounds.burn, 0) }) },
    { id: 'lotto', color: 'var(--orange)', label: t('SuperLotto'), sub: t('{n} winners · {r} draws', { n: num(ff.winners, 0), r: num(ff.rounds.lotto, 0) }) },
    { id: 'split', color: 'var(--gold)', label: t('Creators & bounties'), sub: t('{n} payouts', { n: num((ff.rounds.payout || 0) + (ff.rounds.bounty || 0), 0) }) },
  ]
  const wire = (n: number, from: number[], to: number[], color: string[]) => <svg viewBox="0 0 100 120" preserveAspectRatio="none">{from.map((f, i) => <path key={i} d={`M0 ${f} C 50 ${f}, 50 ${to[i]}, 100 ${to[i]}`} fill="none" stroke={color[i]} strokeWidth={n} strokeOpacity=".7" vectorEffect="non-scaling-stroke" />)}</svg>
  return <div className="flowwrap">
    <div className="lbl"><span>{t('Where every fee has gone ·')} <b>{t('all time')}</b>{ff.since ? ` · ${t('since {d}', { d: new Date(ff.since * 1000).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }) })}` : ''}</span><b>{t('{a} collected · {b} in the last 24h', { a: usd(ff.all), b: usd(ff.day) })}</b></div>
    <div className="flow">
      <div className="fnode"><b>{usd(ff.all)}</b><small>{t('trading fees · all time')}</small></div>
      <div className="fwire">{wire(3, [60, 60], [30, 92], ['var(--ink)', 'var(--mut)'])}</div>
      <div className="fout">
        <div className="fnode" style={{ padding: '10px 12px' }}><b>{usd(ff.creators)}</b><small>{t('creators\' side')}</small><span>{Math.round(ff.sideFrac * 100)}% {t('of claims')}</span></div>
        <div className="fnode" style={{ padding: '10px 12px' }}><b>{usd(ff.platform)}</b><small>{t('platform')}</small><span>{Math.round((1 - ff.sideFrac) * 100)}%</span></div>
      </div>
      <div className="fwire">{wire(2, [26, 26, 26, 26], [14, 42, 70, 98], outs.map(o => o.color))}</div>
      <div className="fout">{outs.map(o => <div key={o.id} className="fnode"><em style={{ background: o.color }} /><b>{o.label}</b><small>{o.sub}</small><span>{usd(ff.by[o.id])}</span></div>)}</div>
    </div>
  </div>
}

/** Three live "paying out next" cards. */
export function PayingOutNext({ markets, loading }: { markets: Market[]; loading: boolean }) {
  const picks = useMemo(() => {
    const live = markets.filter(m => !m.error && m.module); const pick = (mode: Mode) => live.filter(m => m.mode === mode).sort((a, b) => (b.fees24hUsd || 0) - (a.fees24hUsd || 0))[0]
    const featured = live.find(m => m.featured); const rest = [pick('holders'), pick('booster') || pick('burn'), pick('lotto')].filter((m): m is Market => Boolean(m) && m !== featured)
    return [featured, ...rest].filter((m): m is Market => Boolean(m)).slice(0, 3)
  }, [markets])
  if (loading && !markets.length) return <div className="routes">{[0, 1, 2].map(i => <div key={i} className="route"><Skel h={18} w={140} /><div style={{ marginTop: 10 }}><Skel h={30} w={120} /></div></div>)}</div>
  if (!picks.length) return null
  const colors: Record<Mode, string> = { wall: '#e0763a', bedrock: '#8d99ae', farm: '#84cc16', citadel: '#c084fc', redpacket: '#f0483e', blackout: '#818cf8', paper: 'var(--gold)', friends: 'var(--gold)', tollgate: 'var(--coral)', reflection: 'var(--teal)', turnstile: 'var(--orange)', ipobell: 'var(--gold)', earnings: 'var(--gold)', roadshow: 'var(--gold)', target: 'var(--gold)', billboard: 'var(--coral)', mosaic: 'var(--teal)', relay: 'var(--gold)', pulse: 'var(--coral)', yolo: 'var(--gold)', listed: 'var(--gold)', holders: 'var(--teal)', burn: 'var(--coral)', booster: 'var(--orange)', perp: 'var(--coral)', predict: '#22d3ee', sister: 'var(--teal)', diamond: 'var(--teal)', vault: 'var(--gold)', lotto: 'var(--orange)', split: 'var(--gold)', keep: 'var(--mut)', dip: 'var(--teal)', bounty: 'var(--gold)', lp: 'var(--teal)', deep: '#38bdf8', basket: '#a78bfa', window: '#a78bfa', fomo: '#f472b6', xmoney: '#7dd3fc', gacha: '#f59e0b', ghost: '#c9c6bf', veil: '#8e9399' }
  return <div className="routes">{picks.map(m => { const s = moduleSummary(m); return <Link key={m.pool} to={m.route} className="route">
    <div className="k"><span className="dot" style={{ background: colors[m.mode] }} />{MODE_META[m.mode].verb} · {m.symbol}<span className="cd"><Countdown to={s.next} prefix={t('in') ? t('in') + ' ' : ''} suffix={t('in-suffix')} zero={t('paying now…')} /></span></div>
    <div className="big">{s.pendingUsd > 0 ? usd(s.pendingUsd) : usd((m.fees24hUsd || 0) * 0.8 / (96 / (s.interval / 15)))}</div>
    <div className="sub">{s.pendingQ > 0 ? <><b>{fmtQ(s.pendingQ, m.quoteTicker)}</b> {t('pending')} · </> : null}{s.sub}</div>
  </Link> })}</div>
}

/** Fresh launches climbing their curves. */
export function CookingRow({ markets, loading, limit = 4 }: { markets: Market[]; loading: boolean; limit?: number }) {
  // closest to graduation first (ties → newest), so the row shows what's about to graduate rather than what just appeared
  const rows = useMemo(() => markets.filter(m => !m.graduated && !m.error && !m.notCooking).sort((a, b) => ((b.progress || 0) - (a.progress || 0)) || ((b.createdAt || 0) - (a.createdAt || 0))).slice(0, limit), [markets, limit])
  const cflash = useTradeFlash(rows)
  if (loading && !markets.length) return <div className="cook">{Array.from({ length: limit }).map((_, i) => <div key={i} className="ccard"><Skel w={44} h={44} /><div className="n"><Skel w={90} /><br /><Skel w={60} h={12} /></div></div>)}</div>
  if (!rows.length) return null
  const now = Date.now() / 1000
  return <div className="cook">{rows.map(m => <Link key={m.pool} to={m.route} className={`ccard ${m.curated ? 'curated' : ''} ${now - (m.createdAt || 0) < 600 ? 'fresh' : ''} ${now - (m.createdAt || 0) < 600 && m.creatorX ? 'xlaunch' : ''} ${cflash.get(m.pool) ? `flash-${cflash.get(m.pool)}` : ''} heat-${Math.min(4, Math.floor((m.progress || 0) * 5))}`}><span className="avwrap">{cflash.get(m.pool) ? <><i className="splash" /><span className={`flames ${cflash.get(m.pool)}`} aria-hidden="true"><i /><i /><i /><i /><i /></span></> : null}<Avatar name={m.symbol} image={m.image} size={44} square />{m.curated ? <i className="av-seal"><Hallmark size={20} /></i> : null}{now - (m.createdAt || 0) < 600 ? <i className="spark-new">{t('NEW')}</i> : null}</span><div className="n"><span className="trunc" style={{ display: 'block' }}>{m.name}</span><small>{m.symbol} · <span className="tag pair" style={{ height: 18, fontSize: 10.5, padding: '0 6px' }}>◆ {m.quoteTicker}</span> · {ago(m.createdAt)} {t('ago')}</small></div><div className="t"><b>{usd(m.marketCapUsd)}</b>{t('{n} holders', { n: m.holders || 0 })}</div><Ring p={m.progress || 0} /></Link>)}</div>
}

type Pair = 'all' | 'stocks' | 'memes' | 'crypto'
type Tab = 'all' | 'curated' | 'paybox' | 'seeker' | 'poly' | 'x' | 'holders' | 'fomo' | 'basket' | 'diamond' | 'vault' | 'booster' | 'perp' | 'predict' | 'burn' | 'lotto' | 'dip' | 'bounty' | 'deep' | 'graduated' | 'watch'
const PAIR_IDS = ['stocks', 'memes', 'crypto']
type Sort = 'mcap' | 'vol' | 'fees' | 'holders' | 'new' | 'progress'
const PAGE = 25
/** Flash rows green/coral for ~1.3 s when a new trade lands between polls. */
function useTradeFlash(markets: Market[]) {
  const prev = useRef(new Map<string, number>()); const [flash, setFlash] = useState<Map<string, 'buy' | 'sell'>>(new Map())
  useEffect(() => { const next = new Map<string, 'buy' | 'sell'>(); for (const m of markets) { const n = m.tradesTotal ?? m.trades ?? 0; const p = prev.current.get(m.pool); if (p !== undefined && n > p && m.lastTradeSide) next.set(m.pool, m.lastTradeSide as 'buy' | 'sell'); prev.current.set(m.pool, n) }
    if (next.size) { setFlash(f => new Map([...f, ...next])); const t = setTimeout(() => setFlash(f => { const g = new Map(f); for (const k of next.keys()) g.delete(k); return g }), 1400); return () => clearTimeout(t) } }, [markets])
  return flash
}
const stars = (pct?: number) => (pct === undefined ? '' : pct >= 100 ? '★★★' : pct >= 50 ? '★★' : pct >= 10 ? '★' : '')
export function MarketTable({ markets, loading, error, compact }: { markets: Market[]; loading: boolean; error?: string; compact?: boolean }) {
  // Two independent filters: which PAIR the coin trades against, and which MODULE (or view) - combinable, e.g. Stocks + Holders.
  // A value saved by the old single row (`ember-tab` = 'stocks') is read as a pair filter so nobody lands on an empty list.
  const [tabRaw, setTabRaw] = useLocalState<string>('ember-tab', 'all'); const [pairRaw, setPairRaw] = useLocalState<Pair>('ember-pair', 'all')
  const legacyPair = PAIR_IDS.includes(tabRaw); const pair: Pair = legacyPair ? (tabRaw as Pair) : pairRaw; const tab: Tab = legacyPair ? 'all' : (tabRaw as Tab)
  const setPair = (p: Pair) => { if (legacyPair) setTabRaw('all'); setPairRaw(p) }; const setTab = (v: Tab) => { if (legacyPair) setPairRaw(tabRaw as Pair); setTabRaw(v) }
  const [sort, setSort] = useLocalState<Sort>('ember-sort', 'mcap'); const [watch] = useLocalState<string[]>('ember-watch', [])
  const gradSeen = useRef(new Set<string>()); const gradInit = useRef(false); useEffect(() => { for (const m of markets) if (m.graduated) gradSeen.current.add(m.pool); gradInit.current = true }, [markets.length > 0])
  const [page, setPage] = useState(0); const mobile = useIsMobile(); const flash = useTradeFlash(markets); const now = useNow(5000); const { quoteOf } = useData()
  useEffect(() => { setPage(0) }, [pair, tab, sort])
  const rows = useMemo(() => {
    let r = markets
    if (pair === 'stocks') r = r.filter(m => { const q = quoteOf(m.quoteMint); return q ? isStock(q) : /^[A-Za-z]{1,6}(x|pre)$/.test(m.quoteTicker) && !['SOL', 'USDC', 'USDT', 'EMBER', 'MET', 'JUP'].includes(m.quoteTicker.toUpperCase()) }); else if (pair === 'memes') r = r.filter(m => { const q = quoteOf(m.quoteMint); return q ? isMeme(q) : false }); else if (pair === 'crypto') r = r.filter(m => { const q = quoteOf(m.quoteMint); return q ? !isStock(q) && !isMeme(q) : ['SOL', 'USDC', 'MET', 'EMBER', 'JUP'].includes(m.quoteTicker) })
    if (tab === 'graduated') r = r.filter(m => m.graduated); else if (tab === 'watch') r = r.filter(m => watch.includes(m.pool)); else if (tab === 'x') r = r.filter(m => Boolean(m.creatorX)); else if (tab === 'curated') r = r.filter(m => m.curated); else if (tab === 'paybox') r = r.filter(m => viaPayBox(m)) /* 🤖 ui.291 */; else if (tab === 'seeker') r = r.filter(m => viaSeeker(m)) /* 📱 ui.325 */; else if (tab === 'poly') r = r.filter(m => viaPoly(m)) /* 🔵 ui.330 */
    else if (tab !== 'all') r = r.filter(m => m.mode === tab)
    const key: Record<Sort, (m: Market) => number> = { mcap: m => m.marketCapUsd || 0, vol: m => m.allTime?.volumeUsd || m.volume24hUsd || 0, fees: m => m.allTime?.feesUsd || m.fees24hUsd || 0, holders: m => m.holders || 0, new: m => m.createdAt || 0, progress: m => (m.graduated ? 2 : 0) + (m.progress || 0) }
    return [...r].sort((a, b) => (Number(Boolean(b.featured)) - Number(Boolean(a.featured))) || key[sort](b) - key[sort](a))
  }, [markets, pair, tab, sort, watch, quoteOf])
  const pages = Math.max(1, Math.ceil(rows.length / PAGE)); const cur = Math.min(page, pages - 1); const slice = compact ? rows.slice(0, 8) : rows.slice(cur * PAGE, cur * PAGE + PAGE)
  const pairTabs: Array<{ id: Pair; label: ReactNode }> = [{ id: 'all', label: t('All pairs') }, { id: 'stocks', label: t('📈 Stocks') }, { id: 'memes', label: t('🐸 Memes') }, { id: 'crypto', label: t('◆ Crypto') }]
  const tabs: Array<{ id: Tab; label: ReactNode }> = [{ id: 'all', label: t('All') }, { id: 'curated', label: <span className="chip-seal"><Hallmark size={15} />{t('Curated')}</span> }, { id: 'paybox', label: <span className="chip-seal"><img src="/brand/paybox-128.png" width={15} height={15} alt="" style={{ borderRadius: 4 }} />{t('PayBox')}</span> }, { id: 'seeker', label: <span className="chip-seal"><img src="/brand/seeker-128.png" width={15} height={15} alt="" style={{ borderRadius: 4 }} />{t('Seeker')}</span> }, { id: 'poly', label: <span className="chip-seal"><img src="/poly/poly.jpg" width={15} height={15} alt="" style={{ borderRadius: 4 }} />{t('POLY')}</span> } /* 🔵 ui.330: drafted by POLY */, { id: 'x', label: t('𝕏 launches') }, { id: 'holders', label: t('🪙 Holders') }, { id: 'fomo', label: 'fomode👀' }, { id: 'basket', label: t('🧺 Basket') }, { id: 'diamond', label: t('💎 Diamond') }, { id: 'vault', label: t('🏔️ Vault') }, { id: 'booster', label: t('🚀 Booster') }, { id: 'perp', label: <span className="chip-ico"><ModeIcon mode="perp" size={14} /> {t('Conviction')}</span> }, { id: 'predict', label: t('🔮 Predict') }, { id: 'lotto', label: t('🎟️ Lotto') }, { id: 'dip', label: t('🛡️ Dip') }, { id: 'bounty', label: t('🏆 Bounty') }, { id: 'deep', label: t('🌊 Deep Pool') }, { id: 'burn', label: t('🔥 Burn') }, { id: 'graduated', label: t('🎓 Graduated') }, { id: 'watch', label: `${t('★ Watchlist')}${watch.length ? ` (${watch.length})` : ''}` }]
  const sorts: Array<{ id: Sort; label: string }> = [{ id: 'mcap', label: t('Market cap') }, { id: 'vol', label: t('Volume') }, { id: 'fees', label: t('Fees paid') }, { id: 'holders', label: t('Holders') }, { id: 'progress', label: t('Curve') }, { id: 'new', label: t('Newest') }]
  const pager = pages > 1 && !compact ? <div className="pager" style={{ margin: '12px 0 40px' }}><button type="button" className="btn btn-soft btn-sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}>{Icon.back()} {t('Prev')}</button><span className="muted">{t('{a}–{b} of {n} · page {p}/{q}', { a: cur * PAGE + 1, b: Math.min(rows.length, cur * PAGE + PAGE), n: rows.length, p: cur + 1, q: pages })}</span><button type="button" className="btn btn-soft btn-sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>{t('Next')} <span style={{ display: 'inline-block', transform: 'scaleX(-1)' }}>{Icon.back()}</span></button></div> : null
  return <>
    <div className="toolbar filters"><ScrollRow><Tabs value={pair} onChange={setPair} items={pairTabs} /></ScrollRow><ScrollRow><Tabs value={tab} onChange={setTab} items={tabs} /></ScrollRow><div className="sorts">{sorts.map(s => <button key={s.id} type="button" className={sort === s.id ? 'on' : ''} onClick={() => setSort(s.id)}>{s.label}</button>)}</div></div>
    <div className="tbl" style={pager ? { marginBottom: 0 } : undefined}>
      <div className="tr th"><div>{t('Coin')}</div><div>{t('Market cap')}</div><div>{t('Volume')}</div><div>{t('Fees paid')}</div><div>{t('Holders')}</div><div>{t('Price')}</div><div /></div>
      {error && !markets.length ? <div className="empty"><b>{t('Couldn\'t load markets')}</b>{error}</div> : null}
      {loading && !markets.length ? [0, 1, 2, 3].map(i => <div key={i} className="tr"><div className="tk"><Skel w={40} h={40} /><div><Skel w={140} h={18} /><br /><Skel w={100} h={12} /></div></div><div className="cell"><Skel w={70} /></div><div className="cell"><Skel w={60} /></div><div className="cell"><Skel w={60} /></div><div className="cell"><Skel w={40} /></div><div className="cell"><Skel w={70} /></div><div /></div>) : null}
      {!loading && !rows.length ? <div className="empty"><b>{tab === 'watch' ? t('Your watchlist is empty') : t('No coins here yet')}</b>{tab === 'watch' ? t('Tap ★ on any coin to follow it.') : <>{t('Be the first:')} <Link to="/launch" style={{ color: 'var(--coral)', fontWeight: 600 }}>{t('launch a coin')}</Link>.</>}</div> : null}
      {slice.map(m => { const up = (m.spark?.length || 0) > 1 ? m.spark![m.spark!.length - 1] >= m.spark![0] : true; const fresh = (now / 1000 - (m.createdAt || 0)) < 600; const st = stars(m.trendPct); const fl = flash.get(m.pool)
        const justGrad = m.graduated && gradSeen.current.has(m.pool) === false && gradInit.current; if (m.graduated) gradSeen.current.add(m.pool)
        return <Link key={m.pool} to={m.route} className={`tr ${m.curated ? 'curated' : ''} ${m.featured ? 'featured' : ''} ${fresh ? 'fresh' : ''} ${fresh && m.creatorX ? 'xlaunch' : ''} ${fl ? `flash-${fl}` : ''} ${justGrad ? 'just-grad' : ''}`}>
        <div className="tk"><span className="avwrap"><Avatar name={m.symbol} image={m.image} size={40} />{fl ? <><i className="splash" /><span className={`flames ${fl}`} aria-hidden="true"><i /><i /><i /><i /><i /></span></> : null}{fresh ? <i className="spark-new">{t('NEW')}</i> : null}</span><div style={{ minWidth: 0 }}><div className="nm">{m.creatorX ? <CreatorX x={m.creatorX} small /> : null}{m.name}{m.curated ? <CuratedBadge size={17} /> : null}{viaPayBox(m) ? <PayBoxBadge size={17} /> : null}{viaSeeker(m) ? <SeekerBadge size={17} /> : null}{viaPoly(m) ? <PolyBadge size={17} /> : null}<small>{m.symbol}</small>{st ? <span className="stars" title={t('{p}% trend', { p: `${m.trendPct! >= 0 ? '+' : ''}${m.trendPct!.toFixed(0)}` })}>{st}</span> : null}{m.featured ? <span className="tag pin">{t('⚑ Ember')}</span> : null}</div><div className="meta"><PairTag {...pairShown(m)} small /><ModeTag mode={m.mode} holdersBps={m.holdersBps} dipPct={m.dipPct} small pay={m.payMint && m.payMint !== m.quoteMint ? quoteOf(m.payMint)?.ticker : undefined} badge={m.listed?.badge} color={m.listed?.color} />{m.graduated && m.engine !== 'external' ? <span className="tag grad" style={{ height: 20, fontSize: 11 }}>{t('Graduated')}</span> : null}{!mobile ? <TaxTag bps={m.feeBps} /> : null}</div></div></div>
        <div className="cell c-mc" data-l={t('Market cap')}><div className="big">{usd(m.marketCapUsd)}</div>{m.engine === 'external' ? <div className="sm">🏷️ {m.listed?.dex ? t('{d} · via Jupiter', { d: m.listed.dex.charAt(0).toUpperCase() + m.listed.dex.slice(1) }) : t('via Jupiter')}</div> : m.graduated ? <div className="sm">{m.dlmm ? t('DLMM Pro · locked LP') : t('DAMM v2 · locked LP')}</div> : <div className={`bar ${m.graduated ? 'done' : ''}`}><i style={{ width: `${Math.round((m.progress || 0) * 100)}%` }} /></div>}{!m.graduated ? <div className="sm">{t('{p} to {v}', { p: pct(m.progress), v: usd(m.graduateUsd) })}</div> : null}</div>
        <div className="cell c-vol" data-l={t('Volume')}><div className="big">{usd(m.allTime?.volumeUsd || m.volume24hUsd)}</div><div className="sm">{t('{v} · 24h', { v: usd(m.volume24hUsd) })}</div></div>
        <div className="cell c-fees" data-l={t('Fees paid')}><div className="big">{usd(m.allTime?.feesUsd || m.fees24hUsd)}</div><div className="sm">{(() => { const s = m.module; const pot = s ? (Number(s.pendingRaw) / 10 ** (m.quoteDecimals || 9)) * (m.quoteUsd || 0) : 0; const floor = s?.minRoundUsd || 0; return m.engine === 'external' ? <>{t('no fees on Ember · {n} trades · 24h', { n: num(m.trades24h || 0, 0) })}</> : floor > 0 && pot < floor && ['holders', 'lotto', 'burn', 'booster', 'bounty', 'sister', 'basket'].includes(m.mode) ? <>{t('pot filling')} · {Math.min(99, Math.floor((pot / floor) * 100))}% {t('of {v}', { v: usd(floor) })}</> : <>{MODE_META[m.mode].verb.toLowerCase()} <Countdown to={s?.nextRunAt} prefix={t('in') ? t('in') + ' ' : ''} suffix={t('in-suffix')} zero={t('now…')} /></>; })()}</div></div>
        <div className="cell c-hold" data-l={t('Holders')}><div className="big">{num(m.holders, 0)}{m.holdersCapped ? '+' : ''}</div><div className="sm">{ago(m.createdAt)} {t('old')}</div></div>
        <div className="cell c-px" data-l={t('Price')}><div className={`big ${up ? 'up' : 'down'}`}>{price(m.priceUsd)}</div><div className="sm">{m.trendPct !== undefined ? <span className={m.trendPct >= 0 ? 'up' : 'down'}>{m.trendPct >= 0 ? '+' : ''}{m.trendPct.toFixed(1)}%</span> : t('in {q}', { q: m.quoteTicker })}</div></div>
        <div className="c-tr" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Spark data={m.spark} up={up} /><span className="btn-trade" style={{ display: 'inline-flex', alignItems: 'center' }}>{t('Trade')}</span></div>
      </Link> })}
    </div>
    {pager}
  </>
}

export function WatchStar({ pool }: { pool: string }) {
  const [watch, setWatch] = useLocalState<string[]>('ember-watch', []); const on = watch.includes(pool)
  return <button type="button" className={`btn btn-ghost btn-icon ${on ? 'on' : ''}`} onClick={() => setWatch(w => (on ? w.filter(x => x !== pool) : [...w, pool]))} aria-pressed={on} aria-label={on ? t('Remove from watchlist') : t('Add to watchlist')} style={on ? { color: 'var(--gold-ink)', borderColor: 'var(--gold)' } : undefined}>{Icon.star(on ? { fill: 'var(--gold)' } : {})}</button>
}
export function StatsStrip({ markets, totals }: { markets: Market[]; totals: Totals | null }) {
  const s = useMemo(() => ({ coins: markets.length, vol: markets.reduce((a, m) => a + (m.allTime?.volumeUsd || m.volume24hUsd || 0), 0), fees: Math.max(totals?.claimedUsd || 0, markets.reduce((a, m) => a + (m.allTime?.feesUsd || 0), 0)), paid: totals?.paidUsd || 0, holders: markets.reduce((a, m) => a + (m.holders || 0), 0), grads: markets.filter(m => m.graduated).length, pairs: new Set(markets.map(m => m.quoteTicker)).size }), [markets, totals])
  const items: Array<[string, number, (n: number) => string]> = [[t('Coins launched'), s.coins, n => num(n, 0)], [t('Volume · all time'), s.vol, usd], [t('Fees · all time'), s.fees, usd], [t('Paid out by modules'), s.paid, usd], [t('Holders'), s.holders, n => num(n, 0)], [t('Graduated'), s.grads, n => num(n, 0)], [t('Pairs in use'), s.pairs, n => num(n, 0)]]
  return <div className="stats-strip seven">{items.map(([k, v, f]) => <div key={k} className="stat"><div className="k">{k}</div><div className="v"><CountUp value={v} format={f} /></div></div>)}</div>
}

/** Hero headline. Every word (every character for Chinese) floats in with a small stagger; the coral part carries a slow ember
 *  gradient and the final dot glows. Motion is skipped for users who asked for reduced motion (see app.css). */
const CJK = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/
const units = (s: string) => s.split(/(\s+)/).filter(Boolean).flatMap(seg => (/^\s+$/.test(seg) ? [seg] : CJK.test(seg) ? Array.from(seg) : [seg]))
export function HeroTitle() {
  let i = 0
  const wrap = (s: string, dot = false) => units(s).map((u, k) => (/^\s+$/.test(u) ? ' ' : <span key={k} className={`w${dot && /^[.。]$/.test(u) ? ' w-dot' : ''}`} style={{ ['--i' as string]: i++ }}>{u}</span>))
  const a = t('Fees that'), go = t('go'), some = t('somewhere.')
  return <h1 className="hero-title" aria-label={`${a} ${go}${go === 'go' ? ' ' : ''}${some}`}><span aria-hidden="true">{wrap(a)} <em>{wrap(go)}{go === 'go' ? ' ' : null}{wrap(some, true)}</em></span></h1>
}

/** Hero visual: the Ember mark with pair logos orbiting it (desktop) and an auto-scrolling strip of "Ember + stock" chips. */
const FEATURED = ['EMBER', 'NVDAx', 'AAPLx', 'TSLAx', 'SPYx', 'HOODx', 'MSTRx', 'METAx', 'AMZNx', 'GOOGLx', 'COINx', 'MSFTx', 'CRCLx', 'GLDx', 'TQQQx']
export const isMeme = (q: Quote) => q.kind ? q.kind === 'meme' : q.provider === 'Meme'
/** Tokenized stocks / pre-IPO (xStocks, PreStocks, Ondo, Backpack…). The registry has used both `stocks` and `stock` as the group name. */
export const isStock = (q: Quote) => q.kind ? q.kind === 'stock' : q.group === 'stocks' || (q.group as string) === 'stock'
export function pickPairs(quotes: Quote[], n: number) {
  const pairs = quotes.filter(q => q.group !== 'base'); const byTicker = new Map(pairs.map(q => [q.ticker.toUpperCase(), q]))
  const featured = FEATURED.map(t => byTicker.get(t.toUpperCase())).filter((q): q is Quote => Boolean(q))
  const memes = pairs.filter(q => isMeme(q) && !featured.includes(q)).sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0))
  const rest = pairs.filter(q => !featured.includes(q) && !isMeme(q)).sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0))
  // stocks first, then a meme every third slot so the hero reads "stocks *and* memes"
  const out: Quote[] = []; let s = 0, m = 0; const stockPool = [...featured, ...rest]
  while (out.length < n && (s < stockPool.length || m < memes.length)) { if (out.length % 3 === 2 && m < memes.length) out.push(memes[m++]); else if (s < stockPool.length) out.push(stockPool[s++]); else out.push(memes[m++]) }
  return out
}
export function HeroOrbit({ quotes }: { quotes: Quote[] }) {
  const outer = pickPairs(quotes, 10); const inner = quotes.filter(q => q.group === 'base').slice(0, 2).concat(pickPairs(quotes, 14).slice(10, 14)).slice(0, 4)
  const ring = (items: Quote[], _r: number, cls: string) => items.map((q, i) => { const a = (360 / items.length) * i - 90; return <span key={q.mint} className="orb" style={{ ['--a' as string]: `${a}deg` }}><span style={{ transform: `rotate(${-a}deg)`, display: 'block' }}><span className={`item ${cls}`} title={q.name}><Avatar name={q.ticker} image={q.icon} size={cls === 'i2' ? 30 : 38} /><small>{q.ticker}</small></span></span></span> })
  return <div className="orbit" aria-hidden="true">
    <div className="oring r1">{ring(outer, 176, 'i1')}</div>
    <div className="oring r2">{ring(inner, 100, 'i2')}</div>
    <div className="core"><i /><b>{t('Ember')}</b><small>{t('pairs with anything')}</small></div>
    <span className="glow" />
  </div>
}
export function PairMarquee({ quotes }: { quotes: Quote[] }) {
  const items = pickPairs(quotes, 18); if (!items.length) return null
  const track = [...items, ...items]
  return <div className="marq" aria-label={t('Pair with tokenized stocks')}><div className="track">{track.map((q, i) => <Link key={`${q.mint}-${i}`} to={`/launch?pair=${q.mint}`} className="mchip"><span className="mark"><i /></span><span className="plus">+</span><Avatar name={q.ticker} image={q.icon} size={24} /><span>{q.ticker}</span><small className="muted">{q.underlying || q.provider}</small></Link>)}</div></div>
}

/** Daily Jackpots: the biggest rolling pots across lotto coins, drawn at 00:00 UTC. */
export function JackpotStrip({ markets }: { markets: Market[] }) {
  const rows = useMemo(() => markets.filter(m => m.mode === 'lotto' && m.module?.jackpotRaw && Number(m.module.jackpotRaw) > 0).map(m => ({ m, usd: (Number(m.module!.jackpotRaw) / 10 ** (m.quoteDecimals || 9)) * (m.quoteUsd || 0) })).filter(x => x.usd >= 1).sort((a, b) => b.usd - a.usd).slice(0, 3), [markets])
  const jflash = useTradeFlash(rows.map(r => r.m))
  if (!rows.length) return null
  return <>
    <div className="section-h"><h2>{t('Daily Jackpots')}</h2><span className="muted">{t('20% of every SuperLotto round rolls in · one winner takes it all at 00:00 UTC')}</span></div>
    <div className="jackpots">{rows.map(({ m, usd: v }) => <Link key={m.pool} to={m.route} className={`jcard ${jflash.get(m.pool) ? `flash-${jflash.get(m.pool)}` : ''}`}><div className="k"><Avatar name={m.symbol} image={m.image} size={26} />{t('{s} jackpot', { s: m.symbol })}<span className="cd">{t('draws in')} <Countdown to={m.module?.nextJackpotAt} zero={t('now…')} /></span></div><div className="big">{usd(v)}</div><div className="sub"><b>{num(Number(m.module!.jackpotRaw) / 10 ** (m.quoteDecimals || 9), 4)} {m.quoteTicker}</b> {t('in the pot')} · {t('{n} paid so far', { n: m.module?.jackpotsPaid || 0 })}{m.module?.lastJackpot ? ` · ${t('last {v}', { v: usd(m.module.lastJackpot.usd) })}` : ''}</div></Link>)}</div>
  </>
}
