/* 🎴 Gacha (ui.160): the launch-studio picker (which Collector Crypt Pokemon machine the fees buy from, turbo or not) and the coin page card
   (the pot against one pack, the hourly draw, the cards pulled so far and who won them). Every card is a real graded slab, vaulted and
   tokenized on Solana by Collector Crypt; the winner finds it in Jupiter Gacha's Collection: keep it, sell it back within 3 days, ship it home. */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type GachaMachine, type GachaRound, type GachaSlot, type GachaView, type Market } from '../lib/api'
import { t } from '../lib/i18n'
import { usePoll } from '../lib/hooks'
import { ago, num, usd } from '../lib/format'
import { Countdown } from './ui'

const short = (a: string, n = 4) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : '')
const oddsLine = (m: GachaMachine) => ['epic', 'rare', 'uncommon', 'common'].filter(k => m.odds?.[k] !== undefined).map(k => `${k} ${(Number(m.odds[k]) * 100).toFixed(k === 'epic' ? 1 : 0)}%`).join(' · ')
const stockOf = (m: GachaMachine) => Object.values(m.stock || {}).reduce((a, b) => a + Number(b || 0), 0)

/** Launch studio: pick the machine. Prices, odds, EV and buyback are Collector Crypt's own numbers, refreshed every few minutes.
 *  ui.173: every Collector Crypt line (Pokémon, Dragon Ball, Watches, One Piece, Sport, Riftbound…), grouped by category, and "the roll" (mix): every open machine, the round's blockhash picks the packs. */
export function GachaPicker({ value, turbo, onChange }: { value: string; turbo: boolean; onChange: (p: { gachaPack?: string; gachaTurbo?: boolean }) => void }) {
  const r = usePoll(() => api.gachaMachines(), 120_000).data; const list = r?.machines || []; const cats = (r?.categories || []).filter(c => c.open > 0); const [cat, setCat] = useState('') /* ui.174: one chip per line (every Sport machine under Sport), lines with nothing open are left out */
  const shown = cat ? list.filter(m => (m.categoryLabel || m.category || m.code.split('_')[0]) === cat) : list; const isMix = value === 'mix'
  return <div className="card" style={{ padding: '14px 16px', marginTop: 10 }}>
    <div style={{ fontWeight: 800, marginBottom: 4 }}>🎴 {t('Which machine do the fees play?')}</div>
    <div className="fine" style={{ marginBottom: 8 }}>{t('Every {m} minutes, as many packs as the pot affords (up to {n}) are opened, one drawn holder per pack. The pack price is the round floor: a $250 machine waits for $250 of fees.', { m: r?.intervalMin || 20, n: r?.maxPacks || 10 })}</div>
    {r?.error ? <div className="err">{r.error}</div> : null}
    {!list.length && !r?.error ? <div className="fine">{t('Loading the machines from Collector Crypt…')}</div> : null}
    {list.length ? <div className="choice wrapx" style={{ marginBottom: 8 }}><button type="button" className={`chip ${isMix ? 'on' : ''}`} onClick={() => onChange({ gachaPack: 'mix' })} title={t('every open machine, every category')}><b>🎲 {t('The roll')}</b><small>{t('every machine, every category: the round\'s blockhash rolls which packs the pot buys, cheap ones often, big ones too; a pot that covers the priciest machine buys one of those (a whale round)')}</small></button></div> : null}
    {cats.length > 1 ? <div className="choice wrapx" style={{ marginBottom: 8, gap: 6 }}><button type="button" className={`chip ${!cat ? 'on' : ''}`} style={{ padding: '6px 12px', flex: '0 0 auto' }} onClick={() => setCat('')}><b style={{ fontSize: 13 }}>{t('All')} · {list.length}</b></button>{cats.map(c => <button key={c.label} type="button" className={`chip ${cat === c.label ? 'on' : ''}`} style={{ padding: '6px 12px', flex: '0 0 auto' }} onClick={() => setCat(c.label)}><b style={{ fontSize: 13 }}>{c.label} · {c.open}</b></button>)}</div> : null}
    <div className="choice wrapx">{shown.map(m => <button key={m.code} type="button" className={`chip ${value === m.code ? 'on' : ''}`} disabled={m.open === false} onClick={() => onChange({ gachaPack: m.code })} title={m.open === false ? t('closed on Collector Crypt right now') : oddsLine(m)} style={m.open === false ? { opacity: 0.5 } : undefined}><b>{m.shortName || m.name} · {usd(m.price, { compact: false })}</b><small>{!cat && m.categoryLabel ? `${m.categoryLabel} · ` : ''}{m.ev ? t('EV {v}', { v: usd(m.ev, { compact: false }) }) : ''}{m.instantBuyback ? ` · ${t('buyback {p}%', { p: m.instantBuyback })}` : ''}{stockOf(m) ? ` · ${num(stockOf(m), 0)} ${t('in stock')}` : ''}</small></button>)}</div>
    {isMix ? <div className="fine" style={{ marginTop: 8 }}>{t('The roll: pack by pack, among the machines the remaining pot affords, one is picked with weight 1/sqrt(price), seeded by the round\'s finalized blockhash (replayable). The floor is one of the cheapest open packs.')}</div> : (() => { const m = list.find(x => x.code === value); return m ? <div className="fine" style={{ marginTop: 8 }}>{m.name}{m.categoryLabel ? ` (${m.categoryLabel})` : ''}: {oddsLine(m)}. {t('The odds are per rarity tier, fixed by Collector Crypt; most pulls fall under the pack price, the instant buyback ({p}% of the insured value, 3 days) is the floor.', { p: m.instantBuyback || 85 })}</div> : null })()}
    <label className="admin-hide" style={{ marginTop: 10 }}><input type="checkbox" checked={turbo} onChange={e => onChange({ gachaTurbo: e.target.checked })} /><span><b>{t('Turbo: sell Commons back on the spot')}</b><small>{t('A Common pull is sold back to Collector Crypt at once and the USDC returns to the pot, so only Uncommon and better reach the winners. Off: every pull goes to its winner, Commons included.')}</small></span></label>
    {!r?.live && list.length ? <div className="note" style={{ marginTop: 8 }}>{t('This server has not switched Gacha purchases on yet (SOLANA_GACHA_LIVE). Rounds run dry and say what they would buy until it is.')}</div> : null}
  </div>
}

