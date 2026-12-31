# Implement AUVREN paper trading and educational credits on Workers and D1

Proposed base `main` and head `feat/auvren-mini-app`.

## Summary

- Build the nine connected mobile views, supplied Aperture identity and an adapted Blacknest navigation and component suite.
- Verify Telegram launches, isolate demo sessions, enforce account boundaries and guard API requests.
- Persist atomic simulated fills, equity snapshots, watchlists, credits, notifications, preferences and quota-controlled educational conversations.
- Add deployment packaging, local D1, a read-only GitHub Actions workflow and a separate launch checklist.

## Verification

Run `pnpm verify` on the candidate, then the optional WebKit smoke suite. See the README and deployment guide for prerequisites. Tests use synthetic Telegram launches, simulated quotes and no hosted model.

## Review gates

The original remote had no commits. The local base is an empty initialization commit. Before publishing, recheck remote refs and obtain explicit approval for public distribution of the supplied vectors. If the remote remains empty and initialization is approved, publish the empty base first, then the implementation branch and a draft PR. If someone initialized the remote in the meantime, reconcile with their history without force-pushing. This PR does not authorize merging, deployment, enabling paid services or enabling hosted inference.

Real Telegram devices, target account billing and production behavior still require launch checks. No bot token or production database ID belongs in the diff.
