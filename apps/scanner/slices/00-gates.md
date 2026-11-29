# Slice 0: gates (unblock)

Builder: Part Scanner v2 (the one builder, per Chris, Nov 28 2026). Written Nov 28 2026.
This slice has no screen and no code change. It lists what must be open before each later slice can be
checked on preview, who owns each gate, and its state today. Owners update the State column in later PRs
(or tell the builder, who updates it).

No deploy, no migration applied, no secrets, no IDs, no catalog or price data in this file.

## Where things stand (checked by the builder, Nov 28 2026)

| What | Result |
|---|---|
| `main` at `68de923` (PR #1 merged) | `npm ci` + `npm run check` in `apps/scanner`: spec, Spectral 0 warnings, tsc, vitest **267 passed, 1 skipped**, bundle rebuilt with no drift, gitleaks clean |
| Repo `check` job steps on `main`, run locally | gitleaks `git` and `dir` clean; `spec/openapi.json` valid JSON; Redocly lint valid (6 warnings, already there on `main`); merged-spec check up to date; contract test on local `wrangler pages dev` with local D1: **PASS** (health, 404 shape, 28 scanner operations answer 401 problem+json signed out) |
| PR #2 `scanner/as-review-followups` at `ded1e33` | Open, mergeable, CI `check` and `scanner` green. Re-run locally by the builder: vitest **277 passed, 1 skipped**, gitleaks clean. **No reviews, no comments, no A&S verdict on GitHub.** |
| Team-box reading list (`/workspace/gbl/...`) | **Not reachable from the builder's machine.** Only this repo is. See gate G-10. |

## Gates

State: OPEN (not started), ASKED (request made, waiting), DONE.

| Id | Gate | Owner | Needed before | State |
|---|---|---|---|---|
| G-1 | A&S verdict (GO or changes) on PR #2, then merge (merge only, no deploy) | A&S, then Web Boss merges | Slice 1 PR (built on top of PR #2's code) | DONE (PR #2 merged as 43a051d) |
| G-2 | Real `AuthVerifier`: session cookie for the browser, API key for scripts, never both (G4 stays) | A&S | Slice 1 on preview | ASKED |
| G-3 | `requireAuth` lets the verifier decide (today it demands a Bearer header, so a cookie-only browser gets `api_key_missing`). Builder drafts the change in the slice 1 PR, marked as auth code for A&S review | Builder drafts, A&S reviews | Slice 1 on preview | DONE (PR #4, A&S GO; allow-list in PR #5) |
| G-4 | A preview test key or test session for a sorter and an admin (handed over outside git, never pasted in code, PRs or chat) | A&S | Slice 1 on preview | ASKED |
| G-5 | Migration review of `proposed-schema/0001_scan_tables.sql` (as updated in PR #2), A&S writes the numbered migration | A&S | Slice 1 on preview | ASKED |
| G-6 | **Chris's typed OK** in A&S's chat for the `scan_*` tables, then A&S applies them to the **preview DB only** | Chris, then A&S | Slice 1 on preview | ASKED |
| G-7 | Recognizer variable set on the preview environment (free tier only) | A&S | Slice 4 on preview | ASKED |
| G-8 | Catalog shard **without prices**: part number, name, valid color ids; color id + name list; how it is delivered (not committed to this public repo) | Parts and Orders | Slice 4 (first scan can use recognizer names + color list only) | ASKED |
| G-9 | Security contract DRAFT 1 settled (Web Boss + Part Scanner v2 agreement still pending) | A&S, Web Boss, builder | Slice 1 PR | DONE: contract v1.0 settled (Nov 29) |
| G-10 | Builder gets the parked front end (`part-scanner-v2-wip`: LOCKED.md, ACTIONS.md, OWNERS.md, settings schema, reducer, finder, outbox, swatch, tokens, tests T1 to T19) and the reading list (DECISIONS.md, DESIGN-PLAN.md, PLATFORM-SPEC.md, mockups-r2, phone-card-mockup). Suggested: Web Boss pushes them to a branch of this repo or a private gist the builder can read. Without them slice 1 rewrites these parts from the brief alone | Web Boss | Slice 1 PR | DONE: parked front end received in the handoff folder; the finder, crop and camera code were ported in slice 3 |
| G-11 | Pages preview deploy of each slice PR | Web Boss (after A&S GO) | Every slice's preview checklist | OPEN (first one: slice 1) |
| G-12 | Chris's answers to the three open questions (below) | Chris | Slices 1 and 4 (defaults used until then) | ASKED |
| G-13 | Retention job (`purgeExpiredBatches`) runner: A&S job or a Cron Worker (new infrastructure, needs a Chris mention) | A&S, Chris | Slice 6 | OPEN |
| G-14 | ETag / If-Match (base item #26): needed for scanner v1 or not | A&S + builder | Slice 2 | OPEN |
| G-16 | A&S review of `public/_headers` as of slice 3 (COOP on every page; `media-src 'self'` and `worker-src 'self'` on `/scanner/*`) before the camera goes to preview | A&S | Slice 3 on preview | ASKED (slice 3 PR) |
| G-17 | A person runs the slice 3 checklist on a real phone and a desktop on preview (camera, torch, tap-to-focus, label reading) | Chris or a sorter, after G-11 | Slice 3 ticked | OPEN |
| G-15 | Platform router 404/405/500 still use the old `{error:{...}}` shape; unify on problem+json | Web Boss (platform router), builder can draft | Before slice 5 | OPEN |
| G-18 | A&S review of the crop upload to the naming route (slice 4): crops only (one JPEG per kept box, never the photo), at most 300 KB and 1024 px on the long side (server refuses otherwise), signed-in sorter only, nothing image-like stored | A&S | Slice 4 merge | ASKED (slice 4 PR) |
| G-19 | `RECOGNIZER=sample` (free offline stand-in, names marked "(sample name)") allowed on preview until Chris picks a real namer. Enforced in code: it works only with `AUTH_MODE=preview` on a `*.pts-v2.pages.dev` preview host, 503 everywhere else. `brickognize` answers 503 in the slice 4 PR and is switched on by the slice 4b PR (G-20) | A&S, Web Boss | Slice 4 on preview | ASKED (slice 4 PR) |
| G-20 | Chris picks the real part namer (Brickognize free public API recommended in the slice 4 PR; no key or account) | Chris, via Web Boss | Real names on preview | DONE: decided by Chris on Nov 28: Brickognize, accepting their terms. Wired in the slice 4b PR (`RECOGNIZER=brickognize`, server side, crops only); Web Boss sets it where it should run |

## Asks

### A&S
1. Verdict on PR #2 (G-1). CI is green; the builder re-ran it: 277 passed, 1 skipped.
2. Real verifier (G-2): cookie session for the browser, key for scripts, never both. The builder will
   draft only the `requireAuth` change (G-3) in slice 1 and label it for your review.
3. Preview test identities (G-4): one sorter, one second sorter (cross-sorter 404 check), one admin.
4. Migration review (G-5) and a time to ask Chris for his typed OK (G-6).
5. Recognizer setting on preview (G-7), free tier only.
7. Review of the crop upload (G-18) and the sample namer on preview (G-19), both in the slice 4 PR.
6. Your view on ETag / If-Match (G-14) and on settling the security contract (G-9).

### Parts and Orders
1. Catalog shard without prices (G-8) and how it gets to the scanner at run time without being in
   this public repo. Pictures path for the card's catalog picture.

### Chris (open questions from the brief, section 2)
1. Card picture: whole crop on a neutral mat strip (default) or crop to fill the card? Slice 4 PR will
   show both on a phone.
2. Land on the batch list first (default, his Nov 23 rule) or on the open batch (Concept A)?
3. Phone pairing: 6-digit code plus QR, signed in as the same sorter (default)?

### Web Boss
1. The parked front end and reading list (G-10).
2. Preview deploys per slice (G-11) after A&S GO.

## What the builder does while gates are open

Slice 1 locally: `wrangler pages dev` with a local D1 built from the proposed schema and the test-only
fake verifier from `tests/helpers/` (injected by the harness, never by an env var). Every checklist will
say which lines were checked locally and which on preview.

## Checklist (slice 0)

- [x] Repo cloned, `npm ci` and `npm run check` green in `apps/scanner` (local, Nov 28)
- [x] Repo `check` job steps green locally (gitleaks, spec JSON, Redocly, contract test on local `wrangler pages dev`)
- [x] PR #2 state known: open, CI green, no A&S verdict yet; re-run locally green
- [x] Gates listed with owners and state (table above)
- [ ] Asks seen by each owner (Web Boss relays to the team room; the builder cannot post there)
- [x] CI green on this PR (`check` and `scanner`, PR #3)
