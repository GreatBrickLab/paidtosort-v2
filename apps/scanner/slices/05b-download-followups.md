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

## Results (local, Nov 29)

- spec, lint:spec, typecheck, `npm test` (484 passed, 1 skipped), bundle:pages, gitleaks (no leaks), merge-platform-spec
  (regenerated, then `--check` up to date).
- Full e2e: 94 passed.
