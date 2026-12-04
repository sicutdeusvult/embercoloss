# ui.284 · POLY: the Polymarket desk, read by an agent

`/poly` is a tab (POLY, badge AGENT): the busiest prediction markets on Polymarket right now, the signals behind each one, a brief per market
written by Poly (the agent behind the $POLY coin, mint `xNoQpdhmPPKhTmwDTP9PjmBBKV46RGBTzTJGSmawUQT`), alerts the page turns into browser
notifications for the markets a visitor follows, "Ask Poly" on any market, Polymarket search, the day's leaderboard. The desk is the server's
(`solana/poly-agent.mjs`); the page draws it in the deep-blue terminal look of the Poly artwork (`public/poly/`).

## The research: what Polymarket offers, and what the desk uses

Official sources: docs.polymarket.com (`/llms.txt` indexes it), the Polymarket/agent-skills repository (the skill files Polymarket publishes for
AI agents: `SKILL.md`, `market-data.md`, `websocket.md`, `authentication.md`, `order-patterns.md`, `ctf-operations.md`, `bridge.md`, `gasless.md`).

| API | Base | Auth | What the desk reads |
|---|---|---|---|
| Gamma | `https://gamma-api.polymarket.com` | none | `/events?active=true&closed=false&order=volume24hr&ascending=false&limit=60` (events carry their markets: `question`, `conditionId`, `outcomes` and `outcomePrices` as JSON-encoded strings, `clobTokenIds` (CTF) or `positionIds` (Protocol V2, `version: "v2"`), `volume24hr`, `liquidityNum`, `bestBid`/`bestAsk`/`spread`, `oneDayPriceChange`, `endDateIso`); `/comments?parent_entity_type=Event&parent_entity_id=`; `/public-search?q=`; also `/events/keyset`, `/markets/slug/{slug}`, `/tags`, `/series`, `/sports` |
| CLOB | `https://clob.polymarket.com` | none for reads | `POST /midpoints` (batch, up to 500 token ids; the price between refreshes); also `/book`, `/price?side=`, `/spread`, `/last-trade-price`, their batch forms |
| Data API v2 | `https://data-api.polymarket.com` | none | `/v2/prices-history?token_id=&interval=1w&bucket_seconds=3600` (a week of hourly points), `/v2/trades?condition=&limit=40`, `/v2/holders?condition=&limit=5`, `/v2/oi?condition=a,b` (up to 20), `/v2/leaderboard?time_period=day`, `/v2/resolutions?condition=`; every payload wrapped in `data`, snake_case, cursor pagination. **v1 retires on 2026-10-24**: the desk is v2 only |
| WebSocket | `wss://ws-subscriptions-clob.polymarket.com/ws/market` | none | not used yet: subscribe by asset id, `book` / `price_change` / `last_trade_price` / `best_bid_ask` / `market_resolved` events, `PING` every 10 s. The next step for sub-minute alerts |
| PolyBolt | `wss://ws-live-v2.polymarket.com/ws` | CLOB creds | reference crypto / equity prices; not used |
| Trading | CLOB (L1 EIP-712 + L2 HMAC), relayer, bridge | yes | not used: the desk reads, trading stays on polymarket.com |

Rate limits (Cloudflare, per 10 s): Gamma `/events` 500, `/markets` 300; Data `/trades` 200, `/positions` 150; CLOB `/book`, `/price`, `/midpoint`
1,500. The desk makes about 50 calls per refresh (one events page, one oi batch, one midpoints batch, a history and a trades call per market,
the leaderboard every 10 min), every 2 minutes.

## The agent

The Anthropic Messages API, called with `fetch` (no SDK): `POLY_AGENT_KEY` (or `METSUMI_API_KEY` / `ANTHROPIC_API_KEY`), `POLY_AGENT_MODEL`
(default `claude-sonnet-5-5`), `POLY_AGENT_SEARCH=1` adds the web search server tool (`web_search_20250305`, `max_uses` = `POLY_AGENT_SEARCHES`,
default 2; Anthropic bills searches separately) so a brief carries the news behind the market with sources. `POLY_AGENT_MOCK=1` rehearses with
canned briefs, free: never in production. Without a key the desk still runs on the data alone (markets, signals, alerts), the brief card says so.

A brief is one JSON object: `direction` YES / NO / WAIT, `confidence` 0-90, `headline`, `why[]`, `watch[]`, `risks[]`, `news[{title,url,note}]`,
`note`. The hottest markets are briefed first, `POLY_BRIEFS_PER_REFRESH` (4) per refresh, each market every `POLY_BRIEF_MINUTES` (30) or at once
when a signal fires (a 5-point hour, a new whale). "Ask Poly" answers one question about one market in prose (rate-limited, 6 a minute per IP).

## Signals, heat, alerts

`signalsOf`: moves over 1h / 24h / 7d from the hourly history, the 7d range, 24h volume against the weekly pace (`volRatio`), the biggest recent trade
(a whale above `POLY_WHALE_USD`, 5,000), the net flow of the recent trades, the hours to the close, the spread. `heatOf` orders the desk (0-100:
volume, moves, a spike, a whale, a close). `alertsBetween` raises `new`, `move` (5+ points between readings), `spike` (3× the daily pace),
`whale`, `closing` (under 24 h), `brief` (a new direction). Alerts go to the feed (kind `poly`, route `/poly?m=<conditionId>`) and to
`/api/solana/poly/alerts?since=`; the page polls, keeps the followed markets in `localStorage` (`poly-follow`), and fires browser notifications
for them (or for every alert, a checkbox) once `Notification` permission is granted.

## Endpoints

- `GET /api/solana/poly`: the desk (status, markets with signals, sparkline and the short brief, alerts, leaderboard, the $POLY coin).
- `GET /api/solana/poly/market?id=<conditionId>`: one market in full (the week of prices, trades, holders, comments, the whole brief, its alerts).
- `GET /api/solana/poly/search?q=`: Gamma's public search. `GET /api/solana/poly/alerts?since=<id>`. `POST /api/solana/poly/ask { id, question }`.
- Demo: `solana/poly-demo.mjs`, twelve invented markets through the same reducers.

## On Render

Deploy, then set `POLY_AGENT_KEY` (an Anthropic key, as a fragment in notes only) and, when the news in the briefs is wanted, `POLY_AGENT_SEARCH=1`.
The loop starts 20 s after boot; `POLY_AGENT_OFF=1` stops it; `POLY_WATCH` (24) sizes the desk. The snapshot lives next to the launches file
(`poly-desk.json`). Logs: `🔵 poly: 24 markets · 3 alert(s) · 12 brief(s) so far`.

## Next

The market WebSocket for sub-minute alerts; per-wallet follows on the server (the inbox) so alerts reach holders off the page; a $POLY-holder
gate on "Ask Poly" and on the web-searched briefs; categories (tags) as desk filters; the resolution feed (`/v2/resolutions`) for settlement
alerts; the leaderboard's wallets as a "smart money" signal on each market.
