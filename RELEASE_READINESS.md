# Hlebograd — release readiness review (0.37.8)

**Status: not yet approved for unrestricted public launch.** The current branch has useful hardening, but several product and operational decisions must be completed before inviting a large public audience.

## Verified in this review

- The live site currently identifies itself as **0.37.5**. Its HTML, client JavaScript and stylesheet match the corresponding repository files byte-for-byte. The 0.37.8 changes are on `ai-development` only and have not been deployed.
- Live read-only checks returned HTTP 200 for `/api/time`, `/api/me` and `/api/leaderboard`. This is a basic availability check, not a full account or gameplay test.
- The current branch adds a limit of 40 active WebSocket connections per room and 3 connections per account per room.
- The Worker adds baseline security headers and a Content Security Policy to HTML responses, including HTML returned by the SPA fallback.
- The local automated suite currently passes 64 tests. These include source-level regression checks and mocked Worker response tests; they are not a full end-to-end test against production D1 or Durable Objects.

## Release blockers / decisions

### 1. Global score submissions are intentionally disabled

The old score endpoint rejects new client-reported sale events because a browser can forge them. The visible leaderboard can still show historical data, but new scores are not being accepted.

**Before advertising a competitive leaderboard:** implement a server-authoritative transaction ledger that validates each sale and updates scores atomically. Do not restore trust in client-reported totals.

### 2. Password recovery is missing; account deletion is now available

The account card now includes self-service deletion. The server requires the current password, rate-limits attempts, and removes the account, all sessions, historical scores and cloud save in one D1 batch. The browser clears the session cookie; the local save remains on that device and the UI warns players to export it first.

There is still no password-reset flow or verified recovery channel. A player who forgets their password may lose access to the cloud save.

**Before public registration:** decide whether to add a verified recovery channel or clearly explain that forgotten passwords cannot currently be reset. Do not promise password recovery until it exists.

### 3. Publish a privacy notice and support contact

The service handles account usernames, password hashes, session records, cloud-save/game progress, public leaderboard profile fields, and IP-derived rate-limit data. Room presence and chat are broadcast to connected players; chat messages are not written to the D1 schema.

The public leaderboard exposes profile/gameplay fields such as nickname, level, production totals and achievements. Explain this to players before they register.

**Before public registration:** publish a privacy notice that identifies the service operator, explains what is collected and why, names the relevant hosting/storage providers, describes retention/deletion, and gives users a contact for privacy and support requests. The operator/contact details must be supplied by the project owner; they must not be invented.

### 4. Verify database backup and restore

The repository contains the D1 schema and scheduled cleanup for expired sessions/rate-limit rows, but this review did not verify a production backup schedule or a successful restore.

**Before public launch:** confirm the Cloudflare D1 backup/PITR configuration available to this account and perform a documented restore rehearsal on a non-production database. Never test destructive restore steps on the live database.

### 5. Complete a real browser acceptance pass

The automated tests do not replace these manual flows:

- Register a new account, sign in, sign out, sign in again, and rename the player.
- Create progress, reload, sign in from another browser/device, and confirm the cloud save is restored.
- Trigger a stale-save conflict from two sessions and confirm neither copy is silently overwritten.
- Open each building and perform its basic actions; verify production, warehouse limits, logistics, enterprise purchases and sales.
- Connect two separate accounts to the same room; test movement, chat, disconnect and reconnect.
- Verify mobile layout and touch controls at narrow widths, including 360 px and 390 px.
- Confirm errors are understandable when the network is unavailable or the account session expires.

### 6. Run a small load and abuse test

Test expected concurrent players, repeated room reconnects, rapid chat messages, invalid movement, oversized messages and repeated account/API requests. Confirm the new room caps behave as intended and monitor Worker/D1 usage. Do not run destructive or high-volume tests against production.

## Deployment checklist (requires owner approval)

1. Close the account, privacy, backup and leaderboard decisions above.
2. Run `npm run check` and `npm test` on the exact commit intended for release.
3. Review the diff and merge `ai-development` to `main` through a pull request.
4. Confirm any D1 schema changes and migrations separately; this release currently does not require a schema migration.
5. Obtain explicit approval before deploying the Worker to Cloudflare.
6. After deployment, verify the build version, CSP/security headers, account/API health, cloud save behavior and room connection behavior.
7. Keep a rollback commit and a verified database recovery path available.

## Important scope note

No production Worker deployment, D1 mutation, account creation or player-data change was performed during this review. The live site remains on its previously deployed build until the owner explicitly approves a deployment.
