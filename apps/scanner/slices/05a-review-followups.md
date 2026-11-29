# Slice 5a: A&S non-blocking follow-ups from the slice 5 and 4e.1 reviews

Builder: Part Scanner v2. Written Nov 29 2026. Stacked on #20 (slice 5), because items 3 to 5 change slice 5 code. Once #20
merges, this PR moves to `main`. There is no migration and no deploy; the spec gains one sentence on the download route.

Web Boss's list skips item 2, so this PR does too.

## 1. `toWellFormed` fallback (`adapters/recognizer.ts`)

`wellFormed` calls `String.prototype.toWellFormed` where the runtime has it. Where it doesn't, a one-line regex turns lone
surrogates into U+FFFD instead. Test: `recognizer.test.ts › without String.prototype.toWellFormed the fallback gives the
same names` removes the method and checks that both paths give the same names. L-41 is updated.

## 3. Team persona browser test

`finish.spec.js › team sees the value on a finished batch but has no export, no Processed and no reopen, and the server
refuses its export`:
- On a sorter's finished batch, team sees the totals and the estimated value.
- Team gets no export, Processed, Not now, reopen or Finish control.
- The server answers 403 to team's export, Processed and reopen.

L-40 lists the test.

## 4. Value text with an invalid currency (`ui/team-value.js`)

`valueText(cents, currency)` uses `Intl.NumberFormat` with the currency. If Intl refuses the code (RangeError), the text
falls back to the plain amount, "2.40", so the finished panel never fails. Intl accepts any well-formed three-letter code
and shows it, for example "ZZZ 2.40". The test is `team-value.test.js`. The structure guard on the file is unchanged and
still passes.

## 5. `Sec-Fetch-Site` on the export download GET (`platform/security.ts`, `api.ts`)

`requireSameOriginRead` runs first in `GET /exports/{id}/file`:
- **Cookie callers:** the request must carry exactly `Sec-Fetch-Site: same-origin`, which is what the scanner page's own
  download link sends. `none` (a typed URL or bookmark) and a missing header get 403 `download_not_same_origin`.
  `same-site` and `cross-site` were already refused by the cookie middleware, with `cross_origin_refused`.
- **Key callers:** not checked, the same as the other cookie-only rules.
- **Spec:** the route description says this.

**Tests:**
- `cookie-auth.test.ts › LOCK export-download-same-origin: …` covers same-origin (200), each refused value, and a key call
  with and without the header.
- The admin e2e test now downloads the second copy from inside the page (same bytes) and checks that Playwright's own
  request client, which sends no `Sec-Fetch-Site`, gets 403.

L-43 is updated.

## Results (local, Nov 29)

- spec, lint:spec, typecheck, `npm test` (481 passed, 1 skipped), bundle:pages, gitleaks (no leaks), merge-platform-spec
  (regenerated, then `--check` up to date).
- Full e2e: 93 passed.
