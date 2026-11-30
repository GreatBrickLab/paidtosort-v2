# Card-data v2 item 2: `include[]=values` grant or refuse

Builder: Part Scanner v2 (Page Builder). Nov 30 2026, off `main` at a8dcc9a (#50 merge). BUILDER-QUEUE row 3, card-data v2 item 2.
Brief: `BRIEF-card-data-v2-20261130` §7a and §10 step 2; API-RULES §8.3; package spec `ValuesStatus`.
Does not depend on item 1 (#51), so it does not stack on it.

No auth, key, scope, tenant, schema (database) or binding change. API only; no screen change (the client switch is item 6).

## What changed

- **`values` (`ScannerValuesStatus`) on every card** (`requested`, `granted`, `reason`) and on the card list envelope.
  - Team or admin with `include[]=values`: `{requested: true, granted: true, reason: null}`, and the card carries `value_cents` + `currency`
    as before. With `granted: true`, `value_cents: null` means only "no price data".
  - Sorter with `include[]=values`: `{requested: true, granted: false, reason: "role"}`; no `value_cents` or `currency` anywhere in the
    response (unchanged gate, now stated instead of silent).
  - Without `include[]=values`: `{requested: false, granted: false, reason: "not_requested"}`.
  - Write routes that return a card take no `include[]`, so their card says `not_requested`.
  - `reason` is `x-extensible`; `store_policy` is in the enum but reserved (no per-store value policy exists yet), never sent.
- **Unknown `include[]`** (e.g. `bogus`) on the card list, one card and the batch: 400 `invalid_request` with `errors[]` (the enum
  was already strict; now tested and documented).
- **Unchanged:** the fig value area (`minifig`, L-40/L-54) is its own role gate, sent to sorters by name, and is not part of
  `include[]=values`. Order refs stay team/admin only.
- **Not in this item:** `PUT /api/v1/me/settings` (`show_part_values`) needs a table, so it is out of the build order (brief §10 note).

## Tests

`tests/card-values-status.test.ts`: per-role status on the list, one card and batch `expand[]=cards`; sorter gets no `value_cents`
anywhere; `not_requested` for all roles; `include[]=bogus` → 400 on three routes; a write route says `not_requested`. Every response
is checked against the generated spec.
