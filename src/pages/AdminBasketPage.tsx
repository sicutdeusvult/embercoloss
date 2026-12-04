import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type BasketAdmin, type BasketAdminCoin, type BasketCatalogAsset, type BasketPlan, type BasketPushJob } from '../lib/api'
import { QuoteAvatar } from '../components/ui'
import { Glyph } from '../components/redesign/Glyph'
import { config } from '../lib/config'
import { useDocumentTitle, usePoll, useToast } from '../lib/hooks'
import { t } from '../lib/i18n'
import { ago } from '../lib/format'

/* 🧺 /admin/basket (ui.77): the Stock Basket catalog and every basket coin, editable. Add a token to the menu (WBTC, a new stock, anything
   Jupiter routes into), take an Ember pick out again, and change a coin's basket (swap Vx for WBTC) with a route check before it is written.
   Every write is a message signed by the admin wallet and verified server-side; the site picks the change up at once, no restart. */

const preview = (v: string) => v.startsWith('ipfs://') ? `/api/solana/ipfs-image?uri=${encodeURIComponent(v)}` : v
const short = (m: string) => `${m.slice(0, 4)}…${m.slice(-4)}`
async function signOp(wallet: ReturnType<typeof useWallet>, op: string, owner: string, mint: string, extra: Record<string, unknown>) {
  const message = `Ember · admin op · ${op} · ${mint} · ${owner} · ${Math.floor(Date.now() / 60000)}`
  const sig = await wallet.signMessage!(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58')
  return api.adminOp(op, { wallet: owner, signature: bs58.encode(sig), message, mint, ...extra })
}
function Route({ a }: { a: { tradable?: boolean | null; impactPct?: number | null; tradableError?: string } }) {
  if (a.tradable === true) return <small style={{ color: 'var(--up)', whiteSpace: 'nowrap' }}>● {t('routes')}{typeof a.impactPct === 'number' ? ` · ${a.impactPct.toFixed(2)}%` : ''}</small>
  if (a.tradable === false) return <small style={{ color: 'var(--down)', whiteSpace: 'nowrap' }} title={a.tradableError || ''}>● {t('paused')}</small>
  return <small className="muted" style={{ whiteSpace: 'nowrap' }}>○ {t('not probed yet')}</small>
}

/** Add one token to the catalog. The server reads the mint, refuses transfer-hook tokens, fills symbol, name and logo from the registry or Jupiter when left blank, and asks Jupiter for a $50 route. */
function AddToken({ owner, onAdded }: { owner: string; onAdded: () => void }) {
  const wallet = useWallet(); const { push } = useToast()
  const [f, setF] = useState({ mint: '', ticker: '', name: '', icon: '', stock: false, allowUntradable: false })
  const [busy, setBusy] = useState(false); const [uploading, setUploading] = useState(false); const [out, setOut] = useState('')
  const set = (k: keyof typeof f, v: string | boolean) => setF(s => ({ ...s, [k]: v }))
  const upload = async (file: File) => { setUploading(true); try { const r = await api.uploadImage(file); set('icon', r.url); push({ kind: 'ok', text: t('Uploaded.') }) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setUploading(false) } }
  const add = async () => {
    const mint = f.mint.trim(); if (!mint) { push({ kind: 'bad', text: t('Paste the token mint address.') }); return }
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    setBusy(true); setOut('')
    try { const r = await signOp(wallet, 'basket-catalog-add', owner, mint, { ticker: f.ticker, name: f.name, icon: f.icon, group: f.stock ? 'stock' : 'crypto', allowUntradable: f.allowUntradable }); setOut(`${r.ok ? '✅' : '✗'} ${r.result}`); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) { setF({ mint: '', ticker: '', name: '', icon: '', stock: false, allowUntradable: false }); onAdded() } }
    catch (e) { const msg = String((e as Error)?.message || e); setOut(`✗ ${msg}`); push({ kind: 'bad', text: msg }) } finally { setBusy(false) }
  }
  return <div className="add-quote">
    <div className="th2"><span>➕</span>{t('Add a token to the basket catalog')}</div>
    <div className="fine">{t('Any Solana token Jupiter can route into. It is read on chain, checked for a transfer hook (those cannot be delivered), and probed with a $50 quote. Symbol, name and logo are optional: left blank they come from the pair registry or Jupiter. Ember picks count against the 30-asset total only, never against the 5 extras.')}</div>
    <div className="grid3">
      <label className="lbl">{t('Mint address')}<input className="inp" placeholder={t('Token mint…')} value={f.mint} onChange={e => set('mint', e.target.value)} /></label>
      <label className="lbl">{t('Symbol')}<input className="inp" placeholder={t('from chain')} value={f.ticker} onChange={e => set('ticker', e.target.value)} /></label>
      <label className="lbl">{t('Name')}<input className="inp" placeholder={t('from chain')} value={f.name} onChange={e => set('name', e.target.value)} /></label>
      <label className="lbl">{t('Column')}<select className="inp" value={f.stock ? 'stock' : 'crypto'} onChange={e => set('stock', e.target.value === 'stock')}><option value="crypto">{t('Ember pick (crypto)')}</option><option value="stock">{t('Stocks column (counts as a stock)')}</option></select></label>
    </div>
    <label className="lbl">{t('Logo')}<div className="hstack" style={{ gap: 8, alignItems: 'center' }}>{f.icon ? <img src={preview(f.icon)} alt="" width={38} height={38} style={{ borderRadius: 10, objectFit: 'cover' }} /> : <QuoteAvatar ticker={f.ticker || '?'} size={38} />}<input className="inp" placeholder="https://… or ipfs://…" value={f.icon} onChange={e => set('icon', e.target.value)} /><label className="btn btn-ghost btn-sm" style={{ whiteSpace: 'nowrap' }}>{uploading ? t('Uploading…') : t('Upload')}<input type="file" accept="image/*" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file) }} /></label></div></label>
    <label className="hstack" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={f.allowUntradable} onChange={e => set('allowUntradable', e.target.checked)} /><span>{t('Add even if Jupiter has no route right now (it sits paused in the picker until it routes)')}</span></label>
    <button type="button" className="btn btn-cta" disabled={busy} onClick={add}>{busy ? <><span className="spin" />{t('Checking on Jupiter…')}</> : t('Check & add (sign with admin wallet)')}</button>
    {out ? <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.45, background: 'var(--sur3)', padding: 10, borderRadius: 10, margin: 0 }}>{out}</pre> : null}
  </div>
}

