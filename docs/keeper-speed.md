# Keeper speed: modules, holders and claims on time

When modules, holder rounds or claims run late, it is almost always one of four things. `npm run modules:check` (with `PUBLIC_BASE_URL` set) shows which.

## 1. The RPC pool does not know your node is fast

`solana/rpc.mjs` paces **every endpoint** at its own requests-per-second budget. An endpoint without one gets `SOLANA_RPC_RPS`, **10 by default**. A 600 rps dedicated node with no budget set is used at 10 rps, shared by the keeper, the market refresh (16 pools in parallel every 15 s), the trade poller, stats, the vault view and the browser proxy. The keeper starves.

`modules:check` prints the pool, for example `RPC  your-node.example 10rps send+read+scan+web+das`. If you see a small number there, set:

```
SOLANA_RPC_URL=https://<dedicated node URL>
SOLANA_RPC_PRIMARY_RPS=500                      # ~85% of the node's 600 rps, leaves headroom for bursts
SOLANA_RPC_PRIMARY_ROLES=send+read+scan         # keep the browser proxy off the money node
SOLANA_RPC_URLS=https://mainnet.helius-rpc.com/?api-key=<KEY>|50|read+web   # browser traffic + fallback; Helius also serves DAS (holder lists)
HELIUS_API_KEY=<KEY>                            # exact holder lists via DAS even if the dedicated node refuses token-program scans
```

## 2. The keeper needs more workers once the RPC allows it

```
SOLANA_KEEPER_CONCURRENCY=16      # pools visited in parallel per tick (was 4 in the template)
SOLANA_PAY_CONCURRENCY=6          # payout batches in flight per round (ui.197; default 4 on a pool of 50+ rps, else 1; max 16)
SOLANA_KEEPER_SWEEP_MIN=10        # every coin is re-checked at least this often even if no trade was seen (was 30)
SOLANA_KEEPER_INTERVAL_MIN=5      # lower to 2 once modules:check shows ticks well under the interval
SOLANA_INDEX_SECONDS=60           # with LaserStream on, the HTTP trade poller is only a backfill
SOLANA_OWED_PER_TICK=25           # ui.204: owed-holder coins settled per tick (default 10) — raise when holders:owed shows a queue
```

`modules:check` warns when a tick takes most of the interval or when boundaries were skipped. Raise concurrency first, then the RPC budget.

## 3. Transactions land slowly

Every keeper transaction carries `SOLANA_PRIORITY_FEE_MICROLAMPORTS` (100,000 by default, about 0.00002 SOL per transaction). Under congestion a payout batch can take most of the 90 s confirmation window. `300000` to `500000` is still well under 0.0001 SOL per transaction.

## 4. LaserStream is off, far away or reconnecting

The quiet gate skips a coin that has not traded since its last visit. It learns about trades from LaserStream (instant) and the poller (every `SOLANA_INDEX_SECONDS`). `modules:check` shows `STREAM` with the last transaction time and the reconnect count. Use the LaserStream region nearest the server (`fra` for Frankfurt, `ewr` for US-East).

## Reset and restart every module

```
npm run modules:check                     # what is late, failing, parked or gated, and why
npm run modules:reset -- --dry            # what the reset would clear
npm run modules:reset -- --pay-now        # clear it all, then the server keeper runs every coin within ~15 s
npm run modules:reset -- --pay-now --all  # …including coins under the market-cap floor
npm run modules:check                     # confirm: "all modules on schedule ✅"
```

The reset never touches money: pots, jackpots, carries, owed piles and escrows stay as they are. It is applied **by the server's own keeper**, between ticks, so it can never overwrite a round that is paying and there is never a second keeper. If the server is stopped, add `--offline`.

**Exactly one keeper.** Only one running instance may have `SOLANA_KEEPER_ENABLED=1`: no second Render instance, no local server with the production key. Two keepers can pay a round twice.
