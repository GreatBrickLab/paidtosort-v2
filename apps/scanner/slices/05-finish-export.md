# Slice 5: Finish, admin export, Processed, reopen

Builder: Part Scanner v2. Written Nov 29 2026. Base: `main` at `99eb876b` (#16 merged).

The server routes were already in place (finish, reopen, processed, exports). This slice builds the screens for them and
adds the tests from the brief. There is no migration, no deploy and no spec change; the only server change is a new test.

## What the screens do

**Live edge (S2), only for the owner of an open batch.** The finish row says one of four things:

| Batch | Finish row |
|---|---|
| No cards | "Finish shows up here once you have a card and every card is decided." No Finish button. |
| Undecided cards | "N cards left." with **Next card**, plus **Next one to check by hand** when one needs it. No Finish button. |
| All decided, crops still being named | "N photo boxes are still being named. Finish is here when that is done." |
| All decided | "All N cards decided." with the one **Finish batch** button. |

- **Next card** and **Next one to check by hand** open that card as the big card and move focus to its heading. The page
  stays the same (no route change).
- **Finish batch** first sends anything still waiting in the outbox. If changes are still unsent, it says so and doesn't
  finish. If the server refuses with `cards_undecided` (for example, another device reopened a card), the screen syncs, says
  how many cards still need a decision, and moves focus to the first one the server names (`first_card_id`).

**Finished panel (S2, top of a finished or Processed batch).**

- **Contents:**
  - The heading "Batch finished" or "Processed". Focus moves to it after Finish.
  - The totals: parts, lots and drawers; new lots; held minifigs; and what was left out of the file (dropped, set aside,
    unknown).
  - For team and admin only, the estimated value (see below).
- **The owner** gets **Reopen this batch** until it is Processed. Focus then returns to the drawer label box.
- **Admins (the `exports:create` scope)** get **Inventory file** (BSX) and **Spreadsheet** (CSV):
  - Each download makes a new file, and the panel lists what was downloaded, with lots and any approved lots left out.
  - After a download, "Mark as Processed?" asks **Mark as Processed** or **Not now**. Not now lasts for this visit; the
    question is asked again on the next visit while the batch has exports and is still Finished.
- **The download** is a same-origin link to the server's file URL, so the session cookie goes with it and nothing is kept on
  the device. The no-photo-storage guard (no `createObjectURL`) stays as it is.

`ACTIONS.md` now says "Shipped so far: **slice 5**". Export and Processed live on S2 only: S1's finished rows open the
batch, so each action has one home.

## Web Boss decisions (Nov 29)

1. **Finish-screen value: team and admin only.**
   - **Server:** a sorter's finish summary and finished batch never carry `estimated_value_cents` or `currency`. This uses
     the same fail-closed role check as L-40 and was already in place. The new test
     `rules.test.ts › LOCK finish-screen value: …` finishes a batch as a sorter, team and admin and checks all three.
   - **Screen:** `ui/team-value.js` is the one file allowed to show money. It shows "Estimated value: $X.XX" only when the
     server sent the field, and builds nothing otherwise.
   - **Guards:** the no-money guard still covers every other scanner file. A new structure test checks that the file has no
     money of its own, returns null without the field, and is used only by the finished panel.
   - **E2E:** the sorter test checks that no money text is on the page and that no API answer carried a value field.
   - Recorded as an L-40 scope note.
2. **Quick feedback prompt: left out.**

## Tests

The brief's failures 2 to 5 are in `web/tests/e2e/finish.spec.js`:

| Brief | Test |
|---|---|
| Finish absent unless every card is decided and at least 1 exists; API 409 `no_cards` / `cards_undecided` | `Finish is absent until there is a card and every card is decided; the server refuses with 409 no_cards or cards_undecided` |
| Exactly one Finish `data-action` | `exactly one Finish action exists, at the live edge` |
| "Next card" focuses the first undecided card heading (`document.activeElement`) | `Next card focuses the first undecided card heading without a route change` |
| No route change; focus lands on the card | the same test, plus `a refused Finish moves focus to the first undecided card the server names, on the same page` |

The other tests:

- **Sorter:** `a sorter finishes, sees the totals with no money anywhere and no export, gets 403 from the export route, and
  can reopen`.
- **Admin:** `an admin sees the value, downloads the inventory file and the spreadsheet (the same bytes every time), then
  marks it Processed`.
  - The BSX file is checked for BrickStoreXML, the drawer in Remarks, and no Price or Cost.
  - Downloading it again through `download_url` gives the same bytes.
  - CSV is downloaded too.
  - After Processed, the sorter has no Reopen and the server answers 409 `batch_processed`.
- **BSX snapshot:** `bsx.test.ts › LOCK bsx-format snapshot` and `› LOCK bsx-end-to-end snapshot from a real batch`, both
  already in place.
- **Axe and tap sizes:** four new runs (390 and 1280 px, light and dark) cover cards left, ready to finish, finished as
  sorter, finished as admin, exported with the Processed question, and Processed.

**LOCKED:**
- L-12 now lists the finish screen guards.
- L-40 has the scope note.
- New: L-43 (only admins export; BSX and CSV; same bytes; the Processed question) and L-44 (reopen until Processed).
- L-42 is left for #19 (4e.1).

## Still needed

- [ ] **BrickStore import by hand, once (Chris or Web Boss).** Download a BSX from a finished preview batch as admin, open it
      in BrickStore, and check the lots, colors, quantities and drawer remarks.
- [x] A sorter has no export button and gets 403 from the server (e2e above).

## Results (local, Nov 29)

- spec, lint:spec, typecheck, `npm test` (473 passed, 1 skipped), bundle:pages, gitleaks (no leaks),
  merge-platform-spec `--check` (up to date).
- Full e2e: 90 passed (the 6 new finish tests and 4 new axe runs included).
- Seen in the 390 px screenshots: a finished batch's drawer still says "Open now" in the list. That label belongs to the
  drawer timeline, which collapses finished drawers in slice 6; it is not changed here.
