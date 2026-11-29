# Slice 4: crops to named cards (the first real scan)

Builder: Part Scanner v2. Written Nov 29 2026. Based on `main` at `00b171f` (slices 0 to 3 merged).
**Verified locally only**: the real scanner app on an in-memory local D1 with the test-only fake verifier. Naming is the
local test server's recognizer: the free offline sample stand-in, or answers a test forces (sure, unsure, no match, busy,
502, 504). **Not checked on preview or on a real phone**: no deploy was made, and preview needs the gates below.

No deploy, no migration, no secrets, no keys, no accounts, no IDs, no catalog or price data in this file or the repo.
No paid recognition or AI provider is wired.

## A&S's musts, done first

1. **Tests for the session check before every send** (`batch-log.test.js`, LOCKED L-32):
   - `/me` says 401: nothing is sent, the change stays on the device, the line says Signed out; it is sent after signing
     in again.
   - `/me` fails with a 5xx: nothing is sent, the real cause is shown with Try now, and a retry is scheduled.
   - Offline before a send: neither `/me` nor the send is tried; both run once the device is back online. This found a
     real gap: the log called `/me` while offline. It now checks the connection first.
   - Rows saved before user tagging (outbox version 1) are moved to quarantine on upgrade and never sent
     (`shared-device.spec.js`, on real IndexedDB).
2. **The crop upload, for A&S review (gate G-18).**
   - **Crops only.** The browser sends one crop per kept box, as one multipart request per crop. It never sends the photo,
     and never sends a box marked "Not a part?".
   - **Size-capped.** The server refuses any crop that isn't a JPEG (400) and any over 300 KB (413). It also refuses any
     over 1024 px on its long side (413 `crop_too_large`); that check is new, and it reads the JPEG header without
     decoding the image.
   - **Authed.** It uses the same session and owner checks as every write. A crop is sent only after its photo's
     `photo.taken` event has reached the server.
   - **Nothing stored.** The crop is held in memory for one naming call; only its SHA-256 is kept, as before. In the
     browser, crops live only in the tab's memory and are released once their card is named. A test reads every
     IndexedDB row after a scan: no blob, no data URL, no base64, every row under 2 KB.
   - Tests:
     - `rules.test.ts › LOCK crop-jpeg-1024px`;
     - `cards.spec.js › first real scan…` (4 crops reach the server, each ≤ 300 KB and ≤ 1024 px; one per real box);
     - `identify-queue.test.js` (never "Not a part?", at most 3 at a time, waits for the photo).

## Naming: provider interface, no paid service (cost rule)

- Naming stays behind the existing `Recognizer` interface, chosen by the `RECOGNIZER` setting. The shipped default is
  still "not configured" (503 `recognizer_not_configured`, shown on the card as "Part naming isn't switched on here yet.").
- **New: `SampleRecognizer`**, a free offline stand-in for tests and preview. It never looks at the picture: the answer
  comes from the crop's SHA-256, so the same crop always gets the same answer. Out of 10 crops, 8 get a sure match, 1 gets
  "check by hand" (two close guesses) and 1 gets no match. Every name ends in "(sample name)", so no one mistakes it for a
  real match.
  - It runs only when all three hold, checked on every request: `RECOGNIZER=sample`, `AUTH_MODE=preview`, and a preview
    host matching `PREVIEW_HOST_RE` from A&S's `preview-auth.ts` (`<name>.pts-v2.pages.dev`). Anywhere else, including
    the production alias `pts-v2.pages.dev` and `v2.paidtosort.com`, naming answers 503. Using it on preview needs A&S
    and Web Boss's OK (gate G-19).
- **`RECOGNIZER=brickognize` answers 503** (A&S, Nov 29), so no crop can reach an outside service until Chris picks a
  namer. The adapter code stays, but nothing can select it. No key or account was added.
- Tests (LOCKED L-38, `review-fixes.test.ts`): the flag missing on a preview host, the flag on production hosts, the flag
  on a preview host (named, marked), and `brickognize` on every host (503 and no outside call).
- **Recommendation for Chris (G-20): the Brickognize public API.**
  - **Cost:** $0. No key and no account.
  - **Rate limits:** none published. There is no published SLA or uptime promise either.
  - **Terms, and two things to settle before switching it on:**
    1. **Commercial use.** The site terms (brickognize.com/terms-of-service) license site materials for "personal,
       non-commercial" use and don't mention the API. Ask Brickognize for a written OK for a business's internal sorting.
    2. **What they may do with our crops.** Their "uploaded content" clause grants them a perpetual, royalty-free
       license to store the images and train models on them.
  - **Crops leave our domain.** The server would send each crop to `api.brickognize.com`; the browser never calls it.
    The crops are close-ups of single parts on a mat, with no people and no photo, but they would be kept under the
    license above.
  - **Our own guards stay either way:** one crop per call; 20 per minute and 100 per hour per sorter; 60 per minute and
    600 per hour shared; 429 with Retry-After; a 10 s timeout; and a cached answer when the same crop is sent again.
  - **Paid options:** I did not find a LEGO-specific namer with published prices. General image APIs don't return
    LEGO part numbers. Nothing paid was evaluated or wired.

