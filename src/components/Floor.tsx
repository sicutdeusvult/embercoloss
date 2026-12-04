// 🏛 ui.270 · The Floor's ticket: the closing bell, today's standings (who talked, who shared, who called, which posts are hot), the last close,
// and for Price Target the call box (one call per wallet per close, through the Campfire sign-in). Everything shown is what the keeper will read
// at the close, minus the holdings, which weigh in then.
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { t } from '../lib/i18n'
import { api, type BillboardBoard, type FloorStanding, type FloorView, type Market } from '../lib/api'
import { forumApi, ForumError } from '../lib/forum'
import { ago, num, short, usd } from '../lib/format'
import { useToast } from '../lib/hooks'
import { Avatar, Countdown } from './ui'
import { ForumSessionProvider, useForumSession } from './forum/session'

const EMOJI: Record<string, string> = { earnings: '🎤', roadshow: '📣', target: '🎯', billboard: '🪧' }
const money = (v?: number) => usd(Number(v || 0), { compact: false })

function CallBox({ m, f, onCalled }: { m: Market; f: FloorView; onCalled: () => void }) {
  const s = useForumSession(); const { push } = useToast(); const [price, setPrice] = useState(''); const [busy, setBusy] = useState(false)
  const mine = s.wallet ? f.today.calls?.find(c => c.wallet === s.wallet) : undefined
  const submit = async () => {
    const px = Number(price.replace(/[^\d.]/g, '')); if (!(px > 0)) { push({ kind: 'info', text: t('Type the price you expect at the close, in dollars.') }); return }
    setBusy(true); try { const r = await forumApi.placeCall(m.pool, px); push({ kind: 'ok', text: t('Your call is in: {q} at {p} at the close. {n} caller(s) today.', { q: m.quoteTicker, p: money(r.call.price), n: r.callers }) }); setPrice(''); onCalled() }
    catch (e) { const err = e as ForumError; push({ kind: 'bad', text: err.status === 401 ? t('Sign in first: one signature, no transaction.') : String(err.message || e) }) } finally { setBusy(false) }
  }
  return <div className="callbox">
    <div className="callbox-h"><span>🎯 {t('Call the close')}</span><small className="muted">{t('{q} at 4 pm New York', { q: m.quoteTicker })}{m.quoteUsd ? <> · {t('now {p}', { p: money(m.quoteUsd) })}</> : null}</small></div>
    {!s.connected ? <div className="fine">{t('Connect your wallet to call. Only holders’ calls count at the close.')}</div>
      : !s.token ? <button type="button" className="btn btn-soft btn-sm" disabled={s.signing || !s.canSign} onClick={() => void s.signIn()}>{s.signing ? t('Signing…') : t('Sign in to call (free, one signature)')}</button>
      : <div className="callbox-f"><input inputMode="decimal" placeholder={m.quoteUsd ? money(m.quoteUsd) : '0.00'} value={price} onChange={e => setPrice(e.target.value)} aria-label={t('Your call, in dollars')} /><button type="button" className="btn btn-sm" disabled={busy} onClick={() => void submit()}>{busy ? t('Sending…') : mine ? t('Change my call') : t('Call it')}</button></div>}
    {mine ? <div className="fine">{t('Your call today: {p} ({t} ago). The latest one counts.', { p: money(mine.price), t: ago(mine.at) })}</div> : null}
  </div>
}

