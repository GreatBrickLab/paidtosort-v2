# Slice 4e: no card values for sorters, and photo size checks for WebP and HEIC

Builder: Part Scanner v2. Written Nov 29 2026. Base: `main` at `e051a4fc` (#15 merged).

This follows Web Boss's decision and A&S's exact list (Nov 29, under Chris's no-prices-for-sorters rule). The server hides
every remaining price signal from sorters using the role check from L-40. It fails closed: only `team` and `admin` see
values, and any other role, including roles not yet named, gets none. Team and admin keep everything.

There is no deploy, no setting change and no migration. The screens change in only one way: the size check now covers
WebP and HEIC. The scanner pages never showed any of these fields.

## What changed

| A&S item | Sorter (and any role not named) | Team and admin |
|---|---|---|
| Per-part `value_cents` via `include[]=values` (card, card list, add card, part-out) | Ignored: no `value_cents`, no `currency` | `value_cents` + `currency` when asked |
| Per-part `value_cents` via `expand[]=cards` on `GET /batches/{id}` | Ignored the same way | Same as above |
| Minifig `fig_value_cents`, `part_out_value_cents` | Not sent: `minifig` is `null` | Sent |
| Minifig keep / part-out `suggestion` (worked out from the two values) | Not sent: `minifig` is `null` | Sent |

- **Why `null` for sorters.** The whole `minifig` object is values plus a suggestion built from them, so a sorter gets
  `null`, the same as for a part. `item_type: 'M'` still says the card is a fig. Part out, hold and need-help work as
  before, because they never read the object.
- **Spec.** It says `minifig` is team/admin only and always `null` for sorters, and that `value_cents` and `include[]` are
  never for sorters. The contract and the merged platform spec are regenerated.
- **LOCKED.** L-40 now covers cards, the minifig object and `expand[]=cards`, and it lists the new guard. L-18 notes the
  per-part setting has no effect for sorters.

### Optional item: photo size before decoding (`shared/photo-size.js`)

The 100 MP check (slice 4d) used to read only JPEG and PNG headers. It now also reads:

- **WebP**, all three kinds: lossy `VP8 `, lossless `VP8L`, and extended `VP8X`, which is what Chromium writes.
- **HEIC / AVIF (ISO media).** It walks meta, then iprp, then ipco, and takes the largest image extent (`ispe`). That is
  the full grid picture, not a 512 px tile or the thumbnail.

Anything else (GIF, broken or cut-short files) still says "don't know" and falls back to the check after decoding.
Chromium can't decode HEIC itself, so the HEIC path helps on Safari.

## Tests

| Test | What it proves |
|---|---|
| `rules.test.ts › LOCK values: batch, per-part and minifig values for team and admin only, never for sorters; per-part value only when asked` | A sorter asking for `include[]=values`, on the card list or with `expand[]=cards`, gets no `value_cents` or `currency`, and the answers match the spec. Team and admin get `value_cents` on both paths, only when they ask. |
| `rules.test.ts › LOCK minifig values: fig value, part-out value and the keep or part-out suggestion for team and admin only; sorters get minifig null` | A sorter's fig card has `minifig: null`, with no value or suggestion text anywhere: on add, on get with `include[]=values`, in `expand[]=cards`, or in the part-out answer. Team and admin get all four fields. |
| `routes.test.ts › get card: values opt-in, and never for a sorter`, `minifig: part out …` | The same checks along the main route walk-through. |
| `photo-size.test.js` | WebP lossy, lossless (up to 16383 px) and extended sizes; HEIC picks the full picture over its tiles and thumbnail; a HEIC with no extent, or one cut short, gives null; GIF gives null. |
| `photo-limits.spec.js › the size check reads real WebP files from this browser's encoder …` | Runs the size check on Chromium's own WebP output. The extended file, opaque and transparent, gives the right size. The plain lossy WebP rebuilt from that file's `VP8 ` chunk gives the right size, and Chromium decodes it to the same size. |

The sorter checks fail against #15's code, which sent both values and the suggestion to sorters. Lossless WebP and
HEIC are checked only with headers built in the unit tests, because Chromium can't write either format.

## A&S non-blocking items (Nov 29)

- **Upstream names (`mapBrickognize`).** The name from the namer loses control characters and the characters that reorder
  or hide text (bidi marks and overrides, zero-width marks, line and paragraph separators, the byte order mark). Runs of
  white space become one space, and the name is cut at 200 characters (whole characters, never half an emoji).
  `recognizer.test.ts › upstream names lose control and bidi characters …` covers it.
- **A 200-character name in the card at 390 px.** It overflowed: on the check-by-hand card the unbroken run made the page
  scroll sideways by 661 px, because the pick buttons and the info column would not shrink below their longest word. Fixed
  in CSS (`.card-info` column `minmax(0, 1fr)`; `.pick-name` wraps anywhere). `cards.spec.js › a 200-character part name
  wraps cleanly …` checks the big card, compact row, picked card and approved row at 390 px for sideways scroll, sticking
  out, overlaps and covered controls; it fails without the CSS fix.

## Results (local, Nov 29)

- `spec`, `lint:spec`, `typecheck`, `npm test` (467 passed, 1 skipped), `bundle:pages`, `gitleaks` (no leaks) and
  `merge-platform-spec.mjs --check` all pass.
- `npm run e2e`: 76 passed (3.3 min).
- Preview: not run by me (no deploy).

## Rare badges (Web Boss, Nov 29)

The `rare_1` / `rare_5` / `rare_20` badges show how much a part is worth, so they use the same fail-closed gate: only team
and admin get them; a sorter's cards never carry one (card, card list, add card, `expand[]=cards`). The spec says so, and
the LOCK values test checks sorter and team/admin answers. The scanner pages still map the three names to labels, but a
sorter never receives them.
