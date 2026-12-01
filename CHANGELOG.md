# Change log (Paid to Sort v2)

One line per change: when (Central Time), what, who approved it, result. Newest at the bottom of
each day.

## Nov 24, 2026

- 11:29 AM CT: v2.paidtosort.com created (Pages `pts-v2`, D1 `pts-v2-db`, KV `pts-v2-kv`,
  DNS CNAME `v2`). Approved by Chris (typed OK). Owner: Web Boss.
- 11:31 to 11:33 AM CT: 18 base requirements added to README.md. Source: Chris's own words.
- 11:33 AM CT: placeholder deployed (health with DB check, openapi.json, error contract, JSON
  logs). Gitleaks clean first. Contract test passed on pts-v2.pages.dev and v2.paidtosort.com at
  11:35 AM CT. Staging and live unchanged.
- 11:36 AM CT: BEST-PRACTICE-CHECK.md written (lookup only, no changes).
- 11:45 AM CT: Chris told the team to make professional technical decisions and do free,
  reversible work without waiting on him.
- Late morning: README.md updated (no deploy): requirement #1 reworded, #10 sandbox site replaced
  with a seeded test database and test keys, #9 idempotency limited to creates and money moves
  stored in D1, #6 pay caps enforced in D1; requirements #19 to #28 added; Conventions and
  Ownership sections added. New files: DEFINITION-OF-DONE.md, OWNERS.md, CHANGELOG.md,
  ROADMAP.md, .gitignore, redocly.yaml, .github/workflows/ci.yml. Folder put under git (local
  commit only, not pushed; Accounts and Security reviews before the first push). Owner: Web Boss.
- 12:10 PM CT (proposed, PR from Part Scanner v2, not merged): scanner v0 slice. `apps/scanner/` (source, tests,
  generated contract, prebuilt Pages bundle), `/api/v1/scanner/*` mounted fail-closed (every call 401 until A&S
  auth), 28 scanner operations merged into spec/openapi.json, contract test checks each one signed out. No tables,
  no secrets, no deploy. Needs: A&S review, Web Boss merge.
