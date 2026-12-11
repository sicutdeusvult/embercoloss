# Public-review package: verification status

Source version: `1.39.0-ui.332` with the three unreleased entries at the top of `CHANGELOG_UI.md` (Coingecko's megafilter in Parity and in Lens; the DLMM Pro launch engine; Lens and Watch). This report describes the third public-review package, prepared on 11 December 2026. Its first section is what was run for the third package. The sections after it are the report of the second package (9 December 2026), kept as written: a check that the first section does not name was not repeated for the third package, and the files it covers were not changed by it.

Everything below was run on the files of the package it describes, on Ubuntu 24.04 (x86-64, 2 cores, 7 GB of memory) with Node 22.23.5 and npm 10.9.9, unless a row says otherwise. Nothing was sent to a blockchain network, no real credential was used, and no repository was written to.

## The third package (11 December 2026): Coingecko's megafilter

What changed: Parity's Movers view and Lens's Screens feed, both on Coingecko's megafilter for coins (`GET /coins/megafilter`), with the client, the routes, the page, the tests, the fixtures and the write-ups. 41 files changed or added (three of them new: the view's component, the megafilter's fixture and one capture); no dependency was added and the lockfile is untouched. The megafilter was written from its reference page as read on 11 December 2026.

| Check | Result | Evidence / scope |
| --- | --- | --- |
| `npm run release:check` | PASS, scoped | 730 files as a checkout holds them; the same seven reviewed exceptions |
| `npm run check:source` | PASS | 2,573 local imports, 386 JS syntax checks, 17 required local graphics and app hooks |
| `npm run test:offline` | PASS | 104 passed, 0 failed, also in a clean copy with no dependencies installed (the conditions of the workflow's `source` job). The megafilter's fixture is a helper that imports nothing, so Parity's fixtures still run before `npm ci` |
| `npm ci` | NOT REPEATED | The dependencies and the lockfile are unchanged; the folder installed for the second package was used |
| `npm run build` | PASS | `tsc -b` and `vite build` |
| `npm run check`, simulator fixtures present | PASS | The whole chain from start to finish (27 links), run before three last corrections to server code listed below. Module checks 397; `test:ui:logic` 74; `test:sealed` 48 and 10; `test:private` 25; `test:pro` 67; `test:dlmm` 29; `test:side` 15; `test:scan` 14; `test:claims` 9; `test:basis` 38 and 5; `test:block0` 39; Basis smoke 11 checks; Campfire smoke 50 checks; agent token checks 18; agent perps checks 43. The wallet smoke ran this time, with Playwright supplied from outside the package: 12 checks in headless Chrome |
| The suites this change touches, on the final files | PASS | `test:parity` 74 and 8 (it was 66 and 7); Parity smoke 15 checks (14); `test:lens` 37 (30); Lens and Watch smoke 12 checks (11) |
| `npm run check`, simulator fixtures absent | NOT REPEATED | |
| Skipped inside the chain | SKIPPED | The PayBox agent smoke and the agent private test, as before (the plugin's own `dist/` is not built here) |
| `npm run start:demo` with `npm run test:local` | PASS | 30 checks |
| `npm run start:fixtures` with `npm run test:fixtures` | PASS | The combined fixture demo on port 4181; `/api/solana/parity/movers` answered on it with three rises and three falls, labeled as fixtures |
| The Movers view in a browser | PASS, scoped | Headless Chrome loaded `/parity/movers` on the Parity fixture demo (`npm run parity:fixtures`) on a desktop in both themes and on a phone, with no page error. `docs/assets/parity-movers.png` is the desktop capture. Token pictures point at a fixture host that does not exist and show as initials |
| The mirror for the Seeker app | PASS | `node scripts/lens-mirror.mjs` wrote its eleven files into an empty folder that stood in for the app, `--check` agreed, and the mirrored Lens and Watch tests ran there on their own: 32 passed, 2 skipped (the two that need Ember's own modules) |
| `npm run test:emergency` | 80 of 81 | Outside the chain; the same review gate as before |
| Node 24 | PASS, partly | On Node 24.23.0, with the dependencies as installed under Node 22: the Parity smoke (15 checks), the Lens and Watch smoke (12) and `test:lens` 37 passed on the final files. `test:parity` has one failure there that the second package has as well and that this change does not touch: a Pyth price of 15620000 with exponent -5 is read as 156.20000000000002 where the test expects 156.2 (on Node 22 it is 156.2). The workflow's Node 24 job does not run that suite. `npm ci`, the build and the rest of the chain were not repeated on Node 24 |
| `npm run tour`, the browser walk of the other pages, emulated ARM64 | NOT REPEATED | None of their inputs changed |
| GitHub Actions | NOT RUN YET | The workflow has not run on this package |
| A request to Coingecko's megafilter with a real key (`parity:doctor`, `lens:doctor`) | NOT RUN | No live credential was used. Whether the live endpoint answers as its reference page says, and whether the category `tokenized-stock` holds the tokens the desk carries, is not known from here. The two doctors hold what comes back against what was asked for and say so line by line |
| The Seeker app | NOT RUN | The app has its own repository; its Screens tab is not part of this package |

Three corrections were made to server code after the whole chain had passed, each with its tests, and the four suites above were run again on them: the movers' floor on the volume is one of four amounts instead of any number (every choice is a request to the provider); a screen leaves out a token whose pools on Solana hold less than $5,000 and counts it (`liq_min`), because Coingecko calls a coin "on Solana" when it has a token there, traded or not; and the screens have a rate limit of their own.

The fixture megafilter answers by the rules of the reference page: `vs_currency` required, bounds inclusive and in dollars, a change bound only with its window, twenty coins a page in the order asked for, the count of all that pass in the `total` header, a chain's filter leaving out other chains. It is a description of the documentation, not a recording of the live endpoint.

# The second package (9 December 2026), as reported then

## Results of this preparation

| Check | Result | Evidence / scope |
| --- | --- | --- |
| `npm run release:check` | PASS, scoped | 727 files, text patterns and forbidden filenames; seven reviewed fixture/vendor exceptions; never prints matched secret text |
| `npm run check:source` | PASS | Lockfile metadata, local vendor package, 2,564 local imports, 385 JS syntax checks, 17 required local graphics and app hooks |
| `npm run test:offline` | PASS | 99 passed, 0 failed; original dependency-free tests plus the demo-environment and calculation tests |
| `npm ci` | PASS | 1,193 packages from the lockfile. One EBADENGINE warning: the locked Pyth receiver declares Node 24 |
| `npm run build` | PASS | `tsc -b` and `vite build`. No built `dist/` is shipped |
| `npm run check`, simulator fixtures absent | PASS | The whole chain, start to finish (about 8 minutes), run before the last corrections listed below (the studio's three places and the review demos' push setting). The tests that need the simulator skip themselves and say why; those three suites were run again on the final files with the fixtures moved aside: `test:pro` 23 passed, 44 skipped; `test:dlmm` 13 passed, 16 skipped; `test:block0` 22 passed, 17 skipped |
| `npm run pro:fixture`, `npm run block0:fixture` | PASS | Fetched Meteora's test binaries at their pinned commits (SHA-256 checked by the scripts) and LiteSVM 0.8.0 into `.cache/`, which Git ignores |
| `npm run check`, simulator fixtures present | PASS | The whole chain on the final files (about 11 minutes), nothing skipped in the three suites above: `test:pro` 67 passed; `test:dlmm` 29 passed; `test:block0` 39 passed |
| What the chain contains | PASS | Type check; `node --check server.mjs`; source check; 397 module checks; Paper Mill smoke; admin operations; `test:ui:logic` 74; `test:sealed` 48 and 10; `test:private` 25; `test:pro`; `test:dlmm`; `test:side` 15; `test:scan` 14; `test:claims` 9; `test:parity` 66 and 7; Parity smoke 14 checks; `test:lens` 30; Lens and Watch smoke 11 checks; `test:basis` 38 and 5; `test:block0`; Basis smoke 11 checks; Campfire smoke 50 checks; agent token checks 18; agent perps checks 43 |
| Skipped inside the chain | SKIPPED | The PayBox agent smoke and the agent private test (the plugin's own `dist/` is not built here) and the wallet smoke (it needs Playwright as a Node package). Each script says so and passes the chain on |
| `npm run start:demo` with `npm run test:local` | PASS | 30 local API, static asset, deep-link and safety checks. `/healthz` answers `demo: true`, `keeper: false`, `engine: "meteora-dlmm-pro"` |
| `npm run start:fixtures` with `npm run test:fixtures` | PASS | Combined fixture demo on port 4181: health, six Parity tokens and nine Basis markets, all labeled as fixtures |
| `npm run lens:fixtures` | PASS | The fixture server answered `/api/solana/lens/status` (live, on a demo server, attribution marked as fixtures) and a reading for a made-up ticker, also marked as fixtures |
| `npm run tour` | PASS | Loopback requests to all eight paths of the exhibit's allowlist returned HTTP 200; three paths outside it returned 404; POST returned 405. In headless Chrome the page drew its two graphs and redrew them when an input changed, with no page error (one 404 in the console, consistent with the browser's own favicon request, which the allowlist does not serve) |
| Browser walk, sample server | PASS, scoped | Headless Chrome 158 loaded `/markets`, `/pairs`, `/launch`, `/how`, `/meteora`, `/developers`, `/partners`, `/portfolio`, `/forum`, `/parity` and `/basis` with no page error, and walked the five steps of the launch studio: the preview reads "stays in DLMM Pro", the opening block and the launch cost are the DLMM Pro engine's. Token logos proxied from other hosts did not load in the packaging sandbox (its network policy), so they show as placeholders in the two captures under `docs/assets/`. No wallet was connected |
| `npm run test:emergency` | 80 of 81 | Outside the chain. The one failing test is a review gate, not a regression: it pins a SHA-256 of `dbcPool()` and asks the maintainer to re-read `solana/emergency-plan.mjs` against the function before updating the hash. The gate was already open in the supplied source (same hash), the DLMM Pro work did not touch that function, and the hash was deliberately left for the maintainer |
| Node 24 | PASS, partly | In a clean copy on Node 24.23.0 with npm 10.9.9: `npm ci` (no engine warning), `npm run build`, `release:check`, `check:source`, `test:offline` 99, the Parity, Basis and Lens smokes, `test:lens` 30, `test:local`, `test:fixtures`, and `test:dlmm` 29 with the fixtures fetched earlier. The whole `npm run check` chain was not repeated on Node 24 |
| GitHub Actions (`.github/workflows/ci.yml`), first run | 2 of 3 jobs | On the maintainer's push of this package (9 December 2026): `source` passed, `build` passed, `launch-engine` failed. It ran on `ubuntu-latest` (x86-64): the 12 arithmetic tests and the first test of `tests/dlmm-door.test.mjs` passed, then both simulator files were ended with `terminate called after throwing an instance of 'std::bad_alloc'` within seconds of starting to run programs. See the section below. The job has been moved to `ubuntu-24.04-arm`; that change has not run on GitHub yet |
| The moved job, rehearsed on emulated ARM64 | PASS, emulated | In a clean copy of this package under qemu-user 8.2.2 (ARM64 emulated on the x86-64 machine), with Node 22.23.5 for arm64 and the job's own commands: `npm ci --ignore-scripts` (1,192 packages, the arm64 platform packages chosen), `npm run pro:fixture` (LiteSVM 0.8.0 for linux-arm64), `npm run block0:fixture`, `npm run test:dlmm`: 29 passed, none skipped. An emulator is not ARM hardware and not GitHub's runner |
| Windows, macOS, real ARM hardware | NOT RUN | The simulator has no Windows build (use WSL); nothing else was tried on either system. ARM was emulated, not run on hardware |
| Rust/PayBox builds, configured provider reads (`parity:doctor`, `basis:doctor`, `lens:doctor`), wallet signing, the Seeker app, actual transactions | NOT RUN | No live credentials or funds were used. No assertion of security audit, production readiness, market data accuracy or execution success |

## What the launch engine's tests do and do not show

`npm run test:dlmm` executes every transaction the DLMM Pro engine builds (the mint, the pool, the positions, the opening block, swaps, fee claims, the graduation in each of its cases, the launch signer's memo on both transactions) on the program binary that Meteora's SDK repository ships for its own tests, inside LiteSVM. That binary is not a dump of the deployed program, and the program is in beta. Nothing in this package was sent to mainnet or devnet. The source's write-up (`docs/dlmm-launch.md`) records the maintainer's first launch on the deployed program on 7 December 2026 and states that no coin has graduated on mainnet yet; this package adds no evidence of its own about live behavior.

## The launch-engine job on GitHub, and x86-64

What is known, in the order it was found:

- **Meteora's own workflow** (`.github/workflows/sdk.yml` of the SDK repository, at the commit the fixtures come from) runs its LiteSVM tests on `ubuntu-24.04-arm` with the comment "x86_64 LiteSVM's SBF JIT corrupts Node. The ARM build interprets SBF." This repository's `scripts/pro-room.mjs` already said the same; the first version of the CI job ignored it and used `ubuntu-latest`.
- **What the JIT leaves behind was measured here** with a small diagnostic add-on that reads the processor's x87 state (not part of the package): after a program execution that makes an indirect call, all eight x87 registers are marked in use. The cause is in the JIT's source (solana-sbpf 0.13.1, `jit.rs`): the routine for an indirect call parks a register in the MMX register `MM0` and nothing clears the MMX state afterwards.
- **What that does to Node, as far as it could be observed:** V8's float remainder (`%` on non-integers) returns NaN once. Apart from that remainder, which V8 also uses inside a few built-ins, nothing in the Node 22 binary was found to use the x87 unit in ordinary work. The test bank burns that one NaN after every execution (`scrub()` in `tests/helpers/pro-svm.mjs`), and with that the tests pass on the Intel machine used here.
- **What happened on GitHub's x86-64 runner was not reproduced.** It did not happen here, nor with the C library kept from using AVX-512, nor under an emulator set to an AMD EPYC processor model of the kind GitHub's x86-64 runners commonly use (an emulator that does not reproduce the x87 effect either). The runner has 16 GB of memory and the larger test file's process peaked at about 650 MB here, so it was not memory. What exactly broke there is not known.
- **The change:** the job runs on `ubuntu-24.04-arm`, where the simulator has no JIT, installs dependencies without their install scripts (the tests use none of the native add-ons, so nothing is compiled on the runner), and has a 20-minute limit.

The same caution applies to any x86-64 machine: the simulator suites passed on one and aborted on another.

## Changes made to the source while preparing this package

The package is the latest Ember source under the first package's publication rules. Beyond those rules, these changes were made and are part of what was tested:

- **Three source-text assertions that the supplied source itself failed** were brought back in line with the code they describe. `scripts/test-modules.mjs`: the first holder count runs in the background through the holder queue (the assertion looked for an earlier `void holderCount(...)` call); the live strip on `/meteora` polls every 45 seconds (it looked for 15). `tests/emergency-core.test.mjs`: `send()` in `solana/modes.mjs` still opens with `assertLegacyMoneyPath`, with the options argument it has since gained. With them `npm run check` passes from start to finish; before, it stopped at the module checks.
- **Three places in the launch studio that still described the earlier engine on a DLMM Pro launch.** The line under the trading tax said "Graduated pool: 1% dynamic fee" and now says that the coin keeps trading in the same pool at the same tax. The Review step said that one transaction creates the mint, the curve config and the pool, and now says what the creator signs on DLMM Pro. The Curve Guard card, which a DLMM Pro launch cannot carry, could still appear on a server with the guard program configured, because the site lays the economics of `/markets` over those of `/quotes`; the studio now leaves it out by the engine.
- **The sample server presents the studio of the engine new launches run on** (`/api/solana/quotes` carries the launch engine in sample mode too, and `/healthz` names it). Its sample coins are still the source's original set, which are curve coins.
- **Publication edits beyond the first package's:** the Lens smoke starts its throwaway server without the caller's application environment, as the Parity and Basis smokes already did; the review demos keep Watch alerts in the app (`WATCH_PUSH=0`) so they never call a push service; the release scan has a seventh reviewed exception for the Lens fixtures' made-up key string; `.env.example` names the launch signer key (blank) and the DLMM Pro, Lens and Watch switches; the CI workflow runs the Lens suites and has a job for the launch engine, on an ARM runner (see above).

## Packaging

- Retained application/engine source, locked dependencies, local SDK/vendor license, original regression tests, Rust programs, PayBox plugin and technical design documents.
- Excluded, as in the first package: large raw historical API captures, basis diagnostic capture, both wallet-linked trader directory snapshots, previous verification logs and old operator/audit documents, obsolete checksum/manifest reports, build artifacts and local state. The original source README is labeled historical. Existing public chain addresses and synthetic fixtures remain, since they are part of the source/tests. The screenshots under `preview/`, `docs/parity/` and `docs/basis/` are supplied historical examples, not current measurements; the two under `docs/assets/studio-*.png` were captured from this package.
- Relative to the first package (702 files): 25 files added (the DLMM Pro engine with its tests and write-up, Lens and Watch with their tests and write-up, two captures), 74 changed, none removed; 727 in all. No project-level license was invented. No remote commits, release tags, or settings were changed.

## Reproduce on a clean machine

```bash
npm run release:check
npm run check:source
npm run test:offline
npm run tour
```

Stop the tour with Ctrl+C. Then, with registry access:

```bash
npm ci
npm run build
npm run check
npm run start:fixtures
```

Run `npm run test:fixtures` in a second terminal; then stop the fixture server. For the simulator tests, on Linux, macOS or WSL:

```bash
npm run pro:fixture
npm run block0:fixture
npm run test:dlmm
```

Record the results against the commit that is actually submitted. Do not copy previous logs or use real credentials to make a local check pass.
