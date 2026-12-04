// Ember for PayBox: an MCP server (stdio) that lets a PayBox agent read Ember's launchpad (embercurve.fun), trade any coin on it
// and launch a coin on any of its pairs, with PayBox holding the user's wallet and signing every transaction after the user's review.
//
//   reads     ember_markets, ember_coin, ember_pairs, ember_quote, ember_poly (+ ember_poly_market, ember_poly_search, ember_poly_ask), ember_xmoney
//   trades    ember_buy, ember_sell          ->  one unsigned Solana transaction for the user's wallet (a transaction proposal);
//                                                an Ember coin by symbol/pool, or ANY Solana token by mint or ticker (Jupiter)
//   wallet    ember_token (research before a buy), ember_swap (any token to any token), ember_send (SOL or any token to an
//             address or an SNS name), ember_receive, ember_wallet (balances), ember_history (recent transactions)
//   launches  ember_launch                   ->  a ticket plus the payment proposal (a SOL transfer with the ticket's memo);
//             ember_launch_status            ->  paid / launching / launched, the mint, the pool, the page
//   perps     ember_perp_markets, ember_perp_positions (PnL, liquidation, the waiting orders), ember_perp_open, ember_perp_tpsl,
//             ember_perp_close, ember_perp_collateral, ember_perp_cancel -> Jupiter Perps (SOL, ETH, wBTC) from the user's wallet,
//             each action one unsigned transaction that writes a request Jupiter's keeper fills; TP/SL are on-chain trigger orders
//   parity    ember_parity_board, ember_parity_asset, ember_parity_size, ember_parity_window (reads) and ember_parity_buy (one
//             unsigned swap, built only when the fill is within the user's cap against the real share): every tokenized stock
//             on Solana against the share it stands for. The token side of every figure comes from the Coingecko API.
//   basis     ember_basis_board, ember_basis_quote, ember_basis_carry (reads) and ember_basis_open (one unsigned Phoenix order, built
//             only inside the user's limits, with its price limit and least fill held on chain): every perpetual on Phoenix against
//             its index, the cost of a size on the real book, the liquidation price in days of normal movement. Phoenix's public API.
//   private   ember_private_status, ember_private_join, ember_private_unlock, ember_private_session, ember_private_balance,
//             ember_private_history, ember_private_deposit, ember_private_send, ember_private_withdraw, ember_private_consolidate,
//             ember_private_swap, ember_private_proposal -> a private balance for the user's own wallet in Solana Privacy Rings:
//             a private send hides the amount and the token (never the sender or the recipient); the wallet signs everything
//
// Every operation runs in a fresh sandbox with a ten-second budget: no state is kept here, every request to Ember is bounded, and
// nothing is fetched at startup. The plugin never holds a key: PayBox supplies the blockhash, simulates, signs and broadcasts.
//
// Wire: PayBox's runtime (contract 1) speaks MCP 2026-07-28, the "modern opening": no initialize handshake, every request carries
// `_meta["io.modelcontextprotocol/protocolVersion"]`, every result carries `resultType: "complete"` and the server's name and version
// under `_meta["io.modelcontextprotocol/serverInfo"]` (that is where the portal reads the plugin's version). The v2 server package
// (@modelcontextprotocol/server) does all of that; the 2025-era initialize opening is still served for local MCP hosts.
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { get, post, postAny, ping, EMBER_API, EmberError, marketsFallback, coinFallback, pairsFallback, type ParityAsset, type ParityAttribution, type ParityBoard, type ParityBuy, type ParityOff, type ParityRefusal, type ParityRow, type ParitySize, type WindowCoin, type WindowPlan, type WindowSim, type Capabilities, type Coin, type PolyDesk, type Quote, type Ticket, type Trade, type XMoney, type TokenSheet, type Swap, type Transfer, type Receive, type Wallet, type History, type PerpMarkets, type PerpPositions, type PerpTx, type PerpPosition, type PrivateStatus, type PrivateJoin, type PrivateUnlock, type PrivateSession, type PrivateBalance, type PrivateHistory, type PrivateDeposit, type PrivateJob, type PrivateSwap, type PrivateProposal, type PrivateNext } from "./ember.js";
import { PROPOSAL_KEY, proposeSolana, proposePrivate, toRawUnits, isBase58Key, solanaProposalSchema } from "./paybox.js";

const NAME = "ember-paybox-plugin";
const VERSION = "1.5.0"; /* SemVer; PayBox submits each version once, so raise it before every upload */
/** The protocol revisions this server speaks: PayBox's 2026-07-28 first, then the 2025-era ones for hosts that still open with initialize. */
const PROTOCOL_VERSIONS = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const server = new McpServer({ name: NAME, version: VERSION }, { supportedProtocolVersions: PROTOCOL_VERSIONS });

// ---------------------------------------------------------------- shapes
const pairSchema = z.object({ ticker: z.string(), mint: z.string(), decimals: z.number(), usd: z.number() });
const coinSchema = z.object({
  symbol: z.string(), name: z.string(), pool: z.string(), mint: z.string(), page: z.string(), image: z.string(), description: z.string(),
  pair: pairSchema, module: z.object({ id: z.string(), label: z.string() }), feePct: z.number(), priceUsd: z.number(), marketCapUsd: z.number(),
  graduated: z.boolean(), progressPct: z.number(), graduateUsd: z.number(), volume24hUsd: z.number(), fees24hUsd: z.number(), trades24h: z.number(),
  holders: z.number(), createdAt: z.number(), creator: z.string(), launchedVia: z.string().optional(), links: z.record(z.string(), z.string()),
});
const tradeCoinSchema = z.object({ symbol: z.string(), name: z.string(), pool: z.string(), mint: z.string(), page: z.string(), graduated: z.boolean(), priceUsd: z.number().optional() });
const paySchema = z.object({ ticker: z.string(), mint: z.string(), decimals: z.number() });
const quoteSchema = z.record(z.string(), z.unknown());
const ticketSchema = z.object({
  ticket: z.string(), status: z.string(), next: z.string(), wallet: z.string(),
  coin: z.object({ name: z.string(), symbol: z.string(), pair: z.string(), module: z.string(), feePct: z.number(), graduateUsd: z.number(), xHandle: z.string().optional(), xHandles: z.string().optional() }),
  price: z.object({ sol: z.number(), lamports: z.number(), to: z.string(), memo: z.string() }), expiresAt: z.number(), paidSignature: z.string(),
  mint: z.string().optional(), pool: z.string().optional(), page: z.string().optional(), launchSignature: z.string().optional(), error: z.string().optional(), warning: z.string().optional(), demo: z.boolean().optional(),
});
const SORTS = ["hot", "new", "graduating", "volume", "mcap", "holders"] as const;
const SENDER = z.string().min(32).max(44).regex(/^[1-9A-HJ-NP-Za-km-z]+$/, "a base58 Solana address").describe("The user's Solana wallet address in PayBox (the granted wallet's public address). PayBox signs with this wallet; the transaction is built for it.");
const COIN = z.string().min(2).max(64).describe("An Ember coin (its symbol, mint or pool address, from ember_markets) or ANY Solana token: a mint address, or a ticker Jupiter knows (SOL, USDC, RAY, JUP…). A ticker that could mean several tokens is refused with the candidates: pass the mint then.");
const TOKEN = z.string().min(2).max(64).describe("A token: a mint address (safest), SOL, USDC, USDT, an Ember pair ticker, an Ember coin symbol, or a ticker Jupiter knows. Ambiguous tickers are refused with candidates listed.");
const ADDRESS = z.string().min(32).max(44).regex(/^[1-9A-HJ-NP-Za-km-z]+$/, "a base58 Solana address").describe("A Solana wallet address (base58); the user's own PayBox wallet address unless they ask about another wallet.");
const warningsSchema = z.array(z.string()).optional();
const AMOUNT = z.string().regex(/^\d+(\.\d+)?$/, "a plain decimal number, e.g. 0.5").describe("A plain decimal amount in human units, e.g. \"0.5\" (never raw lamports).");

const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: e instanceof EmberError ? e.message : `Error: ${String((e as Error)?.message || e).slice(0, 240)}` }], isError: true as const });
const usd = (v: number) => (v >= 1000 ? `$${Math.round(v).toLocaleString("en-US")}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toPrecision(3)}`);
const row = (c: Coin) => `${c.symbol} (${c.name}) on ${c.pair.ticker} · ${usd(c.priceUsd)} · mcap ${usd(c.marketCapUsd)} · ${c.graduated ? "graduated" : `${c.progressPct}% to graduation`} · 24h ${usd(c.volume24hUsd)} · ${c.holders} holders · ${c.module.label} · ${c.page}`;

