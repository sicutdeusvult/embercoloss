// 🔮 Predict (ui.103): the holders' vote sends half of every hour's fees to a Jupiter prediction market; the prize comes back to them.
import { useEffect, useMemo, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type Market, type PredictMarket, type PredictMe, type PredictPosition, type PredictSide, type PredictView } from '../lib/api'
import { config } from '../lib/config'
import { t } from '../lib/i18n'
import { ago, mmss, num, short, usd, NONE } from '../lib/format'
import { useNow, usePoll, useToast } from '../lib/hooks'
import { friendlyError } from '../solana/sign'
import { Spark } from './Council2'

export const PREDICT_COLOR = '#22d3ee'
const CATS: Array<[string, string]> = [['all', 'All'], ['crypto', 'Crypto'], ['sports', 'Sports'], ['politics', 'Politics'], ['esports', 'E-sports'], ['culture', 'Culture'], ['economics', 'Economics'], ['tech', 'Tech']]
const catLabel = (c: string) => t(CATS.find(x => x[0] === c)?.[1] || c)
const sideColor = (s: PredictSide) => (s === 'yes' ? 'var(--up)' : 'var(--down)')
const SIDE_MAX = 0.97 /* above this a side is greyed: a right pick returns almost nothing (the server refuses it too) */
/** "YES" / "NO", or what the market calls its sides: "Up" / "Down", a team. */
const sideName = (m: { outcomes?: string[] } | undefined, side: PredictSide) => { const v = String(m?.outcomes?.[side === 'yes' ? 0 : 1] || '').trim(); return v && !/^(yes|no)$/i.test(v) ? v : side === 'yes' ? t('YES') : t('NO') }
const pickName = (p: { sideName?: string; side: PredictSide }) => (p.sideName && !/^(yes|no)$/i.test(p.sideName) ? p.sideName : p.side === 'yes' ? t('YES') : t('NO'))
const pickTitle = (p: { title: string; eventTitle?: string }) => (p.eventTitle && p.eventTitle !== p.title && p.title.split(/\s+/).length <= 2 ? `${p.eventTitle} · ${p.title}` : p.title)
const pct = (p: number) => `${Math.round(p * 100)}¢`
/** "closes in 2h 10m" / "closes in 3d" / "closed". */
const closesIn = (closeTime: number, nowS: number) => { const d = closeTime - nowS; if (d <= 0) return t('closed'); if (d < 3600) return t('closes in {m} min', { m: Math.max(1, Math.round(d / 60)) }); if (d < 86400) return t('closes in {h}h {m}m', { h: Math.floor(d / 3600), m: Math.floor((d % 3600) / 60) }); return t('closes in {d}d', { d: Math.round(d / 86400) }) }
const whenAt = (ts: number) => new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Launch studio panel: which markets the vote shows first. The holders pick the market every hour; the creator only picks the shelf. */
export function PredictConfig({ stake = 'standard', oracle = 'balance', streak = false, onChange }: { stake?: 'timid' | 'standard' | 'degen'; oracle?: 'balance' | 'sqrt' | 'top50'; streak?: boolean; onChange?: (p: Partial<{ predictStake: 'timid' | 'standard' | 'degen'; predictOracle: 'balance' | 'sqrt' | 'top50'; predictStreak: boolean }>) => void } = {}) {
  const mk = usePoll(() => api.predictMarkets('', 'all'), 60_000).data
  return <div className="card" style={{ padding: '14px 16px', marginTop: 10 }}>
    <div style={{ fontWeight: 800, marginBottom: 4 }}>🔮 {t('Every open Jupiter market, every hour')}</div>
    <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{t('Every hour half of the module side pays your holders at once and half is the stake. Holders vote for 45 minutes, signed and gas-free, on any open Jupiter prediction market (crypto, sports, politics, culture, economics, tech) and a side; then Ember buys the contracts with the stake. Whatever comes back, a sale at +80%, a stop at half, or $1 per right contract at settlement, is the prize: 100% to the holders. Nothing to pick here: the holders pick the market, every hour.')}</div>
    {mk ? <div className="muted" style={{ fontSize: 12 }}>{mk.error ? t('Jupiter cannot be read right now: {e}', { e: mk.error }) : t('{n} markets open for the vote right now · e.g. {x}', { n: mk.open ?? mk.list.length, x: mk.list.slice(0, 2).map(m => m.title).join(' · ') || NONE })}{mk.live === false ? <> · <b>{t('Paper mode:')}</b> {t('positions are simulated at Jupiter\'s live odds until the venue goes live.')}</> : null}</div> : null}
    {onChange ? <>{/* 🔮 ui.236: appetite, oracle, streak fire */}
      <div className="optrow"><span>🎚️ {t('Appetite')}</span><div className="toggle sm">{(['timid', 'standard', 'degen'] as const).map(a => <button key={a} type="button" className={stake === a ? 'on' : ''} onClick={() => onChange({ predictStake: a })}>{a === 'timid' ? t('timid · smaller stakes') : a === 'degen' ? t('degen · up to 3× the ceiling') : t('standard')}</button>)}</div></div>
      <div className="optrow"><span>🧿 {t('Oracle')}</span><div className="toggle sm">{(['balance', 'sqrt', 'top50'] as const).map(o => <button key={o} type="button" className={oracle === o ? 'on' : ''} onClick={() => onChange({ predictOracle: o })}>{o === 'balance' ? t('by balance') : o === 'sqrt' ? t('√balance · whales tamed') : t('council of 50')}</button>)}</div></div>
      <label className="chk"><input type="checkbox" checked={streak} onChange={e => onChange({ predictStreak: e.target.checked })} /> 🔥 {t('Streak fire: every straight win raises the stake ceiling 25% (up to 2×); one loss puts it out')}</label></> : null}
    <div className="note" style={{ marginTop: 10 }}>{t('Rules, fixed for every Predict coin: 50% of the module side to holders every hour, 50% staked on the vote; sold at half its cost or at +80%, otherwise held to the result; $5 minimum per hour (the rest waits); nobody voted, the stake waits. Ember charges nothing on prizes.')}</div>
  </div>
}

