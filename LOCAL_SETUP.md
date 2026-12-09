# Local setup and acceptance checklist

## Choose a mode

| Mode | Dependencies | Local port | Data |
| --- | --- | --- | --- |
| `npm run tour` | Node only | 4180 | Synthetic inputs, pure source math |
| `npm run start:fixtures` | `npm ci` and `npm run build` | 4173 | Ember sample markets + local Parity and Basis providers |
| `npm run start:demo` | `npm ci` and `npm run build` | 4173 | Sample markets; no live desk providers |
| `npm run dev` | `npm ci` | 5173 UI / 4173 API | Sample markets with hot reload |
| `npm run lens:fixtures -- --port 4176` | `npm ci` | 4176 | Lens and Watch API on a local Coingecko-shaped provider; no web pages (the screens are in the Seeker app) |

## Windows (PowerShell)

Extract the ZIP, then use:

```powershell
cd .\embercoloss
node --version
npm.cmd --version
npm.cmd ci
npm.cmd run build
npm.cmd run start:fixtures
```

Use `npm.cmd` if PowerShell blocks the `npm.ps1` shim. Do not lower machine-wide execution policy. If Node is not found, install it from https://nodejs.org and reopen the terminal. Node 22.20+ was recommended by the source; Node 24 is also worth testing because a Pyth dependency declares it.

## macOS/Linux

```bash
cd embercoloss
# Optional, when nvm is installed:
nvm install
nvm use
npm ci
npm run build
npm run start:fixtures
```

Open http://127.0.0.1:4173/markets. All real application install commands need registry connectivity. No `.env` is needed for review. Do not paste wallet seed phrases, private keys or real API credentials into the demo or issue tracker.

## Acceptance

1. Confirm `/healthz` reports demo true, keeper false and `engine` `meteora-dlmm-pro`. With the combined fixture server running, run `npm run test:fixtures` in another terminal.
2. Check search, sorting, watchlist, grid/list, pair selection and launch preview. In the launch studio the preview reads "stays in DLMM Pro" beside the graduation cap, the Curve step says that Block 0 is the block the coin opens for trading in, and the Review step shows the network cost of a DLMM Pro launch. The sample server offers every pair; a configured server shows a pair other than SOL or USDC as locked ("needs Meteora badge") until Meteora has badged its token. The sample coins in the market list are the source's original sample set, which are curve coins. The launch must not send a transaction.
3. Visit `/parity` and `/parity/window`, select a row and inspect the size ladder, reference data and cap reasons.
4. Visit `/basis`, `/basis/SOL` and `/basis/carry`, explore book costs and modeled risk, and check fixture labeling. Market session and risk labels can vary by clock and input.
5. Test responsive layout, theme switching and keyboard navigation. Connecting a wallet is not required for this exercise.
6. Stop the fixture server, start `npm run start:demo`, and run `npm run test:local` in a second terminal. The test only targets an explicit local demo.
7. Optional, for Lens and Watch: `npm run lens:smoke` walks both over HTTP on a throwaway server and stops; `npm run lens:fixtures -- --port 4176` keeps that server up, and `curl "http://127.0.0.1:4176/api/solana/lens/status"` answers with `fixture: true`.

## The launch engine tests

`npm run test:dlmm` tests the DLMM Pro launch engine. Its arithmetic tests run anywhere. The others execute every transaction the engine builds on Meteora's own program binary inside a local simulator, and skip themselves until the binary and the simulator have been fetched:

```bash
npm run pro:fixture      # Meteora's dlmm-pro test binary and LiteSVM, into .cache/ (ignored by Git)
npm run block0:fixture   # the curve program and Metaplex binaries, for the Block 0 and metadata tests
npm run test:dlmm
```

The simulator has builds for Linux and macOS only: on Windows use WSL. The simulator tests need about 1.5 GB of free memory (`npm run test:pro` and `npm run test:block0` look at the machine first and say in words when it has less). Nothing in them reaches a network once the fixtures are in place.

Prefer an ARM machine for them: an Apple Silicon Mac, ARM Linux, or the `ubuntu-24.04-arm` runner the CI uses. There the simulator interprets the program. On x86-64 (which includes WSL on most PCs) it uses a JIT that can corrupt the Node process hosting it: the tests passed on the Intel machine they were prepared on and aborted with `std::bad_alloc` on GitHub's x86-64 runner. `docs/dlmm-launch.md`, "Tests", has what is known about it.

## Troubleshooting

| Problem | Resolution |
| --- | --- |
| ENOTFOUND / EAI_AGAIN / ENOTCACHED | Restore internet/DNS/npm registry connectivity; do not delete the lockfile. Use `npm run tour` for a no-dependency exhibit. |
| EBADENGINE warning | Check your Node version and the package's engine declaration. Try a current Node 24 LTS, or the source-recommended 22.20+; do not suppress a failing build. |
| Vite/React/TypeScript missing | `npm ci` must succeed first. Keep `.npmrc` and `vendor/rise/`. |
| Missing `dist/index.html` | Run `npm run build`. Do not double-click the app root `index.html`. |
| Port already in use | Ctrl+C the old process; use `npm run start:fixtures -- --port 4181` and open that port. For dev set `EMBER_API_PORT` in your shell. |
| Parity/Basis disabled in normal demo | Use `start:fixtures`; the base demo deliberately disables external providers. |
| Full fixture server fails | Try the source's standalone `parity:fixtures` or `basis:fixtures` commands. Report the first error with Node/npm versions, not credentials. The separate offline tour still works. |
| DLMM or Block 0 simulator tests are skipped | Run `npm run pro:fixture` and `npm run block0:fixture` on Linux, macOS or WSL, then the test again. |
| A simulator test file ends with `std::bad_alloc`, or is ended by a signal, on an x86-64 machine | With memory to spare this is the simulator's JIT, not the engine and not memory (the runner of `npm run test:pro` names memory when it sees that line; on a machine with gigabytes free, read it as the JIT). Run the simulator tests on an ARM machine, or read their result in the repository's CI, which runs them on `ubuntu-24.04-arm`. The tests that start no simulator are unaffected, and so is `npm run check` on a machine without the fixtures, where the simulator tests skip themselves. |
| A pair is locked in the studio of a configured server ("needs Meteora badge") | Expected: a DLMM Pro launch pool keeps its fees in the pair token only for SOL, USDC, or a token Meteora has badged. See `docs/dlmm-launch.md`, "Pair tokens". The sample server does not check badges. |
| No trader directory | Raw wallet-linked directories were removed. The local app starts without a real directory; directory-backed actions are not a judge requirement. |
| Real wallet or deployment disabled | Intentional. Do not add a production key to get a demo action to succeed. |

To reset demo-only state, stop the demo and remove **only** `.data-demo/` after checking its path. It is generated locally and ignored by Git. Never delete an actual deployment data directory.

The original source includes separate configured execution, operator scripts and a reference Render blueprint. They are not covered by this setup. Read the original docs only as implementation context; some earlier setup examples assume private files not included here. Do not deploy the blueprint without a security review.
