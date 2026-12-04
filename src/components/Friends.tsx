/* 👾 ui.314 · Friends: the studio section (describe, let the agent draw, pick the supply) and the coin page card (the shelf building in the
   open, the gallery, stake / unstake / reroll / claim from the wallet). Every image is the server's SVG of the on-chain atlas + traits. */
import { useEffect, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type Economics, type FriendsDesign, type FriendsView, type FriendRow, type FriendsWallet, type Market } from '../lib/api'
import { t } from '../lib/i18n'
import { num, short } from '../lib/format'
import { usePoll, useToast } from '../lib/hooks'
import { signBase64, friendlyError } from '../solana/sign'
import type { LaunchForm } from './Launch'

const sample = (id: string, k: number) => `/api/friends/design/${id}/${k}.svg`
const sol = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 3 })} SOL`

/** The studio: the creator describes, the agent draws, the numbers follow the supply. The toll is fixed at 4% and said so. */
export function FriendsConfig({ f, set, econ, creator }: { f: LaunchForm; set: (p: Partial<LaunchForm>) => void; econ: Economics | null; creator: string }) {
  const fr = econ?.friends; const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const d = f.friendsDesignView
  const sizes = fr?.sizes || [16, 24, 32]; const traitsMin = fr?.traitsMin || 2; const traitsMax = fr?.traitsMax || 8; const supplyMin = fr?.supplyMin || 10; const supplyMax = fr?.supplyMax || 2000
  const numbers = (() => { if (!d) return null; const n = f.friendsSupply; const raw = Math.floor(1_000_000_000 / n); const mag = 10 ** Math.max(0, Math.floor(Math.log10(raw)) - 2); const unit = Math.floor(raw / mag) * mag; const mint = (n * (fr?.lamportsPerFriend || 5_500_000) + 900_000 + d.atlasBytes * 6_960) / 1e9; return { unit, deposit: Math.ceil(unit / 0.96), mint, lockedPct: Math.round(unit * n / 1e9 * 10000) / 100 } })()
  const draw = async () => {
    if (!creator) { setErr(t('Connect a wallet first.')); return }
    if (f.friendsDescription.trim().length < 8) { setErr(t('Describe the collection in a sentence or two.')); return }
    setBusy(true); setErr('')
    try { const r = await api.friendsDesign({ creatorWallet: creator, description: f.friendsDescription.trim(), traits: f.friendsTraits, size: f.friendsSize, supply: f.friendsSupply }); set({ friendsDesign: r.design.id, friendsDesignView: r.design }) }
    catch (e) { setErr(friendlyError(e)) } finally { setBusy(false) }
  }
  return <div className="dial paper friends" style={{ gridTemplateColumns: '1fr' }}><div className="slider" style={{ width: '100%' }}><div className="top"><span>👾 {t('Friends')}</span><b>{f.friendsSupply} · 4%</b></div>
    {!fr?.enabled ? <div className="note">{t('Friends is not open on this server yet (the vault program is not deployed).')}</div> : null}
    {fr?.enabled && !fr.agent ? <div className="note">{t('The agent has no key on this server: ask the operator.')}</div> : null}
    <div className="dialrow"><span>{t('The collection')}</span><div style={{ width: '100%' }}>
      <div className="fld"><textarea rows={3} maxLength={fr?.descriptionMax || 600} placeholder={t('Describe it: who they are, their world, the mood, the colors. The agent draws a palette and the trait layers from this.')} value={f.friendsDescription} onChange={e => set({ friendsDescription: e.target.value })} /></div>
      <div className="fine">{t('Pixel art, every pixel on chain. Up to 8 trait layers (background, body, eyes, mouth, headwear, accessory…), each with 2 to 16 variants and a rarity. {n} designs a day per wallet.', { n: fr?.designsPerWalletDay || 5 })}</div>
    </div></div>
    <div className="dialrow"><span>{t('Canvas')}</span><div className="choice">{sizes.map(x => <button key={x} type="button" className={`chip ${f.friendsSize === x ? 'on' : ''}`} onClick={() => set({ friendsSize: x })}><b>{x}×{x}</b><small>{x === 16 ? t('tiny, bold') : x === 24 ? t('the classic') : t('detailed')}</small></button>)}</div></div>
    <div className="dialrow"><span>{t('Layers')}</span><div className="choice">{Array.from({ length: traitsMax - traitsMin + 1 }, (_, i) => traitsMin + i).map(x => <button key={x} type="button" className={`chip ${f.friendsTraits === x ? 'on' : ''}`} onClick={() => set({ friendsTraits: x })}><b>{x}</b><small>{x <= 3 ? t('simple') : x <= 5 ? t('a character') : t('rich')}</small></button>)}</div></div>
    <div className="dialrow"><span>{t('Friends')}</span><div style={{ width: '100%' }}>
      <div className="choice">{[100, 333, 666, 1000, 2000].filter(x => x >= supplyMin && x <= supplyMax).map(x => <button key={x} type="button" className={`chip ${f.friendsSupply === x ? 'on' : ''}`} onClick={() => set({ friendsSupply: x })}><b>{x}</b><small>{x === 666 ? t('the Ember Friends size') : t('Friends')}</small></button>)}</div>
      <div className="fld" style={{ marginTop: 6, width: 160 }}><input type="number" min={supplyMin} max={supplyMax} value={f.friendsSupply} onChange={e => set({ friendsSupply: Math.max(supplyMin, Math.min(supplyMax, Math.floor(Number(e.target.value) || supplyMin))) })} /></div>
    </div></div>
    <div className="dialrow"><span>{t('The toll')}</span><div className="choice">{(fr?.tollRoutes || ['holders', 'burn']).map(x => <button key={x} type="button" className={`chip ${f.friendsToll === x ? 'on' : ''}`} onClick={() => set({ friendsToll: x as 'holders' | 'burn' })}><b>{x === 'holders' ? '🪞 ' + t('To holders') : '🔥 ' + t('Burn')}</b><small>{x === 'holders' ? t('4% of every transfer, reflected') : t('4% of every transfer, gone')}</small></button>)}</div></div>
    <div style={{ marginTop: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <button type="button" className="btn" disabled={busy || !fr?.enabled} onClick={() => void draw()}>{busy ? t('The agent is drawing…') : d ? t('Draw it again') : t('Let the agent draw it')}</button>
      {d ? <span className="muted" style={{ fontSize: 12.5 }}>{d.mock ? t('a rehearsal collection (no agent key on this server)') : t('drawn by {m}', { m: d.model })} · {d.atlasBytes} {t('bytes on chain')} · sha256 {d.atlasHash.slice(0, 10)}…</span> : null}
    </div>
    {err ? <div className="fine" style={{ color: 'var(--down)' }}>{err}</div> : null}
    {d ? <>
      <div className="frgrid">{d.samples.map((_, k) => <img key={k} src={sample(d.id, k)} alt={`Friend sample ${k + 1}`} loading="lazy" />)}</div>
      <div className="frtraits">{d.rarity.map(tr => <div key={tr.name}><b>{tr.name}</b>{tr.variants.map(v => <span key={v.name}>{v.name} <small>{v.pct}%</small></span>)}</div>)}</div>
      {numbers ? <div className="legend" style={{ marginTop: 12 }}>
        <div><em style={{ background: 'var(--gold)' }} />{t('One Friend is the deed to')}<span>{num(numbers.unit, 0)} {f.symbol || t('coins')} ({numbers.lockedPct}% {t('of the supply across all')})</span></div>
        <div><em style={{ background: 'var(--teal)' }} />{t('Stake for a random Friend')}<span>{num(numbers.deposit, 0)} {f.symbol || t('coins')} ({t('{u} land after the 4% toll', { u: num(numbers.unit, 0) })})</span></div>
        <div><em style={{ background: 'var(--coral)' }} />{t('Mint rent, paid once in the launch transaction')}<span>{sol(numbers.mint)}</span></div>
      </div> : null}
    </> : null}
    <div className="fine">{t('A Friends coin carries a 4% toll on every transfer, on the curve and after graduation, on every venue, forever: it is written on the mint by Meteora and cannot change. The collection mints into the vault’s escrow in the open after the launch; every Friend out in a wallet is backed by its coins in the vault. Friends trade on Tensor and Magic Eden (4% royalty to you).')}</div>
  </div></div>
}

const STAGE_LABEL: Record<string, string> = { collection: 'the collection', atlas: 'the art on chain', vault: 'the vault', mint: 'minting', register: 'the registry', open: 'open' }
/** The coin page card. */
export function FriendsTicket({ m, v }: { m: Market; v: FriendsView }) {
  const wallet = useWallet(); const { push } = useToast(); const owner = wallet.publicKey?.toBase58() || ''
  const shelf = usePoll(() => api.friendsShelf(m.mint), v.done ? 12_000 : 5_000, [m.mint], true).data || v
  const [page, setPage] = useState(0); const [filter, setFilter] = useState(''); const [busy, setBusy] = useState('')
  const gallery = usePoll(() => api.friendsGallery(m.mint, page, 24, filter), 15_000, [m.mint, page, filter], true).data
  const [mine, setMine] = useState<FriendsWallet | null>(null)
  const refreshMine = async () => { if (!owner) { setMine(null); return } try { setMine(await api.friendsWallet(m.mint, owner)) } catch { /* the shelf may not stand yet */ } }
  useEffect(() => { void refreshMine(); const id = setInterval(() => void refreshMine(), 8_000); return () => clearInterval(id) }, [owner, m.mint]) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (kind: 'stake' | 'unstake' | 'reroll' | 'claim', body: { asset?: string; ticket?: string } = {}) => {
    if (!owner || !wallet.signTransaction) { push({ kind: 'bad', text: t('Connect a wallet first.') }); return }
    setBusy(kind)
    try { const prep = await api.friendsTx(m.mint, kind, { owner, ...body }); const signed = await signBase64(wallet, prep.transaction, false); const r = await api.friendsSubmit(m.mint, signed); push({ kind: 'ok', text: kind === 'stake' ? t('Staked. Your Friend is drawn in a few seconds.') : kind === 'unstake' ? t('Unstaked: the coins are back in your wallet.') : kind === 'reroll' ? t('Rerolled. Another Friend is drawn in a few seconds.') : t('Claimed.') + ` · ${short(r.signature)}` }); setTimeout(() => void refreshMine(), 2500) }
    catch (e) { push({ kind: 'bad', text: friendlyError(e) }) } finally { setBusy('') }
  }
  const c = shelf.chain; const stageIdx = shelf.stages.indexOf(shelf.stage); const pct = shelf.supply ? Math.round(((shelf.stage === 'open' ? shelf.supply : shelf.stage === 'register' ? shelf.registered : shelf.minted) / shelf.supply) * 100) : 0
  return <div className="jrow paper friends"><div className="t"><span>👾</span>{t('Friends')}<span className="cd">{shelf.done ? t('{a} of {n} on the shelf', { a: c?.available ?? shelf.supply, n: shelf.supply }) : t('building · {s}', { s: t(STAGE_LABEL[shelf.stage] || shelf.stage) })}</span></div>
    <div className="big">{shelf.done ? `${num(shelf.unitCoins, 0)} ${m.symbol}` : `${pct}%`}{shelf.done ? <small className="muted"> · {t('locked behind every Friend')}</small> : <small className="muted"> · {shelf.minted}/{shelf.supply} {t('minted')}</small>}</div>
    {!shelf.done ? <div className="frstages">{shelf.stages.map((s, i) => <span key={s} className={i < stageIdx ? 'done' : i === stageIdx ? 'now' : ''}>{t(STAGE_LABEL[s] || s)}</span>)}</div> : null}
    <div className="frrow"><span>{t('Stake for a random Friend')}</span><b>{num(shelf.depositCoins, 0)} {m.symbol} <small className="muted">· {t('{u} land after the 4% toll', { u: num(shelf.unitCoins, 0) })}</small></b></div>
    {c ? <div className="frrow"><span>{t('The shelf')}</span><b>{c.available} {t('available')} · {c.staked} {t('in wallets')}{c.pending ? ` · ${c.pending} ${t('drawing')}` : ''}</b></div> : null}
    {c ? <div className="frrow"><span>{t('In the vault')}</span><b>{num(c.vaultCoins, 0)} {m.symbol} · {t('{n} stakes, {u} unstakes, {r} rerolls', { n: c.stakes, u: c.unstakes, r: c.rerolls })}</b></div> : null}
    <div className="frrow"><span>{t('The art')}</span><b>{shelf.atlas.sealed ? t('on chain, sealed') : t('{w} of {n} chunks written', { w: shelf.atlas.written, n: shelf.atlas.chunks })} · {shelf.atlas.bytes} {t('bytes')} · {shelf.atlas.size}×{shelf.atlas.size} · {shelf.atlas.traits} {t('layers')}</b></div>
    <div className="frrow"><span>{t('The toll')}</span><b>{shelf.tollBps / 100}% {t('of every transfer')} · {shelf.tollRoute === 'burn' ? t('burned') : t('to the holders')} · {t('royalty')} {shelf.royaltyBps / 100}%</b></div>
    {shelf.done && owner ? <div className="frmine">
      <div className="frbtns"><button type="button" className="btn" disabled={Boolean(busy) || !c || c.available < c.pending + 1 || c.paused} onClick={() => void act('stake')}>{busy === 'stake' ? '…' : t('Stake for a Friend')}</button>
        {mine?.ready?.map(r => <button key={r.ticket} type="button" className="btn ghost" disabled={Boolean(busy)} onClick={() => void act('claim', { ticket: r.ticket, asset: r.asset })}>{t('Claim Friend #{n}', { n: r.index + 1 })}</button>)}
        {mine?.tickets?.filter(tk => !mine.ready.some(r => r.ticket === tk.ticket)).map(tk => <span key={tk.ticket} className="muted" style={{ fontSize: 12.5 }}>⏳ {t('drawing…')}</span>)}</div>
      {mine?.friends?.length ? <div className="frgrid mine">{mine.friends.map(fr => <div key={fr.n} className="frcard"><img src={`/f/${m.mint}/${fr.n}.svg`} alt={fr.name} /><b>#{fr.n}</b><div className="frbtns"><button type="button" disabled={Boolean(busy)} onClick={() => void act('unstake', { asset: fr.asset || '' })}>{t('Unstake')}</button><button type="button" disabled={Boolean(busy) || c?.paused} onClick={() => void act('reroll', { asset: fr.asset || '' })}>{t('Reroll')}{shelf.fees.rerollSol ? ` · ${shelf.fees.rerollSol} SOL` : ''}</button></div></div>)}</div> : <div className="fine">{t('No Friend in this wallet yet. Stake {d} {s} and a random one walks out of the escrow to you; hand it back any time for {u} {s}.', { d: num(shelf.depositCoins, 0), u: num(shelf.unitCoins, 0), s: m.symbol })}</div>}
    </div> : null}
    {shelf.done && !owner ? <div className="fine">{t('Connect a wallet to stake for a Friend, or buy one on Tensor or Magic Eden: every Friend is the deed to {u} {s} in the vault.', { u: num(shelf.unitCoins, 0), s: m.symbol })}</div> : null}
    <div className="frgal"><div className="frgal-h"><b>{t('The gallery')}</b><span className="frfilter">{['', 'available', 'staked'].map(x => <button key={x} type="button" className={filter === x ? 'on' : ''} onClick={() => { setFilter(x); setPage(0) }}>{x === '' ? t('all') : x === 'available' ? t('on the shelf') : t('in wallets')}</button>)}</span></div>
      {gallery ? <>
        <div className="frgrid">{gallery.friends.map((fr: FriendRow) => <a key={fr.n} className={`frcard ${fr.state}`} href={`/f/${m.mint}/${fr.n}.json`} target="_blank" rel="noreferrer" title={fr.attributes.map(a => `${a.trait_type}: ${a.value}`).join(' · ')}><img src={`/f/${m.mint}/${fr.n}.svg`} alt={fr.name} loading="lazy" /><b>#{fr.n}</b><small>{fr.state === 'staked' ? short(fr.owner || '') : fr.state === 'available' ? t('shelf') : t(fr.state)}</small></a>)}</div>
        {gallery.total > gallery.per ? <div className="frbtns" style={{ justifyContent: 'center' }}><button type="button" disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))}>←</button><span className="muted" style={{ fontSize: 12.5 }}>{page * gallery.per + 1}–{Math.min(gallery.total, (page + 1) * gallery.per)} / {gallery.total}</span><button type="button" disabled={(page + 1) * gallery.per >= gallery.total} onClick={() => setPage(p => p + 1)}>→</button></div> : null}
      </> : null}
      <div className="frtraits">{shelf.rarity.map(tr => <div key={tr.name}><b>{tr.name}</b>{tr.variants.map(x => <span key={x.name}>{x.name} <small>{x.count !== null ? x.count : `${x.pct}%`}</small></span>)}</div>)}</div>
    </div>
    {shelf.addresses ? <div className="pacct"><div className="pacct-h"><span>{t('On chain, for anyone to check')}</span></div>
      <div className="pacct-l"><a href={`https://solscan.io/account/${shelf.addresses.atlas}`} target="_blank" rel="noreferrer">{t('the atlas')} ({shelf.atlas.hash.slice(0, 8)}…)</a><a href={`https://solscan.io/account/${shelf.addresses.escrow}`} target="_blank" rel="noreferrer">{t('the escrow')}</a><a href={`https://solscan.io/account/${shelf.addresses.vault}`} target="_blank" rel="noreferrer">{t('the vault')}</a>{shelf.collection ? <a href={`https://solscan.io/account/${shelf.collection}`} target="_blank" rel="noreferrer">{t('the collection')}</a> : null}<a href={`/f/${m.mint}/atlas.json`} target="_blank" rel="noreferrer">atlas.json</a></div>
      <div className="fine">{t('The atlas (every layer’s pixels) and each Friend’s traits live in the vault program; the images here are drawn from those two things and nothing else. Anyone can redraw them.')} · {shelf.lastError ? <span className="bad">{shelf.lastError}</span> : null}</div></div> : null}
  </div>
}
