# UI 1.37.0-ui.308: the first live Fuse coin's two findings, fixed

## What your log said, and what it meant

`FUSE: sharing config: transaction failed: {"InstructionError":[1,{"Custom":6095}]}`
6095 is pump.fun's `CreatorFeesNotSwept`: the program will not change a curve's creator (which is what attaching the fee-sharing
config does) while `creator_fee` waits on the curve. Every v3 trade (Ember's and pump.fun's own site) leaves the creator fee on
the curve until someone sweeps it, so on a coin that has traded, a bare attach always fails. The fix: the attach is now one
transaction that sweeps the curve's bucket into the platform's plain creator vault, collects that vault into the wallet, and then
creates the config. That also recovers the fee the coin earned before the config existed (the first buy's v2 fee, every trade
until the attach), which sat in the plain vault where no per-coin claim looked; it is booked to the coin as a claim and joins
that visit's round.

`[rpc] ... refuses getTransaction (-32015: Transaction version ... is not supported by the requesting client ...)`
Two of your providers refuse a v0 transaction read when the request caps the version at 0 (the Fuse launch is a v0 transaction
since ui.306). The Fuse reads now use 255 like the rest of the rail. While there, the indexer pages every signature since the
last one it handled and never advances past a transaction it could not read, so no trade and no Ember fee is skipped.

`FUSE · holders: nothing`
Expected: no claim had landed yet, the pot was empty.

## On $FUSE (GKuVoyf1Y7CFuXfwohwT9at2ThK1XMDMny7b2aWBN4zL)

Nothing to do by hand. Deploy ui.308; within five minutes the keeper logs
`FUSE: sharing config attached · N SOL of early creator fees collected with it · <sig>`, then on the following visits
`claimed … of creator fees` and the holder rounds as the pot passes $10. The coin's page shows the config as "attached" and the
early claim in its payouts list.

## Run it

```powershell
cd C:\Users\akanb\desktop\ember
Expand-Archive -Force .\emberGG-ui.308.zip -DestinationPath .
npm install
npm run fuse:smoke      # 18 steps: the bare attach is refused with 6095, the keeper's attach sweeps, collects and creates
npm run check
```

## Files

Changed: `pump/keeper.mjs`, `pump/store.mjs`, `pump/fake-chain.mjs`, `scripts/fuse-smoke.mjs`, `scripts/test-modules.mjs`,
`docs/fuse.md`, `CHANGELOG_UI.md`, `package.json`, `package-lock.json`, `UI308-NOTES.md` (new).
