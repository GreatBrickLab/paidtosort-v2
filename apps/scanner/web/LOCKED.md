# Part Scanner: locked behaviors

These are the behaviors Chris approved. Each one has (or will have, in the slice named) a test that fails if the behavior breaks.
Rule (Chris, Nov 24, 2026, 7:34 AM CT): before building any change, check it against this file and DECISIONS.md. If the change
breaks a locked behavior, say so plainly and offer a version that fits. A behavior is unlocked only by Chris's own newer words,
and the test changes in the same commit.

Carried over from the parked front end (Nov 24, L-01 to L-24) and re-pointed at the real API. A guard is written as
`file › test title`; `web/tests/unit/structure.test.js` checks that every guard named here exists (in `web/tests/` or `tests/`).
Rows whose guard says "slice N" are not built yet; their parked tests are ported in that slice.

| # | Behavior | Decision (CT) | Guard test(s) |
|---|---|---|---|
| L-01 | Opening the scanner shows the batch list first, with the open batch on top. | Nov 23, 9:08 AM | `batch-list.spec.js › L-01 batch list first: start a batch, it is the open batch on top, reload keeps it` |
| L-02 | Batches are auto-named "First MM-DD-YY" in Chicago time, then B, C for the same day. | Nov 23 R1 | `routes.test.ts › create batch: server-made name, bat_ id, cents + currency` · `rules.test.ts › LOCK reopen-needs-no-other-open-batch` · `batch-list.spec.js › L-02 auto name is first name and Chicago date` |
| L-03 | One open batch per sorter. | Nov 23 R1 #19, 2:46 PM | `routes.test.ts › second open batch is refused with the open batch id` · `batch-list.spec.js › L-03 a second open batch is refused with a plain message` |
| L-04 | Batches live on the server. The device keeps only an offline outbox that syncs up. Resume on any device shows every card. | Nov 24, 7:46 AM | `batch-screen.spec.js › T1 reload and a second device show the same drawers` · `batch-screen.spec.js › T11 server down: the change survives a reload on this device, then Try now sends it once` · `batch-log.test.js › a second device sees the first device's drawers` · `structure.test.js › indexedDB only in batch-log.js` · cards: slice 4 |
| L-05 | The save label never says "Synced" while a change is still waiting. | Nov 23, 2:23 PM | `batch-screen.spec.js › T11 airplane mode: the label waits on this device, the line says N changes waiting, then synced` · `batch-log.test.js › syncText never claims synced while anything waits` |
| L-06 | Drawer codes are case-insensitive and shown in UPPER. | Nov 23 R1 #6 | `rules.test.ts › LOCK drawers-case-insensitive-shown-upper: test-a1, TEST-A1 and " Test-A1 " are one drawer` · `reducer-parity.test.js › drawer codes normalize the same way` · `batch-screen.spec.js › T17 a new drawer is a divider: 3d shows 3D, the next label adds a divider, no drawer page` |
| L-07 | Scanning a second label adds a divider on the same page. There is no form page. | Nov 23 R2 #3 | `batch-screen.spec.js › T17 a new drawer is a divider: 3d shows 3D, the next label adds a divider, no drawer page` |
| L-08 | One photo can hold many parts: N boxes make N cards. An empty crop is "not a part" and is never sent. | Nov 23 R1 | slice 3 |
| L-09 | The same part, color and condition in a drawer merge into one lot. Another drawer keeps its own lot. | Nov 23 R1 | slice 4 |
| L-10 | Below 0.70, or when the top two are within 0.05, the card goes to check by hand. Approve waits for a pick. | Nov 23 R2 | `rules.test.ts › LOCK check-by-hand-below-0.70: no pre-pick, Approve blocked until a pick` · screen: slice 4 |
| L-11 | Real naming errors (429 countdown, 502, 504, timeout) show the real reason and a Retry button. Never "no parts found" for an error. | v1 review T18 | `rules.test.ts › LOCK id-service-502-504-are-real-errors, never "no match"` · `structure.test.js › errors never say "no parts found"` · screen: slice 4 |
| L-12 | Finish shows only when every card is decided, and the server refuses otherwise. No "drop unreviewed" option. | Nov 23, 5:45 PM | `rules.test.ts › LOCK finish-refused-while-undecided: 409 cards_undecided with count + first_card_id, nothing auto-dropped` · `structure.test.js › banned actions never appear` · screen: slice 5 |
| L-13 | Sorters can use the scanner and see only their own batches. | Nov 24 (PLATFORM-SPEC X10) | `batch-list.spec.js › L-13 sorter B cannot see sorter A's batch, in the list or by guessed id` |
| L-14 | Export is admin-only. A sorter-only account has no button and gets 403 from the server. | Nov 23, 2:35 PM | slice 5 |
| L-15 | The BSX file has one Item per approved lot, the drawer code in Remarks, and no price. Dropped, set-aside and unknown cards are left out. | Nov 23 R1 | `bsx.test.ts › LOCK bsx-format snapshot: BrickStoreXML, Remarks = drawer, Comments = note, fig ColorID 0, no Price/Cost` · screen: slice 5 |
| L-16 | Photos are never stored: not on the server, not on the device. Crops only, in memory. | Nov 23, 5:36 PM | `structure.test.js › no photo storage: nothing on the device writes image data` · camera: slice 3 |
| L-17 | The browser never calls the recognizer or any outside API. Free tools only. | Nov 24, 7:34 AM | `structure.test.js › the browser never calls the recognizer or any outside API directly` |
| L-18 | Per-part values are a personal setting, off by default. The batch value is shown to everyone. | Nov 23, 2:24 and 2:25 PM | `settings.test.js › part values are off by default` |
| L-19 | No vendor or trademark names in the UI. The outside part link is icon-only. No urgency copy. | Nov 23 R2 | `structure.test.js › no vendor or trademark names in any UI string` · `structure.test.js › no urgency copy` · icon link: slice 4 |
| L-20 | Nothing floats over controls: no toasts, FABs or dialogs. | v1 review T6/T7 | `structure.test.js › no toast, FAB, dialog, alert/confirm/prompt in scanner code` · `structure.test.js › position is only used inside .viewer` · `batch-list.spec.js › T6/T7 nothing covers a control in any list state` · `batch-screen.spec.js › T6/T7 nothing covers a control on the New batch and batch screens` |
| L-21 | Each action has one home, listed in ACTIONS.md. Banned actions never appear. | v1 review T3/T8 | `structure.test.js › every rendered action is listed` · `structure.test.js › banned actions never appear` · `batch-list.spec.js › T3/T8 every page-level action is unique and listed` · `batch-screen.spec.js › T8 every action on the New batch and batch screens is unique and listed` |
| L-22 | Cards: badges never overlap, no big gaps, color chips use the ringed Swatch. | v1 review T15/T16 | slice 4 |
| L-23 | The phone writes into the same batch, and the computer shows its cards within 5 seconds. | Nov 23, 2:24 PM | slice 6 |
| L-24 | Accessible at 390 and 1280 in light and dark: zero axe findings and 44 px taps. | DESIGN-PLAN §13 | `a11y.spec.js › axe 390 light: batch list states` · `a11y.spec.js › axe 1280 dark: batch list states` · `a11y.spec.js › axe 390 light: batch screen states` · `a11y.spec.js › axe 1280 dark: batch screen states` |
| L-25 | A batch can be renamed any time before Processed, by its owner. | Nov 23 R1 | `rules.test.ts › LOCK finished-batch-is-read-only: card writes → 409 batch_finished; rename allowed until processed` · `batch-list.spec.js › L-25 rename the open batch inline; reload keeps the new name` |
| L-26 | Signed out (or a lost session) shows a plain "Sign in again" row, never a blank page or an empty list. | Brief slice 1 (Web Boss, Nov 28) | `batch-list.spec.js › L-26 signed out shows Sign in again, not a blank page or an empty list` |
| L-27 | Starting a batch is its own New batch screen (Used or New, with tips filling the space), not a panel on the list. | Nov 24, 9:31 AM (keep the New batch screen) and 9:45 AM (step 2 approved) | `batch-screen.spec.js › NB the New batch screen asks Used or New, shows the name it will get and how a batch works` · `batch-list.spec.js › L-01 batch list first: start a batch, it is the open batch on top, reload keeps it` |
| L-28 | The screens and the server read a batch the same way (one reducer). | DESIGN-ROUND2 #1, DECISIONS R1 | `reducer-parity.test.js › a batch with drawers, a re-opened drawer, photos and a rename` |
