import { useMemo, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type Quote } from '../lib/api'
import { QuoteAvatar } from '../components/ui'
import { Glyph } from '../components/redesign/Glyph'
import { config } from '../lib/config'
import { useData, useDocumentTitle, usePoll, useToast } from '../lib/hooks'
import { t } from '../lib/i18n'

const preview = (v: string) => v.startsWith('ipfs://') ? `/api/solana/ipfs-image?uri=${encodeURIComponent(v)}` : v
async function signOp(wallet: ReturnType<typeof useWallet>, op: string, owner: string, mint: string, extra: Record<string, unknown>) {
  const message = `Ember · admin op · ${op} · ${mint} · ${owner} · ${Math.floor(Date.now() / 60000)}`
  const sig = await wallet.signMessage!(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58')
  return api.adminOp(op, { wallet: owner, signature: bs58.encode(sig), message, mint, ...extra })
}

/** Register any Solana SPL token as a pairing token straight from the dashboard, with an optional custom logo, name and symbol that fit
 *  the site like every other pair. Same rules as the solana:pair script: up to 9 decimals, trust waives the Jupiter price. */
function AddQuote({ owner, onAdded }: { owner: string; onAdded: () => void }) {
  const wallet = useWallet(); const { push } = useToast()
  const [f, setF] = useState({ mint: '', ticker: '', name: '', group: 'meme', trust: false, icon: '' })
  const [busy, setBusy] = useState(false); const [uploading, setUploading] = useState(false)
  const set = (k: keyof typeof f, v: string | boolean) => setF(s => ({ ...s, [k]: v }))
  const upload = async (file: File) => { setUploading(true); try { const r = await api.uploadImage(file); set('icon', r.url); push({ kind: 'ok', text: t('Uploaded.') }) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setUploading(false) } }
  const add = async () => {
    const mint = f.mint.trim(); if (!mint) { push({ kind: 'bad', text: t('Paste the token mint address.') }); return }
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    setBusy(true)
    try { const r = await signOp(wallet, 'quote-add', owner, mint, { group: f.group, ticker: f.ticker, name: f.name, trust: f.trust, icon: f.icon }); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) { setF({ mint: '', ticker: '', name: '', group: 'meme', trust: false, icon: '' }); onAdded() } }
    catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy(false) }
  }
  return <div className="add-quote">
    <div className="th2"><span>➕</span>{t('Add a pair token')}</div>
    <div className="fine">{t('Register any Solana SPL token as a pairing token (up to 9 decimals). Symbol, name and logo are optional and read from the chain if left blank.')}</div>
    <div className="grid3">
      <label className="lbl">{t('Mint address')}<input className="inp" placeholder={t('Token mint…')} value={f.mint} onChange={e => set('mint', e.target.value)} /></label>
      <label className="lbl">{t('Symbol')}<input className="inp" placeholder={t('from chain')} value={f.ticker} onChange={e => set('ticker', e.target.value)} /></label>
      <label className="lbl">{t('Name')}<input className="inp" placeholder={t('from chain')} value={f.name} onChange={e => set('name', e.target.value)} /></label>
      <label className="lbl">{t('Category')}<select className="inp" value={f.group} onChange={e => set('group', e.target.value)}><option value="meme">{t('Meme')}</option><option value="crypto">{t('Crypto')}</option><option value="stock">{t('Stock')}</option><option value="base">{t('Stablecoin')}</option></select></label>
    </div>
    <label className="lbl">{t('Logo')}<div className="hstack" style={{ gap: 8, alignItems: 'center' }}>{f.icon ? <img src={preview(f.icon)} alt="" width={38} height={38} style={{ borderRadius: 10, objectFit: 'cover' }} /> : <QuoteAvatar ticker={f.ticker || '?'} size={38} />}<input className="inp" placeholder="https://… or ipfs://…" value={f.icon} onChange={e => set('icon', e.target.value)} /><label className="btn btn-ghost btn-sm" style={{ whiteSpace: 'nowrap' }}>{uploading ? t('Uploading…') : t('Upload')}<input type="file" accept="image/*" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file) }} /></label></div></label>
    <label className="hstack" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={f.trust} onChange={e => set('trust', e.target.checked)} /><span>{t('Trust Meteora\'s badge (add even if Jupiter has no price yet)')}</span></label>
    <button type="button" className="btn btn-cta" disabled={busy} onClick={add}>{busy ? <><span className="spin" />{t('Adding…')}</> : t('Add pair token (sign with admin wallet)')}</button>
  </div>
}

/** One editable pair token. The logo shows live the moment the save returns (the server busts the quotes and markets caches and we refetch),
 *  so there is no redeploy or restart. The override wins over any bundled or Jupiter icon; clearing it falls back to those again. */
