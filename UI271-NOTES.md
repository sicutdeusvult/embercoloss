# ui.271 · YOLO: operator notes

> ui.272 (the morning after) pinned the real API from the app's traffic: the activation order below is superseded by UI272-NOTES.md.

The module is built and gated. Launches do not see it until two things are true: `YOLO_ENABLED=1` in the environment and a live rehearsal
that passed in the last 7 days (`npm run yolo -- rehearse`). Until then the studio shows the YOLO row as "soon" and `prepareLaunch` refuses
the mode. Nothing else in this build changes how the other modules run.

## What is known and what is not

Jupiter has published the rules of the venue (jup.ag/yolo, the docs you pasted) but no API. What is pinned from the docs and verified:

- The House math. `solana/yolo-venue.mjs` reproduces the docs' profit table to the cent (`DOC_EXAMPLES`, checked by `selfCheck` in the
  suite and by `npm run yolo -- probe`), the bust prices (105.7477 / 105.9594 from your screenshot at 1000x on 105.8535), the deadband,
  the 2% fee and the 1e-6 floor.
- The marks. The chart and the watch read Pyth's Hermes (`https://hermes.pyth.network`, ids for SOL, BTC and ETH in `YOLO.markets`).
  The coin page streams it from the browser; the keeper polls it. `YOLO_HERMES` moves the host.
- JupUSD. `JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD`; the program (Token or Token-2022) and the decimals are read from the chain
  once (`jupUsdMint`), 6 decimals is only the fallback.

What is not known: the trade service. Every open and close is co-signed by Jupiter's service, so the module has to ask it for the
transaction, sign with the coin's wallet and send. The host, the paths, the request and response spellings live in one place,
`YOLO.api` in `solana/yolo-venue.mjs`, and every value there is a guess until the hunt says otherwise. That is the one thing between this
build and a live coin.

## Activation, in order

1. Run the hunt on Render, in the project folder: `node scripts/yolo-hunt.mjs`. It fetches jup.ag/yolo and its bundles (Render can reach
   them; this workspace cannot) and writes `yolo-hunt.txt` plus `yolo-chunk-0..5.js`. Paste `yolo-hunt.txt` here or attach it with the
   chunks. I pin the API from it: base host, paths, body and answer spellings (`fields`), the flow (`sign-then-rpc` when the service returns
   a co-signed transaction we send ourselves, `sign-then-api` when it wants the signed bytes back), the program id, any auth header.
2. Set the result as env (`YOLO_API_BASE`, `YOLO_API_MARKETS`, `YOLO_API_HOUSE`, `YOLO_API_POSITIONS`, `YOLO_API_HISTORY`, `YOLO_API_OPEN`,
   `YOLO_API_CLOSE`, `YOLO_API_SEND`, `YOLO_API_FLOW`, `YOLO_API_KEY`, `YOLO_PROGRAM`) or as one JSON file merged over `YOLO.api`
   (`YOLO_API_FILE=/path/yolo-api.json`). Paths take `{wallet}`. A spelling change in the answers (how a position row names its market,
   entry, size, leverage, side, id) goes in `fields` of that file; a body shape I pin in code after the hunt.
3. `npm run yolo -- probe` (reads only, no money moves): the math against the docs, Pyth's marks, JupUSD's mint, the platform's JupUSD and SOL
   balances, the rehearsal wallet, and every API path with the host that answered and what it said. `npm run yolo -- get <path>` is one raw
   GET when a path needs a look.
4. `npm run yolo -- rehearse --usd 6`: real money, the platform wallet's. JupUSD 6 to the rehearsal wallet (derived like a coin's, pool
   `rehearsal`), SOL for fees, the smallest long at 500x, the position read back, the close, the history row, the money back to the
   platform. A pass is recorded in `.data/yolo-rehearsal.json` (`YOLO_REHEARSAL_FILE`) and is good for 7 days (`YOLO_REHEARSAL_MAX_AGE_DAYS`).
5. `YOLO_ENABLED=1`, redeploy. The studio row opens, `GET /api/solana/economics` reports `yolo.ready: true`.

Until step 1 lands, `npm run yolo -- smoke` is the whole lane against the fake venue with the real House math (no keys, no network): fund,
open, take-profit, queued profit paid later, dividends, bust, +400% win, stop-loss, ledger adds up. The suite runs it too.

## The coin's wallet

