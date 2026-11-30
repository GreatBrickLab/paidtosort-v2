# Card-data v2 step 1: display-safe names

Builder: Page Builder for Paid to Sort v2. Nov 30 2026, off `main` at aac9548. Brief: `BRIEF-card-data-v2-20261130.md` §6 and §10 step 1
(API-RULES §18). No schema (database), binding, flag, money-gate, auth, CSP or screen change. Additive fields only.

## What changed

- **Name rules module** `src/scanner/display-names.ts`: `displayName(raw, kind, no?)` for `part`, `fig`, `set`, `color`, `category`, plus
  `NAME_RULES_VERSION = names-2026-11-30.1`. Term list v1 from the brief, **pending approval by Web Boss or Chris**. Brand and product
  lines, licensed themes and vendors are removed everywhere; theme-only words (Friends, City, ...) only in category names; Minifigure →
  Figure and Duplo → Large-scale are replaced; ™ ® © are dropped. A name with no term or symbol comes back byte for byte. Nothing left
  (fewer than 2 letters or digits) gives `Part {no}`, `Figure {no}`, `Set {no}`, `Color` or `Other`, so a display name is never empty.
- **Colors stay unique** (rule 8): the five colors that collide once cleaned get their catalog year range, e.g. Fabuland Brown →
  `Brown (1979–91)`. A test fails on any duplicate color display name.
- **Fields** (raw fields stay, now `deprecated: true` and described "not for display"):
  - `ScannerCandidate` (incl. `chosen` and `identify.candidates`): `display_name`.
  - `ScannerColor` (`colors`, `valid_colors`): `display_name`. `valid_colors` sorts by display name.
  - New `ScannerPiece` for `fig_pieces[]` and `missing_pieces[]` (card and find): `display_name`, `color_display_name`.
  - `ScannerMissingFound`: `display_name`, `color_display_name`. `ScannerFigLink` (`fig_match`, `completes`): `fig_display_name`.
  - `ScannerFind`: `display_name`, `fig_display_name` (null unless fig_completion).
  - `name_rules_version` on every card, the card list, every batch (so the finish summary too) and the finds list.
- `listOf` (platform paging) takes optional extra top-level fields; only the card and finds lists use it.

## Not in this step

- **Event payloads.** `GET .../events` still carries raw catalog names in `card.added` (`identify.candidates[].name`), `card.edited`
  pick/part changes (`from`/`to`) and `card.decided` (`completes.fig_name`). The web client reads these events but shows none of those
  names today (it renders cards from the card views). Known gap for item 6.
- **Category id map** (duplicate category display names): item 9, when parts get a category field. The §6.4 category vectors pass here.
- **Exports** (BSX, CSV, JSON lots) keep raw catalog names: they are import files for the catalog tool, not screens.
- **The web client** still shows the raw `name` fields; switching it is item 6.

## Tests

- `tests/display-names.test.ts`: every §6.4 vector, the QA F12 string (`Tile 1 x 8 with White 'Tribute' Pattern`), unchanged names
  byte for byte, never empty, vendors never survive, the color year rule and duplicate check, a sweep over the stand-in catalog (no listed
  term survives, colors unique), and the new fields on the card, card list, batch (`expand[]=cards`), held fig and finds answers.
- The fig piece expectations in `rules.test.ts` (`LOCK fig-pieces-for-everyone`, `LOCK hold-missing-piece`) and `routes.test.ts` gained
  the two new fields; their behavior is unchanged.
- The full BrickStore catalog sweep runs locally only (`npx tsx` over the snapshot's items, colors and categories). Counts are in the PR;
  no catalog rows are in this public repo.
