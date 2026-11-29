# Slice 5b: export download follow-ups (A&S, after #21)

Builder: Part Scanner v2. Written Nov 29 2026. Opened after #21 merged, on `main`. There is no migration and no deploy; the
spec gains the browser floor on the download route.

## 1. No `Sec-Fetch-Site` (Safari 15.4 to 16.3)

`requireSameOriginRead` (in `platform/security.ts`, used by `GET /exports/{id}/file`) handles a cookie caller like this:

| `Sec-Fetch-Site` | Result |
|---|---|
| `same-origin` | Allowed |
| `none` | 403 `download_not_same_origin` |
| `same-site`, `cross-site` | 403 `cross_origin_refused` (the existing cookie guard) |
| missing, with no `Referer` or a `Referer` from this origin | Allowed (older Safari) |
| missing, with any other `Referer` (another site, another port, another scheme, a sibling host, or junk) | 403 `download_not_same_origin` |

- **Key callers:** not checked, as before.
- **Spec, browser floor:** browsers that send `Sec-Fetch-Site` (Chrome and Edge 76+, Firefox 90+, Safari 16.4+) are checked by
  it. Safari 15.4 to 16.3 falls back to the `Referer` rule.
- **Tests:**
  - `cookie-auth.test.ts › LOCK export-download-same-origin` covers `none`, `same-site` and `cross-site`, each with and without
    a same-origin `Referer`; all are still refused.
  - `› LOCK export-download-old-safari` covers allowed and refused `Referer` values.
  - The admin e2e test sends `none`, and a foreign `Referer`, and gets 403 for both.

## 2. The Download buttons fetch the file and save it

`downloadFile(url)` in `api.js` fetches the export with `credentials: 'same-origin'`. A page fetch sends
`Sec-Fetch-Site: same-origin`, so the server check still applies.

- **On success:** `saveBlob` (new `save-file.js`) saves the Blob under the export's file name and lists it as downloaded.
- **On failure:** the finished panel shows a plain message instead of a silent failed download. A refusal says "The server
  refused the download. Reload this page, then download it again."; any other error says "The download didn't work."
  with the reason.

**The no-photo-storage guard** still bans `createObjectURL` everywhere except `save-file.js`, and that file may not touch
caches, IndexedDB, local storage or `/photos`. A new structure test checks:
- only `finish-flow.js` uses `save-file.js`;
- the only `save(` call saves `file.blob` from `downloadFile(made.data.download_url)`.

**Tests:**
- A unit test for `downloadFile` covers success with the cookie, a 403 problem, a 500 HTML page, and offline.
- `finish.spec.js › a failed download shows a plain message, not a silent failed file`: a 403 and a 502 each show their
  message with no download and no file listed; then a real download works.

LOCKED: L-43 is updated.

## 3. Chris's mat parts in the stand-in catalog (Web Boss, Nov 29)

The preview export test came out empty: the stand-in catalog only knew the original test parts, so the mat parts had no
colors and every card could only be set aside. `fixtures/catalog.json` (used by local, CI and preview only) now has:

| Part | Name | Colors |
| --- | --- | --- |
| 3063b | Brick, Round Corner 2 x 2 Macaroni with Stud Notch | Medium Azure, Dark Azure, White, Light Bluish Gray, Black |
| 85080 | Brick, Round Corner 2 x 2 Macaroni with Stud Notch and Reinforced Underside | Medium Azure, Dark Azure, White, Light Bluish Gray, Black, Red |
| 32566 | Bionicle Mask Pakari | Black, Blue, Green, Red, White, Light Gray |
| 60581 | Panel 1 x 4 x 3 with Side Supports - Hollow Studs | Trans-Clear, Trans-Light Blue, White, Light Bluish Gray, Tan |
| 3022 | Plate 2 x 2 | Black, White, Light Bluish Gray, Dark Bluish Gray, Red, Tan |
| 3003 | Brick 2 x 2 | Red, White, Black, Yellow, Blue, Light Bluish Gray |

Part numbers, names and color ids are public catalog ids (BrickLink numbering, checked against public catalog pages; no API or
scraping). New color names are Tan 2, Green 6, Light Gray 9, Trans-Clear 12, Trans-Light Blue 15, Dark Azure 153 and Medium
Azure 156. **No values** were added for these parts, and no production data, D1 schema or bindings changed.

Test: `bsx.test.ts › stand-in catalog: Chris's mat parts have named public colors and no values, so their cards can be approved and exported`
checks the names, at least 3 named colors each, the azure colors on 3063b, Trans-Clear on 60581, Black on 32566, no
values, and that a real 3063b card offers Approve.

## 4. The CSV formula guard through the real export

The stub recognizer has a new `formula` answer: 3022 named `=HYPERLINK("http://example.invalid","Plate 2 x 2")`.
`bsx.test.ts › LOCK csv-formula-guard-end-to-end: …` names a card with it, adds the note `@SUM(A1)`, approves, finishes,
exports CSV as admin and downloads the file. The name and the note come out quoted with a leading `'`, and no cell
starts with `=`, `+`, `-` or `@`. L-43 now names this guard.

## Results (local, Nov 29)

- spec, lint:spec, typecheck, `npm test` (486 passed, 1 skipped), bundle:pages, gitleaks (no leaks), merge-platform-spec
  (regenerated, then `--check` up to date).
- Full e2e: 94 passed.
