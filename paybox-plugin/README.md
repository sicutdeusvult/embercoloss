# Ember for PayBox

One MCP plugin (`dist/plugin.mjs`) that lets a PayBox agent use Ember's launchpad (embercurve.fun), from 1.1 trade, send and
research any Solana token, from 1.2 trade Jupiter Perps (longs and shorts on SOL, ETH, BTC with take profit and stop loss), and from
1.3 keep a private balance in Solana Privacy Rings (deposit, private send, withdraw), and from 1.4 read Parity, Ember's desk for
tokenized stocks, and buy one only when the fill is within a cap against the real share, with the user's own wallet held and signed by
PayBox:

| tool | what it does | signs? |
|---|---|---|
| `ember_markets` | the coins on Ember: price, market cap, curve progress, volume, holders, pair, module; six sorts, a word filter | no |
| `ember_coin` | one coin in full, by symbol, mint or pool | no |
| `ember_pairs` | the pairs a coin can be launched on or paid with (SOL, USDC, xStocks, pre-IPO tokens, 80+), the modules, the fee and graduation options, the ticket price | no |
| `ember_quote` | what an amount buys or sells right now (the curve, Jupiter after graduation, a routed buy in SOL or USDC) | no |
| `ember_poly` | the POLY desk: the busiest Polymarket markets with the read of Ember's analyst agent (each with its id) | no |
| `ember_poly_market` | one market in full: moves, Poly's whole brief (why / watch / risks / news), history, trades, holders, comments, alerts | no |
| `ember_poly_search` | search Polymarket's events and markets by words | no |
| `ember_poly_ask` | a question to Poly about a market on her desk (rate-limited, a daily budget) | no |
| `ember_buy` | a buy as ONE unsigned Solana transaction for the user's wallet (`io.paybox/transactionProposal`) | PayBox |
| `ember_sell` | a sell, the same way | PayBox |
| `ember_launch` | a new coin on any pair with a reward module (`xmoney` with `x_handle` pays an X handle in USDC through PayBox): opens a launch ticket and returns its payment (a SOL transfer with the ticket's memo) as a proposal | PayBox |
| `ember_launch_status` | the ticket: paid, launching, launched (mint, pool, page), failed, expired | no |
| `ember_xmoney` | X Money: what an X handle earned on Ember and whether PayBox can pay it (the handle needs Let people pay me on) | no |
| `ember_token` | 🪙 research ANY Solana token before touching it: program and Token-2022 extensions, authorities, the ten largest accounts' share, liquidity and the deepest pair, Jupiter's audit and organic score, plain-language warnings | no |
| `ember_swap` | 🪙 any token for any token through Jupiter's best route, as one unsigned transaction | PayBox |
| `ember_send` | 🪙 SOL or any token to an address or an SNS name (`name.sns`; a paused `.sol` is refused with its `.sns` twin's address), optional memo; the recipient's token account is created when missing; Token-2022 fees and hooks handled | PayBox |
| `ember_receive` | 🪙 the address to share, the token account, a Solana Pay link | no |
| `ember_wallet` | 🪙 a wallet's balances: SOL and every token, priced, Ember coins marked | no |
| `ember_history` | 🪙 a wallet's recent transactions as balance changes (swap / send / receive / failed), with explorer links | no |
| `ember_perp_markets` | 📈 Jupiter Perps: SOL, ETH and BTC against the JLP pool: mark, open/close fee, hourly borrow rate, liquidity, collateral token, leverage limits | no |
| `ember_perp_positions` | 📈 a wallet's positions: size, collateral, leverage, entry, mark, PnL, fees owed, net value, LIQUIDATION price, the take profit / stop loss waiting on each, and the requests the keeper has not filled yet | no |
| `ember_perp_open` | 📈 open or add to a long / short: collateral in SOL or USDC × leverage (1.1 to 100x), one unsigned transaction that writes the request Jupiter's keeper fills | PayBox |
| `ember_perp_tpsl` | 📈 take profit and/or stop loss on an open position: on-chain trigger orders Jupiter's keeper executes at the oracle, replacing the existing ones of the same kind | PayBox |
| `ember_perp_close` | 📈 close all or part of a position at market, proceeds in USDC (or the market token) | PayBox |
| `ember_perp_collateral` | 📈 add collateral (lower leverage, safer) or withdraw some | PayBox |
| `ember_perp_cancel` | 📈 cancel a waiting TP/SL or a request the keeper never filled; tokens and rent come back | PayBox |
| `ember_private_status` | 🕶 private balances (Solana Privacy Rings): is it open on this Ember, what the chain shows, the limits and fees, whether a wallet has joined | no |
| `ember_private_join` | 🕶 the wallet's permanent Ring record, once (about 0.0016 SOL of rent), with the first session memo | PayBox |
| `ember_private_unlock` | 🕶 a memo-only transaction that opens a session for a wallet that has joined | PayBox |
| `ember_private_session` | 🕶 trade a signed join, deposit or unlock (its claim and its signature) for a 12 hour session | no |
| `ember_private_balance` | 🕶 the private balance: every token, its notes, what one transaction can send or withdraw right now | no |
| `ember_private_history` | 🕶 deposits, private payments in and out, withdrawals, merges | no |
| `ember_private_deposit` | 🕶 public balance into the private one: SOL, SPL, plain Token-2022. PUBLIC: sender, amount, token | PayBox |
| `ember_private_send` | 🕶 prepare a private payment to another member: the chain shows who paid whom and how many notes were spent, NOT the amount or the token. Answers with a job | no |
| `ember_private_withdraw` | 🕶 prepare a withdrawal to the wallet itself or to any address. PUBLIC in full. Answers with a job | no |
| `ember_private_consolidate` | 🕶 prepare a merge of up to 8 of the wallet's notes into one. Answers with a job | no |
| `ember_private_swap` | 🕶 plan a swap out of the private balance and back: three PUBLIC transactions (withdraw, `ember_swap`, deposit); prepares the first as a job | no |
| `ember_private_proposal` | 🕶 collect a prepared send, withdrawal or merge as the transaction PayBox shows; the plugin reads everything it states in the clear first and refuses what does not match the answer | PayBox |
| `ember_parity_board` | ⚖️ every tokenized stock on Solana against the real share it stands for: the gap in basis points, the shares one token stands for, how many dollars fit inside half a percent of impact (`depthComplete: false` while only a token's most liquid pool is counted), every reason to be careful | no |
| `ember_parity_asset` | ⚖️ one tokenized stock in full: each pool's own gap and depth, the size ladder, a multiplier change that is scheduled, the same share from other issuers, the venues | no |
| `ember_parity_size` | ⚖️ what a given size costs against the share (the pool's gap and the size's own impact together), and whether the gate lets a buy through under a cap | no |
| `ember_parity_buy` | ⚖️ a guarded buy: one unsigned swap, built only if Jupiter's quote fills within the user's cap against the share, with the room under the cap as its slippage. Not built: `built: false` and every reason | PayBox |
| `ember_parity_window` | ⚖️ the Discount Window module: a coin's cap, what a round would decide now, what its last round bought and at what gap; or a simulation for a basket, a pot and a cap | no |
| `ember_basis_board` | 📐 every perpetual on Phoenix against its index: the gap, funding now and over the last day and week (settled payments, not forecasts), what holding earns a day on each side, what a fixed size costs on the real book, a normal day's movement, and the same size on Jupiter Perps | no |
| `ember_basis_quote` | 📐 one position before it exists, on the book of this moment: way in and out, carry, the liquidation price in percent and in days of normal movement, the chance of touching it, break even, the guard's answer with every reason, and the cheaper venue | no |
| `ember_basis_open` | 📐 a guarded open on Phoenix: one unsigned order, built only inside the user's two limits (cost to get in, chance of liquidation), with its price limit and least fill held on chain and simulated first. Not built: `built: false` and every reason | **yes** |
| `ember_basis_carry` | 📐 Carry: where a short is paid now, best first; or Ember's rule replayed on a market's last settled week for a pot (funding collected, costs, net, what it did, what it says now) | no |

Since 1.1 `ember_buy`, `ember_sell` and `ember_quote` take **any Solana token** too: a mint address, or a ticker Jupiter knows (RAY, JUP, PUMP, a pump.fun
coin's mint, ORE on Token-2022…). An Ember coin trades on its curve as before; anything else goes through Jupiter, paid in SOL by default
(`pay_with` for USDC or another token on a buy, `receive` on a sell). A ticker that could mean several tokens is refused with the candidates, so
the agent asks the user for the mint instead of guessing. `ember_token` is the step before the first buy of a token the user names.

The plugin holds no key, keeps no state and makes no network call at startup. Every tool is one bounded HTTPS request to Ember
(six seconds) inside PayBox's ten-second budget. PayBox supplies the blockhash, simulates, shows the user the transaction, asks for
the passkey, signs and broadcasts; the plugin only proposes.

## Parity: tokenized stocks against their shares (1.4)

A tokenized stock is a claim on a share, and its pools do not have to agree with the share. Parity (`/parity` on Ember) measures the
difference, and the five `ember_parity_*` tools hand that to an agent.

- **What is compared.** The token's onchain price, divided by the shares one token stands for, against the real share's price. The
  shares per token are not always one: xStocks and others carry a multiplier in the mint account (Token-2022, Scaled UI Amount) that the
  issuer raises when a dividend is reinvested or a share splits. Ember reads it from the chain. `premiumBps` is the result in basis
  points; negative means the token is cheaper than the share.
- **Where the numbers come from.** The token side (price, pools, depth, volume, trades, the real-world-asset map) is read by Ember's server
  through the **Coingecko API**. The share's price is Jupiter's stocks directory, with Pyth as a cross-check when the server has a Pyth key.
  Every answer carries an `attribution` and its text ends with the credit line; an agent that quotes the figures should keep it.
- **The gate.** `ember_parity_size` and `ember_parity_buy` refuse what the desk cannot judge: no fresh reference for the share, an unknown
  multiplier, no recent trade, pools that are thin or disagree, or a US session the user did not allow (`sessions`: `regular` by default).
- **The guarded buy.** `ember_parity_buy` takes `cap_bps`: the most the user will pay over the share, the size's own price impact included
  (25 by default; 0 is "at par or under"; negative asks for a discount). Jupiter's quote for that exact size has to fill within the cap,
  and the swap's slippage is then cut to the room left under the cap, so the chain rejects a worse fill. If it is not built the answer is
  `built: false` with `code` (`GATE`, `OVER_CAP`, `NO_ROOM`, `NO_QUOTE`, `NO_VALUE`) and the reasons, and there is no proposal to sign.
- **What it does not promise.** The cap holds against the share's price at the moment the swap is built. The share can move before the
  swap lands, and outside the regular session the reference is a thin or a last print.

An agent's usual path: `ember_parity_board` (what is cheap and buyable) → `ember_parity_asset` (why, and how deep) → `ember_parity_size`
(a size that fits) → `ember_parity_buy` (the proposal, or the reasons).

The tools need an Ember server that runs Parity (`COINGECKO_API_KEY` set). On a server without it every Parity tool answers, in words,
that the desk is not live and why; nothing is invented.

## Private balances: Solana Privacy Rings from the user's wallet (1.3)

Solana Privacy Rings is the shielded pool Helius opened on Solana mainnet on 10 November 2026. A wallet that has joined holds SOL and
tokens privately next to its public balance. The default Ring is **confidential, not anonymous**, and every private tool says what that
means in its description and in its answer:

| | the chain shows | the chain hides |
|---|---|---|
| joining | that the wallet is a member (a permanent record) | |
| a deposit | sender, amount, token | |
| a private send | sender, recipient, how many notes were spent | **the amount and the token** |
| a withdrawal | sender, recipient, amount, token | |
| a merge of notes | that the wallet merged, and how many | the amounts |
| the balance | (anyone can add up the public deposits and withdrawals) | what it holds |

How much that hides depends on what an observer already knows: a wallet that deposits 2 SOL and sends its whole balance on has told
the world the amount, and the tools say so when a send spends its notes whole.

**Who can read a private balance:** the wallet's user, and Ember. Ember derives the wallet's two privacy keys (a plugin cannot ask the
wallet for the signature the browser flow derives them from), so Ember reads the balance and builds every transaction on it; the prover
Helius runs sees the notes of each transaction it proves. **What it takes to move it:** a transaction the wallet signs in PayBox, built
by Ember's server: the balance can only be spent through that server, waits while it is offline, and would be lost with Ember's key
seed. Ember can also merge the wallet's notes into one note of the same wallet without a signature. The join tool tells the user all
of this before it is called, because the join cannot be undone.

**The swap is public.** A swap needs public liquidity, so `ember_private_swap` is a plan of three public transactions (withdraw,
`ember_swap`, `ember_private_deposit`) and says so; a swap with hidden amounts needs a venue inside the Ring and none is live.

The flow an agent follows, and the tools tell it so in every answer (`next`):

1. `ember_private_status` with the user's address. Not open on this Ember, or the wallet joined through another app: say so and stop.
   Being wound down (`exitOnly`): sessions, the balance, merges and withdrawals still work and nothing else does; tell the user to withdraw.
2. `ember_private_join` (once). PayBox signs; then `ember_private_session` with the `claim` from the join's answer and the signature
   from PayBox's request result. The session lasts 12 hours and goes into every later call.
3. `ember_private_deposit`. Public. Leave some SOL in the public balance: it pays the network fee of every private transaction.
4. `ember_private_send` with the recipient (who must have joined: `ember_private_status` with their address tells) and the amount.
   It answers with a `job`. `ember_private_proposal` with that job returns the transaction for PayBox, or says it is still being
   prepared (call again in 3 seconds). The proposal expires about two minutes after its proof: approve it then, or prepare it again.
   Asking for the same payment again while its transaction can still be signed returns the same transaction (`repeated: true`): a
   retry is never a second payment.
5. `ember_private_balance` about 10 seconds after PayBox confirms. `ember_private_withdraw` brings funds back to the public balance,
   or pays any address publicly out of the private one.
6. Later conversations: `ember_private_unlock` (a memo-only transaction) and `ember_private_session` again. A deposit opens a session
   too, so a conversation that starts with one needs no unlock.

A private balance is held as notes, one per deposit or payment received, and a PayBox proposal is 1,232 bytes: one transaction spends
up to 5 notes in a send (4 when nothing comes back as change), 5 in a SOL withdrawal, 2 in a token withdrawal. When an amount is spread
wider, the tool refuses in words before anything is proved and names `ember_private_consolidate`, which merges up to 8 notes into one.

A tool here either always carries a proposal (`join`, `unlock`, `deposit`, `proposal`) or never does (the other eight), and an error
never carries one. Before a private transaction becomes a proposal the plugin reads everything it states in the clear (`checkPrivate` in
`src/paybox.ts`) and refuses what does not match the answer:

- the envelope: legacy, at most 1,232 bytes, unsigned, paid and signed by the sender alone;
- the programs: the Ring, its registry, the compute budget (a priority fee under 0.01 SOL), the memo program, the associated token
  program for a token withdrawal; the System program only for one transfer of exactly the declared fee, at most 0.005 SOL;
- a join: the registry's `register` and `setMergeEncryption` for the sender, nothing else;
- a deposit: one deposit from the sender of exactly the amount **asked for**, in the token asked for (when named as SOL or by mint);
- a private send: no public settlement, and every output owned by the sender (change) or by the named recipient;
- a withdrawal: exactly one public settlement, a withdrawal of the stated amount and token to the stated recipient.

It cannot read what the proof hides: how a private send's value splits between the recipient and the change, and which shielded owner
a deposit is credited to. For those two it trusts Ember's server, as every other tool here trusts it for the transaction it builds.

The server side, the trust model, the environment and the go-live order: `docs/private-agent.md` in the Ember repo.

## Perps: how an agent trades Jupiter Perps from the user's wallet (1.2)

Jupiter Perps' JLP markets (SOL, ETH, wBTC) run on a request-fulfilment model: the trader writes a `PositionRequest` on chain and Jupiter's
keeper executes it a few seconds later at the oracle price. Every perps tool therefore proposes ONE transaction that writes a request for
the user's wallet (the fee payer and only signer): PayBox signs it, the keeper fills it. A long is collateralised in the market token
(SOL, wETH, wBTC), a short in USDC; the user pays with SOL or USDC and the keeper swaps on the way in (`jupiterMinimumOut` from a Jupiter
quote is the floor). Take profit and stop loss are `Trigger` requests the keeper executes when the oracle crosses the level, with or
without the agent online. Before answering, Ember simulates the transaction through its RPC and returns the program's own error in words
when it would fail (a stop under the liquidation price, too little collateral, a request that is already gone), so the user is never asked
to sign a transaction that cannot work. Beta markets (JUP, HYPE, ZEC, SPCX, SNDK, SKHYNIX on GUM's orderbook, no TP/SL yet) are not offered.

The flow an agent follows, and the tools tell it so in every answer (`next`):

1. `ember_perp_markets`, then `ember_perp_open` with the user's market, side, collateral, leverage, and the TP/SL levels if they want them.
2. PayBox signs; the request result's signature is the REQUEST, not the fill. After about 15 s, `ember_perp_positions`: the position shows
   with a size (filled), or the request is still under `pending` (call again; after a minute, `ember_perp_cancel` it and try again).
3. `ember_perp_tpsl` with the levels (the answer of the open repeats the exact call under `next.then`). They cannot ride in the open's
   transaction because the position account only exists once the keeper has filled it.
4. To follow the trade: `ember_perp_positions` at intervals shows PnL, the liquidation price, the borrow fee accruing and the orders still
   waiting; `ember_perp_close` at any moment, `ember_perp_collateral` to add margin when the liquidation price gets close. The TP/SL orders
   run on chain regardless; the agent's own watching is a second line, not the first.

Limits: at least $10 of collateral, 1.1x to 100x (`AGENT_PERP_MAX_LEVERAGE` on the server; Jupiter allows 250x), slippage 10 to 1,000 bps
(default 100). A liquidation on these markets takes ALL the remaining collateral, which the tools say whenever leverage goes above 25x.
Proceeds arrive in USDC by default; `receive: "asset"` keeps the market token (SOL comes back wrapped).

## How a launch works

Meteora's pool creation needs two signatures (the creator and the new mint) and PayBox signs exactly one key per transaction, so the
agent's user cannot be the on-chain creator. Instead the launch is a ticket:

1. `ember_launch` opens a ticket on Ember (name, symbol, pair, module, fee, graduation) and returns its payment: `0.05 SOL` to Ember's
   platform wallet with the memo `ember:launch:<ticket>`, as one transaction for the user's wallet.
2. PayBox shows it, the user approves, PayBox signs and broadcasts; the request result carries the transaction signature.
3. `ember_launch_status` with that signature: Ember verifies the payment on chain (the memo, the source wallet, the amount, a signature
   counted once) and launches the coin custodially within a minute: the platform wallet is the payer and on-chain creator, the record
   names the paying wallet as the creator, and the keeper pays the module's creator side to it. Without the signature Ember scans its
   wallet's recent memos.
4. `ember_launch_status` again: `launched`, with the mint, the pool and the page. Then `ember_buy` to take the first position.

A ticket expires unpaid after 30 minutes. A launch the program refuses after payment is marked `failed` with the reason; Ember refunds it
by hand.

## Hosted setup (developer.paybox.sh)

- Upload `dist/plugin.mjs`.
- **Test & configure → network hosts:** `embercurve.fun` (the only host the plugin calls).
- **Variables & Secrets:** none needed. Optional environment variable `EMBER_API` (default `https://embercurve.fun`) for another Ember.
- **Sample call:** `{"tool":"ember_markets","arguments":{"sort":"hot","limit":5}}` (also in `paybox-plugin.json`).
- Reads work against today's production. Quotes, trades and launches need Ember `1.37.0-ui.289` deployed (the `/api/solana/agent/*` routes);
  the any-token tools (`ember_token`, `ember_swap`, `ember_send`, `ember_receive`, `ember_wallet`, `ember_history`, and `ember_buy` / `ember_sell`
  on non-Ember mints) need `1.38.3-ui.321` (agent API version 2); the perps tools (`ember_perp_*`) need `1.39.0-ui.331` (agent API version 3,
  the `/api/solana/agent/perps/*` routes); the private tools (`ember_private_*`) need agent API version 4 (the `/api/solana/agent/private*`
  routes) AND `EMBER_AGENT_PRIVATE=1` on the server; until then they answer in words that the feature is not live or not switched on.
  The Parity tools (`ember_parity_*`, plugin 1.4) need the Ember release that carries `/api/solana/parity*` and a `COINGECKO_API_KEY` on the
  server; until then they answer in words that the desk is not live. They call no new host: still `embercurve.fun` only.
- Publishing an update: `npm test`, upload the new `dist/plugin.mjs` to the same project (raise `VERSION` in `src/plugin.ts` first: PayBox submits each SemVer once, and reads it from `_meta["io.modelcontextprotocol/serverInfo"]` on the plugin's answers, which the v2 server package stamps from `new McpServer({ name, version })`), run
  Test & configure again (the hosts are unchanged: `embercurve.fun`), Validate transaction, Submit. A new upload withdraws the previous
  submission and users of the plugin re-enable it once; deploy Ember ui.321 BEFORE submitting so the hosted checks see the new routes.

## The mainnet dry run (the six reference tokens)

`npm run dryrun` drives the bundle over stdio against a LIVE Ember and, for each reference mint (PUMP `pumpCmXq…`, RAY `4k3Dyj…`,
`6GmAFS…`, the pump.fun coins `Ai66LH…` and `C5xph2…`, ORE `oreoU2…` on Token-2022), researches it, quotes it, has the plugin build the
buy, the sell, the send and a swap exactly as PayBox would receive them, and simulates every transaction through your RPC with signature
checks off: nothing is signed, nothing is sent. Buys are simulated for `--sender` (your PayBox wallet's address; it should hold a little SOL);
sells and sends are simulated from the token's largest ordinary holder, so the path is proven even when your wallet holds none of it. The run
also sends SOL to `bonfida.sns` (the SNS name must resolve and simulate), reports how `bonfida.sol` is handled during SNS's October 2026
upgrade, and drives the plugin with its production six-second budget, so a read that is too slow here is too slow for PayBox.

```
# in the Ember repo, with the production .env (SOLANA_RPC_URL, JUPITER_API_KEY): a live local Ember on port 4321
PORT=4321 node server.mjs
# in paybox-plugin/
SOLANA_RPC_URL=<the same RPC> EMBER_API=http://localhost:4321 npm run dryrun -- --sender <yourPayBoxWallet> [--amount 0.01] [--mints a,b]
# or against production once ui.321 is deployed: EMBER_API=https://embercurve.fun
```

The run also reads Jupiter Perps live and builds and simulates a SOL long for `--sender` (`--perp-collateral 0.05 --perp-leverage 2` by
default: the wallet must hold that much SOL, nothing is sent); when the wallet already holds a position it also builds and simulates a
TP/SL, a 25% close, a collateral top-up and a cancel against it.

The real run comes after publishing: in PayBox, with a wallet holding ~0.1 SOL, ask the agent to buy 0.01 SOL of each mint, sell it back,
send a little to another address and read the wallet; then open a small SOL long at 2x with a take profit and a stop loss, read the
position, close it; every transaction goes through the passkey.

## The wire: MCP 2026-07-28

PayBox's hosted runtime (contract 1, starter 1.0.2+) speaks the 2026-07-28 revision of MCP: there is **no `initialize` handshake**. Every
request carries a claim in `_meta` (`io.modelcontextprotocol/protocolVersion`, `clientInfo`, `clientCapabilities`), every result carries
`resultType: "complete"` and the server's identity under `_meta["io.modelcontextprotocol/serverInfo"]`. That `serverInfo.version` is the
portal's `declared_version`: a plugin built on the 2025-era SDK (`@modelcontextprotocol/sdk` 1.x) never stamps it, and the portal answers
`plugin_version_invalid` ("Set the version in your MCP server info to a SemVer value") however valid the version string in the code is.
This plugin therefore runs on `@modelcontextprotocol/server` 2.0.0 with zod 4, lists `2026-07-28` first in `supportedProtocolVersions`, and
is served by `serveStdio`, which still answers the 2025-era `initialize` opening for local MCP hosts.

## Build and test

```
npm install
npm run typecheck       # tsc
npm run build           # esbuild -> dist/plugin.mjs (ESM, Node 22+, ~860 KiB, deterministic)
npm run preflight       # the portal's checks, locally, on any Node: fresh process per operation, the 2026-07-28 claim, declared version,
                        #   catalog limits, every schema compiled as JSON Schema 2020-12, the sample call (EMBER_API must be reachable)
npm run conformance     # the PayBox starter's own check (scripts/conformance.mjs, starter 1.0.2): Node 24 on macOS/Linux/WSL2 only
npm run smoke           # drives dist/plugin.mjs over stdio the way PayBox does, against EMBER_API (default http://localhost:4321): every tool, the six reference mints on the demo
npm run dryrun -- --sender <wallet>   # the mainnet dry run above (needs SOLANA_RPC_URL and a live Ember)
npm test                # typecheck + build + preflight + smoke
```

From the Ember repo: `SOLANA_DEMO=1 PORT=4321 node server.mjs` for a demo Ember, then `npm run smoke` here; or `npm run plugin:smoke`
at the root, which starts a demo Ember on a free port and runs the same smoke (it is part of `npm run check`), then
`scripts/agent-private-test.mjs`: this bundle over stdio against the real private routes, the real Rings SDK and a mock chain, where
real Ring transactions of every kind must pass `checkPrivate` and 33 tampered ones must be refused.

## The agent's side

In PayBox: `discover_plugins` → `get_plugin` for the installed plugin's tool ids → `use_plugin` with `plugin_id`, `tool_id`, `input` and
the `wallet_id` of the wallet to sign with (its public address goes in the tool's `sender`). For a proposal, follow the returned request
id to a terminal status; tool success is not transaction success. For a launch, call `ember_launch_status` with the confirmed signature.