function LogoRow({ q, owner, onSaved }: { q: Quote; owner: string; onSaved: () => void }) {
  const wallet = useWallet(); const { push } = useToast()
  const [url, setUrl] = useState(q.iconOverride || ''); const [busy, setBusy] = useState(false); const [uploading, setUploading] = useState(false)
  const dirty = (url || '') !== (q.iconOverride || '')
  const upload = async (file: File) => { setUploading(true); try { const r = await api.uploadImage(file); setUrl(r.url); push({ kind: 'ok', text: t('Uploaded. Press Save to apply.') }) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setUploading(false) } }
  const save = async (value: string) => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    setBusy(true)
    try { const r = await signOp(wallet, 'quote-logo', owner, q.mint, { icon: value }); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) onSaved() }
    catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy(false) }
  }
  return <div className="logo-row">
    <QuoteAvatar ticker={q.ticker} icon={q.icon} override={url || q.iconOverride} size={46} />
    <div className="logo-row-id"><b>{q.ticker}</b><small>{q.name}</small></div>
    <input className="inp" placeholder="https://… or ipfs://…" value={url} onChange={e => setUrl(e.target.value)} />
    <label className="btn btn-ghost btn-sm" style={{ whiteSpace: 'nowrap' }}>{uploading ? t('Uploading…') : t('Upload')}<input type="file" accept="image/*" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file) }} /></label>
    <button type="button" className="btn btn-cta btn-sm" disabled={busy || !dirty} onClick={() => void save(url)}>{busy ? <span className="spin" /> : t('Save')}</button>
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !q.iconOverride} title={t('Reset to the bundled or Jupiter logo')} onClick={() => { setUrl(''); void save('') }}>{t('Clear')}</button>
  </div>
}

/** Admin-only. Add pair tokens and set their logos, live, no redeploy. Reached at /admin/logos; renders nothing for non-admin wallets. */
export default function AdminLogosPage() {
  useDocumentTitle(`Pair logos · ${config.siteName}`)
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''
  const me = usePoll(() => api.adminMe(owner), 60_000, [owner], Boolean(owner))
  const { quotes, refresh } = useData()
  const [query, setQuery] = useState(''); const [onlyMissing, setOnlyMissing] = useState(false); const [limit, setLimit] = useState(40)
  const rows = useMemo(() => {
    const text = query.trim().toLowerCase()
    return quotes.filter(q => (!text || `${q.ticker} ${q.name} ${q.mint}`.toLowerCase().includes(text)) && (!onlyMissing || !q.iconOverride))
      .sort((a, b) => Number(Boolean(b.iconOverride)) - Number(Boolean(a.iconOverride)) || a.ticker.localeCompare(b.ticker))
  }, [quotes, query, onlyMissing])
  if (!owner) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="wallet" size={30} /><h3>{t('Connect your admin wallet')}</h3><p>{t('This page is for Ember admins only.')}</p></div></div>
  if (me.data && !me.data.admin) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="info" size={30} /><h3>{t('Admins only')}</h3><p>{t('This wallet is not on the admin list.')}</p></div></div>
  return <div className="wrap page redesigned-page">
    <div className="page-heading"><div><span className="eyebrow">{t('ADMIN')}</span><h1>{t('Pair tokens & logos')}<span className="coral-dot">.</span></h1><p>{t('Add a pairing token and set any logo, live. It shows the moment you save. No redeploy, no restart.')}</p></div></div>
    <AddQuote owner={owner} onAdded={refresh} />
    <div className="section-h" style={{ marginTop: 22 }}><h2>{t('Logos')}</h2><span className="muted">{t('override the logo of any existing pair token')}</span></div>
    <div className="pair-browser-tools" style={{ marginBottom: 12 }}>
      <label className="market-search"><Glyph name="search" size={16} /><input aria-label={t('Search pair tokens')} placeholder={t('Search a ticker, name, or mint…')} value={query} onChange={e => { setQuery(e.target.value); setLimit(40) }} /></label>
      <label className="hstack" style={{ gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}><input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} />{t('Only without a custom logo')}</label>
    </div>
    <div className="fine" style={{ marginBottom: 10 }}>{t('{n} pair tokens. Paste an image URL or upload a file, then Save. Clear resets to the bundled or Jupiter logo.', { n: rows.length })}</div>
    <div className="logo-list">{rows.slice(0, limit).map(q => <LogoRow key={q.mint} q={q} owner={owner} onSaved={refresh} />)}</div>
    {rows.length > limit ? <button type="button" className="btn btn-ghost pair-load-more" onClick={() => setLimit(n => n + 40)}>{t('Show more')}<Glyph name="down" size={15} /></button> : null}
  </div>
}