One Solana keypair per coin, derived from the platform key and the pool address (HMAC-SHA512, tag `ember-yolo:`), the way the Conviction
and Paper Mill wallets are. Nothing new is stored; the platform key recovers every coin's wallet.

- `npm run yolo -- keys <coin>` prints the address and the Solscan link; `--reveal` adds the private key (base58 and the JSON array that
  `solana-keygen` and Phantom accept). Private shell only; the key controls the coin's bank. `keys --all` lists every YOLO coin.
- The coin page shows the wallet to everyone: the address with Solscan, jup.ag/yolo and leaderboard links, the bank, the JupUSD paid
  to holders, every round with its result. Anyone can check the wallet's trades on jup.ag/yolo and the payouts on Solscan.
- The wallet holds JupUSD (the bank) and a little SOL (fees, the payout queue's claim rent). `ensureGas` tops it up from the platform
  wallet under `YOLO_GAS_FLOOR_SOL` (0.01) by `YOLO_GAS_TOPUP_SOL` (0.02).

## How a coin runs

- The creator side of the tax is swapped to JupUSD on Jupiter in `routeShare` (`mode === 'yolo'`) and credited to the coin's pot
  (`creditPot`); the keeper's hourly lane (`yoloTick`) moves the pot to the coin's wallet from `YOLO_FUND_MIN_USD` (5).
- A round: by the coin's stance (coin flip: long, then short, then long; momentum: the last hour's direction on Pyth; hedge: both sides)
  on its market at its leverage with a quarter, half or all of the bank, at least $5 a side. The venue fills at the DOVES oracle.
- The watch lane (`yoloWatch`, every `YOLO_WATCH_SEC` = 20 s) reads Pyth once for every coin with a round open and closes at the
  take-profit (raw PnL in percent of collateral, before the House's adjustment: 0 hold, 50, 100 default, 200, 400) or the stop (0 ride to the
  bust, or 50). `npm run yolo -- set <coin> --tp 200` / `--stop 50` overrides a coin at once; `YOLO_TAKE_PROFIT_PCT` / `YOLO_STOP_PCT`
  set the default for coins launched before the dials.
- The next visit books the close from the venue's history: a win is the House's adjusted payout minus the 2% fee, in JupUSD; a bust or a
  loss stays with the House. A profit the House could not cover at the close is queued at the venue and booked when it is paid
  (the lane checks the wallet's claimable rows every visit; a claim needs the SOL for its account rent).
- Wins: `payout` pays the holders in JupUSD every hour from `YOLO_PAY_MIN_USD` (5), pro rata by balance, the usual exclusions
  (`payHoldersToken` in modes.mjs, kind `yolo` in the payout ledger); `compound` leaves the win in the bank.
- A bust inside the hour reopens at once (`YOLO_REPLAY`, default on; `YOLO_REPLAY_MIN` 5 when the venue refuses a side for capacity).
  `YOLO_INTERVAL_MIN` (60, minimum 5) is the round length.
- Pairs: SOL, USDC or JupUSD quote (`yoloPairRule`); the swap to JupUSD is a no-op on a JupUSD pair.

## Checking a coin

- `npm run yolo -- status <coin>`: the lane's view (bank, open position with entry, bust, mark, raw and adjusted PnL, queued profit, paid
  to holders, the last rounds). `status` alone lists every YOLO coin.
- `npm run yolo -- kick <coin> --dry` prints what the hourly visit would do without doing it; without `--dry` it runs the visit now.
- `npm run yolo -- watch --dry` is one pass of the take-profit / stop watch.
- The coin page ticket (`src/components/Yolo.tsx`): the market from Pyth's stream with the position's entry, the bust band, the target and
  stop lines, the pulsing mark, the tiles (collateral, raw PnL, if closed now by the House's formula, distance to the bust, held), the
  wallet panel, the rounds.

## Risks to keep in mind

- 1,000x busts at a 0.1% move; most rounds end at the bust. The module is a lottery on the coin's fees, by design (the studio says so).
- The House's bankroll decides whether a win is paid now or queued; a queue has no deadline. The ticket shows "queued" until it lands.
- The co-signing service can refuse (capacity per side, a paused market, the position cap). A refusal is a note on the ticket and in
  the action; the other side of a hedge still opens.
- The venue is experimental (Jupiter Labs); if it changes its rules the math in `yolo-venue.mjs` has to follow. `selfCheck` catches a
  drift from the docs' table only when the table changes too, so keep the docs page in view.
