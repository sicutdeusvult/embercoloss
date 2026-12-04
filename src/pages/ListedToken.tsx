// 🏷️ ui.276 · The page of a listed token: not launched on Ember, added by an admin, traded through Jupiter from here. Same head as a coin
// page (logo, name, badge, CA, links), the numbers the directory gives (price, market cap, FDV, volume, liquidity, holders), the pair's
// chart from DexScreener, the largest holders from the chain, and the facts an admin would want checked before trusting a mint.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { copyText, sharePage } from '../lib/clipboard'
import { t } from '../lib/i18n'
import { api, type Market } from '../lib/api'
import { config } from '../lib/config'
import { ago, num, price, short, usd } from '../lib/format'
import { useData, useIsMobile, usePoll, useToast } from '../lib/hooks'
import { WatchStar } from '../components/Home'
import { HolderCheck, SwapPanel } from '../components/Trade'
import { Addr, Avatar, Icon, ModeTag, PairTag, ScrollRow, Sheet, pairShown } from '../components/ui'
import { AdminPanel } from '../components/Admin'

type Tab = 'holders' | 'about'
const dexName = (d: string) => ({ raydium: 'Raydium', meteora: 'Meteora', orca: 'Orca', pumpswap: 'PumpSwap', pumpfun: 'Pump.fun', lifinity: 'Lifinity', phoenix: 'Phoenix' } as Record<string, string>)[d] || d
export default function ListedToken({ m }: { m: Market }) {
  const { quoteOf, quotes } = useData(); const mobile = useIsMobile(); const { push } = useToast(); const quote = quoteOf(m.quoteMint)
  const [tab, setTab] = useState<Tab>('holders'); const [tradeOpen, setTradeOpen] = useState(false)
  const holders = usePoll(() => api.holders(m.pool, 0, 20), 60_000, [m.pool], Boolean(m.pool))
  const L = m.listed; const chg = Number(m.change24h || 0); const chart = L?.pair ? `https://dexscreener.com/solana/${L.pair}?embed=1&loadChartSettings=0&trades=0&tabs=0&info=0&chartLeftToolbar=0&chartTheme=dark&theme=dark&chartStyle=1&chartType=usd&interval=60` : `https://dexscreener.com/solana/${m.mint}?embed=1&trades=0&info=0&theme=dark`
  const trade = <><SwapPanel m={m} quote={quote} quotes={quotes} onTraded={() => void holders.refresh()} /><HolderCheck m={m} /></>
  const info = <div className="card listed-card">
    <div className="th2"><span>🏷️</span>{t('Listed on Ember')}<ModeTag mode="listed" badge={L?.badge} color={L?.color} small /></div>
    <div className="fine">{t('This token was not launched on Ember. An admin listed it so it shows beside the coins; its numbers come from Jupiter’s token directory and DexScreener, and a buy or sell from this page is a Jupiter swap: no Ember fee, no fee module, no holder rounds.')}</div>
    <div className="row"><span>{t('Trades on')}</span><b>{L?.dex ? dexName(L.dex) : t('Solana DEXs')}{L?.quoteSymbol ? ` · ${L.quoteSymbol}` : ''}</b></div>
    <div className="row"><span>{t('Liquidity')}</span><b>{usd(L?.liquidityUsd || 0)}</b></div>
    <div className="row"><span>{t('FDV')}</span><b>{usd(L?.fdvUsd || m.marketCapUsd)}</b></div>
    <div className="row"><span>{t('24h trades · traders')}</span><b>{num(L?.txns24h || 0, 0)} · {num(L?.traders24h || 0, 0)}</b></div>
    {L?.audit ? <div className="row"><span>{t('Authorities')}</span><b>{L.audit.mintAuthorityDisabled ? t('mint off') : <span className="down">{t('mint ON')}</span>} · {L.audit.freezeAuthorityDisabled ? t('freeze off') : <span className="down">{t('freeze ON')}</span>}</b></div> : null}
    {L?.audit && L.audit.topHoldersPct > 0 ? <div className="row"><span>{t('Top 10 wallets hold')}</span><b>{L.audit.topHoldersPct.toFixed(1)}%</b></div> : null}
    <div className="row"><span>{t('Listed')}</span><b>{ago(L?.at || m.createdAt)} {t('ago')}</b></div>
    <div className="hstack wrapx" style={{ gap: 8, marginTop: 10 }}>{L?.dexUrl ? <a className="btn btn-ghost btn-sm" href={L.dexUrl} target="_blank" rel="noreferrer">DexScreener {Icon.ext()}</a> : null}<a className="btn btn-ghost btn-sm" href={`https://jup.ag/swap/${m.quoteTicker}-${m.mint}`} target="_blank" rel="noreferrer">Jupiter {Icon.ext()}</a><a className="btn btn-ghost btn-sm" href={config.explorerAccount(m.mint)} target="_blank" rel="noreferrer">Solscan {Icon.ext()}</a></div>
  </div>
  return <div className="wrap page">
    <div className="tokhead">
      <Link to="/markets" className="btn btn-ghost btn-icon" aria-label={t('Back')} style={{ marginRight: -6 }}>{Icon.back()}</Link>
      <Avatar name={m.symbol} image={m.image} size={64} />
      <div style={{ minWidth: 0, flex: 1 }}><h2 className="trunc">{m.name}<small>${m.symbol}</small></h2>
        <div className="tags"><PairTag {...pairShown(m)} /><ModeTag mode="listed" badge={L?.badge} color={L?.color} />{L?.verified ? <span className="tag hold" title={t('Verified in Jupiter’s token directory')}>✓ {t('verified')}</span> : null}{L?.launchpad ? <span className="tag keep">{L.launchpad}</span> : null}</div>
        <div className="tags" style={{ marginTop: 8 }}>
          <span className="ca"><b>{t('CA')}</b>{short(m.mint, 6)}<button type="button" onClick={() => { void copyText(m.mint).then(() => push({ kind: 'info', text: t('Contract address copied') })).catch(() => push({ kind: 'bad', text: t('Clipboard unavailable.') })) }} aria-label={t('Copy contract address')}>{Icon.copy()}</button></span>
          {m.links && (m.links.website || m.links.x || m.links.telegram || m.links.discord) ? <span className="socials">{m.links.website ? <a href={m.links.website} target="_blank" rel="noreferrer">{Icon.globe()}{t('Website')}</a> : null}{m.links.x ? <a href={m.links.x} target="_blank" rel="noreferrer">𝕏</a> : null}{m.links.telegram ? <a href={m.links.telegram} target="_blank" rel="noreferrer">Telegram</a> : null}{m.links.discord ? <a href={m.links.discord} target="_blank" rel="noreferrer">Discord</a> : null}</span> : null}
        </div>
        {m.description ? <div className="tokdesc">{m.description.length > 220 ? `${m.description.slice(0, 220)}…` : m.description}</div> : null}
      </div>
      <div className="right"><WatchStar pool={m.pool} /><a className="btn btn-ghost" href={config.explorerAccount(m.mint)} target="_blank" rel="noreferrer">{t('Mint')} {Icon.ext()}</a><button type="button" className="btn btn-ghost" onClick={() => { void sharePage(m.name, location.href).then(r => { if (r === 'copied') push({ kind: 'ok', text: t('Link copied') }) }).catch(() => push({ kind: 'bad', text: t('Clipboard unavailable.') })) }}>{t('Share')}</button></div>
    </div>
    <AdminPanel m={m} />
    <div className="kpis">
      <div className="kpi"><div className="k">{t('Price')}</div><div className="v">{price(m.priceUsd)}</div><div className={`s ${chg >= 0 ? 'up' : 'down'}`}>{chg >= 0 ? '+' : ''}{chg.toFixed(1)}% · 24h</div></div>
      <div className="kpi"><div className="k">{t('Market cap')}</div><div className="v">{usd(m.marketCapUsd)}</div><div className="s">{t('FDV {v}', { v: usd(L?.fdvUsd || m.marketCapUsd) })}</div></div>
      <div className="kpi"><div className="k">{t('24h volume')}</div><div className="v">{usd(m.volume24hUsd)}</div><div className="s">{t('{n} trades', { n: num(m.trades24h || 0, 0) })}</div></div>
      <div className="kpi"><div className="k">{t('Liquidity')}</div><div className="v">{usd(L?.liquidityUsd || 0)}</div><div className="s">{L?.dex ? dexName(L.dex) : t('on Solana')}</div></div>
      <div className="kpi"><div className="k">{t('Holders')}</div><div className="v">{num(m.holders, 0)}</div><div className="s">{L?.statsAt ? t('updated {a} ago', { a: ago(L.statsAt) }) : ''}</div></div>
    </div>
    <div className="tokgrid">
      <div style={{ minWidth: 0 }}>
        <div className="chart-wrap listed-chart"><iframe title={t('{s} chart', { s: m.symbol })} src={chart} loading="lazy" allow="clipboard-write" /><div className="fine listed-chart-foot">{t('Chart by DexScreener')}{L?.dexUrl ? <> · <a href={L.dexUrl} target="_blank" rel="noreferrer">{t('open')} {Icon.ext()}</a></> : null}</div></div>
        <ScrollRow className="subtabs">{([['holders', t('Top holders'), holders.data?.holders.length], ['about', t('About'), undefined]] as Array<[Tab, string, number | undefined]>).map(([id, label, n]) => <button key={id} type="button" className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}{n ? <small>{n}</small> : null}</button>)}</ScrollRow>
        {tab === 'holders' ? <><div className="tbl holders"><div className="tr th"><div>#</div><div>{t('Wallet')}</div><div>{t('Balance')}</div><div>{t('Share')}</div></div>
          {!holders.data?.holders.length ? <div className="empty"><b>{holders.loading ? t('Loading holders…') : t('No holders read yet')}</b></div> : null}
          {holders.data?.holders.map(h => <div key={h.owner} className="tr"><div className="rk">{h.rank}</div><div className="own"><Link to={`/w/${h.owner}`} className="mono trunc">{short(h.owner, 6)}</Link></div><div className="cell" data-l={t('Balance')}>{num(h.amount, 0)}</div><div className="cell" data-l={t('Share')}>{h.share > 0 ? `${(h.share * 100).toFixed(2)}%` : '·'}</div></div>)}</div>
          <div className="fine" style={{ margin: '8px 0 24px' }}>{t('The chain’s 20 largest accounts, pools included; the holder count above is the directory’s.')}</div></> : null}
        {tab === 'about' ? <div className="card about">
          <div className="row"><span>{t('Contract (mint)')}</span><b><Addr value={m.mint} href={config.explorerAccount(m.mint)} n={8} /></b></div>
          {L?.pair ? <div className="row"><span>{t('Pair')}</span><b><Addr value={L.pair} href={`https://solscan.io/account/${L.pair}`} n={8} /> · {dexName(L.dex)}</b></div> : null}
          <div className="row"><span>{t('Decimals · program')}</span><b>{m.decimals ?? 6} · {L?.tokenProgram || 'spl'}</b></div>
          {L?.supply ? <div className="row"><span>{t('Supply')}</span><b>{num(L.supply, 0)}</b></div> : null}
          <div className="row"><span>{t('Listed by')}</span><b>{L?.by || 'Ember'} · {ago(L?.at || m.createdAt)} {t('ago')}</b></div>
          <div className="row"><span>{t('Numbers from')}</span><b>{L?.source === 'jupiter' ? t('Jupiter’s token directory') : L?.source === 'dexscreener' ? 'DexScreener' : t('not refreshed yet')}{L?.statsAt ? ` · ${ago(L.statsAt)} ${t('ago')}` : ''}</b></div>
          {L?.organicScore ? <div className="row"><span>{t('Organic score')}</span><b>{L.organicScore.toFixed(0)} / 100</b></div> : null}
          <div className="fine" style={{ marginTop: 10 }}>{t('Ember runs nothing for a listed token: no fee module, no rounds, no custody. It is a page and a swap. Do your own research as you would anywhere.')}</div>
        </div> : null}
      </div>
      {mobile ? <div className="mobile-info">{info}</div> : <aside style={{ minWidth: 0 }}>{trade}{info}</aside>}
    </div>
    {mobile ? <><div className="sticky-cta" style={{ display: 'block' }}><div className="hstack" style={{ gap: 8 }}><button type="button" className="btn btn-up btn-lg" style={{ flex: 1 }} onClick={() => setTradeOpen(true)}>{t('Buy {s}', { s: m.symbol })}</button><button type="button" className="btn btn-down btn-lg" style={{ flex: 1 }} onClick={() => setTradeOpen(true)}>{t('Sell')}</button></div></div>
      <Sheet open={tradeOpen} onClose={() => setTradeOpen(false)} mode="bottom" title={t('Trade {s}', { s: m.symbol })}>{trade}</Sheet></> : null}
  </div>
}
