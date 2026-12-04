// 📊 ui.281 · Module statistics: what every module has done since its first coin, all-time, never a 24h window. Not in the nav: /stats.
// The Paper Mill block first (the venue side: fees bridged, notional traded, rounds, $PAPER staked, dividends home and paid; the curve side:
// the coins' own volume, fees, holders and traders on Ember), then a row per coin. The next modules add a block each under the same shape.
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { t, locale } from '../lib/i18n'
import { api, type ModuleStatsAll, type PaperCoinStat, type PaperModuleStats } from '../lib/api'
import { Avatar, Skel } from '../components/ui'
import { config } from '../lib/config'
import { ago, num, short, usd, NONE } from '../lib/format'
import { useDocumentTitle, usePoll } from '../lib/hooks'

const day = (ts: number) => (ts ? new Date(ts * 1000).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }) : NONE)
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${usd(Math.abs(v))}`
const Kpi = ({ k, v, s, tone = '' }: { k: string; v: ReactNode; s?: ReactNode; tone?: string }) => <div className="kpi"><div className="k">{k}</div><div className={`v ${tone}`}>{v}</div>{s ? <div className="s">{s}</div> : null}</div>

function PaperBlock({ P, live }: { P: PaperModuleStats; live: boolean }) {
  const markets = Object.entries(P.markets || {}).sort((a, b) => b[1] - a[1]).map(([m, c]) => `${m} ×${c}`).join(', ')
  const tiles: Array<[string, string, string]> = [
    [t('Traded on Papertrade'), usd(P.volumeUsd), t('{n} positions opened, {o} riding now. The position size at open (margin × leverage), every Paper Mill coin, since the first one.', { n: num(P.opens, 0), o: num(P.openNow, 0) })],
    [t('Fees sent to Papertrade'), usd(P.feesInUsd), t('{a} landed on the venue · {b} waiting in the pots · {c} bridging', { a: usd(P.depositedUsd), b: usd(P.potUsd), c: usd(P.inFlightUsd) })],
    [t('$PAPER staked'), num(P.paperStaked, 0), t('{m} $PAPER minted by the losses all-time · {u} waiting to be staked', { m: num(P.paperMinted, 0), u: num(P.paperUnstaked, 0) })],
    [t('Dividends paid to holders'), usd(P.paidUsd), t('{w} wallets, {p} payments · {c} claimed on the venue, {h} brought home in USDC', { w: num(P.walletsPaid, 0), p: num(P.payments, 0), c: usd(P.claimedUsd), h: usd(P.withdrawnUsd) })],
  ]
  return <section className="mstats-block" id="paper">
    <div className="mstats-h">
      <h2>🏭 {t('Paper Mill')}</h2>
      <p className="muted">{t('{n} coin(s), {l} live, since {d}. Every figure is the whole life of the module: the fees of every Paper Mill coin that bridged to Papertrade, what the accounts traded there, and what came back to the holders.', { n: num(P.coinCount, 0), l: num(P.liveCoins, 0), d: day(P.since) })} <Link to="/how#paper">{t('How the Paper Mill works')}</Link></p>
    </div>
    <div className="bigstats mstats-tiles">{tiles.map(([k, v, s]) => <div key={k} className="bigstat"><div className="k">{k}</div><div className="v">{v}</div><div className="s">{s}</div></div>)}</div>
    <div className="kpis six mstats-kpis">
      <Kpi k={t('Rounds closed')} v={num(P.rounds, 0)} s={t('{w} won · {l} lost · {r}% win rate', { w: num(P.wins, 0), l: num(P.losses, 0), r: num(P.winRate, 0) })} />
      <Kpi k={t('Liquidations')} v={num(P.busts, 0)} s={t('{r}% of the rounds ended busted; every bust minted $PAPER', { r: num(P.bustRate, 0) })} />
      <Kpi k={t('Net result on the venue')} v={signed(P.pnlUsd)} tone={P.pnlUsd > 0 ? 'good' : P.pnlUsd < 0 ? 'bad' : ''} s={t('{w} won · {l} lost · the losses are the point: they mint $PAPER', { w: usd(P.winUsd), l: usd(P.lossUsd) })} />
      <Kpi k={t('On the venue now')} v={usd(P.balanceUsd)} s={t('{d} of staking dividends waiting to be claimed', { d: usd(P.pendingRewardUsd) })} />
      <Kpi k={t('Holders of Paper Mill coins')} v={num(P.holders, 0)} s={markets ? t('markets: {m}', { m: markets }) : undefined} />
      <Kpi k={t('Traded on Ember')} v={usd(P.curveVolumeUsd)} s={t('{f} in fees · {n} trades · {w} wallets traded (the trade index, a floor)', { f: usd(P.curveFeesUsd), n: num(P.curveTrades, 0), w: num(P.traders, 0) })} />
    </div>
    <div className="tbl mstats-tbl">
      <div className="tr th"><div className="cell">{t('Coin')}</div><div className="cell">{t('On Papertrade')}</div><div className="cell">{t('Traded')}</div><div className="cell">{t('Rounds')}</div><div className="cell">{t('$PAPER staked')}</div><div className="cell">{t('To holders')}</div><div className="cell">{t('Holders')}</div><div className="cell">{t('On Ember')}</div></div>
      {P.coins.map((c: PaperCoinStat) => <div key={c.pool} className={`tr ${c.live ? '' : 'off'}`}>
        <div className="cell tk" data-l={t('Coin')}><Avatar name={c.symbol} image={c.image} size={34} /><div><div className="nm"><Link to={`/t/${c.pool}`}>{c.symbol}</Link><small>{c.quoteTicker}</small></div><div className="fine">{c.market} · {c.leverage}x · {c.stance}{c.live ? '' : ` · ${t('stopped')}`}</div></div></div>
        <div className="cell" data-l={t('On Papertrade')}>{c.leaderboardName ? <b>{c.leaderboardName}</b> : <span className="muted">{c.account ? short(c.account) : NONE}</span>}<div className="fine">{c.explorerUrl ? <a href={c.explorerUrl} target="_blank" rel="noreferrer">{t('account')}</a> : null}{c.explorerUrl ? ' · ' : ''}{t('{a} bridged in', { a: usd(c.feesInUsd) })}</div></div>
        <div className="cell" data-l={t('Traded')}><b>{usd(c.volumeUsd)}</b><div className="fine">{t('{n} opens', { n: num(c.opens, 0) })}{c.openNow ? ` · ${t('{n} riding', { n: num(c.openNow, 0) })}` : ''}</div></div>
        <div className="cell" data-l={t('Rounds')}><b>{num(c.rounds, 0)}</b><div className="fine"><span className="good">{num(c.wins, 0)}W</span> · <span className="bad">{num(c.losses, 0)}L</span> · {t('{n} busted', { n: num(c.busts, 0) })}</div></div>
        <div className="cell" data-l={t('$PAPER staked')}><b>{num(c.paperStaked, 0)}</b><div className="fine">{t('{n} minted', { n: num(c.paperMinted, 0) })}</div></div>
        <div className="cell" data-l={t('To holders')}><b>{usd(c.paidUsd)}</b><div className="fine">{t('{a} claimed', { a: usd(c.claimedUsd) })}</div></div>
        <div className="cell" data-l={t('Holders')}><b>{num(c.holders, 0)}</b><div className="fine">{t('{n} traders', { n: num(c.traders, 0) })}</div></div>
        <div className="cell" data-l={t('On Ember')}><b>{usd(c.curveVolumeUsd)}</b><div className="fine">{t('{f} fees', { f: usd(c.curveFeesUsd) })}{c.lastRunAt ? ` · ${t('tick {a}', { a: ago(c.lastRunAt) })}` : ''}</div></div>
      </div>)}
      {!P.coins.length ? <div className="tr"><div className="cell muted" style={{ gridColumn: '1 / -1' }}>{t('No Paper Mill coin yet: the first launch on the module writes this block.')}</div></div> : null}
    </div>
    <p className="fine">{t('Traded on Papertrade is the notional opened (margin × leverage at open), counted on every open since ui.281 and read back from each coin’s own ledger tape for the rounds before it, so it covers the whole life of every coin. Rounds are positions closed; a liquidation is a round that ended busted. Dividends paid to holders is the USDC that reached the holders’ wallets; claimed is what the staking paid the accounts, on the venue. Traded on Ember is the coins’ own volume and fees on their curves and DAMM v2 pools; traders count the wallets in Ember’s trade index, a floor.')}{live ? '' : ` ${t('Demo figures.')}`}</p>
  </section>
}

export default function ModuleStatsPage() {
  useDocumentTitle(`${t('Module statistics')} · ${config.siteName}`)
  const r = usePoll(() => api.moduleStats(), 60_000); const d: ModuleStatsAll | null = r.data || null; const P = d?.paper || null
  return <div className="wrap page mstats">
    <section className="page-hero mstats-hero">
      <div className="ph-glow" aria-hidden="true" /><div className="ph-dots" aria-hidden="true" />
      <div className="ph-row">
        <div className="ph-copy">
          <span className="ph-eyebrow"><i />{t('All-time, never a 24h window')}</span>
          <h1>{t('Module statistics')}<span className="coral-dot">.</span></h1>
          <p>{t('What every module has done since its first coin, the whole life of it. The Paper Mill first; the others join here.')}</p>
        </div>
        {P ? <div className="ph-stats"><div><b>{usd(P.volumeUsd)}</b><span>{t('Traded on Papertrade')}</span></div><div><b>{num(P.paperStaked, 0)}</b><span>{t('$PAPER staked')}</span></div><div><b>{usd(P.paidUsd)}</b><span>{t('To holders')}</span></div></div> : null}
      </div>
      {d ? <div className="ph-foot"><span className="met-snapline">{t('Figures as of {a} ago · refreshed every minute', { a: ago(d.computedAt) })}</span></div> : null}
    </section>
    {P ? <PaperBlock P={P} live={d?.live !== false} /> : r.error ? <div className="empty"><b>{t('The statistics did not load.')}</b><span className="muted">{String(r.error)}</span></div> : <div className="bigstats">{[0, 1, 2, 3].map(i => <div key={i} className="bigstat"><Skel w={120} h={14} /><div style={{ marginTop: 10 }}><Skel w={150} h={30} /></div></div>)}</div>}
  </div>
}
