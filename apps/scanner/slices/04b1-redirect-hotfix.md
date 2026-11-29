# Hotfix 4b.1: naming on the Workers runtime (off main, 0c8a71fa)

Builder: Part Scanner v2. Written Nov 29 2026. Base: `main` at `0c8a71fa`. Slice 4d is paused until this merges.

On the preview (`RECOGNIZER=brickognize`), every naming call returned 502. The adapter passed `redirect: 'error'` to
fetch, and the Workers runtime rejects that value with "TypeError: Invalid redirect value, must be one of "follow" or
"manual"". The adapter treated that error as a dropped connection, retried once, then answered 502
`id_service_error`. Node's fetch accepts `'error'`, so every test passed.

No deploy, no setting changed anywhere, no key, no account, no migration.

## What changed

- **Redirects (recognizer.ts).** The adapter now uses `redirect: 'manual'`. Any 3xx answer, or a response of type
  `opaqueredirect`, is a naming error at once (502 `id_service_error`, card kept), and it is not retried. Redirects are
  still never followed.
- **Retries.** Only a real network failure (for example Node's "fetch failed", or workerd's "Network connection lost")
  or a 502/503 answer is tried once more. A fetch the runtime refuses, such as a TypeError for a bad option, fails at
  once with no retry.
- **Request log.** Each result now carries an error class: `bad_crop`, `timeout`, `network`, `fetch_refused`,
  `redirect`, `busy`, `upstream_status`, `oversize` or `bad_answer`. When naming fails, the request log line gets
  `naming_error` (the class) and `upstream_status` when there is one. The line never includes the answer body, the
  error message, or any of our headers.
- **Copy (batch-row.js).** The batch list no longer shows "Est. value $0.00". I found no other price or `$` text in the
  scanner UI. A structure test now fails on money, price or value copy in scanner code or pages.

## Tests (outside network mocked everywhere)

| Test | What it proves |
|---|---|
| `workerd-recognizer.test.ts` (new, 4 tests) | Builds the real adapter with esbuild and runs it in **workerd** through Miniflare, using our `wrangler.toml` compatibility date and flags (capped at the newest date the installed workerd supports). Every outside call goes to a Miniflare `outboundService` mock. It proves that workerd rejects `redirect: 'error'` and accepts `'manual'`; that a crop is named with one multipart POST; that a 302 is a non-retried `redirect` error; and that a 503 is tried once more while a 429 is not. **With `'error'` put back, 3 of the 4 fail.** |
| `recognizer.test.ts` (15 tests) | Same checks with a fake fetch, now also covering: `'manual'` sent; 301/302/307/308 and an opaque redirect fail at once with no retry; workerd's exact TypeError is `fetch_refused` with no retry; "fetch failed" with an ECONNRESET cause and "Network connection lost" are retried; an error class on every failure. |
| `review-fixes.test.ts › LOCK brickognize-no-redirects: …` (new) | Through the real app: a 302, then a refused fetch, each give 502 `id_service_error` with the card kept and one outside call each. The log lines read `redirect`/302 and `fetch_refused`. Nothing from the body, the error message, the token or the headers appears in the log. |
| `review-fixes.test.ts › LOCK brickognize-real-reasons: …` (extended) | The log lines for busy, down and slow read `busy`/429, `upstream_status`/503 and `timeout`. |
| `structure.test.js › no money, price or value copy in scanner code or pages` (new) | **It fails on the old batch-row.js.** |
| e2e `L-01 batch list first …` (tightened) | The counts line is exactly "0 cards · 0 drawers · Used · Started <date>", and the list shows no `$`, value or price. |

Also included: the fix for the a11y card-states flake, which failed this PR's first CI run the same way it failed #13. The
forced test answers are handed out in the order the crops reach the server, with 3 named at once, so box 1 sometimes
got "no match", and then the next card has no Approve button. I reproduced it by putting "no match" first. The test
now picks the sure card and the check-by-hand card by what they are. It is test-only, and timeouts are unchanged.

LOCKED L-38 now names the `'manual'` rule, the retry rule and the log fields, plus the three new guards.

## Results (local, Nov 29)

- `npm run spec`, `lint:spec`, `typecheck`, `npm test` (448 passed, 1 skipped), `bundle:pages`, `gitleaks` (no
  leaks), and `merge-platform-spec.mjs --check`: all green.
- `npm run e2e`: 72 passed (local and shipped projects).
- Preview: not run by me (no deploy). Web Boss saw the same fetch with `'manual'` return 200 with real results on the
  preview.

## Needed next

- A&S review, then Web Boss merges and redeploys the preview, then tries naming once on the preview.
- Then I return to slice 4d off the new main.
