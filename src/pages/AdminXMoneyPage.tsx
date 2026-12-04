// 💵 /admin/xmoney (ui.119): the payout desk. What is due, mark a send as sending / sent (with the receipt), a returned send, a write-off,
// the USDC moved to the exchange, and a handle's opt-out. Every write is a message signed by the admin (or operator) wallet, verified
// server-side, and stamped with who did it. The same ledger from a shell: npm run xmoney:queue.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type XMoneyAdmin, type XMoneyQueueItem } from '../lib/api'
import { Glyph } from '../components/redesign/Glyph'
import { config } from '../lib/config'
import { useDocumentTitle, usePoll, useToast } from '../lib/hooks'
import { t } from '../lib/i18n'
import { ago, usd } from '../lib/format'
import { copyText } from '../lib/clipboard'

const money = (n: number) => usd(n, { compact: false })
async function signOp(wallet: ReturnType<typeof useWallet>, op: string, owner: string, extra: Record<string, unknown>) {
  const message = `Ember · admin op · ${op} · - · ${owner} · ${Math.floor(Date.now() / 60000)}`
  const sig = await wallet.signMessage!(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58')
  return api.adminOp(op, { wallet: owner, signature: bs58.encode(sig), message, mint: '-', ...extra })
}

/** One due payout: the text to post, the amount to send, and the buttons that move it through the ledger. */
function DueRow({ q, owner, onDone }: { q: XMoneyQueueItem; owner: string; onDone: () => void }) {
  const wallet = useWallet(); const { push } = useToast(); const [receipt, setReceipt] = useState(''); const [busy, setBusy] = useState('')
  const run = async (op: string, extra: Record<string, unknown> = {}) => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    setBusy(op); try { const r = await signOp(wallet, op, owner, { id: q.id, ...extra }); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) onDone() } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') }
  }
  return <div className="add-quote" style={{ borderColor: q.status === 'sending' ? 'color-mix(in srgb, var(--gold) 55%, var(--line))' : undefined }}>
    <div className="hstack wrapx" style={{ gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
      <div><b style={{ fontSize: 18 }}>{money(q.usd)}</b> → <a href={`https://x.com/${q.handle}`} target="_blank" rel="noreferrer" className="handle">@{q.handle}</a> <span className="tag">{q.status === 'sending' ? t('sending') : t('due')}</span> <small className="muted">{t('milestone ${m} · queued {a}', { m: q.milestone, a: ago(q.createdAt) })}{q.coins?.length ? ` · ${q.coins.map(c => `$${c}`).join(', ')}` : ''}</small></div>
      <div className="hstack" style={{ gap: 6 }}>
        <a className="btn btn-ghost btn-sm" href={`https://x.com/messages`} target="_blank" rel="noreferrer">{t('Open X')} ↗</a>
        {q.status !== 'sending' ? <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => void run('xmoney-sending')}>{busy === 'xmoney-sending' ? t('Saving…') : t('Mark sending')}</button> : null}
      </div>
    </div>
    <div className="fine" style={{ marginTop: 8 }}>{t('Send {a} to @{h} in X Money (P2P), paste the receipt (the payment id, or the URL of the confirmation post), then mark it sent. Ember posts the notice below from @{s} when X posting is on.', { a: money(q.usd), h: q.handle, s: config.siteName })}</div>
    {q.notice ? <div className="hstack" style={{ gap: 8, alignItems: 'flex-start', marginTop: 8 }}><pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.45, background: 'var(--sur3)', padding: 10, borderRadius: 10, margin: 0, flex: 1 }}>{q.notice}</pre><button type="button" className="btn btn-ghost btn-sm" onClick={() => { void copyText(q.notice || ''); push({ kind: 'ok', text: t('Copied.') }) }}>{t('Copy')}</button></div> : null}
    <div className="hstack wrapx" style={{ gap: 8, alignItems: 'flex-end', marginTop: 10 }}>
      <label className="lbl" style={{ flex: 1, minWidth: 220 }}>{t('Receipt (X Money payment id or post URL)')}<input className="inp" value={receipt} onChange={e => setReceipt(e.target.value.trim())} placeholder="https://x.com/…/status/… " /></label>
      <button type="button" className="btn btn-cta" disabled={Boolean(busy) || !receipt} onClick={() => { if (window.confirm(t('Mark {a} to @{h} as sent? This books the payout and posts the public notice.', { a: money(q.usd), h: q.handle }))) void run('xmoney-sent', { receipt }) }}>{busy === 'xmoney-sent' ? t('Booking…') : `✅ ${t('Sent (sign)')}`}</button>
      <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => { const reason = window.prompt(t('Why is it written off? (the handle does not have X Money, asked us to stop, …)')); if (reason !== null) void run('xmoney-writeoff', { reason }) }}>{t('Write off')}</button>
    </div>
  </div>
}

