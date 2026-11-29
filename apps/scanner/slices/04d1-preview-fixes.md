# Slice 4d.1: fixes from the preview retest of e051a4fc

Builder: Part Scanner v2. Written Nov 29 2026. Base: `main` at `e051a4fc` (#15). Separate from 4e (#16).

Web Boss's preview retest (deploy 13bc9fa6) found 3 regressions. There is no deploy, no setting change, no migration and no
API change; this is front end and tests only.

## 1. Names below the auto-pick cutoff (`ui/card.js`)

**What was wrong.** On Chris's mat photo, 3063b scored 70% and 3022 scored 67%, so both cards said "Check by hand" with no
part name.

**Fix.** A card now always shows the part naming found:

- the chosen part, or else naming's top match, with its "% sure";
- below the cutoff, a "check" mark next to the name, and the line "Naming isn't sure. Check it against the part, pick the
  right one below, or drop it.";
- the same on the compact rows, for example "74% sure · Check by hand", and on decided rows that have no pick.

Approve still waits for a pick (L-10, unchanged). New LOCKED L-41: a name we have is never hidden.

**The cutoff.** It is unchanged. Two rules on the server (`LOW` and `CLOSE` in `src/scanner/reducer.ts`) decide whether
naming pre-picks the part:

- the top score is under **0.70**, or
- the top two are within **0.05** of each other.

Either one sends the card to check by hand. This is Chris's Nov 23 R2 decision (LOCKED L-10). A part that may be wrong
is only checked by a person before it goes into a drawer and the inventory file if the card asks for it. That is why the
fix shows the name rather than lowering the line. Moving the cutoff needs Chris's word.

**Padding.** Crops are still padded 8%, the same as 4c (`CROP.pad`), from the original pixels: 1:1 at 1024 px or under,
never resized. On the same 500 px pixels of Chris's photo (decoded by Chromium), the new boxes are not tighter than 4c's:

| Part | 4c box | New box | New ÷ 4c area |
|---|---|---|---|
| Curved part | 80 × 54 | 83 × 54 | 1.04 |
| Mask | 90 × 112 | 91 × 112 | 1.01 |
| Clear panel | 121 × 108 | 142 × 137 | 1.49 |
| 2 × 2 plate | 60 × 65 | 59 × 67 | 1.01 |

So 3063b (the curved part) and 3022 (the plate) went to naming with the same context as before, give or take a pixel.
71% against 70% looks like naming varying near the 0.70 line, not lost context, so I left the padding at 8%. Raising it
to 12% is a one-line change (`CROP.pad`) if Web Boss still wants it.

## 2 and 3. Cut-off count and the false box (`shared/detect.js`)

**Cause.** Cropping the photo changes the mat's fitted background. The bright, washed-out part of the mat then sits far
enough from the fit to pass the color test, and its grain passes the edge test, so:

- a patch inside the photo became a box;
- patches along the edges became "cut-off parts".

**Fix.** Each group now gets two new numbers:

- **colorful:** the share of its pixels the mat can't explain by brightness alone. The test is "the mat, made brighter
  or darker, with the same tint" (new `toneTint` 14).
- **rim:** the median gradient along its outline, with the photo border left out.

A group counts as a part only if colorful ≥ 15% (`minColorful`), or its rim is at least 2× the crisp-edge threshold
(`rimContrast`; the threshold is itself max(40, 4 × the mat's grain)). The second rule is how clear and gray parts get
through. Cut-off parts pass the very same filters as boxes, plus the existing min area and the one-edge test from 4d.

Measured on the Chromium-decoded 500 px copies:

| Group | colorful | rim ÷ threshold | Result |
|---|---|---|---|
| Solid parts (4 photos) | 0.82–0.91 | 2.0–4.1 | part |
| Clear panel, whole and cut | 0.37–0.41 | 2.5–2.9 | part |
| False box on the panel crop (empty bright mat) | 0.00 | 1.3 | dropped (was a box) |
| False cut-off on the panel crop (bright mat at the bottom edge) | 0.00 | 1.4 | dropped (was "cut off") |

## Fixtures

The preview's images under `/workspace/gbl/paidtosort/v2-preview-shots/` couldn't reach this machine. So I made the same
cuts from the repo's copy of Chris's photo, which is 1500 px wide.

| Fixture | How it was made | Expected | Result |
|---|---|---|---|
| `chris-mat-4parts-20261128.jpg` (already in the repo) | Chris's photo | 4 boxes, 0 cut off | 4 boxes, 0 cut off |
| `edge-test-panel-cut-left.jpg` | Left side cut at x = 164, which is x = 440 on the full-size photo. Only the clear panel is sliced. | See note | 3 boxes, exactly 1 cut off (the panel), no box on the bright mat. Before the fix: 4 boxes and 2 cut off. |
| `edge-test-mask-cut-top.jpg` | Top cut at y = 170; only the mask is sliced. | 3 boxes, 1 cut off | 3 boxes, 1 cut off |

**Note on the panel crop.** It keeps 3 whole parts (curved part, mask, plate), so it expects **3** boxes, not the 2 in
the brief. The preview's crop may have been framed differently. Please drop the preview's two `edge-test-*.jpg` files
into `web/tests/fixtures/` (or send them) and I'll add them with their own expected counts.

## Tests

| Test | What it proves |
|---|---|
| `cards.spec.js › below the auto-pick cutoff the card still shows the top match, its % and "check"; never a hidden name` | A 67% match and a close top two show "3022 Plate 2 x 2 check" / "3023 Plate 1 x 2 check" and their % (big card and compact row). A pick still comes before Approve. Fails on the old card. |
| `finder.test.js › a washed-out bright patch of grainy mat is not a box …` | Fails on the old finder (it made a box). |
| `finder.test.js › a washed-out patch at the photo edge is not a cut-off part; the one real cut-off part is counted once` | Fails on the old finder (2 cut-offs). |
| `finder.test.js › a gray part on a gray mat (only darker, same tint) is still found by its crisp outline` | The rim rule keeps parts that differ only in brightness. |
| `camera.spec.js › the 3 whole parts get boxes, exactly 1 part is cut off, no box on the empty bright mat` (panel and mask crops) | The panel crop fails on the old finder. |
| `camera.spec.js › Chris's real mat photo … gets exactly 4 boxes …`, plus all earlier finder tests | Unchanged and still passing. |

## Results (local, Nov 29)

- `spec`, `lint:spec`, `typecheck`, `npm test` (467 passed, 1 skipped), `bundle:pages`, `gitleaks` (no leaks) and
  `merge-platform-spec.mjs --check` all pass.
- `npm run e2e`: 78 passed (3.3 min). The new cards test also passed 8 of 8 repeats.
- Preview: not run by me (no deploy). On preview, please check:
  - [ ] Chris's photo: 4 boxes, and the two low cards show their names, their % and "check".
  - [ ] The panel edge shot: exactly 1 cut-off line, and no box on the bright corner.
