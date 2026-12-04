# ui.273 · YOLO: the last unknown, read from the app's own code

The hunter v2 (16 October 2026, 00:40 Rome) brought back the venue's client code and the API's answers. Nothing is guessed any more.
Nothing to set on Render for the API; one optional key for the marks.

## What the hunt settled

- **The step after signing**: `POST /transactions/execute { serializedTxBase64, buildToken }`. The House co-signs and submits, and
  answers `{ txid, status: Processing | Completed | Failed, error?: execution_failed | execution_window_elapsed }`. `txid` is the
  trader's own signature (the app refuses a mismatch; so does the lane). `GET /requests/{txid}` follows a Processing request; when
  the window elapsed the lane asks the RPC (`confirmSig`) before giving up. These are the defaults now (`YOLO_API_SEND`,
  `YOLO_API_SEND_BODY`, `YOLO_API_REQUEST`, `YOLO_EXECUTE_WAIT_MS` 45000 override them).
- **The close**: `{ action: "close", owner, market: "SOL", position: <the position account>, transactionVersion }`. The lane keeps the
  account from `/users`; when it only has the id it looks the account up first.
- **No claim action**: the service's schema has `open` and `close` only. Queued payouts are the House's to pay, oldest sequence first;
  `/users/{wallet}.claims` lists them (`address, sequence, owner, remainingBalance, positionId`) and the lane books each payment the
  moment the wallet grows by it.
- **The wallet's event log**: `GET /history/{wallet}?limit=` answers `[{ signature, event_index, slot, data: { id, kind, owner, price,
  amount, isLong, margin, market, queued, notional, executedAt } }]`, kind 0 open, 1 close, 2 liquidation, `amount` what was paid
  (0 on a liquidation), `queued` what was owed instead. This is the exact history the lane uses first; the balance remains the fallback.
  `GET /history/{wallet}/positions?limit=` is the app's closed-positions view, `GET /leaderboard?sort=&window=&limit=&owner=` the board.
- **The feed**: `GET /trades?limit=&after=` answers `{ cursor, trades: [{ id: "<signature>:<index>", signature, kind, market, owner,
  side, margin, notional, leverage, price, executedAt, amount, queued, heldFor }] }`. `price` is the DOVES fill, 12 decimals.
- The SOL market account `Ew8sRjpuBttpmhSUeaAn4dLAegWnz55AuafVcGuojCPS` (BTC `BXQQ…` was known; ETH has had no trade yet).
- The service builds transaction version 0 or 1 (the app asks 1 when the wallet can sign it); leverage up to 2,500 in the schema, 1,000 in
  the app. The build refuses `margin_too_small` under $5 and `insufficient_balance` for an unfunded wallet, which is what the probe saw
  for the empty rehearsal wallet: expected, the rehearsal funds it first.

## The marks: Hermes needs a key now

`hermes.pyth.network` answers 401 since Pyth's Core upgrade (August 2026): the public endpoint needs an API key as a Bearer token and
the host moved to `pyth.dourolabs.app/hermes`. The lane, the watch and the coin page no longer depend on it:

1. `PYTH_API_KEY` set (a key from pythdata.app, free trial): Pyth first, over the new host (`YOLO_HERMES` overrides the host).
2. Otherwise Jupiter's perps API, `GET https://perps-api.jup.ag/v1/market-stats?mint=` per market (the same oracle family as the
   venue's DOVES fills; no key). `YOLO_PERPS_API` overrides the base.
3. Otherwise Pyth's on-chain price accounts through our RPC (the Furnace's reader; stale or wide feeds stay out).
4. Otherwise the venue's own last fill per market from the feed.

The coin page reads `GET /api/solana/yolo/marks` (`{ at, source, marks: { SOL, BTC, ETH } }`, one upstream read per 2 s for all
viewers) every 2 s and says which source drew the chart. The browser never calls Hermes.

## On Render now

1. Deploy ui.273.
2. `npm run yolo -- probe`: everything should be green (the marks line names the source; the build line says the rehearsal wallet is
   unfunded, which is expected).
3. `npm run yolo -- rehearse --usd 6`: the platform wallet funds the rehearsal wallet with 6 JupUSD and 0.02 SOL, a $5 long at 500x,
   the position read back, the close through execute, the position gone and the payout in the wallet, the money back. The pass is
   good for 7 days.
4. `YOLO_ENABLED=1`, redeploy. The studio row opens.

The platform wallet holds 0 JupUSD at the time of writing: the rehearsal needs about 6 JupUSD there (a Jupiter swap from USDC, or send
JupUSD to `GZjYfGyUNQfDChcQ66Gc3ZMcQqPEisyRYe1nPyQhP9bp`). A coin's pot is swapped to JupUSD by the keeper, so no JupUSD is needed for
coins beyond the rehearsal.
