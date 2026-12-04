// 🧧 Red Packet and 🌑 Blackout: the two modules that pay holders through Solana Privacy Rings (solana/sealed.mjs on the server).
//
// A round sends SOL as PRIVATE transfers out of the coin's own vault in the Ring. On chain you can see the pot go in and which wallets were
// sent an envelope; what each envelope holds is encrypted until the round's seal period ends. This file is everything a visitor sees of it:
//   SealedConfig   the launch form's block (seal period, what is public and what is not)
//   SealedCard     the coin page: the Ring's size, the latest round as the chain sees it, the rounds, and the visitor's own seat
//   RingSeat       join the Ring, read the private balance, withdraw (the keys are derived in the tab and never leave it: lib/rings.ts)
//   MyEnvelopes    one wallet's envelopes with their amounts, after it signs a plain message
// An unsealed round is re-run in the visitor's own browser with the same code the keeper drew it with (solana/sealed-core.mjs).
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, MODE_META, type Market, type ModeInfo, type SealedEnvelope, type SealedMode, type SealedRound, type SealedRoundRow, type SealedView } from '../lib/api'
import { apiUrl, config } from '../lib/config'
import { copyText } from '../lib/clipboard'
import { locale, t } from '../lib/i18n'
import { ago, num, short, toRaw, usd, NONE } from '../lib/format'
import { useData, usePoll, useToast } from '../lib/hooks'
import { Countdown, Sheet } from './ui'
import { WalletButton } from '../solana/WalletButton'
import type { RingEndpoints, RingSession, RingStep } from '../lib/rings'

export const SEALED_COLOR: Record<SealedMode, string> = { redpacket: '#f0483e', blackout: '#818cf8' }
const SEAL_DAYS = [7, 30, 90]
const solText = (v?: number) => (v === undefined || !Number.isFinite(v) ? NONE : `${num(v, v >= 100 ? 1 : v >= 1 ? 3 : 4)} SOL`)
const dayText = (ts: number) => new Date(ts * 1000).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })
/** "hour", "4 hours", "90 minutes": what follows the word Every. */
const hoursOf = (min: number) => (min === 60 ? t('hour') : min % 60 === 0 ? t('{n} hours', { n: min / 60 }) : t('{n} minutes', { n: min }))
/** Time left until a round opens: days and hours while it is far off, a running clock on the last two days. */
function Until({ to }: { to: number }) { const left = to - Date.now() / 1000; return left > 172_800 ? <>{t('{d}d {h}h', { d: Math.floor(left / 86_400), h: Math.floor((left % 86_400) / 3600) })}</> : <Countdown to={to} zero={t('opening now')} /> }
const errText = (e: unknown) => { const m = String((e as Error)?.message || e || ''); return /user rejected|rejected the request|cancel/i.test(m) ? t('You cancelled in the wallet.') : t(m).slice(0, 320) }
const ringEndpoints = (): RingEndpoints => ({ rpcUrl: new URL(config.solanaRpcUrl, window.location.origin).toString(), gatewayUrl: new URL(apiUrl('/api/solana/rings/gw'), window.location.origin).toString(), network: 'mainnet' })

// ------------------------------------------------------------------------------------------------------------------- launch form
/** What the chain shows and what it does not, for both modules. Used on the launch form and on the How page. */
export function PublicPrivate({ mode }: { mode: SealedMode }) {
  return <div className="sl-two">
    <div><h5>{t('On chain, for anyone')}</h5><ul>
      <li>{t('The pot of every round, as it enters the coin\'s vault')}</li>
      <li>{t('Which wallets were sent an envelope')}</li>
      <li>{t('Any withdrawal a holder makes later, with its amount')}</li>
    </ul></div>
    <div><h5>{t('Sealed until the round opens')}</h5><ul>
      <li>{t('What each envelope holds')}</li>
      <li>{mode === 'blackout' ? t('Which of the 15 envelopes is the prize') : t('Who was lucky and who was not')}</li>
      <li>{t('A holder\'s private balance, always')}</li>
    </ul></div>
  </div>
}
export function SealedConfig({ mode, sealDays, onChange, info }: { mode: SealedMode; sealDays: number; onChange: (days: number) => void; info?: ModeInfo }) {
  const days = info?.sealDays?.length ? info.sealDays : SEAL_DAYS; const minSet = info?.minSet || 5
  return <div className="sl-cfg" data-sealed-config={mode} style={{ ['--sl' as string]: SEALED_COLOR[mode] }}>
    <h4>{MODE_META[mode].emoji} {t('How long does a round stay sealed?')}</h4>
    <p>{t('Every round is committed on chain before its luck exists. When the seal period ends, the round\'s secret is published and anyone can re-run it and check every envelope.')}</p>
    <div className="choice">{days.map(d => <button key={d} type="button" className={`chip ${sealDays === d ? 'on' : ''}`} aria-pressed={sealDays === d} onClick={() => onChange(d)}><b>{t('{d} days', { d })}</b><small>{d <= 7 ? t('proof comes fast') : d <= 30 ? t('balanced') : t('hidden the longest')}</small></button>)}</div>
    <PublicPrivate mode={mode} />
    <div className="fine">{mode === 'blackout'
      ? t('Every {h} one holder in the Ring takes {w}% of the pot and {d} others share the rest, in one private transaction. Drawn by √balance, so a small bag can win. Paid in SOL. Nothing goes to you.', { h: hoursOf(info?.intervalMin || 240), w: (info?.winnerBps || 8000) / 100, d: (info?.envelopes || 15) - 1 })
      : t('Every {h} up to {k} holders in the Ring each get an envelope: {f}% of the pot by √balance, {l}% by luck. Paid in SOL. Nothing goes to you.', { h: hoursOf(info?.intervalMin || 60), k: info?.maxEnvelopes || 45, f: 100 - (info?.luckBps || 7500) / 100, l: (info?.luckBps || 7500) / 100 })}</div>
    <div className="fine">{t('A private transfer can only reach a wallet that has joined the Ring (one small transaction, once, from the coin page). With fewer than {n} holders in the Ring a round is paid to every holder in public instead, so nothing ever waits.', { n: minSet })}</div>
  </div>
}