/** The wallet's signature over the vote challenge (a message, no gas). */
const useSigner = () => { const wallet = useWallet(); return async (msg: string) => { if (config.demo) return ''; if (!wallet.signMessage) throw new Error('This wallet cannot sign messages.'); const sig = await wallet.signMessage(new TextEncoder().encode(msg)); const { default: bs58 } = await import('bs58'); return bs58.encode(sig) } }
type Pick = { m: PredictMarket; side: PredictSide }
/** Markets grouped by event, the way Jupiter shows them: one card per event, a row per market. Pure. */
function groupByEvent(list: PredictMarket[]) { const g = new Map<string, { id: string; title: string; sub: string; image: string; category: string; closeTime: number; volume: number; markets: PredictMarket[] }>(); for (const m of list) { const id = m.eventId || m.marketId; let e = g.get(id); if (!e) { e = { id, title: m.eventTitle || m.title, sub: '', image: m.image, category: m.category, closeTime: m.closeTime, volume: 0, markets: [] }; g.set(id, e) } e.markets.push(m); e.volume += m.volume || 0; e.closeTime = Math.min(e.closeTime || m.closeTime, m.closeTime); if (!e.image && m.image) e.image = m.image } for (const e of g.values()) if (e.markets.length === 1) { const m = e.markets[0]; const generic = m.eventTitle && m.eventTitle !== m.title && m.title.split(/\s+/).length <= 2; e.title = generic ? m.eventTitle : m.title || e.title; e.sub = generic ? (/^(yes|no)$/i.test(m.title) ? '' : m.title) : m.eventTitle && m.eventTitle !== m.title ? m.eventTitle : '' } /* "Completed Match" is a label, the event says who plays */ /* a single market is the question itself; its event is the subtitle */ return [...g.values()] }
/** Short row label inside an event card: the market title without the event title's words in front of it. */
const rowLabel = (m: PredictMarket, eventTitle: string) => { const x = m.title.trim(); if (!eventTitle || x.toLowerCase() === eventTitle.toLowerCase()) return ''; const pre = eventTitle.replace(/\?$/, '').toLowerCase(); return x.toLowerCase().startsWith(pre) ? x.slice(pre.length).replace(/^[\s:·,?!-]+/, '') || x : x }

