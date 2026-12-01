# Drawer-code widening: location codes up to 128 characters

Builder: Part Scanner v2 (Page Builder). Nov 30 2026, off `main` at a8dcc9a (#50). BUILDER-QUEUE row 8.
Brief: `BRIEF-drawer-code-widening-20261130` (API Manager, READY 8:00 AM CT), API-RULES §9.9 (rev 7.1), package spec 1.3.3.
Decisions: Web Boss, Nov 30 7:58 AM CT (the four drawer-code answers); P&O's Nov 27 count relayed 8:00 AM CT.

No auth, key, scope, tenant or binding change. Schema: none (drawer codes live only inside `scan_events.payload_json`, see the PR body §6).

## What changed

- **One key function.** `drawerKey` in `names.ts` (Key A). A code that is valid today keeps today's key (legacy branch first,
  `normDrawer` unchanged). Anything else is trimmed, every whitespace run (LF and CRLF too) becomes one space, and only ASCII a-z
  is upper-cased; other characters keep their code point. Never truncated, never hashed. LOCK `drawer-key-legacy-equal` (L-63).
- **Input rule, every input point** (open drawer `code`, photo `drawer_code`, card `meta.drawer_code`, synced `drawer.opened`
  `code` and `photo.taken` `drawer_code`): 1 to 128 code points, no control characters except LF and CRLF, not blank.
  Routes answer 400 `invalid_request` with `errors[].code` = `drawer_code_too_long`, `drawer_code_invalid_character` or
  `drawer_code_blank`; sync puts the event in `rejected[]` with `bad_drawer_code`. Nothing is written, the current drawer stays,
  and an invalid code never falls back to the current drawer (a missing one still means "current"). LOCK
  `drawer-code-no-silent-drop` (L-64).
- **Stored as sent, exported as stored.** A new `drawer.opened` keeps `code` byte for byte. It is the drawer's
  `drawer_code_entered` (first spelling per key wins). BSX `Remarks` (XML-escaped, LF as `&#10;`, CR as `&#13;`), CSV `Drawer`
  (RFC 4180) and JSON (`drawer_code_entered`, next to `drawer_code`, the key) write it unchanged.
- **Replay unchanged.** The server stamps `drawer_key: "a1"` on every new `drawer.opened`, `photo.taken` and `card.added`
  payload. The reducers (server and browser) use `drawerKey` only for marked events; unmarked (older) events keep today's rule,
  including its silent fallback, so no stored batch changes. Clients cannot send the marker (`unknown_payload_key`). The browser
  reducer also treats this device's unsent events (no `seq` yet) as new, the same way the server will.
- **Batch screen.** The location field has no 40-character cap and no forced capitals (the code is kept as typed). A bad code keeps
  the typed text and shows the reason inline (`role="alert"`, no vendor names). A refused outbox event shows in the refused list.
  Long codes wrap instead of pushing the 390 screen sideways.
- **Contract.** `ScannerDrawerCode` (key) widened to max 128 with the §3 key pattern; input fields max 128 with the input pattern;
  `ScannerDrawer.drawer_code_entered` and export lots `drawer_code_entered` added; listed in the behavior-change paragraph.
  Problem `errors[]` items may carry a machine `code`.
- **T4 script.** `scripts/check-location-keys.mjs <export-file> [--column name] [--list]` prints counts only (distinct codes,
  max length, collision groups, control-character and leading/trailing-space counts). It never writes codes to a file. CI never
  runs it. P&O runs it on the box against the current export before go-live.

## Numbers

- **T3:** 24,682 synthetic codes (seeded, no real data), 49,144 variants, all keys distinct, every variant on its canonical key:
  about 0.5 s alone on the box (0.46 to 0.52 s over 3 runs), about 0.8 s inside the full suite. The test fails over 2 s.
- **Affected codes: none (Nov 27 export).** P&O's count found 0 codes with control characters and 0 with leading or trailing spaces,
  so there is no rename list. If a later export shows some, P&O sends the list through Web Boss.

## Tests

- `tests/drawer-key.test.ts`: T1 (Key A table), T2 (legacy equality, 10,000 seeded strings, `ſhelf-1` / `ıa` / `ﬀ1`, reference
  copy of today's `normDrawer`), T3, T8 (unmarked log with a 30-character code), marked events and first spelling at reducer level.
- `tests/drawer-code-routes.test.ts`: T5 at all input points, T6 (no silent drop, sync rejections, missing code = current drawer,
  server marker), T7 (BSX, CSV, JSON parsed back), T9 (first spelling), T10 (spec).
- `reducer-parity.test.js`: browser and server agree on `drawerKey`, `drawerCodeProblem` and marked events.
- `batch-screen.spec.js`: the refused-label test now uses a too-long code; new 390 test (inline alert, typed text kept, axe 0,
  long codes open and do not overflow).
- Changed LOCK assertions (behavior change from the brief): `rules.test.ts › LOCK drawers-case-insensitive-shown-upper` now refuses a
  129-character code instead of `***` (valid now); `bsx.test.ts` JSON shape gains `drawer_code_entered`; the BSX end-to-end
  snapshot's `Remarks` are the codes as typed (`test-a1`, `test-b2`) instead of the key.

## A&S review fixes (NO-GO at 9afbf4ea, PR52-REVIEW-20261130)

- **M1:** `drawerCodeProblem` (server `names.ts` and browser `shared/reducer.js`) now also refuses, as
  `drawer_code_invalid_character`, the recognizer's unsafe set (bidi marks, overrides and isolates, zero-width and format
  characters, U+2028/2029, BOM, soft hyphen, U+061C, Hangul fillers, U+180E, variation selectors, U+FFF9-FFFC, tag characters,
  the variation selector supplement), every noncharacter (U+FFFE/FFFF included) and lone surrogates. A code made only of
  invisible characters is refused. The list lives once in `names.ts` (`UNSAFE_CHAR_CLASS`); the recognizer's `cleanName` builds
  its regex from it, and a test checks that the browser copy is identical. The spec patterns (`drawer_code_entered`, the inputs and
  `ScannerDrawerCode`) are narrowed to match. A&S's lock `LOCK drawer-code-no-invisible` is added as written
  (`tests/drawer-code-no-invisible.test.ts`). P&O should re-run `check-location-keys.mjs` on the current export.
- **L1:** the card list `?drawer=` filter uses the same check: an invalid code is 400 `invalid_request` with `errors[].field`
  `query.drawer` and `errors[].code`, not an empty list. Its query cap went from 40 to 512 UTF-16 units so a long valid code can filter.
- **L2:** the CSV formula guard also catches a formula sign after leading whitespace or quotes, and the fullwidth `＝＋－＠`
  (`/^[\s"']*[=+\-@\t\r＝＋－＠]/`), on every cell.

## Follow-up (QA of preview 66bd41c)

- F1: the drawer field no longer forces capitals (`text-transform` removed).
- N1: headings, the status line, the Next panel and sync notes show the first typed spelling (`entered`, kept by the browser reducer
  by the server's rule); the folded key is for matching only.
- N2: a new inline error clears the last "Drawer … started." line.
- N3: spec text updated: codes are stored as typed, matched case-folded by the key, and screens show the first typed spelling.
- Open: LOCKED L-06 still reads "shown in UPPER"; its tests check the matching key and still pass. Its wording needs Web Boss's call.
