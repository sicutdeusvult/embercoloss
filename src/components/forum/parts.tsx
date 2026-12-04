// 🔥 Campfire building blocks: avatars, the $EMBER tier tag, author lines, vote buttons, the rich body (links, $cashtags, e/boards),
// the token card a $cashtag unfolds into, polls, the emoji picker.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { t } from '../../lib/i18n'
import { useData, useModalBehaviour } from '../../lib/hooks'
import { ago, price, usd } from '../../lib/format'
import { hue, initials, isDark } from '../../lib/visuals'
import { Avatar, ModeTag, PairTag, QuoteAvatar, Spark, pairShown } from '../ui'
import { EMOJIS, TIER_EMOJI, TIER_LABEL, fmtEmber, tokenize, type ForumAuthor, type ForumPoll } from '../../lib/forum'

const until = (ts: number) => { const s = Math.max(0, ts - Math.floor(Date.now() / 1000)); return s < 3600 ? `${Math.max(1, Math.floor(s / 60))}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d` }
export const shortWallet = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`
export const authorName = (a: { wallet: string; name?: string }) => a.name || shortWallet(a.wallet)
export function UserAvatar({ wallet, name, avatar, size = 36 }: { wallet: string; name?: string; avatar?: string; size?: number }) {
  const [broken, setBroken] = useState(false); useEffect(() => { setBroken(false) }, [avatar]); const bg = hue(wallet)
  const fallback = (() => { const s = (name || '').trim(); const a = initials(s || wallet); return a !== '?' ? a : [...s][0] || '?' })() /* a Chinese name keeps its first character */
  return <span className="cf-av" style={{ width: size, height: size, background: bg, color: isDark(bg) ? '#fff' : '#1a1208', fontSize: Math.round(size / 2.6) }} aria-hidden="true">{avatar && !broken ? <img src={avatar} alt="" loading="lazy" onError={() => setBroken(true)} /> : fallback}</span>
}
/** The $EMBER tag a profile wears: the coin's mark, the tier's emoji and how much they hold. */
export function TierTag({ tier, ember, small, showLabel }: { tier: string; ember: number; small?: boolean; showLabel?: boolean }) {
  return <span className={`tag pair cf-tier cf-tier-${tier}${small ? ' sm' : ''}`} title={`${t(TIER_LABEL[tier] || tier)} · ${Math.round(ember).toLocaleString('en-US')} $EMBER`}><img src="/brand/ember-32.png" alt="" width={small ? 12 : 14} height={small ? 12 : 14} />{showLabel ? <b>{t(TIER_LABEL[tier] || tier)}</b> : <span>{TIER_EMOJI[tier] || '✨'}</span>}<span>{fmtEmber(ember)} $EMBER</span></span>
}
export function RoleBadge({ role }: { role?: string }) { if (!role) return null; return <span className={`cf-role cf-role-${role}`}>{role === 'admin' ? t('Ember team') : role === 'mod' ? t('mod') : t('board mod')}</span> }
export function AuthorLine({ author, at, editedAt, board, children }: { author: ForumAuthor; at: number; editedAt?: number; board?: string; children?: ReactNode }) {
  return <div className="cf-author"><Link to={`/forum/u/${author.wallet}`} className="cf-author-id"><UserAvatar wallet={author.wallet} name={author.name} avatar={author.avatar} size={22} /><b>{authorName(author)}</b></Link><TierTag tier={author.tier} ember={author.ember} small /><RoleBadge role={author.role} />{board ? <Link to={`/forum/e/${board}`} className="cf-board-link">e/{board}</Link> : null}<span className="cf-time" title={new Date(at * 1000).toLocaleString()}>{ago(at)}{editedAt ? ` · ${t('edited')}` : ''}</span>{children}</div>
}
export function VoteBox({ score, myVote, onVote, disabled, row }: { score: number; myVote: number; onVote: (dir: number) => void; disabled?: boolean; row?: boolean }) {
  return <div className={`cf-vote${row ? ' row' : ''}`}><button type="button" className={myVote > 0 ? 'on' : ''} disabled={disabled} onClick={() => onVote(myVote > 0 ? 0 : 1)} aria-label={t('Fan the flame')} title={t('Fan the flame')}>🔥</button><b className={score > 0 ? 'up' : score < 0 ? 'down' : ''}>{score}</b><button type="button" className={myVote < 0 ? 'on' : ''} disabled={disabled} onClick={() => onVote(myVote < 0 ? 0 : -1)} aria-label={t('Douse it')} title={t('Douse it')}>💧</button></div>
}
/** Where a $cashtag points: an Ember coin (by symbol, the featured or biggest one when several share it) or a pair token from the registry. */
export function useCashtag(symbol: string) {
  const { markets, quotes } = useData(); const s = (symbol || '').toUpperCase()
  return useMemo(() => { if (!s) return null; const coins = markets.filter(m => m.symbol.toUpperCase() === s).sort((a, b) => Number(b.featured) - Number(a.featured) || (b.marketCapUsd || 0) - (a.marketCapUsd || 0)); if (coins[0]) return { kind: 'coin' as const, market: coins[0] }; const q = quotes.find(x => x.ticker.toUpperCase() === s && x.enabled !== false); if (q) return { kind: 'pair' as const, quote: q }; return null }, [s, markets, quotes])
}
export function CashtagChip({ symbol }: { symbol: string }) {
  const hit = useCashtag(symbol); if (!hit) return <span className="cf-cashtag plain">${symbol}</span>
  if (hit.kind === 'coin') return <Link to={hit.market.route} className="cf-cashtag"><Avatar name={hit.market.symbol} image={hit.market.image} size={14} />${hit.market.symbol}</Link>
  return <span className="cf-cashtag"><QuoteAvatar ticker={hit.quote.ticker} icon={hit.quote.icon} override={hit.quote.iconOverride} size={14} />${hit.quote.ticker}</span>
}
/** The card a post's first $cashtag unfolds into: the coin's identity, price, 24 h move and sparkline, straight from the market list the whole site polls. */
export function TokenCard({ symbol }: { symbol: string }) {
  const hit = useCashtag(symbol); if (!hit) return null
  if (hit.kind === 'pair') { const q = hit.quote; return <div className="cf-token pair"><QuoteAvatar ticker={q.ticker} icon={q.icon} override={q.iconOverride} size={40} /><div className="cf-token-id"><b>${q.ticker}</b><span>{q.name} · {t('pair token')}</span></div><div className="cf-token-price"><b>{q.usdPrice ? price(q.usdPrice) : '-'}</b><span>{q.kind === 'stock' ? t('tokenized stock') : q.kind === 'meme' ? t('meme') : t('crypto')}</span></div><Link to="/pairs" className="btn btn-ghost btn-sm">{t('Pair with it')}</Link></div> }
  const m = hit.market; const ch = m.change24h ?? m.trendPct; const up = (ch ?? 0) >= 0; const shown = pairShown(m)
  return <Link to={m.route} className="cf-token"><Avatar name={m.symbol} image={m.image} size={40} /><div className="cf-token-id"><b>{m.name} <span className="cf-token-sym">${m.symbol}</span></b><span><PairTag ticker={shown.ticker} icon={shown.icon} override={shown.override} small /> <ModeTag mode={m.mode} holdersBps={m.holdersBps} dipPct={m.dipPct} small /></span></div><Spark data={m.spark} up={up} /><div className="cf-token-price"><b>{price(m.priceUsd)}</b><span className={up ? 'up' : 'down'}>{ch === undefined ? t('new') : `${up ? '+' : ''}${ch.toFixed(2)}%`} · {t('mcap')} {usd(m.marketCapUsd, { compact: true })}</span></div></Link>
}
/** Message text as the page shows it: escaped by React, links open in a new tab, $cashtags become chips, e/board mentions link, line breaks stay. Never an image. */
export function RichBody({ text, className = 'cf-body' }: { text: string; className?: string }) {
  const tokens = useMemo(() => tokenize(text || ''), [text])
  return <div className={className}>{tokens.map((tk, i) => tk.kind === 'br' ? <br key={i} /> : tk.kind === 'link' ? <a key={i} href={tk.value} target="_blank" rel="nofollow noopener noreferrer ugc" className="cf-link">{tk.value.replace(/^https?:\/\//, '').slice(0, 60)}{tk.value.replace(/^https?:\/\//, '').length > 60 ? '…' : ''}</a> : tk.kind === 'cashtag' ? <CashtagChip key={i} symbol={tk.value} /> : tk.kind === 'board' ? <Link key={i} to={`/forum/e/${tk.value}`} className="cf-board-link">e/{tk.value}</Link> : <span key={i}>{tk.value}</span>)}</div>
}
export function PollCard({ poll, onVote, busy }: { poll: ForumPoll; onVote?: (id: string) => void; busy?: boolean }) {
  const total = poll.total || 0; const canVote = Boolean(onVote) && !poll.closed
  return <div className="cf-poll"><div className="cf-poll-head"><b>🗳️ {t('Poll')}</b><span>{t('{n} votes', { n: total })} · {poll.closed ? t('closed') : t('closes in {when}', { when: until(poll.closesAt) })}</span></div>
    {poll.options.map(o => { const pct = total ? Math.round((o.votes / total) * 100) : 0; const mine = poll.mine === o.id; return <button key={o.id} type="button" className={`cf-poll-opt${mine ? ' mine' : ''}${canVote ? ' can' : ''}`} disabled={!canVote || busy} onClick={() => onVote?.(o.id)}><i style={{ width: `${pct}%` }} /><span>{mine ? '✅ ' : ''}{o.text}</span><b>{pct}%</b></button> })}
    {!poll.mine && !poll.closed && !onVote ? <small>{t('Sign in to vote')}</small> : null}</div>
}
export function EmojiPicker({ onPick }: { onPick: (e: string) => void }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null); useModalBehaviour(open, () => setOpen(false))
  useEffect(() => { if (!open) return; const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }; document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f) }, [open])
  return <div className="cf-emoji" ref={ref}><button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(o => !o)} aria-label={t('Add an emoji')} aria-expanded={open}>😀 {t('Emoji')}</button>{open ? <div className="cf-emoji-grid" role="listbox">{EMOJIS.map(e => <button key={e} type="button" role="option" aria-selected={false} onClick={() => { onPick(e); setOpen(false) }}>{e}</button>)}</div> : null}</div>
}
/** Insert text at the caret of a textarea or input and keep focus there. */
export function insertAtCaret(el: HTMLTextAreaElement | HTMLInputElement | null, value: string, text: string, set: (v: string) => void) {
  if (!el) { set(value + text); return } const s = el.selectionStart ?? value.length, e = el.selectionEnd ?? value.length; const next = value.slice(0, s) + text + value.slice(e); set(next); requestAnimationFrame(() => { try { el.focus(); el.setSelectionRange(s + text.length, s + text.length) } catch {} })
}
export const Chip = ({ children, on, onClick }: { children: ReactNode; on?: boolean; onClick?: () => void }) => <button type="button" className={`cf-chip${on ? ' on' : ''}`} onClick={onClick}>{children}</button>
