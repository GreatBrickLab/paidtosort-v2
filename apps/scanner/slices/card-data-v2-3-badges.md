# Card-data v2 item 3: badge catalog and `badge_details`

Builder: Part Scanner v2 (Page Builder). Nov 30 2026. **Stacks on #51** (`cursor/card-data-v2-1-display-names` at a0ccaad5,
itself off `main` a8dcc9a): it uses item 1's `NAME_RULES_VERSION` (ETag, list field) and term lists (copy check). Merges after #51.
Brief: `BRIEF-card-data-v2-20261130` §4 and §10 step 3; API-RULES §18; package spec `scannerListBadges`, `ScannerBadgeInfo(List)`.

No auth, key, scope, tenant, schema (database) or binding change. API only; the web client switch to this text is item 6.

## What changed

- **`GET /api/v1/scanner/badges`** (`scannerListBadges`, `batches:read`): `{object: "list", name_rules_version, data: ScannerBadgeInfo[]}`
  in display order. Each entry: `id`, `title` (≤40), `short_text` (≤24), `description` (≤200 or null), `tone`
  (`info|attention|success|rare|wanted`, extensible), `icon` (token, not a URL).
  - Role-filtered like the cards: a sorter gets no `rare_*`, `parts_we_need` or `order_needs` (5 entries); team and admin get all 10.
  - Strong `ETag` = `"<name_rules_version>.<24 hex of SHA-256 over version + exact copy>"`, so it changes with the version and with
    any copy change, and differs per role filter. `If-None-Match` (`*`, a list, `W/` ignored) → 304, no body, same ETag.
  - `Cache-Control` stays the platform standard `private, no-store` (A&S standard headers on every reply, checked by the security
    kit). The brief's `private, max-age=3600` is a question for A&S; clients revalidate with `If-None-Match` meanwhile.
- **`badge_details[]` on every card**: the same objects as the catalog, for that card's (already role-filtered) `badges`, in
  display order. `badges` (ids) unchanged.
- **Copy** (`src/scanner/badges.ts`, en-US): short texts are the ones the batch screen shows today; rare tiers say a word only
  (`Rare`, `Very rare`, `Rarest`), never an amount. `ScannerBadge` description no longer says the rare tiers "show a value"
  (the UI copy rule wins, brief §4 conflict note) and is marked `x-extensible`.

## Tests

`tests/badges.test.ts`: role filter, ETag/304 (current, weak, list, stale, other role), ETag changes with the version and the
copy, 401/403; the CI copy check (every text passes `displayName` unchanged, no listed/theme/replaced term or vendor name, no digit
or currency sign, no urgency wording, no markup; lengths and icon tokens; ids match the enum); `badge_details` equals the catalog
objects in display order. `routes.test.ts` covers the 200 against the contract.

## Review fixes (A&S PR54-REVIEW and API Manager REVIEW-PR54 at febc77fc), after merging #51 (with main and #53)

- The branch merges #51's branch, which now has main and #53's values gate, with no rebase. Only the bundle conflicted, and it was
  rebuilt. #53's `values` (card and list), the team/admin-only `value_cents`/`currency` and strict `include[]` sit alongside
  `badge_details`, `/badges` and #51's display names.
- **API M1 / A&S L4:** the `held_fig` description is now "This part finishes a held figure in this batch. Set it aside for that
  figure." The title is unchanged, and a test fails on any "your" in badge copy.
- **N1:** the 304 test checks `Cache-Control: private, no-store` and `Vary: Cookie, Authorization`, as on the 200.
- **A&S L1:** a scanner-role key without `batches:read` gets 403 `forbidden`, `need: batches:read`, on `/badges`. Tested.
- **A&S L3:** `/badges` takes no query parameters; any one is 400 `invalid_request`. Tested.
- **Caching (A&S):** `private, no-store` plus `Vary: Cookie, Authorization` plus ETag/304, never a `max-age`. The route text and the
  spec (200/304 headers) say so.
- **`badge_details`** is always sent and required (API Manager's call). The copy stays placeholder.
