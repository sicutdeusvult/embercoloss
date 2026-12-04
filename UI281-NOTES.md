# ui.281 · Module statistics (/stats)

A page that is not a tab: `/stats` (and `/stats/modules`). What every module has done since its first coin, all-time, never a 24h window. One
block per module, the Paper Mill first; the next modules add a block each in `solana/module-stats.mjs` (`MODULE_STATS` lists them in page order)
and a section in `src/pages/ModuleStatsPage.tsx`.

## The Paper Mill block

- Venue side (the coins' Papertrade accounts): fees sent (landed + waiting in the pots + bridging), notional traded (the position size at open,
  margin × leverage), positions opened and riding, rounds closed (wins, losses, liquidations, the rates), the net result, the balance now,
  $PAPER minted / staked / waiting, dividends claimed on the venue and brought home, what reached the holders (USDC; distinct wallets and
  payments from the per-wallet ledger sums).
- Curve side (Ember): holders of the coins, the coins' own volume and fees (the market rows' all-time figures; a retired coin from its retire
  record and the totals ledger), trades and the wallets that traded (the trade index, a floor).
- A row per coin, sorted by notional: the Papertrade name and explorer link, fees bridged, notional, opens, rounds W/L/busted, $PAPER, dividends,
  holders, curve volume, the last tick.

## The counters

Three new all-time fields on the `${pool}#paper` state: `opens`, `volumeUsd` (notional), `busts`; `countersAt` is when they were read back from
the tape. Written in `openOne` (success), taken back on `open-lost`, and `busts++` on a liquidated booking. A coin that traded before this build
is seeded on its first tick by `seedPaperCounters(s, tape)` from its own ledger rows of kind `paper` (`payoutsForPool(pool, { limit: Infinity,
kinds: ['paper'] })`, live file + archives): every `long $X at Nx` / `short $X at Nx` line is an open, `hedged $X × 2 at Nx` two; the floor is
rounds + positions riding; the history buffer is the busts' floor. The stats page seeds in memory for a coin the keeper has not visited yet.

## Where

- `solana/module-stats.mjs`: `paperTotals(coins, { now, walletsPaid, payments })` (pure), `computeModuleStats()` (memoised 60 s,
  `_resetModuleStats`), `MODULE_STATS`.
- `solana/paper-mill.mjs`: `EMPTY` fields, `seedPaperCounters`, `paperViewOf`, the counter sites, the smoke's isolated tape.
- `solana/ledger.mjs`: `walletKindRollup(kind)`, `_resetLedgerCache`.
- `server.mjs`: `GET /api/solana/stats/modules` (live and demo). `solana/demo.mjs`: `moduleStats()`, the PULP coin, `paperStats` overrides.
- Frontend: `src/pages/ModuleStatsPage.tsx`, the routes in `App.tsx` (no Shell entry), `api.moduleStats()` and the types, the Developers row,
  `.mstats-*` styles, zh entries.

## Running it

Nothing to run on Render: deploy the build. The keeper seeds each coin's counters on its first tick; until then the page seeds them itself.
`curl https://embercurve.fun/api/solana/stats/modules | jq .paper` prints the block.
