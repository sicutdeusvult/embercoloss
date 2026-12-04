import { Link } from 'react-router-dom'
import { t } from '../lib/i18n'
import { Addr, Avatar, Empty, Skel } from '../components/ui'
import { api } from '../lib/api'
import { config } from '../lib/config'
import { ago, num, usd } from '../lib/format'
import { useDocumentTitle, usePoll } from '../lib/hooks'

const KIND: Record<string, string> = { launched: 'Launched here', pair: 'Pair token', base: 'Base', other: 'Other' } // translated at render
export default function VaultPage() {
  useDocumentTitle(`Ember Vault · ${config.siteName}`); const v = usePoll(() => api.vault(), 60_000)
  const d = v.data; const top = d?.holdings[0]
  return <div className="wrap page">
    <section className="hero" style={{ paddingBottom: 6 }}><span className="tag live" style={{ display: 'inline-flex', marginBottom: 12 }}>{t('On-chain · updates every minute')}</span><h1>{t('Ember Vault')}</h1><p>{t('Everything the platform wallet holds right now: the 20% side of every fee, in every pair token, plus anything parked for the next payout round. Public, verifiable, no promises: just the balances.')}</p></section>
    <div className="stats-strip" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
      <div className="stat"><div className="k">{t('Total value')}</div><div className="v">{d ? usd(d.totalUsd) : <Skel w={90} h={24} />}</div></div>
      <div className="stat"><div className="k">{t('Assets')}</div><div className="v">{d ? d.count : <Skel w={40} h={24} />}</div></div>
      <div className="stat"><div className="k">{t('Largest')}</div><div className="v">{top ? `${top.symbol} · ${usd(top.usd)}` : <Skel w={120} h={24} />}</div></div>
      <div className="stat"><div className="k">{t('Wallet')}</div><div className="v" style={{ fontSize: 14, marginTop: 6 }}>{d ? <Addr value={d.wallet} href={config.explorerAccount(d.wallet)} n={5} /> : <Skel w={120} h={24} />}</div></div>
    </div>
    {v.error && !d ? <div className="err">{v.error}</div> : null}
    {d?.warming ? <div className="banner">{t('Server just restarted. Pricing the vault, first snapshot lands in under a minute.')}</div> : null}
    {d && !d.warming && !d.holdings.length ? <Empty title={t('Nothing over $1 yet')} body="Fees land here every 5 minutes as the keeper claims them." /> : null}
    <div className="vault-grid">
      {!d || d.warming ? [0, 1, 2, 3, 4, 5].map(i => <div key={i} className="vcard"><Skel w={44} h={44} /><div><Skel w={90} /><br /><Skel w={60} h={12} /></div></div>) : null}
      {d?.holdings.map(h => { const inner = <><Avatar name={h.symbol} image={h.image} size={44} /><div className="vmain"><div className="vsym">{h.symbol}<small>{h.name}</small></div><div className="vamt">{num(h.amount, h.amount >= 1000 ? 0 : 4)} <span className="muted">≈ {usd(h.price, { compact: false })} {t('each')}</span></div></div><div className="vusd"><b>{usd(h.usd)}</b><small>{((h.usd / (d.totalUsd || 1)) * 100).toFixed(1)}% · {t(KIND[h.kind])}</small></div></>
        return h.route ? <Link key={h.mint} to={h.route} className="vcard link">{inner}</Link> : <a key={h.mint} className="vcard link" href={config.explorerAccount(h.mint)} target="_blank" rel="noreferrer">{inner}</a> })}
    </div>
    {d ? <p className="fine" style={{ marginTop: 14 }}>{t('Snapshot {t} ago · assets under {v} hidden · MET excluded by design. Prices via Jupiter.', { t: ago(d.at), v: usd(d.minUsd, { compact: false }) })}</p> : null}
  </div>
}
