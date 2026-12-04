import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, MODE_META, type GhostLogRow, type Market } from '../lib/api'
import { t } from '../lib/i18n'
import { ago, num, short, usd } from '../lib/format'
import { useData, useDocumentTitle, usePoll, useToast } from '../lib/hooks'
import { Glyph } from '../components/redesign/Glyph'
import { deriveGhostKeys, scanLog, signSweep, GHOST_LEAVE_MESSAGE, GHOST_MESSAGE, GHOST_REGISTER_MESSAGE, type GhostHit, type GhostKeys } from '../lib/ghost'

/* 👻 /ghost (ui.187): go ghost once, and from then on every Ghost or Veil coin pays you at one-time addresses nobody can trace to your wallet.
   The keys come from one signature of your wallet and never leave this tab. The ghost book scans the public log with your scan key, shows what
   landed at your one-time addresses, and sweeps any of them wherever you say, with the fee paid by the one-time address itself. */

const bs58enc = async (b: Uint8Array) => (await import('bs58')).default.encode(b)

export default function GhostPage() {
  useDocumentTitle(`${t('Ghost')} · Ember`)
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const { markets, quoteOf } = useData(); const toast = useToast()
  const [keys, setKeys] = useState<GhostKeys | null>(null); const [busy, setBusy] = useState(''); const [hits, setHits] = useState<GhostHit[] | null>(null); const [bal, setBal] = useState<Record<string, { lamports: bigint; tokenRaw: bigint }>>({})
  const [dest, setDest] = useState(''); const [sweeping, setSweeping] = useState('')
  const status = usePoll(() => (owner ? api.ghostStatus(owner) : Promise.resolve(null)), 20_000, [owner], Boolean(owner))
  const log = usePoll(() => api.ghostLog(0, 2000), 30_000, [], true)
  useEffect(() => { setKeys(null); setHits(null); setBal({}); setDest(owner) }, [owner])
  const coins = useMemo(() => markets.filter(m => m.mode === 'ghost' || m.mode === 'veil').sort((a, b) => (b.marketCapUsd || 0) - (a.marketCapUsd || 0)), [markets])
  const rows: GhostLogRow[] = log.data?.rows || []
  useEffect(() => { if (!keys || !rows.length) return; const h = scanLog(keys, rows); setHits(h) }, [keys, rows])
  useEffect(() => { if (!hits?.length) return; let dead = false; const byMint = new Map<string, string[]>(); for (const h of hits) { const k = h.mint || ''; if (!byMint.has(k)) byMint.set(k, []); byMint.get(k)!.push(h.to) }
    Promise.all([...byMint.entries()].map(([mint, addrs]) => api.ghostBalances(addrs.slice(0, 100), mint === 'So11111111111111111111111111111111111111112' ? '' : mint))).then(all => { if (dead) return; const next: Record<string, { lamports: bigint; tokenRaw: bigint }> = {}; for (const a of all) for (const b of a.balances) next[b.address] = { lamports: BigInt(b.lamports), tokenRaw: BigInt(b.tokenRaw) }; setBal(next) }).catch(() => {}); return () => { dead = true } }, [hits])

  const unlock = async () => { if (!wallet.signMessage || !owner) return; setBusy('unlock'); try { const sig = await wallet.signMessage(new TextEncoder().encode(GHOST_MESSAGE(owner))); setKeys(deriveGhostKeys(sig)) } catch (e) { toast.push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') } }
  const goGhost = async () => { if (!wallet.signMessage || !owner) return; setBusy('register'); try { const sig = await wallet.signMessage(new TextEncoder().encode(GHOST_MESSAGE(owner))); const k = deriveGhostKeys(sig); const reg = await wallet.signMessage(new TextEncoder().encode(GHOST_REGISTER_MESSAGE(owner, k.meta))); const r = await api.ghostRegister({ wallet: owner, meta: k.meta, signature: await bs58enc(reg) }); setKeys(k); status.refresh(); toast.push({ kind: 'ok', text: r.refreshed ? t('Your ghost keys were refreshed.') : t('You are a ghost. Rewards from Ghost and Veil coins now land at one-time addresses only you can find.') }) } catch (e) { toast.push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') } }
  const leave = async () => { if (!wallet.signMessage || !owner) return; if (!window.confirm(t('Leave ghost? Ghost coins pay your wallet directly again; Veil coins stop paying you until you come back. Nothing already at your one-time addresses is touched.'))) return; setBusy('leave'); try { const sig = await wallet.signMessage(new TextEncoder().encode(GHOST_LEAVE_MESSAGE(owner))); await api.ghostLeave({ wallet: owner, signature: await bs58enc(sig) }); setKeys(null); setHits(null); status.refresh(); toast.push({ kind: 'info', text: t('You left ghost.') }) } catch (e) { toast.push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setBusy('') } }
  const sweep = async (h: GhostHit) => { if (!dest) return; setSweeping(h.to); try { const mint = h.mint === 'So11111111111111111111111111111111111111112' ? '' : h.mint; const prep = await api.ghostSweepPrepare({ from: h.to, to: dest, mint }); const signed = await signSweep(prep.transaction, h.scalar); const r = await api.ghostSweepSubmit(signed); if (r.error) throw new Error(r.error); toast.push({ kind: 'ok', text: t('Swept to {w}.', { w: short(dest) }), href: r.signature ? `https://solscan.io/tx/${r.signature}` : undefined, label: r.signature ? 'Solscan' : undefined }); setBal(b => ({ ...b, [h.to]: { lamports: 0n, tokenRaw: 0n } })) } catch (e) { toast.push({ kind: 'bad', text: String((e as Error)?.message || e) }) } finally { setSweeping('') } }

  const amount = (h: GhostLogRow) => { const q = quoteOf(h.mint); const dec = q?.decimals ?? 9; const v = Number(h.raw) / 10 ** dec; return { v, ticker: q?.ticker || (h.mint === 'So11111111111111111111111111111111111111112' ? 'SOL' : short(h.mint, 3)), usd: q?.usdPrice ? v * q.usdPrice : 0 } }
  const held = (h: GhostLogRow) => { const b = bal[h.to]; if (!b) return null; const q = quoteOf(h.mint); const isSol = h.mint === 'So11111111111111111111111111111111111111112'; return isSol ? { text: `${num(Number(b.lamports) / 1e9, 4)} SOL`, empty: b.lamports < 10_000n } : { text: `${num(Number(b.tokenRaw) / 10 ** (q?.decimals ?? 6), 4)} ${q?.ticker || ''} · ${num(Number(b.lamports) / 1e9, 4)} SOL`, empty: b.tokenRaw === 0n && b.lamports < 10_000n } }
  const ghosts = status.data?.ghosts ?? log.data?.ghosts ?? 0
  return <div className="page gh">
    <section className="gh-hero">
      <div className="gh-mark"><Glyph name="ghost" /></div>
      <div><p className="eyebrow">{t('Privacy on Ember')}</p><h1>{t('Go ghost. Get paid where nobody is looking.')}</h1>
        <p className="lead">{t('Ghost and Veil coins pay their holders at one-time addresses: a fresh address for every payout, derived from a key only your browser holds. The chain shows the platform paying an address that appears once; nothing connects it to you. You find your payouts here with a scan key, and sweep them wherever you like, with the fee paid by the one-time address itself.')}</p>
        <div className="gh-stats"><span><b>{num(ghosts, 0)}</b>{t('ghosts')}</span><span><b>{num(rows.length, 0)}</b>{t('payouts in the public log')}</span><span><b>{coins.length}</b>{t('Ghost and Veil coins')}</span></div></div>
    </section>
    <section className="gh-grid">
      <div className="card gh-card">
        <h3>{status.data?.ghost ? `👻 ${t('You are a ghost')}` : `👻 ${t('Become a ghost')}`}</h3>
        {!owner ? <p className="muted">{t('Connect a wallet to go ghost. One signature derives your keys; a second one registers your meta-address (two public keys). Your private keys never leave this tab.')}</p>
          : status.data?.ghost ? <>
            <p className="muted">{t('Since {a}. Ghost coins pay you at one-time addresses; Veil coins pay you in notes. Unlock the ghost book to see what landed.', { a: ago(status.data.since || 0) })}</p>
            <div className="gh-actions">{!keys ? <button type="button" className="btn btn-cta" disabled={busy !== ''} onClick={unlock}>{busy === 'unlock' ? t('Waiting for your signature…') : t('Unlock my ghost book')}</button> : <span className="tag grad">🔓 {t('Ghost book unlocked for this tab')}</span>}<button type="button" className="btn btn-ghost" disabled={busy !== ''} onClick={goGhost}>{t('Refresh keys')}</button><button type="button" className="btn btn-ghost" disabled={busy !== ''} onClick={leave}>{t('Leave ghost')}</button></div>
          </> : <>
            <p className="muted">{t('You will sign two messages: one derives your ghost keys (deterministic, the same on every device), one registers the public half with Ember. From the next round of any Ghost or Veil coin you hold, rewards land at addresses only you can find.')}</p>
            <div className="gh-actions"><button type="button" className="btn btn-cta" disabled={busy !== '' || !wallet.signMessage} onClick={goGhost}>{busy === 'register' ? t('Waiting for your signature…') : t('Go ghost')}</button>{!wallet.signMessage ? <span className="fine">{t('This wallet cannot sign messages.')}</span> : null}</div>
          </>}
        <details className="gh-how"><summary>{t('How it works, exactly')}</summary><ol>
          <li>{t('Your wallet signs a fixed message. From the signature your browser derives a spend key (an ed25519 scalar a, public A) and a scan key (x25519). The meta-address A ‖ scanPub is what Ember stores.')}</li>
          <li>{t('At payout the keeper draws a fresh ephemeral key r, computes the shared secret with your scan key, a tweak t from it, and pays P = A + t·G. It writes R (the public half of r) in the memo of the same transaction and in the public log.')}</li>
          <li>{t('Your browser reads the log, recomputes t from R with your scan key, and recognises P. Only you can: the scan key never leaves your browser, and R alone says nothing.')}</li>
          <li>{t('The one-time private key is a + t. It signs a sweep from P to any address you choose; P pays its own fee from the few thousand lamports every payout carries, so the sweep links P to nothing it did not choose.')}</li>
        </ol></details>
      </div>
      <div className="card gh-card">
        <h3>📒 {t('Ghost book')}</h3>
        {!keys ? <p className="muted">{t('Unlock the book with your signature to see your payouts. Nothing is stored: the scan happens in this tab, every time.')}</p>
          : hits === null ? <p className="muted">{t('Scanning the log…')}</p>
          : !hits.length ? <p className="muted">{t('Nothing for you yet in the last {n} payouts. Hold a Ghost or Veil coin and the next round lands here.', { n: num(rows.length, 0) })}</p>
          : <>
            <div className="fld"><label>{t('Sweep to')}</label><input value={dest} onChange={e => setDest(e.target.value.trim())} placeholder={t('any wallet address')} spellCheck={false} /><div className="fine">{t('Your own wallet, a fresh one, an exchange deposit address: your choice. Sweeping to your main wallet links that one payout to it on chain; a fresh wallet does not.')}</div></div>
            <table className="tbl gh-tbl"><thead><tr><th>{t('Coin')}</th><th>{t('Paid')}</th><th>{t('One-time address')}</th><th>{t('Holds now')}</th><th></th></tr></thead><tbody>
              {hits.slice(0, 200).map(h => { const a = amount(h); const b = held(h); return <tr key={h.id}><td><b>{h.symbol || '?'}</b><small>{ago(h.at)}</small></td><td>{num(a.v, 4)} {a.ticker}{a.usd ? <small>{usd(a.usd)}</small> : null}</td><td><a href={`https://solscan.io/account/${h.to}`} target="_blank" rel="noreferrer" className="mono">{short(h.to, 5)}</a>{h.sig ? <a href={`https://solscan.io/tx/${h.sig}`} target="_blank" rel="noreferrer" className="fine"> tx</a> : null}</td><td>{b ? (b.empty ? <span className="muted">{t('swept')}</span> : b.text) : '…'}</td><td>{b && !b.empty ? <button type="button" className="btn btn-sm" disabled={!dest || sweeping !== ''} onClick={() => sweep(h)}>{sweeping === h.to ? '…' : t('Sweep')}</button> : null}</td></tr> })}
            </tbody></table>
          </>}
      </div>
    </section>
    <section>
      <h3 className="gh-h">{t('Coins that pay the ghost way')}</h3>
      {coins.length ? <div className="gh-coins">{coins.map((m: Market) => <Link key={m.pool} to={`/t/${m.mint}`} className="gh-coin"><img src={MODE_META[m.mode].icon || '/brand/ghost.svg'} alt="" /><div><b>{m.symbol}</b><span>{m.mode === 'veil' ? t('Veil · ${n} notes', { n: m.veilNoteUsd || 10 }) : t('Ghost · every 30 min')}</span></div><em>{usd(m.marketCapUsd)}</em></Link>)}</div> : <p className="muted">{t('No Ghost or Veil coin yet. Launch one: the module list has both.')}</p>}
      <p className="fine" style={{ marginTop: 10 }}>{t('Ghost: every round, holders who went ghost are paid at one-time addresses, everyone else as usual. Veil: rewards are cut into equal notes paid one by one at random moments, only to ghosts; the rest accrues until they go ghost.')} <Link to="/launch">{t('Launch one')}</Link></p>
    </section>
  </div>
}
