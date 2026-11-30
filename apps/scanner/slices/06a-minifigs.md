# Slice 6a: minifig cards (Keep as fig, Part out, Hold)

Builder: Part Scanner v2. Written Nov 29 2026, on `main` after #25 (`e51fe1a6`). Chris has not picked an order for the rest of slice 6, so this is the first feature: the minifig card. The server routes were already there. No migration, no deploy.

## What a sorter sees

An undecided minifig card (item type M, ready to check) offers **Keep as fig**, **Part out**, **Hold: a piece is missing**, Drop and Unknown. There is no Set aside and no Approve. A fig that still needs a pick only offers Drop and Unknown, same as any other card.

- **Keep as fig** approves it, through the same event log as Approve. The thin row says "Kept as fig" and has Reopen.
- **Part out** calls `POST /cards/{id}/part-out`. The fig's known pieces become cards in the same photo box, right under it, labeled "Piece of a parted-out fig" (no picture of their own: "Fig piece"). The fig says "Parted out: its pieces are below" and has no Undo. The server refuses reopening a parted-out fig.
- **Hold** calls `POST /cards/{id}/hold` with reason `missing_piece`. The thin row says "Held: a piece is missing" and has Undo. Admins already see held figs on the finds list.
- Offline, both routes say "Parting out and holding need the server. Try again when you are back online." and change nothing. The event log refuses these two on purpose (`route_only`), because Hold carries `held` and Part out creates cards.

Team and admin see "As a fig: … · Parted out: … · Suggested: keep as fig / part out" from `card.minifig`. Sorters get `minifig: null` and see no money. The stand-in fig `cty0001` is $4.50 as a fig and $8.30 parted out, so the suggestion is part out.

## The test server

Part-out writes four events in one go. On this D1 build that write deadlocks if a card-list read is in flight, and the request never returns. `tests/helpers/local-server.ts` now runs one request at a time. The vitest harness was already one call at a time, which is why its part-out tests passed.

## Tests

`web/tests/e2e/minifigs.spec.js` (L-47): the three choices and the offline refusal, pieces under the fig, reload, team values against a sorter on the same batch, and axe plus 44 px taps at 390 and 1280.

The test recognizer has a `fig` answer (`cty0001`).

## Results

Local, Nov 29: spec, lint:spec, typecheck, `npm test` (505 passed, 1 skipped), bundle:pages (unchanged), gitleaks (no leaks),
merge-platform-spec `--check`. Full e2e (Chromium): 97 passed.

Later: a parted-out fig now has Undo part out (slice 6c.1, L-53; see `06c-minifig-value-undo.md`).
