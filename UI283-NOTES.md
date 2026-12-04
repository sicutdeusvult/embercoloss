# ui.283 · The collaboration guide (/partners)

An unlisted page for the people Ember works with: partners, indexers, the issuers of the assets Ember launches on (Tessera first). It answers
the questions an issuer asks before it can attribute and categorise Ember's activity on its asset, and it does so from the running server:
`GET /api/solana/partners` is the page's only source, so an address or a number on the page is the one in the code at that moment.

Routes: `/partners` and `/collab` (no nav entry; `robots.txt` disallows both and `/stats`; the page adds a `noindex` meta). English only.

## What it answers

1. **Identification**: the DBC program, the partner / fee-claimer wallet on every config, the launch signer that co-signs every create-pool
   transaction with a Memo `ember-launchpad:<SYMBOL>`, the config policy (one config per parameter set, created platform-paid the first time
   a set is used; new ones appear with new sets), the pool authorities. A lookup answers "was this launched on Ember?" for a mint, a DBC pool,
   a DBC config, a DAMM v2 pool or a symbol (`GET /api/solana/lookup?q=`, 404 when it is not).
2. **Wallets that are not traders**: the platform wallet and its roles (partner, fee claimer, keeper, locked-LP holder, toll authority,
   migration crank, treasury), the launch signer, the per-coin derived wallets (YOLO, Conviction: Solana; Paper Mill: HyperEVM), the creator;
   what internal volume is (swaps signed by the platform wallet: buybacks, Deep Pool zaps, quote-to-SOL for SOL payouts) and that Ember runs
   no market maker.
3. **Fees**: the tax options, collected in the pair token (`collectFeeMode QuoteToken`, `creatorTradingFeePercentage 0`), the split
   (Meteora 20 on chain; of the 80 Ember claims, the module side 40 / 60 / 95 by module family), the anti-sniper options (flat by default,
   Launch Shield exponential scheduler, volatility fee, Gravity on DAMM v2), the toll as a separate Token-2022 transfer fee, the 10% migration
   fee to the partner, the DAMM v2 fee carried over (Compounding mode with 0 bps for fee-charging pairs, still collected in the quote).
4. **Graduation**: the cap options in USD converted to the quote at launch (`migrationMarketCap`), DAMM v2, the derived pool address, the
   permissionless crank (Meteora's, then the keeper after two minutes), the LP permanently locked and held by the platform, not burned.
5. **Routing**: SOL or USDC → pair token (Jupiter exact-out) → curve buy in one versioned transaction; sells return the pair token.
6. **Pair tokens**: the Tessera rows live from the registry (mint, program, transfer fee and authority, badge, open, config-per-module), the
   PreStocks rows, the rule for fee-charging quotes (create_config2 + Meteora badge, DBC 0.2.2), token metadata (Metaplex for SPL coins,
   the Token-2022 metadata extension for toll / guard / hooks coins, the URI through Ember's upload, immutable authorities).
7. **Data access**: the endpoints a partner needs, with a curl example.
8. **Configs by module**: every config key with its pair, tax, pools and the modules launched on it. **On a Tessera pair the config is now
   keyed by module** (`configKeyFor` takes `mode`; `configKeyedByModule(quoteMint)`; `SOLANA_CONFIG_PER_MODULE=1` does it on every pair):
   one config per module and parameter set, a one-off 0.01 SOL rent each, so an indexer categorises Tessera activity by config key alone.
   The remembered config carries `mode`. Elsewhere the module comes from the launches API.
9. **Analytics for issuers**: new-to-Tessera wallets = the recipients of Ember's payouts in the share (`/api/solana/partners/recipients?ticker=`,
   from the per-wallet ledger: amount, USD at payout time, payments, coins, first and last date) plus the sellers on the pair (the trades
   endpoint); organic vs internal volume (exclude the platform wallet); per-coin mint indexing for holder drop-off.
10. **Every module**: the 42 modules in eight families with cadence, floor, pairs, token program, state and the full description on click.
11. **Launching**: the studio and the API (`POST /api/solana/launch` prepare / submit), the steps, the cost.
12. **Lookup**.

## Endpoints added

- `GET /api/solana/partners`: the facts (`solana/partners.mjs` `partnerFacts()`; memoised a minute).
- `GET /api/solana/launches?quote=&mode=&family=&config=&creator=&since=&graduated=&limit=`: every launch as lean JSON rows (mint, pool, config,
  dammPool, creator, createdAt, graduated, graduatedAt, mode, family, quote, feeBps, graduateUsd, tokenProgram, tollBps, live, page, image),
  newest first; `quote` takes a mint or a ticker. It replaces the undocumented market-row list that lived at the same path.
- `GET /api/solana/lookup?q=`.
- `GET /api/solana/partners/recipients?ticker=&limit=` (`ledger.walletsPaidIn`, memoised 10 min per ticker).

All four are on the Developers page. Demo variants run the same reducers over the demo coins.

## On Render

Deploy; nothing to run. The first launch on a Tessera pair after the deploy creates that module's config (the old shared Tessera config
stays valid for the coins already on it). Send Tessera `https://embercurve.fun/partners`.
