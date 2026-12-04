# friends-vault

The Ember Friends program. Native Rust (solana-program 2.3, spl-token-2022 6.0), no Anchor, like Ember's other programs.

```bash
cargo test                                   # 6 unit tests + 4 runtime tests (solana-program-test: real runtime, real Token-2022, a stand-in Core)
cargo build-sbf                              # target/deploy/friends_vault.so + friends_vault-keypair.json (the program id)
solana program deploy --program-id target/deploy/friends_vault-keypair.json target/deploy/friends_vault.so -u m -k ~/deployer.json
```

`cargo test` also writes `tests/vectors.json`, the byte-exact vectors `../../tests/layout.test.mjs` checks the JavaScript mirror against:
run it again whenever a layout or an instruction changes. The real Core program is exercised by `npm run local:e2e` at the project root.

Never `solana program close <program id>`; the upgrade authority is `deployer.json`, and `set-upgrade-authority --final` makes it immutable.
