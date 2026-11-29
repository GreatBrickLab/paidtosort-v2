# Slice 6a.1: try the minifig search when the parts search finds nothing

Builder: Part Scanner v2. Written Nov 29 2026, on `main` `f0baa0fb` (#29). No migration, no deploy. Preview only showed "Naming found no match" for a minifig, because the page always asks the parts search and that search returns nothing for a fig.

## What it does

- A parts answer of no match, or a top score under 0.30, tries the minifig search **once** on the same crop, then stops. No loop.
- That fig answer is kept only when it would be auto-picked (L-10: top score at least 0.70, and not within 0.05 of the next) and the top match is a minifig. Otherwise the card stays no match. A recognizer error is still an error, never "no match".
- **This is a minifig** on a part or no-match card sends that box's crop, still in memory on this device, to the minifig search once. After a reload the picture is gone, so the button is not shown.
- A fig row does not show the empty color dot for color 0.
- Sorters still see no values.

## Results

Local, Nov 29: spec (23 paths), spectral clean, typecheck, `npm test` (521 passed, 1 skipped), bundle:pages, gitleaks (no leaks), merge-platform-spec up to date. Full e2e (Chromium): 103 tests, the Parts We Need card was showing "This is a minifig" and that one test failed; a wanted part can only be set aside, so the button stays off that card. Re-ran that test: passed. The four fig-search tests passed, including axe at 390 and 1280.

When the naming cap is already full, the minifig try does not go out. The parts answer stands and the card is still saved.
