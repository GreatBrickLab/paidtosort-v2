# Slice 3: photo to box check (browser only)

Builder: Part Scanner v2. Written Nov 29 2026. Based on `main` at `053467a` (PR #5 merged).
**Verified locally only**: the real scanner app on an in-memory local D1 with the test-only fake verifier, and Chromium's
fake camera playing a made-up clip of three colored blocks on a light mat (`web/tests/e2e/photos.js`); uploads are pictures
drawn by the tests. `_headers` was checked under `wrangler pages dev`. **Not checked on preview or on a real phone**: no deploy
was made, preview needs the real verifier and tables, and the camera waits for A&S's `_headers` review (gates G-11, G-16, G-17).

No deploy, no migration applied, no secrets, no IDs, no catalog or price data, no real photos in this file or the repo.

## A&S's three items, done first (commit 1)

1. **Shared device.**
   - Every outbox row carries the id of the signed-in user from `/me`.
   - The log lists and sends only that user's rows, and checks `/me` before every send.
   - If the session now belongs to someone else, nothing is sent. The sync line says
     "Signed in as Pat now · 1 change waiting, kept on this device for the sorter who made them", with Sign in again.
   - Opening a batch moves every other user's rows into a `quarantine` store, never deleting them. When their owner signs
     in on this device again, the rows come back and are sent.
   - Rows saved before user tagging have no known owner, so they are held too, under an empty user id.
   - The server already refused writes from anyone but the batch owner (403 `need: owner`); this is the client side of
     the same rule.
2. **Refused changes stay.** A change the server refused stays in IndexedDB, marked with its reason, until the sorter taps
   OK. It survives a reload, and it is never resent.
3. **`_headers`, for A&S review:**
   - `Cross-Origin-Opener-Policy: same-origin` on `/*`.
   - `/scanner/*` detaches the site CSP and sets the same CSP plus `media-src 'self'` (the camera view) and
     `worker-src 'self'` (the part finder runs in a worker from this site). Nothing else is loosened: no `blob:`, no
     `data:` media, and `img-src` is unchanged.
   - Crops are drawn on canvases, so no image URL is ever made.
   - Note for the review: browsers don't apply `media-src` to a live camera stream (`srcObject`); it is set explicitly
     so the policy says what the page does.

## What a person can do

1. On the batch screen, after scanning a drawer label, the live edge has a **Photo** section:
   - **Start camera**: back camera, framing guide, tap to focus, and **Light on/off** when the camera has a torch.
   - **Read drawer label**: only where the browser has its own barcode reader. It reads a Code 128 label with the
     camera, so the order is Code 128, then typing.
   - **Upload a photo**: on a computer only (mouse or trackpad); phones never get a library picker (Chris, Nov 23 2:42 PM).
2. Before a drawer is open, Take photo and Upload are off: "Scan the drawer label first. Every photo goes into that
   drawer." Offline, they are paused: "Offline: taking photos is paused. Everything already done is kept on this device."
3. A dark or blurry photo gets "This photo looks dark or blurry. Add light, hold still, and use a plain light mat." with
   **Retake** and **Use anyway**. There is no automatic retake.
4. **Box check.** The photo freezes with clean numbered boxes and a count ("3 boxes. Fix any box, then tap Looks good.").
   - Touch a box to select it; drag it to move, drag its corner to resize. **Delete box N** removes it, with an
     **Undo** row.
   - Drag on empty photo to draw a new box; there is no "Draw a box" button.
   - Keys: N adds a box, arrows move it, Shift+arrows resize it, Delete removes it.
   - A box far bigger than the others shows "Two parts in one box? Spread them out and retake. (Box 3)". There is no
     split.
   - **Retake** and **Looks good** are in one row.
5. **Looks good**: the boxes are renumbered 1..n in reading order and cropped. A row appears under the drawer:
   "Photo 1 · 3 boxes", with each crop shown whole on a mat (Chris's default until he says otherwise). An empty crop is
   labelled "Not a part?" and will never be sent.
6. Reload, or open the batch on a second device: "Photo 1 · 3 boxes" is still there. The crops are not, because they
   lived only in this tab's memory.

## How it works

- `shared/finder.js` holds the pure pixel code: finding boxes against the mat color, reading order, the dark/blurry check,
  the empty check and the two-parts hint. It runs only in `finder-worker.js`; the page never does pixel work on its main
  thread.
- `capture.js` handles the camera, frames and crops.
  - A frame is a canvas, never a file or URL, and it is released when the box check ends.
  - Crops get 8% padding, at most 1024 px on the long side, and JPEG quality stepped down from 0.85, then a smaller
    size, until each crop is at most 300 KB.
  - Crops are held in the dock's memory for slice 4 to send for naming.
- The photo is recorded as a `photo.taken` event through the outbox: photo id, box count and drawer code, with no pixels.
  The server stores the same event `POST /photos` would. Using the outbox means a photo taken just before the signal
  drops is still recorded.
- `ui/box-editor.js` is the box check; `ui/capture-dock.js` is the dock. Only `.viewer` (the camera view and the photo
  being checked) uses CSS `position`; everything else is in flow.

## Re-sliced actions (ACTIONS.md)

- **Removed:** `new-drawer` and `cancel-drawer`. The drawer field never hides behind the dock, because a barcode reader
  types into it at any time, so there is nothing to show or keep.
- **Moved:** `scan-label` lives in the camera dock. `setting-captureMode` (photos first or one at a time) moves to
  slice 4, because it is about deciding cards.
- **Fixed:** the structure test was reading the wrong paragraph as the banned list. It counted `looks-good`,
  `delete-box` and `undo-box` as banned and did not check the real banned list. It now reads the list under the heading.

## Checklist (real results, local)

| Check (brief) | Result | Where |
|---|---|---|
| Camera: take one photo of several parts, see it freeze with numbered boxes and a count | PASS (3 parts in the fake camera's picture, boxes 1 to 3, "3 boxes") | `camera.spec.js › camera: take a photo…` |
| Move, resize, delete (Undo), draw by dragging empty photo, keys N/arrows/Shift+arrows/Delete | PASS | `camera.spec.js › box check: …` |
| Renumbered 1..n in reading order on Looks good | PASS (a box drawn last at the top-left becomes Box 1) | same; `finder.test.js` |
| Retake discards the frame | PASS (no canvas left, nothing kept, nothing sent) | `camera.spec.js › Retake discards the frame…` |
| Empty crop is "not a part" and never sent | PASS (a box drawn on bare mat shows "Not a part?"); nothing is sent in this slice; slice 4 sends only non-empty crops | `camera.spec.js`, `finder.test.js` |
| Network log: no image bytes leave | PASS: during the whole camera trip the only write is one `POST /events` with `{photo_id, boxes, drawer_code}`; no image, multipart or octet content type, no data URL or base64, every request body under 2 KB | `camera.spec.js › camera: take a photo…` |
| Crop limits | PASS: from a noisy 4000x3000 frame the crop is JPEG, at most 1024 px and 300 KB; a 100x50 box crops to 116x58 (8% padding) | `camera.spec.js › crops: …` |
| Finder in a worker | PASS (the page starts `/scanner/js/finder-worker.js`; pixel functions are only imported there) | `camera.spec.js`, `structure.test.js` |
| Dark or blurry warning with tips, Retake / Use anyway | PASS | `camera.spec.js › a dark or blurry photo…` |
| "Two parts in one box?" | PASS | `camera.spec.js › "Two parts in one box?"…` |
| Photos wait for a drawer; offline pauses photos | PASS | `camera.spec.js › photos wait for a drawer label…` |
| Shared device: the next sorter's session never sends the last sorter's changes; held, then sent for the owner | PASS on real IndexedDB in one browser (one device), plus a tab left open | `shared-device.spec.js` (2 tests), `batch-log.test.js` |
| Refused change kept until OK | PASS (survives a reload, not resent) | `batch-log.test.js` |
| T6/T7/T8 on the camera states | PASS at 390 and 1280 (nothing covers a control, no sideways scroll, every action unique and listed) | `camera.spec.js › T6/T7/T8 …` |
| axe at 390x844 and 1280x800, light and dark | PASS: 0 findings and 44 px taps in 6 new states (photo ready, camera on, box check, box deleted, photo kept, dark photo) plus every slice 1 and 2 state | `a11y.spec.js` |
| On a real phone and on desktop | **NOT DONE**: needs preview (G-11) after A&S's `_headers` review (G-16); a person runs it (G-17) | |
| Torch, tap-to-focus, Read drawer label | Code only; Chromium's fake camera has no torch or focus and Linux Chromium has no barcode reader. Label reading has unit tests with a fake reader | `finder.test.js › drawer label from the camera` |

Commands run on the builder's machine (Nov 29 2026):

| What | Result |
|---|---|
| `npm run check` in `apps/scanner` | spec, Spectral, tsc, vitest **364 passed, 1 skipped**, bundle unchanged, gitleaks clean |
| `npm run e2e` in `apps/scanner` | **48 passed** (44 local, 4 shipped) |

## Screenshots

24 full-page screenshots of the new states (6 states × 390/1280 × light/dark) from `SHOTS_DIR=<dir> npm run e2e`, attached
to the PR, not committed. The pictures in them are the made-up test clip and drawings.

## Size

About 1,090 changed lines, half of them tests, against the brief's guide of about 600. The A&S items are their own commit,
so they can be reviewed apart from the camera work.

## Open items

| Item | Owner | Note |
|---|---|---|
| `_headers` review (COOP, `media-src`, `worker-src`) | A&S (G-16) | Before the camera goes to preview. |
| Preview deploy, then a real phone and a desktop run of this checklist | Web Boss (G-11), then a person (G-17) | Finder and quality thresholds get tuned on real phone photos then. |
| Printed-text label reading | Builder, later | No free in-browser text reader; Code 128 and typing work. |
| Crops are held until the tab closes | Builder, slice 4 | Slice 4 sends them for naming and releases each one once its card exists. |