/** What came back: a send the handle did not accept within the expiry. Goes back to the unpaid balance and out again at the next milestone. */
function SentRows({ rows, owner, onDone }: { rows: XMoneyQueueItem[]; owner: string; onDone: () => void }) {
  const wallet = useWallet(); const { push } = useToast(); const [busy, setBusy] = useState('')
  const back = async (q: XMoneyQueueItem) => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    const reason = window.prompt(t('The send came back? Reason (optional)'), t('not accepted within {d} days', { d: 14 })); if (reason === null) return
    setBusy(q.id); try { const r = await signOp(wallet, 'xmoney-returned', owner, { id: q.id, reason }); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) onDone() } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') }
  }
  if (!rows.length) return <div className="fine">{t('Nothing sent yet.')}</div>
  return <div className="tbl paidtbl receipts"><div className="tr th"><div className="cell">{t('When')}</div><div className="cell">{t('Handle')}</div><div className="cell">{t('Amount')}</div><div className="cell">{t('Receipt')}</div><div className="cell" /></div>
    {rows.map(q => <div key={q.id} className="tr">
      <div className="cell muted" data-l={t('When')}>{ago(q.sentAt || q.createdAt)}<small className="muted"> · {q.by || ''}</small></div>
      <div className="cell" data-l={t('Handle')}><a href={`https://x.com/${q.handle}`} target="_blank" rel="noreferrer" className="handle">@{q.handle}</a></div>
      <div className="cell" data-l={t('Amount')}><b>{money(q.sentUsd ?? q.usd)}</b></div>
      <div className="cell" data-l={t('Receipt')}>{q.receipt ? /^https?:\/\//.test(q.receipt) ? <a href={q.receipt} target="_blank" rel="noreferrer">{t('on X')} ↗</a> : <span className="mono" style={{ fontSize: 11 }}>{q.receipt}</span> : '-'}</div>
      <div className="cell"><button type="button" className="btn btn-ghost btn-sm" disabled={busy === q.id} onClick={() => void back(q)}>↩ {t('Returned')}</button></div>
    </div>)}
  </div>
}