// ------------------------------------------------------------------------------------------------------------------- the visitor's seat
type Busy = '' | 'unlock' | 'join' | 'sync' | 'withdraw'
type Step = RingStep | 'unlock' | ''
const JOIN_STEPS: Array<[Step, string]> = [['unlock', 'Sign the key message in your wallet'], ['check', 'Checking the Ring\'s registry'], ['key', 'Sign the same message once more, to make sure the key can be derived again'], ['sign', 'Approve the transaction in your wallet'], ['send', 'Sending'], ['confirm', 'Waiting for the network']]
const WD_STEPS: Array<[Step, string]> = [['prove', 'Building the proof'], ['sign', 'Approve the transaction in your wallet'], ['send', 'Sending'], ['confirm', 'Waiting for the network']]
/** Lamports as a plain decimal SOL string for the amount box (no exponent, no float). */
const solInput = (l: bigint) => { const whole = l / 1_000_000_000n; const frac = (l % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, ''); return frac ? `${whole}.${frac}` : String(whole) }
function Steps({ list, at }: { list: Array<[Step, string]>; at: Step }) {
  const i = list.findIndex(([k]) => k === at)
  return <ul className="steps">{list.map(([k, label], n) => <li key={k} className={n < i ? 'done' : n === i ? 'now' : ''}>{t(label)}</li>)}</ul>
}
/**
 * The connected wallet's place in the Ring: join it, open the private balance, withdraw. One per page is enough; the unlocked keys live in
 * lib/rings.ts for as long as the tab is open, so a second copy of this component picks the same session up.
 */