/** One event card of the vote grid: a row per market with its YES and NO price, the live tally on rows that already have votes. */
function EventCard({ e, pick, picks, nowS, disabled, onPick }: { e: ReturnType<typeof groupByEvent>[number]; pick: Pick | null; picks: Record<string, { pct: number; voters: number; side: PredictSide }>; nowS: number; disabled: boolean; onPick: (m: PredictMarket, s: PredictSide) => void }) {
  const [more, setMore] = useState(false); const rows = more ? e.markets : e.markets.slice(0, 3); const single = e.markets.length === 1
  return <div className={`pmx-card ${pick && e.markets.some(x => x.marketId === pick.m.marketId) ? 'on' : ''}`}>
    <div className="pmx-h">{e.image ? <img src={e.image} alt="" className="pmx-img" loading="lazy" /> : <div className="pmx-img" style={{ display: 'grid', placeItems: 'center' }}>🔮</div>}<div style={{ minWidth: 0 }}><div className="pmx-title">{e.title}</div><div className="pmx-sub">{e.sub ? <>{e.sub} · </> : null}{e.category ? <>{catLabel(e.category)} · </> : null}{closesIn(e.closeTime, nowS)}</div></div></div>
    <div className="pmx-rows">{rows.map(m => { const lab = single ? '' : rowLabel(m, e.title); const tl = picks[`${m.marketId}#yes`] || picks[`${m.marketId}#no`]; const on = pick?.m.marketId === m.marketId
      return <div key={m.marketId} className={`pmx-row ${single ? 'single' : ''}`}>{lab ? <span className="pmx-lab" title={m.title}>{lab}</span> : null}{tl ? <span className="pmx-tally" style={{ color: sideColor(tl.side) }}>{sideName(m, tl.side)} {tl.pct.toFixed(0)}% · {tl.voters}</span> : null}
        <button type="button" className={`pmx-btn yes ${on && pick.side === 'yes' ? 'on' : ''}`} disabled={disabled || m.yes >= SIDE_MAX} title={m.yes >= SIDE_MAX ? t('At {p}¢ a right pick returns almost nothing', { p: Math.round(m.yes * 100) }) : undefined} onClick={() => onPick(m, 'yes')}>{sideName(m, 'yes')} <b>{pct(m.yes)}</b></button><button type="button" className={`pmx-btn no ${on && pick.side === 'no' ? 'on' : ''}`} disabled={disabled || m.no >= SIDE_MAX} title={m.no >= SIDE_MAX ? t('At {p}¢ a right pick returns almost nothing', { p: Math.round(m.no * 100) }) : undefined} onClick={() => onPick(m, 'no')}>{sideName(m, 'no')} <b>{pct(m.no)}</b></button></div> })}</div>
    <div className="pmx-f">{e.markets.length > 3 ? <button type="button" className="linkish" onClick={() => setMore(x => !x)}>{more ? t('Show less') : t('Show {n} more', { n: e.markets.length - 3 })}</button> : <span />}<span className="muted">{e.volume ? `${usd(e.volume, { compact: true })} ${t('vol')}` : ''}</span></div>
  </div>
}

