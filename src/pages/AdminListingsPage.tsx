// 🏷️ /admin/listings (ui.276): list a token that was not launched on Ember. Paste a mint, Fetch reads its identity, logo, links and
// numbers from the chain, Jupiter's token directory and DexScreener; override what you like, pick the badge and its colour, save with the
// admin wallet's signature. The token shows on the Markets at once, with its own page and a Jupiter swap, and its numbers refresh
// every minute on the server. Every write is a signed admin op verified server-side.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type Listing, type ListingFetch } from '../lib/api'
import { Avatar, ModeTag } from '../components/ui'
import { Glyph } from '../components/redesign/Glyph'
import { config } from '../lib/config'
import { useData, useDocumentTitle, usePoll, useToast } from '../lib/hooks'
import { t } from '../lib/i18n'
import { ago, num, price, short, usd } from '../lib/format'

const preview = (v: string) => (v.startsWith('ipfs://') ? `/api/solana/ipfs-image?uri=${encodeURIComponent(v)}` : v)
async function signOp(wallet: ReturnType<typeof useWallet>, op: string, owner: string, mint: string, extra: Record<string, unknown>) {
  const message = `Ember · admin op · ${op} · ${mint} · ${owner} · ${Math.floor(Date.now() / 60000)}`
  const sig = await wallet.signMessage!(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58')
  return api.adminOp(op, { wallet: owner, signature: bs58.encode(sig), message, mint, ...extra } as Parameters<typeof api.adminOp>[1])
}
type Form = { mint: string; name: string; symbol: string; decimals: string; image: string; description: string; website: string; x: string; telegram: string; discord: string; badge: string; custom: string; color: string; quoteMint: string; featured: boolean; hidden: boolean }
const EMPTY: Form = { mint: '', name: '', symbol: '', decimals: '', image: '', description: '', website: '', x: '', telegram: '', discord: '', badge: 'Listed', custom: '', color: 'gold', quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', featured: false, hidden: false }
const fromListing = (r: Listing, badges: string[]): Form => ({ mint: r.mint, name: r.name, symbol: r.symbol, decimals: String(r.decimals ?? ''), image: r.image || '', description: r.description || '', website: r.links?.website || '', x: r.links?.x || '', telegram: r.links?.telegram || '', discord: r.links?.discord || '', badge: badges.includes(r.badge) ? r.badge : 'custom', custom: badges.includes(r.badge) ? '' : r.badge, color: r.color || 'gold', quoteMint: r.quoteMint, featured: Boolean(r.featured), hidden: Boolean(r.hidden) })

function ListingForm({ owner, badges, colors, pairs, editing, onSaved, onCancel }: { owner: string; badges: string[]; colors: string[]; pairs: Array<{ mint: string; ticker: string }>; editing: Listing | null; onSaved: () => void; onCancel: () => void }) {
  const wallet = useWallet(); const { push } = useToast()
  const [f, setF] = useState<Form>(EMPTY); const [fetched, setFetched] = useState<ListingFetch | null>(null); const [busy, setBusy] = useState(''); const [uploading, setUploading] = useState(false)
  useEffect(() => { if (editing) { setF(fromListing(editing, badges)); setFetched(null) } else { setF(EMPTY); setFetched(null) } }, [editing, badges])
  const set = (k: keyof Form, v: string | boolean) => setF(s => ({ ...s, [k]: v }))
  const fetchIt = async () => {
    const mint = f.mint.trim(); if (!mint) { push({ kind: 'bad', text: t('Paste the token mint address.') }); return }
    setBusy('fetch'); try { const { token } = await api.adminListingFetch(owner, mint); setFetched(token)
      setF(s => ({ ...s, mint, name: s.name || token.name, symbol: s.symbol || token.symbol, decimals: s.decimals || (token.decimals === null ? '' : String(token.decimals)), image: s.image || token.image, website: s.website || token.links.website, x: s.x || token.links.x, telegram: s.telegram || token.links.telegram, discord: s.discord || token.links.discord }))
      push({ kind: 'ok', text: t('Found: {n} ({s}) · {src}', { n: token.name || '?', s: token.symbol || '?', src: [token.sources.jupiter ? 'Jupiter' : '', token.sources.dexscreener ? 'DexScreener' : '', token.sources.chain ? t('chain') : ''].filter(Boolean).join(' + ') }) }) }
    catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') }
  }
  const upload = async (file: File) => { setUploading(true); try { const r = await api.uploadImage(file); set('image', r.url); push({ kind: 'ok', text: t('Uploaded.') }) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setUploading(false) } }
  const save = async () => {
    const mint = f.mint.trim(); if (!mint) { push({ kind: 'bad', text: t('Paste the token mint address.') }); return }
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    const badge = f.badge === 'custom' ? f.custom.trim() : f.badge; if (!badge) { push({ kind: 'bad', text: t('Give the badge a text.') }); return }
    setBusy('save')
    try { const fields = { mint, name: f.name.trim(), symbol: f.symbol.trim(), decimals: f.decimals === '' ? undefined : Number(f.decimals), image: f.image.trim(), description: f.description.trim(), website: f.website.trim(), x: f.x.trim(), telegram: f.telegram.trim(), discord: f.discord.trim(), badge, color: f.color, quoteMint: f.quoteMint, featured: f.featured, hidden: f.hidden, ...(fetched ? { fetched } : {}) }
      const r = await signOp(wallet, 'listing-set', owner, mint, { fields }); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) { setF(EMPTY); setFetched(null); onSaved() } }
    catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') }
  }
  const st = fetched?.stats; const audit = fetched?.audit
  return <div className="add-quote listing-form">
    <div className="th2"><span>🏷️</span>{editing ? t('Edit {s}', { s: editing.symbol }) : t('List a token')}{editing ? <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={onCancel}>{t('Cancel')}</button> : null}</div>
    <div className="fine">{t('Any Solana token by its mint. Fetch reads the name, symbol, decimals, logo, links and today’s numbers; change what you like. The badge is what the token wears on every card where a coin shows its module.')}</div>
    <div className="hstack wrapx" style={{ gap: 8, alignItems: 'flex-end' }}>
      <label className="lbl" style={{ flex: 1, minWidth: 260 }}>{t('Mint address')}<input className="inp" placeholder={t('Token mint…')} value={f.mint} disabled={Boolean(editing)} onChange={e => set('mint', e.target.value)} /></label>
      <button type="button" className="btn btn-soft" disabled={busy === 'fetch' || !f.mint.trim()} onClick={fetchIt}>{busy === 'fetch' ? <><span className="spin" />{t('Fetching…')}</> : <><Glyph name="search" size={14} />{t('Fetch')}</>}</button>
    </div>
    {fetched ? <div className="note listing-found">
      <div className="hstack wrapx" style={{ gap: 10, alignItems: 'center' }}>{fetched.image ? <img src={preview(fetched.image)} alt="" width={34} height={34} style={{ borderRadius: 10, objectFit: 'cover' }} /> : null}<b>{fetched.name || '?'}</b><span className="muted">${fetched.symbol || '?'} · {fetched.decimals ?? '?'} {t('decimals')} · {fetched.tokenProgram || 'spl'}</span>{fetched.verified ? <span className="tag hold small">✓ {t('verified')}</span> : null}</div>
      {st ? <div className="muted" style={{ marginTop: 6 }}>{t('Price {p} · market cap {m} · 24h volume {v} · liquidity {l} · {h} holders', { p: price(st.priceUsd), m: usd(st.marketCapUsd), v: usd(st.volume24hUsd), l: usd(st.liquidityUsd), h: num(st.holders, 0) })}</div> : <div className="muted" style={{ marginTop: 6 }}>{t('No market numbers yet: Jupiter and DexScreener do not know this mint. It can still be listed; the numbers fill in when they do.')}</div>}
      {audit && (!audit.mintAuthorityDisabled || !audit.freezeAuthorityDisabled) ? <div className="down" style={{ marginTop: 6 }}>⚠️ {!audit.mintAuthorityDisabled ? t('the mint authority is still on (supply can grow)') : ''}{!audit.mintAuthorityDisabled && !audit.freezeAuthorityDisabled ? ' · ' : ''}{!audit.freezeAuthorityDisabled ? t('the freeze authority is still on (wallets can be frozen)') : ''}</div> : null}
    </div> : null}
    <div className="grid3">
      <label className="lbl">{t('Name')}<input className="inp" placeholder={t('from the fetch')} value={f.name} onChange={e => set('name', e.target.value)} /></label>
      <label className="lbl">{t('Symbol')}<input className="inp" placeholder={t('from the fetch')} value={f.symbol} onChange={e => set('symbol', e.target.value)} /></label>
      <label className="lbl">{t('Decimals')}<input className="inp" inputMode="numeric" placeholder={t('from the chain')} value={f.decimals} onChange={e => set('decimals', e.target.value.replace(/[^0-9]/g, '').slice(0, 2))} /></label>
      <label className="lbl">{t('Display pair')}<select className="inp" value={f.quoteMint} onChange={e => set('quoteMint', e.target.value)}>{pairs.map(p => <option key={p.mint} value={p.mint}>{p.ticker}</option>)}</select></label>
    </div>
    <label className="lbl">{t('Logo')}<div className="hstack" style={{ gap: 8, alignItems: 'center' }}>{f.image ? <img src={preview(f.image)} alt="" width={38} height={38} style={{ borderRadius: 10, objectFit: 'cover' }} /> : <Avatar name={f.symbol || '?'} size={38} />}<input className="inp" placeholder="https://… or ipfs://…" value={f.image} onChange={e => set('image', e.target.value)} /><label className="btn btn-ghost btn-sm" style={{ whiteSpace: 'nowrap' }}>{uploading ? t('Uploading…') : t('Upload')}<input type="file" accept="image/*" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file) }} /></label></div></label>
    <label className="lbl">{t('Description')}<textarea className="inp" rows={3} maxLength={600} placeholder={t('What this token is, in a sentence or two (shown on its page)')} value={f.description} onChange={e => set('description', e.target.value)} /></label>
    <div className="grid3">
      <label className="lbl">{t('Website')}<input className="inp" placeholder="https://" value={f.website} onChange={e => set('website', e.target.value)} /></label>
      <label className="lbl">X<input className="inp" placeholder="https://x.com/…" value={f.x} onChange={e => set('x', e.target.value)} /></label>
      <label className="lbl">Telegram<input className="inp" placeholder="https://t.me/…" value={f.telegram} onChange={e => set('telegram', e.target.value)} /></label>
      <label className="lbl">Discord<input className="inp" placeholder="https://discord.gg/…" value={f.discord} onChange={e => set('discord', e.target.value)} /></label>
    </div>
    <div className="lbl">{t('Badge')}<div className="choice listing-badges">{[...badges, 'custom'].map(b => <button key={b} type="button" className={`chip ${f.badge === b ? 'on' : ''}`} onClick={() => set('badge', b)}>{b === 'custom' ? t('Custom…') : t(b)}</button>)}</div>{f.badge === 'custom' ? <input className="inp" style={{ marginTop: 8 }} maxLength={14} placeholder={t('Badge text (up to 14 characters)')} value={f.custom} onChange={e => set('custom', e.target.value)} /> : null}</div>
    <div className="lbl">{t('Colour')}<div className="choice">{colors.map(c => <button key={c} type="button" className={`chip ${f.color === c ? 'on' : ''}`} onClick={() => set('color', c)}><ModeTag mode="listed" badge={f.badge === 'custom' ? (f.custom || t('Custom…')) : f.badge} color={c} small /></button>)}</div></div>
    <div className="hstack wrapx" style={{ gap: 16 }}><label className="hstack" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={f.featured} onChange={e => set('featured', e.target.checked)} /><span>{t('Pin to the top of the lists (featured)')}</span></label><label className="hstack" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={f.hidden} onChange={e => set('hidden', e.target.checked)} /><span>{t('Hidden (kept, not shown)')}</span></label></div>
    <button type="button" className="btn btn-cta" disabled={busy === 'save'} onClick={save}>{busy === 'save' ? <><span className="spin" />{t('Saving…')}</> : editing ? t('Save changes (sign with admin wallet)') : t('List it (sign with admin wallet)')}</button>
  </div>
}