/** The Ember picks (removable) and a searchable view of the whole menu with its Jupiter status. */
function Catalog({ d, owner, onChanged }: { d: BasketAdmin; owner: string; onChanged: () => void }) {
  const wallet = useWallet(); const { push } = useToast(); const [busy, setBusy] = useState(''); const [q, setQ] = useState(''); const [showAll, setShowAll] = useState(false)
  const remove = async (a: BasketCatalogAsset) => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    if (!window.confirm(t('Remove {s} from the catalog? Coins that hold it keep it until their basket is changed.', { s: a.ticker }))) return
    setBusy(a.mint); try { const r = await signOp(wallet, 'basket-catalog-remove', owner, a.mint, {}); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok) onChanged() } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') }
  }
  const all = useMemo(() => [...d.stocks, ...d.extras, ...d.custom], [d]); const s = q.trim().toLowerCase()
  const rows = useMemo(() => all.filter(a => !s || `${a.ticker} ${a.name} ${a.mint}`.toLowerCase().includes(s)), [all, s])
  const routing = (xs: BasketCatalogAsset[]) => xs.filter(x => x.tradable === true).length
  return <>
    <div className="section-h" style={{ marginTop: 22 }}><h2>{t('Ember picks')} <span className="muted" style={{ fontWeight: 500 }}>· {d.custom.length}</span></h2><span className="muted">{t('tokens you added; launchers see them under "Ember picks"')}</span></div>
    {!d.custom.length ? <div className="fine" style={{ marginBottom: 10 }}>{t('None yet. Add one above; it is in the launch picker and available to every basket coin the moment it is written.')}</div>
      : <div className="logo-list" style={{ marginBottom: 12 }}>{d.custom.map(a => <div key={a.mint} className="logo-row">
        <QuoteAvatar ticker={a.ticker} icon={a.icon} size={40} />
        <div className="logo-row-id" style={{ minWidth: 120 }}><b>{a.ticker}</b><small>{a.name}</small></div>
        <Route a={a} />
        <span className="mono muted" style={{ fontSize: 11, flex: 1, minWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }} title={a.mint}>{a.mint}</span>
        {a.addedAt ? <small className="muted" style={{ whiteSpace: 'nowrap' }}>{t('added {t} ago', { t: ago(a.addedAt) })}</small> : null}
        <a className="btn btn-ghost btn-sm" href={config.explorerAccount(a.mint)} target="_blank" rel="noreferrer">Solscan ↗</a>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy === a.mint} onClick={() => void remove(a)}>{busy === a.mint ? <span className="spin" /> : t('Remove')}</button>
      </div>)}</div>}
    <div className="section-h" style={{ marginTop: 18 }}><h2>{t('The whole menu')}</h2><span className="muted">{t('{s} stocks ({sr} route) · {e} extras ({er} route) · {c} picks ({cr} route)', { s: d.stocks.length, sr: routing(d.stocks), e: d.extras.length, er: routing(d.extras), c: d.custom.length, cr: routing(d.custom) })}</span></div>
    <div className="pair-browser-tools" style={{ marginBottom: 10 }}>
      <label className="market-search"><Glyph name="search" size={16} /><input aria-label={t('Search the catalog')} placeholder={t('Search a ticker, name, or mint…')} value={q} onChange={e => setQ(e.target.value)} /></label>
      <label className="hstack" style={{ gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />{t('Show all')}</label>
    </div>
    {(s || showAll) ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{rows.slice(0, 200).map(a => <span key={a.mint} className="chip-sm" title={`${a.name} · ${a.mint}${a.tradableError ? ` · ${a.tradableError}` : ''}`} style={a.tradable === false ? { opacity: .55 } : undefined}><QuoteAvatar ticker={a.ticker} icon={a.icon} size={18} /><b>{a.ticker}</b><Route a={a} /></span>)}{!rows.length ? <span className="muted" style={{ fontSize: 13 }}>{t('No match')}</span> : null}</div>
      : <div className="fine">{t('Type to search, or tick "Show all". Paused means Jupiter had no route (or too much price impact) on the last probe; the picker hides those and a round skips them until they route again.')}</div>}
  </>
}

/** Change one coin's basket: drop from the current list, add from the catalog, check the new assets on Jupiter, apply. */
function CoinEditor({ d, owner, preselect, onSaved }: { d: BasketAdmin; owner: string; preselect: string; onSaved: () => void }) {
  const wallet = useWallet(); const { push } = useToast()
  const [mint, setMint] = useState(''); const [drop, setDrop] = useState<string[]>([]); const [add, setAdd] = useState<string[]>([]); const [q, setQ] = useState(''); const [busy, setBusy] = useState(''); const [out, setOut] = useState(''); const [plan, setPlan] = useState<BasketPlan | null>(null)
  useEffect(() => { if (!mint && d.coins.length) { const pre = d.coins.find(c => c.mint === preselect || c.pool === preselect); setMint((pre || d.coins[0]).mint) } }, [d, mint, preselect])
  const coin: BasketAdminCoin | undefined = d.coins.find(c => c.mint === mint)
  const catalog = useMemo(() => new Map([...d.stocks, ...d.extras, ...d.custom].map(a => [a.mint, a])), [d])
  const stockSet = useMemo(() => new Set(d.stocks.map(a => a.mint)), [d]); const extraSet = useMemo(() => new Set(d.extras.map(a => a.mint)), [d])
  const reset = (m: string) => { setMint(m); setDrop([]); setAdd([]); setPlan(null); setOut('') }
  const wanted = useMemo(() => coin ? [...coin.assets.map(a => a.mint).filter(m => !drop.includes(m)), ...add.filter(m => !coin.assets.some(a => a.mint === m))] : [], [coin, drop, add])
  const nStocks = wanted.filter(m => stockSet.has(m)).length, nExtras = wanted.filter(m => extraSet.has(m)).length, nPicks = wanted.length - nStocks - nExtras
  const over = wanted.length > d.limits.total || nStocks > d.limits.stocks || nExtras > d.limits.extras
  const s = q.trim().toLowerCase()
  const candidates = useMemo(() => coin ? [...d.stocks, ...d.extras, ...d.custom].filter(a => !coin.assets.some(x => x.mint === a.mint) && !add.includes(a.mint) && (!s || `${a.ticker} ${a.name} ${a.mint}`.toLowerCase().includes(s))).sort((a, b) => Number(b.custom || false) - Number(a.custom || false) || Number(b.tradable === true) - Number(a.tradable === true) || a.ticker.localeCompare(b.ticker)) : [], [coin, d, add, s])
  const run = async (apply: boolean) => {
    if (!coin) return; if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    if (apply && !window.confirm(t('Write the new basket for {s}? It buys the new assets from its next round; shares already booked for dropped assets stay claimable.', { s: coin.symbol }))) return
    setBusy(apply ? 'apply' : 'check'); setOut('')
    try { const r = await signOp(wallet, 'basket-set', owner, coin.mint, { assets: wanted, apply }); setPlan(r.plan || null); setOut(`${r.ok ? '✅' : '✗'} ${r.result}${r.lines?.length ? '\n' + r.lines.join('\n') : ''}`); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok && apply) { setDrop([]); setAdd([]); onSaved() } }
    catch (e) { const msg = String((e as Error)?.message || e); setOut(`✗ ${msg}`); push({ kind: 'bad', text: msg }) } finally { setBusy('') }
  }
  if (!d.coins.length) return <div className="fine" style={{ marginTop: 22 }}>{t('No Stock Basket coin on file yet.')}</div>
  const dirty = drop.length + add.length > 0
  return <>
    <div className="section-h" style={{ marginTop: 26 }}><h2>{t('Change a coin\'s basket')}</h2><span className="muted">{t('drop, add, swap; checked on Jupiter before it is written')}</span></div>
    <div className="add-quote" style={{ borderColor: 'color-mix(in srgb, #a78bfa 45%, var(--line))' }}>
      <div className="hstack wrapx" style={{ gap: 10, alignItems: 'center' }}>
        <label className="lbl" style={{ flex: 1, minWidth: 220 }}>{t('Coin')}<select className="inp" value={mint} onChange={e => reset(e.target.value)}>{d.coins.map(c => <option key={c.mint} value={c.mint}>{c.symbol} · {c.assets.length} {t('assets')} · {short(c.mint)}{c.hidden ? ` · ${t('hidden')}` : ''}</option>)}</select></label>
        {coin ? <div className="hstack" style={{ gap: 8, alignItems: 'center' }}>{coin.image ? <img src={coin.image} alt="" width={34} height={34} style={{ borderRadius: 9, objectFit: 'cover' }} /> : null}<div style={{ display: 'flex', flexDirection: 'column' }}><b>{coin.symbol} <small className="muted">/ {coin.quoteTicker}</small></b><small className="muted">{coin.changedAt ? t('basket changed {t} ago', { t: ago(coin.changedAt) }) : t('basket unchanged since launch')} · <Link to={`/t/${coin.pool}`}>{t('coin page')} →</Link></small></div></div> : null}
      </div>
      {coin ? <>
        <div className="fine" style={{ marginTop: 4 }}><b>{t('In the basket now')}</b> · {t('{n} assets · {a} route, {p} paused', { n: coin.assets.length, a: coin.assets.filter(a => a.tradable === true).length, p: coin.assets.filter(a => a.tradable === false).length })} · {t('click one to drop it')}{coin.assets.some(a => a.tradable === false) ? <> · <button type="button" className="linkish" onClick={() => setDrop(dd => [...new Set([...dd, ...coin.assets.filter(a => a.tradable === false).map(a => a.mint)])])}>{t('drop every paused one')}</button></> : null}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{coin.assets.map(a => { const dropping = drop.includes(a.mint); return <button key={a.mint} type="button" className={`chip-sm ${dropping ? '' : 'on'}`} onClick={() => setDrop(dd => dropping ? dd.filter(m => m !== a.mint) : [...dd, a.mint])} title={`${a.name || a.ticker} · ${a.mint}${a.tradableError ? ` · ${a.tradableError}` : ''}${a.inCatalog ? '' : ` · ${t('no longer in the catalog')}`}`} style={dropping ? { textDecoration: 'line-through', opacity: .5 } : undefined}><QuoteAvatar ticker={a.ticker} icon={a.icon} size={18} /><b>{a.ticker}</b><Route a={a} />{dropping ? <span aria-hidden>✕</span> : null}</button> })}</div>
        {add.length ? <><div className="fine"><b>{t('Adding')}</b> · {t('click one to take it back out')}</div><div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{add.map(m => { const a = catalog.get(m); return a ? <button key={m} type="button" className="chip-sm on" style={{ borderColor: 'var(--up)' }} onClick={() => setAdd(x => x.filter(y => y !== m))} title={`${a.name} · ${a.mint}`}><QuoteAvatar ticker={a.ticker} icon={a.icon} size={18} /><b>+ {a.ticker}</b><Route a={a} /></button> : null })}</div></> : null}
        <div className="fine"><b>{t('Add from the catalog')}</b> · {t('Ember picks first, then what routes')}</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><input className="inp" placeholder={t('Search a ticker, name, or mint…')} value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1, minWidth: 200 }} /><span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap', color: over ? 'var(--down)' : undefined }}>{t('{n}/{max} · {s} stocks · {e} extras · {p} picks', { n: wanted.length, max: d.limits.total, s: nStocks, e: nExtras, p: nPicks })}</span></div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 180, overflowY: 'auto' }}>{candidates.slice(0, 120).map(a => <button key={a.mint} type="button" className="chip-sm" disabled={a.tradable === false} onClick={() => setAdd(x => [...x, a.mint])} title={`${a.name} · ${a.mint}${a.tradableError ? ` · ${a.tradableError}` : ''}`} style={a.tradable === false ? { opacity: .45 } : undefined}><QuoteAvatar ticker={a.ticker} icon={a.icon} size={18} /><b>{a.ticker}</b>{a.custom ? <small style={{ color: '#a78bfa' }}>★</small> : null}<Route a={a} /></button>)}{!candidates.length ? <span className="muted" style={{ fontSize: 13 }}>{t('No match')}</span> : null}</div>
        {over ? <div className="note" style={{ borderColor: 'color-mix(in srgb, var(--down) 45%, var(--line))' }}>{t('Over the limits: up to {s} stocks, {e} extras and {n} assets in total. Ember picks only count against the total.', { s: d.limits.stocks, e: d.limits.extras, n: d.limits.total })}</div> : null}
        <div className="hstack wrapx" style={{ gap: 8 }}>
          <button type="button" className="btn btn-ghost" disabled={!dirty || over || Boolean(busy)} onClick={() => void run(false)}>{busy === 'check' ? <span className="spin" /> : '🔎'} {t('Check on Jupiter (sign)')}</button>
          <button type="button" className="btn btn-cta" disabled={!dirty || over || Boolean(busy)} onClick={() => void run(true)}>{busy === 'apply' ? <><span className="spin" />{t('Writing…')}</> : t('Apply the new basket (sign with admin wallet)')}</button>
          {dirty ? <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => reset(mint)}>{t('Reset')}</button> : null}
        </div>
        {plan ? <div className="fine">{t('keep {k} · add {a} · drop {d}', { k: plan.keep.length, a: plan.added.length, d: plan.dropped.length })}{plan.errors.length ? <> · <span style={{ color: 'var(--down)' }}>{plan.errors.join(' · ')}</span></> : null}</div> : null}
        {out ? <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.45, maxHeight: 300, overflow: 'auto', background: 'var(--sur3)', padding: 10, borderRadius: 10, margin: 0 }}>{out}</pre> : null}
        <div className="fine">{t('The same change from a shell: npm run basket:set -- {m} --replace OLD=NEW --go (or --add, --drop). Shares already booked for a dropped asset stay booked and claimable; only the next rounds change.', { m: coin.mint })}</div>
      </> : null}
    </div>
  </>
}

