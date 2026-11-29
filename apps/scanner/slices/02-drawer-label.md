# Slice 2: drawer label and the batch screen, no photos yet

Builder: Part Scanner v2. Written Nov 28 2026. Based on `main` at `f9c48ce` (PR #4 merged).
**Verified locally only**: the real scanner app on an in-memory local D1 with the test-only fake verifier, plus
`wrangler pages dev public` as shipped (every scanner call refused, `_headers` applied by Pages). **Not checked on
preview**: no deploy was made, and preview needs A&S's real verifier and the proposed tables first.

No deploy, no migration applied, no secrets, no IDs, no catalog or price data in this file.

## What a person can do

1. From the batch list, tap **New batch**. The New batch screen asks only Used or New, shows the name the batch will
   get, and fills the rest of the screen with "How a batch works" (Chris, Nov 24 9:31 AM: keep the New batch screen,
   but fill the empty space; 9:45 AM: step 2 approved). With an open batch, it says so and offers **Resume** instead.
2. **Start batch** opens the batch screen. One list: drawer dividers, then the live edge with the next step.
3. Scan a drawer label with a barcode reader (it types the label and presses Enter) or type it: `3d` shows as `3D`.
   The field stays focused and empty for the next scan.
4. Scan another label: a new divider, on the same page. There is no drawer form or drawer page. Scanning a drawer
   already in the batch makes it current again ("Back in drawer 3D.") without a second divider.
5. A label that can't be a drawer code is refused in place with the rule, and nothing is sent.
6. Reload, or open the same batch on a second device: the same drawers, in the same order, the same current drawer.
   A second device that is already open shows new drawers within about 5 seconds.
7. The sync line under the drawers (and the same words in the top bar) always says where things stand:
   "All changes synced · 6:48 PM", "2 changes waiting · sending", "Offline · 2 changes waiting, kept on this
   device", "Not sent: The scanner is busy (503). · 1 change waiting" with **Try now**, or "Signed out · …" with
   **Sign in again**. It never says synced while anything is waiting.
8. Team and admin can open another sorter's batch read-only. A sorter who guesses another sorter's link gets
   "We couldn't find that batch".

## How it works

- `public/scanner/js/batch-log.js` is the only module that touches IndexedDB. IndexedDB holds only this device's
  outbox (events not yet acknowledged by the server, never images) and the device id. The screen shows
  `reduce(server events + outbox)`.
- Labels are sent as `drawer.opened` events to `POST /batches/{id}/events`. Each event's `client_event_id` is its own
  idempotency key, so a resend after a lost reply is acknowledged as a replay, not stored twice. New events are
  pulled with `GET /events?after_seq=`. The page polls every 5 seconds and right away when the tab comes back or
  the device goes online.
- One reducer: `public/scanner/js/shared/reducer.js` mirrors `src/scanner/reducer.ts` for everything the screens show
  so far. `reducer-parity.test.js` runs both on the same events and on the same drawer labels.
- Camera barcode reading (`scan-label`) and the dock's `new-drawer` / `cancel-drawer` moved to slice 3 in ACTIONS.md:
  in this slice the drawer field is always on the live edge, and a hardware barcode reader already works through it.

## A&S notes in this PR (auth code, A&S review)

- `requireRole` is now an allow-list: only `sorter`, `team` and `admin`. Any other role (pending, declined, unknown,
  empty, wrong case) gets 403 `forbidden` with `need: "role"`. Test: `cookie-auth.test.ts › requireRole is an allow-list`.
- `proposed-schema/0001_scan_tables.sql`: `owner_user_id`, `processed_by` and both `user_id` columns are now
  `BETWEEN 1 AND 64`. This is a file for review only; nothing was applied. Test: the local D1 refuses an empty and a
  65-character id in each batch column.
- `public/_headers` (static pages only; Pages does not apply it to `/api/*`):
  - every static page: HSTS, nosniff, `X-Frame-Options: DENY`, Referrer-Policy, CORP `same-origin`,
    `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and
    `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:;
    connect-src 'self'; font-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none';
    frame-ancestors 'none'; object-src 'none'`;
  - `/scanner/*`: `! Permissions-Policy` detaches the site-wide one, then `camera=(self)`; plus `X-Robots-Tag: noindex`.
  - Checked under `wrangler pages dev`: scanner pages get exactly one Permissions-Policy (`camera=(self)`), other pages
    `camera=()`, API replies keep their own headers. Web Boss's home and docs pages load with no CSP errors.
  - The camera slice will need `media-src` (and maybe `worker-src 'self'`) added to the scanner CSP; that change will
    come back to A&S.

## Checklist (real results)

| Check | Result | Where |
|---|---|---|
| Airplane mode: label queued, line says "N changes waiting", then synced | PASS ("Offline · 2 changes waiting, kept on this device", then "All changes synced"; reload keeps both drawers) | `batch-screen.spec.js` T11 airplane mode |
| Server down: change survives a reload on the device, then sends once | PASS (503 shown with the real reason and Try now; after reload the divider is still there; one stored event) | T11 server down; `batch-log.test.js` |
| Second device shows the same drawers | PASS (and a drawer added on device 2 appears on device 1 without a reload) | T1 |
| `3d` shows `3D`; another label adds a divider; no form page | PASS | T17 |
| Only the batch log touches IndexedDB | PASS (grep check) | `structure.test.js › indexedDB only in batch-log.js` |
| Every action unique and listed (T8) | PASS on the New batch, batch, offline and not-found states | T8 |
| Nothing covers a control, no sideways scroll | PASS at 390 and 1280 | T6/T7 |
| axe clean at 390x844 and 1280x800, light and dark | PASS: 0 findings and 44 px taps in 9 new states (new batch, already open, empty, drawers, bad label, offline, sync error, read-only, not found) plus the 7 slice 1 states | `a11y.spec.js` |
| No console errors (including CSP violations) | PASS in every e2e test | all specs |
| New batch screen kept (Chris) | PASS | `batch-screen.spec.js › NB …`, L-01 |

Commands run on the builder's machine (Nov 28 2026):

| What | Result |
|---|---|
| `npm run check` in `apps/scanner` | spec, Spectral 0 warnings, tsc, vitest **345 passed, 1 skipped**, bundle rebuilt, gitleaks clean |
| `npm run e2e` in `apps/scanner` | **33 passed** (29 local, 4 shipped); 4 more full runs clean. One earlier full run had a single failure in the airplane-mode test at 45 ms (before the test body ran) that did not repeat in 7 runs; the test reset now fails loudly so a repeat names its cause |
| Repo `check` job steps | gitleaks `git` and `dir` clean; Redocly valid (the same 7 warnings as `main`); merged spec up to date; contract test PASS |

## Screenshots

64 full-page screenshots (16 states × 390/1280 × light/dark) from `SHOTS_DIR=<dir> npm run e2e`, attached to the PR,
not committed.

## Open items

| Item | Owner | Note |
|---|---|---|
| Real verifier, preview tables (Chris's typed OK), preview deploy | A&S, Web Boss | Needed to check slices 1 and 2 on preview. |
| `_headers` review | A&S | Before the camera slice. |
| `session_cookie` OpenAPI scheme | Web Boss | A&S says it is safe to publish. It is still left out, because the cookie's name contains the auth library's name and Web Boss's rule (and test) keeps vendor and tool names out of the public spec. One word from Web Boss and it goes in. |
| Cards in the list, photo markers, "N left" | Builder | Slices 3 and 4. |