export function FloorTicket({ m, f, pendingUsd, pendingQ, refresh }: { m: Market; f: FloorView; pendingUsd: number; pendingQ: number; refresh: () => void }) {
  const mode = m.mode; const d = f.dial; const last = f.last; const q = m.quoteTicker
  const row = (k: string, v: ReactNode) => <div className="row" style={{ padding: '2px 0' }}><span>{k}</span><b>{v}</b></div>
  const who = (r: FloorStanding) => <Link to={`/forum/u/${r.wallet}`} className="mono">{short(r.wallet)}</Link>
  return <div className={`jrow floor ${mode}`}>
    <div className="t"><span>{EMOJI[mode] || '🏛'}</span>{t('Closing bell')}<span className="cd">{f.open ? t('market open · pays in') : t('pays in')} <Countdown to={f.nextClose} zero={t('ringing…')} /></span></div>
    <div className="big">{usd(pendingUsd)}</div>
    {row(t('In the pot'), <>{num(pendingQ, 4)} {q}</>)}
    {mode === 'earnings' ? <>
      {row(t('Speakers get'), <>{(d.earningsSpeakersBps || 10000) / 100}%{(d.earningsSpeakersBps || 10000) < 10000 ? <small className="muted"> · {t('{p}% to every holder', { p: 100 - (d.earningsSpeakersBps || 10000) / 100 })}</small> : null}</>)}
      {row(t('Talking today'), <>{num(f.today.talkers || 0, 0)} {t('wallets')} · {num(f.today.items || 0, 0)} {t('posts & comments')}</>)}
      {f.today.top?.length ? <div className="plist">{f.today.top.slice(0, 5).map(r => <div key={r.wallet} className="prow"><span>{who(r)} · {t('{n} post(s)', { n: r.items || 0 })}</span><small className="muted">🔥 {r.votes || 0}</small></div>)}</div> : <div className="fine">{t('Nobody has posted about ${s} yet today. Post or comment with the cashtag in Campfire; hold the coin; get paid at the close.', { s: m.symbol })}</div>}
      <div className="fine">{t('Heat is holder-weighted at the close: a vote counts by the voter’s bag (capped at 3 average bags); heat 10 doubles a speaker’s weight. Only holders of 0.005%+ are paid.')} <Link to={`/forum/search?q=${encodeURIComponent('$' + m.symbol)}`}>{t('Open the thread')} →</Link></div>
    </> : null}
    {mode === 'roadshow' ? <>
      {row(t('Split by'), d.roadshowBy === 'wallets' ? t('new wallets brought') : t('referred buy volume'))}
      {row(t('Referrers today'), <>{num(f.today.referrers || 0, 0)} · {usd(f.today.volumeUsd || 0)} {t('referred')} · {num(f.today.newBuyers || 0, 0)} {t('new wallets')}</>)}
      {f.today.top?.length ? <div className="plist">{f.today.top.slice(0, 5).map(r => <div key={r.wallet} className="prow"><span>{who(r)} · {usd(r.volumeUsd || 0)}</span><small className="muted">{t('{n} new', { n: r.newBuyers || 0 })} · {t('{n} buys', { n: r.trades || 0 })}</small></div>)}</div> : <div className="fine">{t('No referred buy yet today. Share your link from the Referral card: every buy it brings pays you 4% of the tax on the spot, and the whole fee side at the close.')}</div>}
    </> : null}
    {mode === 'target' ? <>
      {row(t('Who wins'), d.targetTop === 10 ? t('the closest 10% of callers') : d.targetTop === 1 ? t('the closest call') : t('the closest {n} calls', { n: d.targetTop || 3 }))}
      {row(t('Calls today'), f.today.callers ? <>{num(f.today.callers, 0)} · {t('median {p}', { p: money(f.today.median) })} <small className="muted">({money(f.today.low)} – {money(f.today.high)})</small></> : t('none yet'))}
      <ForumSessionProvider><CallBox m={m} f={f} onCalled={refresh} /></ForumSessionProvider>
      {f.today.calls?.length ? <div className="plist">{[...f.today.calls].reverse().slice(0, 6).map((c, i) => <div key={`${c.wallet}${i}`} className="prow"><span>{who(c)} → {money(c.price)}</span><small className="muted">{ago(c.at || 0)}</small></div>)}</div> : null}
      <div className="fine">{t('The oracle is prestocks.com’s own price for {q} at the close (Jupiter if the feed is down). Winners split the pot by holdings; only holders’ calls count.', { q })}</div>
    </> : null}
    {mode === 'billboard' ? <>
      {row(t('Placement budget'), <>{(d.billboardAdBps || 5000) / 100}% · {usd(pendingUsd * (d.billboardAdBps || 5000) / 10000)} <small className="muted">· {t('{p}% to the best posts', { p: 100 - (d.billboardAdBps || 5000) / 100 })}</small></>)}
      {row(t('Posts today'), <>{num(f.today.posts || 0, 0)}</>)}
      {f.today.top?.length ? <div className="plist">{f.today.top.slice(0, 3).map((p, i) => <div key={p.id || i} className="prow"><span>{['🥇', '🥈', '🥉'][i]} <Link to={`/forum/p/${p.id}`}>{p.title || t('a post')}</Link> · {short(p.by || '')}</span><small className="muted">🔥 {p.votes || 0}</small></div>)}</div> : <div className="fine">{t('No post about ${s} yet today. The three most-heated posts (holder votes) are paid at the close, whoever wrote them.', { s: m.symbol })}</div>}
      <div className="fine">{t('The budget becomes $EMBER and burns; the coin takes the Billboard on the Markets page in proportion to what it spent, and @embercurve posts about it at the close. Burned so far: {u}.', { u: usd(f.adUsd || 0) })}</div>
    </> : null}
    {last ? <div className="floor-last"><div className="floor-last-h"><span>{t('Last close')} · {ago(last.at)}</span><b>{last.action === 'carried' ? t('carried · nobody to pay') : last.fallback ? t('{u} to every holder (silent closes)', { u: usd(last.paidUsd) }) : t('{u} to {n} wallet(s)', { u: usd(last.paidUsd), n: last.recipients })}</b></div>
      {mode === 'earnings' && last.top?.length ? <div className="plist">{last.top.slice(0, 3).map(r => <div key={r.wallet} className="prow"><span>{who(r)} · {t('{n} post(s)', { n: r.items || 0 })} · 🔥 {r.heat}</span><small>{usd(r.usd || 0)}</small></div>)}</div> : null}
      {mode === 'roadshow' && last.top?.length ? <div className="plist">{last.top.slice(0, 3).map(r => <div key={r.wallet} className="prow"><span>{who(r)} · {usd(r.volumeUsd || 0)} · {t('{n} new', { n: r.newBuyers || 0 })}</span><small>{usd(r.usd || 0)}</small></div>)}</div> : null}
      {mode === 'target' ? <>{last.closePrice ? <div className="fine">{t('Close: {p} · {n} caller(s)', { p: money(last.closePrice), n: last.callers || 0 })}</div> : null}{last.winners?.length ? <div className="plist">{last.winners.slice(0, 3).map(w => <div key={w.wallet} className="prow"><span>{who(w)} → {money(w.price)} <small className="muted">({w.diffPct}% {t('off')})</small></span><small>{usd(w.usd || 0)}</small></div>)}</div> : null}</> : null}
      {mode === 'billboard' ? <>{last.adUsd ? <div className="fine">{t('{u} bought the Billboard and burned $EMBER', { u: usd(last.adUsd) })}{last.ad && last.ad !== 'boosted' ? <> · <span className="mono">{last.ad}</span></> : null}</div> : null}{last.winners?.length ? <div className="plist">{last.winners.slice(0, 3).map(w => <div key={w.wallet} className="prow"><span>{['🥇', '🥈', '🥉'][(w.rank || 1) - 1]} {w.postId ? <Link to={`/forum/p/${w.postId}`}>{w.title || t('a post')}</Link> : w.title} · {short(w.wallet)}</span><small>{usd(w.usd || 0)}</small></div>)}</div> : null}</> : null}
    </div> : null}
    {f.silent > 0 ? <div className="fine">{t('{n} silent close(s) of {k}: after {k} the pot goes to every holder by balance.', { n: f.silent, k: f.silentCloses })}</div> : null}
    {row(t('Closes paid · total'), <>{num(f.closes, 0)} · {usd(f.paidUsd)}</>)}
  </div>
}

