# API and integration guide

The Node HTTP server is the same-origin application backend. Use the local fixture or sample launcher, not a configured production service. `GET /healthz` is the readiness check. The app expects the API beneath `/api/solana/` and the SPA routes served from the built `dist/` folder.

| Local read route | Purpose |
| --- | --- |
| `/healthz` | Application mode, keeper state, release |
| `/api/solana/markets` | Sample or configured market list |
| `/api/solana/quotes` | Quote pair and economics configuration |
| `/api/solana/parity` | Parity board and reference/session details |
| `/api/solana/parity/status` | Provider, fixture and census status |
| `/api/solana/parity/asset/NVDAx` | Fixture token-specific details |
| `/api/solana/parity/window` | Window simulation and decisions (query parameters in module docs) |
| `/api/solana/basis` | Basis desk, markets and funding |
| `/api/solana/basis/market/SOL` | Market-specific details |
| `/api/solana/basis/status` | Provider and demo status |
| `/api/solana/basis/carry` | Carry simulator and ranking |

Example on the running fixture server:

```bash
curl http://127.0.0.1:4173/healthz
curl http://127.0.0.1:4173/api/solana/parity
curl http://127.0.0.1:4173/api/solana/basis
```

Windows PowerShell users can use `Invoke-RestMethod` or `curl.exe`. The offline tour intentionally implements none of these APIs. Synthetic providers are wired through the original test helpers, not remote services. See [Parity docs](parity.md), [Basis docs](basis.md), and the code for exact field shapes and guard semantics. No live signing or administrative requests are part of this guide.

## Optional components

`paybox-plugin/` has a separate package and lock. Its source, documentation and tests are included, but installation/compilation and service registration were not verified in this release preparation. Do not use a funded wallet or connect a live agent for judging. Rust programs and test harnesses are kept in `programs/`; the app demo uses the JavaScript/TypeScript project and does not deploy Rust binaries. Third-party dependencies and their licenses must be reviewed before redistribution.
