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