/** Under the chart: the hour's vote as a grid of Jupiter markets, the way jup.ag shows them. Pick a side, sign, done. */
export function PredictMarkets({ m }: { m: Market }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const { push } = useToast(); const nowMs = useNow(1000); const nowS = Math.floor(nowMs / 1000); const sign = useSigner()
  const vw = usePoll(() => api.predict(m.pool), 15_000, [m.pool]); const v = vw.data
  const me = usePoll(() => api.predictMe(m.pool, owner), 30_000, [m.pool, owner], Boolean(owner) && Boolean(v && !v.empty)); const my: PredictMe | null | undefined = me.data
  const [cat, setCat] = useState<string>(''); const [q, setQ] = useState(''); const [found, setFound] = useState<PredictMarket[] | null>(null); const [searching, setSearching] = useState(false); const [pick, setPick] = useState<Pick | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => { if (v && !cat) setCat('all') }, [v, cat])
  useEffect(() => { const s = q.trim(); if (s.length < 2) { setFound(null); return } let on = true; setSearching(true); const h = setTimeout(() => { api.predictMarkets(s).then(r => { if (on) setFound(r.list) }).catch(() => { if (on) setFound([]) }).finally(() => { if (on) setSearching(false) }) }, 350); return () => { on = false; clearTimeout(h) } }, [q])
  const shelfEmpty = useMemo(() => { const all = v?.candidates || []; return Boolean(cat && cat !== 'all' && all.length && !all.some(x => x.category === cat || !x.category || (x.tags || []).includes(cat))) }, [v, cat])
  const list = useMemo(() => { if (found) return found; const all = v?.candidates || []; const shelf = cat && cat !== 'all' ? all.filter(x => x.category === cat || !x.category || (x.tags || []).includes(cat)) : all; return shelf.length ? shelf : all }, [v, cat, found])
  const groups = useMemo(() => groupByEvent(list), [list])
  const picks = useMemo(() => { const o: Record<string, { pct: number; voters: number; side: PredictSide }> = {}; for (const p of v?.round.picks || []) o[`${p.marketId}#${p.side}`] = { pct: p.pct, voters: p.voters, side: p.side }; return o }, [v])
  if (!v || v.empty) return null
  const k = v.clock; const voting = nowS < k.closesAt; const voteLeft = Math.max(0, k.closesAt - nowS); const nextIn = Math.max(0, k.nextAt - nowS); const r = v.round; const lead = r.picks[0] || null; const canPick = voting && Boolean(owner) && Boolean(my?.canVote)
  const vote = async () => { if (!pick || !my) return; setBusy(true); try { const fresh = await api.predictMe(m.pool, owner); /* a challenge fetched right before signing (ui.108) */ const signature = await sign(fresh.voteMessage); const res = await api.predictVote(m.pool, { wallet: owner, signature, message: fresh.voteMessage, marketId: pick.m.marketId, side: pick.side }); push({ kind: 'ok', text: res.leading ? t('Vote in. Leading now: {s} · {x} ({p}%)', { s: res.leading.side.toUpperCase(), x: res.leading.title, p: res.leading.pct.toFixed(0) }) : t('Vote in.') }); setPick(null); void vw.refresh(); void me.refresh() } catch (e) { push({ kind: 'bad', text: friendlyError(e) }) } finally { setBusy(false) } }
  return <div className="pmx">
    <div className="pmx-top">
      <div><div className="pmx-t">🔮 {voting ? t('Vote for this hour\'s stake') : t('This hour\'s vote is closed')}</div><div className="muted" style={{ fontSize: 13 }}>{voting ? t('Pick any open Jupiter market and a side. The heaviest pick gets the stake; every prize goes to the holders.') : r.result?.placed ? t('Placed: {s} · {x}. The next vote opens at the top of the hour.', { s: String(r.result.side || '').toUpperCase(), x: r.result.title || '' }) : t('The next vote opens at the top of the hour.')}</div></div>
      <div className="pmx-stats"><div><small>{voting ? t('Closes in') : t('Next vote in')}</small><b style={{ fontVariantNumeric: 'tabular-nums' }}>{mmss(voting ? voteLeft : nextIn)}</b></div><div><small>{t('Stake')}</small><b>{usd(v.stake.usd)}</b></div><div><small>{t('Voters')}</small><b>{r.voters}</b></div><div><small>{t('Leading')}</small><b style={{ color: lead ? sideColor(lead.side) : undefined }}>{lead ? `${pickName(lead)} ${lead.pct.toFixed(0)}%` : NONE}</b></div></div>
    </div>
    <div className="pmx-tools"><div className="tabs" style={{ overflowX: 'auto' }}>{CATS.map(([id, label]) => <button key={id} type="button" className={cat === id ? 'on' : ''} onClick={() => { setCat(id); setQ('') }}>{t(label)}</button>)}</div><input className="input" style={{ maxWidth: 320 }} placeholder={t('Search any Jupiter market: BTC, NBA, election…')} value={q} onChange={e => setQ(e.target.value)} /></div>
    <div className="muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>{found ? t('{n} open markets match on Jupiter', { n: found.length }) : v.candidatesAt ? t('Jupiter: {n} open markets listed · read {a} ago', { n: v.candidatesOpen ?? v.candidates.length, a: ago(v.candidatesAt) }) : t('Reading Jupiter\'s market list for the first time; it appears within a minute.')}{shelfEmpty && !found ? ` · ${t('nothing on the {c} shelf, showing every open market', { c: catLabel(cat) })}` : ''}{!owner && voting ? ` · ${t('connect your wallet to vote')}` : owner && my && !my.canVote && voting ? ` · ${t('hold {s} to vote', { s: m.symbol })}` : ''}</div>
    {pick ? <div className="pmx-confirm"><div><b style={{ color: sideColor(pick.side) }}>{sideName(pick.m, pick.side)}</b> · {pickTitle(pick.m)} <small className="muted">· {pct(pick.side === 'yes' ? pick.m.yes : pick.m.no)} {t('per contract')} · {t('pays $1 if right')}</small></div><div className="hstack" style={{ gap: 8 }}><button type="button" className="btn btn-ghost btn-sm" onClick={() => setPick(null)}>{t('Cancel')}</button><button type="button" className="btn" disabled={busy || !canPick} onClick={() => { void vote() }}>{busy ? t('Signing…') : my?.voted ? t('Change my vote') : t('Sign my vote')}</button></div></div> : null}
    {lead?.blocked ? <div className="note" style={{ marginBottom: 10, borderColor: 'color-mix(in srgb, var(--gold) 55%, var(--line))' }}>⚠️ {t('The leading pick cannot take the stake ({w}). At the close the heaviest pick that can be placed gets it; the others are passed over.', { w: lead.blocked })}</div> : null}
    {v.candidatesError && !list.length ? <div className="note">{t('Jupiter cannot be read right now: {e}', { e: v.candidatesError })}</div> : null}
    <div className="pmx-grid">{groups.map(e => <EventCard key={e.id} e={e} pick={pick} picks={picks} nowS={nowS} disabled={!canPick} onPick={(mm, s) => setPick({ m: mm, side: s })} />)}</div>
    {!groups.length && !searching ? <div className="empty"><b>{found ? t('No open market matches.') : t('No market on this shelf right now; search above.')}</b></div> : null}{searching ? <div className="muted" style={{ fontSize: 12.5, padding: '8px 0' }}>{t('Searching Jupiter…')}</div> : null}
    <div className="fine" style={{ marginTop: 10 }}>{t('One vote per wallet per hour, changeable until the vote closes. Weight = your {s} balance when the vote closes, never more than you held when you voted. Sell and your vote is gone: bags are re-read every few minutes and again at the close. No gas: you sign a message.', { s: m.symbol })}</div>
  </div>
}

