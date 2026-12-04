# ui.282 · The toll scan on an RPC that disables getProgramAccounts

What the log showed (COMPUTE, a Tollgate coin on T-OpenAI):

    COMPUTE · toll: failed to get accounts owned by program TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: Method disabled
    COMPUTE · tollgate: burned · burned 10329026.158399 COMPUTE

`TokenzQd…` is not the coin: it is the Token-2022 program, the owner of every COMPUTE token account. The toll (the 2% withheld inside the
receiving token account on every transfer) is collected by listing every token account of the mint, which `withheldAccounts` did with one
`getProgramAccounts(Token-2022, mint filter)` on the primary RPC. That RPC answers "Method disabled" to token-program scans (the public RPC and
most shared plans do), so the toll round failed every 15 minutes while the module's pool-fee twin (the creator share of the trading fee, in
TOPENAI, bought into COMPUTE and burned) kept working: that is the burn in the log. The toll stayed withheld in the accounts; nothing was
lost, nothing was collected.

## The fix

`tokenAccountsOfMint(conn, mint)` in `solana/toll.mjs` lists the accounts by whichever source answers, in this order:

1. Helius DAS `getTokenAccounts` by mint (exact, paginated, `showZeroBalance: true` because a sold-out account still holds its withheld toll),
   then the raw bytes with `getMultipleAccountsInfo`, 100 at a time. Used when the pool has a Helius URL (the `das` role, set automatically).
2. `getProgramAccounts` on every endpoint of the pool, not only the primary.
3. `getTokenLargestAccounts`: the 20 biggest accounts (the pool vaults and the top holders, where most of the toll sits), flagged `partial`;
   the round logs once that it is harvesting the 20 largest only and that a Helius URL in `SOLANA_RPC_URLS` fixes it.

`withheldAccounts` / `tollDue` carry `source` and `partial`; the dry run (`npm run coin:kick -- COMPUTE --dry`) names the source.

## On Render

Nothing to run: deploy. If the pool already has a Helius URL (holder rounds use it for DAS), the next toll round collects everything withheld
since launch. If it does not, add one to `SOLANA_RPC_URLS` (any plan: DAS `getTokenAccounts` is on the free tier) and the round after the
restart does; until then it harvests the 20 largest accounts every round.
