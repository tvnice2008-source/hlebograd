# AGENTS.md — Hlebograd

## Project overview

Hlebograd is a browser-based 2D town/production game with an offline client and optional online services. The repository currently uses a deliberately small stack: static HTML, CSS and browser JavaScript, plus a Cloudflare Workers backend. Do not assume this is a React or TanStack application.

## Repository map

- `public/index.html` — application shell, page structure, navigation, dialogs and DOM elements referenced by the client.
- `public/styles.css` — all application styling and responsive layout.
- `public/game.js` — main browser game implementation. It is a classic browser script wrapped in an IIFE; it owns local state, save normalization/migrations, game rules, production/economy, room interactions, rendering, UI event handlers and online client calls. Keep it compatible with the existing DOM and classic-script loading.
- `src/index.js` — Cloudflare Worker entry point. It serves static assets, routes `/api/*`, implements account/session and cloud-save behavior, and exports the `TownRoom` Durable Object used for room presence, movement and chat.
- `schema.sql` — Cloudflare D1 schema for users, sessions, scores, cloud saves and rate limits.
- `wrangler.toml` — Worker entry point, static asset binding, D1 binding, Durable Object binding/migration and scheduled cleanup trigger.
- `tests/smoke.test.mjs` — Node.js built-in test suite. Tests read repository files and check syntax and important client/server invariants.
- `.github/workflows/smoke.yml` — GitHub Actions workflow. Runs `npm run check` and `npm test` on pushes and pull requests.
- `README.md` — release notes and current project behavior.
- `ROADMAP.md` — shipped features and development history.
- `GAME_AUDIT.md` — detailed historical audit; consult it when working on previously identified gameplay issues, but verify findings against current code before acting.
- `public/city-expansion-*.html` — historical/standalone expansion snapshots. Do not treat these as the active app entry point unless a task explicitly targets them.

## Runtime and commands

The project is an ES module package (`package.json`) and currently declares these scripts:

- `npm run check` — syntax-checks `public/game.js` and `src/index.js` with Node.
- `npm test` — runs the Node built-in test suite.
- `npm run dev` — starts Wrangler local development.
- `npm run deploy` — deploys the Worker. **Never run this unless the user explicitly authorizes a deployment.**

GitHub Actions uses Node.js 22 and runs the check and test scripts. There is no need to invent a separate test framework or add dependencies for simple tests; prefer `node:test` and `node:assert/strict` unless the project requirements change.

## Architecture and data flow

### Browser client

The browser loads `/index.html`, which loads the versioned `/styles.css` and `/game.js` assets. The game client is currently a large, single-file IIFE rather than a module/component tree. Before changing it:

1. Search for the state field, function, DOM id, API route or event handler involved.
2. Read the full surrounding function and its callers/callees.
3. Check save normalization and migration code if persistent state is involved.
4. Check rendering and event binding paths if a UI control is involved.
5. Update or add a regression test for the behavior.

Do not split or wholesale-rewrite the client as part of an unrelated fix.

### Worker and online services

`src/index.js` is the Worker entry point. It handles JSON API routes including registration, login/logout, current-user/time lookup, leaderboard, cloud saves and WebSocket room upgrades. Static requests are passed to the `ASSETS` binding. The `TownRoom` Durable Object manages connected players, presence broadcasts, movement validation and room chat.

D1 is accessed through the `DB` binding. Its schema is in `schema.sql`. The `TOWN_ROOMS` Durable Object binding and class migration are configured in `wrangler.toml`.

Keep client and server contracts aligned. For API changes, inspect both the client call site and Worker route, including status codes and error handling. For schema changes, update `schema.sql` and provide a safe migration/rollout plan; do not assume production D1 is automatically migrated by a code change.

## Safety and compatibility rules

- **Protect player progress.** Do not reset, discard or silently overwrite local or cloud saves. Preserve backward compatibility with existing saves; add explicit normalization/migration logic for new fields and test old-save behavior.
- **Preserve cloud-save conflict handling.** The server uses an expected revision (`expectedUpdatedAt`) to prevent stale clients from overwriting newer cloud data. Do not bypass this optimistic-concurrency check.
- **Do not trust the browser for competitive state.** Client-reported sales/events can be forged. Do not re-enable score writes or treat client values as authoritative without a server-validated transaction design.
- **Keep economy changes intentional.** Production rates, costs, stock limits, logistics, wages, sales and rewards interact. Avoid changing balance formulas while fixing unrelated UI or infrastructure bugs. For balance changes, identify all affected paths and add tests.
- **Respect enterprise stock boundaries.** Track resource location correctly (city reserve, enterprise warehouses and shipments in transit); do not sum these into one usable stock unless the game rule explicitly requires it.
- **Validate multiplayer input server-side.** Room, coordinates, movement cadence, chat length and message types must remain checked by the Worker/Durable Object. Never rely only on client-side validation.
- **Keep secrets out of the repository.** Never commit API tokens, passwords, private keys, production credentials or local `.dev.vars` files. Do not expose player credentials or session tokens in logs.
- **No unrequested production changes.** Do not run `npm run deploy`, change Cloudflare production bindings/data, or perform destructive D1 operations without explicit user approval.
- **Avoid unrelated changes.** Make the smallest focused patch possible. Do not reformat or rewrite large generated/monolithic files unnecessarily.

## Verification checklist

Before considering a code change complete:

1. Run `npm run check`.
2. Run `npm test`.
3. Add a focused regression test for the bug or behavior changed, where practical.
4. Review the diff for accidental save resets, balance changes, secret exposure, unrelated edits and deployment configuration changes.
5. Report exactly what was changed and which checks actually passed. Do not claim that a browser playtest, production deployment or live Cloudflare behavior was verified unless it was actually performed.

## Working with Git

- Work on the requested feature branch, not directly on `main`.
- Keep commits small and descriptive.
- Prefer pull requests for review before merging to `main`.
- Never force-push or rewrite shared history unless explicitly requested.
- A successful GitHub Actions run verifies the configured automated checks; it does not prove that the game was manually playtested in a browser.
