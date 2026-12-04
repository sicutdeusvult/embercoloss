// 💵 X Money (ui.119, live rail ui.205): the creator names an X handle at launch; every round the module side is swapped to USDC and booked
// to that handle in dollars, net of Ember's cut (30%). At each milestone the keeper sends the balance ON-CHAIN, in USDC, to the wallet
// MoonPay's PayBox links to the handle's X account; the tx signature is the receipt. A handle not on PayBox keeps its money booked until
// it opts in ("Let people pay me"). The handle can opt out here entirely (then its fees go to the treasury).
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Market, type XMoneyView } from '../lib/api'
import { t } from '../lib/i18n'
import { ago, usd, NONE } from '../lib/format'
import { usePoll, useToast } from '../lib/hooks'
import { useX } from './X'
import { CHAINS } from '../lib/chain'

export const XMONEY_COLOR = '#7dd3fc'
const money = (n: number) => usd(n, { compact: false })
const xUrl = (h: string) => `https://x.com/${h}`
/** "$5 → $10" style progress towards the next milestone. Pure. */
export const milestoneLine = (v: { next: number; toNext: number; handleTotals: { paidUsd: number; unpaidUsd: number; queuedUsd: number } }) => v.toNext <= 0 ? t('milestone reached: ${n} is on its way', { n: v.next }) : t('{a} more to the ${n} milestone', { a: money(v.toNext), n: v.next })

