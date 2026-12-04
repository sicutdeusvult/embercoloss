# Curve Guard (Token-2022 transfer hook for Ember coins)

The on-chain half of the **Curve Guard** launch add-on. A coin launched with the guard is a Token-2022 mint whose transfer hook is this program (Meteora DBC 0.2 `create_config_with_transfer_hook` + `initialize_virtual_pool_with_token2022_transfer_hook`). While the coin is on its curve the token program calls the guard on every transfer, and the guard enforces:

- **max bag**: a wallet cannot hold more than `max_bps` of the supply (1%, 2% or 5%); a buy that would put it over fails inside Token-2022;
- **wallet-locked**: the coin only moves between the curve's vault and a wallet. Transfers between two wallets are refused.

The swap that completes the curve revokes the hook (dynamic-bonding-curve `process_swap.rs`, `revoke_transfer_hook`), so from graduation on the token is a plain Token-2022 token and this program is never called again for that mint. No admin, no upgrade path per coin: the guard record of a mint is written once, in the launch transaction, right after DBC creates the mint.

Interface: `programs/curve-guard/src/lib.rs` (top comment). The server side is `solana/guard.mjs`; the launch flow is in `solana/dbc.mjs` (`prepareLaunch`, `buildCurveSwapTx`).

## Deploy once (Linux, macOS or WSL)

```
# Agave / Solana CLI 2.1 or newer with the SBF toolchain, Rust stable
cd programs/curve-guard
cargo test                                   # unit tests of the cap math, the record and the discriminators
cargo build-sbf                              # target/deploy/curve_guard.so
solana-keygen new -o curve_guard-keypair.json   # the program id; keep it, never commit it
solana program deploy target/deploy/curve_guard.so --program-id curve_guard-keypair.json --url mainnet-beta
```

Rent for a program of this size is about 1 SOL (recoverable if the program is ever closed). Then set on the server (Render env and `.env`):

```
SOLANA_CURVE_GUARD_PROGRAM=<the program id>
```

With that variable the launch form shows the Curve Guard card and `/api/solana/quotes` reports `guard.enabled: true`. Without it nothing changes: the card is hidden and the server refuses the add-on with a clear message. `npm run guard:verify -- [mint]` checks the program is executable and, for a mint, prints its guard record and compares the extra-account-meta list with what the program is expected to write.

Optional: make the program immutable once you are happy with it (`solana program set-upgrade-authority <program id> --final`), so the rule a coin was launched with can never change under it.

## What a transfer sees

`Execute` receives `source, mint, destination, owner, extra-account-metas, guard` (the last two come from the extra-account-meta list the mint carries). Both token accounts must be mid-transfer (`TransferHookAccount.transferring`), so nobody can call the program outside a Token-2022 transfer. `source.owner == DBC pool authority` is a buy: `destination.amount` (already credited by Token-2022) must be `<= max_raw`. `destination.owner == DBC pool authority` is a sell: allowed. Anything else: error 1 (`WalletToWallet`). Error 0 is `OverCap`.

Ember's quote endpoint computes the room a wallet still has (`guardRoom` in `solana/dbc.mjs`) so a buy over the cap is refused before it is signed; routes that bypass Ember (an aggregator) hit the same rule in the token program.