/** An open position: what it cost, what it is worth, where it is sold. */
function PositionCard({ p, v, nowS }: { p: PredictPosition; v: PredictView; nowS: number }) {
  const up = p.pnlPct >= 0
  return <div className="pm-pos">
    <div className="pm-pos-h">{p.image ? <img src={p.image} alt="" className="pm-img sm" /> : null}<div style={{ minWidth: 0, flex: 1 }}><div className="pm-title">{pickTitle(p)}</div><div className="pm-sub">{p.eventTitle && p.eventTitle !== p.title ? <>{p.eventTitle} · </> : null}{p.marketStatus === 'open' ? closesIn(p.closeTime, nowS) : t('market closed, waiting for the result')} · {t('opened {a} ago', { a: ago(p.openedAt) })}</div></div><span className="tag" style={{ background: `color-mix(in srgb, ${sideColor(p.side)} 18%, transparent)`, color: sideColor(p.side) }}>{pickName(p)}</span></div>
    <div className="pm-kpis">
      <div><div className="k">{t('Worth now')}</div><div className="v" style={{ color: up ? 'var(--up)' : 'var(--down)' }}>{usd(p.value)} <small>{up ? '+' : ''}{p.pnlPct.toFixed(0)}%</small></div></div>
      <div><div className="k">{t('Staked')}</div><div className="v">{usd(p.costUsd)}</div></div>
      <div><div className="k">{t('Contracts')}</div><div className="v">{num(p.contracts, 2)} <small>@ {pct(p.avgPrice)}</small></div></div>
      <div><div className="k">{t('If right')}</div><div className="v" style={{ color: 'var(--up)' }}>{usd(p.maxPayout)}</div></div>
    </div>
    <div className="row"><span>{t('Sold automatically')}</span><b>{v.policy.slPct > 0 ? t('under {a} (stop-loss)', { a: usd(p.slAt) }) : t('no stop-loss')} · {v.policy.tpPct > 0 ? t('over {b} (take-profit)', { b: usd(p.tpAt) }) : t('held to the result')}</b></div>
    <div className="row"><span>{t('Jupiter sells it now at')}</span><b>{p.sell > 0 ? pct(p.sell) : NONE} <small className="muted">· {p.markAt ? t('read {a} ago', { a: ago(p.markAt) }) : t('not read yet')}</small>{p.spark.length > 1 ? <> <Spark points={p.spark} color={up ? 'var(--up)' : 'var(--down)'} w={72} h={20} /></> : null}</b></div>
    {p.err ? <div className="fine" style={{ color: 'var(--down)' }}>⚠️ {p.err}</div> : null}
    <div className="fine">{t('Picked by {n} voter(s)', { n: p.voters })}{p.paper ? ` · ${t('paper')}` : null}{p.adopted ? ` · ${t('found in the coin wallet on Jupiter')}` : ''}{p.adds ? ` · ${t('topped up {n}x', { n: p.adds })}` : ''}{p.unverified ? ` · ${t('size estimated, refined from Jupiter on the next read')}` : ''}{p.sig && !p.paper ? <> · <a href={`https://solscan.io/tx/${p.sig}`} target="_blank" rel="noreferrer">{t('order')} ↗</a></> : null}{v.jupiterUrl && !p.paper ? <> · <a href={v.jupiterUrl} target="_blank" rel="noreferrer">{t('Positions on Jupiter')} ↗</a></> : null}</div>
  </div>
}

