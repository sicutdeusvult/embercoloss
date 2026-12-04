import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type FomoAdminCoin, type FomoAdminLaunched, type FomoAdminTrader } from '../lib/api'
import { FomoPic } from '../components/Launch'
import { Glyph } from '../components/redesign/Glyph'
import { config } from '../lib/config'
import { useDocumentTitle, usePoll, useToast } from '../lib/hooks'
import { t } from '../lib/i18n'
import { ago, short } from '../lib/format'

/* 👀 /admin/fomo: the fomode trader directory, editable. Every save is a message signed by the admin wallet and verified server-side
   (same scheme as the pair-logo page). A wallet change alone only affects future launches; ticking "re-pin" also moves the coins already
   launched for that handle to the corrected wallet (future payouts, and the graduation airdrop when its snapshot still names the old one).
   The pause switch is what "paused" on the site follows (open by default since ui.66): it is written to the registry file, so it survives a redeploy. */

const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
async function signOp(wallet: ReturnType<typeof useWallet>, op: string, owner: string, key: string, extra: Record<string, unknown>) {
  const message = `Ember · admin op · ${op} · ${key} · ${owner} · ${Math.floor(Date.now() / 60000)}`
  const sig = await wallet.signMessage!(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58')
  return api.adminOp(op, { wallet: owner, signature: bs58.encode(sig), message, mint: key, ...extra })
}
const useSigner = (owner: string) => {
  const wallet = useWallet(); const { push } = useToast()
  return async (op: string, key: string, extra: Record<string, unknown>) => {
    if (!wallet.signMessage) { push({ kind: 'bad', text: t('Connect the admin wallet first.') }); return null }
    try { const r = await signOp(wallet, op, owner, key, extra); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); return r } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }); return null }
  }
}

function CoinChips({ coins }: { coins: FomoAdminCoin[] }) {
  if (!coins.length) return <small className="af-nocoins">{t('no coin launched for this handle yet')}</small>
  return <div className="af-coins">{coins.map(c => <Link key={c.pool} to={`/t/${c.mint}`} className={`af-coin${c.differs ? ' differs' : ''}`} title={c.differs ? t('This coin still pays {w}. Save with re-pin to move it.', { w: c.fomoWallet }) : t('This coin pays the wallet on file.')}>${c.symbol}{c.differs ? <b>⚠ {short(c.fomoWallet)}</b> : <i>✓</i>}</Link>)}</div>
}

