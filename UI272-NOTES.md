# ui.272 · YOLO: the venue's real API, pinned from the app's own traffic

What the first capture (15 October 2026, 23:30 Rome) settled, what it left open, and what to do on Render. This replaces the activation
order in UI271-NOTES.md.

## Pinned (nothing to set)

- Host `https://yolo-api.jup.ag`. `GET /markets` (paused, minMargin, bankroll, debt, per-market longOi / shortOi / maxPositionOi /
  maxMarketOi / volumes), `GET /users/{wallet}` (queued, positions, claims), `GET /trades?limit=25&after=<seq>` (the global feed),
  `POST /transactions/build` with `{ action: "open", owner, market: "BTC", leverage: 1000, long: true, margin: "95043558",
  transactionVersion: 1 }` answering `{ buildToken, positionId, serializedTxBase64, txMetadata: { blockhash, lastValidBlockHeight } }`.
- Money is a 6-decimal integer string (JupUSD), prices a 12-decimal integer string (`entryPrice "82224291503270000"` is 82,224.29150327);
  the decoder checks the scale against the Pyth mark (or the market's band) every time, so a change in the API cannot slip through.
- The YOLO program `yoLovHV5eT4DNPMG2Bu1NLmq8nVygEAPrNT1Rx6vWFA`, the House co-signer `A2rCQdCqQB4wu72x9Q7iq1QugtdZmcyWsiSPfgfZzu2u`
  (the second signature slot of every open and close), the DOVES oracle `DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e` whose signed
  fill price rides inside the transaction (verified by the Ed25519 precompile), the BTC market account
  `BXQQo2VTJV2upjdA6qFMGBY3uMyTMnRmaZjPCB5ZVmr7`. SOL's and ETH's accounts are learned from our own first opens (or `YOLO_MARKET_SOL`,
  `YOLO_MARKET_ETH`); until then a row's market is read from where its entry price lands.
- The built transaction is a **transaction v1** (prefix 0x81: the message first, the signature slots after it). web3.js 1.99 reads it but
  cannot write it, so the lane signs it itself (ed25519 over the message bytes into the trader's slot) and leaves the co-signer's slot empty.
- Before signing, the lane reads the transaction back: our wallet is a signer, the YOLO program is called with exactly the margin, leverage
  and side we asked, no program outside YOLO / DOVES / Ed25519 / ComputeBudget / System / Token / ATA is touched. A transaction that says
  anything else is refused (`checkOpenTx`). `npm run yolo -- probe` prints this inspection for a build it never signs.

## Still open: the step after signing

The app signs with the wallet and then sends the signed bytes back to the service with the `buildToken`, so the House can add its signature
and submit. That request was not in the first capture. Two ways to get it, either is enough:

1. `node scripts/yolo-hunt.mjs` on Render (hunter v2: it follows the app's lazy chunks, prints the code around `buildToken` and
   `/transactions/`, and asks the API which `/transactions/*` paths exist). Paste `yolo-hunt.txt`.
2. DevTools → Network → open a $5 position: the request to `yolo-api.jup.ag` right after the wallet pop-up (path, body field names, answer).

Then set on Render:

- `YOLO_API_SEND=/transactions/<path>` and, if the body is not `{"buildToken": …, "serializedTxBase64": …}`,
  `YOLO_API_SEND_BODY='{"buildToken":"{token}","signedTransaction":"{tx}"}'` with the app's own field names (`{token}` and `{tx}` are filled in).
- If the answer to `/transactions/build` for a close spells the position differently from `positionId`, `YOLO_API_CLOSE_BODY` with
  `{owner}`, `{id}`, `{address}`, `{version}`; without it the lane tries `positionId`, `position` (the address), `positionAddress`, `id` in turn
  (a 400 costs nothing). The same for `YOLO_API_CLAIM_BODY`.
- If the app sends the signed bytes to the RPC itself (the co-signature already inside), `YOLO_API_FLOW=sign-then-rpc` instead.

Everything else has a default; `YOLO_API_FILE=/path/yolo-api.json` can carry the same keys as one JSON (plus `fields` for answer
spellings and `marketAccounts`).

## Then

1. `npm run yolo -- probe`: the math, Pyth, JupUSD's mint, the platform wallet, `/markets`, `/users/<rehearsal wallet>`, the feed, and a built
   open for the rehearsal wallet, inspected and thrown away. The last line says whether the send step is pinned.
2. `npm run yolo -- rehearse --usd 6`: real money, the platform wallet's: JupUSD to the rehearsal wallet, SOL for fees, a $5 long at 500x,
   the position read back, the close, the position gone and the payout in the wallet, the money back. Good for 7 days.
3. `YOLO_ENABLED=1`, redeploy.

`npm run yolo -- get /markets`, `npm run yolo -- get /users/<wallet>`, `npm run yolo -- post /transactions/build '{"action":"bogus"}'` read
anything raw (nothing there signs).

## How a round is booked now

The lane does not need a history row. It knows what the coin's wallet should hold after its own moves (funding in, collateral out,
sweeps out), so when a position is gone from `/users/{wallet}` the wallet's growth since the last visit is the House's payout: collateral
back plus profit (a win), less than the collateral (a loss), nothing (a bust); the venue's `queued` number says what was queued instead
of paid, and a fall of that number with the wallet growing by it is the House paying the queue. Two positions closed in the same window
share one payout by what each would pay at the mark now (a busted one takes nothing). An open the service accepted but that never
landed shows as the collateral coming back with no position ever seen: `open-failed`, no round counted. A trade row from the feed, when
the venue lists one for the wallet, is used first because it is exact. A sweep to the platform wallet is booked the moment it lands;
a payout that then fails is retried from there on the next visit, never swept twice.

The capacity of a side comes from `/markets` (`maxMarketOi` less that side's open interest): a side with no room is not even asked.