function ListingRow({ r, owner, onEdit, onChanged }: { r: Listing; owner: string; onEdit: () => void; onChanged: () => void }) {
  const wallet = useWallet(); const { push } = useToast(); const [busy, setBusy] = useState('')
  const run = async (op: string, extra: Record<string, unknown>, confirm?: string) => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    if (confirm && !window.confirm(confirm)) return
    setBusy(op); try { const x = await signOp(wallet, op, owner, r.mint, extra); push({ kind: x.ok ? 'ok' : 'bad', text: x.result }); if (x.ok) onChanged() } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') }
  }
  const s = r.stats
  return <div className={`logo-row listing-row${r.hidden ? ' hidden' : ''}`}>
    <Avatar name={r.symbol} image={r.image} size={46} />
    <div className="logo-row-id"><b>{r.name} <small>${r.symbol}</small></b><small><ModeTag mode="listed" badge={r.badge} color={r.color} small />{r.featured ? <span className="tag pin small">{t('⚑ Ember')}</span> : null}{r.hidden ? <span className="tag keep small">{t('hidden')}</span> : null} · <span className="mono">{short(r.mint, 5)}</span></small></div>
    <div className="listing-stats">{s ? <>{price(s.priceUsd)} · {t('mcap {v}', { v: usd(s.marketCapUsd) })} · {t('vol {v}', { v: usd(s.volume24hUsd) })} · {num(s.holders, 0)} {t('holders')}<small>{t('updated {a} ago', { a: ago(s.at) })}</small></> : <span className="muted">{t('no numbers yet')}</span>}</div>
    <Link className="btn btn-ghost btn-sm" to={`/t/${r.mint}`}>{t('Page')}</Link>
    <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit}>{t('Edit')}</button>
    <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => void run('listing-set', { fields: { mint: r.mint, hidden: !r.hidden } })}>{busy === 'listing-set' ? <span className="spin" /> : r.hidden ? t('Show') : t('Hide')}</button>
    <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => void run('listing-remove', {}, t('Remove {s} from the lists? Its page disappears; nothing on chain changes.', { s: r.symbol }))}>{busy === 'listing-remove' ? <span className="spin" /> : t('Remove')}</button>
  </div>
}

