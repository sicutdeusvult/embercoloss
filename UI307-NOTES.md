# UI 1.37.0-ui.307: stock pairs on Fuse, the pump.fun mark on every card

## Run it (PowerShell, from the checkout)

```powershell
cd C:\Users\akanb\desktop\ember
Expand-Archive -Force .\emberGG-ui.307.zip -DestinationPath .
npm install
npm run fuse:smoke      # 18 steps, about four seconds: SOL coins and a coin paired with a tokenized stock, against the fake chain
npm run check           # the whole gate
```

`npm run fuse:smoke` ends with `18 steps passed · N transactions on the fake chain · programs called: … Tokenz… ×7` (the Token-2022
calls are the stock pair) and exit 0; a failure prints `❌ smoke failed: <reason>` plus the fake chain's last log lines and exits 1.

## Stock (RWA) pairs

Yes, a Fuse coin can pair with a tokenized stock: pump.fun's program accepts SOL, the mints whitelisted on `Global` (USDC) and the
mints listed in its on-chain `QuoteControl` PDA (the Token-2022 xStocks and other RWAs it admits). The rail reads that list from the
chain (`pump/quotes.mjs`, every ten minutes), labels it from Ember's own quote registry (the Meteora pair book: tickers, names, logos,
reference prices) and offers it in the Fuse studio's pair step (tokenized stocks, gold and RWAs). Nothing is typed in: whatever
pump.fun lists is what the studio offers, and if pump.fun lists nothing the studio says so and offers SOL and USDC.

On a stock pair everything is read from chain and written on the row: the curve seeds its opening reserves from the QuoteControl
entry (its own "completes at" figure), the fee schedule is the fee config's flat exotic one (not the SOL 1.25% tier; the token page's
Fuse tag shows the real rate), the first buy and every trade move the stock between Token-2022 accounts (the trader needs the stock;
buying with SOL or USDC routes through Jupiter in the same transaction), the Ember fee is a Token-2022 transfer into the platform's
stock account, the keeper's claim comes out in the stock (sweep + `distribute_creator_fees_v2`), and the module round pays holders in
the stock or converts it, exactly like a stock-paired Meteora coin. The lookup table learns each listed stock (its mint, the
QuoteControl PDA, Token-2022); a first-buy launch on a stock pair fits the transaction limit with the longest metadata allowed.

What I could not do from here: read the live QuoteControl (no RPC from this sandbox). The smoke proves the whole path against the
fake chain with a fake NVDAx; the first real stock-paired launch is the live verification (see `docs/fuse.md`, "Verify with a
throwaway coin"). If pump.fun's mainnet QuoteControl is still uninitialized, the studio offers SOL and USDC only, by design.

## The pump.fun mark

Every coin launched through pump.fun's program now carries the pill you sent (saved as `public/brand/pumpfun-pill.png`, 128 and 64
px versions) beside its name: market cards (grid and table), the home rows, the token page title; the curve line says "pump.fun's
curve" or "Trading on PumpSwap". The asset is yours; pump.fun's brand terms (their logo on a third-party site) remain your call, which
is why ui.305 avoided it and ui.307 ships it on your request.

## Markets

Fuse coins ride the main Solana markets list with every other coin (real and demo), whatever the pick, since ui.305; this release
pins it in the tests. The Fuse pick is the lens that shows them alone; the Orca pick shows Whirlpool coins alone, the same way.

## Files

New: `pump/quotes.mjs`, `UI307-NOTES.md`, `public/brand/pumpfun-pill.png`, `public/brand/pumpfun-pill-64.png`, `public/brand/pumpfun-pill-128.png`.
Changed: `pump/store.mjs`, `pump/swap.mjs`, `pump/keeper.mjs`, `pump/alt.mjs`, `pump/routes.mjs`, `pump/demo.mjs`, `pump/fake-chain.mjs`,
`scripts/fuse-smoke.mjs`, `scripts/test-modules.mjs`, `src/solana/PumpLaunch.tsx`, `src/components/Curated.tsx`,
`src/components/redesign/MarketExplorer.tsx`, `src/components/Home.tsx`, `src/pages/TokenPage.tsx`, `src/lib/api.ts`, `src/lib/zh.ts`,
`src/styles/app.css`, `docs/fuse.md`, `CHANGELOG_UI.md`, `package.json`, `package-lock.json`.
