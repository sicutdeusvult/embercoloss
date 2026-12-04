# ui.292 · FURNACE MODE

The Furnace stops being a page and becomes a building. Click the Furnace station anywhere on the launchpad and the lights go down, a heat
line sweeps the screen, the wordmark flares, and the terminal is underneath: its own rail (Trade · Portfolio · House · ASH · Leaderboard ·
Stats), a ticker of the last closes, the table (deposit / withdraw), the wallet, and a door back to Ember (⏻). `/furnace` is Furnace mode;
the previous venue page still answers at `/furnace/classic`.

## What is new on the site

- **Trade.** Eight market tiles with their logos and 24h change; the market header with the live mark (flashes on every tick), 24h volume,
  long / short open interest, the oracle band; a chart that follows the price (Tick = the live Pyth line with the mark riding the right
  edge; 1m / 5m / 15m / 1h / 4h / 1D candles folded from the same stream) with your entry, bust and take-profit lines kept in view; the
  ticket on the right (account equity, available, margin in use, open PnL; Long / Short; margin with ½× / 2× / Max and the cap; the leverage
  dial: a log slider from ×1 safe to wild ×1000 with a typed input, or the three classic tiers on edition 7; order value, bust price, what a
  win pays through the haircut, what a bust pays in ASH; the one button); and under the chart: Positions (live PnL, bust distance, Close),
  History (every close of yours with entry → exit, held, result), Leaderboard (the day's best closes), Status (how each market opens and
  closes, the loop, the program).
- **Portfolio.** Open PnL / notional / margin; the ASH side (wallet, staked, claimed, claimable); equity, available, historical PnL, PnL +
  rewards, volume, trades and win rate, busts, ASH earned, deposited · withdrawn; the realised-PnL curve; tabs for open positions, trade
  history, deposits / withdrawals, staking.
- **House.** Pool, reserve, high-water, pot and next rain as hero tiles; the pool and the high-water over seven days; reserve and pot; wins
  paid, losses taken, fees to the pot, the vault's USDC; every rule the program enforces in words; the oracle per market; the loop's vitals;
  every position riding against the house; the Furnace coins.
- **ASH.** Claimable rewards and Claim USDC; staked and wallet balances; stake and unstake (with the exit burn on the button); rewards
  claimed, your share, total staker rewards, exit burn, next rain; supply, staked supply, stake ratio, the token, the Meteora market; the
  staking revenue chart (USDC rained per hour, seven days); the ASH reward curve (the live tier's ladder by high-water with the current
  point); total supply vs staked; the ASH tape; the holders with their owed rain.
- **Leaderboard.** Positions and Accounts over 24h / 7d / 30d / all, ranked by PnL, by percent or by biggest busts (accounts by PnL, volume,
  ASH), a wallet search, and your own rank.
- **Stats.** Volume, liquidation volume, trades, users, rewards, TVL; open interest by market, total volume, total trader PnL, TVL, total
  staking rewards, total users, over 1h / 1d / 7d / 30d / all; a per-market table with win rate, busts, trader PnL and the house edge.
- **Mobile.** Everything stacks (chart, ticket, tabs); the rail wraps; the market strip scrolls. Chinese for every string.

## What is new on the server

- **Marks** (`solana/paper-markets.mjs`): the eight-market catalogue (feed ids pinned to the program in the tests), Pyth Hermes with
  `PYTH_API_KEY` as one server-sent stream (polling when the stream drops, the on-chain push feeds without a key), fanned out to every
  open page on `/api/solana/paper/stream` (`/paper/marks` is the polling twin). Every mark folds into minute candles (seven days) and hour
  candles (half a year), persisted in `.data/paper-candles.json`; `/paper/candles?market=&res=` serves ticks or bars, backfilling older
  bars once from Pyth Benchmarks or Binance.
- **The oracle, just in time** (`solana/paper-oracle.mjs`): with program edition 8, every open and close is prepared with an ephemeral
  Pyth price account; when the signed trade arrives, the server posts the freshest Hermes update into it through the upgraded receiver
  (`post_update_atomic`, five signatures, platform-paid) and relays the trade right behind, retrying once if the program called the price
  stale, then reclaims the rent. That is what lets ZEC / JUP / MET / NEAR / XMR (nobody pushes them on Solana) open inside the 5-second
  window, and what keeps BTC / ETH / SOL alive the day the legacy pushers stop. When a push account is young enough nothing is posted.
- **The tape** (`solana/paper-index.mjs`): the program's transactions read back off the chain in both directions (the live tape forward,
  the backfill in pages), decoded from their own bytes and log lines, every close re-settled with the program's arithmetic (pinned to the
  Rust in the tests), persisted in `.data/paper-index.json`. From it: per-wallet books, hourly buckets, the leaderboards, the tape.
- **The live loop** (`solana/paper-live.mjs`, every 10 s beside the keeper, `PAPER_LIVE=0` turns it off): marks, cranks (with a posted
  price when needed), the hourly epoch, a snapshot of every on-chain counter each minute (a minute ring for two days, quarter hours for
  ninety, hours forever, `.data/paper-snaps.json`), the index tail, an hourly sweep of orphaned price accounts. The keeper's five-minute
  lane steps aside for cranks and epochs while the loop runs and keeps the pool fees and the books' dividends.
- Routes: `/api/solana/paper` (now with the catalogue, edition, cap, oracle state), `/paper/markets`, `/paper/marks`, `/paper/stream`,
  `/paper/candles`, `/paper/stats`, `/paper/leaderboard`, `/paper/me`, `/paper/tape`, `/paper/house`, `/paper/live`. The demo server
  answers all of them off a seeded two-week history through the same derivations, so every page can be seen without a chain.

## The program: upgrade eight (`programs/ember-paper`)

Five more markets (ZEC 3, JUP 4, MET 5, NEAR 6, XMR 7), the upgraded Pyth Core receiver and push oracle accepted as price-account owners
next to the legacy pair, a five-signature floor on partially verified updates, any whole leverage from 1x to 1000x, raw units in the close
log. No layout, params or migration. 18 cargo tests. Deploy from WSL exactly as before (DEPLOY.md § 8), then set `EMBER_PAPER_V=8` on
Render: until then the site runs edition 7 (BTC / ETH / SOL, three tiers) and shows the five new tiles as "lights with upgrade 8".

## Operator notes

- Env: `EMBER_PAPER_V` (7 default, 8 after the deploy) · `PYTH_API_KEY` (your Pyth key; Hermes needs it since 26 Aug 2026; the host is
  `pyth.dourolabs.app/hermes`) · `PAPER_LIVE` / `PAPER_LIVE_MS` · `PAPER_HERMES` · `PAPER_MARK_POLL_MS` · `PAPER_INDEX_BATCH` ·
  `PAPER_SSE_MAX`. Nothing else changes. No new secret is printed anywhere.
- The first boot backfills the tape (sixty transactions a minute) and the candle stores; the Stats page says "tape still backfilling"
  until the program's first transaction is reached.
- `?as=<wallet>` on any Furnace page views that seat read-only (support, screenshots); acting still needs the wallet.
- New dependencies: `@pythnetwork/pyth-solana-receiver` 0.16.0 and `@pythnetwork/price-service-sdk` 1.9.0 (the receiver IDL and the
  update parser; the SDK's own transaction builder is not used, so its optional Jito dependency never loads).

Gate: 437 checks, 18 cargo tests, i18n OK, build OK. Screenshots of every page (desktop and phone) and the switch mid-flight are in the
delivery.
