# ui.285 · POLY on a budget

The desk of ui.284 could brief 24 markets every 30 minutes with two web searches each: up to 48 briefs and 96 searches an hour, plus every
"Ask Poly". ui.285 cuts that by well over half without changing what the page shows, and puts a ceiling on the day.

## What changed in the spend

| Lever | ui.284 | ui.285 | Effect |
|---|---|---|---|
| Cadence per market | every 30 min | the hot top 12 every 60 min (`POLY_BRIEF_MINUTES`), the tail every 180 (`POLY_BRIEF_TAIL_MINUTES`, `POLY_BRIEF_TOP`) | ÷2 on the top, ÷6 on the tail |
| Unchanged market | re-briefed anyway | skipped: under a 2-point move since the last brief (`POLY_UNCHANGED_MOVE`) and no new whale, the brief stands and no call is made (`skipped` is counted) | most quiet hours cost nothing |
| Signal re-brief | a 5-point hour or any new whale, after 5 min | an 8-point hour (`POLY_SIGNAL_MOVE`) or a whale twice the line, at most hourly (`POLY_REBRIEF_MINUTES`) | fewer bursts |
| Briefs per refresh | 4 | 2 (`POLY_BRIEFS_PER_REFRESH`) | the ceiling per hour is 60, not 120 |
| Model | the main model for everything | routine re-briefs on `POLY_AGENT_MODEL_ROUTINE` (claude-haiku-5-5); first briefs, signals and the hot top on `POLY_AGENT_MODEL`; "Ask Poly" on the routine model | cheaper tokens on the bulk |
| Web search | 2 per brief, every brief | 1 per brief (`POLY_AGENT_SEARCHES`), only on a market with heat ≥ 60 (`POLY_SEARCH_HEAT`) or on a signal; a brief without the web keeps the last news found | searches down by 4× or more |
| Prompt | 8 trades, 6 comments, 900 output tokens | 5 trades, 4 comments, 700 output; asks 300 | smaller calls |
| Ceilings | none | `POLY_DAILY_BRIEFS` 240, `POLY_DAILY_SEARCHES` 120, `POLY_DAILY_ASKS` 200 per UTC day (0 = none); briefs pause with a reason on the page, questions refuse; the desk itself keeps running | a hard cap on the worst day |

The page's status line shows the day: briefs, searches, questions against their caps, tokens in and out, re-briefs skipped as unchanged.
`GET /api/solana/poly` carries it as `status.budget`.

## What it costs now, roughly

With the defaults and a normal day (a few markets moving, most not): about 14 first briefs after a restart, then 5 to 15 briefs an hour on the
main model and a handful on the routine model, 5 to 10 searches an hour when `POLY_AGENT_SEARCH=1`, and at most 240 / 120 / 200 a day whatever
happens. Searches are billed by Anthropic per search on top of tokens, so the search cap is the one that bounds the dollars.

To go lower still: `POLY_BRIEF_TOP=6`, `POLY_BRIEF_MINUTES=120`, `POLY_AGENT_SEARCH` unset (no news in the briefs; the rest is unchanged),
`POLY_WATCH=12`. To stop the agent and keep the desk: unset `POLY_AGENT_KEY`.

## Where

`solana/poly-agent.mjs`: `shouldBrief` (pure), `briefPlan` (pure), `budgetOf` / `budgetLeft` / `utcDay`, the scheduling in `refreshDesk`,
`briefMarket` with `model`, `search`, `carry`; `askPoly` on the routine model under the day's cap. `src/pages/PolyPage.tsx`: the budget line.
