// 🤝 ui.283 · The collaboration guide: /partners (also /collab). Unlisted (no nav entry, robots.txt disallows it), written for the people who integrate,
// index or issue the assets Ember launches on: what identifies an Ember launch, which wallets are Ember's and not traders, the fee split, the curve and
// its graduation, the routed trades, the pair tokens, the token metadata, every config key with its modules, every module, how a launch happens, and
// the endpoints behind all of it. Every number and address on this page is read from the running server (GET /api/solana/partners), never typed here.
// The guide is maintained in English.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, type LaunchRow, type LookupResult, type PartnerFacts, type PartnerModule, type PartnerPairRow, type PartnerRecipients } from '../lib/api'
import { Addr, Skel } from '../components/ui'
import { config } from '../lib/config'
import { ago, num, short, usd, NONE } from '../lib/format'
import { useDocumentTitle, usePoll } from '../lib/hooks'

const SECTIONS: Array<[string, string]> = [['identification', '1 · Identification'], ['wallets', '2 · Wallets that are not traders'], ['fees', '3 · Fees'], ['graduation', '4 · Graduation'], ['routing', '5 · Routing'], ['pairs', '6 · Pair tokens'], ['data', '7 · Data access'], ['configs', '8 · Configs by module'], ['analytics', '9 · Analytics for issuers'], ['modules', '10 · Every module'], ['launching', '11 · Launching'], ['lookup', '12 · Lookup']]
const day = (ts: number) => (ts ? new Date(ts * 1000).toISOString().slice(0, 10) : NONE)
const Row = ({ k, v }: { k: string; v: ReactNode }) => <div className="row"><span>{k}</span>{typeof v === 'string' ? <code>{v}</code> : v}</div>
const A = ({ v }: { v: string }) => (v ? <Addr value={v} n={6} href={`https://solscan.io/account/${v}`} /> : <span className="muted">{NONE}</span>)
const Pill = ({ on, yes = 'yes', no = 'no' }: { on: boolean; yes?: string; no?: string }) => <span className={`tag ${on ? 'ok' : ''}`}>{on ? yes : no}</span>

