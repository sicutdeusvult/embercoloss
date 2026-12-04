# friends-vault · deploying the Friends module's program

The on-chain vault behind 👾 Friends (`docs/friends.md`): one program, one vault per coin (every PDA hangs off `["config", coin_mint]`),
so one deployment serves every Friends collection Ember launches. Native `solana-program` crate like `ember-paper`, no Anchor. The
program id is the keypair you deploy with (no declare_id): the JS side reads it from `FRIENDS_PROGRAM_ID`.

It is the Ember Friends side project's program (ember-friends v0.1.1) plus the module's additions: 8 trait bytes on every slot
(`RegisterAsset { index, traits }`, `SLOT_LEN` 89) and the atlas (`CreateAtlas`, `WriteAtlas`, `SealAtlas`, `["atlas", config]`).
The two are not byte-compatible (the slot grew), so a vault that was initialized on the old program stays on the old program.

## 1 · Build and test (WSL, the toolchain that built ember-paper)

```bash
cd programs/friends-vault
cargo test                                   # 6 unit tests (layouts, instructions, the registry, the draw, Core bytes, the fee math)
                                             # + 5 runtime tests on solana-program-test with the real Token-2022 and a stand-in Core
                                             #   (the whole life of a Friend, the atlas written in chunks then sealed, the royalty allowlist,
                                             #    a short deposit refused, the vectors for the JS mirror -> tests/vectors.json)
cargo build-sbf                              # target/deploy/friends_vault.so + friends_vault-keypair.json (keep the keypair: it is the program id)
```

## 2 · The real programs locally (optional, recommended once)

```bash
solana program dump -u m CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d local/mpl_core.so      # Metaplex Core, a mainnet dump
npm run friends -- e2e                                                                        # a local validator with both programs: the whole module on the real chain
```

## 3 · Deploy

```bash
solana program deploy --url mainnet-beta --keypair ~/deployer.json --program-id target/deploy/friends_vault-keypair.json target/deploy/friends_vault.so
```

Then on Render: `FRIENDS_PROGRAM_ID=<the program id>` and the agent's key (`FRIENDS_AGENT_KEY`, or the `ANTHROPIC_API_KEY` already
set). `npm run friends -- status` prints both. Never run `solana program close <program-id>` (only `--buffers`); the upgrade
authority stays with the deployer keypair.

## 4 · What the platform key does on it

The platform wallet is every vault's `authority` (it initializes, writes and seals the atlas, registers the Friends, may pause stakes
and set the SOL fees, may hand over or renounce) and the Core collection's update authority. It can never move a coin or a Friend:
the escrow PDA moves Friends only inside Fulfill (to a ticket's owner) and holders move their own. The creator pays the mint rent
into the platform wallet in the launch transaction; the keeper spends it minting.

## 5 · Instruction set

```
 0 Initialize     [unit u64][deposit u64][total u16][delay_slots u8][stake_fee u64][unstake_fee u64][reroll_fee u64]
 1 RegisterAsset  [index u16][traits 8 x u8]
 2 StakeRequest   [nonce u64]      3 Fulfill      4 Unstake      5 Reroll [nonce u64]
 6 SetFees        [stake u64][unstake u64][reroll u64]      7 SetAuthority [tag u8][pubkey 32?]      8 SetPaused [u8]
 9 CreateAtlas    [size u32]       10 WriteAtlas [offset u32][bytes...]       11 SealAtlas
```
`solana/friends-vault.mjs` mirrors every layout and encoding byte for byte; the suite pins it to `tests/vectors.json`.