/** One registry row: the wallet (and name, picture, note) editable in place, Save signs `fomo-set`, Remove signs `fomo-remove`. */
function TraderRow({ x, owner, onSaved }: { x: FomoAdminTrader; owner: string; onSaved: () => void }) {
  const sign = useSigner(owner)
  const [f, setF] = useState({ wallet: x.wallet, name: x.name || '', pic: x.pic || '', note: x.note || '' }); const [more, setMore] = useState(false); const [busy, setBusy] = useState(''); const [repin, setRepin] = useState(true)
  const dirty = f.wallet.trim() !== x.wallet || f.name !== (x.name || '') || f.pic !== (x.pic || '') || f.note !== (x.note || '')
  const walletOk = ADDR.test(f.wallet.trim()); const walletChanged = f.wallet.trim() !== x.wallet; const differing = x.coins.filter(c => c.differs || (walletChanged && c.fomoWallet !== f.wallet.trim())).length
  const save = async () => { setBusy('save'); const r = await sign('fomo-set', x.handle, { handle: x.handle, traderWallet: f.wallet.trim(), name: f.name, pic: f.pic, note: f.note, repin: repin && walletOk }); setBusy(''); if (r?.ok) onSaved() }
  const remove = async () => { if (!window.confirm(t('Remove @{h} from the directory? Coins already launched for the handle keep paying the wallet pinned at their launch.', { h: x.handle }))) return; setBusy('remove'); const r = await sign('fomo-remove', x.handle, { handle: x.handle }); setBusy(''); if (r?.ok) onSaved() }
  return <div className={`af-row${dirty ? ' dirty' : ''}`}>
    <a href={`https://x.com/${x.handle}`} target="_blank" rel="noreferrer" className="af-who"><FomoPic pic={x.pic || ''} name={x.name || x.handle} size={40} /><span><b>{x.name || x.handle}</b><small>@{x.handle}{x.clan ? ` · ${x.clan}${x.clanRank ? ` #${x.clanRank}` : ''}` : ''}{x.followers ? ` · ${Number(x.followers).toLocaleString()} ${t('followers')}` : ''}</small></span></a>
    <label className="af-wallet"><span>{t('Wallet paid')}</span><input className={`inp mono${f.wallet.trim() && !walletOk ? ' bad' : ''}`} value={f.wallet} onChange={e => setF(s => ({ ...s, wallet: e.target.value }))} spellCheck={false} placeholder={t('Solana address from fomo.family')} /></label>
    <div className="af-side">
      <CoinChips coins={x.coins} />
      {x.coins.length && walletChanged ? <label className="af-repin"><input type="checkbox" checked={repin} onChange={e => setRepin(e.target.checked)} /><span>{t('Re-pin {n} launched coin(s) to this wallet', { n: x.coins.filter(c => c.fomoWallet !== f.wallet.trim()).length })}</span></label> : differing ? <label className="af-repin warn"><input type="checkbox" checked={repin} onChange={e => setRepin(e.target.checked)} /><span>{t('{n} coin(s) still pay another wallet: Save with re-pin to move them', { n: differing })}</span></label> : null}
    </div>
    <div className="af-actions">
      <button type="button" className="btn btn-cta btn-sm" disabled={Boolean(busy) || (!dirty && !differing) || !walletOk} onClick={save}>{busy === 'save' ? <span className="spin" /> : t('Save')}</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMore(m => !m)} aria-expanded={more}>{more ? t('Less') : t('More')}</button>
      <button type="button" className="btn btn-ghost btn-sm af-remove" disabled={Boolean(busy)} onClick={remove}>{busy === 'remove' ? <span className="spin" /> : t('Remove')}</button>
    </div>
    {more ? <div className="af-more">
      <label className="lbl">{t('Name')}<input className="inp" value={f.name} onChange={e => setF(s => ({ ...s, name: e.target.value }))} /></label>
      <label className="lbl">{t('Picture (https)')}<input className="inp" value={f.pic} onChange={e => setF(s => ({ ...s, pic: e.target.value }))} placeholder="https://…jpg" /></label>
      <label className="lbl">{t('Note')}<input className="inp" value={f.note} onChange={e => setF(s => ({ ...s, note: e.target.value }))} placeholder={t('e.g. wallet re-checked on fomo.family on 21 Sep')} /></label>
      <small className="muted">{x.updatedAt ? t('updated {a} ago', { a: ago(x.updatedAt) }) : ''}{x.by ? ` · ${t('by')} ${x.by.length > 20 ? short(x.by) : x.by}` : ''}{x.coins.some(c => c.history?.length) ? ` · ${t('re-pinned before')}: ${x.coins.flatMap(c => (c.history || []).map(h => `${c.symbol} ${short(h.from)} → ${short(h.to)} (${ago(h.at)})`)).join(', ')}` : ''}</small>
    </div> : null}
  </div>
}

