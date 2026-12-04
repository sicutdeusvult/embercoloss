import { useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type Market } from '../lib/api'
import { t } from '../lib/i18n'
import { usePoll, useToast } from '../lib/hooks'
import { signBase64, friendlyError } from '../solana/sign'
import { usd, NONE } from '../lib/format'

export interface DeepDepth { positions: number; liquidity: string; coinUi: number; quoteUi: number; valueUsd: number; sharePct: number; feesCoinUi: number; feesQuoteUi: number; locked: boolean }
export interface DeepView { graduated: boolean; emberPair?: boolean; emberZap?: boolean; platformPosition?: boolean; paysHolders?: boolean; lastError?: string; depthPct: number; depthTargetPct: number; zapBps: number; rewardDays: number; slot: { initialized: boolean; funder: string; platformIsCreator: boolean; poolCreator: string; active: boolean; endsAt: number; perMinuteUi: number; perMinuteUsd: number } | null; zappedUsd: number; zaps: number; rewardsUsd: number; lastRoundAt: number; pool?: { address: string; pinned?: boolean; liquidity: string; coinUi: number; quoteUi: number; valueUsd: number; quoteUsd: number } | null; platform?: DeepDepth | null; yours?: DeepDepth | null; wallet?: string }
const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`
const amt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : n >= 1 ? 2 : 4 })

export function DeepPoolCard({ m }: { m: Market }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const { push } = useToast(); const [busy, setBusy] = useState(false)
  const v = usePoll(() => api.deep(m.pool, owner), 20_000, [owner]).data as DeepView | undefined
  if (!v) return null
  const zapPct = v.zapBps / 100; const rewardPct = 100 - zapPct
  const activate = async () => { if (!owner || !wallet.signTransaction) return; setBusy(true); try { const prep = await api.deepInit(m.mint, { action: 'prepare', creator: owner }); if ((prep as { already?: boolean }).already) { push({ kind: 'ok', text: t('Rewards are already active.') }); return } const signed = await signBase64(wallet, (prep as { transaction: string }).transaction, false); await api.deepInit(m.mint, { action: 'submit', signedTransaction: signed }); push({ kind: 'ok', text: t('LP rewards activated. The keeper funds the stream from the next round.') }) } catch (e) { push({ kind: 'bad', text: friendlyError(e) }) } finally { setBusy(false) } }
  return <div className="ticket keep deep" style={{ borderColor: 'color-mix(in srgb, #38bdf8 50%, var(--line))' }}>
    <div className="th2"><span>🌊</span>{t('Deep Pool')} · <span style={{ color: '#38bdf8' }}>{t('your liquidity, funded by your fees')}</span></div>
    <div className="tb">
      {v.emberPair && !v.emberZap ? <div className="note" style={{ borderColor: 'color-mix(in srgb, var(--coral) 45%, var(--line))' }}>{t('$EMBER pair: the platform never sells $EMBER, so this coin\'s creator side is paid to holders in $EMBER every round instead of being zapped into the pool.')}</div> : null}
      {v.emberPair && v.emberZap ? <div className="note" style={{ borderColor: 'color-mix(in srgb, #38bdf8 45%, var(--line))' }}>{t('$EMBER pair: every zap buys {s} with $EMBER inside this pool only and locks both sides here forever. No $EMBER is sold on any other market.', { s: m.symbol })}</div> : null}
      {!v.emberPair && v.graduated && v.platformPosition === false ? <div className="note" style={{ borderColor: 'color-mix(in srgb, var(--coral) 45%, var(--line))' }}>{t('The platform holds no liquidity position on this pool yet, so there is nothing to zap into: the creator side pays holders in {q} every round until it does.', { q: m.quoteTicker })}</div> : null}
      {v.lastError && (!v.emberPair || v.emberZap) ? <div className="fine" style={{ color: 'var(--down)' }}>{t('Last round: {e}', { e: v.lastError })}</div> : null}
      {!v.graduated ? <>
        <div className="fine">{t('On the curve, the creator side pays holders every round. At graduation this coin gets its own DAMM v2 pool. From then on {z}% of every round is zapped in as permanent liquidity and {r}% funds a Meteora reward stream for anyone who adds liquidity next to it.', { z: zapPct, r: rewardPct })}</div>
        <div className="row"><span>{t('Status')}</span><b>{t('paying holders until graduation')}</b></div>
      </> : <>
        <div className="fine">{t('Every round: {z}% of the creator side is zapped into this coin\'s DAMM v2 pool as permanent, platform-owned liquidity (its fees flow to holders forever) and {r}% funds the pool\'s reward slot, streamed by Meteora to every liquidity provider over {d} days.', { z: zapPct, r: rewardPct, d: v.rewardDays })}</div>
        <div className="kpis3">
          <div><small className="muted">{t('Liquidity added by fees')}</small><div className="big">{usd(v.zappedUsd)}</div><small className="muted">{t('{n} zaps · {p}% of pool depth', { n: v.zaps, p: v.depthPct.toFixed(1) })}</small></div>
          <div><small className="muted">{t('LP reward stream')}</small><div className="big" style={{ color: '#38bdf8' }}>{v.slot?.active ? `${usd(v.slot.perMinuteUsd * 60 * 24, { compact: true })}/${t('day')}` : NONE}</div><small className="muted">{t('{u} funded so far', { u: usd(v.rewardsUsd) })}</small></div>
          <div><small className="muted">{t('Depth target')}</small><div className="big">{v.depthTargetPct}%</div><small className="muted">{t('then every round goes to rewards')}</small></div>
        </div>
        <div className="deepmeter"><i style={{ width: `${Math.min(100, v.depthPct / v.depthTargetPct * 100)}%` }} /></div>
        {v.slot && !v.slot.initialized ? <div className="note" style={{ borderColor: 'color-mix(in srgb, #38bdf8 45%, var(--line))' }}>
          {v.slot.platformIsCreator ? t('The reward slot is being initialised by the keeper.') : /^FhVo3m/.test(v.slot.poolCreator) ? t('This pool was created by Meteora\'s migrator, so the reward slot needs Meteora to open it. Until then every round goes to depth.') : owner === v.slot.poolCreator ? <>{t('One signature from you activates the LP reward stream (Meteora requires the pool creator to open the slot; Ember funds it every round after that).')} <button type="button" className="btn btn-cta" disabled={busy} onClick={activate} style={{ marginTop: 8 }}>{busy ? <span className="spin" /> : '🌊'} {t('Activate LP rewards')}</button></> : v.emberPair && !v.emberZap ? t('LP rewards start once the pool creator ({c}) activates the slot from this page. Until then the whole creator side pays holders in $EMBER.', { c: short(v.slot.poolCreator) }) : t('LP rewards start once the pool creator ({c}) activates the slot from this page. Until then the whole creator side is zapped as liquidity.', { c: short(v.slot.poolCreator) })}
        </div> : null}
        {v.slot?.initialized ? <div className="row"><span>{t('Reward stream')}</span><b>{v.slot.active ? t('streaming · ends in {d}d', { d: Math.max(0, Math.ceil((v.slot.endsAt - Date.now() / 1000) / 86400)) }) : t('funded on the next round')}</b></div> : null}
        {v.pool ? <div className="row"><span>{t('Pool liquidity')}</span><b>{usd(v.pool.valueUsd)} <small className="muted">· {amt(v.pool.coinUi)} {m.symbol} + {amt(v.pool.quoteUi)} {m.quoteTicker}</small></b></div> : null}
        {v.pool?.pinned ? <div className="fine">{t('This coin trades in more than one pool; the keeper deepens and claims from {p}, the one the market uses.', { p: short(v.pool.address) })}</div> : null}
        {v.pool && v.platform ? <div className="row"><span>{t('Platform-owned (from fees)')}</span><b>{v.platform.positions ? <>{usd(v.platform.valueUsd)} <small className="muted">· {v.platform.sharePct.toFixed(1)}%{v.platform.locked ? ` · ${t('locked forever')}` : ''}</small></> : NONE}</b></div> : null}
        {v.pool && owner ? (v.yours && v.yours.positions > 0 ? <div className="note" style={{ borderColor: 'color-mix(in srgb, #38bdf8 45%, var(--line))' }}>
          <div className="row"><span>{t('Your position')}</span><b>{usd(v.yours.valueUsd)} <small className="muted">· {v.yours.sharePct.toFixed(2)}% {t('of the pool')}</small></b></div>
          <div className="fine">{t('{a} {s} + {b} {q} across {n} position(s){l}. Unclaimed fees: {fq} {q} + {fs} {s}.', { a: amt(v.yours.coinUi), s: m.symbol, b: amt(v.yours.quoteUi), q: m.quoteTicker, n: v.yours.positions, l: v.yours.locked ? ` · ${t('locked')}` : '', fq: amt(v.yours.feesQuoteUi), fs: amt(v.yours.feesCoinUi) })} <a href={`https://app.meteora.ag/dammv2/${m.dammPool || ''}`} target="_blank" rel="noreferrer">{t('Manage on Meteora')} ↗</a></div>
        </div> : <div className="fine">{t('Your wallet ({w}) holds no liquidity in this pool yet.', { w: short(owner) })}</div>) : null}
        <div className="row"><span>{t('Add liquidity')}</span><b><a href={`https://app.meteora.ag/dammv2/${m.dammPool || ''}`} target="_blank" rel="noreferrer">Meteora ↗</a> · {t('earn the stream')}</b></div>
      </>}
    </div>
  </div>
}
