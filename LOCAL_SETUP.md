# Local setup and acceptance checklist

## Choose a mode

| Mode | Dependencies | Local port | Data |
| --- | --- | --- | --- |
| `npm run tour` | Node only | 4180 | Synthetic inputs, pure source math |
| `npm run start:fixtures` | `npm ci` and `npm run build` | 4173 | Ember sample markets + local Parity and Basis providers |
| `npm run start:demo` | `npm ci` and `npm run build` | 4173 | Sample markets; no live desk providers |
| `npm run dev` | `npm ci` | 5173 UI / 4173 API | Sample markets with hot reload |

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

1. Confirm `/healthz` reports demo true and keeper false. With the combined fixture server running, run `npm run test:fixtures` in another terminal.
2. Check search, sorting, watchlist, grid/list, pair selection and launch preview. The launch must not send a transaction.
3. Visit `/parity` and `/parity/window`, select a row and inspect the size ladder, reference data and cap reasons.
4. Visit `/basis`, `/basis/SOL` and `/basis/carry`, explore book costs and modeled risk, and check fixture labeling. Market session and risk labels can vary by clock and input.
5. Test responsive layout, theme switching and keyboard navigation. Connecting a wallet is not required for this exercise.
6. Stop the fixture server, start `npm run start:demo`, and run `npm run test:local` in a second terminal. The test only targets an explicit local demo.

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
| No trader directory | Raw wallet-linked directories were removed. The local app starts without a real directory; directory-backed actions are not a judge requirement. |
| Real wallet or deployment disabled | Intentional. Do not add a production key to get a demo action to succeed. |

To reset demo-only state, stop the demo and remove **only** `.data-demo/` after checking its path. It is generated locally and ignored by Git. Never delete an actual deployment data directory.

The original source includes separate configured execution, operator scripts and a reference Render blueprint. They are not covered by this setup. Read the original docs only as implementation context; some earlier setup examples assume private files not included here. Do not deploy the blueprint without a security review.