/** 🪧 The Billboard (on the Markets page): the Billboard coins that bought placement at the last close. The slot rotates by spend (a coin that paid twice as much is shown
 *  twice as often, by the minute); empty when no coin bought one. The money behind it burned $EMBER, so the strip says so. */
export function Billboard() {
  const [b, setB] = useState<BillboardBoard | null>(null); const [tick, setTick] = useState(() => Math.floor(Date.now() / 60_000))
  useEffect(() => { let on = true; const load = () => api.billboard().then(x => { if (on) setB(x) }).catch(() => {}); void load(); const id = setInterval(() => { setTick(Math.floor(Date.now() / 60_000)); void load() }, 60_000); return () => { on = false; clearInterval(id) } }, [])
  if (!b || !b.slots.length) return null
  const pick = (() => { const w = b.slots.map(s => Math.max(0.001, s.weight)); const total = w.reduce((a, x) => a + x, 0); let r = ((tick * 0.6180339887) % 1) * total; for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return b.slots[i] } return b.slots[0] })()
  const others = b.slots.filter(s => s.pool !== pick.pool).slice(0, 3)
  return <section className="billboard" aria-label={t('The Billboard')}>
    <Link to={`/t/${pick.mint}`} className="billboard-main"><Avatar image={pick.image} name={pick.symbol} size={46} /><span className="billboard-copy"><span className="eyebrow">🪧 {t('THE BILLBOARD')} · {t('paid for by its own fees')}</span><b>${pick.symbol}</b><small>{t('{u} of yesterday’s fees bought this spot and burned $EMBER. {n}% of the board.', { u: usd(pick.adUsd), n: Math.round(pick.weight * 100) })}</small></span></Link>
    {others.length ? <div className="billboard-others">{others.map(o => <Link key={o.pool} to={`/t/${o.mint}`}><Avatar image={o.image} name={o.symbol} size={22} /><span>${o.symbol}</span><small>{usd(o.adUsd)}</small></Link>)}</div> : null}
    <div className="billboard-foot"><span>{t('{u} spent today', { u: usd(b.total) })}</span><span>{t('next auction at the close')} · <Countdown to={b.nextClose} zero={t('now')} /></span></div>
  </section>
}