function AddTrader({ owner, onAdded }: { owner: string; onAdded: () => void }) {
  const sign = useSigner(owner); const [f, setF] = useState({ handle: '', wallet: '', name: '', pic: '', followers: '', clan: '', clanRank: '', note: '' }); const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF(s => ({ ...s, [k]: v }))
  const ok = /^@?[A-Za-z0-9_]{1,30}$/.test(f.handle.trim()) && ADDR.test(f.wallet.trim())
  const add = async () => { setBusy(true); const h = f.handle.trim().replace(/^@/, ''); const r = await sign('fomo-set', h, { handle: h, traderWallet: f.wallet.trim(), name: f.name, pic: f.pic, followers: f.followers ? Number(f.followers.replace(/[,\s]/g, '')) : undefined, clan: f.clan, clanRank: f.clanRank ? Number(f.clanRank) : undefined, note: f.note, repin: true }); setBusy(false); if (r?.ok) { setF({ handle: '', wallet: '', name: '', pic: '', followers: '', clan: '', clanRank: '', note: '' }); onAdded() } }
  return <div className="add-quote af-add">
    <div className="th2"><span>➕</span>{t('Add a trader')}</div>
    <div className="fine">{t('The handle is the FOMO username (their X handle). The wallet is the Solana address fomo.family shows on the profile, copied, never typed from memory: it is the wallet every fomode coin for this handle will pay.')}</div>
    <div className="grid3">
      <label className="lbl">{t('Handle')}<input className="inp" placeholder="unipcs" value={f.handle} onChange={e => set('handle', e.target.value)} /></label>
      <label className="lbl">{t('Wallet')}<input className="inp mono" placeholder="FJDy…Z7Q1" value={f.wallet} onChange={e => set('wallet', e.target.value)} spellCheck={false} /></label>
      <label className="lbl">{t('Name')}<input className="inp" placeholder={t('as shown on fomo.family')} value={f.name} onChange={e => set('name', e.target.value)} /></label>
      <label className="lbl">{t('Picture (https)')}<input className="inp" placeholder="https://…jpg" value={f.pic} onChange={e => set('pic', e.target.value)} /></label>
      <label className="lbl">{t('Followers')}<input className="inp" inputMode="numeric" placeholder="676611" value={f.followers} onChange={e => set('followers', e.target.value)} /></label>
      <label className="lbl">{t('Clan')} · #<input className="inp" placeholder="Fantom Troupe" value={f.clan} onChange={e => set('clan', e.target.value)} /></label>
    </div>
    <label className="lbl">{t('Note')}<input className="inp" placeholder={t('optional, for the team')} value={f.note} onChange={e => set('note', e.target.value)} /></label>
    <button type="button" className="btn btn-cta" disabled={busy || !ok} onClick={add}>{busy ? <><span className="spin" />{t('Signing…')}</> : t('Add (sign with admin wallet)')}</button>
  </div>
}

/** Many wallets at once: one `handle wallet` per line. Signed once as `fomo-bulk`. */
function BulkFix({ owner, onDone }: { owner: string; onDone: () => void }) {
  const sign = useSigner(owner); const [text, setText] = useState(''); const [repin, setRepin] = useState(true); const [busy, setBusy] = useState(false); const [out, setOut] = useState<string[]>([])
  const rows = useMemo(() => text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const [h, w, ...rest] = l.split(/[\s,;]+/); return { handle: String(h || '').replace(/^@/, ''), wallet: String(w || ''), note: rest.join(' ') } }), [text])
  const bad = rows.filter(r => !/^[A-Za-z0-9_]{1,30}$/.test(r.handle) || !ADDR.test(r.wallet))
  const run = async () => { setBusy(true); setOut([]); const r = await sign('fomo-bulk', 'bulk', { rows: rows.map(x => ({ handle: x.handle, wallet: x.wallet, ...(x.note ? { note: x.note } : {}) })), repin }); setBusy(false); if (r) { setOut(r.lines || []); if (r.ok) { setText(''); onDone() } else onDone() } }
  return <div className="add-quote af-bulk">
    <div className="th2"><span>📋</span>{t('Fix many wallets at once')}</div>
    <div className="fine">{t('One trader per line: handle, a space, the corrected wallet (an optional note after it). Traders not in the directory yet are added; the others get the new wallet.')}</div>
    <textarea className="inp mono" rows={5} value={text} onChange={e => setText(e.target.value)} placeholder={'unipcs FJDy9FDRy6bwGEUKuAC98bUtN8MkpE2pT7Dj7HE3Z7Q1\ntheveeman EYveLtK4M3PsNnzH6zAGQgLnCGb2CqFqkKnEoNtRirDX re-checked 21 Sep'} spellCheck={false} />
    <div className="af-bulk-foot">
      <label className="af-repin"><input type="checkbox" checked={repin} onChange={e => setRepin(e.target.checked)} /><span>{t('Also re-pin coins already launched for these handles')}</span></label>
      <span className="muted">{rows.length ? (bad.length ? t('{n} line(s) are not "handle wallet": {s}', { n: bad.length, s: bad.slice(0, 3).map(b => b.handle || '?').join(', ') }) : t('{n} line(s) ready', { n: rows.length })) : ''}</span>
      <button type="button" className="btn btn-cta" disabled={busy || !rows.length || bad.length > 0} onClick={run}>{busy ? <><span className="spin" />{t('Signing…')}</> : t('Apply {n} (sign with admin wallet)', { n: rows.length })}</button>
    </div>
    {out.length ? <pre className="mono af-out">{out.join('\n')}</pre> : null}
  </div>
}

