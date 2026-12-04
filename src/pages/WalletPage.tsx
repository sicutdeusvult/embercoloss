import { useEffect, useState } from 'react'
import { rarityEmoji, JUP_GACHA_COLLECTION } from '../components/Gacha'
import { t } from '../lib/i18n'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Addr, Avatar, Countdown, Empty, Icon, ModeTag, Skel } from '../components/ui'
import { api, MODE_META, type WalletReport } from '../lib/api'
import { config } from '../lib/config'
import { ago, num, short, usd } from '../lib/format'
import { useDocumentTitle, usePoll } from '../lib/hooks'

const isAddr = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim())
const KIND_LABEL: Record<string, string> = { lp: '🌾 LP reward', airdrop: '🎓 Graduation airdrop', finisher: "🏁 Finisher's bag", holders: '🪙 Holder reward', lotto: '🎟️ SuperLotto win', jackpot: '🎰 Daily Jackpot', bounty: '🏆 Top buyer bounty', payout: '👤 Creator share', gacha: '🎴 Gacha card' }

/** Paste-any-wallet lookup: every payout this wallet ever received from Ember coins, grouped by coin, plus what it holds now. */
export default function WalletPage() {
  const { wallet = '' } = useParams(); const nav = useNavigate(); const [input, setInput] = useState(wallet)
  useEffect(() => { setInput(wallet) }, [wallet])
  useDocumentTitle(wallet ? `Payouts for ${short(wallet)} · ${config.siteName}` : `Check a wallet · ${config.siteName}`)
  const r = usePoll(() => api.wallet(wallet), 30_000, [wallet], isAddr(wallet))
  const d: WalletReport | null = r.data
  const go = () => { const v = input.trim(); if (isAddr(v)) nav(`/w/${v}`) }
  return <div className="wrap page">
    <section className="hero" style={{ paddingBottom: 8 }}>
      <span className="tag live" style={{ display: 'inline-flex', marginBottom: 12 }}>{t('Ledger lookup · no wallet connection needed')}</span>
      <h1>{t('Did I get paid?')}</h1>
      <p>{t('Paste any Solana address. You\'ll see every holder reward, lotto win, jackpot, bounty and creator share it received from Ember coins: which coin paid it, in what token, with the transaction. Plus what it holds right now.')}</p>
      <div className="wlookup"><div className="pairsearch" style={{ margin: 0, flex: 1 }}>{Icon.search()}<input placeholder={t('Paste a wallet address…')} value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') go() }} spellCheck={false} autoFocus={!wallet} /></div><button type="button" className="btn btn-cta" disabled={!isAddr(input)} onClick={go}>{t('Check')}</button></div>
    </section>
    {!wallet ? null : !isAddr(wallet) ? <div className="err">{t('That doesn\'t look like a Solana address.')}</div> : <>
      <div className="stats-strip" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <div className="stat"><div className="k">{t('Received · all time')}</div><div className="v">{d ? usd(d.totalUsd) : <Skel w={90} h={24} />}</div></div>
        <div className="stat"><div className="k">{t('Payouts')}</div><div className="v">{d ? num(d.count, 0) : <Skel w={40} h={24} />}</div></div>
        <div className="stat"><div className="k">{t('Paid by')}</div><div className="v">{d ? t(d.byCoin.length === 1 ? '{n} coin' : '{n} coins', { n: d.byCoin.length }) : <Skel w={70} h={24} />}</div></div>
        <div className="stat"><div className="k">{t('Wallet')}</div><div className="v" style={{ fontSize: 14, marginTop: 6 }}><Addr value={wallet} href={config.explorerAccount(wallet)} n={5} /></div></div>
      </div>
      {r.error && !d ? <div className="err">{r.error}</div> : null}
      {d && !d.count && !d.holdings.length ? <Empty title={t('Nothing yet for this wallet')} body="No Ember payouts recorded and no Ember coins held. Payouts appear here the moment the keeper sends them." action={<Link to="/markets" className="btn btn-ink">{t('Browse coins')}</Link>} /> : null}
      {d?.byCoin.length ? <><div className="section-h"><h2>{t('Which coins paid you')}</h2><span className="muted">{t('grouped by coin · in the token you actually received')}</span></div>
        <div className="vault-grid">{d.byCoin.map(c => <Link key={c.pool} to={c.route || '#'} className="vcard link"><Avatar name={c.symbol} image={c.image} size={44} /><div className="vmain"><div className="vsym">{c.symbol}<small>{Object.entries(c.kinds).map(([k, n]) => `${n}× ${t(KIND_LABEL[k] || k).replace(/^\S+\s/, '')}`).join(' · ')}</small></div><div className="vamt">{c.amount > 0 ? `${num(c.amount, 4)} ${c.quoteTicker}` : ''}{c.solAmount ? `${c.amount > 0 ? ' + ' : ''}${num(c.solAmount, 4)} SOL` : ''} <span className="muted">· {t('last {t} ago', { t: ago(c.lastAt) })}</span></div></div><div className="vusd"><b>{usd(c.usd)}</b><small>{t(c.count === 1 ? '{n} payout' : '{n} payouts', { n: c.count })}</small></div></Link>)}</div></> : null}
      {d?.holdings.length ? <><div className="section-h" style={{ marginTop: 26 }}><h2>{t('Holding now')}</h2><span className="muted">{t('Ember coins in this wallet and when they pay next')}</span></div>
        <div className="vault-grid">{d.holdings.map(h => <Link key={h.pool} to={h.route} className="vcard link"><Avatar name={h.symbol} image={h.image} size={44} /><div className="vmain"><div className="vsym">{h.symbol}<small><ModeTag mode={h.mode} small /></small></div><div className="vamt">{num(h.amount, 0)} · {(h.share * 100).toFixed(3)}% {t('of supply')}</div></div><div className="vusd"><b>{usd(h.usd)}</b><small>{MODE_META[h.mode].verb.toLowerCase()} <Countdown to={h.nextRunAt} prefix={t('in') ? t('in') + ' ' : ''} suffix={t('in-suffix')} zero={t('now…')} /></small></div></Link>)}</div></> : null}
      {d?.payouts.length ? <><div className="section-h" style={{ marginTop: 26 }}><h2>{t('Every payout')}</h2><span className="muted">{t('newest first · each row is a transaction')}</span></div>
        <div className="tbl pay2"><div className="tr th"><div>{t('Coin')}</div><div>{t('When')}</div><div>{t('Amount')}</div><div>{t('Tx')}</div></div>
          {d.payouts.map((p, i) => <div key={i} className="tr"><div className="tk"><Avatar name={p.symbol || '?'} image={p.image} size={36} /><div style={{ minWidth: 0 }}><div className="nm" style={{ fontSize: 15 }}>{p.symbol}<small>{t(KIND_LABEL[p.kind] || p.kind)}{p.round ? ` #${p.round}` : ''}{p.kind === 'gacha' && p.note ? <> · {rarityEmoji(p.rarity)} {p.note.replace(/^\w+\s\d{4}\s*/, '').slice(0, 40)}</> : null}</small></div></div></div><div className="cell" data-l={t('When')}>{ago(p.at)} {t('ago')}</div><div className="cell" data-l={t('Amount')}><b>{p.kind === 'gacha' ? t('1 card') : `${num(p.mine ?? p.amount, 4)} ${p.unit === 'sol' ? 'SOL' : p.unit === 'base' ? p.symbol : p.quoteTicker}`}</b><div className="sm">{p.kind === 'gacha' ? t('insured {v}', { v: usd(p.usd) }) : usd(p.usd)}</div></div><div className="cell" data-l={t('Tx')}>{p.kind === 'gacha' && p.nft ? <><a href={`https://collectorcrypt.com/assets/solana/${p.nft}`} target="_blank" rel="noreferrer" style={{ color: 'var(--coral)', fontWeight: 600 }}>{t('card ↗')}</a>{p.signature ? <> · <a href={config.explorer(p.signature)} target="_blank" rel="noreferrer" style={{ color: 'var(--coral)', fontWeight: 600 }}>{t('Solscan ↗')}</a></> : null}</> : p.signature ? <a href={config.explorer(p.signature)} target="_blank" rel="noreferrer" style={{ color: 'var(--coral)', fontWeight: 600 }}>{t('Solscan ↗')}</a> : <span className="muted">{t('kept in place')}</span>}</div></div>)}</div></> : null}
      {d?.payouts.some(p => p.kind === 'gacha') ? <p className="fine">🎴 {t('The Gacha cards above are NFTs sent to this wallet by Collector Crypt. See them at')} <a href={JUP_GACHA_COLLECTION} target="_blank" rel="noreferrer">jup.ag/gacha → Collection ↗</a> {t('with this wallet connected; "card" opens the slab on Collector Crypt (grade, certificate, vault, owner).')}</p> : null}
      {d ? <p className="fine">{t("USD as recorded at payout time (older rows: today's price) · data from Ember's payout ledger, updated as the keeper pays · {t} ago", { t: ago(d.at) })}</p> : null}
    </>}
  </div>
}