## Finder: Chris's method, ported

- `shared/finder.js` is a port of Chris's `lego-part-boxes.js`:
  - the picture is scaled to 500 px on its long side;
  - a quadratic background is fitted in 4 robust passes;
  - pixels more than 30 (RGB distance) from the background are kept;
  - 4-connected blobs are found, specks are dropped (under 30 px or 0.04% of the picture), and blobs touching the edge
    are dropped;
  - a blob over 3.2 × the median area is flagged as `touching`, which now drives the "Two parts in one box?" prompt.
- Kept: manual boxes, Undo, keys, and the prompt.
- **One addition, so this differs from his file:** boxes that overlap are merged into one. In Chromium, the straight port
  gave **8 boxes** on his photo, because the clear panel split into pieces at its studs and edges. With the merge it
  gives **4**.
- **Chris's photo** (`tests/fixtures/chris-mat-4parts-20261128.jpg`, his own sample, no people): **4 boxes, none flagged
  as two parts** (`camera.spec.js › Chris's real mat photo…`; screenshot `finder-chris-sample-4-boxes.png`). The
  colored-blocks fixture and the other finder tests still pass (20 in `finder.test.js`).

## What a person can do

1. Scan a drawer label, take or upload a photo of several parts, fix the boxes, and tap Looks good. The dock says "Photo 1 in
   drawer A1: 4 boxes kept. Each part's card shows up in the list as it is named."
2. Under "Photo 1" in the list, each kept box becomes a card as it is named. The first undecided card is **big** (the next
   card). Other undecided cards are **compact rows**: tap one to open it in place. Decided cards are **thin rows**.
3. A big card has a fixed template:
   - the whole crop on a mat, as tall as the info beside it;
   - the part number (case kept) and name, then photo, box, drawer and "93% sure";
   - badges in a row: New lot, Check color, Check mold, Rare, Parts We Need;
   - the top 3 valid colors as ringed swatch chips, and qty − / +;
   - **Approve**, **Set aside** (Parts We Need cards only), **Drop** and **Unknown**;
   - an icon-only "Open part page" link that opens in a new tab.
   There are no prices and no urgency words.
4. **Approve** shrinks the card to a thin row ("× 2 · Approved · New lot") with **Reopen**, and focus moves to the next
   card's heading. **Drop** is instant, with **Undo** in its thin row. Check by hand: pick one of the guesses, then Approve.
   No match: Drop or Unknown. A Parts We Need part can only be set aside.
5. If naming has a problem, the card says why:
   - "Naming is busy right now (429). Trying again…", then it is named after the wait, without a click.
   - "Naming failed (502)." or "Naming took too long (504).": retried after 1 s and 2 s (with jitter), 3 tries at most,
     then **Try naming again**, while the crop is still in this tab.
   - After a reload the crop is gone, so the card says to drop it or put it with the unknowns.
6. Reload, or open the batch on another device: the same cards in the same states. Card taps are events in the same
   outbox as drawers and photos, so they work offline and are sent later.
7. Your settings has **Photos and cards**. "Take photos first, decide cards later" is the default. With "Decide each photo's
   cards before the next photo", the camera waits until this photo's cards are decided.

## How it works

- `identify-queue.js` sends crops for naming: 3 at a time, after the photo is on the server.
  - The server's own limit (429 with no card yet) waits for Retry-After and resends with the same key.
  - Namer errors (429, 502 or 504 with a card) are retried with backoff, up to 3 tries.
  - With no connection, nothing counts as a try, and the job is resent with the same Idempotency-Key, so the server
    never makes a second card or calls the namer twice.
- `card-store.js` fetches the server's card views (names, colors, badges, merges, allowed decisions). It refetches
  whenever the batch log moves on or a naming job finishes.
- `shared/cards.js` lays this device's unsent card events (and server events newer than the last fetch) over those views,
  so a tap shows at once.
  - `cards-parity.test.js` checks the overlay against the server's own reducer and `rejectReason`. It covers approve, drop,
    unknown, refused decisions, Undo, reopen, qty, color, and edits on decided cards.
  - One known limit: after picking a *different* guess, that part's colors and badges come with the next refresh,
    because they need the catalog.
- `ui/card.js` holds the three card sizes. Each card renders inside a guard, so one bad card shows an error row and the
  rest still render.
- The swatch colors are tokens in `tokens.css`, for the test catalog's color ids only.

## Re-sliced actions (ACTIONS.md, shipped: slice 4)

- **Moved into 4:** `set-aside`. A Parts We Need card can only be set aside, so without it the card could not be decided.
- **Moved to 6:** `more-colors`. "Any other color" needs a catalog colors route that doesn't exist yet; cards show the
  part's first 3 valid colors.
