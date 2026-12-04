# Public-review preparation: verification status

Source version: `1.39.0-ui.332`. This report describes the cleaned public-review package, not the source archive's earlier test reports. Remote target was checked read-only and no repository mutations were performed.

## Results of this preparation

| Check | Result | Evidence / scope |
| --- | --- | --- |
| `npm run check:source` | PASS | Lockfile metadata, local vendor package, 2,448 local imports, 364 JS syntax checks, 17 required local graphics and app hooks |
| `npm run test:offline` | PASS | 99 passed, 0 failed on Node 22.16.0 (npm 10.9.2); original dependency-free tests plus new demo-environment and calculation tests |
| `npm run release:check` | PASS, scoped | Text patterns and forbidden filenames; six reviewed fixture/vendor exceptions; never prints matched secret text |
| SVG assets | PASS | Four new SVG files parse as XML |
| Offline tour HTTP | PASS | Loopback request to the exhibit and all required modules/assets returned HTTP 200; three non-allowlisted paths returned 404; POST returned 405 |
| Offline tour browser | BLOCKED | Chromium navigation to the local tour was blocked by the environment's browser policy. The HTTP and arithmetic tests are not a browser interaction pass. |
| Dependency installation | BLOCKED | Registry DNS resolution failed; `npm ci --offline --ignore-scripts` returned ENOTCACHED because required packages were not cached. Node 22 emitted a warning for the locked Pyth receiver declaring Node 24. |
| `npm run build` | BLOCKED | Actual compiler was invoked, but required dependencies such as Vite and React were missing; first error TS2688 (`vite/client`). No built `dist/` shipped. |
| `npm run check` | BLOCKED | Stops at TypeScript dependency errors; dependency-aware suite cannot be represented as passing. |
| `npm run start:fixtures`, individual fixture smoke suites, `test:fixtures`, `test:local` | NOT VERIFIED | Require installed dependency tree and built application. New combined launcher is provided but not executed end-to-end here. CI is configured to exercise these checks after publication, not evidence that they passed. |
| Rust/PayBox builds, configured provider reads, wallet signing, actual transactions | NOT RUN | No live credentials or funds were used. No assertion of security audit, production readiness, market data accuracy or execution success. |

## Packaging changes

- Retained application/engine source, locked dependencies, local SDK/vendor license, original regression tests, Rust programs, PayBox plugin and technical design documents.
- Excluded large raw historical API captures, basis diagnostic capture, both wallet-linked trader directory snapshots, previous verification logs and old operator/audit documents, obsolete checksum/manifest reports, build artifacts and local state. The original source README is labeled historical. Existing public chain addresses and synthetic fixtures remain, since they are part of the source/tests; screenshots are supplied historical examples, not current measurements.
- Restored a blank-sensitive-field `.env.example` and missing Parity example block; ignored actual environment files and private/generated material. The demo clears inherited application env and does not read local deployment files. The browser build uses a dedicated env directory and restricted public prefix. The reference deployment blueprint's keeper is off and its operator gateway value removed.
- Added combined fixture launcher, read-only smoke script, dependency-free tour and math tests, GitHub README/diagrams/graphs, manual publication guide and scoped CI. No project-level license was invented. No remote commits, release tags, or settings were changed.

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
npm run start:fixtures
```

Run `npm run test:fixtures` in a second terminal; then stop the fixture server. Separately run the original full checks and smoke tests as documented in the README. Record the results against the commit that is actually submitted. Do not copy previous logs or use real credentials to make a local check pass.
