// 🧩 ui.279 · The Tessera ticket: the closing bell, today's standings (the net buyers and newcomers, the longest relay and who holds the baton, who
// pulsed and the streak board), the last close. Everything shown is what the keeper will read at the close, minus the holdings, which weigh in then.
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { t } from '../lib/i18n'
import type { Market, TesseraStanding, TesseraView } from '../lib/api'
import { ago, num, short, usd } from '../lib/format'
import { Countdown } from './ui'
import { ForumSessionProvider, useForumSession } from './forum/session'

const SPLITS: Record<string, number[]> = { balanced: [5000, 3500, 1500], holders: [7000, 2000, 1000], traders: [3000, 5000, 2000] }
const who = (w: string) => <Link to={`/forum/u/${w}`} className="mono">{short(w)}</Link>

function PulseMine({ m, f }: { m: Market; f: TesseraView }) {
  const s = useForumSession(); const mine = s.wallet ? f.today.pulsed?.includes(s.wallet) : false; const streak = s.wallet ? f.today.board?.find(b => b.wallet === s.wallet)?.streak || 0 : 0
  if (!s.connected) return <div className="fine">{t('Connect your wallet to see your pulse. One post or comment with ${s} a trading day keeps it; only holders are paid.', { s: m.symbol })}</div>
  return <div className={`pulse-mine ${mine ? 'on' : ''}`}>{mine ? <>💓 {t('Your pulse is in for today')}{streak ? <> · {t('streak {n} day(s)', { n: streak })}</> : null}</> : <>🫀 {t('No pulse yet today: post or comment with ${s} in Campfire before the close.', { s: m.symbol })}{streak ? <> {t('Your streak of {n} resets if you miss it.', { n: streak })}</> : null}</>} <Link to={`/forum/search?q=${encodeURIComponent('$' + m.symbol)}`}>{t('Open the thread')} →</Link></div>
}

