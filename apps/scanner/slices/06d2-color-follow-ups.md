# Slice 6d.2: A&S and API Manager follow-ups to 6d.1

Builder: Part Scanner v2. Nov 30 2026, off `main` at 599c603 (#48). No schema (database), binding, flag, money-gate or auth change.

## A&S #48

- **L1: `LOCK color-check-thresholds`** (`tests/color-check-thresholds.test.ts`). The 0.40 top fit and the 0.8 runner-up rule are written
  as plain numbers (0.4 and 0.39; 0.72 and 0.73; a tie; an out-of-set color is neither top nor runner-up; an unknown algo), not read from
  the exported constants. Checked by mutation: turning the runner-up rule off fails it, and so does `CLOSE_RATIO = 1.01`.
- **I1: a11y.** After a color is picked from More colors the grid closes and focus moves to the chip that now shows it pressed (the first
  chip), not to the card heading. Every pressed chip (colors, and Hold's missing-piece chips) now has a check mark before its name, so
  "pressed" is not shown by color alone (WCAG 1.4.1). The mark is CSS only and is empty text for screen readers.

## API Manager review of #48

- **B1: published contract.** `ScannerCardMeta`, `ScannerColorGuess`, `ScannerRankedColor`, `ScannerStoredColorGuess` and
  `ScannerCardAddedPayload` are components. `ScannerCreateCardForm.meta` is `type: string` with OpenAPI 3.1 `contentMediaType:
  application/json` and `contentSchema: {$ref: ScannerCardMeta}` (it stays a plain form field, not a file part, so no `encoding` is
  claimed). The generated spec is checked by a test. Slice doc 06d1 is corrected.
- **B2: provenance.**
  - `color_guess.algo` is **required** (lower-case name, `gbl-lab-v1` for the staff browser). The palette, the `exp(-d/40)` fit and the printed
    rule are part of the name; a test pins the client's name to the server's list.
  - The server stamps `source: client` on the stored guess; a request that sends `source` is a 400 (the schema is strict).
  - Thresholds (`SURE_FIT` 0.40, `CLOSE_RATIO` 0.8) apply only to known algos. Another algo still orders the chips and picks the starting
    color, but the card always says "Check color". A single-color part is "sure" only with a known algo too.
  - `color_source` (`sorter` | `guess` | `catalog`, null for minifigs and cards with no part) is on `ScannerCard`, on the JSON export's lots, and
    in the CSV as a last column `Color source`. A lot built from several cards carries the weakest (catalog, then guess, then sorter). BSX is
    unchanged (BrickStore has no field for it). Old stored events with no `algo` read as unknown.
  - **Whether a confident guess may hide "Check color"** is pending Chris and A&S: it sits behind one server constant,
    `GUESS_MAY_HIDE_CHECK_COLOR` in `color-guess.ts` (default `true`, as since 6d.1). Setting it to `false` keeps "Check color" on every card
    the sorter has not touched. Tested through `checkColorShown(..., mayHide)`.
- **N1:** a ranking with the same color twice is a 400; stored guesses are also de-duplicated when read (first entry wins).
- **N2:** documented: entries for colors the named part does not come in are ignored; if none remain, catalog order and "Check color".
- **N3:** `ScannerColorId` (described, used for every `color_id`).
- **N4:** a "Behavior changes while in draft" paragraph in the spec description. The version stays `0.1.0-draft1` (undeployed draft).
- **N5:** `fit`, the palette, the thresholds and the printed rule are described on `ScannerColorGuess`, `algo` and `fit`.
- **N6:** `ScannerCardAddedPayload` documents the `card.added` payload including the stored guess; `ScannerEvent.payload` points to it.
- **N7/N8:** unknown keys are rejected and a malformed `color_guess` fails the whole card request (400 `invalid_request`); kept on purpose and
  documented on the route, `ScannerCardMeta` and `ScannerColorGuess`.
- N9 (info): the guess is stored on fig cards too and not used; documented on `ScannerCardMeta`.

## Tests

`color-check-thresholds.test.ts` (LOCK), `color-guess.test.ts` (provenance and algo required, the algo name agrees between browser and server,
unknown algo, the one constant, `color_source` on cards and in exports, duplicates and `source` refused, the published components),
`bsx.test.ts` (CSV column, JSON field), and the 390 e2e (focus on the pressed chip, check mark only on the pressed chip).

## Results: 6d.2

`npm run check` green (spec, spectral with no warnings, typecheck, 655 vitest, bundle, gitleaks clean). Merged platform spec is current (`--check`). Full local e2e: 120 passed.
