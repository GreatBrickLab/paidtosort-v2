# Slice 4b: switch on Brickognize naming (stacked on slice 4, PR #10)

Builder: Part Scanner v2. Written Nov 29 2026. Base: the slice 4 branch (`cursor/slice-04-cards-7668`). Merge PR #10 first.

Chris picked Brickognize for part naming on Nov 28 (gate G-20), accepting their terms. Slice 4 keeps
`RECOGNIZER=brickognize` answering 503, as A&S asked. This slice is only the switch and its guards.

No deploy, no setting changed anywhere, no key, no account, no migration. Web Boss sets `RECOGNIZER=brickognize` where
it should run.

## What changed

- `pickRecognizer` (app.ts): `RECOGNIZER=brickognize` picks the Brickognize adapter. Unset or unknown values still answer
  503, and `sample` is still preview-only (L-38).
- **Server side, crops only.** The browser never calls the namer. The naming route already takes one JPEG crop
  (at most 300 KB and 1024 px), and the photo never leaves the phone. The adapter checks again: it sends nothing unless
  the crop is a non-empty JPEG of at most 300 KB. It sends one multipart field, `query_image`, with no key, cookie or
  header of ours.
- **Limits kept.** The per-sorter caps (20 a minute, 100 an hour) and the shared caps run before the adapter (`rateCap`
  in api.ts, unchanged). Replays of the same key and crop reuse the stored answer.
- **Timeouts and retries.**
  - Each try has its own 8-second timeout.
  - A dropped connection or a 502/503 is tried once more after 0.5 seconds, so there are 2 tries at most.
  - A 429 is never retried by the server; its Retry-After (default 30 seconds, at most 300) goes to the card.
  - A timeout or 504 is not retried by the server.
  - The client queue's own retries (slice 4, L-36) are unchanged.
- **Answer limits (A&S, Nov 29).** Redirects are refused (`redirect: 'error'`). The answer is read with a 256 KB cap:
  a Content-Length over the cap is refused before reading, and otherwise the stream is cut off at the cap. An oversized
  answer is the generic naming error (502 `id_service_error`, card kept).
- **Real reasons on the card.** Busy, down and slow answers come back as 429 `id_service_busy`, 502 `id_service_error`
  and 504 `id_service_timeout`. Each answer carries `card_id`, and the card is kept as `error`. The card shows "Naming is
  busy right now", "Naming failed" or "Naming took too long", with Try naming again (slice 4).
- A test network guard (`tests/helpers/no-network.ts`, a vitest setup file) makes every fetch to a non-local host throw.
  No test can reach the real service, locally or in CI.

## Tests (network mocked)

| Test | What it proves |
|---|---|
| `recognizer.test.ts`, 13 tests | Fake fetch: answers mapped, 429 not retried (missing Retry-After gives 30 s), 500/504/timeout/junk not retried, a dropped connection or 502/503 tried once more, a timeout signal on each try, only `query_image` sent with the exact crop bytes, oversized answers refused (by Content-Length and while streaming), redirects refused, Retry-After capped at 300 s, non-JPEG/empty/over-300 KB never sent, the guard blocks `api.brickognize.com`, CI/e2e config never sets `RECOGNIZER=brickognize` |
| `review-fixes.test.ts › LOCK brickognize-crops-only` | Full request: the card is named, one call to `/predict/parts/`, body is the crop only, no headers of ours |
| `review-fixes.test.ts › LOCK brickognize-limits` | A per-minute cap (`limit: minute`) and the shared cap (`limit: global_minute`) refuse before any outside call |
| `review-fixes.test.ts › LOCK brickognize-real-reasons` | Namer 429, 503 twice, and a timeout give 429/502/504 with `card_id`; cards kept with the right `error_code` |
| `review-fixes.test.ts › LOCK brickognize-answer-cap` | An answer over 256 KB gives 502 `id_service_error`, card kept |
| `review-fixes.test.ts › RECOGNIZER picks naming` | `brickognize` on preview and production hosts; other values still 503 |

## Results (local, Nov 29)

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npx vitest run` | **438 passed, 1 skipped** (on main after #10) |
| `npm run spec` / `lint:spec` / platform spec `--check` | no drift, no warnings |
| `npm run bundle:pages` | regenerated |
| `npm run gitleaks` | no leaks |
| `npx playwright test --project=shipped` | 4 passed (no UI change in this slice; the slice 4 screenshots, axe and e2e still apply) |

## Docs

- LOCKED L-38 now covers this: the sample namer is preview-only, and Brickognize gets crops only, after our caps, with
  real reasons. It cites the tests above, and the slice 4 no-outside-namer test is replaced.
- Gates: G-20 is DONE (decided by Chris on Nov 28). G-19 notes that this PR switches `brickognize` on.
- README limits table: the namer's timeouts and retries.
- wrangler.toml comment: `RECOGNIZER` stays unset locally.
