# Card-data v2 item 5: `display` on cards and batches

Builder: Part Scanner v2 (Page Builder). Nov 30 2026. BRIEF-card-data-v2-20261130 §5 and §10 step 5. There's no addendum for item 5.
Off `main` at 7584420 (#55, item 4, merged): the zone and locale come from the store helper added there. This replaces the earlier stacked PR #56.

API only. No auth-seam, key, scope, database schema, table or binding change, and no screen change (the client switch is item 6).

## What changed

- **`display` (`ScannerCardDisplay`) on every card**: `drawer_label` ("Drawer TEST-A1", null with no drawer), `photo_label`
  ("Photo 1 · box 4", "Photo 1" with no box, null with no photo), `created_at_text` ("Nov 30, 6:41 AM"), `created_at_local`
  (RFC 3339 with the zone's offset at that moment, whole seconds) and `time_zone`. That covers every route that returns a card:
  the card, the list, batch `expand[]=cards`, the writes and part-out.
- **`display` (`ScannerBatchDisplay`) on every batch**: `name` (= `batch.name`), `created_at_text` ("Mon Nov 30, 6:12 AM"),
  `finished_at_text` / `processed_at_text` (null until set) and `time_zone`. That covers get, list, create, rename, finish (its
  summary's batch), reopen and processed.
- The zone and locale are the caller's store from `storeOf(principal)` (item 4), never a request value. Today that's
  America/Chicago, en-US. Raw fields (`created_at` etc. in UTC `Z`, `drawer_code`, `photo_number`, `box`) are unchanged.
- `src/scanner/display.ts`: en-US text is built from Intl's numeric wall-clock fields, so it doesn't depend on the runtime's ICU
  spacing (newer ICU puts U+202F before AM/PM). Other locales use Intl, with no-break spaces turned into plain spaces.
- Both objects are required in the spec (one shape, as with `values` and `badge_details`).

## Tests (`tests/display.test.ts`)

- the DST change on 2026-11-01: 06:30Z is 1:30 AM -05:00 and 07:30Z is 1:30 AM -06:00 (same text, different offsets), and 08:30Z
  is 2:30 AM -06:00;
- spring forward; midnight and noon; the UTC date line; milliseconds;
- a year sweep proving `created_at_local` names the same instant as `created_at`;
- another zone and locale (Berlin, Kolkata +05:30); the null cases for both labels;
- route checks on card, list, batch, expand, batch list and finish.
- The reducer is untouched, and the rules and reducer tests are still green.

## Follow-up (stacked on #57 at cb12450): year, and API review #57 N1, N2, N4

- **Year** (display addendum, review Q1): `created_at_text` and the batch `*_text` fields add the year when the time's local year
  differs from the current local year in the store zone: "Nov 30, 2025, 6:41 AM", "Mon Nov 30, 2025, 6:12 AM". The current time
  is the request clock (`deps.now`). Both years are local, not UTC (2026-01-01T03:00Z is Dec 31, 2025 in Chicago).
- **N1:** `cardView` needs `zone` (now a `DisplayCtx`: zone, locale and clock), the same as `batchView` and `finishSummary`.
  `DEFAULT_ZONE` is gone, so a new caller can't silently get Chicago time.
- **N2:** one `TimeZone` schema serves `ScannerStore.time_zone` and both display objects.
- **N4:** the `need` field text in the problem schema now lists a scope, `owner`, `role` and `store`.
- Not here: N3 (validate zones once stores move to a table) and N5 (the CHANGELOG line, queued for the docs PR).