- 12:35 PM CT (proposed, PR #1 review fixes from Part Scanner v2, not merged): A&S M1/M1b/G1-G8 and Web Boss review
  items. Auth before any body read; byte-counted size caps; atomic naming reservation with a shared cap; session-cookie-only
  credential checks on every route; no local-auth or stub switch in shipped code; sync payload allow-list; 5,000 events per
  batch; MIT license and third-party notices; scanner CI job installs checksum-verified gitleaks. No tables, no deploy.

## Nov 30, 2026

- PR #59 (merged): scanner `display.drawer_label` now shows the drawer's first typed spelling (`drawer_code_entered`,
  trimmed, spaces collapsed), not the folded key, and `display.photo_label` reads "Box" ("Photo 1 · Box 4"), the same as
  the screen. Display text only, no contract change (API Manager review of #59, N1).
- (proposed, gate-screens PR, not merged): `GET /api/v1/scanner/me` answers every signed-in caller, including pending and
  store-less ones, with `user.role` (`pending` when there's no scanner role) and a new `store_known` field (A&S API-O5-O6
  C1). The scanner screens' pending and no-store gates read their state from it, show the real reason with no retry, and
  have Sign out (QA 7dec9a6f F1, F2). Badge chips for wanted, held_fig and rare_* get their own styles (N3). No D1 change.
  A caller with no store or an unknown store gets `key.scopes: []` on `/me` (A&S #61 review). The offline log and the
  finish row use the shared signed-out check (a 403 with `/me` refused too is signed out, not "gone"). Fixed: a drawer's
  first typed spelling was briefly lost after a sync, before the next pull (e2e T17, L-63/L-64).
- (proposed, QA eb24eee9 follow-ups PR, not merged): on the scanner batch screen, the open card's meta line breaks only
  between items, never inside a drawer code or the count (N4); the Next panel has no empty rows or space (N5); Sign out and
  every "Sign in again" land on the scanner sign-in page instead of the platform root. The offline log's pull step and the
  fig routes use the shared signed-out check (A&S #61 review L1, L2). Screens only, no API or D1 change.
- (proposed, sign-in preview gate PR, not merged): the scanner sign-in page checks the host against the server's preview
  rule (`<label>.pts-v2.pages.dev`, the same pattern as A&S's `PREVIEW_HOST_RE`) before it renders. Anywhere else, the bare
  production host included, it shows only "Staff sign-in isn't available here yet": no key field, no form and no request to
  the sign-in endpoint. The server stays the real gate (404 off preview, unchanged). Screens only, no API or D1 change.
- (same PR) QA 28bd7fb N4: on the batch screen, sorter and team views, each " · " in a card's meta line stays with the item
  before it (no-break space, then the dot), so at 390 no line starts with a dot. New e2e tests: that line-box check on both
  views, an unsent change surviving sign-out for the same person, and the offline message on Part out, Hold and This is a
  minifig.

## Dec 1, 2026

- (proposed, platform job P PR #66, draft, not merged): the scanner API switches to the public contract 0.2.0-draft1
  (Bricqer-aligned shape). Singular paths with a trailing slash (old paths are a JSON 404), camelCase JSON, UPPER_CASE
  choices, `scanner:camelCase` event types, `?page=N` lists with a `page` envelope, money as 2-decimal strings, and DRF error
  bodies. Signed out is one 403, with no 401 and no WWW-Authenticate. The server entry points (Worker, Pages, local test
  server) serve the public edge, and `GET /scanner/openapi.json` serves `contract/openapi.json` exactly. The platform spec
  merges the public contract. The scanner screens and offline log speak the new shape. Queued offline events keep their
  stored form and convert at send time, so no device data migration is needed. Screens decide on status and field key only,
  never on message text (C10). Also: the API Manager review fixes (no snake_case aliases, purged old event names, the
  Bricqer query choice text, OPTIONS `actions`, the outbox reasons enum, `card.edited` field names, fixed same-origin text)
  and the A&S key-id request updated (stable id per key, new id on rotation; now marked phase 2). A&S early-review fixes:
  the internal app answers scanner requests only when the edge handed them over (an in-process marker), and encoded,
  odd-case, doubled-slash or `%2F` spellings of `/api/v1` are a JSON 404 at the edge; the locked order (unrouted 404,
  ambiguous 400, signed-out 403, wrong-method 405 with Allow, role/store 403), with OPTIONS, the `/scanner/` root and
  HEAD `/me/` gated like every route (only GET `/me/` is exempt, LOCKED L-65 amended) and no CORS; a bad or past-the-end
  `?page` is the 404 "Invalid page." only after auth, role and store; on Pages the `denied_by` line is kept. Phone-link
  refusal order recorded in ROADMAP.md. Asset version `?v=20261201-1`. No D1 change.
  The rename map (`slices/bricqer-shape-map.md`) is now generated from the edge's own rules in `shape.ts` and `edge.ts`
  (API Manager F7), with a test that the committed map matches; that fixed four stale rows (card.edited field names, the
  fixed 405 and 415 texts, pieces_decided on undo-part-out) and a few more bodies the old copy had wrong.
  More than one crop is now `400 {"crop":["Send 1 crop per request (got N)."]}`, as the contract says (API Manager F8);
  only the two-credential 400 is a bare list, a JSON body that cannot be parsed is `{"detail":"JSON parse error."}`, and a
  test checks every 400 the edge makes against the contract. Off preview, `/api/v1/auth/*` is the usual JSON 404 (N13).
- Follow-up to #66 (PR pending review): the request `events[].type` list is marked `x-extensible: true` in the contract
  (API Manager N11), and off preview `/api/v1/auth/*` with two credentials or a cross-site cookie POST is now the JSON 404
  too, not the internal 400/403 (A&S L9; edge only, preview unchanged). No D1 change.
  Same PR: the pending and no-store gate Sign out buttons are 48 px tall (QA e5f80fb measured 43-44 px); asset version
  `?v=20261201-2`. An e2e check confirms every screen calls only public trailing-slash paths; no screen calls `/store/` or
  `/badge/` yet, because the client switch (card-data v2 item 6) was never built.
