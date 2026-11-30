# Slice 6b: Held figs (the finds list)

Builder: Part Scanner v2. Written Nov 29 2026, on `main` after #27 (`6a034ffd`). Web Boss picked this next, so Hold's "admins see it on Held figs" has a list. No migration, no deploy. The parted-out fig still has no Undo (L-47); that waits on Chris.

## What it is

`GET /scanner/finds?type=held` was already in the spec. This slice is the page.

- Team and admin (`batches:read_all`) get a **Held figs** link on the batch list and the list at `/scanner/finds`. Each row is the fig, "Held: a piece is missing" (or "Held"), the drawer, the batch, and Open, which goes to that batch.
- A sorter gets no link. Opening the page shows "Held figs is for the team" and does not ask for the list. A 403 from the server does the same and shows no rows.
- The find has no amount, so the page shows none and does not format one.
- Parts We Need (`type=parts_we_need`) stays on the server for its own slice.

## Tests

`web/tests/e2e/finds.spec.js` (L-48): sorter closed, team and admin see the held fig and can open its batch, no money on the list, axe and 44 px taps at 390 and 1280 for the list and for the sorter's closed page.

## Results
Unit and spec checks, gitleaks and the bundle are clean. The full browser suite passed (99 tests, 4.5 minutes), including `finds.spec.js` and the finish axe tests. No schema change was needed.

Also in this PR (A&S follow-up on #28): `api.js` `call()` now ends a request that never answers, using `AbortSignal.timeout` at 25 s (60 s for a photo upload on a slow link) and a timer fallback where the browser lacks it. The result reads "Still saving, try again." (status 0, code `timeout`), so Finish clears "Finishing…" and the buttons come back. Unit tests: `api.test.js` (timeout, 25 s and 60 s limits, fallback, real offline unchanged) and `finish-flow.test.js` (a hung finish call).

Later: a parted-out fig now has Undo part out (slice 6c.1, L-53), so L-48 no longer says it has none.