- **Moved to 6:** `setting-showPartValues`. Cards show no prices in this slice, so the setting would change nothing.

## Checklist (real results, local)

| Check (brief) | Result | Where |
|---|---|---|
| Photograph 4 loose parts, fix boxes, Looks good, watch 4 cards appear with names, colors and confidence | PASS (Chris's photo: 4 boxes, 4 cards) | `cards.spec.js › first real scan…` |
| Approve or drop them; reload and they are still there; another person (admin) sees them | PASS (admin sees 4 cards with no card controls) | `cards.spec.js › first real scan…`, `› deciding cards…` |
| Identify queue: 3 in flight; 429 waits for Retry-After; 502/504 back off 1 s, 2 s with jitter; 3 tries; then Retry with the real reason | PASS | `identify-queue.test.js` (6), `cards.spec.js` 502, 504, busy |
| `POST cards`: one crop per request; Idempotency-Key reused on resend so the namer is not called twice | PASS | `identify-queue.test.js › no connection…`; `as-followups.test.ts` (retries reuse the stored result) |
| Every kept box becomes a card: matched, no match or error (Retry) | PASS | `cards.spec.js` |
| Card template: whole crop on a mat (default), part number, ringed swatch, top-3 colors, qty −/+, Approve, Drop with Undo; check by hand when unsure | PASS | `cards.spec.js › deciding cards…`, `› check by hand…` |
| Badges in rows that fill the width; error guard per card | PASS | `cards.spec.js › T16…` |
| Merge same part + color in a drawer | Server rule unchanged; the card says "Same part and color as an earlier card in this drawer: they count as one lot." | `rules.test.ts` |
| Layout checker: 0 overlaps, no gap over 14 px, picture/info within 2 px, no sideways scroll | PASS at 390 and 1280, after each of 4 decisions and a reopen | `cards.spec.js › T16 card layout…` |
| T6/T7/T8 with cards | PASS (nothing covers a control, every action unique per card and listed) | same |
| axe at 390x844 and 1280x800, light and dark | PASS: 0 findings and 44 px taps in 4 new card states (cards named; approved, check by hand next; dropped with Undo; naming failed with Retry), plus every earlier state | `a11y.spec.js` |
| Picture question (BRIEF open question 1): screenshot of both | Attached to the PR: `*-card-picture-mat.png` (default) and `*-card-picture-fill.png`. It is one attribute (`data-picture`) on the card list | |
| Network: image bytes leave only in slice 4's card route | PASS (only `POST /batches/{id}/cards` is multipart; every other request is under 2 KB with no image) | `camera.spec.js › camera: take a photo…` |
| On a real phone and desktop, on preview | **NOT DONE**: needs a preview deploy (G-11), a namer on preview (G-7/G-19) and the crop review (G-18) | |
| Real names | **NOT DONE**: needs Chris's pick of namer (G-20) and a catalog shard (G-8) | |

Commands run on the builder's machine (Nov 29 2026):

| What | Result |
|---|---|
| `npm run typecheck`, `npm run spec` + `lint:spec`, `bundle:pages`, `merge-platform-spec.mjs --check`, `gitleaks` | clean; no drift |
| `npx vitest run` in `apps/scanner` | **386 passed, 1 skipped** |
| `npm run e2e` in `apps/scanner` | **62 passed** (local and shipped) |

## Screenshots

From `SHOTS_DIR=<dir> npm run e2e`, attached to the PR and not committed. They cover 5 card states at 390 and 1280 in light
and dark, the mat-vs-fill pair, and the finder on Chris's photo. The parts in them are Chris's sample photo and the tests'
drawings; the names are test names.

## Notes for review

- `RECOGNIZER=sample` on preview means fake names on preview; they are marked "(sample name)" (G-19). The code refuses
  it on any host that isn't a preview host with `AUTH_MODE=preview`.
- A&S NO-GO fixes (Nov 29): sample namer gated to preview, `brickognize` off, rebased onto `main` at `a1e5eeb` (PR #7
  merged). Rebased again onto `main` at `1bd0ea5` after PR #8 merged; LOCKED keeps L-34 to L-38.
- CI e2e flakes fixed on the way (Nov 29), each with a unit test that fails without the fix:
  - `batch-log.js`: a new change now re-renders at once, before the device finishes saving it. Before, a fast second
    scan read the old state ("Back in drawer 3D." instead of "already open"; T17, also seen on `main`). Before, the sync
    line could also still say "All changes synced" while a label was being saved, and a reload then lost it (T1).
  - `batch-log.js`: a change the server took stays on screen until the next pull brings it back, so there is no flicker
    back to the old drawer.
  - Tests: the local e2e server keeps idle sockets for 120 s. The card-state axe test waits for the list to settle.
    The shared-device tests wait for "Not sent" rather than "1 change waiting", which now shows at once.
- The 390 px card is tall: the info column is narrow, so the color chips and buttons stack. The picture column matches its
  height as the template requires. Chris may prefer the fill picture at 390 px; it is one attribute either way.
