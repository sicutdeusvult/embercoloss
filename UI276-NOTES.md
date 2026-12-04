# ui.276 · Listed tokens: operator notes

Tokens that were not launched on Ember but belong on Markets and Discover. Nothing to configure; one page to know.

## The desk

`/admin/listings`, with an admin wallet connected (the same `SOLANA_ADMIN_WALLETS` list as every admin page).

1. Paste the mint, press **Fetch**. The server reads the mint on chain (decimals, supply, token program), Jupiter's token directory
   (name, symbol, logo, website, X, holders, market cap, FDV, price, liquidity, 24 h volume and change, the verified flag, the audit:
   mint and freeze authorities, top-10 concentration) and DexScreener (the deepest pair: its address, the DEX, the quote, the chart's
   home, Telegram and Discord when the pair page lists them). What it found pre-fills the form and shows above it, with a warning when
   a mint or freeze authority is still on.
2. Change anything: name, symbol, decimals, logo (a URL or an upload through the same Pinata route as coin images), description, the
   four links, the display pair (USDC or SOL: the token the swap panel offers first), featured (pinned to the top of the lists), hidden.
3. Pick the **badge**: Listed, Partner, Ecosystem, Backed, Community, Launchpad, or a custom text up to 14 characters, in one of five
   colours. It sits where every coin shows its fee module, on every card, list row, the Galaxy, the Curated page and the token page.
4. **List it**: a signed admin op (`listing-set`). The token is on Markets and Discover the moment the save returns, with the page
   `/t/<mint>`.

The list below the form shows every listing with its live numbers; Edit loads it back into the form, Hide keeps it without showing it,
Remove takes it off (nothing on chain changes), Refresh the numbers now runs the refresh at once.

## What the site does with a listing

- A market row shaped like every coin: `engine: "external"`, `mode: "listed"`, graduated, no fee, the badge in `listed`. Cards show the
  market cap, the 24 h change, volume, holders, and "Listed · trades on <DEX> via Jupiter" where a coin shows its curve. The Markets
  "Fee module" filter has a "Listed" entry.
- Its page: the head with the badge, the verified tag and the launchpad when the directory names one, the CA and links; price, market
  cap and FDV, volume, liquidity, holders; the pair's chart embedded from DexScreener; the chain's 20 largest accounts; an About card
  with the pair, the decimals and program, the supply, who listed it and when, where the numbers come from; a Listed card with the
  authorities and the top-10 concentration. The swap panel is the usual one: a buy or a sell is a Jupiter swap (`/buy`, `/swap`,
  `/swap/quote` accept the listing's id), no Ember fee, the pool's own fee inside the quote.
- The numbers refresh every minute on the server (`LISTINGS_REFRESH_MS`), one Jupiter call and one DexScreener call per listing, a
  quarter second apart; a failed refresh keeps the last numbers and logs once.
- Ember runs nothing for a listing: no keeper lane, no rounds, no custody, no Council. It is a page and a swap.

## Files and env

- The store: `.data/solana-listings.json` next to the launches file (`SOLANA_LISTINGS_FILE` overrides). Back it up with the rest of
  `.data`.
- `LISTINGS_REFRESH_MS` (60000): the refresh interval.
- The code: `solana/listings.mjs` (store, fetchers, rows), `mintInfoOf` and `largestHolders` in `solana/dbc.mjs`, the routes and ops
  in `server.mjs`, `src/pages/ListedToken.tsx`, `src/pages/AdminListingsPage.tsx`.

## Checking a listing from a shell

- `curl -s https://<host>/api/solana/market/<mint> | jq .market.listed`: the badge, the pair, the numbers and when they were read.
- The admin desk's "Refresh the numbers now" forces a refresh; the server log says `[listings] …` when a source does not answer.