const rarityClass = (c: { rarity?: string }) => String(c.rarity || '').toLowerCase() || 'common'
/** ui.165: one emoji per rarity, the same the server puts in the feed and the keeper log. */
export const RARITY_EMOJI: Record<string, string> = { legendary: '🌟', epic: '👑', rare: '💎', uncommon: '✨', common: '🎴' }
export const rarityEmoji = (r?: string) => RARITY_EMOJI[String(r || '').toLowerCase()] || '🎴'
export const JUP_GACHA_COLLECTION = 'https://jup.ag/gacha/collection'
const ccCard = (nft?: string) => (nft ? `https://collectorcrypt.com/assets/solana/${nft}` : '')
const solscanNft = (nft?: string) => (nft ? `https://solscan.io/token/${nft}` : '')
const solscanTx = (sig?: string) => (sig ? `https://solscan.io/tx/${sig}` : '')
const solscanAccount = (w?: string) => (w ? `https://solscan.io/account/${w}` : '')
const cardTitle = (c: { name?: string; nft?: string }) => (c.name || '').replace(/^\d{4}\s*/, '') || short(c.nft || '', 6)

/** One pack of one round: who was drawn, what they got, and every transaction behind it. */
function SlotRow({ s, round }: { s: GachaSlot; round: GachaRound }) {
  const c = s.card; const L = s.links || { wallet: solscanAccount(s.wallet), buy: solscanTx(s.buySig), sent: solscanTx(c?.sendSig), card: ccCard(c?.nft), nft: solscanNft(c?.nft) }
  const state = s.status === 'card' ? '' : s.status === 'pending' ? t('paid, reveal pending') : s.status === 'refunded' ? t('unopened past the deadline, refunded to the pot') : s.status === 'dropped' ? t('no reveal and no refund; dropped') : t('not bought')
  return <div className={`gslot ${s.status === 'card' ? rarityClass(c || {}) : s.status.replace(' ', '-')}`}>
    <span className="gem" title={c ? c.rarity : s.status}>{s.emoji || (c ? rarityEmoji(c.rarity) : '·')}</span>
    <div className="gbody">
      <div className="gtop"><span className="gwho"><Link to={`/w/${s.wallet}`} className="mono" title={s.wallet}>{short(s.wallet, 4)}</Link>{L.wallet ? <a href={L.wallet} target="_blank" rel="noreferrer" title={t('this wallet on Solscan')}>↗</a> : null}{s.tickets ? <small className="muted">{t('{n} tickets', { n: num(Number(s.tickets), 0) })}</small> : null}</span>
        <span className="glinks">{L.buy ? <a href={L.buy} target="_blank" rel="noreferrer" title={t('the pack purchase, signed by Ember')}>{t('buy')} ↗</a> : null}{L.sent ? <a href={L.sent} target="_blank" rel="noreferrer" title={t('Collector Crypt sending the card to the winner')}>{t('sent')} ↗</a> : null}{L.card ? <a href={L.card} target="_blank" rel="noreferrer" title={t('the slab on Collector Crypt: grade, certificate, vault, owner')}>{t('card')} ↗</a> : null}{L.nft ? <a href={L.nft} target="_blank" rel="noreferrer" title={t('the NFT on Solscan')}>NFT ↗</a> : null}</span></div>
      <div className="gwhat">{c && (!c.name || !c.nft || !c.rarity) ? <><b>{c.rarity ? `${c.rarity} · ` : ''}{cardTitle(c) || t('card')}</b><span className="muted"> · ⏳ {t('details follow: re-read from Collector Crypt on the next keeper visit')}</span>{c.insuredValue ? <span className="muted"> · {t('insured')} {usd(c.insuredValue)}</span> : null}</> : c ? <><b className={`rar ${rarityClass(c)}`}>{c.rarity || '?'}</b> <b>{cardTitle(c)}</b>{c.grade ? <span className="muted"> · {c.gradingCompany || ''} {c.grade}</span> : null}{c.certId ? <span className="muted"> · #{c.certId}</span> : null}{c.insuredValue ? <span className="muted"> · {t('insured')} {usd(c.insuredValue)}</span> : null}{c.turboBuyback ? <span className="muted"> · ♻️ {t('sold back')} {usd(c.turboBuyback / 1e6)}</span> : null}{c.resolvedLate ? <span className="muted"> · {t('revealed late')}</span> : null}</> : <><b>{state}</b>{s.error ? <span className="muted mono" style={{ fontSize: 11 }}> · {s.error.slice(0, 90)}</span> : null}{s.status === 'pending' ? <span className="muted"> · {t('{v} paid, the card follows on the next visit', { v: usd(round.price, { compact: false }) })}</span> : null}</>}</div>
    </div>
  </div>
}
/** ui.165: the rounds, newest first, pack by pack. */
function Rounds({ v }: { v: GachaView }) {
  const [showAll, setShowAll] = useState(false); const all = v.rounds || []; const rounds = showAll ? all : all.slice(0, 3)
  if (!all.length) return null
  return <div className="gacha-rounds">
    <div className="row" style={{ marginTop: 12, paddingBottom: 0 }}><span>🎲 {t('Rounds')} <small className="muted">· {t('who was drawn, what they got, every transaction')}</small></span><b>{all.length > 3 ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAll(x => !x)}>{showAll ? t('fewer') : t('all {n}', { n: all.length })}</button> : null}</b></div>
    {rounds.map(r => <div key={r.round} className="ground">
      <div className="grh"><b>🎲 {t('Round')} #{r.round}</b><small className="muted"> · {t('{t} ago', { t: ago(r.at) })} · {r.packs} × {r.machine || r.packType} ({usd(r.price, { compact: false })}){(r.planned || r.wanted) > r.packs ? ` · ${t('{n} of {m} bought', { n: r.packs, m: r.planned || r.wanted })}${r.trimmed ? ` (${r.trimmed})` : ''}` : ''}{r.mix && r.carriedUsd ? ` · ${t('{v} carried', { v: usd(r.carriedUsd, { compact: false }) })}` : ''}{r.whaleRound ? ` · 🐋 ${t('whale round')}` : ''}{r.participants ? ` · ${num(r.participants, 0)} ${t('holders')} · ${num(Number(r.totalTickets || 0), 0)} ${t('tickets')}` : r.backfilled ? ` · ${t('ran before the round list existed: the draw details were not kept')}` : ''}{r.turbo ? ' · turbo' : ''}</small>
        <span className="glinks">{r.links?.swap || r.swapSig ? <a href={r.links?.swap || solscanTx(r.swapSig)} target="_blank" rel="noreferrer" title={t('the pot swapped to USDC for the packs')}>{t('swap')} ↗</a> : null}{r.seed ? <span className="mono muted" title={`seed ${r.seed} · blockhash ${r.blockhash}`}>{t('seed')} {String(r.seed || '').slice(0, 8)}…</span> : null}</span></div>
      {r.slots.map((s, i) => <SlotRow key={`${r.round}-${i}`} s={s} round={r} />)}
    </div>)}
    <div className="fine" style={{ marginTop: 6 }}>{t('Each card is a Solana NFT sent by Collector Crypt straight to the drawn wallet; "card" opens its page (grade, certificate, vault, owner), "NFT" the mint on Solscan. The winner sees it in')} <a href={v.links?.collection || JUP_GACHA_COLLECTION} target="_blank" rel="noreferrer">jup.ag/gacha → Collection ↗</a> {t('with that wallet connected (Jupiter has no per-wallet page). Every draw is replayable: seed = sha256(blockhash · pool · round).')}</div>
  </div>
}
/** The coin page card. */
export function GachaCard({ m }: { m: Market }) {
  const v = usePoll(() => api.gachaView(m.pool), 20_000, [m.pool]).data as (GachaView & { pool: string }) | undefined
  const [showAll, setShowAll] = useState(false)
  if (!v) return null
  const cards = showAll ? v.cards : v.cards.slice(0, 8); const nextAt = (m.module?.nextRunAt || 0)
  const pct = v.price > 0 ? Math.min(100, Math.floor((v.potUsd / v.price) * 100)) : 0
  return <div className="ticket gacha">
    <div className="th2"><span>🎴</span>{t('Gacha')} <small className="muted">· {t('Jupiter Gacha · Collector Crypt')}</small><span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>{v.mix ? t('the roll · every machine') : v.packType}{v.turbo ? ' · turbo' : ''}</span></div>
    <div className="tb">
      <p>{v.mix ? t('Every {m} minutes the pot rolls across every open Collector Crypt machine, Pokémon, Dragon Ball, Watches, One Piece, Sport and Riftbound: the round\'s finalized blockhash seeds the roll, cheaper packs come up more often, and when the pot covers the priciest machine the whole round goes on one of those packs. One holder drawn per pack (tickets ⌊√balance⌋+1, same seed, published). The card lands in the winner\'s wallet: a real graded slab or a vaulted watch, from Collector Crypt.', { m: v.intervalMin }) : t('Every {m} minutes the pot opens as many {p} packs as it affords, one holder drawn per pack (tickets ⌊√balance⌋+1, seed a finalized blockhash, published). The card lands in the winner\'s wallet: a real graded slab, vaulted by Collector Crypt. Keep it, sell it back within 3 days at the pack\'s buyback rate, or ship it home from Jupiter Gacha.', { m: v.intervalMin, p: usd(v.price, { compact: false }) })}</p>
      {v.packsAffordable < 1 ? <div className="floorwait"><div className="cdbig"><span className="cdn">{pct}%</span><small>{t('of one pack ({v})', { v: usd(v.price, { compact: false }) })}</small></div><div className="fine">{t('The next round opens a pack the moment the pot is worth {v}; up to {n} packs every {m} minutes.', { v: usd(v.price, { compact: false }), n: v.maxPacks, m: v.intervalMin })}</div></div>
        : <div className={`cdbig ${nextAt && nextAt - Date.now() / 1000 < 60 ? 'soon' : ''}`}><span className="cdn"><Countdown to={nextAt} /></span><small>{v.walletHold ? t('until the next try · {n} pack(s) booked · fund on hold', { n: v.packsAffordable }) : t('until the next draw · {n} pack(s) ready', { n: v.packsAffordable })}</small></div>}
      {v.walletHold ? <div className="fine" style={{ marginTop: 8, color: 'var(--coral, #E76F51)' }}>⏸ {t('The pack fund is on hold: the platform wallet holds {w} of USDC against {o} owed across every pot, so only this coin\'s fresh fees can buy right now. Rounds resume on their own once the wallet is topped up or the books are reconciled.', { w: usd(v.walletHold.walletUsd), o: usd(v.walletHold.othersUsd) })}</div> : null}
      <div className="row" style={{ marginTop: 10 }}><span>{t('Pot')}</span><b>{usd(v.potUsd)}{v.usdcUsd > 0 ? <small className="muted"> · {t('{v} already in USDC', { v: usd(v.usdcUsd) })}</small> : null}</b></div>
      <div className="row"><span>{t('Packs opened')}</span><b>{v.packsOpened} <small className="muted">· {t('{v} spent', { v: usd(v.spentUsd) })}{Object.keys(v.byRarity || {}).length ? ` · ${Object.entries(v.byRarity).sort((a, b) => Number(b[1]) - Number(a[1])).map(([k, n]) => `${n} ${k}`).join(' · ')}` : ''}</small></b></div>
      {(v.buybackUsd || 0) > 0 || (v.insuredDeliveredUsd || 0) > 0 ? <div className="row"><span>{t('Net cost · holders got')}</span><b>{usd(v.netSpentUsd || 0)} <small className="muted">· {t('{b} sold back', { b: usd(v.buybackUsd || 0) })}</small> · <span className={(v.pnlUsd || 0) >= 0 ? 'up' : 'down'}>{usd(v.insuredDeliveredUsd || 0)} {t('insured')} ({(v.pnlUsd || 0) >= 0 ? '+' : ''}{usd(v.pnlUsd || 0)})</span></b></div> : null} {/* ui.179: the real cost after sold-back Commons, against the insured value that reached holders */}
      {v.pending ? <div className="row"><span>{t('Reveals pending')}</span><b>{v.pending} <small className="muted">· {t('paid, opened on the next visit')}</small></b></div> : null}
      {v.lastDraw ? <div className="fine">{t('Last draw')} #{v.lastDraw.round} · {v.lastDraw.packs} {t('packs')} · {num(v.lastDraw.participants, 0)} {t('holders')} · {t('seed')} <span className="mono">{String(v.lastDraw.seed).slice(0, 12)}…</span> · {t('blockhash')} <span className="mono">{short(v.lastDraw.blockhash, 5)}</span></div> : null}
      {!v.live ? <div className="note" style={{ marginTop: 8 }}>{t('Purchases are not switched on for this coin\'s server yet (SOLANA_GACHA_LIVE). The pot accumulates; rounds say what they would buy.')}</div> : null}
      {v.lastError ? <div className="note" style={{ marginTop: 8 }}>⚠️ <span className="mono" style={{ fontSize: 12 }}>{v.lastError}</span></div> : null}
      {cards.length ? <>
        <div className="row" style={{ marginTop: 10, paddingBottom: 0 }}><span>{t('Pulled so far')}</span><b>{v.cards.length > 8 ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAll(s => !s)}>{showAll ? t('fewer') : t('all {n}', { n: v.cards.length })}</button> : null}</b></div>
        <div className="gacha-cards">{cards.map(c => <a key={`${c.nft}-${c.at}`} className="gacha-card" href={ccCard(c.nft) || undefined} target="_blank" rel="noreferrer" title={c.name ? `${rarityEmoji(c.rarity)} ${c.name} → ${c.winner}` : c.nft}>
          <div className="art">{c.image ? <img src={c.imageThumb || c.image} alt="" loading="lazy" decoding="async" onError={e => { const el = e.currentTarget; if (el.src !== c.image) el.src = c.image; }} /> : <div className="slab"><div className="lbl"><b>{c.gradingCompany || 'PSA'}</b><span>{c.grade || t('graded')}</span>{c.certId ? <small>{c.certId}</small> : null}</div><div className="face"><span>{(c.name || '?').replace(/^\d{4}\s*/, '').slice(0, 40)}</span></div></div>}</div>
          <div className="cb"><span className={`rar ${rarityClass(c)}`}>{rarityEmoji(c.rarity)} {c.rarity || '?'}{c.turboBuyback ? ` · ${t('sold back')}` : ''}</span><b>{c.name || short(c.nft, 6)}</b><span className="muted">{c.grade ? `${c.gradingCompany || ''} ${c.grade}`.trim() : ''}{c.insuredValue ? ` · ${usd(c.insuredValue)}` : ''}</span><span className="muted">🎲 #{c.round} → {short(c.winner, 4)} · {t('{t} ago', { t: ago(c.at) })}</span></div>
        </a>)}</div>
      </> : <div className="fine" style={{ marginTop: 8 }}>{t('No pack opened yet. The first draw runs the hour the pot reaches one pack.')}</div>}
      <Rounds v={v} />
      <div className="fine" style={{ marginTop: 8 }}>{t('Won a card? Open jup.ag/gacha with the winning wallet: it is in your Collection with its grade, certificate number and vault. Pack odds are Collector Crypt\'s and most pulls are worth less than the pack; the buyback is a floor, not a profit.')}</div>
    </div>
  </div>
}
