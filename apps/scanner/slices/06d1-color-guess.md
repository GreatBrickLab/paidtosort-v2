# Slice 6d.1: color guess, top-3 chips and "More colors" (audit A1 + A2)

Builder: Part Scanner v2. Written Nov 30 2026, off `main` at 3e8144f (#47). No migration, no binding, flag, money-gate or auth change.

## The problem (Chris's #1 blocker for real sorting)

`cardColorId` pre-picked the FIRST catalog color for the part, the chips were the first three in catalog order, every card said
"Check color", and there was no way to reach a fourth color. A Medium Azure plate pre-set to Black, and approving as-is wrote Black
to the lot and the BSX.

## What it does

1. **A guess from the crop, in the browser.** `public/scanner/js/shared/color-guess.js` is a port of the parked front end's
   `estimateColor` and `cropLab` (the Lab-distance idea is kept; the foreground blob, the hue ranking for colored parts, the
   gray rules and the printed-part rule are the same). It reads the crop file that is still in memory just before it is sent.
   **Untouched pixels:** the crop is decoded at its own size and the analysis samples a stride grid of it (at most 240 samples a
   side): every sample is one real pixel, never a resize or a blend. A test makes a 1-pixel checkerboard of two colors and checks no
   third color ever appears. Nothing is sent anywhere new: the result rides in the existing card request's `meta`.
2. **The result is a ranking, not a single color.** The part is not known yet when the crop is read, so the browser ranks the
   whole palette (best 12 colors, each with a `fit` from 0 to 1, `exp(-distance / 40)` in 8-bit Lab) twice: once as an ordinary
   part and once as a printed part (its number has `pb`, `pr` or `pat`: judged by its lightest areas, never as a vivid color).
   The server stores both on the card's own `card.added` event as `color_guess` (about 700 bytes at most; `CardMeta` stays under
   its 2000-character cap), and re-reads them defensively (`cleanGuess`).
3. **The server limits it to the part's valid colors** (`src/scanner/color-guess.ts`, `colorChoices`): the guesses that exist for
   the part come first, best first, then the part's other colors in catalog order (no reading). The first is the starting color
   (`cardColorId`), the first three are the chips (`colors`, each with its fit as `score`). The browser never decides a color the
   Catalog does not allow. If the part is changed later (another pick, Edit part number) the same ranking is simply limited again.
4. **"Check color" only when unsure.** Constants, in `color-guess.ts`:
   - `SURE_FIT = 0.40`: the top color's fit must be at least this (a fit of 0.40 is a look about 37 Lab units from the palette color,
     roughly "the right family of color in odd light");
   - `CLOSE_RATIO = 0.80`: the runner-up's fit must be at most 80% of the top's, or the two are too close to call.
   A part that comes in exactly one color is never in doubt (with a guess present). No guess at all (part-out pieces, cards from
   before this slice) keeps the old behavior: catalog order and "Check color". Tapping a chip or a grid color still clears it.
   Covered by `color-guess.test.ts › Check color shows only when the guess is unsure ...` at the boundaries.
5. **More colors.** A chip after the three opens, inside the card (never a pop-up, L-20), a compact grid of every color the part
   comes in: dot and name, one real button each (`grid-color`, 44 px tall, visible focus), two to three columns at 390 px, capped at
   45% of the screen height (it scrolls inside if a part has many colors, and the scrolling region is focusable). The card view gains
   `valid_colors` (every valid color, alphabetical, `score` null). A tap uses the existing color edit, which the server still checks
   against the part's valid colors (`bad_color`); picking closes the grid, and a color picked there takes the first chip so the chosen
   color is always on screen. Opening the grid is screen-only: it writes nothing. The same overlay rule runs in the browser
   (`shared/cards.js`) and is kept equal to the server's by `cards-parity.test.js`.

## Things to know

- **The palette is the stand-in catalog's colors** (14 ids, hexes equal to `tokens.css`, kept equal by a unit test). A color the
  palette does not list is never guessed; it is still in More colors, and a part whose valid colors are all unlisted gets catalog
  order and "Check color". When Parts and Orders' real color list arrives, the palette needs its hexes (the swatches test already
  names which colors lack one).
- **Stocked-first tiebreak:** not done. The ranking has no ties worth breaking, and putting stock in front of a closer color would
  hide the guess. Easy to add to `colorChoices` if Chris wants it.
- **Wanted and orders now follow the guess color.** A card's wanted or open-order match uses its color, so a crop that looks like
  the wanted color now matches where the first catalog color did not. Two existing e2e tests changed for this reason: the finish and
  a11y flows use a new `SAME_COLOR` picture (two parts of one color, so they still add up to one lot), and the T16 layout test now meets
  a wanted card, which exposed a doubled gap above its note (`.plain + .muted` margin inside a card): fixed in `scanner.css`.
- **Crop reading order:** crops are read one after another so the naming requests go out in the order the crops were queued.
- Contract: `ScannerCard.valid_colors` is new, and `ScannerColor.score` is now described. `ScannerCreateCardForm.meta` is a JSON text;
  as first published in 6d.1 it only named `color_guess` in a description string, and the `ScannerColorGuess` component was not in the
  published spec. That was wrong in this note and in the spec; 6d.2 publishes `ScannerCardMeta` and `ScannerColorGuess` as components and
  points `meta` at them (`contentSchema`). The guess holds up to 12 ranked colors (plus a second 12 for printed parts); "top 3" is only the
  response chips (`colors`).

## Tests

- `tests/color-guess.test.ts`: LOCK color-prepick-from-guess, LOCK color-more-lists-valid, LOCK color-outside-valid-rejected
  (route, event log, and a valid color outside the top three), the unsure thresholds, a guess for colors the part doesn't come in,
  storage and 400s, the printed ranking, defensive re-reading.
- `web/tests/unit/color-guess.test.js` (palette equals tokens, clear colors, gray unsure, original pixels, flat crop),
  `identify-queue.test.js` (read once, resend and retry keep it, unreadable crop still sent), `cards-parity.test.js` (More colors).
- `web/tests/e2e/color-guess.spec.js` at 390 for a sorter and an admin: guessed start, chips, grid with exactly the part's colors,
  no overflow, 44 px taps, no duplicate actions, card layout, axe, pick then Approve then reload, and the unsure case.
- A&S's optional #47 note: `fig-completion-slots.test.ts` locks `!c.held` in `foundPieces`.

## Results: 6d.1

`npm run check` green (spec, spectral, typecheck, 648 vitest passed + 1 skipped, bundle, gitleaks clean). Full local e2e: 120 passed. Merged platform spec is current (`--check`).
