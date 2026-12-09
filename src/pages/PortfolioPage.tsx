import { useEffect, useMemo, useState } from 'react'
import { rarityEmoji } from '../components/Gacha'
import { t } from '../lib/i18n'
import { Link } from 'react-router-dom'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { Avatar, Countdown, Empty, ModeTag, PairTag, Skel, Tabs } from '../components/ui'
import { XClaims } from '../components/X'
import { api, MODE_META, type Market } from '../lib/api'
import { useLpClaim } from '../components/Trade'
import { config } from '../lib/config'
import { ago, num, short, usd, plainNote } from '../lib/format'
import { useData, useDocumentTitle, usePoll } from '../lib/hooks'
import { WalletButton } from '../solana/WalletButton'
import { WalletLanding } from '../components/redesign/WalletLanding'
import { MyEnvelopes, RingSeat } from '../components/Sealed'

export default function PortfolioPage() {
  const { markets, loading } = useData(); const { publicKey } = useWallet(); const { connection } = useConnection(); useDocumentTitle(`Portfolio · ${config.siteName}`)
  const [tab, setTab] = useState<'holdings' | 'created' | 'payouts' | 'sealed'>('holdings'); const [bal, setBal] = useState<Record<string, number>>({})
  const owner = publicKey?.toBase58() || ''
  useEffect(() => { if (!publicKey) { setBal({}); return } let stop = false; (async () => { try { const { PublicKey } = await import('@solana/web3.js'); const r = await Promise.all([new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')].map(programId => connection.getParsedTokenAccountsByOwner(publicKey, { programId }).catch(() => ({ value: [] })))); if (stop) return; const b: Record<string, number> = {}; for (const a of r.flatMap(x => x.value)) { const i = a.account.data.parsed?.info; if (i?.mint) b[i.mint] = (b[i.mint] || 0) + Number(i.tokenAmount?.uiAmount || 0) } setBal(b) } catch {} })(); return () => { stop = true } }, [publicKey, connection])
  const holdings = useMemo(() => markets.filter(m => bal[m.mint] > 0).map(m => ({ m, amount: bal[m.mint], value: bal[m.mint] * (m.priceUsd || 0) })).sort((a, b) => b.value - a.value), [markets, bal])
  const created = useMemo(() => markets.filter(m => m.creator === owner), [markets, owner])
  const fees = usePoll(() => api.creatorFees(owner), 30_000, [owner], Boolean(owner))
  const payouts = usePoll(() => api.payouts({ wallet: owner, limit: 100 }), 30_000, [owner], Boolean(owner))
  const total = holdings.reduce((a, h) => a + h.value, 0)
  if (!publicKey) return <div className="wrap page"><WalletLanding /><XClaims />{config.demo ? <div style={{ marginTop: 16 }}><MyEnvelopes /></div> : null}</div>
  return <div className="wrap page">
    <div className="tokhead"><div><h2>{t('Portfolio')}<small>{short(owner)}</small></h2></div><div className="right"><Link to={`/w/${owner}`} className="btn btn-ghost">{t('Public payout page')}</Link><Link to="/launch" className="btn btn-cta">{t('Launch a coin')}</Link></div></div>
    <XClaims />
    <div className="stats-strip" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}><div className="stat"><div className="k">{t('Holdings')}</div><div className="v">{usd(total)}</div></div><div className="stat"><div className="k">{t('Coins held')}</div><div className="v">{holdings.length}</div></div><div className="stat"><div className="k">{t('Created')}</div><div className="v">{created.length}</div></div><div className="stat"><div className="k">{t('Creator fees paid')}</div><div className="v">{fees.error ? <span className="muted" style={{ fontSize: 13 }}>{t('unavailable')}</span> : usd(fees.data?.totals.paidToCreatorUsd ?? (fees.loading ? undefined : 0))}</div></div></div>
    <Tabs value={tab} onChange={setTab} items={[{ id: 'holdings', label: `Holdings (${holdings.length})` }, { id: 'created', label: `Created (${created.length})` }, { id: 'payouts', label: t('Payouts received') }, { id: 'sealed', label: t('🧧 Private') }]} />
    <div style={{ height: 12 }} />
    {tab === 'holdings' ? <div className="tbl pf">{loading && !markets.length ? <div className="tr"><Skel w={220} /></div> : null}{!holdings.length && !loading ? <Empty title={t('No coins yet')} body={config.demo ? 'Demo mode can\'t read live balances through the RPC proxy.' : 'Buy any coin and it shows up here.'} action={<Link to="/markets" className="btn btn-ink">{t('Browse markets')}</Link>} /> : null}
      {holdings.map(({ m, amount, value }) => <Row key={m.pool} m={m} cells={[[t('Balance'), `${num(amount, 0)} ${m.symbol}`], [t('Value'), usd(value)], [t('Share'), `${((amount / 1e9) * 100).toFixed(3)}%`], [t('Next payout'), <Countdown key="c" to={m.module?.nextRunAt} />]]} />)}</div> : null}
    {tab === 'created' ? <div className="tbl pf">{!created.length ? <Empty title={t('Nothing launched from this wallet')} action={<Link to="/launch" className="btn btn-cta">{t('Launch your first coin')}</Link>} /> : null}
      {created.map(m => { const f = fees.data?.pools.find(p => p.pool === m.pool); return <Row key={m.pool} m={m} cells={[[t('Market cap'), usd(m.marketCapUsd)], [t('Tax collected'), usd(f?.claimedUsd)], [t('Paid to you'), usd(f?.paidToCreatorUsd)], [t('Pending'), usd(f?.creatorPendingFromPlatformUsd)], ...(m.graduated ? [[t('LP fees'), <LpClaimCell key="lp" m={m} quote={f?.lp?.quote || 0} onDone={() => fees.refresh()} />] as [string, React.ReactNode]] : [])]} /> })}
      {created.length ? <div className="note" style={{ marginTop: 10 }}>{created.every(c => c.dlmm) ? t('Nothing to claim: the keeper pays your share of every round straight to this wallet (Keep it: all of the 80%; Holders/Bounty: the part you kept; other modules: routed as promised), before graduation and after it. A coin launched on DLMM Pro has no LP position of yours to claim from.') : <>{t('Nothing to claim on the curve: the keeper pays your share of every round straight to this wallet (Keep it: all of the 80%; Holders/Bounty: the part you kept; other modules: routed as promised). Graduated coins also carry a locked LP position under your wallet. Its share of the 1% DAMM v2 fee is the only thing you claim by hand.')}{created.some(c => c.dlmm) ? ` ${t('Coins launched on DLMM Pro have no such position: the keeper keeps paying your share after graduation.')}` : ''}</>}</div> : null}</div> : null}
    {tab === 'sealed' ? <div style={{ display: 'grid', gap: 14, maxWidth: 720 }}><RingSeat /><MyEnvelopes /></div> : null}
    {tab === 'payouts' ? <div className="tbl pay2">{!payouts.data?.payouts.length ? <Empty title={t('No payouts to this wallet yet')} body="Holder rounds, lotto wins and creator payouts land here with their transaction links." /> : null}
      {payouts.data?.payouts.map((p, i) => { const m = markets.find(x => x.pool === p.pool); const amt = p.mine ?? p.amount; const label = p.kind === 'lp' ? t('🌾 LP reward') : p.kind === 'airdrop' ? t('🎓 Graduation airdrop') : p.kind === 'jackpot' ? t('🎰 Won the Daily Jackpot') : p.kind === 'bounty' ? t('🏆 Top buyer bounty #{n}', { n: p.round || 0 }) : p.kind === 'lotto' ? t('🎟️ Won SuperLotto round #{n}', { n: p.round || 0 }) : p.kind === 'holders' ? t('🪙 Holder reward') : p.kind === 'gacha' ? `${t('🎴 Won a Gacha card')}${p.note ? ` · ${rarityEmoji(p.rarity)} ${p.note.replace(/^\w+\s\d{4}\s*/, '').slice(0, 40)}` : ''}` : p.note ? `${t('👤 Creator share')} · ${t(plainNote(p.note))}` : t('👤 Creator share'); return <Link key={i} to={m?.route || '#'} className="tr"><div className="tk"><Avatar name={p.symbol || '?'} image={m?.image} size={36} /><div><div className="nm" style={{ fontSize: 15 }}>{p.symbol}<small>{label}</small></div></div></div><div className="cell" data-l={t('When')}>{ago(p.at)} {t('ago')}</div><div className="cell" data-l={t('Amount')}><b>{p.kind === 'gacha' ? `${t('1 card')} · ${t('insured {v}', { v: usd(p.usd || 0) })}` : `${num(amt, 4)} ${p.unit === 'sol' ? 'SOL' : p.quoteTicker}`}</b></div><div className="cell" data-l={t('Tx')}>{p.kind === 'gacha' && p.nft ? <a href={`https://collectorcrypt.com/assets/solana/${p.nft}`} target="_blank" rel="noreferrer" style={{ color: 'var(--coral)', fontWeight: 600 }} onClick={e => e.stopPropagation()}>{t('card ↗')}</a> : p.signature ? <a href={config.explorer(p.signature)} target="_blank" rel="noreferrer" style={{ color: 'var(--coral)', fontWeight: 600 }} onClick={e => e.stopPropagation()}>{t('Solscan ↗')}</a> : <span className="muted">{t('no transfer')}</span>}</div></Link> })}</div> : null}
  </div>
}
/** Claim button for a created coin's locked-LP fees, inside a row that is itself a link. */
function LpClaimCell({ m, quote, onDone }: { m: Market; quote: number; onDone: () => void }) {
  const { busy, claim } = useLpClaim(m, onDone)
  return <span className="hstack" style={{ gap: 6, alignItems: 'center' }}>{num(quote, 4)} {m.quoteTicker}<button type="button" className="btn btn-ink" style={{ height: 26, padding: '0 10px', fontSize: 12 }} disabled={Boolean(busy) || quote <= 0} onClick={e => { e.preventDefault(); e.stopPropagation(); void claim() }}>{busy ? <><span className="spin" />{busy}</> : quote > 0 ? t('Claim') : t('Nothing yet')}</button></span>
}
function Row({ m, cells }: { m: Market; cells: Array<[string, React.ReactNode]> }) {
  return <Link to={m.route} className="tr"><div className="tk"><Avatar name={m.symbol} image={m.image} size={40} /><div style={{ minWidth: 0 }}><div className="nm">{m.name}<small>{m.symbol}</small></div><div className="meta"><PairTag ticker={m.quoteTicker} icon={m.quoteIcon} override={m.quoteIconOverride} small /><ModeTag mode={m.mode} holdersBps={m.holdersBps} small /></div></div></div>{cells.map(([k, v], i) => <div key={k} className={`cell ${['c-mc', 'c-vol', 'c-fees', 'c-hold'][i]}`} data-l={k}><div className="big">{v}</div></div>)}</Link>
}