export function RingSeat({ accent }: { accent?: string }) {
  const w = useWallet(); const { push } = useToast(); const owner = w.publicKey?.toBase58() || ''
  const status = usePoll(() => api.ringsStatus(), 120_000, [])
  const reg = usePoll(() => api.ringRegistered(owner), 60_000, [owner], Boolean(owner) && !config.demo)
  const demoMine = usePoll(() => api.sealedMine({ wallet: 'demo' }), 120_000, [], config.demo)
  const [session, setSession] = useState<RingSession | null>(null); const [busy, setBusy] = useState<Busy>(''); const [step, setStep] = useState<Step>(''); const [err, setErr] = useState(''); const [done, setDone] = useState<{ kind: 'join' | 'withdraw'; signature: string } | null>(null)
  const [cost, setCost] = useState<number | null>(null); const [mine, setMine] = useState<boolean | null>(null); const [amount, setAmount] = useState(''); const [v1, setV1] = useState(true); const [, force] = useState(0)
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  // a session opened elsewhere on the page (or before a route change) is picked up; a wallet change drops what is shown
  useEffect(() => { setSession(null); setErr(''); setDone(null); setMine(null); setAmount(''); if (!owner) return; let live = true; void import('../lib/rings').then(R => { if (!live) return; setSession(R.ringSessionOf(owner)); setV1(R.walletSignsV1(w)) }); return () => { live = false } }, [owner, w.wallet])
  const run = useCallback(async (kind: Busy, fn: (R: typeof import('../lib/rings')) => Promise<void>) => {
    setBusy(kind); setErr(''); setStep('')
    try { await fn(await import('../lib/rings')) } catch (e) { if (alive.current) setErr(errText(e)) } finally { if (alive.current) { setBusy(''); setStep('') } }
  }, [])
  const open = () => run('unlock', async R => { const s = await R.ringUnlock(w, ringEndpoints()); setSession(s); const rec = await R.ringRecord(s); setMine(rec.registered ? rec.mine : null); if (rec.registered && rec.mine) { await R.ringSync(s, w); force(n => n + 1) } })
  const join = () => run('join', async R => {
    setStep('unlock'); const s = session || await R.ringUnlock(w, ringEndpoints()); setSession(s)
    const out = await R.ringJoin(s, w, setStep); setDone({ kind: 'join', signature: out.signature }); setMine(true); push({ kind: 'ok', text: t('You are in the Ring. Envelopes can reach this wallet from the next round.') }); void api.ringRegistered(owner, true).catch(() => null).then(() => reg.refresh())
  })
  const sync = () => run('sync', async R => { if (!session) return; await R.ringSync(session, w); force(n => n + 1) })
  const withdraw = () => run('withdraw', async R => {
    if (!session) return; const out = await R.ringWithdraw(session, w, BigInt(toRaw(amount, 9)), setStep)
    setDone({ kind: 'withdraw', signature: out.signature }); setAmount(''); force(n => n + 1); push({ kind: 'ok', text: t('Withdrawn {v} to your wallet.', { v: solText(Number(out.lamports) / 1e9) }) })
  })
  useEffect(() => { if (!owner || config.demo || reg.data?.registered !== false || cost !== null) return; let live = true; void import('../lib/rings').then(R => R.ringJoinCost(ringEndpoints())).then(c => { if (live) setCost((c.rentLamports + c.feeLamports) / 1e9) }).catch(() => undefined); return () => { live = false } }, [owner, reg.data?.registered, cost])
  const style = accent ? { ['--sl' as string]: accent } : undefined
  // ---- demo: a sample holder, read-only
  if (config.demo) return <div className="sl-seat" style={style} data-ring-seat="demo">
    <h4>{t('Your seat in the Ring')}<span className="tag">{t('sample wallet')}</span></h4>
    <div className="bal"><b>{solText(demoMine.data?.sealedSol)}</b><span>{t('in {n} sealed envelopes', { n: demoMine.data?.envelopes.filter(e => e.status === 'sealed').length ?? 0 })}</span></div>
    <p>{t('This is the demo: a sample holder who has joined the Ring. On the live site this box joins the Ring with one transaction, then shows your private balance and lets you withdraw it.')}</p>
  </div>
  if (!owner) return <div className="sl-seat" style={style} data-ring-seat="idle">
    <h4>{t('Your seat in the Ring')}</h4>
    <p>{t('Envelopes can only be sent to wallets that have joined the Ring. Connect a wallet to see whether yours has, or to join.')}</p>
    <div className="acts"><WalletButton className="btn btn-ink btn-sm" /></div>
  </div>
  if (status.data && !status.data.enabled) return <div className="sl-seat" style={style} data-ring-seat="off">
    <h4>{t('Your seat in the Ring')}</h4><p>{t('Solana Privacy Rings are not switched on on this server yet. Sealed rounds start when they are; until then these coins pay every holder in public.')}</p>
  </div>
  const registered = Boolean(reg.data?.registered) || mine !== null; const lamports = session?.lamports ?? 0n; const noteAmounts = session?.noteAmounts || []
  const sorted = [...noteAmounts].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)); const maxOnce = sorted.slice(0, 40).reduce((s, a) => s + a, 0n); const left = Math.max(0, sorted.length - 40)
  const want = BigInt(toRaw(amount, 9)); const amtOk = want > 0n && want <= maxOnce
  return <div className="sl-seat" style={style} data-ring-seat={registered ? 'member' : 'guest'}>
    <h4>{t('Your seat in the Ring')}{registered ? <span className="tag hold">{t('joined')}</span> : reg.loading ? null : <span className="tag">{t('not joined')}</span>}</h4>
    {!registered ? <>
      <p>{t('Join once and every sealed coin on Ember can send this wallet an envelope. It is one ordinary transaction that writes your two public Ring keys to the Ring\'s registry{c}. The record is permanent.', { c: cost ? t(', about {v} SOL', { v: num(cost, 4) }) : '' })}</p>
      <div className="acts"><button type="button" className="btn btn-ink btn-sm" onClick={join} disabled={Boolean(busy) || !w.signMessage || !w.signTransaction}>{busy === 'join' ? <span className="spin" /> : null}{t('Join the Ring')}</button><small className="muted">{t('Two message signatures, one transaction')}</small></div>
      {!w.signMessage ? <div className="sl-msg">{t('This wallet cannot sign messages, so it cannot derive a Ring key.')}</div> : null}
      {v1 ? <div className="fine">{t('Taking SOL out later is a version 1 transaction. A hardware wallet may not sign those yet: check yours before you join with it.')}</div> : <div className="sl-msg">{t('This wallet does not list version 1 transactions, which taking SOL out of the Ring needs. You can join and receive envelopes with it; to withdraw you will need a wallet that signs them.')}</div>}
      {busy === 'join' ? <Steps list={JOIN_STEPS} at={step} /> : null}
    </> : mine === false ? <p>{t('This wallet already has a Ring record made with other keys (another app, or another way of deriving them). It can receive envelopes, but they open in the app that made the record, not here.')}</p>
    : !session || !session.syncedAt ? <>
      <p>{t('Envelopes arrive in your private balance. Opening it asks your wallet to sign up to two messages, never a transaction. One derives your keys: they stay in this tab and are forgotten when you close it. One shows this site the wallet is yours, so it fetches your balance for you.')}</p>
      <div className="acts"><button type="button" className="btn btn-ink btn-sm" onClick={open} disabled={Boolean(busy) || !w.signMessage}>{busy === 'unlock' ? <span className="spin" /> : null}{t('Open my private balance')}</button></div>
    </> : <>
      <div className="bal"><b>{solText(Number(lamports) / 1e9)}</b><span>{t('private, in {n} envelopes', { n: noteAmounts.length })} · {t('read {a} ago', { a: ago(session.syncedAt) })}</span></div>
      <div className="acts"><button type="button" className="btn btn-soft btn-sm" onClick={sync} disabled={Boolean(busy)}>{busy === 'sync' ? <span className="spin" /> : null}{t('Read again')}</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => { void import('../lib/rings').then(R => { R.ringLock(owner); setSession(null); setDone(null) }) }} disabled={Boolean(busy)}>{t('Lock')}</button></div>
      {lamports > 0n ? v1 ? <>
        <div className="sl-wd"><label className="inp"><input inputMode="decimal" placeholder="0.0" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 14))} aria-label={t('Amount of SOL to withdraw')} /><button type="button" onClick={() => setAmount(solInput(maxOnce))}>{t('Max')}</button></label><button type="button" className="btn btn-ink btn-sm" onClick={withdraw} disabled={Boolean(busy) || !amtOk}>{busy === 'withdraw' ? <span className="spin" /> : null}{t('Withdraw')}</button></div>
        <div className="fine">{t('A withdrawal is public: the amount and your wallet are on chain. Taking several envelopes out together, or later, says less about any one of them.')}{left > 0 ? ` ${t('One withdrawal opens 40 envelopes; {n} more stay for a second one.', { n: left })}` : ''}</div>
        {busy === 'withdraw' ? <Steps list={WD_STEPS} at={step} /> : null}
      </> : <div className="sl-msg">{t('This wallet does not list version 1 transactions, which is what Solana Privacy Rings use, so it cannot withdraw here yet. Your private balance stays where it is, with no deadline: open this page in a wallet that signs them and withdraw there.')}</div> : null}
    </>}
    {err ? <div className="sl-msg bad" role="alert" data-ring-error>{err}</div> : null}
    {done ? <div className="sl-msg ok">{done.kind === 'join' ? t('Joined the Ring.') : t('Withdrawal confirmed.')} <a href={config.explorer(done.signature)} target="_blank" rel="noreferrer">{t('See the transaction')}</a></div> : null}
  </div>
}

