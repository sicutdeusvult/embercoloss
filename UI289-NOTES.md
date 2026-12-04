# ui.289 · Agents on Ember through PayBox (the hackathon build)

One MCP plugin and the API behind it. A PayBox agent (Claude, Grok, anything that speaks MCP through PayBox) can read Ember's
launchpad, trade any coin on it and **launch a coin on any of Ember's pairs** (SOL, USDC, 80+ xStocks, pre-IPO and partner tokens) with
a reward module, while **PayBox holds the user's wallet** and signs every transaction after the user's review. Ember never sees a key.

## What ships

- **`paybox-plugin/`**: the plugin. `dist/plugin.mjs` is the file to upload (762 KiB, one ESM bundle, Node 22+, deterministic build).
  Nine tools: `ember_markets`, `ember_coin`, `ember_pairs`, `ember_quote`, `ember_poly` (reads), `ember_buy`, `ember_sell` (one unsigned
  transaction each, the `io.paybox/transactionProposal` contract), `ember_launch` (a ticket and its payment as a proposal),
  `ember_launch_status`. `README.md` has the hosted setup: network host `embercurve.fun`, no secrets, sample call `ember_markets`.
- **`solana/agent-launch.mjs`** and the routes under `/api/solana/agent`: `GET /agent` (capabilities: the pairs, the modules, the ticket
  price), `GET /agent/markets?sort=&q=&limit=` (compact rows, curve coins only), `GET /agent/coin?q=`, `GET /agent/quote`,
  `POST /agent/trade` (sender, coin, side, amount in human units, pay_with, slippage: one unsigned transaction: the curve, Jupiter after
  graduation, or a routed buy paid in SOL/USDC on any pair), `POST /agent/launch` (a ticket), `GET /agent/launch?id=&signature=`
  (confirm and status). Live and demo (the demo's tickets pay themselves after a minute).
- **Launch by ticket.** Meteora's pool creation needs the creator's signature and the new mint's; PayBox signs exactly one key per
  transaction. So: the agent opens a ticket, the user pays it (`AGENT_LAUNCH_SOL`, 0.05 SOL, to the platform wallet, memo
  `ember:launch:<id>`), Ember verifies the payment on chain (memo, source wallet, amount, each signature once, the transaction not failed
  and not older than the ticket) and **launches custodially**: `prepareLaunch` with the platform as payer and on-chain creator and
  `custodialFor` = the paying wallet, which the record names as `creatorWallet` with `custodial: { via: 'paybox', signer }`. The keeper
  pays the module's creator side to the record's creator (it no longer prefers the on-chain creator on a custodial coin); the site shows
  the paying wallet as the creator; the market row carries `custodial.via`. A loop (every 30 s, only while tickets are open) expires,
  scans the platform wallet's last 100 memos, confirms and launches one paid ticket per pass; the agent's `ember_launch_status` with the
  signature confirms at once without a scan. A launch the program refuses after payment is `failed` with the reason (one retry on a
  blockhash or RPC hiccup); the SOL is on the platform wallet for you to refund. Tickets live in `.data/agent-launches.json`
  (`AGENT_TICKETS_FILE`); `AGENT_LAUNCH_OFF=1` closes tickets, reads and trades keep answering. Modules an agent may pick: keep, holders,
  burn, bounty, dip, diamond, lotto, deep, booster, vault, ghost, veil, tollgate, reflection, turnstile (the ones that launch with no
  extra setting and pay out on their own).
- **The gate** runs the plugin: `scripts/agent-smoke.mjs` starts a demo Ember on a free port and drives `dist/plugin.mjs` over stdio like
  an MCP host (`npm run plugin:smoke`; `npm run plugin:build` rebuilds the bundle).

## Deploy and submit (in this order)

1. Deploy this build to Render (no new env needed; `AGENT_LAUNCH_SOL` to change the ticket price). Check
   `https://embercurve.fun/api/solana/agent` answers with the pairs and `launch.enabled: true`.
2. In the developer portal: upload `paybox-plugin/dist/plugin.mjs`, add the network host `embercurve.fun`, run the checks, test
   `ember_markets` with `{"sort":"hot","limit":5}`, then `ember_buy` with your PayBox wallet's address as `sender` and **Validate
   transaction** against that wallet (simulation only). Accept the terms, **Submit Project**. Deadline: Saturday 8pm New York.
3. Enable the plugin under Unofficial plugins in your PayBox account and try it through an agent: `ember_pairs`, `ember_launch` on SOL
   with `holders`, approve the 0.05 SOL ticket in PayBox, `ember_launch_status` with the signature, then `ember_buy`.

The reads work against production before the deploy (they fall back to the site's own endpoints); quotes, trades and launches say in one
sentence that the agent API is not live yet until step 1 is done.

## Suggested submission text

*Ember for PayBox: an agent's launchpad. Read Ember's markets, quote and trade any coin on its bonding curves (or Jupiter after
graduation), and launch a new coin on any of 80+ pairs (SOL, USDC, xStocks, pre-IPO tokens) with a reward module, from any PayBox
agent. Every transaction is proposed to PayBox and signed by the user after review; launches are paid by ticket and executed by Ember,
with the paying wallet as the creator the keeper pays.*
