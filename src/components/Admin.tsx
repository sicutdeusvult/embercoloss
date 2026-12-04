import { useEffect, useMemo, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, EMBER_MINT, MODE_META, type Market, type Quote } from '../lib/api'
import { Link } from 'react-router-dom'
import { t } from '../lib/i18n'
import { Hallmark } from './Curated'
import { usePoll, useToast, useData } from '../lib/hooks'
import { QuoteAvatar } from './ui'
import { usd } from '../lib/format'

const MODES = ['', 'holders', 'burn', 'lotto', 'split', 'keep', 'dip', 'bounty', 'lp', 'booster', 'sister', 'diamond', 'vault', 'perp', 'predict', 'deep', 'basket', 'fomo']

/** 🏛️ ui.84: pass the coin's open Council proposal now, as Ember. Any other module change goes through the shell: npm run council:set. */
function CouncilOverride({ m, owner }: { m: Market; owner: string }) {
  const wallet = useWallet(); const { push } = useToast(); const [busy, setBusy] = useState(false); const [out, setOut] = useState('')
  const st = usePoll(() => api.council(m.pool), 30_000, [m.pool]); const a = st.data?.active
  const setChange = async (change: Record<string, unknown>, label: string) => {
    if (!wallet.signMessage) return; setBusy(true); setOut('')
    try { const message = `Ember · admin op · council-set · ${m.mint} · ${owner} · ${Math.floor(Date.now() / 60000)}`; const sig = await wallet.signMessage(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58'); const r = await api.adminOp('council-set', { wallet: owner, signature: bs58.encode(sig), message, mint: m.mint, change, reason: label }); setOut(`${r.ok ? '✅' : '✗'} ${r.result}`); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); void st.refresh() }
    catch (e) { const msg = String((e as Error)?.message || e); setOut(`✗ ${msg}`); push({ kind: 'bad', text: msg }) } finally { setBusy(false) }
  }
  const custody = async (on: boolean) => { if (!window.confirm(on ? t('Take {s} into custody? From the next round the module side of every fee is booked to the Ember treasury until a CTO passes or you release it. A holders coin is put back on its pair token.', { s: m.symbol }) : t('Release {s} from custody? The module pays out again from the next round.', { s: m.symbol }))) return; const payEmber = !on && m.mode === 'holders' && m.quoteMint !== EMBER_MINT && !m.payMint && window.confirm(t('Did {s} pay its holders in $EMBER before custody? OK restores $EMBER as the pay token; Cancel keeps the pair token.', { s: m.symbol })); await setChange({ type: 'custody', on, resetPay: true, reason: on ? 'the creator left' : '', ...(payEmber ? { payMint: EMBER_MINT } : {}) }, on ? 'the creator left' : 'released') }
  const resetPay = async () => { if (!window.confirm(t('Pay {s} holders in {q} again (no more buying another token for the rewards)?', { s: m.symbol, q: m.quoteTicker }))) return; await setChange({ mode: 'holders', holdersBps: m.holdersBps || 10000, payInQuote: true }, `pay token reset to ${m.quoteTicker}`) }
  const pass = async () => {
    if (!wallet.signMessage || !a) return; if (!window.confirm(t('Pass this proposal now, whatever the tally? {s}: {from} → {to}. Applied at once; the history will say it was set by Ember.', { s: m.symbol, from: a.from.mode, to: a.to.mode || a.to.type || '' }))) return
    setBusy(true); setOut('')
    try { const message = `Ember · admin op · council-pass · ${m.mint} · ${owner} · ${Math.floor(Date.now() / 60000)}`; const sig = await wallet.signMessage(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58'); const r = await api.adminOp('council-pass', { wallet: owner, signature: bs58.encode(sig), message, mint: m.mint }); setOut(`${r.ok ? '✅' : '✗'} ${r.result}`); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); void st.refresh() }
    catch (e) { const msg = String((e as Error)?.message || e); setOut(`✗ ${msg}`); push({ kind: 'bad', text: msg }) } finally { setBusy(false) }
  }
  return <div className="note" style={{ display: 'grid', gap: 6 }}>
    <div style={{ fontWeight: 800 }}>🏛️ {t('Council')}{a ? <span className="muted" style={{ fontWeight: 600 }}> · {t('open: {from} → {to}, {n} votes', { from: a.from.mode, to: a.to.mode || a.to.type || '', n: Object.keys(a.votes || {}).length })}</span> : <span className="muted" style={{ fontWeight: 600 }}> · {t('no open proposal')}</span>}</div>
    {a ? <div className="hstack wrapx" style={{ gap: 8 }}><button type="button" className="btn btn-cta btn-sm" disabled={busy} onClick={() => void pass()}>{busy ? <span className="spin" /> : '🏛️'} {t('Pass it now (sign)')}</button></div> : null}
    <div className="fine">{t('Any module change without a vote, from the shell: npm run council:set -- {m} --mode holders --holders 10000 --go (see scripts/council-admin.mjs for every option). Same rules and same path as a passed vote.', { m: m.mint })}</div>
    <div className="hstack wrapx" style={{ gap: 8, marginTop: 4 }}>
      {!m.custody ? <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void custody(true)}>🛟 {t('Take into custody (creator left)')}</button> : <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void custody(false)}>🛟 {t('Release custody')}</button>}
      {m.mode === 'holders' && m.payMint ? <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void resetPay()}>↩︎ {t('Pay holders in {q} again', { q: m.quoteTicker })}</button> : null}
    </div>
    <div className="fine">{m.custody ? t('🛟 In custody since {d}: the module side of every fee is booked to the Ember treasury until a CTO passes (Council → new creator) or you release it.', { d: new Date(m.custody.at * 1000).toLocaleString() }) : t('Custody: for a coin whose creator left. The module side of every fee goes to the Ember treasury (swept to the platform receiver) until the community votes a CTO; a holders coin is put back on its pair token at the same time. The platform share is unchanged; nothing is paid to any wallet by hand.')}</div>
    {out ? <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: 'var(--sur3)', padding: 10, borderRadius: 10, margin: 0 }}>{out}</pre> : null}
  </div>
}