/** Coin page: the hour's vote, what rides, what came back. */
export function PredictCard({ m }: { m: Market }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const nowMs = useNow(1000); const nowS = Math.floor(nowMs / 1000)
  const vw = usePoll(() => api.predict(m.pool), 15_000, [m.pool]); const v = vw.data
  const me = usePoll(() => api.predictMe(m.pool, owner), 30_000, [m.pool, owner], Boolean(owner) && Boolean(v && !v.empty)); const my: PredictMe | null | undefined = me.data
  if (!v || v.empty) return null
  const k = v.clock; const voteLeft = Math.max(0, k.closesAt - nowS); const nextIn = Math.max(0, k.nextAt - nowS); const voting = nowS < k.closesAt; const r = v.round; const lead = r.picks[0] || null
  const record = `${v.stats.wins}W · ${v.stats.losses}L${v.stats.sold ? ` · ${v.stats.sold} ${t('sold')}` : ''}`
  return <div className="ticket predict" style={{ borderColor: `color-mix(in srgb, ${PREDICT_COLOR} 45%, var(--line))` }}>
    <div className="th2"><span>🔮</span>{t('Predict')} · <span style={{ color: PREDICT_COLOR }}>{t('every market')}</span>{v.policy.preset && v.policy.preset !== 'standard' ? <span className="tag">🎚️ {v.policy.preset === 'degen' ? t('degen stakes') : t('timid stakes')}</span> : null}{v.policy.oracle && v.policy.oracle !== 'balance' ? <span className="tag">🧿 {v.policy.oracle === 'top50' ? t('council of 50') : t('√balance oracle')}</span> : null}{v.policy.streakOn ? <span className="tag" style={{ color: 'var(--gold)' }}>🔥 {t('streak')} {Math.min(4, Number(v.streak || 0)) > 0 ? '🔥'.repeat(Math.min(4, Number(v.streak || 0))) : ''} {Number(v.streak || 0) > 0 ? `×${(Math.min(2, 1 + 0.25 * Number(v.streak || 0))).toFixed(2)}` : ''}</span> : null}{v.paper ? <span className="tag">{t('paper')}</span> : <span className="tag live">{t('live')}</span>}</div>
    <div className="tb">
      {v.wallet ? <div className="pm-wallet">{v.paper ? '🧪' : '🟢'} {v.paper ? t('Paper: this wallet trades once the venue is live') : t('Live: this coin bets from')} <span className="mono" title={v.wallet}>{short(v.wallet, 6)}</span>{v.jupiterUrl ? <a className="chip sm" href={v.jupiterUrl} target="_blank" rel="noreferrer">{t('Positions on Jupiter')} ↗</a> : null}<a className="chip sm" href={`https://solscan.io/account/${v.wallet}`} target="_blank" rel="noreferrer">Solscan ↗</a></div> : null}
      {v.lastError ? <div className="note" style={{ borderColor: 'color-mix(in srgb, var(--down) 45%, var(--line))', marginBottom: 10 }}>⚠️ {t('Last step failed')}: <span className="mono" style={{ fontSize: 11 }}>{v.lastError}</span></div> : null}
      <p>{t('Every hour, half of {s}\'s module side pays the holders straight away and half is the stake. For {v} minutes the holders vote on a Jupiter prediction market and a side; then Ember buys the contracts. Sold at half its cost or at +{tp}%, otherwise held to the result: every right contract pays $1. The whole prize goes back to the holders with the next holder round.', { s: m.symbol, v: k.voteMin, tp: v.policy.tpPct })}</p>
      {/* the hour */}
      <div className="pm-clock">
        <div><div className="k">{voting ? t('Vote closes in') : t('Placing · next vote in')}</div><div className="v" style={{ fontVariantNumeric: 'tabular-nums' }}>{mmss(voting ? voteLeft : nextIn)}</div></div>
        <div><div className="k">{t('This hour\'s stake')}</div><div className="v">{usd(v.stake.usd)}{v.stake.usdcParkedUsd > 0 ? <small> + {usd(v.stake.usdcParkedUsd)} USDC</small> : null}</div><small className="muted">{v.stake.usd < v.stake.minUsd ? t('under the ${x} minimum · keeps building', { x: v.stake.minUsd }) : v.stake.usd > v.stake.maxUsd ? t('${x} goes this hour, the rest waits', { x: v.stake.maxUsd }) : t('goes on the vote\'s pick')}</small></div>
        <div><div className="k">{t('Voters')}</div><div className="v">{r.voters}{r.dropped ? <small className="muted"> · {t('{n} dropped', { n: r.dropped })}</small> : null}</div><small className="muted">{lead ? t('leading: {s} · {x} ({p}%)', { s: pickName(lead), x: pickTitle(lead).slice(0, 40), p: lead.pct.toFixed(0) }) : t('nobody yet')}</small></div>
      </div>
      {r.result && !voting ? <div className="note" style={{ marginBottom: 10 }}>{r.result.placed ? t('✅ Placed: {s} · {x} · {n} voter(s), {p}% of the weight', { s: pickName({ side: r.result.side || 'yes', sideName: r.result.sideName }), x: pickTitle({ title: r.result.title || '', eventTitle: r.result.eventTitle }), n: r.result.voters, p: (r.result.pct || 0).toFixed(0) }) : r.result.why ? t('⏸ Not placed this hour: {w}', { w: r.result.why }) : r.skipped ? `⏸ ${r.skipped}` : null}{r.result.passed?.length ? <div className="fine" style={{ marginTop: 4 }}>{t('Passed over: {x}', { x: r.result.passed.map(x => `${x.side.toUpperCase()} ${x.title} (${x.pct.toFixed(0)}%: ${x.why})`).join(' · ') })}</div> : null}</div> : null}
      {v.pendingOrder ? <div className="note" style={{ marginBottom: 10 }}>⏳ {t('Order sent for {s} · {x} ({u}); waiting for Jupiter to fill it', { s: v.pendingOrder.side.toUpperCase(), x: v.pendingOrder.title, u: usd(v.pendingOrder.usd) })}{v.pendingOrder.sig ? <> · <a href={`https://solscan.io/tx/${v.pendingOrder.sig}`} target="_blank" rel="noreferrer">{t('order')} ↗</a></> : null}{v.jupiterUrl ? <> · <a href={v.jupiterUrl} target="_blank" rel="noreferrer">{t('Positions on Jupiter')} ↗</a></> : null}</div> : null}
      {/* the tally */}
      {r.picks.length ? <div className="pm-tally">{r.picks.slice(0, 4).map(p => <div key={`${p.marketId}${p.side}`} className="pm-tally-row" style={p.blocked ? { opacity: .6 } : undefined} title={p.blocked ? t('Cannot be placed: {w}', { w: p.blocked }) : undefined}><div className="pm-bar" style={{ width: `${Math.max(3, p.pct)}%`, background: sideColor(p.side) }} /><span className="pm-tally-t"><b style={{ color: sideColor(p.side) }}>{pickName(p)}</b> {pickTitle(p)}{p.blocked ? ' ⚠️' : ''}</span><b>{p.pct.toFixed(0)}% · {p.voters}</b></div>)}</div> : null}
      {/* the vote */}
      {voting ? <div className="row" style={{ marginTop: 6 }}><span>{t('Your vote')}</span><b>{!owner ? t('connect your wallet') : !my ? '…' : my.voted ? (my.voted.sold ? t('dropped: you sold your {s}, so your vote no longer counts', { s: m.symbol }) : `${my.voted.side.toUpperCase()} · ${my.voted.title.slice(0, 48)}`) : my.balance > 0 ? t('pick a market in the 🔮 Predict tab under the chart') : t('hold {s} to vote', { s: m.symbol })}</b></div> : <div className="fine">{t('The vote for the next hour opens at the top of the hour.')}</div>}
      {/* positions */}
      {v.positions.length ? <><div className="pm-h">{t('Riding now')} <small className="muted">· {t('{n} position(s) · {u} staked', { n: v.positions.length, u: usd(v.positions.reduce((a, p) => a + p.costUsd, 0)) })}</small></div>{v.positions.map(p => <PositionCard key={p.id} p={p} v={v} nowS={nowS} />)}</> : <div className="row"><span>{t('Riding now')}</span><b>{t('nothing yet · the first stake goes on this hour\'s vote')}</b></div>}
      {/* the books */}
      <div className="pm-kpis" style={{ marginTop: 10 }}>
        <div><div className="k">{v.paper ? t('Simulated prizes to holders') : t('Prizes sent to holders')}</div><div className="v" style={{ color: v.paper ? 'var(--mut)' : 'var(--up)' }}>{usd(v.stats.paidHoldersUsd)}</div></div>
        <div><div className="k">{t('Staked all-time')}</div><div className="v">{usd(v.stats.stakedUsd)}</div></div>
        <div><div className="k">{t('Record')}</div><div className="v">{record}</div></div>
        <div><div className="k">{t('Net')}</div><div className="v" style={{ color: v.stats.proceedsUsd - v.stats.stakedUsd >= 0 ? 'var(--up)' : 'var(--down)' }}>{v.stats.proceedsUsd - v.stats.stakedUsd >= 0 ? '+' : ''}{usd(v.stats.proceedsUsd - v.stats.stakedUsd)}</div></div>
      </div>
      {!v.paper && (v.stats.paperPlaced || 0) > 0 ? <div className="fine" style={{ marginTop: 6 }}>{t('{n} paper bet(s) before this coin went live are kept apart: nothing simulated counts above', { n: v.stats.paperPlaced || 0 })}</div> : null}
      {v.stats.prizeOwedUsd > 0 ? <div className="fine">⏳ {t('{u} of prizes is on its way to the holder pot (retried every few minutes).', { u: usd(v.stats.prizeOwedUsd) })}</div> : null}
      {v.history.length ? <div className="paylist conv" style={{ marginTop: 8 }}>{v.history.slice(0, 8).map(h => <div key={h.id}><span>{h.how === 'won' ? '🏆 ' + t('won') : h.how === 'lost' ? '💀 ' + t('lost') : h.how === 'refund' ? '↩︎ ' + t('refunded') : '💱 ' + t('sold')} · {ago(h.closedAt)} {t('ago')}</span><b><span style={{ color: sideColor(h.side) }}>{h.side.toUpperCase()}</span> {h.title.slice(0, 44)} · {usd(h.costUsd)} → {usd(h.proceedsUsd)}{h.pnlUsd !== 0 ? <span style={{ color: h.pnlUsd >= 0 ? 'var(--up)' : 'var(--down)' }}> ({h.pnlUsd >= 0 ? '+' : ''}{h.pnlPct.toFixed(0)}%)</span> : null}{h.closeSig && !h.paper ? <a href={`https://solscan.io/tx/${h.closeSig}`} target="_blank" rel="noreferrer"> ↗</a> : null}</b></div>)}</div> : null}
      {v.rounds.length && !v.history.length ? <div className="fine">{t('Past hours: {x}', { x: v.rounds.slice(0, 4).map(x => `${whenAt(x.opensAt)} · ${x.result?.placed ? t('placed') : x.skipped || x.result?.why || t('no votes')}`).join(' · ') })}</div> : null}
      <div className="fine" style={{ marginTop: 6 }}>{t('Every prize is swapped back to {q} and joins the holder pot, paid with the next holder round to every wallet holding {s}, by balance. Nothing to the creator, nothing to the platform.', { q: m.quoteTicker, s: m.symbol })}{v.wallet ? <> · {v.paper ? t('coin wallet (trades from here once live)') : t('coin wallet')} <span className="mono" title={v.wallet}>{short(v.wallet, 6)}</span> <a href={`https://solscan.io/account/${v.wallet}`} target="_blank" rel="noreferrer">↗</a></> : null}{v.paper ? <> · {t('Paper mode: simulated at Jupiter\'s live odds until the venue goes live; the stake collected for this coin is kept and deployed then.')}</> : null}</div>
    </div>
  </div>
}

