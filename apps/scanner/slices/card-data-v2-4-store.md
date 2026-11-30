# Card-data v2 item 4: store settings (`GET /scanner/store`)

Builder: Part Scanner v2 (Page Builder). Nov 30 2026, off `main` at 16e12ac (#53 merge). BUILDER-QUEUE row 3, card-data v2 item 4.
Brief: `BRIEF-card-data-v2-20261130` §5 and §10 step 4; API-RULES §5; package spec `Store` (`getStore`). There's no addendum for item 4.
Doesn't need items 1-3, so it isn't stacked on them.

No auth-seam, key, scope, schema (database), table or binding change. API only; no screen change (the client switch is item 6).

## What changed

- **`GET /api/v1/scanner/store`** (`scannerGetStore`, schema `ScannerStore`): `object:"store"`, `id`, `name`, `time_zone`,
  `currency`, `locale`. Today it returns `sto_greatbricklab`, Great Brick Lab, `America/Chicago` (LOCKED L-02), `USD`, `en-US`.
  Any role with `batches:read` (sorter, team, admin) can read it; pending → 403; no credential → 401. Standard
  `Cache-Control: private, no-store`. Like every `/scanner/*` call, it answers 503 `catalog_not_configured` where the catalog
  isn't connected (LOCK catalog-gate is unchanged).
- **Tenant-scoped helper** `src/scanner/tenant.ts` `storeOf(principal, registry)`: the store comes only from the principal.
  - Before phase 1, a principal with no `store_id` belongs to the single store.
  - Once A&S's phase-1 verifier puts `store_id` on the principal, that store is used.
  - An unknown `store_id` fails closed: 403 `forbidden`, `need: "store"`.
  - The handler reads no query, header or body value. `platform/auth.ts` (the A&S seam) is unchanged: `store_id` is read as an
    optional extra field on the principal.
- **Tests** (`tests/store.test.ts`):
  - the values for each role, by key and by session cookie; 401/403;
  - `store_id` / `store` / `time_zone` in the query, and `x-store-id` / `store-id` headers, are ignored;
  - unknown `store_id` → 403 `need: store`;
  - **LOCK store-from-session**: with two stores, store A's session gets only A's settings, whatever store id it sends; B gets B.
  - It also has a security.test ROUTES row and a routes.test contract-conformance row.

## Decisions (noted for review)

- **Path:** the brief and the package spec say `GET /api/v1/store` (`getStore`, `Store`). This repo's section owns only
  `/scanner/*` paths: the merge script refuses other paths, and the contract test needs every path under `/scanner/` with
  `scanner`-prefixed ids. So this ships as `/api/v1/scanner/store`. A platform alias at `/api/v1/store` can be added when the
  platform section exists or when Web Boss says to widen what the scanner owns.
- **`export_notes`** (in the package `Store` schema, tied to L-15 and a 0003 column) is left out: it isn't in item 4 and needs a
  table column.
