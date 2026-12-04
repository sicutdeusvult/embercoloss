# ui.277 · The watch stops retrying a closed position; Ember's cut of a YOLO coin buys $ASH

## 1. `close failed: … 400 position_closed`, every 20 seconds

What the log showed: a 1000x position busted at the venue a moment before the stop-loss would have closed it, and the watch kept asking the venue to
close it on every pass (23 lines) until the next visit booked the bust. The venue's answer was always the same, `400 position_closed`.

Now the watch reads that answer (and the lookup's "not open on the venue") as what it is: the position is already closed. It marks the position once
(`closing`, `closedElsewhere`), writes one line ("the long is already closed at the venue (-68% at the mark): the next visit books it") and never asks
again. The next visit books the result from the money and the event log exactly as before, under the real label: a bust is `busted`, a hand-closed
loss is `loss`, never our `stop-loss`, because the venue did it, not us. When the event log has no row and nothing came back, the short finalizing wait
(three visits) still applies before a bust is booked. Nothing to configure.

## 2. 🪨 Ember's cut of a YOLO coin's fees buys $ASH for the holders

Every claim the keeper makes on a YOLO coin splits as always: the module share (80%) goes to the YOLO pot and trades against the House. The platform
share (20%), which went to the treasury pile, is now set aside for the coin instead and, on the lane's next visit:

1. becomes USDC (Jupiter, in the platform wallet; a USDC pair skips this),
2. buys $ASH on the ASH/USDC pool (`EMBER_ASH_POOL`, the treasury's own Meteora DAMM v2 pool from `npm run ash:pool`, so the pool's fee comes home
   too; at most 5% slippage; the ASH received is the wallet's balance delta, never the quote),
3. moves the ASH to the coin's YOLO wallet and stakes it there in one transaction (the platform pays the fee and the wallet's ASH account, the coin's
   wallet signs the ember-paper `Stake` and pays its stash's rent once, about 0.002 SOL, from its gas),
4. every hour reads the stash: the house's USDC dividends it is owed are claimed to the platform wallet from $0.50 (the coin's wallet signs the
   `ClaimDiv`, the platform pays the fee; the amount booked is the stash's own `claimed` counter delta), and paid to the holders in USDC from $5, like
   the YOLO wins in JupUSD.

Nothing is ever unstaked. The Furnace is untouched: ASH is still minted by its losses; this is a second source of demand for the same token.

Each leg is booked when it lands (`ash.potRaw` → `ash.usdcRaw` → `ash.unstakedRaw` → `ash.ash`; `ash.cashRaw` for dividends owed to the holders), so a
failed leg is simply the first thing the next visit retries, and nothing is bought twice. The wallet guard (`obligationsBreakdown`) counts every leg
(and, from this version, the YOLO JupUSD pot and the Paper Mill USDC pot, which it never counted) so the treasury sweep cannot take them.

### Env

- `YOLO_ASH` (default `1`): the leg runs when `EMBER_PAPER_PROGRAM_ID` is set (the program owns the ASH mint and the stashes) and `YOLO_ENABLED=1`.
  `YOLO_ASH=0` turns it off: the platform share goes back to the treasury pile.
- `YOLO_ASH_SHARE_BPS` (default `10000`): the slice of the platform share that buys ASH; the rest goes to the treasury pile as before.
- `YOLO_ASH_MIN_USD` (default `5`): the pot buys from this. `YOLO_ASH_CLAIM_MIN_USD` (default `0.5`): dividends are claimed from this.
- `EMBER_ASH_POOL` (default `xBDBXtU6mLE4eNGwhP5eqYepeTdrXxM1VePPLCyZ7GK`): the ASH/USDC pool; the lane refuses a pool that is not ASH/USDC.

### Check it

- `npm run yolo -- ash` prints the leg's switch, the program's ASH mint against the announced `4q91CdBuRb6k3WZ1jmGKfnbzshMpdkVLeeUqzmuRcJwy` (the
  lane stakes the program's; a difference means `EMBER_PAPER_PROGRAM_ID` points at another deploy), the pool, and per coin: set aside, on its way,
  bought, staked, the stash on chain with its pending and claimed dividends. `--quote 10` prices a $10 buy on the pool (reads only).
- The coin page's YOLO ticket: "$ASH staked for holders" (with what it cost and what is buying next), "$ASH dividends (USDC)" (paid, awaiting, pending
  at the house), the stash's and the mint's Solscan links, the history rows (🪨 bought and staked, 🪨 claimed, 💸 paid). The feed and the ledger carry
  the same rows; the How page's YOLO section explains it.
- The keeper log: `🪨 YOLO: 0.0123 SOL of Ember's cut set aside to buy $ASH for the holders` on a claim, `🪨 YOLO: 1,200 ASH staked in the coin's
  stash · <sig>` on a buy, `🎰 YOLO: ash: <reason>` when a leg fails (retried next visit).

### Files

`solana/yolo-mill.mjs` (the watch fix, `ASH`, the books, the legs in the tick, the fake), `solana/yolo-ash.mjs` (new: the pool swap, the transfer +
Stake, the stash read, the ClaimDiv), `solana/keeper.mjs` (the set-aside, the wallet guard), `scripts/yolo.mjs` (`ash`), `src/components/Yolo.tsx`,
`src/components/Feed.tsx`, `src/pages/HowPage.tsx`, `src/lib/api.ts`, `src/lib/zh.ts`, `solana/demo.mjs`.