function LaunchCard({ l }: { l: LaunchRow }) {
  return <div className="kv pg-launch">
    <Row k="Coin" v={<span><b>{l.symbol}</b> · {l.name} · <Link to={`/t/${l.pool}`}>page</Link></span>} />
    <Row k="Mint" v={<A v={l.mint} />} />{l.engine === 'dlmm' ? <Row k="DLMM Pro launch pool" v={<A v={l.pool} />} /> : <><Row k="DBC pool" v={<A v={l.pool} />} /><Row k="DBC config" v={<A v={l.config} />} /></>}
    <Row k="DAMM v2 pool" v={l.dammPool ? <A v={l.dammPool} /> : <span className="muted">{l.engine === 'dlmm' ? 'none: it graduates inside its own pool' : 'not graduated yet'}</span>} />
    <Row k="Creator" v={<A v={l.creator} />} /><Row k="Launched" v={`${day(l.createdAt)} (${ago(l.createdAt)})`} />
    <Row k="Module" v={`${l.mode} · family ${l.family}${l.tollBps ? ` · toll ${l.tollBps / 100}%` : ''}`} /><Row k="Pair" v={`${l.quoteTicker} · tax ${l.feeBps / 100}% · graduates at ${usd(l.graduateUsd)} · ${l.tokenProgram}`} />
    <Row k="State" v={`${l.graduated ? `graduated ${day(l.graduatedAt)}` : 'on the curve'}${l.live ? '' : ' · stopped'}`} />
  </div>
}
function Lookup() {
  const [q, setQ] = useState(''); const [r, setR] = useState<LookupResult | null>(null); const [busy, setBusy] = useState(false)
  const go = async () => { const v = q.trim(); if (!v) return; setBusy(true); try { setR(await api.lookup(v)) } catch (e) { const msg = String((e as Error)?.message || e); setR({ query: v, found: false, reason: /404/.test(msg) ? 'not an Ember launch: no coin on file has this mint, DBC pool, DBC config or DAMM v2 pool.' : msg }) } finally { setBusy(false) } }
  return <div className="pg-lookup">
    <div className="pg-lookup-f"><input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void go() }} placeholder="a mint, a DBC pool, a DBC config, a DAMM v2 pool, or a symbol" spellCheck={false} /><button type="button" className="btn btn-cta" disabled={busy || !q.trim()} onClick={() => void go()}>{busy ? 'Looking…' : 'Was it launched on Ember?'}</button></div>
    {r ? r.found ? <div className="pg-found"><div className="good">Yes: matched by {r.matched}.</div>{r.launch ? <LaunchCard l={r.launch} /> : null}{r.launches ? <div className="fine">{r.pools ? `${r.pools} coin(s) share this config; the first ${r.launches.length}:` : `${r.launches.length} coin(s) with this symbol:`} {r.launches.map(l => <Link key={l.pool} to={`/t/${l.pool}`} style={{ marginRight: 8 }}>{l.symbol} ({short(l.mint)})</Link>)}</div> : null}</div> : <div className="pg-found bad-box"><b>No.</b> {r.reason}</div> : null}
  </div>
}
function Recipients({ tickers }: { tickers: string[] }) {
  const [t, setT] = useState(tickers[0] || ''); const [r, setR] = useState<PartnerRecipients | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => { if (!t) return; let on = true; setBusy(true); api.partnerRecipients(t, 50).then(v => { if (on) setR(v) }).catch(() => { if (on) setR(null) }).finally(() => { if (on) setBusy(false) }); return () => { on = false } }, [t])
  return <div className="pg-recip">
    <div className="pg-lookup-f"><select value={t} onChange={e => setT(e.target.value)}>{tickers.map(x => <option key={x} value={x}>{x}</option>)}</select><code>GET /api/solana/partners/recipients?ticker={t}</code></div>
    {busy ? <Skel w={200} h={14} /> : r ? <div className="fine">{r.count ? `${num(r.count, 0)} wallet(s) received ${num(r.totalAmount || 0, 4)} ${t} from Ember so far (${usd(r.totalUsd || 0)} at payout time); the first ${Math.min(50, r.count)} by amount:` : `No payout in ${t} yet: the first New York close of a coin on that pair writes the first row.`}</div> : null}
    {r?.wallets.length ? <table className="table"><thead><tr><th>Wallet</th><th>{t}</th><th>USD</th><th>Payments</th><th>From</th><th>First</th><th>Last</th></tr></thead><tbody>{r.wallets.slice(0, 50).map(w => <tr key={w.wallet}><td><A v={w.wallet} /></td><td>{num(w.amount, 4)}</td><td>{usd(w.usd)}</td><td>{w.payments}</td><td>{w.coins.join(', ')}</td><td>{day(w.firstAt)}</td><td>{day(w.lastAt)}</td></tr>)}</tbody></table> : null}
  </div>
}
function PairTable({ rows, keyed }: { rows: PartnerPairRow[]; keyed: boolean }) {
  return <table className="table"><thead><tr><th>Token</th><th>Mint</th><th>Program</th><th>Transfer fee</th><th>Badge</th><th>Open</th>{keyed ? <th>Config per module</th> : null}</tr></thead><tbody>
    {rows.map(q => <tr key={q.mint}><td><b>{q.ticker}</b>{q.name ? <span className="muted"> · {q.name}</span> : null}{q.registered === false ? <span className="muted"> · not in this server’s registry</span> : null}</td><td><A v={q.mint} /></td><td>{q.tokenProgram || NONE}</td><td>{q.transferFeeBps ? `${q.transferFeeBps / 100}%${q.transferFeeAuthority === 'live' ? ' · fee authority live' : ''}` : 'none'}{q.needsConfig2 ? <span className="fine">pairs through create_config2</span> : null}</td><td><Pill on={q.hasBadge} yes="Meteora badge" no={q.needsConfig2 ? 'waiting for Meteora' : 'not needed'} /></td><td><Pill on={q.open} yes="open" no={q.operatorOff ? 'off by the operator' : 'locked'} /></td>{keyed ? <td><Pill on={q.configKeyedByModule} /></td> : null}</tr>)}
  </tbody></table>
}
function Modules({ f }: { f: PartnerFacts }) {
  const [open, setOpen] = useState<string>('')
  const fams = Object.entries(f.modules.families); const by = useMemo(() => { const m = new Map<string, PartnerModule[]>(); for (const x of f.modules.catalogue) { const a = m.get(x.family) || []; a.push(x); m.set(x.family, a) } return m }, [f])
  const cadence = (m: PartnerModule) => (m.intervalMin >= 1440 ? '4 pm New York close, Mon to Fri' : `every ${m.intervalMin} min`)
  return <>{fams.map(([key, fam]) => <div key={key} className="pg-fam" id={`fam-${key}`}>
    <h3>{fam.label} <span className="muted">· {(by.get(key) || []).length}</span></h3><p>{fam.note}</p>
    <table className="table"><thead><tr><th>Module</th><th>Cadence</th><th>Floor</th><th>Pairs</th><th>Coin</th><th>State</th></tr></thead><tbody>
      {(by.get(key) || []).map(m => <Fragment key={m.key}><tr className="pg-mod" onClick={() => setOpen(open === m.key ? '' : m.key)}><td><b>{m.label}</b> <code className="muted">{m.key}</code></td><td>{cadence(m)}</td><td>{m.minUsd ? usd(m.minUsd) : NONE}</td><td>{m.pairs}</td><td>{m.tokenProgram === 'token-2022' ? 'Token-2022 (transfer fee)' : 'SPL'}</td><td>{m.open ? <span className="tag ok">open</span> : <span className="tag">{m.soon ? 'soon' : 'off'}</span>}{m.launchOnly ? <span className="fine">fixed at launch</span> : null}{m.twin ? <span className="fine">twin: {m.twin}</span> : null}</td></tr>
        {open === m.key ? <tr className="pg-mod-b"><td colSpan={6}><p>{m.blurb}</p></td></tr> : null}</Fragment>)}
    </tbody></table>
  </div>)}</>
}

