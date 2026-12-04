// Ember's public API, read over HTTPS from the sandbox (configure the host `embercurve.fun` in the portal; EMBER_API overrides
// the base for a local server). Every call is bounded: the sandbox gives one operation ten seconds, so a request gets six and
// the tool answers with the reason instead of hanging.
export const EMBER_API = (process.env.EMBER_API || "https://embercurve.fun").replace(/\/+$/, "");
const TIMEOUT_MS = Math.max(1000, Math.min(8000, Number(process.env.EMBER_TIMEOUT_MS || 6000)));

export class EmberError extends Error {
  /** `code`: the machine-readable reason some routes answer with next to the words (the private balances: NOT_READY, SESSION, NEEDS_CONSOLIDATION…). */
  constructor(message: string, public status = 0, public code = "") { super(message); this.name = "EmberError"; }
}

/** The reason a fetch died, with Node's cause (ENOTFOUND, ECONNREFUSED, a TLS code) so a sandbox's network policy names itself. */
export function describeFetchError(e: unknown): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; errno?: number; message?: string; name?: string } };
  if (err?.name === "TimeoutError") return `timeout after ${TIMEOUT_MS} ms`;
  const c = err?.cause; const code = c?.code || c?.name || ""; const detail = c?.message && c.message !== err?.message ? c.message : "";
  return [err?.message || String(e), code, detail].filter(Boolean).join(": ").slice(0, 160);
}
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${EMBER_API}/api/solana${path}`;
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { accept: "application/json", "user-agent": "ember-paybox-plugin/1.0", ...(init.headers || {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new EmberError(`Ember did not answer (${describeFetchError(e)}); the plugin's network hosts must include ${new URL(EMBER_API).hostname} (Test & configure), then Load tools again`);
  }
  const body = await res.json().catch(() => null) as (T & { error?: string; code?: string }) | null;
  if (!res.ok || !body) { const msg = String(body?.error || `Ember answered ${res.status}`); const missing = res.status === 404 && path.startsWith("/agent") && /route not found/i.test(msg); throw new EmberError((missing ? (path.startsWith("/agent/private") ? "Private balances (agent API version 4) are not live on this Ember server yet: the other tools work, the ember_private_* tools need the deploy" : "Ember's agent API (ui.289) is not live on this server yet: the reads work, quotes, trades and launches need the deploy") : msg).slice(0, path.startsWith("/agent/private") ? 600 : 240), res.status, String(body?.code || "")); }
  return body;
}
export const get = <T>(path: string, params: Record<string, string | number | undefined> = {}) => {
  const q = Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
  return call<T>(`${path}${q ? `?${q}` : ""}`);
};
export const post = <T>(path: string, body: unknown) => call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** A POST whose refusals carry a body worth reading (Parity's guarded buy answers 409 with every reason it was not built): the status and the JSON, never a throw for an HTTP status. */
export async function postAny<T>(path: string, body: unknown): Promise<{ status: number; ok: boolean; body: T | null }> {
  let res: Response;
  try { res = await fetch(`${EMBER_API}/api/solana${path}`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json", "user-agent": "ember-paybox-plugin/1.0" }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch (e) { throw new EmberError(`Ember did not answer (${describeFetchError(e)}); the plugin's network hosts must include ${new URL(EMBER_API).hostname} (Test & configure), then Load tools again`); }
  return { status: res.status, ok: res.ok, body: await res.json().catch(() => null) as T | null };
}

// ---- the shapes Ember answers with (the fields the tools pass on)
export type Pair = { ticker: string; mint: string; decimals: number; usd: number };
export type Coin = { symbol: string; name: string; pool: string; mint: string; page: string; image: string; description: string; pair: Pair; module: { id: string; label: string }; feePct: number; priceUsd: number; marketCapUsd: number; graduated: boolean; progressPct: number; graduateUsd: number; volume24hUsd: number; fees24hUsd: number; trades24h: number; holders: number; createdAt: number; creator: string; launchedVia?: string; links: Record<string, string> };
export type Capabilities = { ok: boolean; version: string; site: string; demo: boolean; launch: { enabled: boolean; price: { sol: number; lamports: number }; payTo: string; memoPrefix: string; ttlMin: number; modules: Array<{ id: string; label: string; blurb?: string; needs?: string[] }>; xmoney?: boolean; feePct: number[]; graduateUsd: number[]; custodial: string }; trade: { slippageBps: { default: number; min: number; max: number }; payWith: string }; pairs: Array<{ ticker: string; name: string; mint: string; decimals: number; group: string; provider: string; usd: number }>; sorts: string[] };
export type Trade = { transactionBase64: string; versioned: boolean; venue: string; coin: { symbol: string; name: string; pool: string; mint: string; page: string; graduated: boolean; priceUsd?: number }; pay: { ticker: string; mint: string; decimals: number }; quote: Record<string, unknown>; demo?: boolean; note?: string ; warnings?: string[]; anyToken?: boolean };
export type Quote = Omit<Trade, "transactionBase64" | "versioned">;
// 🪙 1.1: any Solana token (agent-tokens.mjs on the server)
export type TokenSheet = {
  token: { mint: string; symbol: string; name: string; decimals: number; program: string; icon: string; verified: boolean; page: string; dexscreener: string; ember: { pool: string; page: string; symbol?: string; name?: string } | null; launchpad: string; tags: string[] };
  market: { priceUsd: number; mcapUsd: number; fdvUsd: number; liquidityUsd: number; holders: number; volume24hUsd: number; priceChange24hPct: number; trades24h: number; organicScore: number; organicLabel: string; bondingCurvePct: number | null; graduatedPool: string; dex: { dex: string; pair: string; quote: string; priceUsd: number; liquidityUsd: number; volume24hUsd: number; txns24h: number; priceChange24hPct: number; createdAt: number; url: string; pairs: number } | null };
  chain: { program: string; supply: string; mintAuthority: string | null; freezeAuthority: string | null; extensions: string[]; transferFeeBps: number; transferHook: string | null; permanentDelegate: string | null; nonTransferable: boolean; frozenByDefault: boolean } | null;
  holders: { top10Pct: number; top20Pct: number; top: Array<{ account: string; amount: string; pct: number; label: string }> } | null;
  audit: { mintAuthorityDisabled: boolean | null; freezeAuthorityDisabled: boolean | null; topHoldersPct: number | null; devBalancePct: number | null } | null;
  warnings: string[]; notes: string[]; at: number; demo?: boolean;
};
export type TradeSide = { symbol: string; name: string; pool: string; mint: string; page: string; graduated: boolean; priceUsd?: number };
export type SwapQuote = { venue: string; from: TradeSide; to: TradeSide; quote: { amountIn: string; amountOut: string; minimumAmountOut: string; priceImpactPct: number; route: string[]; slippageBps: number; platformFeeBps: number }; warnings: string[]; demo?: boolean };
export type Swap = SwapQuote & { transactionBase64: string; versioned: boolean };
export type Transfer = { transactionBase64: string; versioned: boolean; kind: string; to: string; toName: string; token: { symbol: string; mint: string; decimals: number; program: string; page?: string }; amount: string; receives: string; feeBps: number; createsAccount: boolean; memo: string; warnings: string[]; demo?: boolean };
export type Receive = { address: string; solanaPay: string; token: { symbol: string; mint: string; decimals: number; program: string } | null; tokenAccount: string; note: string; demo?: boolean };
export type Wallet = { address: string; sol: { amount: number; usd: number; priceUsd: number }; tokens: Array<{ mint: string; symbol: string; name: string; amount: string; decimals: number; program: string; account: string; priceUsd: number; usd: number; page: string; verified?: boolean; ember?: { pool: string; page: string } }>; count: number; truncated: boolean; totalUsd: number; at: number; demo?: boolean };
export type History = { address: string; rows: Array<{ signature: string; at: number; ok: boolean; feeSol: number; solDelta: number; tokens: Array<{ mint: string; symbol: string; delta: number }>; kind: string; memo: string; explorer: string }>; at: number; demo?: boolean };
export type Ticket = { ticket: string; status: string; next: string; wallet: string; coin: { name: string; symbol: string; pair: string; module: string; feePct: number; graduateUsd: number; xHandle?: string; xHandles?: string }; price: { sol: number; lamports: number; to: string; memo: string }; expiresAt: number; paidSignature: string; mint?: string; pool?: string; page?: string; launchSignature?: string; error?: string; warning?: string; transactionBase64?: string; demo?: boolean };
export type XMoney = { handle: string; url: string; enabled: boolean; paybox: { checked: boolean; payable: boolean | null; wallet: string; error?: string }; earned: { grossUsd: number; netUsd: number; paidUsd: number; unpaidUsd: number; queuedUsd: number; nextMilestoneUsd: number; toNextUsd: number; coins: number; lastPaidAt: number }; coinsList: Array<{ symbol: string; pool: string; grossUsd: number; netUsd: number; rounds: number }>; optedOut: boolean; note: string; demo?: boolean };
// 📈 1.2: Jupiter Perps (agent-perps.mjs on the server)
export type PerpMarket = { symbol: string; name: string; mint: string; custody: string; markUsd: number; markAt: number; openFeeBps: number; closeFeeBps: number; priceImpactScalarUsd: number; borrowRateHourlyPct: { long: number; short: number }; availableLongUsd: number; availableShortUsd: number; maxPositionUsd: number; leverage: { min: number; max: number; jupiterMax: number }; collateral: { long: string; short: string }; example: string };
export type PerpMarkets = { venue: string; site: string; markets: PerpMarket[]; payWith: string[]; receive: string[]; minCollateralUsd: number; slippageBps: { default: number; min: number; max: number }; fillSeconds: number; notes: string[]; at: number; demo?: boolean };
export type PerpOrder = { request: string; kind: string; market: string; side: string; triggerUsd: number | null; triggerAbove: boolean | null; sizeUsd: number; entirePosition: boolean; collateralDelta: string; receive: string; createdAt: number; counter: string };
export type PerpPosition = { market: string; side: string; address: string; sizeUsd: number; collateralUsd: number; leverage: number; entryUsd: number; markUsd: number; liquidationUsd: number; pnlUsd: number; pnlPct: number; borrowFeeUsd: number; closeFeeUsd: number; netValueUsd: number; collateralToken: string; openedAt: number; updatedAt: number; orders: PerpOrder[]; takeProfit: number | null; stopLoss: number | null };
export type PerpPositions = { wallet: string; venue: string; positions: PerpPosition[]; pending: PerpOrder[]; ordersError?: string; marks: Record<string, number>; at: number; demo?: boolean };
export type PerpNext = { tool: string; args: Record<string, unknown>; afterSeconds?: number; then?: { tool: string; args: Record<string, unknown>; when: string } | null; ifStillPending?: { tool: string; args: Record<string, unknown> } };
export type PerpTx = { transactionBase64: string; versioned: boolean; venue: string; action: string; market?: string; side?: string; position?: string; request?: string; simulated?: boolean; warnings: string[]; next: PerpNext; demo?: boolean; note?: string } & Record<string, unknown>;
// 🕶 1.3: private balances in Solana Privacy Rings (agent-private.mjs on the server)
export type PrivateNext = { tool: string; args: Record<string, unknown>; afterSeconds?: number; then?: { tool: string; when: string } };
export type PrivateToken = { symbol: string; mint: string; decimals: number; program: string };
export type PrivateStatus = { enabled: boolean; exitOnly?: boolean; why: string; network: string; program: string; registry: string; tokens: string; visibility: Record<string, string>; limits: { notesPerTransaction: Record<string, number>; sessionHours: number; proposalSeconds: number; minDepositSol: string; publicSolReserve: string; privateTransactionsPerWalletPerDay: number }; fees: { network: string; joinRentSol: string; emberLamports: number; emberSol: string; ring: string }; mergeService: boolean; swap: string; wallet: { address: string; joined: string; rotated?: boolean; record: string; canBePaidPrivately: boolean | null; note?: string } | null; demo?: boolean };
type PrivateTx = { transactionBase64: string; bytes: number; kind: string; wallet: string; visible: string; warnings: string[]; next: PrivateNext; demo?: boolean };
export type PrivateJoin = PrivateTx & { claim: string; record: string; rentLamports: number; rentSol: string; permanent: boolean; operator: string };
export type PrivateUnlock = PrivateTx & { claim: string; memo: string; sessionHours: number };
export type PrivateDeposit = PrivateTx & { claim: string; token: PrivateToken; amount: string; createsVault: boolean };
export type PrivateSession = { wallet: string; joined: boolean; session: string; expiresAt: number; note: string; demo?: boolean };
export type PrivateBalance = { wallet: string; status: string; balances: Array<{ symbol: string; mint: string; decimals: number; amount: string; raw: string; notes: number; sendableNow: string; withdrawableNow: string; held: string; priceUsd: number; usd: number }>; totalUsd: number; syncedAt: number; visible: string; note: string; demo?: boolean };
export type PrivateHistory = { wallet: string; rows: Array<{ kind: string; direction: string; token: string; mint: string; amount: string; signature: string; slot: number; explorer: string }>; at: number; demo?: boolean };
export type PrivateJob = { job: string; status: string; step: string; kind: string; to?: string; toName?: string; token: string; amount?: string; repeated?: boolean; next: PrivateNext; demo?: boolean };
export type PrivateSwap = PrivateJob & { swap: { from: string; to: string; amountIn: string; amountOut: string; minimumAmountOut: string; priceImpactPct: number; route: string[]; slippageBps: number }; plan: Array<{ step: number; tool: string; args: Record<string, unknown>; what: string; visible: string }>; warnings: string[] };
export type PrivateProposal = PrivateTx & { job: string; status: string; kind: "send" | "withdraw" | "consolidate"; to: string; toName: string; token: PrivateToken; amount: string; notesSpent: number; notesLeft?: number; fee: { lamports: number; sol: string; to: string }; simulated: boolean; merged: { notes: number; signature: string } | null; provedAt: number; expiresAt: number; networkFeeLamports: number };
export type PolyDesk = { at: number; status: { model: string; briefs: number; searches: number; paused?: string }; markets: Array<{ conditionId: string; question: string; url: string; yes: number; volume24h: number; endDate: string; category: string; heat: number; signals: { move1h: number; move24h: number; move7d: number; volRatio: number }; brief: { direction: string; confidence: number; headline: string; at: number } | null }>; alerts: Array<{ id: number; kind: string; text: string; at: number }> }; /* ui.321: conditionId is the id the deeper Poly tools take */

// ---- before the agent routes are deployed, the reads fall back to the site's own endpoints (the same figures, mapped here)
type SiteRow = Record<string, unknown> & { symbol: string; name: string; pool: string; mint: string; quoteTicker: string; quoteMint: string; quoteDecimals?: number; quoteUsd?: number; mode?: string; feeBps?: number; priceUsd?: number; marketCapUsd?: number; progress?: number; graduated?: boolean; graduateUsd?: number; volume24hUsd?: number; fees24hUsd?: number; trades24h?: number; holders?: number; createdAt?: number; creator?: string; image?: string; description?: string; links?: Record<string, string>; engine?: string; hidden?: boolean; retired?: boolean; custodial?: { via?: string } };
const MODE_LABEL: Record<string, string> = { keep: "Keep it", holders: "Holder rewards", burn: "Buyback & burn", bounty: "Top Buyer Bounty", dip: "Dip Defender", diamond: "Diamond Hands", lotto: "SuperLotto", deep: "Deep Pool", booster: "EMBER Booster", vault: "Milestone Vault", ghost: "Ghost", veil: "Veil", tollgate: "Tollgate", reflection: "Reflection", turnstile: "Turnstile", paper: "Paper Mill", yolo: "YOLO", gacha: "Gacha", fomo: "fomode", split: "Split", lp: "LP Farm", sister: "Sister coin", basket: "Stock Basket", ipobell: "IPO Bell" };
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export function coinFromSite(r: SiteRow): Coin {
  const mode = String(r.mode || "keep"); const links: Record<string, string> = {}; for (const [k, v] of Object.entries(r.links || {})) if (typeof v === "string" && v) links[k] = v;
  return { symbol: r.symbol, name: r.name, pool: r.pool, mint: r.mint, page: `${EMBER_API}/t/${r.mint}`, image: String(r.image || ""), description: String(r.description || "").slice(0, 280), pair: { ticker: r.quoteTicker, mint: r.quoteMint, decimals: num(r.quoteDecimals), usd: num(r.quoteUsd) }, module: { id: mode, label: MODE_LABEL[mode] || mode }, feePct: num(r.feeBps) / 100, priceUsd: num(r.priceUsd), marketCapUsd: Math.round(num(r.marketCapUsd)), graduated: Boolean(r.graduated), progressPct: r.graduated ? 100 : Math.round(Math.max(0, Math.min(1, num(r.progress))) * 1000) / 10, graduateUsd: num(r.graduateUsd), volume24hUsd: Math.round(num(r.volume24hUsd)), fees24hUsd: Math.round(num(r.fees24hUsd) * 100) / 100, trades24h: num(r.trades24h), holders: num(r.holders), createdAt: num(r.createdAt), creator: String(r.creator || ""), ...(r.custodial?.via ? { launchedVia: String(r.custodial.via) } : {}), links };
}
const SORT_KEY: Record<string, (r: SiteRow) => number> = { hot: (r) => num(r.volume24hUsd) * 1e3 + num(r.trades24h) + num(r.createdAt) / 1e9, new: (r) => num(r.createdAt), graduating: (r) => num(r.progress), volume: (r) => num(r.volume24hUsd), mcap: (r) => num(r.marketCapUsd), holders: (r) => num(r.holders) };
export async function marketsFallback({ sort = "hot", q = "", limit = 10 }: { sort?: string; q?: string; limit?: number }): Promise<{ markets: Coin[]; total: number }> {
  const d = await get<{ markets: SiteRow[] }>("/markets"); const needle = q.toLowerCase(); const key = SORT_KEY[sort] || SORT_KEY.hot;
  let rows = (d.markets || []).filter((r) => r && !r.hidden && !r.retired && (r.engine || "dbc") === "dbc" && (!needle || r.symbol.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle) || r.mint === q || r.pool === q));
  if (sort === "graduating") rows = rows.filter((r) => !r.graduated);
  return { markets: rows.slice().sort((a, b) => key(b) - key(a)).slice(0, Math.max(1, Math.min(50, limit))).map(coinFromSite), total: (d.markets || []).length };
}
export async function coinFallback(coin: string): Promise<Coin> {
  const d = await get<{ markets: SiteRow[] }>("/markets"); const u = coin.toUpperCase();
  const r = (d.markets || []).find((x) => x.pool === coin || x.mint === coin || x.symbol.toUpperCase() === u); if (!r) throw new EmberError("unknown coin: pass its pool, mint or symbol", 404);
  return coinFromSite(r);
}
export async function pairsFallback(): Promise<Capabilities> {
  const d = await get<{ quotes: Array<{ ticker: string; name?: string; mint: string; decimals: number; group?: string; provider?: string; usdPrice?: number; enabled?: boolean; retired?: unknown }> }>("/quotes");
  const rank = (q: { mint: string; group?: string }) => (q.mint === "So11111111111111111111111111111111111111112" ? 0 : q.mint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" ? 1 : q.group === "base" ? 2 : q.group === "crypto" ? 3 : 4);
  const pairs = (d.quotes || []).filter((q) => q.enabled !== false && !q.retired).sort((a, b) => rank(a) - rank(b) || num(b.usdPrice) - num(a.usdPrice)).slice(0, 80).map((q) => ({ ticker: q.ticker, name: q.name || q.ticker, mint: q.mint, decimals: num(q.decimals), group: q.group || "", provider: q.provider || "", usd: num(q.usdPrice) }));
  return { ok: true, version: "0", site: EMBER_API, demo: false, launch: { enabled: false, price: { sol: 0.05, lamports: 50_000_000 }, payTo: "", memoPrefix: "ember:launch:", ttlMin: 30, modules: [], feePct: [1, 2, 2.5, 3], graduateUsd: [15000, 25000, 35000, 40000, 69000, 100000], custodial: "launches open once Ember deploys its agent API (ui.289)" }, trade: { slippageBps: { default: 300, min: 50, max: 1500 }, payWith: "the pair token by default; SOL or USDC on any pair" }, pairs, sorts: ["hot", "new", "graduating", "volume", "mcap", "holders"] };
}

/** A reachability report for the sandbox: the API base, Node, the proxy-related environment (names only, never values) and one bounded request. */
export async function ping(): Promise<{ ok: boolean; api: string; node: string; ms: number; status?: number; version?: string; launch?: boolean; xmoney?: boolean; error?: string; env: string[] }> {
  const env = ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "NO_PROXY", "NODE_USE_ENV_PROXY", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "EMBER_API"].filter((k) => process.env[k] !== undefined);
  const t0 = Date.now();
  try {
    const res = await fetch(`${EMBER_API}/api/solana/agent`, { headers: { accept: "application/json", "user-agent": "ember-paybox-plugin/1.0" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await res.json().catch(() => null) as Capabilities | null;
    return { ok: res.ok, api: EMBER_API, node: process.versions.node, ms: Date.now() - t0, status: res.status, version: body?.version, launch: body?.launch?.enabled, xmoney: Boolean(body?.launch?.xmoney), env };
  } catch (e) { return { ok: false, api: EMBER_API, node: process.versions.node, ms: Date.now() - t0, error: describeFetchError(e), env }; }
}

// ⚖️ 1.4: Parity, the tokenized-stock desk (solana/parity-http.mjs on the server). The token side of every figure is read through the Coingecko API by Ember's server.
export type ParityFlag = { code: string; level: string; text: string };
export type ParityRow = {
  mint: string; symbol: string; name: string; issuer: string; underlying: string; underlyingName: string; decimals: number | null;
  price: { rawUsd: number | null; shareUsd: number | null; basis: string; at: number | null };
  multiplier: { value: number; known: boolean; source: string; pending: { value: number; effectiveAt: number; inS: number; changeBps: number } | null };
  reference: { usd: number; source: string; at: number | null; ageS: number | null } | null; premiumBps: number | null; level: "ok" | "caution" | "avoid"; flags: ParityFlag[];
  /* complete === false: only the token's deepest pool is counted so far on the board, so the depth is a floor (the token's own read counts every pool) */
  liquidity: { reserveUsd: number | null; buySideUsd: number; sellSideUsd: number; pools: number; exact: boolean; complete?: boolean; buy50Usd: number; sell50Usd: number; spreadBps: number | null };
  volume24hUsd: number | null; lastTradeAt: number | null; quietS: number | null;
};
export type ParitySession = { id: string; label: string; regular: boolean; nextOpenAt: number };
export type ParityAttribution = { text: string; url: string; covers: string; fixture?: boolean; host?: string };
export type ParityOff = { live: false; code: string; reason: string; attribution: ParityAttribution };
export type ParityBoard = { live: true; at: number; session: ParitySession; basis: { basis: string; measured: boolean }; rows: ParityRow[]; summary: { tokens: number; priced: number; medianPremiumBps: number | null; discounts: number; premiums: number; ok: number; caution: number; avoid: number }; attribution: ParityAttribution };
export type ParityAsset = { live: true; at: number; row: ParityRow; session: ParitySession;
  pools: Array<{ address: string; dex: string; name: string; premiumBps: number | null; buySideUsd: number | null; sellSideUsd: number | null; volume24hUsd: number | null; lastTradeAt: number | null; counted: boolean }>;
  depth: { buySideUsd: number; sellSideUsd: number; pools: number; exact: boolean; ladder: Array<{ budgetBps: number; buyUsd: number; sellUsd: number }> };
  rwa: { id: string; name: string; siblings: Array<{ symbol: string; issuer: string; mint: string; onBoard: boolean; premiumBps: number | null; self: boolean }> } | null;
  venues: Array<{ venue: string; base: string; target: string; lastUsd: number | null; volumeUsd: number | null }> | null; errors: Record<string, string>; attribution: ParityAttribution };
export type ParityGate = { ok: boolean; premiumBps: number | null; impactBps: number | null; effectiveBps: number | null; capBps: number; reasons: Array<{ code: string; text: string }> };
export type ParitySize = { live: true; at: number; row: ParityRow; session: ParitySession; side: "buy" | "sell"; usd: number; impactBps: number | null; effectiveBps: number | null; ladder: Array<{ budgetBps: number; buyUsd: number; sellUsd: number }>; gate: ParityGate | null; note: string; attribution: ParityAttribution };
export type ParityGuard = { ok: boolean; capBps: number; sessions: string[]; session: string; reference: { usd: number; source: string } | null; multiplier: number; boardPremiumBps: number | null; reasons: Array<{ code: string; text: string }>; paidUsd?: number; quotePremiumBps?: number | null; worstPremiumBps?: number | null; slippageBps?: number };
export type ParityBuy = { transactionBase64?: string; versioned?: boolean; demo?: boolean; note?: string; row: ParityRow; guard: ParityGuard; pay?: { symbol: string; mint: string; amount: string; priceUsd: number }; quote?: { tokens: number; minimumTokens: number; shares: number; priceImpactPct: number; route: string[]; slippageBps: number; platformFeeBps: number }; warnings?: string[]; attribution: ParityAttribution };
export type ParityRefusal = { error: string; code: string; guard?: ParityGuard; attribution?: ParityAttribution };
export type WindowDecision = { mint: string; ticker: string; ok: boolean; premiumBps: number | null; impactBps: number | null; effectiveBps: number | null; codes: string[]; why: string; fill?: { bought: boolean; sig?: string; realizedBps?: number | null; paidUsd?: number | null; code?: string; error?: string } };
export type WindowPlan = { at: number; session: string; capBps: number; sessions: string; potUsd: number; sliceUsd: number; assets: number; open: number; closed: number; spendUsd: number; carryUsd: number; error?: string; decisions: WindowDecision[] };
export type WindowSim = { live: true; simulated: true; plan: WindowPlan; unknown: string[]; ready: { enabled: boolean; ready: boolean; why: string }; attribution: ParityAttribution };
export type WindowCoin = { pool: string; mint: string; symbol: string; capBps: number; capText: string; sessions: string; ready: { enabled: boolean; ready: boolean; why: string }; last: WindowPlan | null; rounds: WindowPlan[]; totals: { rounds: number; bought: number; waited: number }; assets: number; now: WindowPlan | null; nowError: string; attribution: ParityAttribution };