/** The float: USDC reserved in the platform wallet for the handles, and what has been moved to the exchange so far. */
function Offramp({ d, owner, onDone }: { d: XMoneyAdmin; owner: string; onDone: () => void }) {
  const wallet = useWallet(); const { push } = useToast(); const [amt, setAmt] = useState(''); const [sig, setSig] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false)
  const record = async () => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    const usdN = Number(amt); if (!(usdN > 0)) { push({ kind: 'bad', text: t('Amount first.') }); return }
    setBusy(true); try { const r = await signOp(wallet, 'xmoney-offramp', owner, { usd: usdN, sig, note }); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) { setAmt(''); setSig(''); setNote(''); onDone() } } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy(false) }
  }
  return <div className="add-quote">
    <div className="th2"><span>🏦</span>{t('The float')}</div>
    <div className="stats4">
      <div className="stat"><small>{t('Due now')}</small><b>{money(d.dueUsd)}</b><small className="muted">{t('{n} payouts', { n: d.due.length })}</small></div>
      <div className="stat"><small>{t('USDC reserved in the platform wallet')}</small><b>{money(d.reservedUsd)}</b><small className="muted">{t('never spent by the keeper')}</small></div>
      <div className="stat"><small>{t('Moved to the exchange')}</small><b>{money(d.movedUsd)}</b><small className="muted">{t('recorded here')}</small></div>
      <div className="stat"><small>{t('Sent on X Money')}</small><b>{money(d.totals.paidUsd)}</b><small className="muted">{t('{n} sends', { n: d.totals.sends })}</small></div>
    </div>
    <div className="fine" style={{ marginTop: 8 }}>{t('The keeper swaps every X Money round to USDC and keeps it in the platform wallet, counted as owed (the keeper never spends it). Move it to the exchange in batches (npm run xmoney:offramp, or by hand), sell it for USD, withdraw to the bank behind the X Money account, and record the transfer here so the reserve stays right.')}</div>
    <div className="hstack wrapx" style={{ gap: 8, alignItems: 'flex-end', marginTop: 10 }}>
      <label className="lbl" style={{ width: 120 }}>{t('USDC moved')}<input className="inp" value={amt} onChange={e => setAmt(e.target.value)} inputMode="decimal" placeholder="100" /></label>
      <label className="lbl" style={{ flex: 1, minWidth: 200 }}>{t('Transaction')}<input className="inp" value={sig} onChange={e => setSig(e.target.value.trim())} placeholder={t('signature (optional)')} /></label>
      <label className="lbl" style={{ flex: 1, minWidth: 160 }}>{t('Note')}<input className="inp" value={note} onChange={e => setNote(e.target.value)} placeholder={t('Kraken, batch 3…')} /></label>
      <button type="button" className="btn btn-ink" disabled={busy} onClick={() => void record()}>{busy ? t('Saving…') : t('Record (sign)')}</button>
    </div>
    {d.offramp.length ? <div className="list" style={{ marginTop: 8 }}>{d.offramp.map((o, i) => <div key={i} className="row"><span className="muted">{ago(o.at)} · {o.by}</span><span>{o.note}{o.sig ? <> · <a href={`https://solscan.io/tx/${o.sig}`} target="_blank" rel="noreferrer">{o.sig.slice(0, 8)}… ↗</a></> : null}</span><b>{money(o.usd)}</b></div>)}</div> : null}
  </div>
}

function HandleOps({ owner, onDone }: { owner: string; onDone: () => void }) {
  const wallet = useWallet(); const { push } = useToast(); const [h, setH] = useState(''); const [busy, setBusy] = useState('')
  const run = async (op: string) => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    setBusy(op); try { const r = await signOp(wallet, op, owner, { handle: h.replace(/^@/, ''), reason: 'operator' }); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) onDone() } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') }
  }
  return <div className="add-quote">
    <div className="th2"><span>🚫</span>{t('A handle asks to stop')}</div>
    <div className="fine">{t('A handle can opt out itself at /xmoney with X sign-in. When one writes to you instead, do it here: from the next round its coins pay the treasury, and nothing already queued is sent. Opt in undoes it.')}</div>
    <div className="hstack wrapx" style={{ gap: 8, alignItems: 'flex-end', marginTop: 8 }}>
      <label className="lbl" style={{ width: 220 }}>{t('Handle')}<input className="inp" value={h} onChange={e => setH(e.target.value.trim())} placeholder="@handle" /></label>
      <button type="button" className="btn btn-ghost" disabled={Boolean(busy) || !h} onClick={() => void run('xmoney-optout')}>{busy === 'xmoney-optout' ? t('Saving…') : t('Opt out (sign)')}</button>
      <button type="button" className="btn btn-ghost" disabled={Boolean(busy) || !h} onClick={() => void run('xmoney-optin')}>{busy === 'xmoney-optin' ? t('Saving…') : t('Opt back in (sign)')}</button>
      <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => void run('xmoney-enqueue')} title={t('Queue every handle whose balance has reached its next milestone (the keeper does this after each round too)')}>{busy === 'xmoney-enqueue' ? t('Checking…') : t('Queue what is due')}</button>
    </div>
  </div>
}

