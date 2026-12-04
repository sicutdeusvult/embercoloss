# UI 1.37.0-ui.306: the Fuse smoke, and the lookup table it found we needed

## Run it (PowerShell, from the checkout)

```powershell
cd C:\Users\akanb\desktop\ember
Expand-Archive -Force .\emberGG-ui.306.zip -DestinationPath .
npm install
npm run fuse:smoke      # the Fuse coin's whole life against a fake chain, about three seconds
npm run check           # the whole gate (tsc, source rules, 453 module checks, the paper mill, the Fuse smoke, admin ops, UI logic, forum, agent, wallet)
```

`npm run fuse:smoke` ends with `15 steps passed · N transactions on the fake chain · programs called: …` and exit code 0; any failure prints
`❌ smoke failed: <reason>` plus the fake chain's last log lines and exits 1. `$env:FUSE_SMOKE_VERBOSE=1; npm run fuse:smoke` prints the
keeper's own log lines between the steps.

## What the smoke proves

Fifteen steps, every one against the REAL rail code (pump/store.mjs, pump/swap.mjs, pump/keeper.mjs, pump/routes.mjs, solana/modes.mjs):

1. a launch with a first buy prepares as ONE v0 transaction through the platform's address lookup table (made on the spot), the mint
   signed by the server, the creator paying and signing last, 962 bytes;
2. a signed transaction that is not the prepared message is refused, and so is one the creator never signed;
3. the launch lands: the curve exists, its creator is the platform wallet, the first buy is in the creator's wallet at the quoted amount,
   the row is on file, the launch's own transaction books no fee;
4. six buys signed through Ember: tokens within each quote, exactly 1% to the platform wallet each time;
5. a sell signed through Ember: proceeds to the trader, the Ember fee off the proceeds;
6. the indexer reads all eight trades by balance deltas and every Ember fee back off the chain;
7. the market row: price from the curve, progress, the fees waiting, the module share, graduation near 85 SOL;
8. the keeper's first visit on a Holder-rewards coin: sharing config attached (the curve's creator becomes the config), the creator fee
   swept and claimed to the platform wallet, the interface fees booked, the routed amount = the module's share of the claim + half the
   fees, six holders paid, the creator (biggest bag) excluded, two claim rows and one holders row in the ledger, the platform's parts
   booked to the treasury pile;
9. the second visit is quiet: nothing claimed, nothing booked, nobody paid twice;
10. a Keep it coin: the creator's wallet receives 40% of the claim + half the fees;
11. a Split coin: two partner wallets paid 70/30, the creator not among them;
12. a Lotto coin: one winner drawn from four holders by the blockhash seed, paid; the others get nothing; the seed in the ledger;
13. the API the pages read (`/api/pump/status`, `/markets`, `/market/:id`, `/trades/:id`, `/fees/pool/:id`, `/module/:id`, `/payouts`,
    `/launch/preview`, `/swap/quote`, `/holders/:id`) answers from the same data;
14. refusals: a venue module (Conviction), HOOK rules, a pair that is not SOL or USDC;
15. a whale completes the curve: curve buys refuse, the row says graduated, the keeper still claims the completing buy's creator fee.

The fake chain (`pump/fake-chain.mjs`) is never loaded by the server. It models SOL pairs (ui.307 adds Token-2022 stock quotes); its curve uses the SDK's own arithmetic, its
fee split is a model, so the smoke proves the plumbing (who signs what, where every lamport lands, what is booked and paid), not pump.fun's
curve to the lamport. Jupiter is stubbed at SOL $180.

## The bug the smoke found, fixed in this release

`create_v2` + the first buy (`buy_v2`, 27 accounts) touch 33 distinct accounts; a legacy transaction carries about 25 before the 1232-byte
limit, and the name, ticker and metadata link eat the rest. Every ui.305 launch WITH a first buy would have failed at prepare with
"Transaction too large". Now a first-buy launch is a v0 transaction whose fixed accounts come from an address lookup table the platform
wallet owns (`pump/alt.mjs`: created once, extended in chunks of 20, about 0.01 SOL of rent, remembered in `.data/pump-alt.json` beside
the launches file, the fixed set measured from the SDK's builders rather than typed in). The server prepares it eight seconds after boot
(`[pump] address lookup table ready: …`); the studio signs by shape (`prep.versioned`); the submit checks the wallet signed exactly the
prepared v0 message with every signature present. A launch without a first buy stays legacy. `scripts/test-modules.mjs` now also proves
the arithmetic offline: the legacy launch with the longest allowed metadata is over 1232 bytes, the v0 one through the table is under.

## On Render

Nothing new to set. The platform wallet needs about 0.01 SOL more the first time (the table's rent). Watch the boot log for
`[pump] address lookup table ready: <address> (N accounts)`; until then a first-buy launch answers "not ready, try again in a minute".

## Files

New: `pump/alt.mjs`, `pump/fake-chain.mjs`, `scripts/fuse-smoke.mjs`, `UI306-NOTES.md`.
Changed: `pump/store.mjs`, `src/solana/PumpLaunch.tsx`, `server.mjs`, `scripts/test-modules.mjs`, `package.json`, `package-lock.json`,
`CHANGELOG_UI.md`, `docs/fuse.md`.