/** Every fomode coin on file with its state, and the two bulk actions: remove them all from the whole site (Ember's "delete": the token stays
 *  on-chain, every page and list forgets it, its own page 404s) with their payouts paused, or bring them all back. */
function LaunchedCoins({ coins, owner, onDone }: { coins: FomoAdminLaunched[]; owner: string; onDone: () => void }) {
  const sign = useSigner(owner); const [busy, setBusy] = useState(''); const [pausePayouts, setPausePayouts] = useState(true); const [out, setOut] = useState<string[]>([])
  const hidden = coins.filter(c => c.hidden).length; const visible = coins.length - hidden
  const hideAll = async () => { if (!window.confirm(t('Remove all {n} fomode coins from the whole site? Markets, Cooking, search, the live feed, stats, the leaderboard and their own pages (404). {p}', { n: coins.length, p: pausePayouts ? t('Their payouts stop too: the pot keeps accumulating, nothing reaches a wallet until they are brought back or re-pinned.') : t('The keeper keeps paying their pinned wallets.') }))) return; setBusy('hide'); const r = await sign('fomo-hide-all', '-', { pausePayouts }); setBusy(''); if (r) { setOut(r.lines || []); onDone() } }
  const unhideAll = async () => { if (!window.confirm(t('Bring all {n} fomode coins back on the site and resume the payouts this panel paused?', { n: coins.length }))) return; setBusy('unhide'); const r = await sign('fomo-unhide-all', '-', {}); setBusy(''); if (r) { setOut(r.lines || []); onDone() } }
  return <section className="af-launched">
    <div className="section-h"><h2>{t('Launched fomode coins')}</h2><span className="muted">{coins.length ? t('{v} on the site · {h} hidden · {p} with payouts paused', { v: visible, h: hidden, p: coins.filter(c => c.paused).length }) : t('none yet')}</span></div>
    {coins.length ? <div className="af-lc-list">{coins.map(c => <div key={c.pool} className={`af-lc${c.hidden ? ' hidden' : ''}`}><Link to={`/t/${c.mint}`} className="af-lc-id"><b>${c.symbol}</b><small>{c.name || ''}</small></Link><span className="af-lc-to">→ @{c.handle} <span className="mono muted">{short(c.wallet)}</span></span><span className="af-lc-tags">{c.hidden ? <i className="off">{t('hidden')}</i> : <i className="on">{t('on the site')}</i>}{c.paused ? <i className="off">{t('payouts paused')}</i> : <i>{t('paying')}</i>}{c.graduated ? <i>{t('graduated')}</i> : null}</span></div>)}</div> : null}
    {coins.length ? <div className="af-danger">
      <div><b>{t('Remove every fomode coin from the site')}</b><small>{t('Ember cannot delete a token from the chain; this makes the whole site forget them (their pages answer 404) until you bring them back. Per coin: the admin panel on its page.')}</small><label className="af-repin"><input type="checkbox" checked={pausePayouts} onChange={e => setPausePayouts(e.target.checked)} /><span>{t('Also pause their payouts (the pot keeps accumulating; a graduation airdrop waits)')}</span></label></div>
      <div className="af-danger-btns"><button type="button" className="btn btn-cta af-remove-all" disabled={Boolean(busy) || !visible} onClick={hideAll}>{busy === 'hide' ? <span className="spin" /> : t('Remove all {n} from the site (sign)', { n: coins.length })}</button><button type="button" className="btn btn-ghost" disabled={Boolean(busy) || !hidden} onClick={unhideAll}>{busy === 'unhide' ? <span className="spin" /> : t('Bring them back (sign)')}</button></div>
      {out.length ? <pre className="mono af-out">{out.join('\n')}</pre> : null}
    </div> : null}
  </section>
}