/** Admin-only. Reached at /admin/basket (optionally ?coin=<mint>); renders nothing useful for non-admin wallets. */
/** 🧺 Manual delivery (ui.90): push every waiting claim of a coin (or all coins) below the automatic floors. Preview first, then sign to send. */
function PushWaiting({ d, owner }: { d: BasketAdmin; owner: string }) {
  const wallet = useWallet(); const { push } = useToast()
  const [mint, setMint] = useState('all'); const [walletMin, setWalletMin] = useState('2'); const [minUsd, setMinUsd] = useState('0'); const [ataMin, setAtaMin] = useState('0'); const [wallets, setWallets] = useState(''); const [busy, setBusy] = useState(''); const [out, setOut] = useState(''); const [last, setLast] = useState<{ ok: boolean; result: string } | null>(null); const [job, setJob] = useState('')
  const follow = async (job: string, go: boolean) => { // the push runs on the server; poll it until it is done
    setJob(job); try { for (let i = 0; i < 7200; i++) { await new Promise(r => setTimeout(r, 3000)); let j: BasketPushJob | null = null; try { j = await api.adminBasketPush(owner, job) } catch { continue } setOut(`${j.done ? (j.ok ? (go ? '✅' : '👀') : '✗') : '⏳'} ${j.done ? j.result : t('running…')}\n${j.lines.join('\n')}`); if (j.done) { setLast({ ok: j.ok, result: j.result }); push({ kind: j.ok ? 'ok' : 'bad', text: j.result }); return } } } finally { setJob('') }
  }
  const run = async (go: boolean) => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return }
    if (go && !window.confirm(t('Send every waiting delivery now? The platform pays the token-account rent listed in the preview. Nothing is ever sent twice.'))) return
    setBusy(go ? 'go' : 'dry'); setOut(''); if (go) setLast(null)
    try { const r = await signOp(wallet, 'basket-push', owner, mint, { go, walletMinUsd: Number(walletMin) || 0, minUsd: Number(minUsd) || 0, ataMinUsd: Number(ataMin) || 0, wallets: wallets.split(/[,\s]+/).filter(Boolean) }); setOut(`⏳ ${r.result}`); if (r.ok && r.job) await follow(String(r.job), go); else { setLast({ ok: false, result: r.result }); push({ kind: 'bad', text: r.result }) } }
    catch (e) { const msg = String((e as Error)?.message || e); setOut(`✗ ${msg}`); push({ kind: 'bad', text: msg }) } finally { setBusy('') }
  }
  return <>
    <div className="section-h" style={{ marginTop: 26 }}><h2>{t('Push waiting claims')}</h2><span className="muted">{t('deliver what holders are still owed, below the automatic floors; the platform pays the rent')}</span></div>
    <div className="add-quote" style={{ borderColor: 'color-mix(in srgb, var(--teal) 45%, var(--line))' }}>
      <p className="fine" style={{ margin: '0 0 10px' }}>{t('The hourly round only pushes shares worth ${a} or more (or ${b} when a token account has to be created); smaller shares wait for the holder to claim, and claiming 30 assets costs more rent than they are worth. This sends them anyway, wallet by wallet: a wallet gets everything it is owed if the total is at least the wallet floor, and nothing otherwise. Preview first: it lists wallets, deliveries, value and rent. Then sign to send. Every transaction is booked the moment it lands and shows in the holder\'s bell; Stop ends a running push after the transaction in flight.', { a: d.pushMinUsd ?? 1, b: d.ataMinUsd ?? 5 })}</p>
      <div className="hstack wrapx" style={{ gap: 10, alignItems: 'flex-end' }}>
        <label className="lbl" style={{ minWidth: 200 }}>{t('Coin')}<select className="inp" value={mint} onChange={e => setMint(e.target.value)}><option value="all">{t('Every Stock Basket coin')}</option>{d.coins.map(c => <option key={c.mint} value={c.mint}>{c.symbol} · {short(c.mint)}</option>)}</select></label>
        <label className="lbl" style={{ width: 120 }}>{t('Wallet floor $')}<input className="inp" value={walletMin} onChange={e => setWalletMin(e.target.value)} inputMode="decimal" title={t('A wallet is delivered to only if everything it is owed adds up to this much')} /></label>
        <label className="lbl" style={{ width: 130 }}>{t('Floor (account exists) $')}<input className="inp" value={minUsd} onChange={e => setMinUsd(e.target.value)} inputMode="decimal" /></label>
        <label className="lbl" style={{ width: 150 }}>{t('Floor (account to create) $')}<input className="inp" value={ataMin} onChange={e => setAtaMin(e.target.value)} inputMode="decimal" /></label>
        <label className="lbl" style={{ flex: 1, minWidth: 220 }}>{t('Only these wallets (optional, comma-separated)')}<input className="inp" value={wallets} onChange={e => setWallets(e.target.value)} placeholder={t('empty: every holder owed')} /></label>
        <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => void run(false)}>{busy === 'dry' ? t('Checking…') : `👀 ${t('Preview')}`}</button>
        <button type="button" className="btn btn-cta" disabled={Boolean(busy) || !last?.ok} onClick={() => void run(true)} title={!last?.ok ? t('Preview first') : ''}>{busy === 'go' ? t('Sending…') : `🧺 ${t('Push now (sign)')}`}</button>
        {job ? <button type="button" className="btn btn-ghost" onClick={async () => { try { const r = await signOp(wallet, 'basket-push', owner, '-', { stop: true }); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } }}>⏹ {t('Stop')}</button> : null}
      </div>
      {out ? <pre className="fine" style={{ whiteSpace: 'pre-wrap', marginTop: 10 }}>{out}</pre> : null}
      <div className="fine" style={{ marginTop: 8 }}>{t('From a shell: npm run basket:push -- <coin>|all [--wallet-min-usd 2] [--min-usd X] [--ata-min-usd Y] [--wallet W] --go · --stop · --reconcile')}</div>
    </div>
  </>
}
export default function AdminBasketPage() {
  useDocumentTitle(`Basket catalog · ${config.siteName}`)
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''
  const me = usePoll(() => api.adminMe(owner), 60_000, [owner], Boolean(owner))
  const data = usePoll(() => api.adminBasket(owner), 60_000, [owner, Boolean(me.data?.admin)], Boolean(owner && me.data?.admin))
  const [params] = useSearchParams(); const preselect = params.get('coin') || ''
  if (!owner) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="wallet" size={30} /><h3>{t('Connect your admin wallet')}</h3><p>{t('This page is for Ember admins only.')}</p></div></div>
  if (me.data && !me.data.admin) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="info" size={30} /><h3>{t('Admins only')}</h3><p>{t('This wallet is not on the admin list.')}</p></div></div>
  const d = data.data
  return <div className="wrap page redesigned-page">
    <div className="page-heading"><div><span className="eyebrow">{t('ADMIN')}</span><h1>🧺 {t('Basket catalog & coins')}<span className="coral-dot">.</span></h1><p>{t('Add tokens to the Stock Basket menu, take them out again, and change what any basket coin buys. Live the moment you sign. No redeploy, no restart.')}</p></div><div className="hstack" style={{ gap: 8 }}><Link className="btn btn-ghost btn-sm" to="/admin/logos">{t('Pair tokens & logos')}</Link><Link className="btn btn-ghost btn-sm" to="/admin/fomo">fomode👀</Link></div></div>
    <AddToken owner={owner} onAdded={data.refresh} />
    {!d ? <div className="fine" style={{ marginTop: 16 }}>{data.error ? `✗ ${data.error}` : t('Loading…')}</div> : <>
      <Catalog d={d} owner={owner} onChanged={data.refresh} />
      <CoinEditor d={d} owner={owner} preselect={preselect} onSaved={data.refresh} />
      <PushWaiting d={d} owner={owner} />
      <div className="fine" style={{ marginTop: 16 }}>{t('Catalog file on the server: {f}. The same store from a shell: npm run basket:catalog (list, add <mint> --go, remove <ticker> --go).', { f: d.file })}</div>
    </>}
  </div>
}