// ------------------------------------------------------------------------------------------------------------------- a round, opened
type LocalCheck = { ok: boolean; checks: Array<{ name: string; ok: boolean; detail: string }>; envelopes: Array<{ owner: string; lamports: bigint; winner?: boolean }>; memo: 'found' | 'missing' | 'unread' | 'skipped' }
/** Re-run an unsealed round in this tab with the keeper's own allocation code, then look for the commitment in the deposit transaction itself. */
async function verifyHere(r: SealedRound, sim: boolean): Promise<LocalCheck> {
  const core = await import('../../solana/sealed-core.mjs'); const out = core.verifyRound(r)
  let memo: LocalCheck['memo'] = 'skipped'
  if (!sim && r.deposit?.signature) {
    memo = 'unread'
    for (const version of [1, 0]) {
      try {
        const res = await fetch(new URL(config.solanaRpcUrl, window.location.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [r.deposit.signature, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: version }] }) })
        const body = await res.json() as { result?: { transaction?: [string, string] } | null }; const b64 = body.result?.transaction?.[0]; if (!b64) continue
        const tx = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); const want = core.memoOf({ mode: r.mode, round: r.round, commitment: r.commitment })
        let found = false; for (let i = 0; i + want.length <= tx.length && !found; i++) { let same = true; for (let k = 0; k < want.length; k++) if (tx[i + k] !== want[k]) { same = false; break } found = same }
        memo = found ? 'found' : 'missing'; break
      } catch { /* try the other version, then give the explorer link */ }
    }
  }
  return { ok: out.ok && memo !== 'missing', checks: out.checks, envelopes: out.envelopes, memo }
}
function RoundSheet({ id, n, sim, onClose }: { id: string; n: number; sim: boolean; onClose: () => void }) {
  const [r, setR] = useState<SealedRound | null>(null); const [err, setErr] = useState(''); const [check, setCheck] = useState<LocalCheck | null>(null); const [running, setRunning] = useState(false); const { push } = useToast()
  useEffect(() => { let live = true; setR(null); setCheck(null); setErr(''); api.sealedRound(id, n).then(x => { if (live) setR(x) }).catch(e => { if (live) setErr(String((e as Error)?.message || e)) }); return () => { live = false } }, [id, n])
  const run = () => { if (!r) return; setRunning(true); void verifyHere(r, sim).then(setCheck).catch(e => setErr(String((e as Error)?.message || e))).finally(() => setRunning(false)) }
  const copy = (v: string) => { void copyText(v).then(() => push({ kind: 'info', text: t('Copied') })).catch(() => undefined) }
  const hx = (v: string) => <button type="button" className="hx linkish" onClick={() => copy(v)} title={t('Copy')}>{v.slice(0, 10)}…{v.slice(-8)}</button>
  const alloc = check?.envelopes.length ? [...check.envelopes].sort((a, b) => (a.lamports < b.lamports ? 1 : a.lamports > b.lamports ? -1 : 0)) : null; const top = alloc?.[0]?.lamports || 1n
  return <Sheet open onClose={onClose} title={r ? `${MODE_META[r.mode].emoji} ${r.symbol} · ${t('round {n}', { n })}` : t('round {n}', { n })}>
    <div className="sl-sheet" style={{ ['--sl' as string]: SEALED_COLOR[r?.mode || 'redpacket'] }} data-sealed-round={n}>
      {err ? <div className="sl-msg bad">{err}</div> : null}
      {!r && !err ? <div style={{ padding: 30, textAlign: 'center' }}><span className="spin" style={{ display: 'inline-block' }} /></div> : null}
      {r ? <>
        <p className="lead">{r.status === 'unsealed'
          ? t('This round is open. Its secret is published below, so every envelope can be recomputed from the commitment that was written on chain before the round\'s luck existed.')
          : r.status === 'sealed' ? t('This round is sealed. The chain shows the pot and the {n} wallets that were sent an envelope, not what is inside. It opens for everyone on {d}.', { n: r.delivered, d: dayText(r.unsealAt) })
          : t('This round is going out now.')}</p>
        <div className="sl-kv">
          <div><span>{t('Pot')}</span><b>{solText(r.sol)} · {usd(r.usd)}</b></div>
          <div><span>{t('Envelopes delivered')}</span><b>{r.delivered || r.envelopes}{r.refused.length ? ` · ${t('{n} could not be delivered and stayed with the coin', { n: r.refused.length })}` : ''}</b></div>
          <div><span>{t('Holders in the snapshot')}</span><b>{r.snapshot.length}</b></div>
          <div><span>{t('Commitment')}</span><b>{hx(r.commitment)}</b></div>
          {r.deposit ? <div><span>{t('Deposit (carries the commitment)')}</span><b>{sim ? short(r.deposit.signature, 6) : <a href={config.explorer(r.deposit.signature)} target="_blank" rel="noreferrer">{short(r.deposit.signature, 6)} ↗</a>}</b></div> : null}
          {r.entropy ? <div><span>{t('Entropy block')}</span><b>{sim ? r.entropy.slot : <a href={`https://solscan.io/block/${r.entropy.slot}`} target="_blank" rel="noreferrer">{r.entropy.slot} ↗</a>} · {hx(r.entropy.blockhash)}</b></div> : null}
          {r.root ? <div><span>{t('Envelope root')}</span><b>{hx(r.root)}</b></div> : null}
          {r.transfers.length ? <div><span>{t('Private transfers')}</span><b>{r.transfers.map((x, i) => sim ? <span key={x.signature} style={{ color: 'inherit' }}>{i ? ' · ' : ''}{x.envelopes}</span> : <a key={x.signature} href={config.explorer(x.signature)} target="_blank" rel="noreferrer">{i ? ' · ' : ''}{x.envelopes} ↗</a>)}</b></div> : null}
          <div><span>{r.status === 'unsealed' ? t('Opened') : t('Opens')}</span><b>{r.status === 'unsealed' ? dayText(r.unsealedAt || r.unsealAt) : r.unsealAt ? <>{dayText(r.unsealAt)} · <Until to={r.unsealAt} /></> : NONE}</b></div>
          {r.secret ? <div><span>{t('Secret')}</span><b>{hx(r.secret)}</b></div> : null}
        </div>
        {r.status === 'unsealed' ? <>
          <button type="button" className="btn btn-ink btn-block" onClick={run} disabled={running}>{running ? <span className="spin" /> : null}{check ? t('Run it again') : t('Re-run this round in my browser')}</button>
          {!check ? <div className="fine">{t('Nothing is trusted from Ember for this check except the round\'s published file: the draw is recomputed in this tab, and the commitment is looked up in the deposit transaction.')}</div> : null}
          {check ? <>
            <div className={`sl-msg ${check.ok ? 'ok' : 'bad'}`} data-sealed-verdict={check.ok ? 'ok' : 'bad'}>{check.ok ? t('Every check passes: the {n} envelopes below are exactly what the on-chain commitment and the entropy block produce.', { n: check.envelopes.length }) : t('This round does NOT reproduce. Tell Ember, with the round number.')}</div>
            <ul className="sl-checks">{check.checks.map(c => <li key={c.name} className={c.ok ? 'ok' : 'bad'}><i>{c.ok ? '✓' : '✗'}</i><span>{t(c.name)}{c.detail && !c.ok ? <small>{c.detail}</small> : null}</span></li>)}
              {check.memo !== 'skipped' ? <li className={check.memo === 'found' ? 'ok' : check.memo === 'missing' ? 'bad' : ''}><i>{check.memo === 'found' ? '✓' : check.memo === 'missing' ? '✗' : '?'}</i><span>{check.memo === 'unread' ? t('the deposit transaction could not be read from here: open it on an explorer and look for the commitment in its data') : t('the commitment is in the deposit transaction on chain')}</span></li> : null}
              {r.entropy ? <li><i>?</i><span>{t('compare the entropy block\'s hash with any explorer: slot {s} must show {h}', { s: r.entropy.slot, h: `${r.entropy.blockhash.slice(0, 12)}…` })}</span></li> : null}
            </ul>
            {alloc ? <div className="sl-alloc">{alloc.slice(0, 15).map(e => <div key={e.owner} className={e.winner ? 'win' : ''}><span className="w">{short(e.owner, 4)}</span><span className="barx"><i style={{ width: `${Math.max(1.5, Number(e.lamports * 1000n / top) / 10)}%` }} /></span><b>{solText(Number(e.lamports) / 1e9)}{e.winner ? ` · ${t('the prize')}` : ''}</b></div>)}{alloc.length > 15 ? <div className="fine" style={{ display: 'block' }}>{t('and {n} smaller envelopes', { n: alloc.length - 15 })}</div> : null}</div> : null}
          </> : null}
        </> : r.status === 'sealed' ? <div className="fine">{t('A holder can already prove their own envelope to anyone they choose: Portfolio, My envelopes, copy the proof. It shows one envelope and nothing else.')}</div> : null}
      </> : null}
    </div>
  </Sheet>
}