/** 🎯 ui.78: move a Conviction coin's position from Phoenix to Jupiter. The server runs it (the coin is paused meanwhile); this follows the log. */
function PerpMigration({ m, owner }: { m: Market; owner: string }) {
  const wallet = useWallet(); const { push } = useToast(); const [busy, setBusy] = useState(''); const [out, setOut] = useState(''); const [fast, setFast] = useState(false)
  const st = usePoll(() => api.adminPerpMigration(owner, m.mint), fast ? 4_000 : 60_000, [owner, m.mint, fast], Boolean(owner))
  const d = st.data; useEffect(() => { setFast(Boolean(d?.running)) }, [d?.running])
  if (!d || (!d.plan.ok && !d.migration)) return null
  const run = async (dry: boolean) => {
    if (!wallet.signMessage) return; if (!dry && !window.confirm(t('Close the {s} position on {f} and reopen it on {t}? Its PnL is realized at the close, the coin is paused meanwhile, and the whole equity becomes the new collateral. Nothing goes to holders.', { s: m.symbol, f: d.plan.from || d.venue, t: d.plan.to || 'jupiter' }))) return
    setBusy(dry ? 'dry' : 'go'); setOut('')
    try { const message = `Ember · admin op · perp-migrate · ${m.mint} · ${owner} · ${Math.floor(Date.now() / 60000)}`; const sig = await wallet.signMessage(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58'); const r = await api.adminOp('perp-migrate', { wallet: owner, signature: bs58.encode(sig), message, mint: m.mint, dry, to: d.plan.to || 'jupiter' }); setOut(`${r.ok ? '✅' : '✗'} ${r.result}`); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }); if (r.ok && !dry) setFast(true); void st.refresh() }
    catch (e) { const msg = String((e as Error)?.message || e); setOut(`✗ ${msg}`); push({ kind: 'bad', text: msg }) } finally { setBusy('') }
  }
  const p = d.plan; const mg = d.migration; const done = mg?.stage === 'done'; const stopped = mg && !done && mg.stage !== 'aborted' && !d.running
  return <div className="note" style={{ borderColor: 'color-mix(in srgb, var(--coral) 45%, var(--line))', display: 'grid', gap: 6 }}>
    <div style={{ fontWeight: 800 }}>🎯 {t('Conviction venue')} · {d.venue || '?'}{p.ok ? <> → {p.to}</> : null}{d.running ? <span className="muted" style={{ fontWeight: 600 }}> · {t('migrating…')}</span> : done ? <span style={{ color: 'var(--up)', fontWeight: 600 }}> · {t('moved to {v}', { v: mg?.to || '' })}</span> : stopped ? <span style={{ color: 'var(--down)', fontWeight: 600 }}> · {t('stopped at "{s}"', { s: mg?.stage || '' })}</span> : null}</div>
    {p.ok ? <div className="fine">{p.open ? t('{side} {market} {lev}x on {from}: collateral {c}, equity {e} at the last mark. Moving closes it there (PnL realized), then opens the same side and leverage on {to} with the USDC that comes back, about {x} after the close fee and the 1% cushion. The coin is paused for the duration.', { side: p.side || '', market: p.marketWas || '', lev: p.lev || 0, from: p.from || '', c: usd(p.collateralUsd || 0), e: usd(p.equityUsd || 0), to: p.to || '', x: usd((p.equityUsd || 0) * 0.99) }) : t('No open position on {from}, only a {r} reserve. Moving withdraws it and parks it in the coin\'s {to} wallet.', { from: p.from || '', r: usd(p.reserveUsd || 0), to: p.to || '' })}</div> : done ? null : <div className="fine">{p.why}</div>}
    {mg ? <div className="fine">{t('record')}: {mg.from} → {mg.to} · {t('stage')} {mg.stage} · {t('closed')} {usd(mg.closedUsd)} · {t('arrived')} {usd(mg.arrivedUsd)} · {t('deposited')} {usd(mg.depositedUsd)}{mg.lastError ? <> · <span style={{ color: 'var(--down)' }}>{mg.lastError}</span></> : null}{mg.note ? <> · {mg.note}</> : null}</div> : null}
    {p.ok ? <div className="hstack wrapx" style={{ gap: 8 }}>
      <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy) || d.running} onClick={() => void run(true)}>{busy === 'dry' ? <span className="spin" /> : '🔎'} {t('Preview')}</button>
      <button type="button" className="btn btn-cta btn-sm" disabled={Boolean(busy) || d.running} onClick={() => void run(false)}>{busy === 'go' ? <span className="spin" /> : '🚚'} {stopped ? t('Resume the move (sign)') : t('Move to {v} (sign)', { v: p.to || '' })}</button>
    </div> : null}
    {d.job?.lines?.length ? <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.45, maxHeight: 220, overflow: 'auto', background: 'var(--sur3)', padding: 10, borderRadius: 10, margin: 0 }}>{d.job.lines.join('\n')}{d.job.done && d.job.result ? `\n${d.job.result.ok && d.job.result.stage === 'done' ? '✅ done' : `⏸ stopped${d.job.result.stage ? ` at "${d.job.result.stage}"` : ''}`}${d.job.result.why ? ` · ${d.job.result.why}` : ''}` : ''}</pre> : out ? <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: 'var(--sur3)', padding: 10, borderRadius: 10, margin: 0 }}>{out}</pre> : null}
  </div>
}