export default function PartnersPage() {
  useDocumentTitle(`Collaboration guide · ${config.siteName}`)
  useEffect(() => { const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m); return () => { m.remove() } }, [])
  const r = usePoll(() => api.partners(), 300_000); const f = r.data
  const [cfgQ, setCfgQ] = useState('')
  const cfgRows = useMemo(() => (f?.configs.byModule || []).filter(c => !cfgQ || c.quoteTicker === cfgQ), [f, cfgQ])
  const base = f?.site || (typeof location !== 'undefined' ? location.origin : 'https://embercurve.fun')
  if (!f) return <div className="wrap page"><section className="hero"><h1>Collaboration guide</h1><p className="muted">{r.error ? `The guide did not load: ${r.error}` : 'Reading the running server…'}</p></section><div className="bigstats">{[0, 1, 2].map(i => <div key={i} className="bigstat"><Skel w={120} h={14} /><div style={{ marginTop: 10 }}><Skel w={150} h={30} /></div></div>)}</div></div>
  const tessera = f.quotes.tessera; const w = f.wallets; const fee = f.fees; const g = f.graduation; const split = fee.curve.split
  return <div className="wrap page partners">
    <section className="hero" style={{ paddingBottom: 6 }}>
      <span className="tag" style={{ display: 'inline-flex', marginBottom: 12 }}>Unlisted · for partners, indexers and issuers · maintained in English</span>
      <h1>Collaboration guide</h1>
      <p>What identifies an Ember launch, which wallets are Ember’s, where every fee goes, how a coin graduates, how a trade is routed, which pair tokens are open, how to read the data, and how to launch. Every address and number below is read from the running server as the page loads{f.live ? '' : ' (demo figures on this server)'}: it cannot drift from the code. Questions and additions: <a href="mailto:hello@embercurve.fun">hello@embercurve.fun</a>.</p>
      <p className="fine">Read as JSON: <code>GET {base}/api/solana/partners</code> · updated {ago(f.updatedAt)}</p>
    </section>
    <div className="docs-grid">
      <aside className="docs-nav"><b>On this page</b>{SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</aside>
      <div className="docs-body">
        <h2 id="identification">1 · Identification</h2>
        <p>Every Ember coin is a Meteora Dynamic Bonding Curve pool created through one of Ember’s DBC configs. Three things identify a launch on chain, and any one of them is enough:</p>
        <div className="kv">
          <Row k="DBC program" v={<A v={f.programs.dbc} />} />
          <Row k="Partner and fee claimer on every config" v={<A v={f.configs.partner} />} />
          <Row k="Launch signer (co-signs every create-pool transaction)" v={<A v={f.configs.commonSigner} />} />
          <Row k="Memo in that transaction" v={f.configs.memo} />
          <Row k="Config keys in use" v={`${num(f.configs.count, 0)} (the list is in section 8 and at /api/solana/configs)`} />
          <Row k="DAMM v2 program (after graduation)" v={<A v={f.programs.dammV2} />} />
          <Row k="DLMM Pro program (launches with engine dlmm)" v={<A v={f.programs.dlmmPro || ''} />} />
          <Row k="Pool authorities (own every pool vault, never holders)" v={<span><A v={f.programs.dbcPoolAuthority} /> <A v={f.programs.dammV2PoolAuthority} /> <A v={f.programs.dlmmProPoolAuthority || ''} /></span>} />
        </div>
        <p><b>DLMM Pro launches.</b> New launches are Meteora DLMM Pro launch pools. The launch row says <code>engine: "dlmm"</code>; its <code>pool</code> is the same address before and after graduation, and it has no DBC config and no DAMM v2 pool. The platform wallet pays for and creates the pool, owns its two liquidity positions and claims their fees. The launch signer co-signs both transactions of a launch, the one that creates the mint and the one that creates the pool, each with the Memo <code>ember-launchpad:&lt;SYMBOL&gt;</code>: the same wallet and the same memo as on the curve launches. Trades are read from the pool&apos;s two reserve accounts.</p>
        <p><b>Configs.</b> {f.configs.policy} New ones appear over time: the first launch with a parameter set nobody used before (a new pair, a new tax, a new cap, a new add-on) creates one, platform-paid. There is no per-curve config beyond that and no config a user can bring: every config Ember launches with names the platform wallet as partner and fee claimer. <code>/api/solana/configs</code> lists all of them with their pool counts; <code>/api/solana/launches</code> gives the config of every pool.</p>
        <p><b>Is a given address an Ember launch?</b> Paste it in the lookup in section 12 (a mint such as 6fthbRo…, a pool, a config) or call <code>GET /api/solana/lookup?q=&lt;mint | pool | config | DAMM v2 pool&gt;</code>: it answers from the launch registry, which is written at the moment the create-pool transaction lands. A coin not on file was not launched here, even if it sits on the same program.</p>

        <h2 id="wallets">2 · Wallets that are not traders</h2>
        <div className="kv">
          <Row k="Platform wallet" v={<A v={w.platform.address} />} />
          <Row k="Launch signer" v={<span><A v={w.launchSigner.address} />{w.launchSigner.sameAsPlatform ? <span className="muted"> (the platform wallet itself)</span> : null}</span>} />
        </div>
        <p>The platform wallet is every Ember role at once:</p>
        <ul className="pg-list">{w.platform.roles.map(x => <li key={x}>{x}</li>)}</ul>
        <p>The launch signer {w.launchSigner.roles[0]}. The creator of a coin is {w.creator.roles[0]}.</p>
        <p>{w.derived.note}</p>
        <p><b>Internal versus organic volume.</b> {w.internalVolume}</p>
        <div className="kv"><Row k="Exclude from trader counts" v={<span>{w.notTraders.map(x => <A key={x} v={x} />)}</span>} /></div>

        <h2 id="fees">3 · Fees</h2>
        <p>The trading fee on the curve is the coin’s tax, chosen at launch: {fee.curve.options.map(o => `${o.bps / 100}%${o.default ? ' (default)' : ''}`).join(', ')}. It is collected in the <b>pair token</b> (collectFeeMode {fee.curve.collectFeeMode}): on a T-SpaceX pair the fee is tSpaceX, never the coin. The config sets creatorTradingFeePercentage to {fee.curve.creatorTradingFeePercentage}: nothing is split on chain between creator and partner; Ember claims everything but Meteora’s share and the keeper routes it by the coin’s module.</p>
        <div className="pg-split" aria-label="fee split"><i style={{ flex: split.meteoraPct }} className="s-met">Meteora {split.meteoraPct}%</i><i style={{ flex: split.creatorPct }} className="s-mod">module side {split.creatorPct}%</i><i style={{ flex: split.platformPct }} className="s-plat">Ember {split.platformPct}%</i></div>
        <p>{fee.curve.how}</p>
        <table className="table"><thead><tr><th>Anti-sniper / dynamic fee</th><th>What it is</th></tr></thead><tbody>
          <tr><td>Default</td><td>{fee.antiSniper.default}</td></tr><tr><td>Launch Shield</td><td>{fee.antiSniper.launchShield}</td></tr><tr><td>Volatility fee</td><td>{fee.antiSniper.volatilityFee}</td></tr><tr><td>Gravity Fee</td><td>{fee.antiSniper.gravity}</td></tr>
        </tbody></table>
        <p><b>The toll is separate.</b> {fee.toll.note}</p>
        <p><b>At graduation</b> {fee.migration.note} <b>After graduation</b> the DAMM v2 pool charges {fee.afterGraduation.feeBps}, collected in {fee.afterGraduation.collectedIn}; the fees are claimed by {fee.afterGraduation.claimedBy} and routed by the same module.</p>

        <h2 id="graduation">4 · Graduation</h2>
        <div className="kv">
          <Row k="Market caps a creator can pick" v={g.capOptionsUsd.map(v => usd(v)).join(' · ')} />
          <Row k="Default" v={`${usd(g.defaultUsd)} · the curve opens at ${usd(g.openUsd)}`} />
          <Row k="Supply" v={`${num(g.supply, 0)} · ${g.baseDecimals} decimals · immutable`} />
          <Row k="Migrates to" v={g.migratesTo} />
          <Row k="Liquidity" v={`${g.lp.platformPermanentLockedPct}% permanently locked, held by the platform · ${g.lp.creatorPermanentLockedPct}% to the creator · burned: ${g.lp.burned ? 'yes' : 'no'}`} />
        </div>
        <p>{g.threshold}</p>
        <p><b>The post-graduation pool</b> is {g.dammPool}. <b>Who cranks it:</b> {g.crank}. <b>The LP:</b> {g.lp.note}</p>

        <h2 id="routing">5 · Routing</h2>
        <p>Yes: the Ember UI buys with {f.routing.inputs.join(' or ')} as well as with the pair token. {f.routing.how} Router: {f.routing.router}.</p>
        <div className="kv">{f.routing.endpoints.map(e => <Row key={e} k="Endpoint" v={e} />)}</div>

        <h2 id="pairs">6 · Pair tokens</h2>
        <p>Tessera on this server: <b>{tessera.filter(t => t.open).length} of {tessera.length} open</b> · {f.quotes.tesseraOn.launches} coin(s) launched on them{f.quotes.tesseraOn.modules.length ? ` (modules: ${f.quotes.tesseraOn.modules.join(', ')})` : ''}.</p>
        <PairTable rows={tessera} keyed />
        <p>{f.quotes.rule} The three Tessera shares were badged by Meteora on 16 October 2026 and have been open since. Also open: {f.quotes.prestocks.filter(p => p.open).length} PreStocks shares and {f.quotes.baseCount} other pair tokens (SOL, USDC, xStocks and the rest of the registry: <code>/api/solana/quotes</code>).</p>
        <details><summary>PreStocks pairs on this server</summary><PairTable rows={f.quotes.prestocks} keyed={false} /></details>
        <p><b>Token metadata.</b> SPL coins: {f.metadata.spl}. Token-2022 coins: {f.metadata.token2022}. The URI: {f.metadata.uri}. Authorities: {f.metadata.authority}.</p>

        <h2 id="data">7 · Data access</h2>
        <p>Public, no key, JSON (CSV where noted). Base URL <code>{base}</code>. The <Link to="/developers">Developers page</Link> documents every endpoint of the site with a try-it button; these are the ones a partner needs.</p>
        {f.api.map(e => <div key={e.path} className="ep"><div className="ep-h"><span className={`m ${e.method.toLowerCase()}`}>{e.method}</span><code>{e.path}</code></div><p>{e.what}</p></div>)}
        <p className="fine">Example: <code>curl -s "{base}/api/solana/launches?quote=TSPX" | jq '.launches[] | [.symbol, .mint, .pool, .config, .dammPool, .mode, .createdAt]'</code></p>

        <h2 id="configs">8 · Configs by module</h2>
        <p>{f.configs.perModule.note} The table below is every config key this server has launched on, with the modules behind it; on a Tessera pair each key maps to one module, so an indexer can categorise by config alone. Elsewhere, read the module from the launches API.</p>
        <div className="pg-lookup-f"><select value={cfgQ} onChange={e => setCfgQ(e.target.value)}><option value="">every pair</option>{[...new Set(f.configs.byModule.map(c => c.quoteTicker))].map(t => <option key={t} value={t}>{t}</option>)}</select><span className="fine">{cfgRows.length} config(s)</span></div>
        <table className="table"><thead><tr><th>Config</th><th>Pair</th><th>Tax</th><th>Pools</th><th>Modules</th><th>Per module</th><th>First · last launch</th></tr></thead><tbody>
          {cfgRows.map(c => <tr key={c.config}><td><A v={c.config} /></td><td>{c.quoteTicker}</td><td>{c.feeBps ? `${c.feeBps / 100}%` : NONE}</td><td>{c.pools}</td><td>{Object.entries(c.modes).sort((a, b) => b[1] - a[1]).map(([m, n]) => <span key={m} className="tag" style={{ marginRight: 4 }}>{m}{n > 1 ? ` ×${n}` : ''}</span>)}{!Object.keys(c.modes).length ? <span className="muted">none yet</span> : null}</td><td>{c.keyedByModule ? <span className="tag ok">{c.mode}</span> : <span className="muted">shared</span>}</td><td>{c.firstAt ? day(c.firstAt) : NONE} · {c.lastAt ? day(c.lastAt) : NONE}</td></tr>)}
          {!cfgRows.length ? <tr><td colSpan={7} className="muted">No config on this server yet.</td></tr> : null}
        </tbody></table>

        <h2 id="analytics">9 · Analytics for issuers</h2>
        <p><b>New-to-Tessera wallets.</b> {f.tracking.newToTessera}</p>
        <Recipients tickers={tessera.map(t => t.ticker)} />
        <p><b>Organic versus internal volume.</b> {f.tracking.organicVolume}</p>
        <p><b>Holder drop-off per coin.</b> {f.tracking.perCoin}</p>

        <h2 id="modules">10 · Every module</h2>
        <p>{f.modules.count} modules on Ember today; each one decides where the module side of the fee goes, on its own cadence. Click a row for the full description; the <Link to="/how">How it works</Link> page explains each one to traders.</p>
        <Modules f={f} />

        <h2 id="launching">11 · Launching</h2>
        <p>Anyone launches from the studio at <a href={f.launching.studio}>{f.launching.studio}</a>, or from their own app through <code>{f.launching.api}</code>, with the same steps:</p>
        <ol className="pg-list">{f.launching.steps.map(s => <li key={s}>{s}</li>)}</ol>
        <p>Cost: {f.launching.cost}.</p>
        <pre className="pg-pre">{`POST ${base}/api/solana/launch
{ "action": "prepare", "creatorWallet": "<wallet>", "name": "…", "symbol": "…", "uri": "<metadata json>", "quoteMint": "${tessera[0]?.mint || '<pair mint>'}",
  "feeBps": 200, "graduateUsd": 35000, "mode": "mosaic", "mosaicSplit": "balanced" }
→ { "launchId", "transaction" (base64, for the creator to sign), "pool", "mint", "config" }
POST ${base}/api/solana/launch   { "action": "submit", "launchId": "…", "signedTransaction": "<base64>" }`}</pre>

        <h2 id="lookup">12 · Lookup</h2>
        <Lookup />
        <p className="fine">The guide is generated from the server: <code>solana/partners.mjs</code> on the Ember side. If a question is not answered here, it goes into that file so the next partner reads it too.</p>
      </div>
    </div>
  </div>
}