// ------------------------------------------------------------------------------------------------------------------- coin page
function RoundRow({ r, onOpen }: { r: SealedRoundRow; onOpen: () => void }) {
  return <button type="button" className="sl-round" onClick={onOpen} data-sealed-row={r.round}>
    <span className="n">#{r.round}</span>
    <span className="d">{t('{n} envelopes', { n: r.envelopes })} · {solText(r.sol)}<small>{ago(r.at)} {t('ago')} · {t('{n} in the Ring', { n: r.members })}</small></span>
    <span className="s">{r.status === 'unsealed' ? <><b className="okmark">{t('Opened')} ✓</b>{t('verify it')}</> : r.status === 'sealed' ? <><b>{t('sealed')}</b><Until to={r.unsealAt} /></> : <b>{t('going out')}</b>}</span>
  </button>
}
/** The coin page card of a Red Packet or Blackout coin. */
export function SealedCard({ m }: { m: Market }) {
  const mode = m.mode as SealedMode; const poll = usePoll(() => api.sealed(m.pool, 6), 30_000, [m.pool]); const v: SealedView | null = poll.data; const sum = v || m.module?.sealed || null
  const [openRound, setOpenRound] = useState(0); const { economics } = useData(); const list = economics?.modes?.list?.[mode]
  const ring = sum?.ring || null; const minSet = sum?.minSet || 5; const last = v?.history[0]; const tiles = last ? Math.min(45, last.envelopes) : mode === 'blackout' ? 15 : 45
  const intervalMin = m.module?.intervalMin || (mode === 'blackout' ? 240 : 60); const short_ = ring ? ring.registered < minSet : false
  return <div className={`ticket sealed ${mode}`} data-sealed-card={mode}>
    <div className="th2"><span>{MODE_META[mode].emoji}</span>{MODE_META[mode].label}<small>{t('on Solana Privacy Rings')}</small>{v?.open ? <span className="tag live">{t('round {n} going out', { n: v.open.round })}</span> : sum && !sum.live ? <span className="tag">{t('waiting for the Ring')}</span> : short_ ? <span className="tag">{t('public rounds')}</span> : null}</div>
    <div className="tb">
      <p>{mode === 'blackout'
        ? t('Every {h}, 15 sealed envelopes of SOL leave this coin\'s vault in one private transaction. One holds {w}% of the pot. On chain all 15 look the same, so nobody can tell which holder won until the winner withdraws or the round opens after {d} days.', { h: hoursOf(intervalMin), w: (list?.winnerBps || 8000) / 100, d: m.sealDays || sum?.sealDays || 30 })
        : t('Every {h}, up to {k} holders in the Ring each get an envelope of SOL: part by √balance, most by luck. The chain shows who got one, not what is inside. Every round opens for everyone after {d} days.', { h: hoursOf(intervalMin), k: list?.maxEnvelopes || 45, d: m.sealDays || sum?.sealDays || 30 })}</p>
      <div className="sl-facts">
        <div><b>{sum ? num(sum.sol, sum.sol >= 100 ? 1 : 2) : NONE} <small>SOL</small></b><span>{t('sealed in {n} rounds', { n: sum?.rounds ?? 0 })}</span></div>
        <div><b>{sum ? num(sum.envelopes, 0) : NONE}</b><span>{t('envelopes sent')}</span></div>
        <div><b>{sum ? sum.unsealed : NONE}</b><span>{t('rounds opened and checkable')}</span></div>
      </div>
      <div className="sl-strip">
        <div className="cap"><span>{last ? <><b>{t('Round {n}', { n: last.round })}</b> {t('as the chain sees it')}</> : <b>{t('What a round looks like on chain')}</b>}</span><span>{last ? solText(last.sol) : null}</span></div>
        <div className="sl-env" aria-hidden="true">{Array.from({ length: tiles }, (_, i) => <i key={i} className={last ? '' : 'gone'} />)}</div>
        <div className="under">{last ? t('{n} envelopes went out {a} ago. Each one looks like every other; the amounts are encrypted.', { n: last.envelopes, a: ago(last.at) }) : t('The first round goes out once the pot is worth {v} and {n} holders have joined the Ring.', { v: usd(m.module?.minRoundUsd || 10, { compact: false }), n: minSet })}{last?.biggestSol && last.status === 'sealed' ? ` ${t('The largest holds {v}; nobody can see whose it is.', { v: solText(last.biggestSol) })}` : ''}</div>
      </div>
      <div className="sl-ring">
        {!ring ? <div className="fine" style={{ marginTop: 0 }}>{sum?.live === false ? t('Solana Privacy Rings are not switched on on this server yet: rounds are paid to every holder in public.') : t('Counting the holders who have joined the Ring…')}</div>
        : ring.registered < minSet ? <>
          <div className="top"><b>{t('{a} of {b} seats taken', { a: ring.registered, b: minSet })}</b><span className="muted">{t('{n} eligible holders', { n: ring.eligible })}</span></div>
          <div className="sl-seats" aria-hidden="true">{Array.from({ length: minSet }, (_, i) => <i key={i} className={i < ring.registered ? 'on' : ''} />)}</div>
          <div className="fine">{t('A sealed round needs {n} holders in the Ring, so no envelope can be guessed. {k} more and rounds go private; until then every round is paid to all holders in public.', { n: minSet, k: ring.needed })}</div>
        </> : <>
          <div className="top"><b>{t('{a} holders in the Ring', { a: num(ring.registered, 0) })}</b><span className="muted">{t('of {n} eligible', { n: num(ring.eligible, 0) })}</span></div>
          <div className="sl-meter"><i style={{ width: `${Math.max(3, Math.min(100, (ring.registered / Math.max(1, ring.eligible)) * 100))}%` }} /></div>
          <div className="fine">{t('Only holders who have joined the Ring can be sent an envelope. Joining takes one transaction, below.')}</div>
        </>}
      </div>
      <RingSeat />
      {v?.history.length ? <div className="sl-rounds"><h5><span>{t('Rounds')}</span><span>{sum?.publicRounds ? t('{n} paid in public', { n: sum.publicRounds }) : ''}</span></h5>{v.history.map(r => <RoundRow key={r.round} r={r} onOpen={() => setOpenRound(r.round)} />)}</div> : null}
      {v?.opened?.some(r => !v.history.some(h => h.round === r.round)) ? <div className="sl-rounds" style={{ marginTop: 10 }}><h5><span>{t('Already open: re-run them yourself')}</span><span>{t('{n} in all', { n: v.unsealed })}</span></h5>{v.opened.filter(r => !v.history.some(h => h.round === r.round)).map(r => <RoundRow key={r.round} r={r} onOpen={() => setOpenRound(r.round)} />)}</div> : null}
      {v?.lastPublic && (!last || v.lastPublic.at > last.at) ? <div className="sl-msg">{t('The last round was paid to every holder in public {a} ago: {r}.', { a: ago(v.lastPublic.at), r: v.lastPublic.reason })}</div> : null}
      {v?.open?.error ? <div className="sl-msg">{t('Round {n} is waiting: {e}. The keeper retries every few minutes; nothing is lost.', { n: v.open.round, e: v.open.error })}</div> : null}
      {v?.drains?.length ? <div className="sl-msg">{t('{v} SOL that could not be delivered was taken out of the vault in public {a} ago. It is still owed to this coin\'s holders.', { v: v.drains[0].sol.toFixed(4), a: ago(v.drains[0].at) })}{v.sim ? null : <> <a href={config.explorer(v.drains[0].signature)} target="_blank" rel="noreferrer" className="linkish">{t('See the transaction')}</a></>}</div> : null}
      <div className="fine">{t('Public: each round\'s pot, who was sent an envelope, and any withdrawal. Private: what an envelope holds, until the round opens.')} <Link to="/how#sealed" className="linkish">{t('How sealed rounds work')}</Link>{v?.vault && !v.sim ? <> · <a href={config.explorerAccount(v.vault)} target="_blank" rel="noreferrer" className="linkish">{t('the coin\'s vault')} ↗</a></> : null}</div>
    </div>
    {openRound ? <RoundSheet id={m.pool} n={openRound} sim={Boolean(v?.sim)} onClose={() => setOpenRound(0)} /> : null}
  </div>
}
// ------------------------------------------------------------------------------------------------------------------- portfolio
const mineMessage = (wallet: string, issued: number) => `Ember · open my sealed envelopes\nwallet: ${wallet}\nissued: ${issued}`
/** One wallet's envelopes across every sealed coin, with their amounts. The wallet signs a plain message first: a sealed amount is private. */
export function MyEnvelopes({ pools }: { pools?: string[] }) {
  const w = useWallet(); const { push } = useToast(); const owner = w.publicKey?.toBase58() || ''
  const [rows, setRows] = useState<SealedEnvelope[] | null>(null); const [total, setTotal] = useState({ sol: 0, sealed: 0 }); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [all, setAll] = useState(false)
  const take = (r: { envelopes: SealedEnvelope[]; sol: number; sealedSol: number }) => { setRows(r.envelopes); setTotal({ sol: r.sol, sealed: r.sealedSol }) }
  useEffect(() => { setRows(null); setErr(''); if (config.demo) void api.sealedMine({ wallet: 'demo', pools }).then(take).catch(() => undefined) }, [owner])
  const open = async () => {
    if (!w.signMessage || !owner) return; setBusy(true); setErr('')
    try { const message = mineMessage(owner, Math.floor(Date.now() / 1000)); const sig = await w.signMessage(new TextEncoder().encode(message)); const bs58 = (await import('bs58')).default; take(await api.sealedMine({ wallet: owner, message, signature: bs58.encode(sig), pools })) }
    catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const copyProof = (e: SealedEnvelope) => { void copyText(JSON.stringify({ proof: e.proof, root: e.root, symbol: e.symbol, mode: e.mode })).then(() => push({ kind: 'info', text: t('Proof copied. Anyone can check it against the round\'s root.') })).catch(() => undefined) }
  if (!config.demo && !owner) return null
  return <div className="card" style={{ padding: '16px 18px' }} data-my-envelopes>
    <div className="hstack" style={{ justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}><div><b style={{ fontSize: 15 }}>{t('My envelopes')}</b>{config.demo ? <span className="tag" style={{ marginLeft: 8 }}>{t('sample wallet')}</span> : null}<div className="muted" style={{ fontSize: 13 }}>{t('What Red Packet and Blackout coins sent this wallet. A sealed amount is shown to you alone.')}</div></div>
      {rows ? <div style={{ textAlign: 'right' }}><b style={{ font: '700 20px var(--disp)' }}>{solText(total.sol)}</b><div className="muted" style={{ fontSize: 12 }}>{t('{v} still sealed', { v: solText(total.sealed) })}</div></div> : null}</div>
    {!rows && !config.demo ? <div className="acts" style={{ marginTop: 12 }}><button type="button" className="btn btn-ink btn-sm" onClick={() => void open()} disabled={busy || !w.signMessage}>{busy ? <span className="spin" /> : null}{t('Show my envelopes')}</button> <small className="muted">{t('Signs one plain message. Nothing is sent on chain.')}</small></div> : null}
    {err ? <div className="sl-msg bad">{err}</div> : null}
    {rows && !rows.length ? <div className="fine">{t('No envelope yet. Hold a Red Packet or Blackout coin and join the Ring from its page.')}</div> : null}
    {rows?.length ? <div className="sl-mine" style={{ marginTop: 10 }}>{rows.slice(0, all ? 200 : 8).map(e => <div key={`${e.pool}-${e.round}`}>
      <span className="what"><Link to={`/t/${e.pool}`}>{MODE_META[e.mode].emoji} <b>{e.symbol}</b></Link> · {t('round {n}', { n: e.round })}{e.winner ? <b className="prize"> · {t('the prize')}</b> : null}<small>{ago(e.at)} {t('ago')} · {e.status === 'unsealed' ? t('open to everyone') : <>{t('sealed')} · <Until to={e.unsealAt} /></>}</small></span>
      <span className="amt">{solText(e.sol)}<small>{usd(e.usd)}</small></span>
      {e.proof ? <button type="button" className="btn btn-soft btn-sm" onClick={() => copyProof(e)} title={t('A proof of this one envelope: it shows nothing about any other')}>{t('Proof')}</button> : <span />}
    </div>)}</div> : null}
    {rows && rows.length > 8 && !all ? <button type="button" className="btn btn-soft btn-sm" style={{ marginTop: 10 }} onClick={() => setAll(true)}>{t('Show all {n}', { n: rows.length })}</button> : null}
  </div>
}