/** Admin-only. Reached at /admin/listings; renders nothing useful for non-admin wallets. */
export default function AdminListingsPage() {
  useDocumentTitle(`${t('Listed tokens')} · ${config.siteName}`)
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const { push } = useToast()
  const me = usePoll(() => api.adminMe(owner), 60_000, [owner], Boolean(owner))
  const data = usePoll(() => api.adminListings(owner), 30_000, [owner], Boolean(owner) && Boolean(me.data?.admin))
  const { refresh } = useData(); const [editing, setEditing] = useState<Listing | null>(null); const [busy, setBusy] = useState(false)
  const rows = useMemo(() => [...(data.data?.listings || [])].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)), [data.data])
  const changed = () => { void data.refresh(); void refresh(); setEditing(null) }
  const refreshNow = async () => { if (!wallet.signMessage) return; setBusy(true); try { const r = await signOp(wallet, 'listing-refresh', owner, '-', {}); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); changed() } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy(false) } }
  if (!owner) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="wallet" size={30} /><h3>{t('Connect your admin wallet')}</h3><p>{t('This page is for Ember admins only.')}</p></div></div>
  if (me.data && !me.data.admin) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="info" size={30} /><h3>{t('Admins only')}</h3><p>{t('This wallet is not on the admin list.')}</p></div></div>
  return <div className="wrap page redesigned-page">
    <div className="page-heading"><div><span className="eyebrow">{t('ADMIN')}</span><h1>🏷️ {t('Listed tokens')}<span className="coral-dot">.</span></h1><p>{t('Tokens that were not launched on Ember but belong on the Markets. Paste a mint, fetch, pick a badge, sign. They show at once; their numbers refresh every {s} s on the server.', { s: Math.round((data.data?.refreshMs || 60_000) / 1000) })}</p></div></div>
    {data.data?.demo ? <div className="note">{t('Demo environment: the listings here are fixtures and saves do nothing. On the live site every save is a signed admin op.')}</div> : null}
    <ListingForm owner={owner} badges={data.data?.badges || ['Listed', 'Partner', 'Ecosystem', 'Backed', 'Community', 'Launchpad']} colors={data.data?.colors || ['gold', 'teal', 'coral', 'violet', 'ink']} pairs={data.data?.pairs || [{ mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', ticker: 'USDC' }, { mint: 'So11111111111111111111111111111111111111112', ticker: 'SOL' }]} editing={editing} onSaved={changed} onCancel={() => setEditing(null)} />
    <div className="section-h" style={{ marginTop: 22 }}><h2>{t('Listed')} <span className="muted">{rows.length}</span></h2><button type="button" className="btn btn-ghost btn-sm" disabled={busy || !rows.length} onClick={refreshNow}>{busy ? <span className="spin" /> : t('Refresh the numbers now')}</button></div>
    {!rows.length ? <div className="market-empty"><Glyph name="grid" size={30} /><h3>{t('Nothing listed yet')}</h3><p>{t('Paste a mint above and press Fetch.')}</p></div> : <div className="logo-list">{rows.map(r => <ListingRow key={r.mint} r={r} owner={owner} onEdit={() => { setEditing(r); window.scrollTo({ top: 0, behavior: 'smooth' }) }} onChanged={changed} />)}</div>}
  </div>
}