export default function AdminXMoneyPage() {
  useDocumentTitle(`X Money desk · ${config.siteName}`)
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''
  const me = usePoll(() => api.adminMe(owner), 60_000, [owner], Boolean(owner))
  const data = usePoll(() => api.xmoneyAdmin(owner), 30_000, [owner], Boolean(owner))
  if (!owner) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="wallet" size={30} /><h3>{t('Connect your admin wallet')}</h3><p>{t('This page is for Ember admins and the operator only.')}</p></div></div>
  const d = data.data
  if (!d && (data.error || (me.data && !me.data.admin))) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="info" size={30} /><h3>{t('Admins only')}</h3><p>{data.error || t('This wallet is not on the admin list.')}</p></div></div>
  return <div className="wrap page redesigned-page">
    <div className="page-heading"><div><span className="eyebrow">{t('ADMIN')}</span><h1>💵 {t('X Money desk')}<span className="coral-dot">.</span></h1><p>{t('Every handle whose balance reached a milestone is here with the amount to send. Send it in X Money, paste the receipt, sign: the payout is booked and the notice goes out. Nothing is sent twice; a send that comes back goes back to the balance.')}</p></div><div className="hstack" style={{ gap: 8 }}><Link className="btn btn-ghost btn-sm" to="/xmoney">{t('Public board')}</Link><Link className="btn btn-ghost btn-sm" to="/admin/basket">🧺</Link><Link className="btn btn-ghost btn-sm" to="/admin/fomo">fomode👀</Link></div></div>
    {!d ? <div className="fine" style={{ marginTop: 16 }}>{t('Loading…')}</div> : <>
      <div className="section-h"><h2>{t('Due')} · {money(d.dueUsd)}</h2><span className="muted">{t('sender @{s} · {n} waiting', { s: d.sender, n: d.due.length })}</span></div>
      {d.due.length ? d.due.map(q => <DueRow key={q.id} q={q} owner={owner} onDone={data.refresh} />) : <div className="add-quote"><div className="fine">{t('Nothing is due. Balances grow with every round; the keeper queues a handle the moment it reaches its next milestone.')}</div></div>}
      <div className="section-h" style={{ marginTop: 26 }}><h2>{t('Sent')}</h2><span className="muted">{t('last 20 · mark one returned when X Money gives it back after {d} days', { d: d.expiryDays })}</span></div>
      <div className="add-quote" style={{ padding: 0, overflow: 'hidden' }}><SentRows rows={d.sent} owner={owner} onDone={data.refresh} /></div>
      {d.returned.length ? <><div className="section-h" style={{ marginTop: 26 }}><h2>{t('Returned')}</h2><span className="muted">{t('back in the balance, out again at the next milestone')}</span></div><div className="list">{d.returned.map(q => <div key={q.id} className="row"><span className="muted">{ago(q.returnedAt || q.createdAt)}</span><span>@{q.handle} · {q.returnReason || ''}</span><b>{money(q.usd)}</b></div>)}</div></> : null}
      <div className="section-h" style={{ marginTop: 26 }}><h2>{t('Float & handles')}</h2></div>
      <Offramp d={d} owner={owner} onDone={data.refresh} />
      <HandleOps owner={owner} onDone={data.refresh} />
      <div className="fine" style={{ marginTop: 16 }}>{t('From a shell: npm run xmoney:queue (list) · npm run xmoney:queue -- sent <id> --receipt <url> --go · returned <id> --go · writeoff <id> --reason … --go · npm run xmoney:offramp (dry) · npm run xmoney:worker -- --dry (the Playwright sender).')}</div>
    </>}
  </div>
}
