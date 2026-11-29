# Slice 4d: robust box finder, A&S follow-ups, flakes (off main)

Builder: Part Scanner v2. Written Nov 29 2026. Base: `main` at `d55c5dbf` (hotfix #14 merged).

No deploy, no setting changed anywhere, no migration, no key, no account, no new storage.

## 1. Box finder (`public/scanner/js/shared/detect.js`, `split.js`, `finder.js`)

I ported this from the handoff sample `samples/claude-review-20261128/lego-part-boxes-robust-v2.js` plus
`claude-review-1.md`, on top of our existing background fit (`fitBackground`, the same quadratic as Chris's tool). It
runs in the finder worker as before.

- **Edge-first detection.** Each pixel gets three signals:
  - its color distance from the mat;
  - "shadow" when it is just the mat made darker with the same tint;
  - a Sobel gradient, which counts as crisp above max(40, 4 × the median gradient, which is the mat's grain).

  A pixel goes in the mask when it is (far from the mat and not shadow) or crisp. A group of pixels whose outline is
  mostly soft (under 25% crisp), such as a soft shadow or glare, is dropped.
- **groupFragments replaces the overlap merge.**
  - Fragments within 8 px join, weak with weak first, then weak scraps onto a solid part.
  - A group never holds two solid fragments.
  - A solid part takes in scraps only up to 25% of its own box area.
  - No merging step of our own is left. The old `mergeOverlaps` and the unused `background`, `leastSquares` and `blur3`
    are deleted.
- **Clipped parts.** Anything within 1 px of the photo edge goes to `clipped`, never to boxes. The box check says "A
  part is cut off at the edge of the photo. Move it in from the edge and retake." (or "N parts…"), but only for clipped
  items that look like a part: they touch exactly one edge, cover less than half of it, and are no bigger than 3× the
  largest part found.
  - On Chris's photo the only clipped item is the off-mat corner (24 × 55 px at 0,0 on the 500 px copy). It touches two
    edges, so it does not trigger the line.
  - Limitation: a part cut off exactly at a photo corner gets no line. It still never gets a box.
- **`touching` is gone.** It compared each part's area with the median, so it flagged any large part. `twoPartsHint`
  now lists the boxes for which `proposeSplit` (color first, then a narrow neck) has a proposal.
  - The proposal is never applied. The sorter sees "Two parts in one box? Spread them out and retake. (Box N)", as
    Chris ruled on Nov 24.
  - As before, the flag stays until the sorter moves or resizes that box.
- **The worker posts plain numbers only:** `{boxes: [{x, y, w, h, area, split}], clipped: [{x, y, w, h, area,
  cutOffPart}]}`, with no pixel lists.
- **Known change:** a glint far inside a clear part (more than 8 px from its edges) is now a separate small box, which
  the sorter can delete. The old overlap merge glued it on. Web Boss asked for no merging hacks, so I left it.

Measured on Chris's photo (`fixtures/chris-mat-4parts-20261128.jpg`, 500 × 375 copy, desktop Chromium, no throttling):
4 boxes, no split proposals, 1 clipped item (the corner, not called a part), 135 ms in total including the split checks.

## 2. A&S follow-ups

- **`frameFromFile`.** The full-size bitmap is closed in a `finally` unless it was handed to the frame.
- **Size limit.** Photos over 100 MP are refused with "This photo is too big (N megapixels). Use one under 100
  megapixels, or take it with the camera here.". The size is read from the JPEG/PNG header *before* decoding, and
  checked again after decoding.
- **Canvas contexts.** All of them go through `ctx2d`, which turns a null context into "This device ran out of memory
  for the photo. Close other tabs or apps and try again.". The camera shutter shows that line too.
- **Outbox write failures (`batch-log.js`).**
  - A failed IndexedDB write keeps the change on screen and in memory.
  - If IndexedDB won't open at all, the log runs in memory.
  - While any such change is waiting, the sync line says "Couldn't save on this device · N changes lost if this page
    closes · <why: sending / offline / not sent: … / signed out>".
- **Naming log on Pages (A&S #14 review).** `pages.ts` used to drop the scanner's log line, because the pts-v2 router
  writes one per request. It now writes the scanner's line when `naming_error` is set, so `naming_error` and
  `upstream_status` reach Cloudflare logs. Same fields as before: never a body, error message, header, cookie or token.
- **No prices for sorters, server side (Web Boss, per Chris's rule).** `estimated_value_cents` and `currency` are left
  out of the batch, the batch list and the finish summary for sorters, and for any role not named. Team and admin
  still get them. The spec marks both fields optional and says who gets them. LOCKED L-40 covers this.
  - Not changed, for Web Boss to decide: per-part `value_cents` with `include[]=values` (already opt-in, described as
    "a sorter setting"), and minifig values on cards ("shown to everyone").

## 3. Flakes

- **a11y card states (`page.click` 60 s on #13).** The fix shipped in #14; it was found on this branch.
- **T11 airplane mode, found by this slice's full run.** `main`'s `batch-log.js` failed T11 in 2 of 12 local runs.
  - Cause: the browser's online event calls `retryNow`. If a send was still in flight, that sync returned at once and
    was lost. The in-flight send then failed as offline and scheduled the next try at the backoff, 2 to 15 s, which is
    longer than the test's 5 s wait.
  - Fix: a sync asked for while one runs is queued and runs as soon as the current one ends.
  - New unit test: the retry runs as soon as the failing send ends. T11 then passed 20 of 20 local runs. No timeouts
    were raised.

## 4. Sign-in form

`method="post"`, so the key can never end up in a URL if the script fails. The e2e test checks it.

## Tests

| Test | What it proves |
|---|---|
| `finder.test.js › findBoxes …` (13) | Settings; tight boxes in reading order; specks; empty and unevenly lit mats; a soft shadow beside a part and one alone are rejected; soft glare is rejected; clear-part fragments with gaps (and a glint near the edge) are one box; two solid parts 4 px apart stay two boxes; a part cut off by the edge is clipped and `cutOffPart`; a corner or a whole-side band is not; touching parts of two colors are one box with `split`; the worker gets plain numbers only |
| `finder.test.js › proposeSplit …` (3) | A neck split; a color split; no proposal for one part or for two flush parts of one color |
| Shadow and glare check | With the shadow test or edge support switched off, the same pictures give extra or wider boxes, so these tests depend on those rules |
| `camera.spec.js` | The two-parts hint comes from the split proposal; the new cut-off-part test (no box, plain line, cleared by Retake); Chris's photo gets exactly 4 boxes, no two-parts line and no cut-off line |
| `photo-size.test.js`, `photo-limits.spec.js` | Header sizes (JPEG past APP segments, progressive, PNG over 65535 px, unknown formats); the 100 MP line is shown with nothing decoded; with no canvas the photo is refused and the bitmap is closed |
| `batch-log.test.js` | A failed write and no IndexedDB each show "Couldn't save on this device"; why it is waiting is named; back online mid-send |
| `review-fixes.test.ts › LOCK pages-naming-log …` and the no-redirects test | Only naming-failure lines are written on Pages; they carry only the allowed fields |
| `rules.test.ts › LOCK values …`, `routes.test.ts` | Sorters get no batch money (batch, list, finish); team and admin do; answers match the spec |
| `sign-in.spec.js` | The form is `method="post"` |

## Results (local, Nov 29)

- `npm run spec`, `lint:spec`, `typecheck`, `npm test` (464 passed, 1 skipped), `bundle:pages`, `gitleaks` (no
  leaks), and `merge-platform-spec.mjs --check`: all green.
- `npm run e2e`: 75 passed (3.2 min).
- Preview: not run by me (no deploy).