/** Shown on a coin page only when the connected wallet is in SOLANA_ADMIN_WALLETS. Every save is a signed message, verified server-side. */
export function AdminPanel({ m }: { m: Market }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const { push } = useToast()
  const me = usePoll(() => api.adminMe(owner), 60_000, [owner], Boolean(owner))
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [uploading, setUploading] = useState(false); const [opBusy, setOpBusy] = useState(''); const [opOut, setOpOut] = useState('')
  const runOp = async (op: string) => { if (!wallet.signMessage) return; setOpBusy(op); setOpOut(''); try { const target = op === 'unwrap' || op === 'tick' ? '-' : op === 'kick-mode' ? m.mode : m.mint; const message = `Ember · admin op · ${op} · ${target} · ${owner} · ${Math.floor(Date.now() / 60000)}`; const sig = await wallet.signMessage(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58'); const r = await api.adminOp(op, { wallet: owner, signature: bs58.encode(sig), message, mint: target === '-' ? undefined : target }); setOpOut(`${r.ok ? '✅' : '✗'} ${r.result}${r.lines?.length ? '\n' + r.lines.join('\n') : ''}`); push({ kind: r.ok ? 'ok' : 'bad', text: r.result }) } catch (e) { setOpOut(`✗ ${String((e as Error)?.message || e)}`) } finally { setOpBusy('') } }
  const [f, setF] = useState({ image: m.image || '', description: m.description || '', website: m.links?.website || '', x: m.links?.x || '', telegram: m.links?.telegram || '', displayMode: (m as { displayMode?: string }).displayMode || '', displayPair: (m as { displayPair?: string }).displayPair || '', displayPairMint: m.displayPairMint || '', curated: Boolean(m.curated), curatedNote: m.curatedNote || '' })
  useEffect(() => { setF({ image: m.image || '', description: m.description || '', website: m.links?.website || '', x: m.links?.x || '', telegram: m.links?.telegram || '', displayMode: (m as { displayMode?: string }).displayMode || '', displayPair: (m as { displayPair?: string }).displayPair || '', displayPairMint: m.displayPairMint || '', curated: Boolean(m.curated), curatedNote: m.curatedNote || '' }) }, [m.pool, m.image, m.description, m.curated, m.curatedNote, m.displayPairMint])
  // ui.79: the pair SHOWN is picked from the registry (with its logo), $EMBER first, then crypto and memes, then SOL / USDC, then the stocks
  const { quotes } = useData()
  const pairOptions = useMemo(() => { const rank = (q: Quote) => q.provider === 'Ember' || q.ticker === 'EMBER' ? 0 : q.group === 'base' ? 2 : q.kind === 'stock' || q.group === 'stocks' ? 3 : 1; return [...quotes].filter(q => q.mint !== m.quoteMint).sort((a, b) => rank(a) - rank(b) || a.ticker.localeCompare(b.ticker)) }, [quotes, m.quoteMint])
  const pickedPair = quotes.find(q => q.mint === f.displayPairMint) || (f.displayPair && !f.displayPairMint ? quotes.find(q => q.ticker.toUpperCase() === f.displayPair.toUpperCase()) : undefined)
  const [hide, setHide] = useState(false)
  if (!owner || !me.data?.admin) return null
  const set = (k: Exclude<keyof typeof f, 'curated'>, v: string) => setF(s => ({ ...s, [k]: v }))
  const upload = async (file: File) => { setUploading(true); try { const r = await api.uploadImage(file); set('image', r.url); push({ kind: 'ok', text: t('Logo uploaded. Press Save to apply.') }) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setUploading(false) } }
  const save = async () => { if (!wallet.signMessage) return; setBusy(true); try { const message = `Ember · admin edit · ${m.mint} · ${owner} · ${Math.floor(Date.now() / 60000)}`; const sig = await wallet.signMessage(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58'); const r = await api.adminEditCoin(m.mint, { wallet: owner, signature: bs58.encode(sig), message, fields: hide ? { ...f, hidden: true, curated: false } : f }); push({ kind: 'ok', text: `${t('Saved: {c}. Live within a minute.', { c: r.changed.join(', ') || t('nothing changed') })}${(r as { note?: string }).note ? ` · ${(r as { note?: string }).note}` : ''}` }) /* 🏷️ ui.300: a listed token names the console fields it has no use for */ } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy(false) } }
  return <div className="ticket keep admin admin-wide" style={{ borderColor: 'color-mix(in srgb, var(--coral) 55%, var(--line))', marginBottom: 14 }}>
    <div className="th2" style={{ cursor: 'pointer' }} onClick={() => setOpen(o => !o)}><span>🛠</span>{t('Admin · edit this coin')}<span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>{open ? t('close') : t('open')}</span></div>
    {open ? <div className="tb" style={{ display: 'grid', gap: 10 }}>
      <div className="fine">{t('Name and ticker are on-chain and cannot change. Everything below is Ember\'s page data. Module and pair here are DISPLAY ONLY. Routing does not change.')}{m.mode === 'fomo' ? <> <Link to="/admin/fomo">👀 {t('fomode directory: change the wallet this coin pays →')}</Link></> : null}{m.mode === 'basket' ? <> <Link to={`/admin/basket?coin=${m.mint}`}>🧺 {t('basket catalog: add tokens and change what this coin buys →')}</Link></> : null}</div>
      <label className="lbl">{t('Logo')}<div className="hstack" style={{ gap: 8, alignItems: 'center' }}>{f.image ? <img src={f.image.startsWith('ipfs://') ? `/api/solana/ipfs-image?uri=${encodeURIComponent(f.image)}` : f.image} alt="" width={40} height={40} style={{ borderRadius: 10, objectFit: 'cover' }} /> : null}<input className="inp" placeholder="https://… or ipfs://…" value={f.image} onChange={e => set('image', e.target.value)} /><label className="btn btn-ghost" style={{ whiteSpace: 'nowrap' }}>{uploading ? t('Uploading…') : t('Upload')}<input type="file" accept="image/*" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file) }} /></label></div></label>
      <label className="lbl">{t('Description')} <span className="muted">({f.description.length}/600)</span><textarea className="inp" rows={3} maxLength={600} value={f.description} onChange={e => set('description', e.target.value)} /></label>
      <div className="grid3">
        <label className="lbl">{t('Website')}<input className="inp" placeholder="https://" value={f.website} onChange={e => set('website', e.target.value)} /></label>
        <label className="lbl">X<input className="inp" placeholder="https://x.com/…" value={f.x} onChange={e => set('x', e.target.value)} /></label>
        <label className="lbl">Telegram<input className="inp" placeholder="https://t.me/…" value={f.telegram} onChange={e => set('telegram', e.target.value)} /></label>
        <label className="lbl">{t('Pair shown (display)')}<div className="hstack" style={{ gap: 8, alignItems: 'center' }}><QuoteAvatar ticker={pickedPair?.ticker || f.displayPair || m.quoteTicker} icon={pickedPair ? pickedPair.icon : m.quoteIcon} override={pickedPair ? pickedPair.iconOverride : m.quoteIconOverride} size={28} /><select className="inp" value={pickedPair?.mint || ''} onChange={e => { const q = quotes.find(x => x.mint === e.target.value); setF(v => ({ ...v, displayPairMint: q?.mint || '', displayPair: q?.ticker || '' })) }}>
          <option value="">{t('(real pair: {q})', { q: m.quoteTicker })}</option>
          {[['ember', t('$EMBER')], ['crypto', t('Crypto & memes')], ['base', 'SOL · USDC'], ['stock', t('Tokenized stocks')]].map(([k, label]) => { const rows = pairOptions.filter(q => (q.provider === 'Ember' || q.ticker === 'EMBER') ? k === 'ember' : q.group === 'base' ? k === 'base' : (q.kind === 'stock' || q.group === 'stocks') ? k === 'stock' : k === 'crypto'); return rows.length ? <optgroup key={k} label={label}>{rows.map(q => <option key={q.mint} value={q.mint}>{q.ticker}{q.name && q.name.toUpperCase() !== q.ticker.toUpperCase() ? ` · ${q.name}` : ''}</option>)}</optgroup> : null })}
        </select></div></label>
        <label className="lbl">{t('Module shown (display)')}<select className="inp" value={f.displayMode} onChange={e => set('displayMode', e.target.value)}>{MODES.map(x => <option key={x} value={x}>{x || t('(real module)')}</option>)}</select></label>
      </div>
      <div className={`admin-curate${f.curated ? ' on' : ''}`}>
        <label className="ac-switch"><input type="checkbox" checked={f.curated} onChange={e => setF(v => ({ ...v, curated: e.target.checked }))} /><Hallmark size={28} /><span><b>{t('Curated by Ember Curve')}</b><small>{t('Gives the coin the mark on every card and lists it on the Curated page.')}</small></span></label>
        {f.curated ? <label className="lbl">{t('Why we curated it')} <span className="muted">({f.curatedNote.length}/280)</span><textarea className="inp" rows={3} maxLength={280} placeholder={t('Shown large on the Curated page. Say what you checked and why it earned the mark.')} value={f.curatedNote} onChange={e => set('curatedNote', e.target.value)} /></label> : null}
      </div>
      <label className={`admin-hide${hide ? ' on' : ''}`}><input type="checkbox" checked={hide} onChange={e => setHide(e.target.checked)} /><span><b>{t('Remove this coin from the whole site')}</b><small>{t('Markets, Cooking, search, the live feed, stats, link previews and its own page. Its holders still get paid. Takes effect in seconds. To bring it back: npm run solana:hide -- {mint} --unhide', { mint: m.mint })}</small></span></label>
      <button type="button" className="btn btn-cta" disabled={busy} onClick={save}>{busy ? <><span className="spin" />{t('Signing…')}</> : t('Save (sign with admin wallet)')}</button>
      <CouncilOverride m={m} owner={owner} />
      {m.mode === 'perp' ? <PerpMigration m={m} owner={owner} /> : null}
      <div className="fine" style={{ marginTop: 6 }}><b>{t('Operations')}</b> · {t('each one is signed and runs on the server right away')}</div>
      <div className="hstack wrapx" style={{ gap: 8 }}>
        <button type="button" className="btn btn-ghost" disabled={Boolean(opBusy)} onClick={() => runOp('kick')}>{opBusy === 'kick' ? <span className="spin" /> : '⚡'} {t('Pay this coin now')}</button>
        <button type="button" className="btn btn-ghost" disabled={Boolean(opBusy)} onClick={() => runOp('kick-mode')} title={t('Claims and runs the round of every live {m} coin, one after the other, the slot ignored. A Gacha coin still needs one pack in its pot.', { m: MODE_META[m.mode].label })}>{opBusy === 'kick-mode' ? <span className="spin" /> : '⚡⚡'} {t('Run every {m} coin now', { m: MODE_META[m.mode].label })}</button>
        <button type="button" className="btn btn-ghost" disabled={Boolean(opBusy)} onClick={() => runOp('claim')}>{opBusy === 'claim' ? <span className="spin" /> : '🧲'} {t('Claim fees now')}</button>
        <button type="button" className="btn btn-ghost" disabled={Boolean(opBusy)} onClick={() => runOp('unwrap')}>{opBusy === 'unwrap' ? <span className="spin" /> : '◎'} {t('Unwrap SOL')}</button>
        <button type="button" className="btn btn-ghost" disabled={Boolean(opBusy)} onClick={() => runOp('tick')}>{opBusy === 'tick' ? <span className="spin" /> : '🔁'} {t('Run a full tick')}</button>
      </div>
      {opOut ? <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.45, maxHeight: 360, overflow: 'auto', background: 'var(--sur3)', padding: 12, borderRadius: 10, margin: 0 }}>{opOut}</pre> : null}
    </div> : null}
  </div>
}
