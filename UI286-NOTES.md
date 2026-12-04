# ui.286 · The desk after its first night live

Three things the first live hours showed, fixed here, plus the layout you asked for.

## 1. "Not found" on every market

The page asked `/api/robinhood/poly/market?id=0x…` and got a 404. The site's API helper sends any path that carries an EVM-looking address (`0x` +
40 hex) to the Robinhood Chain backend; a Polymarket condition id is `0x` + 64 hex and matched. `routeChain` now keeps every `/poly` route on
the Solana API whatever the chain pick (`src/lib/chain.ts`; a UI logic test pins it).

## 2. The agent against the account's limit

`the model answered 400: You have reached your specified API usage limits. You will regain access on 2026-11-01` is the Anthropic console
speaking: the key's monthly spend limit was reached (Console → Limits → usage limits). Raise it there, or use a key from an organisation with
room. The desk kept trying four briefs every two minutes against it; now an answer that means the account is out (a 400 naming the usage
limit, a 429, a 503 or 529) rests the agent for `POLY_PAUSE_MINUTES` (30) and the page says so in the status line; questions wait too; the
desk itself (markets, signals, alerts) keeps running.

`the model answered empty` came from search turns: with the web search tool the API can pause the turn for its tool (`stop_reason:
pause_turn`), and a turn can spend its output budget on the tool call before the JSON. `askModel` now continues a paused turn (up to twice),
gives a search turn 1,400 output tokens, and retries once without the web when the search turn came back without text. Every search that ran is
still counted against the day.

## 3. Sports lines everywhere

By 24h volume Polymarket is mostly game lines (spreads, totals, moneylines, esports maps), none of which is news. `pickMarkets` leaves sports
and esports events out unless `POLY_SPORTS=1` (by tag, by game id, or by a line-shaped title when no other category tag is present) and reads
Gamma's second page when the first was all games. Every market carries a category from its event's tags (politics, crypto, business, tech,
culture, sports, other); the page has a topic selector next to the signal filters.

## The layout

Three columns on a wide screen: the list (eight markets a page, a pager; the search and the filters above), the market in the middle (prices,
the week's chart, the six figures, then tabs: Poly's read with Ask Poly, trades, holders, community, alerts), the side column (the latest eight
alerts, clickable; the day's top eight traders; the status and the budget line). Under 1240 px the side column drops below the two; under
1000 px everything stacks.