/** The Predict board: every coin on the module, what rides and what has been paid. */
export function PredictBoard({ limit }: { limit?: number }) {
  const b = usePoll(() => api.predictBoard(), 20_000).data
  if (!b || !b.coins.length) return null
  const rows = limit ? b.coins.slice(0, limit) : b.coins
  return <div className="tbl arena">
    <div className="tr th"><div>{t('Coin')}</div><div>{t('Riding')}</div><div>{t('Pick')}</div><div>{t('Record')}</div><div>{t('Prizes to holders')}</div><div>{t('Voters')}</div></div>
    {rows.map(r => <a key={r.pool} href={r.route} className="tr">
      <div className="cell" data-l={t('Coin')} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>{r.image ? <img src={r.image} alt="" style={{ width: 28, height: 28, borderRadius: 8 }} /> : null}<span><b>{r.name}</b> <small className="muted">{r.symbol} · {r.quoteTicker}</small></span></div>
      <div className="cell" data-l={t('Riding')}><b>{r.open ? usd(r.riding) : NONE}</b>{r.open ? <small className="muted"> · {usd(r.staked)} {t('staked')}</small> : null}{r.paper ? <small className="muted"> · {t('paper')}</small> : null}</div>
      <div className="cell" data-l={t('Pick')}>{r.pick ? <><b style={{ color: sideColor(r.pick.side) }}>{r.pick.side.toUpperCase()}</b> {r.pick.title.slice(0, 40)} <span style={{ color: r.pick.pnlPct >= 0 ? 'var(--up)' : 'var(--down)' }}>{r.pick.pnlPct >= 0 ? '+' : ''}{r.pick.pnlPct.toFixed(0)}%</span></> : t('waiting for the vote')}</div>
      <div className="cell" data-l={t('Record')}>{r.wins}W · {r.losses}L</div>
      <div className="cell" data-l={t('Prizes to holders')}><b style={{ color: r.paper ? 'var(--mut)' : 'var(--up)' }}>{r.paidHoldersUsd ? usd(r.paidHoldersUsd) : NONE}</b></div>
      <div className="cell" data-l={t('Voters')}>{r.voters}</div>
    </a>)}
  </div>
}