/** The coin page card. */
export function XMoneyCard({ m }: { m: Market }) {
  const vw = usePoll(() => api.xmoneyCoin(m.mint), 30_000, [m.mint]); const v: XMoneyView | undefined = vw.data || (m.module?.xmoney as XMoneyView | undefined)
  if (!v || !v.handle) return null
  const ht = v.handleTotals; const paidPct = ht.netUsd > 0 ? Math.min(100, Math.round((ht.paidUsd / ht.netUsd) * 100)) : 0
  return <div className="ticket xmoney" data-xmoney-card style={{ borderColor: `color-mix(in srgb, ${XMONEY_COLOR} 45%, var(--line))` }}>
    <div className="th2"><span>💵</span>{t('X Money')} · <a href={v.url} target="_blank" rel="noreferrer" style={{ color: XMONEY_COLOR }}>@{v.handle}</a>{v.charity ? <span className="tag" style={{ color: 'var(--up)' }}>💚 {t('charity · Ember keeps {p}%', { p: Math.round((v.cutBpsCoin ?? 1000) / 100) })}</span> : null}{v.speed && v.speed !== 'standard' ? <span className="tag">⚡ {v.speed === 'fast' ? t('fast milestones') : t('whale milestones')}</span> : null}{v.optOut ? <span className="tag">{t('opted out')}</span> : v.due || v.open ? <span className="tag live">{v.open?.status === 'sending' ? t('sending') : t('payout due')}</span> : null}</div>
    <div className="tb">
      <p>{v.optOut ? t('@{h} asked not to be paid. Since then this coin\'s fees go to the platform treasury; the handle can opt back in at any time.', { h: v.handle }) : t('Every {n} minutes {s}\'s module side is swapped to USDC and booked to @{h} in dollars: {keep}% is theirs, Ember keeps {cut}%. At each milestone the keeper sends the balance on-chain, in USDC, straight to the wallet MoonPay\'s PayBox links to @{h}\'s X account; the transaction is the public receipt.', { n: 15, s: m.symbol, h: v.handle, keep: 100 - Math.round(v.cutBps / 100), cut: Math.round(v.cutBps / 100) })}</p>
      <div className="stats4" style={{ marginTop: 10 }}>
        <div className="stat"><small>{t('From this coin')}</small><b>{money(v.netUsd)}</b><small className="muted">{v.rounds ? t('{n} rounds · gross {g}', { n: v.rounds, g: money(v.grossUsd) }) : t('no round booked yet')}</small></div>
        <div className="stat"><small>{t('@{h} in total', { h: v.handle })}</small><b>{money(ht.netUsd)}</b><small className="muted">{ht.coins > 1 ? t('from {n} coins', { n: ht.coins }) : t('from this coin')}</small></div>
        <div className="stat"><small>{t('Sent on X Money')}</small><b>{money(ht.paidUsd)}</b><small className="muted">{ht.lastPaidAt ? ago(ht.lastPaidAt) : NONE}</small></div>
        <div className="stat"><small>{t('Waiting')}</small><b className={ht.unpaidUsd + ht.queuedUsd > 0 ? 'warm' : ''}>{money(ht.unpaidUsd + ht.queuedUsd)}</b><small className="muted">{v.optOut ? t('kept by the treasury') : milestoneLine(v)}</small></div>
      </div>
      {!v.optOut ? <div className="bar" style={{ marginTop: 10 }} title={t('{p}% of what @{h} earned has been sent', { p: paidPct, h: v.handle })}><i style={{ width: `${paidPct}%`, background: XMONEY_COLOR }} /></div> : null}
      {/* 💵 ui.236: the milestone rail - every stop on the handle's ladder, lit once passed */}
      {!v.optOut ? <div className="mrail" aria-hidden="true">{v.milestones.slice(0, 9).map(ms => { const got = ht.paidUsd + ht.queuedUsd + ht.unpaidUsd; const passed = ht.paidUsd >= ms; const nxt = ms === v.next; return <span key={ms} className={`stop ${passed ? 'hit' : ''} ${nxt ? 'next' : ''}`} title={passed ? t('${n} paid', { n: ms }) : nxt ? t('next: ${n} ({v} to go)', { n: ms, v: money(Math.max(0, ms - got)) }) : `$${ms}`}><i />${ms}</span>; })}</div> : null}
      {v.handles && v.handles.length > 1 ? <div className="list" style={{ marginTop: 8 }}>{v.handles.map(h2 => <div key={h2.handle} className="row"><span>@{h2.handle} · {h2.bps / 100}%</span><b>{money(h2.unpaidUsd)} {t('waiting')} <small className="muted">· {money(h2.paidUsd)} {t('paid')}</small></b></div>)}</div> : null}
      <div className="fine" style={{ marginTop: 8 }}>{t('Milestones: {ms}, then every $1,000. To claim, @{h} opens the PayBox app, connects their X account and turns on "Let people pay me" (off by default); until then every cent stays booked here and is sent the day they do. A handle whose PayBox wallet changes is held until the operator confirms it.', { ms: v.milestones.map(x => `$${x}`).join(', '), h: v.handle })}{v.wallet ? <> · {t('wallet')}: <span className="mono" style={{ fontSize: 11 }}>{v.wallet.slice(0, 4)}…{v.wallet.slice(-4)}</span></> : null} <Link to="/xmoney">{t('Every payout')}</Link> · <Link to="/xmoney#opt-out">{t('Opt out')}</Link></div>
      {v.receipts.length ? <div className="list" style={{ marginTop: 8 }}>{v.receipts.map(r => <div key={r.id} className="row"><span className="muted">{ago(r.at)}</span><b>{money(r.usd)}</b>{r.receipt ? /^https?:\/\//.test(r.receipt) ? <a href={r.receipt} target="_blank" rel="noreferrer">{t('receipt')} ↗</a> : r.rail === 'paybox' || r.receipt.length > 60 ? <a href={CHAINS.solana.explorerTx(r.receipt)} target="_blank" rel="noreferrer">{t('tx')} ↗</a> : <span className="mono" style={{ fontSize: 11 }}>{r.receipt}</span> : null}</div>)}</div> : null}
    </div>
  </div>
}

/** Opt-out / opt-in box: the handle signs in with X (Privy) and the server checks the identity; nobody else can turn a handle off. */
export function XMoneyOptOut() {
  const x = useX(); const { push } = useToast(); const [busy, setBusy] = useState(false); const [reason, setReason] = useState('')
  const mine = usePoll(() => api.xmoneyHandle(x.identity?.handle || ''), 30_000, [x.identity?.handle], Boolean(x.identity?.handle))
  const h = mine.data; const out = Boolean(h?.optOut)
  const flip = async (on: boolean) => { setBusy(true); try { const token = await x.token(); if (!token) throw new Error(t('Sign in with X first')); const r = await api.xmoneyOptOut(token, on, reason); push({ kind: 'ok', text: on ? t('@{h} opted out: from now on its fees go to the treasury.', { h: r.handle }) : t('@{h} opted back in.', { h: r.handle }) }); mine.refresh() } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy(false) } }
  return <div className="card" id="opt-out" style={{ padding: '16px 18px', marginTop: 18 }}>
    <div style={{ fontWeight: 800, marginBottom: 4 }}>🚫 {t('Do not want to be paid?')}</div>
    <p className="muted" style={{ fontSize: 13, margin: '0 0 10px' }}>{t('Anyone can name any handle when they launch a coin; the handle never has to do anything. If you would rather not receive money from coins you did not launch, sign in with X and opt out: every coin that names you sends its fees to the platform treasury instead, and nothing is sent to you. You can opt back in whenever you like.')}</p>
    {!x.enabled ? <div className="fine">{t('X sign-in is not configured on this site. Write to the operator to opt out.')}</div>
      : !x.identity ? <button type="button" className="btn btn-ink" onClick={x.login}>{t('Sign in with X to opt out')}</button>
      : <div className="hstack wrapx" style={{ gap: 10, alignItems: 'center' }}>
        <span>@{x.identity.handle} · {h ? out ? <b>{t('opted out {a}', { a: ago(h.optOut!.at) })}</b> : t('paid: {p} sent, {w} waiting', { p: money(h.paidUsd), w: money(h.unpaidUsd + h.queuedUsd) }) : t('no coin names this handle yet')}</span>
        {!out ? <input className="inp" style={{ maxWidth: 260 }} placeholder={t('reason (optional)')} value={reason} onChange={e => setReason(e.target.value.slice(0, 140))} /> : null}
        <button type="button" className={`btn ${out ? 'btn-ghost' : 'btn-ink'}`} disabled={busy} onClick={() => void flip(!out)}>{busy ? t('Saving…') : out ? t('Opt back in') : t('Opt out of X Money payouts')}</button>
      </div>}
  </div>
}

/** One handle's payouts, with receipts; used by the board and the handle page. */
export function PayoutRows({ rows }: { rows: Array<{ id: string; handle: string; usd: number; at?: number; sentAt?: number; createdAt?: number; status?: string; receipt?: string; rail?: string; coins?: string[] }> }) {
  if (!rows.length) return <div className="tr"><div className="cell muted" style={{ gridColumn: '1 / -1' }}>{t('Nothing sent yet. The first milestone is $5.')}</div></div>
  return <>{rows.map(r => <div key={r.id} className="tr">
    <div className="cell muted" data-l={t('When')}>{ago(r.at || r.sentAt || r.createdAt || 0)}</div>
    <div className="cell" data-l={t('Handle')}><a href={xUrl(r.handle)} target="_blank" rel="noreferrer" className="handle">@{r.handle}</a></div>
    <div className="cell" data-l={t('Amount')}><b>{money(r.usd)}</b>{r.status && r.status !== 'sent' ? <small className="muted"> · {r.status}</small> : null}</div>
    <div className="cell" data-l={t('From')}>{(r.coins || []).map(c => <span key={c} className="tag">${c}</span>)}</div>
    <div className="cell" data-l={t('Receipt')}>{r.receipt ? /^https?:\/\//.test(r.receipt) ? <a href={r.receipt} target="_blank" rel="noreferrer">{t('on X')} ↗</a> : r.rail === 'paybox' || r.receipt.length > 60 ? <a href={CHAINS.solana.explorerTx(r.receipt)} target="_blank" rel="noreferrer">{t('tx')} ↗</a> : <span className="mono" style={{ fontSize: 11 }}>{r.receipt}</span> : NONE}</div>
  </div>)}</>
}
