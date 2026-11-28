# Slice 1: signed-in shell and batch list on the real API

Builder: Part Scanner v2. Written Nov 28 2026. Based on `main` at `43a051d` (PR #2 merged).
**Verified locally only**: the real scanner app on an in-memory local D1 with the test-only fake verifier, plus
`wrangler pages dev public` as shipped (every scanner call refused). **Not checked on preview**: no deploy was made,
and preview needs A&S's real verifier first (gates G-2, G-3).

No deploy, no migration applied, no secrets, no IDs, no catalog or price data in this file.

## What a person can do

1. Open `/scanner/` and see **Your batches**.
2. Start a batch: pick Used or New, press **Start batch**. The server names it "First-name MM-DD-YY" (Chicago date).
3. See it as the one open batch, on top, with its counts.
4. Rename it inline (no dialog). Reload keeps the new name.
5. Try a second start (for example from a second tab) and read: "You already have an open batch. Finish it before
   you start a new one."
6. Team and admin can switch between **Mine** and **All sorters**, and each row shows its owner.
7. Signed out, or a lost session: a plain **You are signed out** row with **Sign in again**. An account with no role
   sees "This account can't use the scanner yet". A server error shows the real reason with **Try again**.

Defaults used (Chris has not answered): batch list first. The whole-crop-on-a-mat and 6-digit-code-plus-QR choices
apply to later slices.

## Auth code, A&S review

`requireAuth` now follows A&S's `v2-requireAuth-spec.md` exactly: cookie for the browser OR key for scripts, never
both, and no Bearer requirement before the verifier.

| Request | Answer |
|---|---|
| Session cookie and any `Authorization` header | 400 `ambiguous_credentials`, verifier not called |
| Neither | 401 `unauthenticated`, `WWW-Authenticate: Bearer realm="paidtosort"`, body never read |
| Key only | `verifyKey`; bad or not Bearer → 401 `api_key_invalid` with `error="invalid_token"` |
| Cookie only | same-site check first, then `verifySession`; bad → 401 `session_invalid` (no challenge, key path never tried) |
| Valid, but no role | 403 `forbidden`, `need: "role"` |

- Order: one credential → same-site (cookie only) → auth → role → body cap → no images → crop count.
- Cookie writes need `Origin` equal to the site itself (with `Sec-Fetch-Site` absent or `same-origin`); with no
  `Origin`, only `Sec-Fetch-Site: same-origin` passes. Cookie reads with `Sec-Fetch-Site` `cross-site` or
  `same-site` get 403 `cross_origin_refused`. Key calls are not same-site checked.
- The verifier seam is now two methods, `verifySession(request)` and `verifyKey(request)`. The shipped default is
  still `DenyAllVerifier`, which returns null from both. The fake verifier lives only in `tests/helpers/` and is
  injected by tests.
- `ScannerUserId` is 1 to 64 characters in the Zod schema (`Me.user.id`, `Batch.owner.id`, `Event.user_id`).
  `requireAuth` also fails closed (401) if a verifier ever returns an empty or over-long id.

## Checklist (real results)

| Check | Result | Where |
|---|---|---|
| Signed out shows a plain "Sign in again" row, not a blank page | PASS, local and as shipped | `batch-list.spec.js` L-26; `shipped.spec.js` |
| Sorter A cannot see sorter B's batch | PASS: B's list is empty; a guessed id gives 404 with no data; `owner=all` gives 403 | `batch-list.spec.js` L-13 |
| Reload keeps the batch | PASS (and keeps a rename) | L-01, L-25 |
| Second open batch refused with a plain message | PASS; focus moves to the open batch | L-03 |
| axe clean at 390x844 and 1280x800, light and dark | PASS: 0 findings in 7 states each (signed out, no access, empty, open batch, rename error, admin all sorters, load error); every tap target at least 44 px | `a11y.spec.js` |
| No console errors | PASS in every e2e test (each test fails on any page or console error) | `batch-list.spec.js`, `a11y.spec.js`, `shipped.spec.js` |
| Nothing covers a control; no sideways scroll | PASS at 390 and 1280 | T6/T7 |
| Every action is unique and listed in `web/ACTIONS.md` | PASS | T3/T8, `structure.test.js` |
| A&S §4 tests (12) | PASS, plus 3 extra (bad id fails closed, cookie user is the event author, Sec-Fetch-Site variants) | `tests/cookie-auth.test.ts` |

Commands run on the builder's machine (Nov 28 2026):

| What | Result |
|---|---|
| `npm run check` in `apps/scanner` | spec, Spectral 0 warnings, tsc, vitest **328 passed, 1 skipped**, bundle rebuilt, gitleaks clean |
| `npm run e2e` in `apps/scanner` | **17 passed** (15 local, 2 shipped) |
| Repo `check` job steps | gitleaks `git` and `dir` clean; Redocly valid (the same 6 warnings as `main`); merged spec up to date; contract test on `wrangler pages dev` port 8799: PASS (28 scanner operations answer 401 problem+json signed out) |

## Screenshots

28 full-page screenshots (7 states × 390/1280 × light/dark) are produced by `SHOTS_DIR=<dir> npm run e2e`. They are
attached to the PR, not committed. Pixel baselines wait until Chris OKs the look on preview.

## Front end

- Plain ES modules in `public/scanner/`, no build step, served by Pages at `/scanner/`. `api.js` is the only file
  that calls `fetch`. It sends `credentials: 'same-origin'` and an `Idempotency-Key` on every write, and retries once
  with the same key on 429, 503 or 409 `write_conflict` when `Retry-After` is 5 seconds or less.
- Rules and guards: `apps/scanner/web/ACTIONS.md` (one home per action), `LOCKED.md` (each locked decision names
  the test that guards it), `OWNERS.md`. `structure.test.js` enforces: files under 300 lines, tokens only, no
  `position` outside `.viewer`, no toast, FAB or dialog, no vendor names, and no urgency copy.
- `frontend-wip` was used as a parts bin only (tokens, theme boot, settings schema).

## CI

New `scanner-e2e` job (pinned to `ubuntu-24.04`, which the pinned Playwright supports): install Chromium, then `npm run e2e`. The `.github/workflows/ci.yml`
file is Web Boss's; please review the change.

## Open items and flags

| Item | Owner | Note |
|---|---|---|
| Proposed SQL still says `length(user_id) <= 64` | A&S | The Zod schema is now 1 to 64. The SQL should be `BETWEEN 1 AND 64` to match. The builder did not edit the proposed schema. |
| Real verifier behind `verifySession` / `verifyKey` | A&S | Gate G-2. Until then, `/scanner/` on preview shows "You are signed out" for everyone. |
| Sign-in page address | A&S | "Sign in again" links to `/` until a fixed sign-in URL exists. |
| `_headers` for static pages (CSP, `Permissions-Policy` camera on `/scanner/`, `X-Robots-Tag: noindex`) | A&S + Web Boss | No `public/_headers` yet. Needed before the camera slice. |
| "Keep the New batch screen" (Chris, Nov 24 9:31 AM) vs the inline Start panel | Chris | This slice uses an inline panel on the batch list. A separate screen is a small change if Chris wants it. |
| Resume / open the batch to scan | Builder | Slice 2. |
| Pending users and `/api/me` | A&S | The scanner answers 403 `need: "role"` on all its routes, including `/scanner/me`. The page uses that to show the no-access row. |
