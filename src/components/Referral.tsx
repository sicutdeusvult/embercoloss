import { useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type Market } from '../lib/api'
import { t } from '../lib/i18n'
import { ago, short, usd } from '../lib/format'
import { usePoll, useToast, useData } from '../lib/hooks'
import { refFor, shareLink } from '../lib/referral'

/** Share & earn: on-chain referral (Meteora pays the referrer 4% of the trading tax per buy) + leaderboard. Curve coins only. */
export function ReferralCard({ m }: { m: Market }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const { push } = useToast(); const [copied, setCopied] = useState(false)
  const lb = usePoll(() => api.referrals(m.pool), 30_000, [m.pool]).data; const mine = refFor(m.pool, owner); const { economics } = useData()
  if (m.graduated) return null
  const link = owner ? shareLink(m.mint, owner) : ''; const taxPct = (m.feeBps || 200) / 100; const perTrade = (taxPct * 0.04).toFixed(3)
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); push({ kind: 'ok', text: t('Link copied') }); setTimeout(() => setCopied(false), 1500) } catch { push({ kind: 'bad', text: t('Copy failed') }) } }
  return <div className="ticket referral"><div className="th2"><span>📣</span>{t('Share & earn')}<small className="muted" style={{ marginLeft: 'auto', fontWeight: 500 }}>{t('on-chain, per trade')}</small></div>
    <div className="tb">
      <p style={{ margin: '0 0 8px', fontSize: 13.5 }}>{t('Every buy through your link pays you {p}% of that trade (4% of the {tax}% tax) straight to your wallet in {q}, by the Meteora program, the moment the trade lands. No claiming, no keeper.', { p: perTrade, tax: taxPct, q: m.quoteTicker })}</p>
      {owner ? <div className="reflink"><code className="mono" title={link}>{link.replace(location.origin, '')}</code><button type="button" className="btn btn-ink btn-sm" onClick={copy}>{copied ? '✓' : t('Copy link')}</button></div> : <div className="fine">{t('Connect a wallet to get your link.')}</div>}
      {mine ? <div className="fine" style={{ marginTop: 6 }}>{t('You arrived via {w}. Their link is credited on your buys here.', { w: short(mine) })}</div> : null}
      {lb?.refs.length ? <div className="paylist" style={{ marginTop: 10 }}>{lb.refs.slice(0, 8).map((r, i) => <div key={r.wallet}><span className="mono">{i + 1}. {short(r.wallet)}<span className="muted"> · {r.trades} {t('buys')} · {r.buyers} {t('wallets')} · {ago(r.lastAt)} {t('ago')}</span></span><b>{usd(r.volumeUsd)} <small className="muted">{t('≈ {v} earned', { v: usd(r.earnedUsd) })}</small></b></div>)}</div> : <div className="fine" style={{ marginTop: 8 }}>{t('No referred buys yet. Be the first link.')}</div>}
      {economics?.cashback?.enabled ? <div className="fine" style={{ marginTop: 8 }}>💸 {t('No link? The same {p}% comes back to the buyer as cashback: a trade with no referrer carries the buyer\'s own account, and the program pays it. Nobody trades on Ember without the 4%.', { p: perTrade })}</div> : null}
      <div className="fine" style={{ marginTop: 8 }}>{t('Referral rewards run while the coin is on its curve; after graduation trades route through Jupiter.')}</div>
    </div></div>
}
