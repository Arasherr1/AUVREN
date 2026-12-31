# Implement AUVREN paper trading and educational credits on Workers and D1

Proposed base `main` and head `feat/auvren-mini-app`.

## Summary

- Build the nine connected mobile views, supplied Aperture identity and an adapted Blacknest navigation and component suite.
- Keep the page headers clear of demo badges. Mark simulated data alongside prices and explain the practice order before confirmation.
- Verify Telegram launches, isolate demo sessions, enforce account boundaries and guard API requests.
- Persist atomic simulated fills, equity snapshots, watchlists, credits, notifications, preferences and quota-controlled educational conversations.
- Add deployment packaging, local D1, a read-only GitHub Actions workflow and a separate launch checklist.

## Verification

Run `pnpm verify` on the candidate, then the optional WebKit smoke suite. See the README and deployment guide for prerequisites. Tests use synthetic Telegram launches, simulated quotes and no hosted model.

## Review gates

The repository started empty. The base is an initialization commit without application code. This change is for review only. Merging and public deployment require separate approval. Keep hosted inference disabled until eligibility and billing have been verified.

Real Telegram devices, target account billing and production behavior still require launch checks. No bot token or production database ID belongs in the diff.