// ---------------------------------------------------------------- reachability
server.registerTool("ember_ping", {
  title: "Can this plugin reach Ember?",
  description: "A reachability check: one bounded request from the sandbox to Ember's API. Answers with the API base, the Node version, the time taken, Ember's agent API version, whether launches and X Money are open, and on failure the exact network reason (DNS, refused, TLS). Use it first when any other Ember tool says Ember did not answer.",
  inputSchema: {},
  outputSchema: { ok: z.boolean(), api: z.string(), node: z.string(), ms: z.number(), status: z.number().optional(), version: z.string().optional(), launch: z.boolean().optional(), xmoney: z.boolean().optional(), error: z.string().optional(), env: z.array(z.string()) },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async () => {
  const r = await ping();
  return { ...text(r.ok ? `Ember answered in ${r.ms} ms from ${r.api} (agent API v${r.version || "?"}, launches ${r.launch ? "open" : "closed"}, X Money ${r.xmoney ? "open" : "closed"}; Node ${r.node}).` : `Ember did not answer from ${r.api}: ${r.error || `HTTP ${r.status}`} (Node ${r.node}, ${r.ms} ms). If the reason is a DNS or connection error, the network host ${new URL(r.api).hostname} is missing from the plugin's settings; add it under Test & configure and load the tools again.${r.env.length ? ` Environment present: ${r.env.join(", ")}.` : ""}`), structuredContent: r };
});

// ---------------------------------------------------------------- reads
server.registerTool("ember_markets", {
  title: "Ember markets",
  description: "The coins on Ember's launchpad right now: price, market cap, progress to graduation, 24h volume, holders, the pair each one trades against and its reward module. Sort by hot (default), new, graduating, volume, mcap or holders; filter by a word in the symbol or name. Start here before trading.",
  inputSchema: { sort: z.enum(SORTS).optional().describe("hot | new | graduating | volume | mcap | holders"), query: z.string().max(40).optional().describe("A word of the symbol or the name"), limit: z.number().int().min(1).max(50).optional().describe("How many (default 10)") },
  outputSchema: { markets: z.array(coinSchema), total: z.number() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ sort, query, limit }) => {
  try {
    const r = await get<{ markets: Coin[]; total: number }>("/agent/markets", { sort, q: query, limit }).catch((e) => (e instanceof EmberError && e.status === 404 ? marketsFallback({ sort, q: query, limit }) : Promise.reject(e)));
    const lines = r.markets.map((c, i) => `${i + 1}. ${row(c)}`);
    return { ...text(lines.length ? `${r.markets.length} of ${r.total} coins on Ember (${sort || "hot"}):\n${lines.join("\n")}` : "No coin matches."), structuredContent: { markets: r.markets, total: r.total } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_coin", {
  title: "One Ember coin",
  description: "Everything about one coin on Ember: price, market cap, curve progress, volume, fees, holders, the pair it trades against, its module, its creator, its page. Pass a symbol, a mint or a pool address.",
  inputSchema: { coin: COIN },
  outputSchema: { coin: coinSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ coin }) => {
  try { const r = await get<{ coin: Coin }>("/agent/coin", { q: coin }).catch((e) => (e instanceof EmberError && e.status === 404 && /route not found/i.test(e.message) ? coinFallback(coin).then((c) => ({ coin: c })) : Promise.reject(e))); return { ...text(`${row(r.coin)}\n${r.coin.description || ""}\nfee ${r.coin.feePct}% per trade · graduates at ${usd(r.coin.graduateUsd)} · creator ${r.coin.creator}${r.coin.launchedVia ? ` (launched through ${r.coin.launchedVia})` : ""}`), structuredContent: { coin: r.coin } }; }
  catch (e) { return fail(e); }
});

server.registerTool("ember_pairs", {
  title: "Ember pairs and launch options",
  description: "What an agent can do on Ember: the pair tokens a coin can be launched on or paid with (SOL, USDC, xStocks, pre-IPO tokens and more), the reward modules, the fee and graduation options, the launch ticket price. Call it before ember_launch.",
  inputSchema: {},
  outputSchema: { launch: z.record(z.string(), z.unknown()), trade: z.record(z.string(), z.unknown()), pairs: z.array(z.object({ ticker: z.string(), name: z.string(), mint: z.string(), decimals: z.number(), group: z.string(), provider: z.string(), usd: z.number() })), demo: z.boolean() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async () => {
  try {
    const c = await get<Capabilities>("/agent").catch((e) => (e instanceof EmberError && e.status === 404 ? pairsFallback() : Promise.reject(e)));
    const pairs = c.pairs.map((p) => `${p.ticker}${p.group && p.group !== "base" ? ` (${p.group})` : ""}`).join(", ");
    return { ...text(`Launch ticket ${c.launch.price.sol} SOL (${c.launch.enabled ? "open" : "closed right now"}) · fee ${c.launch.feePct.join("/")}% · graduation ${c.launch.graduateUsd.map((g) => usd(g)).join(", ")}.\nModules:\n${c.launch.modules.map((m) => `- ${m.id} (${m.label})${m.blurb ? `: ${m.blurb}` : ""}${m.needs?.length ? ` [needs ${m.needs.join(", ")}]` : ""}`).join("\n")}\n${c.launch.xmoney ? "X Money is open: module xmoney with x_handle pays an X handle in USDC through PayBox." : "X Money is not open on this server right now."}\nPairs (${c.pairs.length}): ${pairs}.\n${c.launch.custodial}`), structuredContent: { launch: c.launch, trade: c.trade, pairs: c.pairs, demo: Boolean(c.demo) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_quote", {
  title: "Quote a trade",
  description: "What an amount buys or sells on an Ember coin right now, without a wallet: the amount out, the minimum after slippage, the venue (the curve, Jupiter after graduation). Buy amounts are in the pay token (the coin's pair by default; SOL or USDC on any pair), sell amounts in the coin.",
  inputSchema: { coin: COIN, side: z.enum(["buy", "sell"]), amount: AMOUNT, pay_with: z.string().max(44).optional().describe("For a buy: the token to pay with (an Ember coin's pair by default, SOL for any other token; or USDC, or any token Jupiter knows)"), receive: z.string().max(44).optional().describe("For a sell of a non-Ember token: the token to receive (SOL by default; USDC, or any token Jupiter knows). Ember coins always sell into their pair."), slippage_bps: z.number().int().min(50).max(1500).optional() },
  outputSchema: { venue: z.string(), coin: tradeCoinSchema, pay: paySchema, quote: quoteSchema, warnings: warningsSchema, demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ coin, side, amount, pay_with, receive, slippage_bps }) => {
  try {
    const r = await get<Quote>("/agent/quote", { coin, side, amount, pay_with, receive, slippage_bps });
    const q = r.quote as Record<string, string | number | undefined>;
    return { ...text(`${side === "buy" ? `${amount} ${r.pay.ticker} buys about ${q.amountOut} ${r.coin.symbol}` : `${amount} ${r.coin.symbol} sells for about ${q.amountOut} ${r.pay.ticker}`}${q.minimumAmountOut ? ` (at least ${q.minimumAmountOut} after slippage)` : ""} on ${r.venue}${q.priceImpactPct ? ` · impact ${Number(q.priceImpactPct).toFixed(2)}%` : ""}${r.demo ? " (demo figures)" : ""}.${r.warnings?.length ? `\nWarnings: ${r.warnings.join(" · ")}` : ""}`), structuredContent: { venue: r.venue, coin: r.coin, pay: r.pay, quote: r.quote, ...(r.warnings?.length ? { warnings: r.warnings } : {}), ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_poly", {
  title: "Poly's desk (Polymarket, read by an agent)",
  description: "Ember's POLY desk: the busiest Polymarket prediction markets right now with the price, the moves and the read of Poly, Ember's analyst agent (YES / NO / WAIT with a confidence and a headline). For context on what the crowd is pricing; not financial advice.",
  inputSchema: { limit: z.number().int().min(1).max(24).optional().describe("How many markets (default 8)") },
  outputSchema: { markets: z.array(z.object({ id: z.string(), question: z.string(), url: z.string(), yesPct: z.number(), move24hPts: z.number(), volume24hUsd: z.number(), endDate: z.string(), category: z.string(), heat: z.number(), read: z.object({ direction: z.string(), confidence: z.number(), headline: z.string() }).nullable() })), alerts: z.array(z.object({ kind: z.string(), text: z.string(), at: z.number() })), at: z.number() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ limit }) => {
  try {
    const d = await get<PolyDesk>("/poly", { refresh: 0 });
    const markets = d.markets.slice(0, limit || 8).map((m) => ({ id: m.conditionId, question: m.question, url: m.url, yesPct: Math.round(m.yes * 100), move24hPts: Math.round((m.signals?.move24h || 0) * 100), volume24hUsd: Math.round(m.volume24h || 0), endDate: m.endDate || "", category: m.category || "", heat: m.heat || 0, read: m.brief ? { direction: m.brief.direction, confidence: m.brief.confidence, headline: m.brief.headline } : null }));
    const alerts = (d.alerts || []).slice(0, 8).map((a) => ({ kind: a.kind, text: a.text, at: a.at }));
    return { ...text(markets.map((m, i) => `${i + 1}. ${m.question} · YES ${m.yesPct}% (${m.move24hPts >= 0 ? "+" : ""}${m.move24hPts} pts 24h) · ${usd(m.volume24hUsd)} 24h${m.read ? ` · Poly: ${m.read.direction} ${m.read.confidence}%: ${m.read.headline}` : ""} · id ${m.id}`).join("\n") || "The desk is empty right now."), structuredContent: { markets, alerts, at: d.at || 0 } };
  } catch (e) { return fail(e); }
});

// Poly, one level deeper: a market in full, a search of Polymarket, a question to the analyst
type PolyMarketFull = { conditionId: string; question: string; url: string; yes: number; volume24h: number; endDate: string; category: string; heat: number; signals: { move1h: number; move24h: number; move7d: number; volRatio: number }; brief: { direction: string; confidence: number; headline: string; why?: string[]; watch?: string[]; risks?: string[]; news?: string[]; at: number; agent?: string } | null; history: Array<[number, number]>; trades: Array<Record<string, unknown>>; holders: Array<Record<string, unknown>>; comments: Array<Record<string, unknown>>; alerts: Array<{ id: number; kind: string; text: string; at: number }>; now: number };
server.registerTool("ember_poly_market", {
  title: "One market on Poly's desk, in full",
  description: "One Polymarket market as Poly's desk holds it: the price and its moves (1h / 24h / 7d, volume ratio), Poly's full read (direction, confidence, headline, why, what to watch, risks, news), the price history, the latest trades, the largest holders, recent comments and the desk's alerts for it. Pass the id from ember_poly.",
  inputSchema: { id: z.string().min(6).max(80).describe("The market id (conditionId) from ember_poly") },
  outputSchema: { market: z.record(z.string(), z.unknown()) },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ id }) => {
  try {
    const m = await get<PolyMarketFull>("/poly/market", { id }); const b = m.brief;
    const lines = [`${m.question} · YES ${Math.round(m.yes * 100)}% · 24h ${(m.signals?.move24h || 0) >= 0 ? "+" : ""}${Math.round((m.signals?.move24h || 0) * 100)} pts, 7d ${Math.round((m.signals?.move7d || 0) * 100)} pts · ${usd(m.volume24h || 0)} 24h · ends ${m.endDate || "?"} · ${m.url}`];
    if (b) { lines.push(`Poly: ${b.direction} at ${b.confidence}%: ${b.headline}`); if (b.why?.length) lines.push(`Why: ${b.why.join(" · ")}`); if (b.watch?.length) lines.push(`Watch: ${b.watch.join(" · ")}`); if (b.risks?.length) lines.push(`Risks: ${b.risks.join(" · ")}`); if (b.news?.length) lines.push(`News: ${b.news.join(" · ")}`); } else lines.push("Poly has not briefed this one yet.");
    if (m.alerts?.length) lines.push(`Alerts: ${m.alerts.slice(0, 4).map((a) => a.text).join(" · ")}`);
    return { ...text(lines.join("\n")), structuredContent: { market: { ...m, trades: (m.trades || []).slice(0, 10), holders: (m.holders || []).slice(0, 10), comments: (m.comments || []).slice(0, 6), history: (m.history || []).slice(-48) } } };
  } catch (e) { return fail(e); }
});
server.registerTool("ember_poly_search", {
  title: "Search Polymarket",
  description: "Search Polymarket's events and markets by words (an election, a team, a token, a date): titles, 24h volume and the open markets under each event with their prices. Markets found here that are also on Poly's desk can be opened with ember_poly_market and asked about with ember_poly_ask.",
  inputSchema: { query: z.string().min(2).max(80) },
  outputSchema: { events: z.array(z.record(z.string(), z.unknown())), tags: z.array(z.object({ id: z.string(), label: z.string(), slug: z.string() })) },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ query }) => {
  try {
    const r = await get<{ events: Array<{ id: string; slug: string; title: string; volume24h: number; markets: Array<{ conditionId?: string; question?: string; yes?: number }> }>; tags: Array<{ id: string; label: string; slug: string }> }>("/poly/search", { q: query });
    const lines = r.events.slice(0, 8).map((ev, i) => `${i + 1}. ${ev.title} · ${usd(ev.volume24h || 0)} 24h${ev.markets?.length ? `: ${ev.markets.slice(0, 4).map((m) => `${m.question || "?"} ${m.yes != null ? `${Math.round(Number(m.yes) * 100)}%` : ""}${m.conditionId ? ` (id ${m.conditionId})` : ""}`).join("; ")}` : ""}`);
    return { ...text(lines.join("\n") || "Nothing on Polymarket matches."), structuredContent: { events: r.events.slice(0, 8), tags: r.tags || [] } };
  } catch (e) { return fail(e); }
});
server.registerTool("ember_poly_ask", {
  title: "Ask Poly about a market",
  description: "Put a question to Poly, Ember's Polymarket analyst agent, about one market on her desk ('what would flip this?', 'is the move news or flow?'). She answers from the market's data, her last brief and the news she has; a few sentences. Rate-limited and budgeted per day; not financial advice. Pass the id from ember_poly.",
  inputSchema: { id: z.string().min(6).max(80).describe("The market id (conditionId) from ember_poly"), question: z.string().min(3).max(400) },
  outputSchema: { answer: z.string(), agent: z.string(), at: z.number() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ id, question }) => {
  try { const r = await post<{ answer: string; agent: string; at: number }>("/poly/ask", { id, question }); return { ...text(`${r.agent}: ${r.answer}`), structuredContent: { answer: r.answer, agent: r.agent, at: r.at || 0 } }; }
  catch (e) { return fail(e); }
});

// ---------------------------------------------------------------- trades: one unsigned transaction for the user's wallet
const proposalOutput = { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), venue: z.string(), coin: tradeCoinSchema, pay: paySchema, quote: quoteSchema, warnings: warningsSchema, demo: z.boolean().optional() };
async function trade(side: "buy" | "sell", args: { sender: string; coin: string; amount: string; pay_with?: string; receive?: string; slippage_bps?: number }) {
  const r = await post<Trade>("/agent/trade", { sender: args.sender, pool: args.coin, side, amount: args.amount, pay_with: args.pay_with, receive: args.receive, slippage_bps: args.slippage_bps });
  const proposal = proposeSolana({ transactionBase64: r.transactionBase64 });
  const q = r.quote as Record<string, string | number | undefined>; const warn = r.warnings?.length ? ` Warnings: ${r.warnings.join(" · ")}` : "";
  const summary = side === "buy"
    ? `Buy ${r.coin.symbol} with ${args.amount} ${r.pay.ticker}: about ${q.amountOut ?? q.quoteAmount} ${q.amountOut ? r.coin.symbol : r.pay.ticker}${q.minimumAmountOut ? ` (at least ${q.minimumAmountOut})` : ""} on ${r.venue}. PayBox shows the transaction for ${args.sender} to approve.${r.demo ? " Demo: the transaction is a memo, nothing trades." : ""}${warn}`
    : `Sell ${args.amount} ${r.coin.symbol} for about ${q.amountOut} ${r.pay.ticker}${q.minimumAmountOut ? ` (at least ${q.minimumAmountOut})` : ""} on ${r.venue}. PayBox shows the transaction for ${args.sender} to approve.${r.demo ? " Demo: the transaction is a memo, nothing trades." : ""}${warn}`;
  return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, venue: r.venue, coin: r.coin, pay: r.pay, quote: r.quote, ...(r.warnings?.length ? { warnings: r.warnings } : {}), ...(r.demo ? { demo: true } : {}) } };
}
server.registerTool("ember_buy", {
  title: "Buy a coin (Ember, or any Solana token)",
  description: "Propose a buy for the user's PayBox wallet: one unsigned Solana transaction. An Ember coin buys on its bonding curve (Jupiter once graduated, or a routed buy when paying with SOL or USDC on another pair); ANY other Solana token (a mint address, or a ticker Jupiter knows: RAY, JUP, PUMP, a pump.fun coin's mint…) buys through Jupiter's best route, paid in SOL by default. PayBox reviews, simulates and signs it with the user's approval; nothing moves until then. For a token you have not traded before, call ember_token first and read its warnings; quote with ember_quote when the size matters.",
  inputSchema: { sender: SENDER, coin: COIN, amount: AMOUNT.describe("How much of the pay token to spend, in human units (e.g. \"0.1\" SOL)"), pay_with: z.string().max(44).optional().describe("The token to pay with: an Ember coin's pair by default, SOL for any other token; or USDC, or any token Jupiter knows"), slippage_bps: z.number().int().min(50).max(1500).optional().describe("Slippage tolerance in basis points (default 300 = 3%)") },
  outputSchema: proposalOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async (args) => { try { return await trade("buy", args); } catch (e) { return fail(e); } });

server.registerTool("ember_sell", {
  title: "Sell a coin (Ember, or any Solana token)",
  description: "Propose a sell from the user's PayBox wallet: one unsigned Solana transaction. An Ember coin sells into its pair token (the curve, or Jupiter once graduated); ANY other Solana token sells through Jupiter into SOL by default (or `receive`: USDC or another token). Amount in coins. PayBox reviews and signs it with the user's approval. ember_wallet shows what the wallet holds.",
  inputSchema: { sender: SENDER, coin: COIN, amount: AMOUNT.describe("How many coins to sell, in human units"), receive: z.string().max(44).optional().describe("Non-Ember tokens only: what to receive (SOL by default, USDC, or any token Jupiter knows)"), slippage_bps: z.number().int().min(50).max(1500).optional() },
  outputSchema: proposalOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async (args) => { try { return await trade("sell", args); } catch (e) { return fail(e); } });

// ---------------------------------------------------------------- 🪙 any Solana token: research, swap, send, receive, balances, history
const sideSchema = z.object({ symbol: z.string(), name: z.string(), pool: z.string(), mint: z.string(), page: z.string(), graduated: z.boolean(), priceUsd: z.number().optional() });
const swapQuoteSchema = z.object({ amountIn: z.string(), amountOut: z.string(), minimumAmountOut: z.string(), priceImpactPct: z.number(), route: z.array(z.string()), slippageBps: z.number(), platformFeeBps: z.number() });
const fmtUsd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${Math.round(v).toLocaleString("en-US")}` : v >= 1 ? `$${v.toFixed(2)}` : v > 0 ? `$${v.toPrecision(3)}` : "$0");
server.registerTool("ember_token", {
  title: "Research a Solana token before touching it",
  description: "Everything an agent should read before buying, selling or sending ANY Solana token (a mint address, or a ticker): what it is (name, program: SPL or Token-2022, decimals, verified on Jupiter, launchpad and bonding-curve state), the market (price, market cap, liquidity, 24h volume and change, holders, Jupiter's organic score, the deepest DexScreener pair), the chain facts that change a trade (mint and freeze authority live or not, Token-2022 extensions: transfer fee, transfer hook, permanent delegate, non-transferable, frozen by default), the ten largest accounts' share of supply, and plain-language WARNINGS. Call it before the first ember_buy or ember_send of a token the user names; repeat the warnings to the user.",
  inputSchema: { token: TOKEN },
  outputSchema: { token: z.record(z.string(), z.unknown()), market: z.record(z.string(), z.unknown()), chain: z.record(z.string(), z.unknown()).nullable(), holders: z.record(z.string(), z.unknown()).nullable(), audit: z.record(z.string(), z.unknown()).nullable(), warnings: z.array(z.string()), notes: z.array(z.string()), at: z.number(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ token }) => {
  try {
    const r = await get<TokenSheet>("/agent/token", { q: token }); const t = r.token, m = r.market;
    const lines = [
      `${t.symbol} (${t.name}) · ${t.mint} · ${t.program === "token2022" ? "Token-2022" : "SPL"} · ${t.decimals} decimals${t.verified ? " · verified on Jupiter" : ""}${t.launchpad ? ` · ${t.launchpad}` : ""}`,
      `price ${fmtUsd(m.priceUsd)} · mcap ${fmtUsd(m.mcapUsd)} · liquidity ${fmtUsd(m.liquidityUsd)} · 24h volume ${fmtUsd(m.volume24hUsd)} (${m.priceChange24hPct >= 0 ? "+" : ""}${m.priceChange24hPct.toFixed(1)}%) · ${m.holders ? `${m.holders.toLocaleString("en-US")} holders · ` : ""}${m.organicLabel ? `organic score ${m.organicScore} (${m.organicLabel}) · ` : ""}${m.dex ? `deepest pair on ${m.dex.dex} vs ${m.dex.quote} (${fmtUsd(m.dex.liquidityUsd)})` : "no DexScreener pair"}`,
      r.chain ? `chain: supply ${r.chain.supply} · mint authority ${r.chain.mintAuthority ? "LIVE" : "none"} · freeze authority ${r.chain.freezeAuthority ? "LIVE" : "none"}${r.chain.extensions.length ? ` · extensions ${r.chain.extensions.join(", ")}` : ""}${r.chain.transferFeeBps ? ` · transfer fee ${r.chain.transferFeeBps / 100}%` : ""}` : "chain: not read",
      r.holders ? `top 10 accounts hold ${r.holders.top10Pct}% of supply (top 20: ${r.holders.top20Pct}%)` : "",
      r.warnings.length ? `WARNINGS: ${r.warnings.join(" · ")}` : "No warnings.", r.notes.length ? `Notes: ${r.notes.join(" · ")}` : "", `${t.page} · ${t.dexscreener}${r.demo ? " · demo figures" : ""}`,
    ].filter(Boolean);
    return { ...text(lines.join("\n")), structuredContent: r as unknown as Record<string, unknown> };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_swap", {
  title: "Swap any token for any token",
  description: "Propose a swap between any two Solana tokens for the user's PayBox wallet through Jupiter's best route (Raydium, Meteora, Orca, PumpSwap, the pump.fun curve, Token-2022 mints): one unsigned transaction, amount in the `from` token. Use ember_buy / ember_sell for the SOL side of a trade; this is for token-to-token (RAY to JUP, USDC to an xStock…). Quote first with slippage in mind; PayBox reviews, simulates and signs with the user's approval.",
  inputSchema: { sender: SENDER, from: TOKEN.describe("The token to give"), to: TOKEN.describe("The token to receive"), amount: AMOUNT.describe("How much of `from` to swap, in human units"), slippage_bps: z.number().int().min(50).max(1500).optional().describe("Slippage tolerance in basis points (default 300 = 3%)") },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), venue: z.string(), from: sideSchema, to: sideSchema, quote: swapQuoteSchema, warnings: z.array(z.string()), demo: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ sender, from, to, amount, slippage_bps }) => {
  try {
    const r = await post<Swap>("/agent/swap", { sender, from, to, amount, slippage_bps }); const proposal = proposeSolana({ transactionBase64: r.transactionBase64 });
    const summary = `Swap ${r.quote.amountIn} ${r.from.symbol} for about ${r.quote.amountOut} ${r.to.symbol} (at least ${r.quote.minimumAmountOut}; impact ${r.quote.priceImpactPct.toFixed(2)}%${r.quote.platformFeeBps ? `; Ember fee ${r.quote.platformFeeBps / 100}%` : ""}) via ${r.quote.route.join(" → ") || r.venue}. PayBox shows the transaction for ${sender} to approve.${r.demo ? " Demo: the transaction is a memo, nothing trades." : ""}${r.warnings.length ? ` Warnings: ${r.warnings.join(" · ")}` : ""}`;
    return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, venue: r.venue, from: r.from, to: r.to, quote: r.quote, warnings: r.warnings, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_send", {
  title: "Send SOL or any token",
  description: "Propose a transfer from the user's PayBox wallet: SOL or any token (a mint or a ticker), to a Solana address or an SNS name (name.sns; .sol names are being upgraded to .sns in October 2026 and are refused while paused, with what the .sns twin resolves to), with an optional memo. One unsigned transaction; the recipient's token account is created when missing (the sender pays its rent, about 0.002 SOL). Token-2022 transfer fees and hooks are handled and reported. PayBox reviews and signs with the user's approval. Confirm the recipient with the user before calling.",
  inputSchema: { sender: SENDER, to: z.string().min(3).max(64).describe("The recipient: a base58 address or an SNS name such as name.sns"), token: TOKEN.optional().describe("What to send: SOL (default) or a token mint/ticker"), amount: AMOUNT.describe("How much, in human units"), memo: z.string().max(200).optional().describe("An optional memo written on chain") },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), kind: z.string(), to: z.string(), toName: z.string(), token: z.object({ symbol: z.string(), mint: z.string(), decimals: z.number(), program: z.string(), page: z.string().optional() }), amount: z.string(), receives: z.string(), feeBps: z.number(), createsAccount: z.boolean(), memo: z.string(), warnings: z.array(z.string()), demo: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, async ({ sender, to, token, amount, memo }) => {
  try {
    const r = await post<Transfer>("/agent/transfer", { sender, to, token: token || "SOL", amount, memo }); const proposal = proposeSolana({ transactionBase64: r.transactionBase64 });
    const summary = `Send ${r.amount} ${r.token.symbol} to ${r.toName ? `${r.toName} (${r.to})` : r.to}${r.receives !== r.amount ? `; ${r.receives} arrives after the token's ${r.feeBps / 100}% transfer fee` : ""}${r.createsAccount ? "; creates the recipient's token account (rent paid by the sender)" : ""}${r.memo ? `; memo "${r.memo}"` : ""}. PayBox shows the transaction for ${sender} to approve.${r.demo ? " Demo: the transaction is a memo, nothing moves." : ""}${r.warnings.length ? ` Warnings: ${r.warnings.join(" · ")}` : ""}`;
    return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, kind: r.kind, to: r.to, toName: r.toName, token: r.token, amount: r.amount, receives: r.receives, feeBps: r.feeBps, createsAccount: r.createsAccount, memo: r.memo, warnings: r.warnings, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_receive", {
  title: "Receive: the address to share",
  description: "What to give someone who wants to pay the user: the wallet address, a Solana Pay link (wallets read it as a QR; optional token and amount), and for a token the account it lands in. Anyone can send SOL or any token to the address; the sender creates the token account when it is missing. Use ember_history afterwards to see it arrive.",
  inputSchema: { address: ADDRESS, token: TOKEN.optional().describe("Optional: the token expected (SOL by default)"), amount: AMOUNT.optional().describe("Optional: the amount expected, in human units") },
  outputSchema: { address: z.string(), solanaPay: z.string(), token: z.object({ symbol: z.string(), mint: z.string(), decimals: z.number(), program: z.string() }).nullable(), tokenAccount: z.string(), note: z.string(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ address, token, amount }) => {
  try { const r = await get<Receive>("/agent/receive", { address, token, amount }); return { ...text(`Receive at ${r.address}${r.token ? ` (${r.token.symbol}; token account ${r.tokenAccount})` : ""}. Solana Pay link: ${r.solanaPay}. ${r.note}`), structuredContent: r as unknown as Record<string, unknown> }; }
  catch (e) { return fail(e); }
});

server.registerTool("ember_wallet", {
  title: "A wallet's balances",
  description: "What a Solana wallet holds right now: SOL and every token account (SPL and Token-2022) with amounts, USD prices and values, Ember coins marked with their page, sorted by value, with the total. Use it before a sell (how much is there), after a trade (did it land), or to answer 'what do I own'.",
  inputSchema: { address: ADDRESS },
  outputSchema: { address: z.string(), sol: z.object({ amount: z.number(), usd: z.number(), priceUsd: z.number() }), tokens: z.array(z.record(z.string(), z.unknown())), count: z.number(), truncated: z.boolean(), totalUsd: z.number(), at: z.number(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ address }) => {
  try {
    const r = await get<Wallet>("/agent/wallet", { address });
    const rows = r.tokens.slice(0, 25).map((t) => `${t.amount} ${t.symbol}${t.usd ? ` (${fmtUsd(t.usd)})` : ""}${t.ember ? " · Ember coin" : ""}`);
    return { ...text(`${r.address}: ${r.sol.amount.toFixed(4)} SOL (${fmtUsd(r.sol.usd)})${rows.length ? `; ${rows.join(", ")}` : "; no tokens"}${r.count > 25 ? `; and ${r.count - 25} more` : ""}. Total about ${fmtUsd(r.totalUsd)}.${r.demo ? " Demo figures." : ""}`), structuredContent: r as unknown as Record<string, unknown> };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_history", {
  title: "A wallet's recent transactions",
  description: "The wallet's last transactions as balance changes: swaps, sends, receipts, failures, with the SOL and token deltas, the fee, the time, a memo when there is one, and an explorer link. Use it to confirm a trade or a payment landed, or to answer 'what happened in my wallet'.",
  inputSchema: { address: ADDRESS, limit: z.number().int().min(1).max(25).optional().describe("How many (default 10)") },
  outputSchema: { address: z.string(), rows: z.array(z.record(z.string(), z.unknown())), at: z.number(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ address, limit }) => {
  try {
    const r = await get<History>("/agent/history", { address, limit });
    const when = (at: number) => { const s = Math.max(0, Math.floor(Date.now() / 1000) - at); return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)}m ago` : s < 172800 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
    const lines = r.rows.map((x, i) => `${i + 1}. ${when(x.at)} · ${x.kind}${x.ok ? "" : " (FAILED)"}: ${[x.solDelta ? `${x.solDelta > 0 ? "+" : ""}${x.solDelta} SOL` : "", ...x.tokens.map((t) => `${t.delta > 0 ? "+" : ""}${t.delta} ${t.symbol}`)].filter(Boolean).join(", ") || "no balance change"}${x.memo ? ` · memo "${x.memo}"` : ""} · ${x.explorer}`);
    return { ...text(lines.length ? lines.join("\n") : "No transactions yet."), structuredContent: r as unknown as Record<string, unknown> };
  } catch (e) { return fail(e); }
});

// ---------------------------------------------------------------- launches, by ticket
const ticketText = (t: Ticket) => `Ticket ${t.ticket} · ${t.status}: ${t.coin.name} (${t.coin.symbol}) on ${t.coin.pair}, module ${t.coin.module}${t.coin.xHandle ? ` paying ${t.coin.xHandles || `@${t.coin.xHandle}`}` : ""}, fee ${t.coin.feePct}%, graduates at ${usd(t.coin.graduateUsd)} · ${t.price.sol} SOL to ${t.price.to} with memo "${t.price.memo}"${t.page ? ` · live at ${t.page} (mint ${t.mint}, pool ${t.pool})` : ""}${t.error ? ` · ${t.error}` : ""}${t.warning ? ` · ${t.warning}` : ""}. Next: ${t.next}`;
server.registerTool("ember_launch", {
  title: "Launch a coin on Ember",
  description: "Launch a new coin on Ember's launchpad on any pair (SOL, USDC, an xStock, a pre-IPO token: see ember_pairs) with a reward module (holders, keep, burn, lotto, tollgate and more; xmoney pays an X handle in USDC through PayBox, give x_handle). Opens a launch ticket and returns the payment as one Solana transaction for the user's PayBox wallet: a SOL transfer to Ember's platform wallet carrying the ticket's memo. Once PayBox has signed and broadcast it, call ember_launch_status with the transaction signature: Ember verifies the payment on chain and launches the coin custodially within a minute, with the paying wallet named as the creator (the keeper pays the module's creator side to it). Nothing launches before the payment confirms.",
  inputSchema: {
    sender: SENDER, name: z.string().min(2).max(32).describe("The coin's name (2 to 32 characters)"), symbol: z.string().min(2).max(10).describe("The ticker (2 to 10 letters or digits)"),
    description: z.string().max(600).optional(), image_url: z.string().url().max(500).optional().describe("An https URL of the coin's image (PNG, JPEG, WebP or GIF)"),
    quote: z.string().max(44).optional().describe("The pair to launch on: a ticker or mint from ember_pairs (default SOL)"), module: z.string().max(20).optional().describe("The reward module: holders (default), keep, burn, bounty, dip, diamond, lotto, deep, booster, vault, ghost, veil, tollgate, reflection, turnstile"),
    fee_pct: z.number().optional().describe("The trade tax: 1, 2 (default), 2.5 or 3 (lotto and turnstile run on 3)"), graduate_usd: z.number().int().optional().describe("The market cap the curve graduates at: 15000, 25000, 35000 (default), 40000, 69000 or 100000"), holders_pct: z.number().optional().describe("holders module only: the share of the creator side that goes to the holders, 10 to 100 (default 100)"),
    website: z.string().url().max(300).optional(), x: z.string().url().max(300).optional(), telegram: z.string().url().max(300).optional(),
    x_handle: z.string().max(16).optional().describe("module xmoney: the X handle whose PayBox wallet receives the coin's fees in USDC (without @). The handle must have 'Let people pay me' on in PayBox; until then its money is booked and claimable the day it opts in."),
    x_handles: z.array(z.object({ handle: z.string().max(16), pct: z.number() })).max(3).optional().describe("module xmoney: up to three handles with a split in percent adding up to 100 (instead of x_handle)"),
    x_speed: z.enum(["standard", "fast", "whale"]).optional().describe("module xmoney: how often the milestones pay (fast from $2, standard from $5, whale fewer and fatter)"), x_charity: z.boolean().optional().describe("module xmoney: flag the coin as a charity drive"),
  },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), ticket: ticketSchema },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async (a) => {
  try {
    const t = await post<Ticket>("/agent/launch", { wallet: a.sender, name: a.name, symbol: a.symbol, description: a.description, image_url: a.image_url, quote: a.quote, module: a.module, fee_pct: a.fee_pct, graduate_usd: a.graduate_usd, holders_pct: a.holders_pct, website: a.website, x: a.x, telegram: a.telegram, x_handle: a.x_handle, x_handles: a.x_handles, x_speed: a.x_speed, x_charity: a.x_charity });
    if (!t.transactionBase64) throw new EmberError(`the ticket is ${t.status}: ${t.next}`);
    const proposal = proposeSolana({ transactionBase64: t.transactionBase64, notAfterUnix: t.expiresAt });
    const { transactionBase64: _omit, ...ticket } = t; void _omit;
    const summary = `${ticketText(t)}${t.demo ? " Demo: the ticket pays itself after a minute, nothing is on chain." : ""}`;
    return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, ticket } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_launch_status", {
  title: "Launch ticket status",
  description: "The state of a launch ticket: open (unpaid), paid, launching, launched (with the mint, the pool and the page), failed or expired. Pass the payment's transaction signature the first time after PayBox broadcast it so Ember verifies it at once; without one Ember scans its wallet's recent memos. Ask again after 30 seconds while it is paid or launching.",
  inputSchema: { ticket: z.string().min(6).max(24).describe("The ticket id from ember_launch"), signature: z.string().max(100).optional().describe("The Solana transaction signature of the payment, from PayBox's request result") },
  outputSchema: { ticket: ticketSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ ticket, signature }) => {
  try { const t = await get<Ticket>("/agent/launch", { id: ticket, signature }); const { transactionBase64: _omit, ...view } = t; void _omit; return { ...text(ticketText(t)), structuredContent: { ticket: view } }; }
  catch (e) { return fail(e); }
});

// ---------------------------------------------------------------- 📈 Jupiter Perps: leveraged longs and shorts from the user's own wallet
const MARKET = z.string().min(3).max(12).describe("The market: SOL, ETH or BTC (Jupiter's JLP markets; wBTC and wETH are accepted spellings)");
const SIDE = z.enum(["long", "short"]).describe("long (profits when the price rises) or short (profits when it falls)");
const PRICE = z.number().positive().describe("A USD price of the market token, e.g. 250 for SOL at $250");
const perpOrderSchema = z.object({ request: z.string(), kind: z.string(), market: z.string(), side: z.string(), triggerUsd: z.number().nullable(), triggerAbove: z.boolean().nullable(), sizeUsd: z.number(), entirePosition: z.boolean(), collateralDelta: z.string(), receive: z.string(), createdAt: z.number(), counter: z.string() });
const perpPositionSchema = z.object({ market: z.string(), side: z.string(), address: z.string(), sizeUsd: z.number(), collateralUsd: z.number(), leverage: z.number(), entryUsd: z.number(), markUsd: z.number(), liquidationUsd: z.number(), pnlUsd: z.number(), pnlPct: z.number(), borrowFeeUsd: z.number(), closeFeeUsd: z.number(), netValueUsd: z.number(), collateralToken: z.string(), openedAt: z.number(), updatedAt: z.number(), orders: z.array(perpOrderSchema), takeProfit: z.number().nullable(), stopLoss: z.number().nullable() });
const perpNextSchema = z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()), afterSeconds: z.number().optional(), then: z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()), when: z.string() }).nullable().optional(), ifStillPending: z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) }).optional() });
const perpTxOutput = { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), venue: z.string(), action: z.string(), detail: z.record(z.string(), z.unknown()), warnings: z.array(z.string()), next: perpNextSchema, demo: z.boolean().optional() };
const money = (v: number) => `${v < 0 ? "-" : ""}$${Math.abs(v) >= 1000 ? Math.round(Math.abs(v)).toLocaleString("en-US") : Math.abs(v).toFixed(2)}`;
const px = (v: number) => (v >= 1000 ? `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : v >= 10 ? `$${v.toFixed(2)}` : `$${v.toFixed(4)}`);
const posLine = (p: PerpPosition) => `${p.side.toUpperCase()} ${p.market} · size ${money(p.sizeUsd)} at ${p.leverage}x · collateral ${money(p.collateralUsd)} (${p.collateralToken}) · entry ${px(p.entryUsd)} · mark ${px(p.markUsd)} · PnL ${money(p.pnlUsd)} (${p.pnlPct >= 0 ? "+" : ""}${p.pnlPct}%) · liquidation ${px(p.liquidationUsd)} · fees owed ${money(p.borrowFeeUsd + p.closeFeeUsd)} · net ${money(p.netValueUsd)}${p.takeProfit ? ` · TP ${px(p.takeProfit)}` : ""}${p.stopLoss ? ` · SL ${px(p.stopLoss)}` : ""}${p.orders.length ? ` · orders: ${p.orders.map((o) => `${o.kind}${o.triggerUsd ? ` @ ${px(o.triggerUsd)}` : ""} [${o.request}]`).join(", ")}` : " · no TP/SL set"}`;
const nextLine = (n: PerpTx["next"]) => `Next: once PayBox confirms the signature, wait about ${n.afterSeconds || 15} s and call ${n.tool} (Jupiter's keeper fills the request; the signature is not the fill).${n.then ? ` ${n.then.when}, call ${n.then.tool} with ${JSON.stringify(n.then.args)}.` : ""}${n.ifStillPending ? ` If the request still shows under pending after a minute, cancel it with ${n.ifStillPending.tool} (request ${String(n.ifStillPending.args.request)}) and try again.` : ""}`;
async function perpTx(path: string, body: Record<string, unknown>, summarize: (r: PerpTx) => string) {
  const r = await post<PerpTx>(path, body); const proposal = proposeSolana({ transactionBase64: r.transactionBase64 });
  const { transactionBase64: _omit, versioned: _v, venue, action, warnings, next, demo, note, ...detail } = r; void _omit; void _v;
  const summary = `${summarize(r)} PayBox shows the transaction for ${String(body.sender)} to approve.${demo ? ` Demo: ${note || "the transaction is a memo, nothing trades"}.` : ""}${warnings?.length ? ` Warnings: ${warnings.join(" · ")}` : ""} ${nextLine(next)}`;
  return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, venue, action, detail, warnings: warnings || [], next, ...(demo ? { demo: true } : {}) } };
}
server.registerTool("ember_perp_markets", {
  title: "Jupiter Perps markets",
  description: "The perpetual markets the user can trade from their PayBox wallet on Jupiter Perps: SOL, ETH and BTC against the JLP pool at the oracle price, up to 100x. For each: the mark price, the open and close fee (base bps plus a price-impact bps that grows with size), the hourly borrow rate for longs and shorts, the liquidity available, the collateral token (the market token for longs, USDC for shorts; pay with SOL or USDC and Jupiter's keeper swaps). Read it before ember_perp_open; the mark is also what take profit and stop loss trigger on.",
  inputSchema: {},
  outputSchema: { venue: z.string(), site: z.string(), markets: z.array(z.record(z.string(), z.unknown())), payWith: z.array(z.string()), receive: z.array(z.string()), minCollateralUsd: z.number(), slippageBps: z.object({ default: z.number(), min: z.number(), max: z.number() }), fillSeconds: z.number(), notes: z.array(z.string()), at: z.number(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async () => {
  try {
    const m = await get<PerpMarkets>("/agent/perps/markets");
    const lines = m.markets.map((x) => `${x.symbol}: mark ${px(x.markUsd)} · open/close fee ${x.openFeeBps}/${x.closeFeeBps} bps + impact · borrow ${x.borrowRateHourlyPct.long}%/h long, ${x.borrowRateHourlyPct.short}%/h short · liquidity ${money(x.availableLongUsd)} long / ${money(x.availableShortUsd)} short · leverage ${x.leverage.min}x to ${x.leverage.max}x · collateral ${x.collateral.long} (long) / ${x.collateral.short} (short)`);
    return { ...text(`Jupiter Perps (JLP markets), ${m.payWith.join(" or ")} to pay, at least $${m.minCollateralUsd} of collateral:\n${lines.join("\n")}\n${m.notes.join(" ")}${m.demo ? " (demo figures)" : ""}`), structuredContent: m as unknown as Record<string, unknown> };
  } catch (e) { return fail(e); }
});
server.registerTool("ember_perp_positions", {
  title: "A wallet's Jupiter Perps positions",
  description: "Every open position of a wallet on Jupiter Perps (SOL, ETH, BTC, long and short) with the chain's own numbers: size, collateral, leverage, entry, mark, unrealised PnL, the borrow fee accrued and the close fee owed, the net value, the LIQUIDATION price, and the orders waiting on it (take profit, stop loss, with their request addresses), plus `pending`: requests Jupiter's keeper has not filled yet (an open or close just sent). Call it after every perps transaction (wait about 15 s), and whenever the user asks how a trade is doing. To follow a position, read it again at intervals and act with ember_perp_close or ember_perp_tpsl; the TP/SL orders themselves run on chain without you.",
  inputSchema: { wallet: ADDRESS },
  outputSchema: { wallet: z.string(), venue: z.string(), positions: z.array(perpPositionSchema), pending: z.array(perpOrderSchema), ordersError: z.string().optional(), marks: z.record(z.string(), z.number()), at: z.number(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ wallet }) => {
  try {
    const r = await get<PerpPositions>("/agent/perps/positions", { wallet });
    const lines = r.positions.map((p, i) => `${i + 1}. ${posLine(p)}`); const pend = r.pending.map((o) => `${o.kind} on ${o.market} ${o.side}${o.sizeUsd ? ` (${money(o.sizeUsd)})` : ""} [${o.request}]`);
    return { ...text(`${r.wallet}: ${r.positions.length ? `${r.positions.length} open position(s) on Jupiter Perps\n${lines.join("\n")}` : "no open position on Jupiter Perps"}${pend.length ? `\nPending (not filled yet): ${pend.join("; ")}` : ""}${r.ordersError ? `\n(the orders could not be read: ${r.ordersError})` : ""}\nMarks: ${Object.entries(r.marks).map(([k, v]) => `${k} ${px(v)}`).join(", ")}${r.demo ? " (demo figures)" : ""}`), structuredContent: r as unknown as Record<string, unknown> };
  } catch (e) { return fail(e); }
});
server.registerTool("ember_perp_open", {
  title: "Open a perp position (Jupiter Perps)",
  description: "Open, or add to, a leveraged long or short on SOL, ETH or BTC for the user's PayBox wallet: one unsigned transaction that writes the request Jupiter's keeper fills within seconds at the oracle price. Collateral is an amount of the pay token (SOL by default, or USDC; the keeper swaps it into the market token for a long or USDC for a short); size = collateral × leverage (1.1x to 100x; above 25x a few percent against the position liquidates it and Jupiter keeps ALL the collateral). Give take_profit and/or stop_loss here and the answer tells you exactly which ember_perp_tpsl call to make once the position is filled (they cannot ride in the same transaction). Confirm market, side, collateral and leverage with the user before calling; the answer carries the fee, the estimated liquidation price and the request address.",
  inputSchema: { sender: SENDER, market: MARKET, side: SIDE, collateral: AMOUNT.describe("How much of the pay token to put up as collateral, in human units (e.g. \"0.5\" SOL or \"100\" USDC); at least $10 worth"), pay_with: z.enum(["SOL", "USDC"]).optional().describe("The token to pay the collateral with (default SOL)"), leverage: z.number().min(1.1).max(100).optional().describe("Leverage, 1.1 to 100 (default 2). Size in USD = collateral × leverage"), size_usd: z.number().positive().optional().describe("Instead of leverage: the position size in USD"), slippage_bps: z.number().int().min(10).max(1000).optional().describe("How far from the mark the fill may land, in basis points (default 100 = 1%)"), take_profit: PRICE.optional().describe("Optional: the take-profit price to set after the fill"), stop_loss: PRICE.optional().describe("Optional: the stop-loss price to set after the fill") },
  outputSchema: perpTxOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async (a) => {
  try { return await perpTx("/agent/perps/open", a, (r) => `Open a ${String(r.side).toUpperCase()} on ${r.market}: ${(r.pay as { amount: string; symbol: string; usd: number }).amount} ${(r.pay as { symbol: string }).symbol} (${money((r.pay as { usd: number }).usd)}) of collateral at ${r.leverage}x = ${money(r.sizeUsd as number)} of size, entry about ${px(r.estimatedEntryUsd as number)}, liquidation about ${px(r.estimatedLiquidationUsd as number)}, open fee ${money((r.fee as { openUsd: number }).openUsd)}, borrow ${(r.fee as { borrowRateHourlyPct: number }).borrowRateHourlyPct}%/h${r.swap ? `; the keeper swaps ${(r.swap as { from: string }).from} to ${(r.swap as { to: string }).to} (at least ${(r.swap as { minimumOut: string }).minimumOut})` : ""}. Request ${r.request}.`); } catch (e) { return fail(e); }
});
server.registerTool("ember_perp_tpsl", {
  title: "Set take profit / stop loss (Jupiter Perps)",
  description: "Put a take profit and/or a stop loss on an OPEN position: on-chain trigger orders that Jupiter's keeper executes at the oracle price when it is reached, whether or not the agent or the user is online. One unsigned transaction; by default it replaces the existing order of the same kind, so calling it again moves the level. For a long the take profit must be above the mark and the stop loss below it (and above the liquidation price, or it could never trigger first); the reverse for a short. size_pct closes part of the position at the trigger (default all). Proceeds arrive in USDC. The position must already show in ember_perp_positions with a size: right after an open, wait for the fill.",
  inputSchema: { sender: SENDER, market: MARKET, side: SIDE, take_profit: PRICE.optional(), stop_loss: PRICE.optional(), size_pct: z.number().int().min(1).max(100).optional().describe("How much of the position the trigger closes, in percent (default 100)"), receive: z.enum(["USDC", "asset"]).optional().describe("What the trigger pays out: USDC (default) or the market token"), replace: z.boolean().optional().describe("Replace the existing order of the same kind (default true)") },
  outputSchema: perpTxOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, async (a) => {
  try { return await perpTx("/agent/perps/tpsl", a, (r) => `${(r.orders as Array<{ kind: string; triggerUsd: number; estimatedPnlUsd: number; closes: string; request: string }>).map((o) => `${o.kind === "take_profit" ? "Take profit" : "Stop loss"} at ${px(o.triggerUsd)} (closes ${o.closes}, about ${money(o.estimatedPnlUsd)} of PnL; request ${o.request})`).join("; ")} on the ${String(r.side).toUpperCase()} ${r.market} (entry ${px(r.entryUsd as number)}, mark ${px(r.markUsd as number)}, liquidation ${px(r.liquidationUsd as number)})${(r.replaced as string[]).length ? `; replaces ${(r.replaced as string[]).length} existing order(s)` : ""}.`); } catch (e) { return fail(e); }
});
server.registerTool("ember_perp_close", {
  title: "Close a perp position (Jupiter Perps)",
  description: "Close all or part of an open position at market: one unsigned transaction that writes the request Jupiter's keeper fills within seconds at the oracle price. pct (default 100) or size_usd chooses how much; a partial close returns the matching share of the collateral. Proceeds arrive in USDC by default (receive \"asset\" keeps the market token; for SOL it arrives wrapped). The answer carries the PnL and the fees expected and the request address; read ember_perp_positions afterwards to see it filled.",
  inputSchema: { sender: SENDER, market: MARKET, side: SIDE, pct: z.number().min(1).max(100).optional().describe("How much of the position to close, in percent (default 100)"), size_usd: z.number().positive().optional().describe("Instead of pct: how many USD of size to close"), receive: z.enum(["USDC", "asset"]).optional().describe("USDC (default) or the market token"), slippage_bps: z.number().int().min(10).max(1000).optional().describe("How far from the mark the fill may land (default 100 = 1%)") },
  outputSchema: perpTxOutput,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, async (a) => {
  try { return await perpTx("/agent/perps/close", a, (r) => `Close ${r.closes} of the ${String(r.side).toUpperCase()} ${r.market} (${money(r.sizeUsd as number)} of size): PnL ${money(r.pnlUsd as number)}, fees ${money((r.fee as { closeUsd: number; borrowUsd: number }).closeUsd + (r.fee as { closeUsd: number; borrowUsd: number }).borrowUsd)}, about ${money(r.expectedUsd as number)} back in ${r.receive}${r.minimumOut ? ` (at least ${r.minimumOut})` : ""} at a mark of ${px(r.markUsd as number)}. Request ${r.request}.`); } catch (e) { return fail(e); }
});
server.registerTool("ember_perp_collateral", {
  title: "Add or withdraw collateral (Jupiter Perps)",
  description: "Change the collateral of an open position without changing its size: add (an amount of SOL or USDC) lowers the leverage and moves the liquidation price away; remove (USD) does the opposite and pays the collateral token back (or USDC). One unsigned transaction, a request Jupiter's keeper fills within seconds. Use it when a position drifts toward its liquidation price, or to take some margin off a winner.",
  inputSchema: { sender: SENDER, market: MARKET, side: SIDE, add: AMOUNT.optional().describe("Add this much of the pay token as collateral (human units)"), remove: z.number().positive().optional().describe("Withdraw this many USD of collateral"), pay_with: z.enum(["SOL", "USDC"]).optional().describe("For add: the token deposited (default SOL)"), receive: z.enum(["USDC", "asset"]).optional().describe("For remove: USDC or the collateral token (default: the collateral token)"), slippage_bps: z.number().int().min(10).max(1000).optional() },
  outputSchema: perpTxOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async (a) => {
  try { return await perpTx("/agent/perps/collateral", a, (r) => r.action === "add_collateral" ? `Add ${(r.pay as { amount: string; symbol: string; usd: number }).amount} ${(r.pay as { symbol: string }).symbol} (${money((r.pay as { usd: number }).usd)}) of collateral to the ${String(r.side).toUpperCase()} ${r.market}: collateral ${money((r.collateralUsd as { before: number; after: number }).before)} → ${money((r.collateralUsd as { before: number; after: number }).after)}, leverage ${(r.leverage as { before: number; after: number }).before}x → ${(r.leverage as { before: number; after: number }).after}x. Request ${r.request}.` : `Withdraw ${money(r.removeUsd as number)} of collateral from the ${String(r.side).toUpperCase()} ${r.market} in ${r.receive}: collateral ${money((r.collateralUsd as { before: number; after: number }).before)} → ${money((r.collateralUsd as { before: number; after: number }).after)}, leverage ${(r.leverage as { before: number; after: number }).before}x → ${(r.leverage as { before: number; after: number }).after}x. Request ${r.request}.`); } catch (e) { return fail(e); }
});
server.registerTool("ember_perp_cancel", {
  title: "Cancel a perps order or a stuck request (Jupiter Perps)",
  description: "Cancel a waiting request by its address from ember_perp_positions: a take profit or stop loss (orders[].request), or an open / close request the keeper has not filled after a minute (pending[].request). One unsigned transaction; the tokens and the rent of the request come back to the wallet. Cancelling a TP/SL leaves the position open and unprotected: say so to the user.",
  inputSchema: { sender: SENDER, request: z.string().min(32).max(44).describe("The request address (orders[].request or pending[].request from ember_perp_positions)") },
  outputSchema: perpTxOutput,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
}, async (a) => {
  try { return await perpTx("/agent/perps/cancel", a, (r) => { const c = r.cancels as { kind: string; market: string; side: string; triggerUsd: number | null }; return `Cancel the ${c.kind}${c.triggerUsd ? ` at ${px(c.triggerUsd)}` : ""} on the ${String(c.side).toUpperCase()} ${c.market} (request ${r.request}).`; }); } catch (e) { return fail(e); }
});

// ---------------------------------------------------------------- 🕶 private balances: Solana Privacy Rings from the user's own wallet
// The Ring is a shielded pool on Solana mainnet (Helius, November 2026). A wallet that has joined holds a private balance next to its public
// one. What the chain shows, and every tool here repeats it: a deposit and a withdrawal are PUBLIC (who, how much, which token); a private
// send shows WHO pays WHOM and hides HOW MUCH and WHICH TOKEN. Ember derives the wallet's two privacy keys, so Ember can read the balance and
// builds every transaction on it; nothing leaves the balance without a transaction the wallet signs in PayBox, and the balance can only be
// spent through Ember's server. A send or a withdrawal needs a zero-knowledge proof that takes a few seconds, so those tools answer with a
// job and ember_private_proposal collects the transaction: a tool here either always proposes or never.
const SESSION = z.string().min(20).max(200).describe("The session from ember_private_session. It reads this wallet's private balance and prepares transactions; it signs nothing. Keep it for the conversation and do not show it to anyone.");
const PRIVATE_AMOUNT = z.string().regex(/^(\d+(\.\d+)?|max)$/, "a plain decimal number, or max").describe("A plain decimal amount in human units (e.g. \"0.5\"), or \"max\" for everything one transaction can carry.");
const privNextSchema = z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()), afterSeconds: z.number().optional(), then: z.object({ tool: z.string(), when: z.string() }).optional() });
const privTokenSchema = z.object({ symbol: z.string(), mint: z.string(), decimals: z.number(), program: z.string() });
const privJobOutput = { job: z.string(), status: z.string(), step: z.string(), kind: z.string(), to: z.string(), toName: z.string(), token: z.string(), amount: z.string(), repeated: z.boolean(), next: privNextSchema, demo: z.boolean().optional() };
const sessionStep = (n: PrivateNext) => `Next: when PayBox reports the transaction confirmed, wait about ${n.afterSeconds || 5} s and call ${n.tool} with the claim from this answer and that transaction's signature; it returns the session the other private tools need.`;
const demoWords = (demo?: boolean) => (demo ? " Demo: the transaction is only a memo (approving it writes that memo on chain); no funds move and nothing private happens." : "");
const warnWords = (w?: string[]) => { const real = (w || []).filter((x) => !/^demo:/i.test(x)); /* the demo's own note is already said once */ return real.length ? ` Warnings: ${real.join(" · ")}` : ""; };
const jobView = (r: PrivateJob) => ({ job: r.job, status: r.status, step: r.step, kind: r.kind, to: r.to || "", toName: r.toName || "", token: r.token, amount: r.amount || "", repeated: Boolean(r.repeated), next: r.next, ...(r.demo ? { demo: true } : {}) });
const jobWords = (r: PrivateJob, what: string) => `${what} Job ${r.job}: ${r.status === "ready" ? "the transaction is ready" : `being prepared (${r.step}; the proof takes a few seconds)`}.${r.repeated ? " This is the SAME transaction already handed over for this exact request a moment ago, not a second one: it can only land once. If PayBox already confirmed it, do not propose it again; to make the same payment a second time, ask again in about two minutes." : ""} Next: call ember_private_proposal with the same sender and session and job "${r.job}"${r.status === "ready" ? "" : ` in about ${r.next.afterSeconds || 2} s`} to get the transaction for PayBox; nothing moves until the user approves it there.${r.demo ? " Demo: nothing private happens." : ""}`;

server.registerTool("ember_private_status", {
  title: "Private balances: what they are, and where a wallet stands",
  description: "Read this before any other ember_private_* tool. Private balances run on Solana Privacy Rings (the shielded pool Helius opened on Solana mainnet in November 2026): a wallet that has joined holds SOL and tokens privately next to its public balance. This answers whether the feature is open on this Ember server, exactly what the chain shows for each action, the limits (how many notes one transaction spends, the daily allowance), the fees, and for `address` whether that wallet has joined (none / ember / other) and can be paid privately. What is hidden: the AMOUNT and the TOKEN of a private send between two members, and what a balance holds. What is never hidden: that a wallet is a member, every deposit and withdrawal (who, how much, which token), WHO pays WHOM in a private send, and how many notes a transaction spends. Ember derives the wallet's two privacy keys, so Ember can read a private balance opened here and builds every transaction on it; nothing leaves the balance without a transaction the wallet signs in PayBox; and the balance can only be spent through this Ember server. Say this to the user before they join.",
  inputSchema: { address: ADDRESS.optional().describe("Optional: a wallet to look up (the user's own, or someone they want to pay privately)") },
  outputSchema: { enabled: z.boolean(), exitOnly: z.boolean(), why: z.string(), network: z.string(), program: z.string(), registry: z.string(), tokens: z.string(), visibility: z.record(z.string(), z.string()), limits: z.record(z.string(), z.unknown()), fees: z.record(z.string(), z.unknown()), mergeService: z.boolean(), swap: z.string(), wallet: z.object({ address: z.string(), joined: z.string(), rotated: z.boolean(), record: z.string(), canBePaidPrivately: z.boolean().nullable(), note: z.string().optional() }).nullable(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ address }) => {
  try {
    const r = await get<PrivateStatus>("/agent/private", { address }); const n = r.limits.notesPerTransaction; const w = r.wallet;
    const lines = [
      !r.enabled ? `Private balances are NOT open on this server: ${r.why}. The other Ember tools work.` : r.exitOnly ? `Private balances are being WOUND DOWN on this server: a wallet can still open a session, read its balance, merge its notes and withdraw (ember_private_unlock, _session, _balance, _consolidate, _withdraw, _proposal); joins, deposits, private sends and swaps are refused. Tell the user to withdraw.` : `Private balances are open on this server (Solana Privacy Rings, ${r.network}${r.demo ? ", demo" : ""}).`,
      `What the chain shows. Deposit: ${r.visibility.deposit} Private send: ${r.visibility.send} Withdrawal: ${r.visibility.withdraw} Joining: ${r.visibility.join}`,
      r.visibility.operator,
      `Tokens: ${r.tokens}. One transaction spends up to ${n.send} notes for a send (${n.sendWithoutChange ?? n.send} when nothing comes back as change), ${n.withdrawSol} for a SOL withdrawal, ${n.withdrawToken} for a token withdrawal; ember_private_consolidate merges up to ${n.consolidate} notes into one. A session lasts ${r.limits.sessionHours} h; a prepared transaction must be approved within about ${r.limits.proposalSeconds} s of its proof; ${r.limits.privateTransactionsPerWalletPerDay} private transactions per wallet per day.`,
      `Fees: the network fee of every transaction comes from the PUBLIC balance (keep at least ${r.limits.publicSolReserve} SOL there); joining costs about ${r.fees.joinRentSol} SOL of rent, once; Ember's own fee is ${r.fees.emberLamports ? `${r.fees.emberSol} SOL per send or withdrawal` : "zero"}.`,
      r.swap,
      w ? `${w.address}: ${w.joined === "ember" ? "has joined through Ember" : w.joined === "other" ? "has a Ring record made by another app" : w.joined === "none" ? "has not joined" : "not looked up"}${w.canBePaidPrivately ? "; it can be paid privately" : w.canBePaidPrivately === false ? "; it cannot be paid privately until it joins" : ""}. ${w.note || ""}` : "Pass `address` to see whether a wallet has joined.",
    ];
    return { ...text(lines.join("\n")), structuredContent: { enabled: r.enabled, exitOnly: Boolean(r.exitOnly), why: r.why, network: r.network, program: r.program, registry: r.registry, tokens: r.tokens, visibility: r.visibility, limits: r.limits, fees: r.fees, mergeService: r.mergeService, swap: r.swap, wallet: w ? { address: w.address, joined: w.joined, rotated: Boolean(w.rotated), record: w.record, canBePaidPrivately: w.canBePaidPrivately, ...(w.note ? { note: w.note } : {}) } : null, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_private_join", {
  title: "Join the Ring (once per wallet)",
  description: "Propose the one transaction that lets the user's PayBox wallet hold, send and receive privately: it writes the wallet's Ring record (its two public Ring keys), switches note merging on, and carries a memo that opens the first session. Needed once per wallet. Three things the user must hear and accept before this is called, because the join cannot be undone: (1) the record is PERMANENT and public (anyone can see the wallet is a member) and its rent of about 0.0016 SOL does not come back; (2) it holds a key Ember derives that never changes, so the private balance is read and spent through this Ember server: Ember can read it and builds its transactions, while the server is offline the balance waits, and if Ember lost its key seed the balance could not be spent at all; (3) merging is switched on, so Ember can merge the wallet's notes into one note of the same wallet without a signature (it cannot pay anyone from them). After PayBox reports the signature, call ember_private_session with the `claim` from this answer.",
  inputSchema: { sender: SENDER },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), claim: z.string(), record: z.string(), rentSol: z.string(), permanent: z.boolean(), visible: z.string(), operator: z.string(), warnings: z.array(z.string()), next: privNextSchema, demo: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ sender }) => {
  try {
    const r = await post<PrivateJoin>("/agent/private/join", { sender }); const proposal = proposePrivate({ transactionBase64: r.transactionBase64, check: { kind: "join", sender, demo: r.demo } });
    const summary = `Join the Ring with ${sender}: one transaction that writes the wallet's permanent Ring record (${r.record}; about ${r.rentSol} SOL of rent that does not come back) and switches note merging on. ${r.visible} ${r.operator} PayBox shows the transaction for ${sender} to approve.${demoWords(r.demo)}${warnWords(r.warnings)} ${sessionStep(r.next)}`;
    return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, claim: r.claim, record: r.record, rentSol: r.rentSol, permanent: r.permanent, visible: r.visible, operator: r.operator, warnings: r.warnings, next: r.next, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_private_unlock", {
  title: "Open a private session (a memo the wallet signs)",
  description: "Propose a memo-only transaction (network fee 0.000005 SOL, nothing else moves) that proves the user controls a wallet that has already joined. After PayBox reports the signature, call ember_private_session with the `claim` from this answer to get the session that ember_private_balance, _history, _send, _withdraw, _consolidate, _swap and _proposal need. Not needed right after ember_private_join or ember_private_deposit: their transactions carry the same memo. A session lasts 12 hours by default (ember_private_status has this server's figure).",
  inputSchema: { sender: SENDER },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), claim: z.string(), memo: z.string(), sessionHours: z.number(), visible: z.string(), next: privNextSchema, demo: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ sender }) => {
  try {
    const r = await post<PrivateUnlock>("/agent/private/unlock", { sender }); const proposal = proposePrivate({ transactionBase64: r.transactionBase64, check: { kind: "unlock", sender, demo: r.demo } });
    const summary = `Open a ${r.sessionHours} h private session for ${sender}: a memo-only transaction (the memo is a hash; the network fee is the only cost). ${r.visible} PayBox shows the transaction for ${sender} to approve.${demoWords(r.demo)} ${sessionStep(r.next)}`;
    return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, claim: r.claim, memo: r.memo, sessionHours: r.sessionHours, visible: r.visible, next: r.next, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_private_session", {
  title: "Get the session after the wallet signed",
  description: "Trade a confirmed ember_private_join, ember_private_deposit or ember_private_unlock transaction for a session: pass the `claim` from that tool's answer and the transaction signature PayBox reported (follow the request to a terminal status first). Ember checks on chain that this wallet signed a join, a deposit or an unlock carrying that claim's memo within the last minutes (15 by default). The session lets the other private tools read the wallet's private balance and prepare transactions (for 12 hours by default); it signs nothing. If it answers that the transaction is not visible yet, wait a few seconds and call again.",
  inputSchema: { sender: SENDER, claim: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/).describe("The claim returned by ember_private_join, ember_private_deposit or ember_private_unlock"), signature: z.string().min(64).max(90).regex(/^[1-9A-HJ-NP-Za-km-z]+$/).describe("The Solana transaction signature PayBox reported for that transaction") },
  outputSchema: { session: z.string(), expiresAt: z.number(), wallet: z.string(), note: z.string(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ sender, claim, signature }) => {
  try {
    const r = await post<PrivateSession>("/agent/private/session", { sender, claim, signature });
    return { ...text(`Session open for ${r.wallet} until ${new Date(r.expiresAt * 1000).toISOString().replace(/\.\d{3}Z$/, "Z")}. Pass it as \`session\` to the other ember_private_* tools. It reads the private balance and prepares transactions; it signs nothing, and nothing leaves the balance without a transaction approved in PayBox. Do not show it to anyone.${r.demo ? " Demo: any signature opens a session here." : ""}`), structuredContent: { session: r.session, expiresAt: r.expiresAt, wallet: r.wallet, note: r.note, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_private_balance", {
  title: "The private balance",
  description: "What the wallet holds privately, read with a session: every token with its amount and USD value, the number of notes it is spread over, how much ONE transaction can send (sendableNow) or withdraw (withdrawableNow) right now, and what a transaction prepared in the last two minutes still holds. A deposit or an incoming private payment shows a few seconds after it confirms; when the answer says it is still reading the Ring, call again (not more than every few seconds). These figures are not on chain: Ember reads them with the keys it derives for the wallet, and they pass through this conversation.",
  inputSchema: { session: SESSION },
  outputSchema: { wallet: z.string(), status: z.string(), balances: z.array(z.object({ symbol: z.string(), mint: z.string(), decimals: z.number(), amount: z.string(), raw: z.string(), notes: z.number(), sendableNow: z.string(), withdrawableNow: z.string(), held: z.string(), priceUsd: z.number(), usd: z.number() })), totalUsd: z.number(), syncedAt: z.number(), visible: z.string(), note: z.string(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ session }) => {
  try {
    const r = await post<PrivateBalance>("/agent/private/balance", { session });
    const rows = r.balances.map((b) => `${b.amount} ${b.symbol}${b.usd ? ` (${fmtUsd(b.usd)})` : ""} in ${b.notes} note${b.notes === 1 ? "" : "s"}${b.sendableNow !== b.amount || b.withdrawableNow !== b.amount ? `; one transaction sends ${b.sendableNow}, withdraws ${b.withdrawableNow}` : ""}${b.held !== "0" ? `; ${b.held} held by a transaction being signed` : ""}`);
    return { ...text(`Private balance of ${r.wallet}: ${rows.length ? `${rows.join(" · ")}. Total about ${fmtUsd(r.totalUsd)}.` : "empty."} ${r.note} ${r.visible}${r.demo ? " Demo figures." : ""}`.replace(/\s+/g, " ").trim()), structuredContent: { wallet: r.wallet, status: r.status, balances: r.balances.map((b) => ({ symbol: b.symbol, mint: b.mint, decimals: b.decimals, amount: b.amount, raw: b.raw, notes: b.notes, sendableNow: b.sendableNow, withdrawableNow: b.withdrawableNow, held: b.held, priceUsd: b.priceUsd, usd: b.usd })), totalUsd: r.totalUsd, syncedAt: r.syncedAt, visible: r.visible, note: r.note, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_private_history", {
  title: "The private balance's history",
  description: "The wallet's private activity, read with a session: deposits, private payments in and out (with the amounts only the wallet and Ember can see), withdrawals and merges, newest first, each with its transaction signature and an explorer link. Use it to confirm a private payment arrived or left.",
  inputSchema: { session: SESSION, limit: z.number().int().min(1).max(50).optional().describe("How many (default 10)") },
  outputSchema: { wallet: z.string(), rows: z.array(z.object({ kind: z.string(), direction: z.string(), token: z.string(), mint: z.string(), amount: z.string(), signature: z.string(), slot: z.number(), explorer: z.string() })), at: z.number(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ session, limit }) => {
  try {
    const r = await post<PrivateHistory>("/agent/private/history", { session, limit });
    const lines = r.rows.map((x, i) => `${i + 1}. ${x.kind} ${x.direction}: ${x.amount} ${x.token} · ${x.explorer || x.signature}`);
    return { ...text(lines.length ? `${r.wallet}, private history:\n${lines.join("\n")}${r.demo ? "\nDemo figures." : ""}` : "No private activity yet."), structuredContent: { wallet: r.wallet, rows: r.rows.map((x) => ({ kind: x.kind, direction: x.direction, token: x.token, mint: x.mint, amount: x.amount, signature: x.signature, slot: x.slot, explorer: x.explorer })), at: r.at, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_private_deposit", {
  title: "Deposit into the private balance (public)",
  description: "Propose a deposit from the wallet's PUBLIC balance into its private balance: SOL, an SPL token, or a Token-2022 token without a transfer fee, hook, permanent delegate or frozen accounts. One transaction, no proof, no session needed. A deposit is PUBLIC: the chain shows the sender, the amount and the token; privacy starts with what happens to the balance afterwards. Keep SOL in the public balance: it pays the network fee of every later private transaction, and the tool refuses a SOL deposit that would leave too little public (0.005 SOL by default). The transaction also carries a session memo: after PayBox reports the signature, ember_private_session with the `claim` from this answer opens a session without a separate unlock. The wallet must have joined first (ember_private_join).",
  inputSchema: { sender: SENDER, token: TOKEN.optional().describe("What to deposit: SOL (default) or a token mint/ticker"), amount: AMOUNT.describe("How much, in human units") },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), claim: z.string(), token: privTokenSchema, amount: z.string(), createsVault: z.boolean(), visible: z.string(), warnings: z.array(z.string()), next: privNextSchema, demo: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ sender, token, amount }) => {
  try {
    const r = await post<PrivateDeposit>("/agent/private/deposit", { sender, token: token || "SOL", amount });
    // The check is made against what was ASKED FOR: this call's own amount, and its own token when that was given as SOL or as a mint address (a ticker is resolved by Ember, as everywhere here).
    const sol = r.token.program === "native"; const asked = String(token || "SOL").trim(); const askedSol = asked.toUpperCase() === "SOL" || asked === "So11111111111111111111111111111111111111112";
    if (sol !== askedSol && (askedSol || isBase58Key(asked))) throw new Error(`a deposit of ${asked} was asked for and the answer is for ${r.token.symbol} (${r.token.mint}); nothing was proposed`);
    if (!sol && isBase58Key(asked) && asked !== r.token.mint) throw new Error(`a deposit of the token ${asked} was asked for and the answer is for ${r.token.mint}; nothing was proposed`);
    if (sol && r.token.decimals !== 9) throw new Error("the answer gives SOL other than nine decimals; nothing was proposed");
    const raw = toRawUnits(amount, r.token.decimals); if (toRawUnits(r.amount, r.token.decimals) !== raw) throw new Error(`a deposit of ${amount} was asked for and the answer is for ${r.amount}; nothing was proposed`);
    const proposal = proposePrivate({ transactionBase64: r.transactionBase64, check: { kind: "deposit", sender, demo: r.demo, amount: { raw, sol, mint: r.token.mint } } });
    const summary = `Deposit ${r.amount} ${r.token.symbol} from ${sender}'s public balance into its private balance. ${r.visible}${r.createsVault ? " This is the Ring's first deposit of this token, so the transaction also creates its vault (the sender pays that rent)." : ""} PayBox shows the transaction for ${sender} to approve.${demoWords(r.demo)}${warnWords(r.warnings)} ${sessionStep(r.next)} The balance shows the deposit about 10 s after it confirms (ember_private_balance).`;
    return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, claim: r.claim, token: r.token, amount: r.amount, createsVault: r.createsVault, visible: r.visible, warnings: r.warnings, next: r.next, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_private_send", {
  title: "Send privately to another member",
  description: "Prepare a PRIVATE payment from the wallet's private balance to another member of the Ring. The chain shows that this wallet paid that wallet and how many notes it spent, and HIDES the amount and the token; the recipient sees what arrived. How much that hides depends on what an observer already knows: sending a whole deposit on right after making it (amount \"max\" does that) lets anyone who saw the deposit work out the amount. The recipient must have joined the Ring (check with ember_private_status and their address): an outsider is refused in words, and ember_private_withdraw with `to` pays them publicly from the private balance instead. Needs a session. This tool returns a `job`, not a transaction: the proof takes a few seconds, then ember_private_proposal with the job returns the transaction for PayBox. amount \"max\" sends the largest notes one transaction can spend whole. If the amount is spread over too many notes the answer says so: ember_private_consolidate first. Confirm the recipient and the amount with the user before calling.",
  inputSchema: { sender: SENDER, session: SESSION, to: z.string().min(3).max(64).describe("The recipient: a base58 address or an SNS name such as name.sns. It must have joined the Ring."), token: TOKEN.optional().describe("What to send: SOL (default) or a token mint/ticker"), amount: PRIVATE_AMOUNT },
  outputSchema: privJobOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, async ({ sender, session, to, token, amount }) => {
  try { const r = await post<PrivateJob>("/agent/private/send", { sender, session, to, token: token || "SOL", amount }); return { ...text(jobWords(r, `Private send of ${r.amount} ${r.token} to ${r.toName ? `${r.toName} (${r.to})` : r.to}: the chain will show that ${sender} paid that wallet, not how much and not which token.`)), structuredContent: jobView(r) }; }
  catch (e) { return fail(e); }
});

server.registerTool("ember_private_withdraw", {
  title: "Withdraw from the private balance (public)",
  description: "Prepare a withdrawal from the wallet's private balance to a public one: the wallet's own (default) or any Solana address with `to` (a public payment out of the private balance; the recipient does not need to be in the Ring). A withdrawal is PUBLIC: the chain shows the sender, the recipient, the amount and the token. Needs a session. Returns a `job`; ember_private_proposal with it returns the transaction for PayBox. amount \"max\" withdraws everything one transaction can carry (5 notes of SOL, 2 of a token: consolidate first when the balance is spread wider). A token withdrawal creates the recipient's token account when it is missing (the sender pays that rent).",
  inputSchema: { sender: SENDER, session: SESSION, to: z.string().min(3).max(64).optional().describe("Optional: another recipient (a base58 address or an SNS name). Default: the sender's own public balance."), token: TOKEN.optional().describe("What to withdraw: SOL (default) or a token mint/ticker"), amount: PRIVATE_AMOUNT },
  outputSchema: privJobOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, async ({ sender, session, to, token, amount }) => {
  try { const r = await post<PrivateJob>("/agent/private/withdraw", { sender, session, to, token: token || "SOL", amount }); return { ...text(jobWords(r, `Withdrawal of ${r.amount} ${r.token} from the private balance to ${!r.to || r.to === sender ? "the wallet's own public balance" : r.toName ? `${r.toName} (${r.to})` : r.to}: public, the chain shows the amount and both wallets.`)), structuredContent: jobView(r) }; }
  catch (e) { return fail(e); }
});

server.registerTool("ember_private_consolidate", {
  title: "Merge the private balance's notes",
  description: "A private balance is held as notes (one per deposit or payment received), and one transaction spends only a few of them. When ember_private_send or ember_private_withdraw answers that an amount is spread over too many notes, this prepares a merge of the largest notes of one token (up to 8) into a single note: one transaction, signed by the wallet, that moves nothing to anyone else. The chain shows that the wallet merged notes, not their amounts. Needs a session. Returns a `job`; ember_private_proposal with it returns the transaction. Afterwards (about 10 s) the send or the withdrawal fits.",
  inputSchema: { sender: SENDER, session: SESSION, token: TOKEN.optional().describe("Which token's notes to merge: SOL (default) or a token mint/ticker") },
  outputSchema: privJobOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, async ({ sender, session, token }) => {
  try { const r = await post<PrivateJob>("/agent/private/consolidate", { sender, session, token: token || "SOL" }); return { ...text(jobWords(r, `Merge of the largest ${r.token} notes of ${sender}'s private balance into one: the chain shows a merge by this wallet, not the amounts.`)), structuredContent: jobView(r) }; }
  catch (e) { return fail(e); }
});

server.registerTool("ember_private_swap", {
  title: "Swap out of the private balance and back (three public steps)",
  description: "Plan a swap of a token held privately into another token held privately. Be clear with the user: on the Ring's default pool a swap through public liquidity is PUBLIC. It is three transactions, each approved in PayBox: (1) withdraw the amount to the wallet (public), (2) ember_swap on Jupiter (public), (3) ember_private_deposit of what arrived (public). What stays private is the rest of the balance and whatever happens to the new tokens afterwards; a swap with hidden amounts needs a venue inside the Ring, and none is live yet. This tool quotes the swap, prepares step 1 as a `job` and returns the exact calls for steps 2 and 3 under `plan`. Needs a session.",
  inputSchema: { sender: SENDER, session: SESSION, from: TOKEN.describe("The token to give, held in the private balance"), to: TOKEN.describe("The token to receive into the private balance"), amount: AMOUNT.describe("How much of `from` to swap, in human units"), slippage_bps: z.number().int().min(50).max(1500).optional().describe("Slippage tolerance of the swap in basis points (default 300 = 3%)") },
  outputSchema: { ...privJobOutput, swap: z.object({ from: z.string(), to: z.string(), amountIn: z.string(), amountOut: z.string(), minimumAmountOut: z.string(), priceImpactPct: z.number(), route: z.array(z.string()), slippageBps: z.number() }), plan: z.array(z.object({ step: z.number(), tool: z.string(), args: z.record(z.string(), z.unknown()), what: z.string(), visible: z.string() })), warnings: z.array(z.string()) },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
}, async ({ sender, session, from, to, amount, slippage_bps }) => {
  try {
    const r = await post<PrivateSwap>("/agent/private/swap", { sender, session, from, to, amount, slippage_bps });
    const steps = r.plan.map((p) => `${p.step}. ${p.tool}: ${p.what}. ${p.visible}`).join("\n");
    return { ...text(`Swap ${r.swap.amountIn} ${r.swap.from} for about ${r.swap.amountOut} ${r.swap.to} (at least ${r.swap.minimumAmountOut}; impact ${r.swap.priceImpactPct.toFixed(2)}%) out of the private balance and back, in three PUBLIC transactions:\n${steps}\n${jobWords(r, "Step 1 is prepared.")} Do step 2 only after step 1 is confirmed, and step 3 only after step 2, with the amount that really arrived (ember_wallet).${warnWords(r.warnings)}`), structuredContent: { ...jobView(r), swap: r.swap, plan: r.plan.map((p) => ({ step: p.step, tool: p.tool, args: p.args, what: p.what, visible: p.visible })), warnings: r.warnings } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_private_proposal", {
  title: "Collect a prepared private transaction for PayBox",
  description: "Turn a `job` from ember_private_send, ember_private_withdraw, ember_private_consolidate or ember_private_swap into the transaction PayBox shows the user: one unsigned transaction the wallet alone signs and pays for. If it answers that the transaction is still being prepared, call it again after 3 seconds with the same job. The Ring only accepts recent proofs, so the proposal expires about two minutes after its proof: if the user approves too late PayBox's simulation fails and nothing moves; prepare it again. The plugin reads the transaction before proposing it: a send must have no public settlement and outputs owned only by the sender or the named recipient; a withdrawal must settle exactly the stated amount of the stated token to the stated recipient; no program but the Ring's is called and no SOL moves except a declared fee. It cannot read the amount inside a private send's proof: for that it trusts Ember's server. Tool success is not transaction success: follow the PayBox request to a terminal status, then read ember_private_balance.",
  inputSchema: { sender: SENDER, session: SESSION, job: z.string().min(8).max(40).regex(/^[a-f0-9]+$/).describe("The job id from ember_private_send, _withdraw, _consolidate or _swap") },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema, summary: z.string(), job: z.string(), kind: z.string(), to: z.string(), toName: z.string(), token: privTokenSchema, amount: z.string(), notesSpent: z.number(), fee: z.object({ lamports: z.number(), sol: z.string(), to: z.string() }), networkFeeLamports: z.number(), simulated: z.boolean(), merged: z.object({ notes: z.number(), signature: z.string() }).nullable(), expiresAt: z.number(), visible: z.string(), warnings: z.array(z.string()), next: privNextSchema, demo: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, async ({ sender, session, job }) => {
  try {
    const r = await post<PrivateProposal>("/agent/private/proposal", { sender, session, job });
    if (r.wallet !== sender) throw new Error("the prepared transaction is for another wallet; nothing was proposed");
    if (r.kind !== "send" && r.kind !== "withdraw" && r.kind !== "consolidate") throw new Error(`a job is a send, a withdrawal or a merge, and the answer calls this one "${String(r.kind)}"; nothing was proposed`);
    const proposal = proposePrivate({ transactionBase64: r.transactionBase64, notAfterUnix: r.expiresAt, check: { kind: r.kind, sender, demo: r.demo, to: r.kind === "consolidate" ? undefined : r.to, amount: r.kind === "withdraw" ? { raw: toRawUnits(r.amount, r.token.decimals), sol: r.token.program === "native", mint: r.token.mint } : undefined, fee: r.fee.lamports > 0 ? { lamports: r.fee.lamports, to: r.fee.to } : undefined } });
    const who = r.toName ? `${r.toName} (${r.to})` : r.to; const fee = r.fee.lamports > 0 ? ` Ember's fee: ${r.fee.sol} SOL, a public transfer in the same transaction.` : "";
    const what = r.kind === "send" ? `Private send of ${r.amount} ${r.token.symbol} from ${sender} to ${who}.` : r.kind === "withdraw" ? `Withdraw ${r.amount} ${r.token.symbol} from ${sender}'s private balance to ${r.to === sender ? "its own public balance" : who}.` : `Merge ${r.notesSpent} ${r.token.symbol} notes of ${sender}'s private balance (${r.amount} ${r.token.symbol}) into one.`;
    const summary = `${what} ${r.visible}${fee} Network fee about ${(r.networkFeeLamports / 1e9).toFixed(6)} SOL from the public balance. PayBox shows the transaction for ${sender} to approve; it expires at ${proposal.expiresAt} (the Ring only accepts a recent proof), so approve it now or prepare it again.${r.simulated ? "" : " It was not simulated on Ember's side; PayBox simulates it before signing."}${demoWords(r.demo)}${warnWords(r.warnings)} Next: once PayBox confirms the signature, wait about 10 s and read ember_private_balance.`;
    return { ...text(summary), structuredContent: { [PROPOSAL_KEY]: proposal, summary, job: r.job, kind: r.kind, to: r.to, toName: r.toName, token: r.token, amount: r.amount, notesSpent: r.notesSpent, fee: r.fee, networkFeeLamports: r.networkFeeLamports, simulated: r.simulated, merged: r.merged ? { notes: r.merged.notes, signature: r.merged.signature } : null, expiresAt: r.expiresAt, visible: r.visible, warnings: r.warnings, next: r.next, ...(r.demo ? { demo: true } : {}) } };
  } catch (e) { return fail(e); }
});

// ---------------------------------------------------------------- 💵 X Money: what a handle has earned, and can PayBox pay it
server.registerTool("ember_xmoney", {
  title: "X Money: a handle on Ember",
  description: "What an X handle has earned on Ember through X Money coins (fees swapped to USDC and paid to the handle's PayBox wallet at milestones): gross, net, paid, unpaid, the next milestone, the coins paying it, and whether PayBox can pay the handle right now (it must have 'Let people pay me' on). Use it before launching an xmoney coin for someone, or to answer 'how much has @handle made'.",
  inputSchema: { handle: z.string().min(1).max(16).describe("The X handle, with or without @") },
  outputSchema: { handle: z.string(), url: z.string(), enabled: z.boolean(), paybox: z.object({ checked: z.boolean(), payable: z.boolean().nullable(), wallet: z.string(), error: z.string().optional() }), earned: z.object({ grossUsd: z.number(), netUsd: z.number(), paidUsd: z.number(), unpaidUsd: z.number(), queuedUsd: z.number(), nextMilestoneUsd: z.number(), toNextUsd: z.number(), coins: z.number(), lastPaidAt: z.number() }), coinsList: z.array(z.object({ symbol: z.string(), pool: z.string(), grossUsd: z.number(), netUsd: z.number(), rounds: z.number() })), optedOut: z.boolean(), note: z.string(), demo: z.boolean().optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ handle }) => {
  try {
    const x = await get<XMoney>("/agent/xmoney", { handle });
    const pay = x.paybox.checked ? (x.paybox.payable ? `PayBox can pay @${x.handle} (wallet ${x.paybox.wallet.slice(0, 6)}…)` : `PayBox cannot pay @${x.handle} yet: the handle has not turned on Let people pay me; its money is booked until it does`) : "PayBox payability not checked on this server";
    return { ...text(`@${x.handle}: earned ${usd(x.earned.netUsd)} net on Ember (${usd(x.earned.grossUsd)} gross) across ${x.earned.coins} coin(s) · paid ${usd(x.earned.paidUsd)} · unpaid ${usd(x.earned.unpaidUsd)} · next milestone ${usd(x.earned.nextMilestoneUsd)} (${usd(x.earned.toNextUsd)} to go)${x.optedOut ? " · opted out" : ""}. ${pay}.${x.enabled ? "" : " X Money is not open on this server."}${x.demo ? " Demo figures." : ""}`), structuredContent: x };
  } catch (e) { return fail(e); }
});

// ---------------------------------------------------------------- ⚖️ Parity: tokenized stocks against their shares
// Five tools over Ember's desk (/parity on the site, solana/parity-http.mjs on the server). The token's price, its pools, their depth,
// volume and trades are read by Ember's server through the Coingecko API; the share's price is Jupiter's stocks directory (Pyth as a
// cross-check); the shares one token stands for are read from the mint account on Solana. The plugin holds no key and shows the
// credit the server sends with every answer.
const bpsText = (v: number | null | undefined) => { if (typeof v !== "number" || !Number.isFinite(v)) return "–"; const a = Math.abs(v); return `${v > 0 ? "+" : v < 0 ? "−" : ""}${a < 100 ? `${a < 10 ? a.toFixed(1) : a.toFixed(0)} bps` : `${(a / 100).toFixed(2)}%`}`; };
const dollars = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? usd(v) : "–");
const attributionSchema = z.object({ text: z.string(), url: z.string(), fixture: z.boolean().optional() });
const credit = (a: ParityAttribution) => ({ text: a.text, url: a.url, ...(a.fixture ? { fixture: true } : {}) });
const creditLine = (a: ParityAttribution) => (a.fixture ? `TEST FIXTURES, not market data (this Ember server reads a test upstream${a.host ? ` at ${a.host}` : ""}).` : `${a.text}: ${a.url}`);
const paritySessionSchema = z.object({ id: z.string(), label: z.string(), regular: z.boolean(), nextOpenAt: z.number() });
const parityFlagSchema = z.object({ code: z.string(), level: z.string(), text: z.string() });
const parityRowSchema = z.object({
  symbol: z.string(), mint: z.string(), name: z.string(), underlying: z.string(), issuer: z.string(),
  tokenUsd: z.number().nullable().describe("The token's onchain price (a raw token, as the pools trade it)"), sharesPerToken: z.number().describe("Shares one token stands for (the Token-2022 Scaled UI Amount multiplier)"), multiplierKnown: z.boolean(),
  shareAsTokenUsd: z.number().nullable().describe("tokenUsd / sharesPerToken: what one share costs when bought as the token"), referenceUsd: z.number().nullable().describe("The real share's price"), referenceSource: z.string(), referenceAgeS: z.number().nullable(),
  premiumBps: z.number().nullable().describe("shareAsTokenUsd over referenceUsd, minus one, in basis points. Negative: the token is cheaper than the share"),
  level: z.enum(["ok", "caution", "avoid"]), flags: z.array(parityFlagSchema), buySideUsd: z.number().describe("Dollars of the token its counted pools hold: what a buyer can take"), sellSideUsd: z.number().describe("Dollars of what stands against the token in those pools: what a seller is paid from"), buyWithin50BpsUsd: z.number().describe("Dollars that can be bought before the average price moves half a percent (an estimate from the pools' balances)"), sellWithin50BpsUsd: z.number(),
  poolSpreadBps: z.number().nullable(), pools: z.number(), depthComplete: z.boolean().describe("false: only the token's deepest pool is counted so far on the board, so buySideUsd, sellSideUsd and the sizes are a floor and poolSpreadBps is not yet a comparison. ember_parity_asset and ember_parity_size always count every pool"), volume24hUsd: z.number().nullable(), quietS: z.number().nullable().describe("Seconds since the last trade"), page: z.string(),
});
const ladderSchema = z.array(z.object({ budgetBps: z.number(), buyUsd: z.number(), sellUsd: z.number() }));
const gateSchema = z.object({ ok: z.boolean(), capBps: z.number(), premiumBps: z.number().nullable(), impactBps: z.number().nullable(), effectiveBps: z.number().nullable(), reasons: z.array(z.object({ code: z.string(), text: z.string() })) });
const windowPlanSchema = z.object({ at: z.number(), session: z.string(), capBps: z.number(), sessions: z.string(), potUsd: z.number(), sliceUsd: z.number(), assets: z.number(), open: z.number(), closed: z.number(), spendUsd: z.number(), carryUsd: z.number(), error: z.string().optional(),
  decisions: z.array(z.object({ ticker: z.string(), mint: z.string(), open: z.boolean(), premiumBps: z.number().nullable(), impactBps: z.number().nullable(), effectiveBps: z.number().nullable(), codes: z.array(z.string()), why: z.string(), bought: z.boolean().optional(), realizedBps: z.number().nullable().optional(), signature: z.string().optional(), notBought: z.string().optional() })) });
const ASSET = z.string().min(2).max(64).describe("A tokenized stock on the desk: its symbol (NVDAx), the share it tracks (NVDA) or its mint address");
const CAP = z.number().int().min(-2000).max(2000).optional().describe("The most to pay over the real share, in basis points, the size's own price impact included. 25 = a quarter of a percent over (default); 0 = at par or under; −50 = only at half a percent under or better");
const SESSIONS_IN = z.enum(["regular", "extended", "any"]).optional().describe("When buying is allowed: regular = the US regular session only (default; the share's price is live), extended = also pre-market and after hours, any = around the clock (when the market is shut the reference is the last print)");
const sessionsParam = (v?: string) => (v === "extended" ? "regular,pre,post" : v === "any" ? "any" : "regular");
function parityLive<T extends { live: true }>(d: T | ParityOff | null): T { if (!d || d.live !== true) throw new EmberError(`Parity is not live on this Ember server: ${(d as ParityOff | null)?.reason || "the desk did not answer"}`); return d; }
const parityRow = (r: ParityRow) => ({ symbol: r.symbol, mint: r.mint, name: r.name, underlying: r.underlying, issuer: r.issuer, tokenUsd: r.price.rawUsd, sharesPerToken: r.multiplier.value, multiplierKnown: r.multiplier.known, shareAsTokenUsd: r.price.shareUsd, referenceUsd: r.reference?.usd ?? null, referenceSource: r.reference?.source || "", referenceAgeS: r.reference?.ageS ?? null, premiumBps: r.premiumBps, level: r.level, flags: (r.flags || []).map((f) => ({ code: f.code, level: f.level, text: f.text })), buySideUsd: r.liquidity.buySideUsd, sellSideUsd: r.liquidity.sellSideUsd, buyWithin50BpsUsd: r.liquidity.buy50Usd, sellWithin50BpsUsd: r.liquidity.sell50Usd, poolSpreadBps: r.liquidity.spreadBps, pools: r.liquidity.pools, depthComplete: r.liquidity.complete !== false, volume24hUsd: r.volume24hUsd, quietS: r.quietS, page: `${EMBER_API}/parity/${encodeURIComponent(r.symbol)}` });
const parityLine = (r: ParityRow) => `${r.symbol} ${bpsText(r.premiumBps)} vs ${r.underlying || "its share"} (as the token ${dollars(r.price.shareUsd)}, the share ${dollars(r.reference?.usd)}${r.multiplier.value !== 1 ? `, ×${r.multiplier.value.toFixed(4)} shares a token` : ""}) · ${r.liquidity.complete === false ? "at least " : ""}${dollars(r.liquidity.buy50Usd)} buyable within 0.5%${r.liquidity.complete === false ? " (its deepest pool alone, so far)" : ""} · ${r.level === "ok" ? "buyable" : r.level === "caution" ? `careful: ${r.flags.filter((f) => f.level !== "info").map((f) => f.code).join(", ") || "see flags"}` : `not buyable: ${r.flags.filter((f) => f.level === "block").map((f) => f.code).join(", ") || "see flags"}`}`;
const sessionOf = (x: { id: string; label: string; regular: boolean; nextOpenAt: number }) => ({ id: x.id, label: x.label, regular: Boolean(x.regular), nextOpenAt: Number(x.nextOpenAt) || 0 });
const planOf = (p: WindowPlan) => ({ at: p.at, session: p.session, capBps: p.capBps, sessions: p.sessions, potUsd: p.potUsd, sliceUsd: p.sliceUsd, assets: p.assets, open: p.open, closed: p.closed, spendUsd: p.spendUsd, carryUsd: p.carryUsd, ...(p.error ? { error: p.error } : {}),
  decisions: p.decisions.map((d) => ({ ticker: d.ticker, mint: d.mint, open: d.ok, premiumBps: d.premiumBps, impactBps: d.impactBps, effectiveBps: d.effectiveBps, codes: d.codes, why: d.why, ...(d.fill ? (d.fill.bought ? { bought: true, realizedBps: d.fill.realizedBps ?? null, signature: d.fill.sig || "" } : { bought: false, notBought: `${d.fill.code || "swap"}: ${d.fill.error || ""}`.slice(0, 200) }) : {}) })) });
const planLines = (p: WindowPlan) => p.decisions.map((d) => `  ${d.ticker}: ${d.fill?.bought ? `bought at ${bpsText(d.fill.realizedBps)} against the share` : d.fill ? `open, not bought (${d.fill.code})` : d.ok ? `open at ${bpsText(d.effectiveBps)}` : `closed (${d.codes.join(", ")}) ${d.why}`}`.slice(0, 220)).join("\n");

server.registerTool("ember_parity_board", {
  title: "Parity: tokenized stocks against their shares",
  description: "Every tokenized stock on Solana (xStocks, Ondo and the others in Jupiter's stocks directory) against the real share it stands for. For each token: its onchain price, the shares one token stands for (a Token-2022 multiplier read on chain, which moves on dividends and splits), the share's price, and the gap between the two in basis points (negative: the token is cheaper than the share). Each row also says how many dollars can be bought before the price moves half a percent, and every reason to be careful: a stale reference, a closed market, thin pools, pools that disagree, a multiplier change ahead. A row with depthComplete false stands on the token's deepest pool alone for now (its sizes are a floor): ember_parity_asset and ember_parity_size count every pool. Use it to answer 'which stock tokens trade at a discount', to compare issuers, or before ember_parity_buy. Read-only. The token-side figures are read through the Coingecko API; say so when you quote them.",
  inputSchema: { sort: z.enum(["discount", "premium", "volume", "depth"]).optional().describe("discount: cheapest against the share first (default) · premium: dearest first · volume: 24 h volume · depth: deepest pools first"), limit: z.number().int().min(1).max(30).optional().describe("Rows to return (default 10)"), buyable_only: z.boolean().optional().describe("Leave out the tokens the desk would not buy right now (default true)"), search: z.string().max(40).optional().describe("Filter by token symbol, stock ticker or name: NVDA, Tesla, SPYx") },
  outputSchema: { at: z.number(), session: paritySessionSchema, count: z.number(), rows: z.array(parityRowSchema), summary: z.object({ tokens: z.number(), priced: z.number(), medianPremiumBps: z.number().nullable(), discounts: z.number(), premiums: z.number(), buyable: z.number(), notBuyable: z.number() }), attribution: attributionSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ sort, limit, buyable_only, search }) => {
  try {
    const b = parityLive(await get<ParityBoard | ParityOff>("/parity")); const q = (search || "").trim().toLowerCase(); const fin = (v: number | null) => typeof v === "number" && Number.isFinite(v);
    let rows = b.rows.filter((r) => (buyable_only === false || r.level !== "avoid") && (!q || `${r.symbol} ${r.underlying} ${r.name} ${r.underlyingName}`.toLowerCase().includes(q) || r.mint === (search || "").trim()));
    const by = sort || "discount"; const gap = (r: ParityRow, last: number) => (fin(r.premiumBps) ? (r.premiumBps as number) : last);
    rows = rows.sort(by === "premium" ? (x, y) => gap(y, -Infinity) - gap(x, -Infinity) : by === "volume" ? (x, y) => (y.volume24hUsd || 0) - (x.volume24hUsd || 0) : by === "depth" ? (x, y) => y.liquidity.buySideUsd - x.liquidity.buySideUsd : (x, y) => gap(x, Infinity) - gap(y, Infinity)).slice(0, limit || 10);
    const s = b.summary; const head = `Parity, ${b.session.label}${b.session.regular ? "" : " (the share is not in its regular session: the gap says less)"}: ${s.priced} of ${s.tokens} tokenized stocks priced, median gap ${bpsText(s.medianPremiumBps)}, ${s.discounts} under their share and ${s.premiums} over.`;
    return { ...text(`${head}\n${rows.map(parityLine).join("\n") || "No token matches."}\n${creditLine(b.attribution)}`), structuredContent: { at: b.at, session: sessionOf(b.session), count: rows.length, rows: rows.map(parityRow), summary: { tokens: s.tokens, priced: s.priced, medianPremiumBps: s.medianPremiumBps, discounts: s.discounts, premiums: s.premiums, buyable: s.ok + s.caution, notBuyable: s.avoid }, attribution: credit(b.attribution) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_parity_asset", {
  title: "Parity: one tokenized stock in full",
  description: "One tokenized stock against its share, in depth: the gap to the share, every pool it trades in with that pool's own gap and depth, how many dollars fit inside 0.1%, 0.25%, 0.5%, 1% and 2% of price impact, a multiplier change that is scheduled (a dividend or a split about to be applied), the same share tokenized by other issuers, and the exchanges the share's tokens trade on. Use it before sizing a buy, or to explain why a token is flagged. Read-only.",
  inputSchema: { asset: ASSET },
  outputSchema: { at: z.number(), session: paritySessionSchema, row: parityRowSchema, multiplierPending: z.object({ sharesPerToken: z.number(), effectiveAt: z.number(), changeBps: z.number() }).nullable(),
    pools: z.array(z.object({ dex: z.string(), name: z.string(), address: z.string(), premiumBps: z.number().nullable(), buySideUsd: z.number().nullable(), sellSideUsd: z.number().nullable(), volume24hUsd: z.number().nullable(), counted: z.boolean() })), ladder: ladderSchema,
    siblings: z.array(z.object({ symbol: z.string(), issuer: z.string(), onBoard: z.boolean(), premiumBps: z.number().nullable() })), venues: z.array(z.object({ venue: z.string(), pair: z.string(), lastUsd: z.number().nullable(), volumeUsd: z.number().nullable() })), unavailable: z.array(z.string()), attribution: attributionSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ asset }) => {
  try {
    const d = parityLive(await get<ParityAsset | ParityOff>(`/parity/asset/${encodeURIComponent(asset.trim())}`)); const r = d.row; const pend = r.multiplier.pending;
    const pools = d.pools.slice(0, 6).map((p) => ({ dex: p.dex, name: p.name, address: p.address, premiumBps: p.premiumBps, buySideUsd: p.buySideUsd, sellSideUsd: p.sellSideUsd, volume24hUsd: p.volume24hUsd, counted: p.counted }));
    const lines = [parityLine(r), `Reference: ${r.reference ? `${dollars(r.reference.usd)} from ${r.reference.source}${typeof r.reference.ageS === "number" ? `, ${Math.round(r.reference.ageS)} s old` : ""}` : "none"} · ${d.session.label}.`,
      ...(pend ? [`Multiplier change ahead: ×${pend.value.toFixed(6)} from ${new Date(pend.effectiveAt * 1000).toISOString().slice(0, 16)}Z (${bpsText(pend.changeBps)}). The token's fair price moves with it.`] : []),
      `Size: ${d.depth.ladder.map((l) => `${dollars(l.buyUsd)} within ${l.budgetBps} bps`).join(" · ")}${d.depth.exact ? "" : " (depth estimated)"}.`,
      ...(pools.length ? [`Pools: ${pools.map((p) => `${p.dex} ${bpsText(p.premiumBps)} (${dollars(p.buySideUsd)} of the token to buy)`).join(" · ")}.`] : []),
      ...(r.flags.length ? [`Flags: ${r.flags.map((f) => f.text).join(" ")}`] : [])];
    return { ...text(`${lines.join("\n")}\n${creditLine(d.attribution)}`), structuredContent: { at: d.at, session: sessionOf(d.session), row: parityRow(r), multiplierPending: pend ? { sharesPerToken: pend.value, effectiveAt: pend.effectiveAt, changeBps: pend.changeBps } : null, pools, ladder: d.depth.ladder,
      siblings: (d.rwa?.siblings || []).filter((x) => !x.self).slice(0, 8).map((x) => ({ symbol: x.symbol, issuer: x.issuer, onBoard: x.onBoard, premiumBps: x.premiumBps })), venues: (d.venues || []).slice(0, 6).map((v) => ({ venue: v.venue, pair: `${v.base}/${v.target}`, lastUsd: v.lastUsd, volumeUsd: v.volumeUsd })), unavailable: Object.keys(d.errors || {}), attribution: credit(d.attribution) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_parity_size", {
  title: "Parity: what a size costs",
  description: "What buying (or selling) a given amount of a tokenized stock costs right now: the dollars in, the price impact that size has on the token's pools, the whole cost against the real share (the pool's gap and the impact together), and for a buy whether the desk's gate would let it through under a cap, with every reason when it would not. Call it before ember_parity_buy to pick a size that fits. The impact is an estimate from what the pools hold (a buy draws on the token in them, a sale on what stands against it); the real fill is checked on Jupiter's quote when the buy is built. Read-only.",
  inputSchema: { asset: ASSET, amount: AMOUNT.describe("For a buy: how much of pay_with to spend, e.g. \"250\". For a sell: the dollar value to sell"), pay_with: z.enum(["USDC", "SOL", "USDT"]).optional().describe("The token to pay with (default USDC)"), side: z.enum(["buy", "sell"]).optional().describe("buy (default) or sell"), cap_bps: CAP, sessions: SESSIONS_IN },
  outputSchema: { symbol: z.string(), side: z.string(), usd: z.number(), premiumBps: z.number().nullable(), impactBps: z.number().nullable(), effectiveBps: z.number().nullable(), gate: gateSchema.nullable(), ladder: ladderSchema, note: z.string(), session: paritySessionSchema, attribution: attributionSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ asset, amount, pay_with, side, cap_bps, sessions }) => {
  try {
    const sell = side === "sell"; const d = parityLive(await get<ParitySize | ParityOff>("/parity/size", { asset: asset.trim(), ...(sell ? { usd: amount } : { amount, pay_with: pay_with || "USDC" }), side: sell ? "sell" : "buy", cap: cap_bps ?? 25, sessions: sessionsParam(sessions) }));
    const g = d.gate; const verdict = sell ? "" : g ? (g.ok ? ` The gate passes it under a cap of ${bpsText(g.capBps)}.` : ` The gate refuses it under a cap of ${bpsText(g.capBps)}: ${g.reasons.map((x) => x.text).join(" ")}`) : "";
    const summary = `${sell ? "Selling" : "Buying"} ${dollars(d.usd)} of ${d.row.symbol}: about ${bpsText(d.impactBps)} of price impact on a gap of ${bpsText(d.row.premiumBps)}, so ${bpsText(d.effectiveBps)} against the share in all.${verdict} ${d.session.label}.`;
    return { ...text(`${summary}\n${creditLine(d.attribution)}`), structuredContent: { symbol: d.row.symbol, side: d.side, usd: d.usd, premiumBps: d.row.premiumBps, impactBps: d.impactBps, effectiveBps: d.effectiveBps, gate: g ? { ok: g.ok, capBps: g.capBps, premiumBps: g.premiumBps, impactBps: g.impactBps, effectiveBps: g.effectiveBps, reasons: g.reasons } : null, ladder: d.ladder, note: d.note, session: sessionOf(d.session), attribution: credit(d.attribution) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_parity_buy", {
  title: "Parity: buy a tokenized stock under a cap",
  description: "Propose a guarded buy of a tokenized stock for the user's PayBox wallet: a Jupiter swap that is built only if it fills within the user's cap against the real share. The desk first refuses anything it cannot judge (no fresh reference for the share, an unknown multiplier, no recent trade, thin or disagreeing pools, a session the user did not allow); then Jupiter's quote for this exact size has to fill within the cap; then the swap's slippage is set to the room left under the cap, so the chain itself rejects a worse fill. When it is not built, the answer says why, with `built: false` and no proposal: tell the user the reasons, do not retry with a looser cap unless they ask. The cap is held against the share's price at the moment of building; the share can move before the swap lands. Check ember_parity_size first for a size that fits.",
  inputSchema: { sender: SENDER, asset: ASSET, amount: AMOUNT.describe("How much of pay_with to spend, in human units, e.g. \"250\""), pay_with: z.enum(["USDC", "SOL", "USDT"]).optional().describe("The token to pay with (default USDC)"), cap_bps: CAP, slippage_bps: z.number().int().min(10).max(500).optional().describe("The most slippage to ask for, in basis points (default 100). It is cut down to the room under the cap and never widened"), sessions: SESSIONS_IN },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema.optional(), built: z.boolean(), summary: z.string(), symbol: z.string(), code: z.string().describe("Empty when built; otherwise GATE, OVER_CAP, NO_ROOM, NO_QUOTE, NO_VALUE or DEMO"),
    guard: z.object({ ok: z.boolean(), capBps: z.number(), session: z.string(), referenceUsd: z.number().nullable(), referenceSource: z.string(), sharesPerToken: z.number().nullable(), boardPremiumBps: z.number().nullable(), quotePremiumBps: z.number().nullable(), worstPremiumBps: z.number().nullable(), slippageBps: z.number().nullable(), paidUsd: z.number().nullable(), reasons: z.array(z.object({ code: z.string(), text: z.string() })) }),
    quote: z.object({ tokens: z.number(), minimumTokens: z.number(), shares: z.number(), priceImpactPct: z.number(), route: z.array(z.string()), slippageBps: z.number(), platformFeeBps: z.number() }).nullable(), warnings: z.array(z.string()), demo: z.boolean().optional(), attribution: attributionSchema.nullable() },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ sender, asset, amount, pay_with, cap_bps, slippage_bps, sessions }) => {
  try {
    const pay = pay_with || "USDC"; const r = await postAny<ParityBuy & ParityRefusal & ParityOff>("/parity/buy", { sender, asset: asset.trim(), amount, pay_with: pay, cap_bps: cap_bps ?? 25, slippage_bps: slippage_bps ?? 100, sessions: sessionsParam(sessions) }); const b = r.body;
    if (!b) throw new EmberError(`Ember answered ${r.status}`, r.status); if ((b as ParityOff).live === false) throw new EmberError(`Parity is not live on this Ember server: ${(b as ParityOff).reason}`);
    const gd = b.guard; const guard = { ok: Boolean(gd?.ok), capBps: gd?.capBps ?? (cap_bps ?? 25), session: gd?.session || "", referenceUsd: gd?.reference?.usd ?? null, referenceSource: gd?.reference?.source || "", sharesPerToken: gd?.multiplier ?? null, boardPremiumBps: gd?.boardPremiumBps ?? null, quotePremiumBps: gd?.quotePremiumBps ?? null, worstPremiumBps: gd?.worstPremiumBps ?? null, slippageBps: gd?.slippageBps ?? null, paidUsd: gd?.paidUsd ?? null, reasons: gd?.reasons || [] };
    if (r.status === 409) { const summary = `NOT BUILT (${b.code || "refused"}). ${b.error || guard.reasons.map((x) => x.text).join(" ")} Nothing to sign.`; return { ...text(summary), structuredContent: { built: false, summary, symbol: asset.trim(), code: b.code || "REFUSED", guard, quote: null, warnings: [], attribution: b.attribution ? credit(b.attribution) : null } }; }
    if (!r.ok) throw new EmberError(String(b.error || `Ember answered ${r.status}`).slice(0, 240), r.status, String(b.code || ""));
    if (!b.transactionBase64) { const summary = `NOT BUILT (demo). The gate passed ${b.row.symbol} at ${bpsText(guard.boardPremiumBps)} against the share under a cap of ${bpsText(guard.capBps)}, and this Ember server builds no transaction. ${b.note || ""}`.trim(); return { ...text(`${summary}\n${creditLine(b.attribution)}`), structuredContent: { built: false, summary, symbol: b.row.symbol, code: "DEMO", guard, quote: null, warnings: b.warnings || [], demo: true, attribution: credit(b.attribution) } }; }
    const proposal = proposeSolana({ transactionBase64: b.transactionBase64 }); const q = b.quote!;
    const summary = `Buy about ${q.tokens.toFixed(6)} ${b.row.symbol} (${q.shares.toFixed(6)} shares of ${b.row.underlying || "the stock"}) with ${amount} ${pay}: the fill is ${bpsText(guard.quotePremiumBps)} against the share (${dollars(guard.referenceUsd)} from ${guard.referenceSource}), ${bpsText(guard.worstPremiumBps)} at worst, inside the cap of ${bpsText(guard.capBps)}. Slippage ${q.slippageBps} bps, at least ${q.minimumTokens.toFixed(6)} ${b.row.symbol}${q.platformFeeBps ? `, Ember fee ${q.platformFeeBps / 100}%` : ""}, via ${q.route.join(" → ") || "Jupiter"}. PayBox shows the transaction for ${sender} to approve.${(b.warnings || []).length ? ` Note: ${(b.warnings || []).join(" ")}` : ""}`;
    return { ...text(`${summary}\n${creditLine(b.attribution)}`), structuredContent: { [PROPOSAL_KEY]: proposal, built: true, summary, symbol: b.row.symbol, code: "", guard, quote: { tokens: q.tokens, minimumTokens: q.minimumTokens, shares: q.shares, priceImpactPct: q.priceImpactPct, route: q.route, slippageBps: q.slippageBps, platformFeeBps: q.platformFeeBps }, warnings: b.warnings || [], attribution: credit(b.attribution) } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_parity_window", {
  title: "Parity: the Discount Window",
  description: "The Discount Window is an Ember fee module: a coin whose fees buy a basket of tokenized stocks for its holders every hour, but only the stocks that cost no more than a cap against their real shares; a stock whose window is closed is skipped and its slice stays in the pot. Two uses. With `coin` (an Ember coin's symbol, mint or pool): that coin's cap, what a round would decide right now, what its last round decided and what each buy really filled at against the share. With `assets`: a simulation on the live desk of what a round would buy for that basket, pot and cap. Nothing is bought either way. Read-only.",
  inputSchema: { coin: z.string().min(2).max(64).optional().describe("A Discount Window coin on Ember: its mint or pool address (from ember_markets or ember_coin)"), assets: z.array(z.string().min(2).max(64)).min(1).max(30).optional().describe("For a simulation: the basket, as token symbols, stock tickers or mints: [\"NVDAx\", \"TSLAx\", \"SPYx\"]"), pot_usd: z.number().positive().max(10_000_000).optional().describe("What the round would spend, in dollars (default: $100 a stock)"), cap_bps: z.union([z.literal(-50), z.literal(-25), z.literal(0), z.literal(25), z.literal(50), z.literal(100)]).optional().describe("The cap a Discount Window coin may carry, in basis points over the share: −50, −25, 0, 25 (default), 50 or 100"), sessions: SESSIONS_IN },
  outputSchema: { mode: z.enum(["coin", "simulation"]), symbol: z.string(), capBps: z.number(), sessions: z.string(), now: windowPlanSchema.nullable(), last: windowPlanSchema.nullable(), totals: z.object({ rounds: z.number(), bought: z.number(), waited: z.number() }).nullable(), unknown: z.array(z.string()), moduleOpen: z.boolean(), note: z.string(), attribution: attributionSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ coin, assets, pot_usd, cap_bps, sessions }) => {
  try {
    if (coin) {
      const v = await get<WindowCoin>(`/parity/window/${encodeURIComponent(coin.trim())}`, { pot: pot_usd });
      const lines = [`$${v.symbol} runs the Discount Window: a stock is bought only at ${bpsText(v.capBps)} or better against its share (${v.sessions} session${v.sessions === "regular" ? "" : "s"}). ${v.totals.rounds} round(s) so far: ${v.totals.bought} buys, ${v.totals.waited} waits.`,
        v.now ? `If a round ran now (slices of ${dollars(v.now.sliceUsd)}): ${v.now.open} of ${v.now.assets} windows open.\n${planLines(v.now)}` : `What a round would decide now cannot be read: ${v.nowError || "no basket"}`,
        v.last ? `The last round (${new Date(v.last.at * 1000).toISOString().slice(0, 16)}Z):\n${planLines(v.last)}` : "No round has run yet."];
      return { ...text(`${lines.join("\n")}\n${creditLine(v.attribution)}`), structuredContent: { mode: "coin" as const, symbol: v.symbol, capBps: v.capBps, sessions: v.sessions, now: v.now ? planOf(v.now) : null, last: v.last ? planOf(v.last) : null, totals: v.totals, unknown: [], moduleOpen: Boolean(v.ready?.ready), note: v.ready?.ready ? "" : v.ready?.why || "", attribution: credit(v.attribution) } };
    }
    if (!assets?.length) throw new EmberError("Pass `coin` (a Discount Window coin) or `assets` (a basket to simulate).");
    const n = assets.length; const d = parityLive(await get<WindowSim | ParityOff>("/parity/window", { assets: assets.map((a) => a.trim()).join(","), pot: pot_usd ?? 100 * n, cap: cap_bps ?? 25, sessions: sessions || "regular" })); const p = d.plan;
    const summary = `A Discount Window round now, cap ${bpsText(p.capBps)}, ${p.sessions} session${p.sessions === "regular" ? "" : "s"}, a pot of ${dollars(p.potUsd)} in slices of ${dollars(p.sliceUsd)}: ${p.open} of ${p.assets} windows open, ${dollars(p.spendUsd)} spent and ${dollars(p.carryUsd)} left in the pot. Simulated: nothing is bought.${d.unknown.length ? ` Not on the desk, left out: ${d.unknown.join(", ")}.` : ""}`;
    return { ...text(`${summary}\n${planLines(p)}\n${creditLine(d.attribution)}`), structuredContent: { mode: "simulation" as const, symbol: "", capBps: p.capBps, sessions: p.sessions, now: planOf(p), last: null, totals: null, unknown: d.unknown, moduleOpen: Boolean(d.ready?.ready), note: d.ready?.ready ? "A coin can be launched with this window in Ember's studio (module: Discount Window)." : d.ready?.why || "", attribution: credit(d.attribution) } };
  } catch (e) { return fail(e); }
});

// ---------------------------------------------------------------- 📐 Basis: the perps desk (1.5)
// Ember's /basis desk reads Phoenix (an order book for perpetuals on Solana) through its public API: no key. Every tool says in words
// when the desk cannot be read, and marks answers that come from a test upstream.
type BasisSource = { text: string; url: string; fixture: boolean };
type BasisOff = { live: false; code: string; reason: string };
type BasisFlagT = { code: string; level?: string; text: string };
type BasisRowT = { id: string; symbol: string; name: string; kind: string; status: string; afterHours: boolean; mark: number | null; index: number | null; basisBps: number | null; change24hPct: number | null; funding: { nowBpsH: number | null; lastBpsH: number | null; avg24hBpsH: number | null; avg7dBpsH: number | null; sign: number; streakH: number; annualPct: number | null }; carryBpsDay: { long: number; short: number } | null; oiUsd: number | null; volumeUsd: number | null; takerBps: number | null; maxLeverage: number | null; sigmaDayPct: number | null; cost: { usd: number; buyBps: number | null; sellBps: number | null; spreadBps: number | null; ageS: number } | null; jupiter: { costBps: number; borrowLongBpsDay: number; borrowShortBpsDay: number } | null; flags: BasisFlagT[] };
type BasisBoardT = { live: true; at: number; source: BasisSource; refUsd: number; rows: BasisRowT[]; count: number; totals: { oiUsd: number; volumeUsd: number; paying: number; receiving: number } };
type BasisCostT = { avg: number | null; totalBps: number | null; totalUsd: number | null; slipBps: number | null; feeBps: number | null; full: boolean; limit: { price: number; fitsUsd: number; fitsAll: boolean } | null };
type BasisRiskT = { price: number | null; distPct: number | null; sigmas: number | null; touchPct: number | null; safe: boolean };
type BasisVenueQuote = { ok: boolean; venue: string; symbol: string; side: string; usd: number; leverage: number; days: number; collateralUsd: number | null; base: number | null; mark: number | null; entry: BasisCostT | null; exit: BasisCostT | null; carry: { perDayBps: number; perDayUsd: number; overDaysUsd: number } | null; liq: BasisRiskT | null; liqAfter: BasisRiskT | null; breakEven: { bps: number; price: number | null } | null; limits: { maxEntryBps: number; maxTouchPct: number; minSigmas: number | null }; reasons: Array<{ code: string; text: string }>; order?: { lots: number; limitTicks: number; limitAt: number | null; limitPrice: number; minLots: number } };
type BasisQuoteT = { live: true; at: number; source: BasisSource; market: { id: string; symbol: string; name: string }; bookAgeS: number | null; phoenix: BasisVenueQuote; jupiter: BasisVenueQuote | null; compare: { best: string | null; saveUsd: number | null; rows: Array<{ venue: string; ok: boolean; costUsd: number; costBps: number; inUsd: number; outUsd: number; carryUsd: number }> } };
type BasisOpenT = { transactionBase64?: string; demo?: boolean; market: { symbol: string }; quote: BasisVenueQuote; wallet: { account: string; exists: boolean; freeUsd: number | null; shared: boolean }; deposit: { usd: number }; promise: { limitPrice: number; limitTicks: number; lots: number; minLots: number; maxEntryBps: number; maxTouchPct: number; days: number }; note?: string; source: BasisSource; error?: string; code?: string; reasons?: Array<{ code: string; text: string }>; live?: boolean; reason?: string };
type CarryRankT = { live: true; at: number; source: BasisSource; leverage: number; rows: Array<{ symbol: string; shortBpsDay: number; onPotPctYear: number | null; streakH: number; sign: number; spot: boolean; action: string; costBps: number | null }>; paying: number };
type CarrySimT = { live: true; at: number; source: BasisSource; market: { symbol: string; mark: number; spot: boolean }; potUsd: number; leverage: number; plan: { spotUsd: number; shortUsd: number; collateralUsd: number; units: number }; costs: { perpBps: number | null; spotBps: number }; funding: { avg24hBpsDay: number | null; avg7dBpsDay: number | null; streakH: number }; week: { hours: number; hoursIn: number; opens: number; unwinds: number; rebalances: number; fundingUsd: number; costsUsd: number; netUsd: number; netBps: number; annualPct: number | null; liquidated: boolean } | null; now: { action: string; code: string; text: string } | null; liq: { price: number; distPct: number; sigmas: number | null } | null; flags: BasisFlagT[]; note: string };
function basisLive<T extends { live: true }>(d: T | BasisOff | null): T { if (!d || d.live !== true) throw new EmberError(`Basis is not live on this Ember server: ${(d as BasisOff | null)?.reason || "the desk did not answer"}`); return d; }
const sourceLine = (s: BasisSource) => (s.fixture ? "TEST FIXTURES, not market data (this Ember server reads a test upstream in place of Phoenix)." : `${s.text}: ${s.url}`);
const cash = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "–");
const sgn = (v: number | null | undefined, d = 2) => (typeof v === "number" && Number.isFinite(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}` : "–");
const BASIS_MARKET = z.string().min(1).max(24).describe("A Phoenix perp market by its asset: \"SOL\", \"BTC\", \"ETH\", \"NVDA\", \"XAU\" (from ember_basis_board)");
const BASIS_SIDE = z.enum(["long", "short"]).describe("long or short");
const NOTIONAL = z.number().min(10).max(50_000_000).describe("The size of the position in dollars (the notional, not the collateral)");
const LEVERAGE = z.number().min(1).max(100).optional().describe("Leverage (default 1). Collateral is size / leverage. Phoenix caps it by market and size");
const DAYS = z.number().min(0.04).max(365).optional().describe("How many days the position is meant to be held (default 7). Carry and the chance of liquidation are worked over it");
const CAP_IN = z.number().min(0).max(1000).optional().describe("The most the way in may cost, in basis points of the size, fee included (default 15). It becomes a price limit held on chain");
const RISK_IN = z.number().min(0).max(100).optional().describe("The most chance of liquidation accepted over the days, in percent (default 5)");
const AFTER_HOURS = z.boolean().optional().describe("Allow a real-world market while its exchange is closed (default false)");
const basisSourceSchema = z.object({ text: z.string(), url: z.string(), fixture: z.boolean().describe("true: this Ember server reads a TEST upstream in place of Phoenix; none of the figures are market data") });
const reasonSchema = z.object({ code: z.string(), text: z.string() });
const venueQuoteSchema = z.object({ ok: z.boolean().describe("true when the guard lets the position through"), venue: z.string(), entryBps: z.number().nullable().describe("The way in: spread, size and fee, in bps of the size"), entryUsd: z.number().nullable(), avgFill: z.number().nullable(), limitPrice: z.number().nullable().describe("Phoenix only: the worst price the order may fill at, on the tick grid"), exitBps: z.number().nullable(), carryBpsDay: z.number().nullable().describe("What holding earns in a day; negative: it pays"), carryUsdOverDays: z.number().nullable(), liquidationPrice: z.number().nullable(), liquidationAwayPct: z.number().nullable(), liquidationSigmas: z.number().nullable().describe("Distance to liquidation in days of normal movement"), liquidationChancePct: z.number().nullable().describe("The chance of touching the liquidation price within the days, if the market moves as it did last week"), breakEvenBps: z.number().nullable(), reasons: z.array(reasonSchema) });
const venueOut = (q: BasisVenueQuote | null) => { if (!q) return null; const r = q.liqAfter || q.liq; return { ok: q.ok, venue: q.venue, entryBps: q.entry?.totalBps ?? null, entryUsd: q.entry?.totalUsd ?? null, avgFill: q.entry?.avg ?? null, limitPrice: q.order?.limitAt ?? q.entry?.limit?.price ?? null, exitBps: q.exit?.totalBps ?? null, carryBpsDay: q.carry?.perDayBps ?? null, carryUsdOverDays: q.carry?.overDaysUsd ?? null, liquidationPrice: r?.safe ? null : r?.price ?? null, liquidationAwayPct: r?.distPct ?? null, liquidationSigmas: r?.sigmas ?? null, liquidationChancePct: r?.touchPct ?? null, breakEvenBps: q.breakEven?.bps ?? null, reasons: q.reasons.map((x) => ({ code: x.code, text: x.text })) }; };
const quoteLine = (q: BasisVenueQuote, name: string) => { const r = q.liqAfter || q.liq; return `${name}: ${q.entry?.totalBps == null ? "no cost" : `${q.entry.totalBps.toFixed(1)} bps to get in (${cash(q.entry.totalUsd)})`}, carry ${q.carry ? `${sgn(q.carry.perDayBps)} bps a day (${cash(q.carry.overDaysUsd)} over ${q.days} day${q.days === 1 ? "" : "s"})` : "unknown"}, liquidation ${r ? (r.safe ? "none" : `at ${r.price} (${r.distPct?.toFixed(1)}% away, ${r.sigmas == null ? "?" : r.sigmas.toFixed(1)} days of normal movement, ${r.touchPct == null ? "?" : r.touchPct < 0.1 ? "under 0.1" : r.touchPct.toFixed(1)}% chance within the days)`) : "unknown"}.`; };

server.registerTool("ember_basis_board", {
  title: "Basis: every Phoenix perp against its index",
  description: "The perps desk: every perpetual market on Phoenix (an on-chain order book for perps on Solana: crypto, and real-world markets such as stocks, gold and FX) against the index it tracks. For each market: mark and index price, the gap between them in basis points, funding (what longs pay shorts for an hour, in bps of the position; negative: shorts pay longs) now and averaged over the last day and week, how long funding has kept its sign, what holding earns in a day on each side, what opening a fixed size costs on the real order book (half spread, the size walked through the book, taker fee), a normal day's movement, open interest and volume, and for SOL, BTC and ETH what the same size costs on Jupiter Perps. Use it to find where funding pays a side, which markets are cheap to enter, and which are too thin. Read only. Funding figures are SETTLED payments, not forecasts.",
  inputSchema: { sort: z.enum(["volume", "funding", "basis", "cost"]).optional().describe("volume (default), funding (largest, either way), basis (widest gap), cost (cheapest to enter)"), paid: z.enum(["any", "short", "long"]).optional().describe("Only markets where funding pays this side (default any)"), kind: z.enum(["all", "crypto", "rwa"]).optional().describe("crypto, rwa (stocks, commodities, FX) or all (default)"), limit: z.number().int().min(1).max(60).optional().describe("How many markets (default 15)") },
  outputSchema: { rows: z.array(z.object({ symbol: z.string(), name: z.string(), kind: z.string(), status: z.string(), exchangeClosed: z.boolean(), mark: z.number().nullable(), index: z.number().nullable(), basisBps: z.number().nullable(), fundingBpsHour: z.number().nullable().describe("What longs pay shorts for an hour now, in bps of the position"), fundingDayAvgBpsHour: z.number().nullable(), fundingYearPct: z.number().nullable(), fundingSignHeldHours: z.number(), carryShortBpsDay: z.number().nullable(), carryLongBpsDay: z.number().nullable(), costBps: z.number().nullable().describe("Opening `refUsd` as a buy on the real book, all in; null: the book is not read yet or does not hold the size"), normalDayPct: z.number().nullable(), openInterestUsd: z.number().nullable(), volumeUsd: z.number().nullable(), maxLeverage: z.number().nullable(), jupiterCostBps: z.number().nullable(), flags: z.array(z.string()) })), count: z.number(), refUsd: z.number(), totals: z.object({ openInterestUsd: z.number(), volumeUsd: z.number(), shortsPaid: z.number(), longsPaid: z.number() }), source: basisSourceSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ sort, paid, kind, limit }) => {
  try {
    const b = basisLive(await get<BasisBoardT | BasisOff>("/basis")); const side = (r: BasisRowT) => (r.funding.sign > 0 ? "short" : r.funding.sign < 0 ? "long" : "none");
    let rows = b.rows.filter((r) => (!kind || kind === "all" || r.kind === kind) && (!paid || paid === "any" || side(r) === paid));
    const key = sort === "funding" ? (r: BasisRowT) => Math.abs(r.funding.avg24hBpsH ?? r.funding.lastBpsH ?? 0) : sort === "basis" ? (r: BasisRowT) => Math.abs(r.basisBps ?? 0) : sort === "cost" ? (r: BasisRowT) => (r.cost?.buyBps == null ? -1e9 : -r.cost.buyBps) : (r: BasisRowT) => r.volumeUsd ?? 0;
    rows = [...rows].sort((x, y) => key(y) - key(x)).slice(0, limit ?? 15);
    const lines = rows.map((r) => `${r.symbol}: mark ${r.mark}, ${bpsText(r.basisBps)} to its index, funding ${sgn(r.funding.nowBpsH ?? r.funding.lastBpsH, 3)} bps/h (${side(r) === "none" ? "nobody is paid" : `${side(r)}s are paid`}${r.funding.streakH ? `, ${r.funding.streakH} h running` : ""}), $${b.refUsd.toLocaleString("en-US")} costs ${r.cost?.buyBps == null ? "?" : `${r.cost.buyBps} bps`}${r.flags.length ? ` [${r.flags.map((f) => f.code).join(", ")}]` : ""}`);
    const summary = `${b.count} perp markets on Phoenix, ${cash(b.totals.oiUsd)} of open interest; funding pays shorts on ${b.totals.paying} and longs on ${b.totals.receiving}. Showing ${rows.length}:`;
    return { ...text(`${summary}\n${lines.join("\n")}\n${sourceLine(b.source)}`), structuredContent: { rows: rows.map((r) => ({ symbol: r.symbol, name: r.name, kind: r.kind, status: r.status, exchangeClosed: r.afterHours, mark: r.mark, index: r.index, basisBps: r.basisBps, fundingBpsHour: r.funding.nowBpsH ?? r.funding.lastBpsH, fundingDayAvgBpsHour: r.funding.avg24hBpsH, fundingYearPct: r.funding.annualPct, fundingSignHeldHours: r.funding.streakH, carryShortBpsDay: r.carryBpsDay?.short ?? null, carryLongBpsDay: r.carryBpsDay?.long ?? null, costBps: r.cost?.buyBps ?? null, normalDayPct: r.sigmaDayPct, openInterestUsd: r.oiUsd, volumeUsd: r.volumeUsd, maxLeverage: r.maxLeverage, jupiterCostBps: r.jupiter?.costBps ?? null, flags: r.flags.map((f) => f.code) })), count: b.count, refUsd: b.refUsd, totals: { openInterestUsd: b.totals.oiUsd, volumeUsd: b.totals.volumeUsd, shortsPaid: b.totals.paying, longsPaid: b.totals.receiving }, source: b.source } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_basis_quote", {
  title: "Basis: a perp position before it exists",
  description: "The ticket for one perp position on Phoenix, on the order book of this moment: what it costs to get in (half spread, the size walked through the book, taker fee) and out, what it earns or pays a day (funding at the average of the last settled day), where it is liquidated, how far that is in percent and in days of the market's normal movement, the chance of touching it within the days it is meant to be held (a random walk at last week's volatility: the mildest honest estimate, markets jump), and the move it needs to break even. `ok` says whether Ember's guard would build it under the user's two limits (the most the way in may cost, the most chance of liquidation), with every reason when it would not. For SOL, BTC and ETH the same position is priced on Jupiter Perps and the cheaper venue over the days is named. Call it before ember_basis_open to find a size and a leverage that fit. Read only.",
  inputSchema: { market: BASIS_MARKET, side: BASIS_SIDE, usd: NOTIONAL, leverage: LEVERAGE, days: DAYS, cap_bps: CAP_IN, risk_pct: RISK_IN, after_hours: AFTER_HOURS },
  outputSchema: { symbol: z.string(), side: z.string(), usd: z.number(), leverage: z.number(), days: z.number(), collateralUsd: z.number().nullable(), mark: z.number().nullable(), phoenix: venueQuoteSchema, jupiter: venueQuoteSchema.nullable(), cheaper: z.string().nullable().describe("The venue that costs less over the days (way in, way out, carry), when both list the market"), saveUsd: z.number().nullable(), limits: z.object({ maxEntryBps: z.number(), maxLiquidationChancePct: z.number(), minSigmas: z.number().nullable().describe("The distance the risk limit asks for, in days of normal movement") }), bookAgeS: z.number().nullable(), source: basisSourceSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ market, side, usd: size, leverage, days, cap_bps, risk_pct, after_hours }) => {
  try {
    const d = basisLive(await get<BasisQuoteT | BasisOff>("/basis/quote", { market: market.trim(), side, usd: size, leverage: leverage ?? 1, days: days ?? 7, cap: cap_bps ?? 15, risk: risk_pct ?? 5, ...(after_hours ? { hours: "any" } : {}) })); const p = d.phoenix;
    const verdict = p.ok ? `Inside the limits (${p.limits.maxEntryBps} bps to get in, ${p.limits.maxTouchPct}% chance of liquidation): ember_basis_open would build it, never filling worse than ${p.order?.limitAt ?? p.order?.limitPrice}.` : `The guard refuses it: ${p.reasons.map((x) => x.text).join(" ")}`;
    const cmp = d.jupiter && d.compare.best ? ` Over ${p.days} day${p.days === 1 ? "" : "s"} ${d.compare.best === "phoenix" ? "Phoenix" : "Jupiter Perps"} is ${cash(d.compare.saveUsd)} cheaper.` : "";
    const summary = `${p.side === "long" ? "Long" : "Short"} ${cash(p.usd)} of ${d.market.symbol} at ${p.leverage}x (collateral ${cash(p.collateralUsd)}).\n${quoteLine(p, "Phoenix")}${d.jupiter ? `\n${quoteLine(d.jupiter, "Jupiter Perps")}` : ""}\n${verdict}${cmp}`;
    return { ...text(`${summary}\n${sourceLine(d.source)}`), structuredContent: { symbol: d.market.symbol, side: p.side, usd: p.usd, leverage: p.leverage, days: p.days, collateralUsd: p.collateralUsd, mark: p.mark, phoenix: venueOut(p)!, jupiter: venueOut(d.jupiter), cheaper: d.jupiter ? d.compare.best : null, saveUsd: d.jupiter ? d.compare.saveUsd : null, limits: { maxEntryBps: p.limits.maxEntryBps, maxLiquidationChancePct: p.limits.maxTouchPct, minSigmas: p.limits.minSigmas }, bookAgeS: d.bookAgeS, source: d.source } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_basis_open", {
  title: "Basis: open a perp on Phoenix inside two limits",
  description: "Propose a guarded perp position on Phoenix for the user's PayBox wallet. Ember asks the ticket's question again on the order book of that moment, with the wallet's own fee, and builds NOTHING unless the position is inside both of the user's limits: the most the way in may cost (cap_bps, fee included) with the whole size filling under the price limit, and the most chance of liquidation over the days (risk_pct). It also refuses a market that is paused or whose exchange is closed (unless after_hours), figures that are old or could not be read, a wallet with no activated Phoenix account, and a wallet that already holds a position in that market. When built, the order carries the promise on chain: a price limit in ticks no fill may cross and the least amount that must fill, both held by Phoenix's program; collateral the account lacks is deposited from the wallet's USDC in the same transaction; the transaction was simulated against the chain. The position opens in the wallet's own cross-margin Phoenix account. When it is not built the answer is `built: false` with every reason and no proposal: tell the user the reasons, do not retry with looser limits unless the user asks. Opening leverage can lose all the collateral: confirm the size, the leverage and the liquidation price with the user first.",
  inputSchema: { sender: SENDER, market: BASIS_MARKET, side: BASIS_SIDE, usd: NOTIONAL, leverage: LEVERAGE, days: DAYS, cap_bps: CAP_IN, risk_pct: RISK_IN, after_hours: AFTER_HOURS },
  outputSchema: { [PROPOSAL_KEY]: solanaProposalSchema.optional(), built: z.boolean(), summary: z.string(), symbol: z.string(), code: z.string().describe("Empty when built; otherwise GUARD (outside a limit or unreadable figures), ACCOUNT (the wallet's Phoenix account), BUILD, SIMULATION or DEMO"), reasons: z.array(reasonSchema), quote: venueQuoteSchema.nullable(),
    promise: z.object({ limitPrice: z.number(), limitTicks: z.number(), lots: z.number(), minLots: z.number(), maxEntryBps: z.number(), maxLiquidationChancePct: z.number(), days: z.number() }).nullable().describe("What the order holds on chain"), depositUsd: z.number().nullable().describe("USDC moved from the wallet to its Phoenix account in the same transaction"), sharedAccount: z.boolean().describe("true: the Phoenix account holds other positions; in a cross account a loss on one moves the liquidation price of the others"), demo: z.boolean().optional(), source: basisSourceSchema.nullable() },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ sender, market, side, usd: size, leverage, days, cap_bps, risk_pct, after_hours }) => {
  try {
    const r = await postAny<BasisOpenT>("/basis/open", { sender, market: market.trim(), side, usd: size, leverage: leverage ?? 1, days: days ?? 7, cap_bps: cap_bps ?? 15, risk_pct: risk_pct ?? 5, ...(after_hours ? { hours: "any" } : {}) }); const b = r.body;
    if (!b) throw new EmberError(`Ember answered ${r.status}`, r.status); if (b.live === false) throw new EmberError(`Basis is not live on this Ember server: ${b.reason}`);
    if (r.status === 409) { const reasons = (b.reasons || []).map((x) => ({ code: x.code, text: x.text })); const summary = `NOT BUILT (${b.code || "refused"}). ${reasons.map((x) => x.text).join(" ") || b.error || ""} Nothing to sign.`; return { ...text(summary), structuredContent: { built: false, summary, symbol: market.trim().toUpperCase(), code: b.code || "REFUSED", reasons, quote: b.quote ? venueOut(b.quote) : null, promise: null, depositUsd: null, sharedAccount: false, source: null } }; }
    if (!r.ok) throw new EmberError(String(b.error || `Ember answered ${r.status}`).slice(0, 240), r.status, String(b.code || ""));
    const pr = b.promise; const promise = { limitPrice: pr.limitPrice, limitTicks: pr.limitTicks, lots: pr.lots, minLots: pr.minLots, maxEntryBps: pr.maxEntryBps, maxLiquidationChancePct: pr.maxTouchPct, days: pr.days }; const q = b.quote; const risk = q.liqAfter || q.liq;
    const what = `${q.side === "long" ? "Long" : "Short"} ${cash(q.usd)} of ${b.market.symbol} at ${q.leverage}x on Phoenix: ${q.entry?.totalBps?.toFixed(1)} bps to get in, never filled worse than ${pr.limitPrice}, in full or not at all; liquidation ${risk?.safe ? "none" : `at ${risk?.price} (${risk?.sigmas?.toFixed(1)} days of normal movement, ${risk?.touchPct == null ? "?" : risk.touchPct < 0.1 ? "under 0.1" : risk.touchPct.toFixed(1)}% chance within ${pr.days} days)`}; carry ${sgn(q.carry?.perDayBps)} bps a day.${b.deposit.usd > 0 ? ` ${cash(b.deposit.usd)} of USDC moves from the wallet to its Phoenix account in the same transaction.` : ""}${b.wallet.shared ? " The account holds other positions: a loss on one moves the liquidation price of the others." : ""}`;
    if (!b.transactionBase64) { const summary = `NOT BUILT (demo). The guard passed and this Ember server builds no transaction. ${what}`; return { ...text(`${summary}\n${sourceLine(b.source)}`), structuredContent: { built: false, summary, symbol: b.market.symbol, code: "DEMO", reasons: [], quote: venueOut(q), promise, depositUsd: b.deposit.usd, sharedAccount: b.wallet.shared, demo: true, source: b.source } }; }
    const proposal = proposeSolana({ transactionBase64: b.transactionBase64 }); const summary = `${what} Simulated against the chain; the user signs in PayBox.`;
    return { ...text(`${summary}\n${sourceLine(b.source)}`), structuredContent: { [PROPOSAL_KEY]: proposal, built: true, summary, symbol: b.market.symbol, code: "", reasons: [], quote: venueOut(q), promise, depositUsd: b.deposit.usd, sharedAccount: b.wallet.shared, source: b.source } };
  } catch (e) { return fail(e); }
});

server.registerTool("ember_basis_carry", {
  title: "Basis: where carry pays, and the rule replayed",
  description: "Carry is the trade with no view on the price: hold an asset and short the same amount of it on the perp, so the pot's dollar value does not move, and be paid by the longs for as long as funding pays shorts. Two uses. Without `market`: where a short is being paid now, every Phoenix market by the average of its last 24 settled hours, best first, with how long funding has kept that sign and whether Ember can hold the spot leg. With `market`: Ember's Carry rule (legs on when the last day paid the short at least 1 bps a day on average, off when that average reaches zero, both legs cut again when the price has moved 10%) replayed hour by hour on that market's last settled week for a pot of `pot_usd` dollars: funding collected, costs paid (the perp leg at the real cost of that size on the book, the spot swap at an assumed cost that is named), the net, what the rule did and when, and what it says now. A replay of what already happened: it does not say what funding will do next. Read only; nothing is opened.",
  inputSchema: { market: BASIS_MARKET.optional(), pot_usd: z.number().min(50).max(10_000_000).optional().describe("With `market`: the size of the pot in dollars (default 1000)"), leverage: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional().describe("The leverage of the short leg (default 2): at L the pot holds L/(L+1) as the asset and keeps the rest as collateral") },
  outputSchema: { mode: z.enum(["ranking", "replay"]), leverage: z.number(), ranking: z.array(z.object({ symbol: z.string(), shortBpsDay: z.number(), onPotPctYear: z.number().nullable(), signHeldHours: z.number(), spotLeg: z.boolean(), rule: z.string() })).nullable(),
    replay: z.object({ symbol: z.string(), potUsd: z.number(), spotUsd: z.number(), shortUsd: z.number(), collateralUsd: z.number(), hours: z.number(), hoursIn: z.number(), opens: z.number(), unwinds: z.number(), rebalances: z.number(), fundingUsd: z.number(), costsUsd: z.number(), netUsd: z.number(), netBps: z.number(), annualPct: z.number().nullable(), perpCostBps: z.number().nullable(), spotCostBpsAssumed: z.number(), now: z.string(), nowText: z.string(), shortLiquidationPrice: z.number().nullable(), flags: z.array(z.string()) }).nullable(), note: z.string(), source: basisSourceSchema },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ market, pot_usd, leverage }) => {
  try {
    const L = leverage ?? 2; const note = "A replay of settled funding. It does not say what funding will do next.";
    if (!market) { const d = basisLive(await get<CarryRankT | BasisOff>("/basis/carry", { leverage: L })); const top = d.rows.slice(0, 12);
      const lines = top.map((r) => `${r.symbol}: a short is paid ${sgn(r.shortBpsDay)} bps a day (${r.onPotPctYear == null ? "?" : `${sgn(r.onPotPctYear, 1)}%`} a year on the pot)${r.sign > 0 ? `, ${r.streakH} h running` : ""}${r.spot ? "" : " [no spot leg on Ember]"}`);
      return { ...text(`Where a short is paid now (${d.paying} of ${d.rows.length} markets are over the rule's bar):\n${lines.join("\n")}\n${note}\n${sourceLine(d.source)}`), structuredContent: { mode: "ranking" as const, leverage: d.leverage, ranking: top.map((r) => ({ symbol: r.symbol, shortBpsDay: r.shortBpsDay, onPotPctYear: r.onPotPctYear, signHeldHours: r.sign > 0 ? r.streakH : 0, spotLeg: r.spot, rule: r.action })), replay: null, note, source: d.source } }; }
    const d = basisLive(await get<CarrySimT | BasisOff>("/basis/carry", { market: market.trim(), pot: pot_usd ?? 1000, leverage: L })); const w = d.week;
    const summary = `${d.market.symbol}: a pot of ${cash(d.potUsd)} at ${d.leverage}x holds ${cash(d.plan.spotUsd)} as ${d.market.symbol} and shorts the same on Phoenix with ${cash(d.plan.collateralUsd)} of collateral.${w ? ` Over the last ${w.hours} settled hours the rule was in the trade for ${w.hoursIn}: ${cash(w.fundingUsd)} of funding collected, ${cash(w.costsUsd)} of costs, ${cash(w.netUsd)} net (${sgn(w.netBps, 1)} bps of the pot).` : " There is no settled funding to replay yet."} Now: ${d.now ? d.now.text : "no verdict"}${d.flags.length ? ` Note: ${d.flags.map((f) => f.text).join(" ")}` : ""}`;
    return { ...text(`${summary}\n${note}\n${sourceLine(d.source)}`), structuredContent: { mode: "replay" as const, leverage: d.leverage, ranking: null, replay: { symbol: d.market.symbol, potUsd: d.potUsd, spotUsd: d.plan.spotUsd, shortUsd: d.plan.shortUsd, collateralUsd: d.plan.collateralUsd, hours: w?.hours ?? 0, hoursIn: w?.hoursIn ?? 0, opens: w?.opens ?? 0, unwinds: w?.unwinds ?? 0, rebalances: w?.rebalances ?? 0, fundingUsd: w?.fundingUsd ?? 0, costsUsd: w?.costsUsd ?? 0, netUsd: w?.netUsd ?? 0, netBps: w?.netBps ?? 0, annualPct: w?.annualPct ?? null, perpCostBps: d.costs.perpBps, spotCostBpsAssumed: d.costs.spotBps, now: d.now?.action || "", nowText: d.now?.text || "", shortLiquidationPrice: d.liq?.price ?? null, flags: d.flags.map((f) => f.code) }, note, source: d.source } };
  } catch (e) { return fail(e); }
});

// ---------------------------------------------------------------- stdio
// One server instance per connection (stdio has exactly one); the opening request decides the era. Legacy `initialize` openings are
// served too (the default), so a local MCP host from 2025 still works; PayBox always opens the modern way.
serveStdio(() => server);