export default function AdminFomoPage() {
  useDocumentTitle(`fomode👀 admin · ${config.siteName}`)
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || (config.demo ? 'DemoAdmin' : '') /* demo: the page is viewable, every op answers "read-only here" */
  const me = usePoll(() => api.adminMe(owner), 60_000, [owner], Boolean(owner))
  const [q, setQ] = useState(''); const [limit, setLimit] = useState(60)
  const dir = usePoll(() => api.adminFomoTraders(owner, q), 30_000, [owner, q], Boolean(owner && me.data?.admin))
  const sign = useSigner(owner); const [pausing, setPausing] = useState(false)
  const clearAll = async () => { const n = d?.total || 0; const typed = window.prompt(t('This empties the whole directory: all {n} traders. A dated backup is written on the server first (restore: npm run fomo:add -- --from-json <backup>). Coins already launched keep their pinned wallet. Type DELETE to confirm.', { n })); if (typed !== 'DELETE') return; setPausing(true); const r = await sign('fomo-clear', '-', {}); setPausing(false); if (r?.ok) void dir.refresh() }
  const togglePause = async (paused: boolean) => { if (!window.confirm(paused ? t('Pause fomode? The module shows as paused and no new fomode launch is accepted. Coins already launched keep paying.') : t('Reopen fomode? New fomode launches are accepted again from the directory as it is now.'))) return; setPausing(true); const r = await sign('fomo-pause', '-', { paused }); setPausing(false); if (r?.ok) void dir.refresh() }
  if (!owner) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="wallet" size={30} /><h3>{t('Connect your admin wallet')}</h3><p>{t('This page is for Ember admins only.')}</p></div></div>
  if (me.data && !me.data.admin) return <div className="wrap page redesigned-page"><div className="market-empty"><Glyph name="info" size={30} /><h3>{t('Admins only')}</h3><p>{t('This wallet is not on the admin list.')}</p></div></div>
  const d = dir.data; const pause = d?.pause; const differing = (d?.traders || []).reduce((n, x) => n + x.coins.filter(c => c.differs).length, 0)
  return <div className="wrap page redesigned-page admin-fomo">
    <div className="page-heading"><div><span className="eyebrow">{t('ADMIN')}</span><h1>fomode👀 {t('directory')}<span className="coral-dot">.</span></h1><p>{t('The traders a fomode coin can pay, and the wallet each one is paid at. Change a wallet, add or remove a trader, pause the module. Every save is signed by your admin wallet and is live at once.')}</p></div><div className="af-links"><Link to="/fomo" className="btn btn-ghost btn-sm">{t('Leaderboard')} →</Link><Link to="/admin/logos" className="btn btn-ghost btn-sm">{t('Pair logos')} →</Link></div></div>

    <section className={`af-pause${pause?.paused ? ' on' : ''}`}>
      <div><b>{pause?.paused ? `⏸ ${t('fomode👀 is PAUSED')}` : `▶ ${t('fomode👀 is OPEN')}`}</b><small>{pause?.paused ? t('Shown as paused everywhere; the studio refuses a fomode launch; coins already launched keep paying their trader.') : t('The studio accepts fomode launches from the directory as it is now.')}{pause ? ` · ${pause.source === 'admin' ? t('set from this panel {a} ago', { a: ago(pause.at) }) : pause.source === 'env' ? t('server default (SOLANA_FOMO_PAUSED)') : t('demo')}` : ''}</small></div>
      <button type="button" className={`btn ${pause?.paused ? 'btn-cta' : 'btn-ghost'}`} disabled={pausing || !pause} onClick={() => togglePause(!pause?.paused)}>{pausing ? <span className="spin" /> : pause?.paused ? t('Reopen fomode (sign)') : t('Pause fomode (sign)')}</button>
    </section>

    {d ? <div className="af-stats"><span><b>{d.total}</b> {t('traders on file')}</span><span><b>{d.launched}</b> {t('fomode coins launched')}</span><span className={differing ? 'warn' : ''}><b>{differing}</b> {t('coin(s) pinned to a wallet that differs from the directory')}</span>{d.orphans.length ? <span className="warn"><b>{d.orphans.length}</b> {t('launched coin(s) whose handle is not on file')}</span> : null}</div> : null}

    {d ? <LaunchedCoins coins={d.coins || []} owner={owner} onDone={() => void dir.refresh()} /> : null}

    <div className="af-grid"><AddTrader owner={owner} onAdded={() => void dir.refresh()} /><BulkFix owner={owner} onDone={() => void dir.refresh()} /></div>

    <div className="section-h af-traders-h" style={{ marginTop: 22 }}><h2>{t('Traders')}</h2><span className="muted">{t('search a handle, a name, a wallet, a clan or a coin')}</span>{d?.total ? <button type="button" className="btn btn-ghost btn-sm af-clear" disabled={pausing} onClick={clearAll}>{t('Delete all {n} traders (sign)', { n: d.total })}</button> : null}</div>
    <label className="market-search af-search"><Glyph name="search" size={16} /><input aria-label={t('Search')} placeholder={t('unipcs, Dabal, FJDy…, $VEESZN')} value={q} onChange={e => { setQ(e.target.value); setLimit(60) }} /></label>
    {dir.error ? <div className="empty"><b>{dir.error}</b></div> : !d ? <div className="fine">{t('Loading…')}</div> : <>
      {d.orphans.length ? <div className="af-orphans"><b>{t('Launched for a handle that is not on file any more')}</b>{d.orphans.map(o => <div key={o.handle} className="af-orphan"><span>@{o.handle} · <span className="mono">{short(o.wallet)}</span></span><CoinChips coins={o.coins} /><small>{t('Add the handle again (with the right wallet) to manage it here.')}</small></div>)}</div> : null}
      <div className="af-list">{d.traders.slice(0, limit).map(x => <TraderRow key={x.handle} x={x} owner={owner} onSaved={() => void dir.refresh()} />)}</div>
      {d.traders.length > limit ? <button type="button" className="btn btn-ghost pair-load-more" onClick={() => setLimit(n => n + 60)}>{t('Show more')}<Glyph name="down" size={15} /></button> : null}
      {!d.traders.length ? <div className="fine">{q ? t('No trader matches {q}', { q }) : t('The directory is empty. Add traders above, or on the server: npm run fomo:add -- --from-json seed/fomo-traders.json')}</div> : null}
      <p className="fine" style={{ marginTop: 14 }}>{t('Registry file')}: <span className="mono">{d.file}</span> · {t('the same file npm run fomo:add writes; npm run fomo:add -- --check audits it.')}</p>
    </>}
  </div>
}