export function TesseraTicket({ m, f, pendingUsd, pendingQ }: { m: Market; f: TesseraView; pendingUsd: number; pendingQ: number }) {
  const mode = m.mode; const d = f.dial; const last = f.last; const q = m.quoteTicker; const td = f.today
  const row = (k: string, v: ReactNode) => <div className="row" style={{ padding: '2px 0' }}><span>{k}</span><b>{v}</b></div>
  const split = SPLITS[d.mosaicSplit || 'balanced'] || SPLITS.balanced
  const chain = (runners: string[]) => <span className="relay-chain">{runners.map((w, i) => <span key={w}>{i ? <i>→</i> : null}{who(w)}</span>)}</span>
  const longest = td.longest as { legs: number; runners: string[]; postId: string; title: string; lastId?: string } | null | undefined
  return <div className={`jrow tessera ${mode}`}>
    <div className="t"><span>{f.emoji}</span>{t('Closing bell')}<span className="cd">{f.open ? t('market open · pays in') : t('pays in')} <Countdown to={f.nextClose} zero={t('ringing…')} /></span></div>
    <div className="big">{usd(pendingUsd)}</div>
    {row(t('In the pot'), <>{num(pendingQ, 4)} {q}</>)}
    {mode === 'mosaic' ? <>
      {row(t('The split'), <>{split[0] / 100}% {t('holders')} · {split[1] / 100}% {t('traders')} · {split[2] / 100}% {t('newcomers')}</>)}
      {row(t('Today'), <>{num(td.traders || 0, 0)} {t('net buyers')} · {num(td.newcomers || 0, 0)} {t('newcomers')} · {usd(td.volumeUsd || 0)} {t('traded')}</>)}
      {td.top?.length ? <div className="plist">{td.top.slice(0, 5).map((r: TesseraStanding) => <div key={r.wallet} className="prow"><span>{who(r.wallet)} · {t('added {u}', { u: usd(r.netUsd || 0) })}</span><small className="muted">{t('{n} buy(s)', { n: r.buys || 0 })}</small></div>)}</div> : <div className="fine">{t('No net buyer yet today. Every buy of ${s} counts toward the traders’ tile; a first buy that is still held at the close is a new tile.', { s: m.symbol })}</div>}
      <div className="fine">{t('Holders are paid by balance at the close (0.005%+ of the supply); one trader takes at most a quarter of the traders’ tile; a tile with nobody in it folds into the holders’. {n} wallet(s) have bought ${s} so far.', { n: num(f.seen, 0), s: m.symbol })}</div>
    </> : null}
    {mode === 'relay' ? <>
      {row(t('A relay counts from'), t('{n} legs', { n: d.relayMin || 2 }))}
      {row(t('Today'), <>{num(td.relays || 0, 0)} {t('relays')} · {num(td.runners || 0, 0)} {t('runners')} · {num(td.items || 0, 0)} {t('posts & comments')}</>)}
      {longest && longest.legs > 0 ? <div className="relay-live"><div className="relay-live-h"><span>🔁 {t('The longest relay today: {n} legs', { n: longest.legs })}</span><Link to={`/forum/p/${longest.postId}`}>{longest.title || t('the thread')} →</Link></div>{chain(longest.runners)}<div className="fine">{t('The baton is with {w}: reply to that comment as a holder who is not in the relay yet to add a leg.', { w: short(longest.runners[longest.runners.length - 1] || '') })}</div></div> : <div className="fine">{t('No relay yet today. Post with ${s} in Campfire and get a holder to reply: every reply by a holder who is not in the chain yet is a leg, and the longest relay pays the most.', { s: m.symbol })}</div>}
      <div className="fine">{t('Holdings weigh in at the close: a runner who does not hold 0.005%+ of the supply is skipped, the relay goes on around them. Each runner is paid by the longest relay they ran.')}</div>
    </> : null}
    {mode === 'pulse' ? <>
      {row(t('Streak cap'), t('{n} days', { n: d.pulseCap || 14 }))}
      {row(t('Pulsing today'), <>{num(td.pulsers || 0, 0)} {t('wallets')}</>)}
      <ForumSessionProvider><PulseMine m={m} f={f} /></ForumSessionProvider>
      {td.board?.length ? <div className="plist">{td.board.slice(0, 5).map((b: TesseraStanding) => <div key={b.wallet} className="prow"><span>{who(b.wallet)} · {t('{n} day streak', { n: b.streak || 0 })}{b.best && b.best > (b.streak || 0) ? <small className="muted"> · {t('best {n}', { n: b.best })}</small> : null}</span><small className={b.today ? 'good' : 'muted'}>{b.today ? t('pulsed today') : t('not yet today')}</small></div>)}</div> : <div className="fine">{t('No streak on the board yet: the first close writes it.')}</div>}
      <div className="fine">{t('The pot splits among the day’s pulsers by streak length (day {n} pays {n}× day one); only holders of 0.005%+ are paid. Weekends do not break a streak; a trading day without a pulse does.', { n: d.pulseCap || 14 })}</div>
    </> : null}
    {last ? <div className="floor-last"><div className="floor-last-h"><span>{t('Last close')} · {ago(last.at)}</span><b>{last.action === 'carried' ? t('carried · nobody to pay') : last.fallback ? t('{u} to every holder (silent closes)', { u: usd(last.paidUsd) }) : t('{u} to {n} wallet(s)', { u: usd(last.paidUsd), n: last.recipients })}</b></div>
      {mode === 'mosaic' && last.action !== 'carried' ? <div className="fine">{t('{h} holder(s) {hu} · {tr} trader(s) {tu} · {nw} newcomer(s) {nu}', { h: last.holders || 0, hu: usd(last.holdersUsd || 0), tr: last.traders || 0, tu: usd(last.tradersUsd || 0), nw: last.newcomers || 0, nu: usd(last.newUsd || 0) })}</div> : null}
      {mode === 'mosaic' && last.top?.length ? <div className="plist">{last.top.slice(0, 3).map(r => <div key={r.wallet} className="prow"><span>{who(r.wallet)} · {t('added {u}', { u: usd(r.netUsd || 0) })}</span><small>{usd(r.usd || 0)}</small></div>)}</div> : null}
      {mode === 'relay' && last.longest && 'runners' in last.longest ? <div className="fine">{t('{r} relay(s), {n} runner(s); the longest {l} legs:', { r: last.relays || 0, n: last.runners || 0, l: last.longest.legs })} {chain(last.longest.runners)}</div> : null}
      {mode === 'relay' && last.top?.length ? <div className="plist">{last.top.slice(0, 3).map(r => <div key={r.wallet} className="prow"><span>{who(r.wallet)} · {t('{n} legs', { n: r.legs || 0 })}</span><small>{usd(r.usd || 0)}</small></div>)}</div> : null}
      {mode === 'pulse' && last.top?.length ? <div className="plist">{last.top.slice(0, 3).map(r => <div key={r.wallet} className="prow"><span>{who(r.wallet)} · {t('{n} day streak', { n: r.streak || 0 })}</span><small>{usd(r.usd || 0)}</small></div>)}</div> : null}
    </div> : null}
    {f.silent > 0 ? <div className="fine">{t('{n} silent close(s) of {k}: after {k} the pot goes to every holder by balance.', { n: f.silent, k: f.silentCloses })}</div> : null}
    {row(t('Closes paid · total'), <>{num(f.closes, 0)} · {usd(f.paidUsd)}</>)}
  </div>
}
