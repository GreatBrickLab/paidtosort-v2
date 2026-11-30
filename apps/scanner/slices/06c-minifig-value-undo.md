# Slice 6c: minifig value, undo and matches

Builder: Part Scanner v2. Brief from Web Boss, Nov 29 2026, on `main` `9f28e01` (#40 merged). One sub-slice per PR, in this order:
6c.1 Undo, 6c.2 value and suggestion, 6c.3 wanted and order matches, 6c.4 a found piece that finishes a held fig. Each sub-slice
starts only after Web Boss sends the go for it. Each later PR adds a "Results" section for its own part.

## Why

Chris asked (Nov 29, 9:05 PM CT), in his words: "eval the price of the figs as whole, or as parts, and also a way to break down to
individual parts to ensure it is correct and undo that if the fig is more expensive than the sum of the parts, also if a scan of a
minifig part is in the part we need list or the orders page, and if we find a fig part that will complete a fig, and a
recommendation on what to do". He then said "get to work".

This matches his Nov 23 answers: R1 #23-24 (show the whole-fig and part-out values, and a list of each piece so the sorter can check
it), R2 2:15-2:18 PM (held fig: part-out vs whole value, the missing piece's cost, an "Order this part" suggestion, Held figs view),
and R2 3:24-3:29 PM (part-out pieces right under the fig, a wanted part is celebrated and set aside with "don't put this in the
drawer", admins notified on a Wanted found list).

## Rules for every 6c PR (no exceptions)

1. No migrations. No D1 schema change. No change to proposed-schema/. No new tables, no new bindings, no new services, nothing
   that costs money. `scan_events.type` has a CHECK list in proposed-schema/0001, so adding a new event TYPE is a schema change and
   is NOT allowed. Use only the existing event types; new meaning goes in the payload (JSON, capped at 8000 characters).
2. No deploys of any kind (no preview, no production). No wrangler deploy, no Pages upload. Web Boss deploys.
3. Real catalog data (fig piece lists, values, Parts We Need, open orders) comes later from the Parts and Orders feed. Do NOT design
   D1 tables, KV layouts or migrations for it: that needs Chris's own typed OK, and Parts and Orders owns those databases. Work only
   through the Catalog interface and the test fixture.
4. Sorters never see a value of any kind (L-40 stays locked). Values, value-based suggestions, rare badges and order refs go to team
   and admin only, through the same fail-closed role check (any role not named gets nothing). `ui/team-value.js` stays the only
   scanner file that shows money. Do not widen the structure.test.js money guard or its allowed-users list without saying so in the
   PR description, so A&S can review it. (Since then Chris decided fig and part prices show to sorters too; see "Chris's decisions
   after the brief" below. That change lands in 6c.2 only.)
5. UI copy: no vendor or trademark names (the only outside link is the existing icon-only part link), no urgency copy, no prices for
   sorters, plain short English. Nothing floats over controls (L-20: no toast, dialog, FAB, confirm()). Any celebration is inline
   and quiet, and respects reduced motion.
6. Every new data-action goes in web/ACTIONS.md with its one home and its slice (6c.1 ... 6c.4); update the "Shipped so far" line.
   structure.test.js must stay green: one home per action, no later-slice action early, no banned action, no file over 300 lines
   (split into a new ui/ file with an OWNERS.md row if needed), no fetch outside api.js, every LOCKED.md guard is a real, plain,
   non-skipped test.
7. Locks: each new behavior gets a LOCK test with the exact title listed below, and its row in web/LOCKED.md in the same commit. Do
   not weaken or rename an existing LOCK test except where this brief says so.
8. Gates before push: `npm run check` (spec, lint:spec, typecheck, npm test, bundle:pages, gitleaks), the full Chromium e2e run,
   merge-platform-spec `--check`. No secrets, tokens, test logins or IDs in code, tests, commits or the PR text.
9. All 3 CI jobs (check, scanner, scanner-e2e) green on the PR head. No force-push; add commits instead.
10. Regenerate contract/openapi.yaml and the merged platform spec when routes or schemas change.
11. Report in the PR description: what changed, the test counts, the e2e count, and anything that could not be done.

## 6c.1 Undo part out (+ A&S PR #40 follow-ups I1, I2, I3). Locks: L-47 (rewritten), L-48 (one sentence), L-53

What the sorter sees
- A parted-out fig's row says "Parted out: its pieces are below" and has one button: "Undo part out" (data-action `undo-part-out`,
  home: parted-out fig row, slice 6c.1).
- Tap it: the piece cards made by that part-out disappear and the fig is back to an undecided minifig card with its normal choices
  (Keep as fig, Part out, Hold, Drop, Unknown). Focus goes to the fig card heading.
- If any piece card is already decided (approved, dropped, set aside, unknown), nothing changes and the row says: "Some of this
  fig's pieces are already decided. Reopen them first, then undo." with the count ("2 of 3 pieces").
- Offline: same as Part out: "Parting out and holding need the server. Try again when you are back online." and nothing changes.
- Batch owner on an open batch only (same write rules as Part out). A finished batch must be reopened.

Server
- `POST /scanner/cards/{card_id}/undo-part-out` (operationId `scannerUndoPartOut`, tag `scanner-minifigs`), same headers and
  Idempotency-Key handling as part-out. 200: `{ object: 'part_out_undone', fig: Card, removed_card_ids: [...] }`.
- Refusals: not a minifig: 409 `not_a_minifig`; fig not parted out: 409 `decision_not_allowed` ("This fig is not parted out.");
  any piece decided: 409 `pieces_decided` with `{ decided, total, first_card_id }`; batch not open: the existing openOnly answer.
- Events (existing types only). In one write, fig event first so the request hash rides on it:
  1. `card.reopened { card_id: <fig>, undo_part_out: true }`
  2. `card.updated { card_id: <piece>, voided: true, void_reason: 'part_out_undone' }` for each piece whose parent_card_id is the fig
     and that is not already voided.
- Reducer: a `card.updated` with `voided: true` removes that card from state, so it is in no card list, count, lot, export, find or
  summary, and later events naming it are ignored (`unknown_card` on sync). GET of a voided card id is 404. The event log keeps
  everything.
- Part out after an Undo works again and makes new piece card ids.
- reopenCard on a parted-out fig stays refused, with the text "Use Undo part out to put this fig back together."
- Sync hole (Web Boss, from reading the code): rejectReason let a device send `card.reopened` for a parted-out fig through
  `POST /batches/{id}/events`, leaving orphan piece cards. Fix: a device's `card.reopened` on a parted_out card is `route_only`. A
  device's `card.updated` stays `route_only`, so no device can void a card.
- Keep the multi-event write safe on the local test server (06a: the D1 deadlock; it runs one request at a time).

Tests (L-53 unless noted)
- `rules.test.ts › LOCK part-out-undo: Undo puts the fig back to undecided and removes the piece cards it made, when none is decided`
- `rules.test.ts › LOCK part-out-undo-refused: while any piece card is decided, Undo is 409 pieces_decided and nothing changes`
- `rules.test.ts › LOCK part-out-undo-leaves-nothing: after Undo the removed pieces are in no card list, count, lot, find, summary or export`
- `rules.test.ts › LOCK part-out-undo-route-only: a device can't reopen a parted-out fig or remove a card through sync`
- `rules.test.ts › LOCK part-out-undo-replay: the same key replays the same answer with no new events; a second Undo is 409`
- `minifigs.spec.js › Part out, then Undo part out: the pieces go, the fig is back with all its choices, and a reload and a second device agree` (L-47)
- `minifigs.spec.js › Undo part out is refused with a plain message while a piece is approved, and works after that piece is reopened` (L-47)
- `minifigs.spec.js › axe and 44 px taps: the parted-out row with Undo part out at 390 and 1280`

A&S #40 follow-ups (review PR40-REVIEW-20261129, all Info; `src/scanner/fig-search.ts`, `tests/fig-components.test.ts`)
- I1: widen COMPONENT_ID, still exact base plus letter-led suffix: printed hips and legs 3815pr..., 3816pr..., 3817pr...; 973b... and
  970b... shapes; head 28621; torso 76382, 88585; legs 41879, 37364, 16709; hair 62810, 6093, 92081. Do NOT add 3818, 3819 or 3820
  (Rebrickable arm and hand numbers; '3818' is on the locked false list and our names use the other numbering). Each new id (base
  and one suffix form) goes on the true list of fig-component-exact-ids, and a digit-led neighbour of each on the false list.
- I2: '13626' and 'x973' on the false list (locks the ^ anchor).
- I3: rename the 0.30 edge test to `LOCK fig-component-trigger-edge: the component trigger starts at exactly 0.30 and not below
  (below is the weak-result path)` and add it to L-52's guards.

LOCKED.md text changes (Chris, Nov 29 9:05 PM, unlocks "no Undo")
- L-47: "A parted-out fig has no Undo." becomes "A parted-out fig has Undo part out: it removes the piece cards that part-out made and
  puts the fig back to undecided, only while none of those pieces is decided; otherwise it says so and changes nothing. Undo uses its
  own route (never the event log from a device) and says so when the device is offline." Decision: "Nov 23; Undo: Chris, Nov 29 9:05
  PM". Guards: the three existing minifigs.spec.js titles plus the two new Undo titles.
- L-48: delete "A parted-out fig still has no Undo (L-47), until Chris asks."
- New L-53 "Undo part out" (refusal rule, removed pieces count nowhere, no device path, replay), decision "Chris, Nov 29 9:05 PM",
  guards: the five rules.test.ts titles and the axe spec title.

## 6c.2 Fig vs parts value, the suggestion, and the piece list. Lock: L-54

Piece list (everyone)
- A minifig card shows "Pieces in this fig (N)" with an inline expand (data-action `fig-pieces`, slice 6c.2): each piece's name,
  color name, qty and the icon-only part link. This is Chris's "break down to individual parts to ensure it is correct" (R1 #24).
  (The brief said no values here for anyone; Chris's 9:15 and 9:16 PM decisions below change that.)
- When the catalog knows no pieces for the fig, Part out is not shown (it fails after the tap today, audit A5), and the card says
  "Piece list not known yet". allowed_decisions is unchanged; add card field `fig_piece_count` (an integer, not a value).

Value and suggestion
- Through the Catalog interface only. Two new methods, used from views.ts (no other money maths elsewhere):
  `figValue(figNo): number | null` (today `value(figNo, 0)`; keep that as the fixture's source) and
  `partOutValue(figNo): { total: number | null, pieces_known: number, pieces_valued: number }`. NotConfiguredCatalog throws for both.
- F = fig value. P = sum of qty x value for every piece, only when every piece has a value; else null.
- Rule (pure function `figSuggestion` in one file, unit tested):
  - F or P null, or no pieces known: suggestion null, reason `missing_values`. Screen: "Not enough value data to suggest." Never guess.
  - Close call: |F - P| <= max(0.50, 10% of the larger): reason `close`. Then part_out if at least one piece would be a new lot (not
    in stock and not already in this batch), else keep (Chris R2 #18: by higher value + new lots).
  - Otherwise the higher one: keep if F > P, part_out if P > F, reason `higher`.
- minifig object: fig_value_cents, part_out_value_cents, currency, suggestion (keep | part_out | null), plus suggestion_reason
  ('higher' | 'close' | 'missing_values'), pieces_known, pieces_valued, new_lot_pieces.
- Screen (ui/team-value.js figValues only): "As a fig: ... · Parted out: ... · Suggested: keep as fig" and, for a close call,
  "(close: N pieces would be new lots)" or "(close)". Missing values: "Not enough value data to suggest."
- After Undo (6c.1) the same card shows the same numbers again, so the sorter or team lead can compare and undo.

Fixture (fixtures/catalog.json; keep cty0001 exactly as is)
- cty0002 "Keep test fig": fig value clearly higher than its pieces (keep, 'higher').
- cty0003 "Close test fig": within the margin, one piece not in stock (part_out, 'close').
- cty0004 "Missing value test fig": one piece has no value (null, 'missing_values').
- cty0005 "No pieces test fig": no pieces (Part out hidden).
- Public catalog part ids already in the fixture where possible; values are fake and say so in _note. Teach the test recognizer to
  answer these figs.

Tests (L-54)
- `rules.test.ts › LOCK fig-suggestion-rule: higher value wins; a close call goes to part out only when a piece would be a new lot; missing values give no suggestion`
- `rules.test.ts › LOCK fig-suggestion-gate: suggestion_reason, pieces_valued and new_lot_pieces are team and admin only; sorters get minifig null`
  (needs rewording for Chris's 9:16 PM decision; see below)
- `rules.test.ts › LOCK part-out-hidden-without-pieces: a fig with no known pieces offers no Part out and the card says why`
- `minifigs.spec.js › the piece list opens inline on a minifig card for a sorter with names, colors and qty and no values` (likewise)
- `minifigs.spec.js › team sees keep, part out, close and not-enough-data suggestions on the four test figs; a sorter sees none` (likewise)
- `minifigs.spec.js › axe and 44 px taps: the open piece list at 390 and 1280`
- L-47's existing values test must still pass unchanged (except as Chris's 9:16 PM decision requires).

### Chris's decisions after the brief (both for 6c.2; 6c.1 is unchanged)

Chris, typed, Nov 29 9:15 PM: "when a minifig is found, the card had a way to expand the parts of the fig, and they can link to the
bricklink item, and also see the prices and the total of the parts without having to do a part out, and then they can do a part out
and undo." So the minifig card gets an inline expandable "Pieces in this fig" section (no pop-up, L-20) listing every piece:
picture, part and color name, qty, an icon-only part-page link per piece (and one for the fig itself; icon-only is the one allowed
vendor reference), a value per piece, the parts total, and the whole-fig value next to it with the suggestion. Expanding must not
change any card state; Part out and Undo stay separate actions. Add tests for this to L-54: expanding writes no event and changes no
state, every piece has its link, the fig has its link, and the totals match the fixture.

Chris, typed, Nov 29 9:16 PM: "Sorters can see the fig and part prices too." This unlocks L-40 for minifig values. In 6c.2:
- Sorters see per-piece prices, the parts total, the whole-fig price and the suggestion, same as team and admin.
- L-40 is rewritten to credit "Chris, Nov 29 9:16 PM" and narrowed: the minifig card and its piece list show values to everyone.
  Everything else L-40 covers (batch value, finish value, per-part `include[]=values`, rare badges, order refs) stays team and admin.
- The structure.test.js money guard / allowed list is updated as needed and called out in the PR for A&S.
- The e2e and rules tests that assert sorters see no money on minifig cards are updated (L-47's values test and the 6c.2 gate test
  titles above), in the same commit as the LOCKED.md change.
- This also answers open question 1 below.

## 6c.3 A scanned part is wanted (Parts We Need or an open order). Lock: L-55

Applies to every part card, including minifig pieces, loose ones and part-out piece cards. Not to whole figs (a later question).
- Catalog: add `wantedFor(partNo, colorId): { qty: number } | null` (Parts We Need) and
  `openOrdersNeeding(partNo, colorId): { order_ref: string, qty: number }[]` (open orders still missing this part and color).
  isWanted becomes a thin wrapper over wantedFor; move every caller to the new methods in that PR, then delete isWanted.
  NotConfiguredCatalog throws for both.
- A part is a wanted find when either answers. Same decisions as today's Parts We Need card: set aside only, never approved, left out
  of the export (L-37 unchanged).
- Card: badge parts_we_need (existing) or new badge order_needs (order_ref is NOT on the card for sorters; team and admin may get
  order_refs). Copy, quiet and inline: "Wanted part found. Set it aside: don't put this in the drawer." and, for an order, "An open
  order needs this part." Small inline mark, no animation over controls, no exclamation marks.
- Set aside records why: `card.decided { state: 'set_aside', wanted: 'parts_we_need' | 'order' }`, written by the server from the
  catalog at decision time (a device can't send `wanted`; add it to the route_only payload check).
- Admin notice = the finds list (no email, no Slack, no new service). /scanner/finds gets tabs (data-action `finds-tab`, slice
  6c.3): Held figs, Wanted found. Wanted found lists type parts_we_need finds with reason 'parts_we_need' or 'order', the drawer, the
  batch, Open, and for team and admin the order_ref. No amount on the list. Keep the type name `parts_we_need`.
- Fixture: one Parts We Need entry that is a minifig piece (for example 3626|3) and an "open_orders" list with one made-up ref
  (ORD-TEST-1) needing one minifig piece in one color, marked fake in _note.

Tests (L-55)
- `rules.test.ts › LOCK wanted-find-sources: a part on Parts We Need or an open order is set aside only, records why, and is left out of the export`
- `rules.test.ts › LOCK wanted-find-gate: order refs are team and admin only; a sorter sees the flag and the copy, never a ref or a value`
- `rules.test.ts › LOCK wanted-find-route-only: a device can't send the wanted reason through sync`
- `cards.spec.js › a minifig piece on Parts We Need is celebrated quietly, says don't put it in the drawer, and can only be set aside`
- `finds.spec.js › Wanted found: team and admin see the set-aside part with its reason; a sorter sees the closed panel`
- `finds.spec.js › axe: both finds tabs at 390 and 1280`
- The existing "a wanted part can only be set aside" test must still pass.

## 6c.4 A found piece finishes a held fig. Lock: L-56

Step A: record which piece is missing when holding.
- "Hold: a piece is missing" on a fig with known pieces opens an inline chooser under the card: the fig's pieces as toggle chips
  (data-action `missing-piece`) and "Hold" (data-action `hold-confirm`), plus "Not sure which" (holds with no piece named,
  data-action `hold-unsure`). A fig with no known pieces holds in one tap, as today.
- HoldBody gains optional `missing: [{ part_no, color_id, qty }]` (1 to 10), each a piece of that fig in the catalog, else 400.
  Stored in the existing card.decided payload (`{ state: 'set_aside', held: true, hold_reason, missing }`), route-only. The held row
  says "Held: missing <piece name> (<color>)".
- Team and admin, from Catalog values (Chris R2 2:15 PM): the minifig object adds missing_value_cents, net_if_ordered_cents (F minus
  the missing pieces' cost) and present_parts_value_cents (P minus the missing pieces), and order_suggestion: 'order_piece' when
  net_if_ordered beats present_parts by the 6c.2 margin, else 'part_out' (this includes "the missing piece is the most expensive
  one"), else null when values are missing. Screen text (team-value.js): "Order the missing piece: fig after ordering ... vs parted
  out ..." or "Suggested: part it out". A suggestion only: there is no ordering in the scanner (Chris 2:18 PM: admins order in the
  backend).

Step B: the match.
- When a part card's chosen part and color equal a missing piece of a held fig, the card says (everyone; no value): "This finishes
  held fig <fig name> (batch <name>, drawer <code>). Use it for that fig, or keep it as a part." Buttons: "Use for that fig"
  (data-action `use-for-fig`) and the existing Approve, labelled "Keep as part" on this card only (same action).
- Who is matched (open question 2): only held figs in batches owned by the same person who owns the scanning batch (Chris 2:17 PM:
  the held fig stays in that sorter's pile), any status except processed. Team and admin see matches the same way on a batch they
  open.
- Read-time match, because the color can change after the card is added: on card list and card reads, the server builds one index of
  that owner's held missing pieces (from batchesWithFinds('held') filtered to the owner, at most the 20 newest held batches, one
  reduce each) and passes it to cardView. No new table, no new index, no cache store.
- "Use for that fig": `POST /scanner/cards/{card_id}/use-for-fig { fig_card_id, fig_batch_id }`. The server re-checks the match,
  then writes `card.decided { state: 'set_aside', completes: { batch_id, card_id } }` on the piece card only. It never writes into the
  other batch. A device can't send `completes` (route_only).
- Admin finds list: new type fig_completion (routes.ts enum, schemas.ts Find, views.ts finds_count, store.ts type union; summary_json
  is JSON, so no schema change). Row: "Piece found for held fig <name>", both batches, both drawers, Open. A third finds tab. Marking
  the fig finished is the later admin step (Chris 2:18 PM).
- Order of suggestions when several apply: open order first, then finishing a held fig, then Parts We Need. Show only the first
  one's buttons; mention the others in one quiet line (open question 3).
- Fixture/tests: the held fig in one batch (cty0001 missing 3626|3), then 3626 in yellow in a later batch of the same sorter; a
  second sorter's 3626 must not match.

Tests (L-56)
- `rules.test.ts › LOCK hold-missing-piece: Hold can name the missing pieces of that fig only; anything else is 400`
- `rules.test.ts › LOCK fig-completion-match: a part and color that a held fig is missing shows the match only for the same owner's held figs`
- `rules.test.ts › LOCK fig-completion-use: Use for that fig re-checks the match, sets the piece aside with the link, never writes the other batch, and lists a fig_completion find`
- `rules.test.ts › LOCK held-fig-order-suggestion: missing piece cost, value after ordering and the order or part-out suggestion are team and admin only`
- `rules.test.ts › LOCK fig-completion-route-only: a device can't send completes or missing through sync`
- `minifigs.spec.js › Hold with the missing piece named, then a later scan of that piece offers Use for that fig or Keep as part`
- `finds.spec.js › the fig_completion find shows both batches for team and admin; a sorter sees the closed panel`
- `minifigs.spec.js › axe and 44 px taps: the hold chooser and the match card at 390 and 1280`
- The L-47 Hold test changes in that PR (Hold may take two taps when pieces are known). Say so in the PR; Web Boss confirms it against
  Chris's Nov 23 2:15-2:17 PM words before merge.

## Dependencies (not built here)

- Real fig piece lists, values, Parts We Need and open orders come from the Parts and Orders catalog feed. Until it exists,
  production keeps answering 503 `catalog_not_configured` (L-45) and everything above runs on the fixture only. No D1 tables, KV
  layouts or migrations are designed for it here: that needs Chris's own typed OK, and Parts and Orders owns those databases.
- Adding the held fig's missing piece to Parts We Need (Chris 2:16 PM), the 30-day held reminder to the sorter, and the admin
  "piece arrived / fig finished" step are later slices.

## Open questions for Chris

1. Sorters and fig values: Nov 23 R1 #25 said whole-fig and part-out values show to everyone; L-40 (Nov 29) said sorters never see a
   value. Answered Nov 29 9:16 PM: "Sorters can see the fig and part prices too." Built in 6c.2: L-40 is narrowed for the minifig card only.
2. "Same team" for a fig-completion match. Answered by Web Boss, Nov 30: the same owner (the sorter who held the fig); team and
   admin may see that owner's matches; no sorter sees another sorter's held figs.
3. When a piece is wanted by an open order and also finishes a held fig, which wins? Answered by Web Boss, Nov 30: an open order
   first, then a held fig, then Parts We Need. One badge only.
4. A wanted whole fig (on Parts We Need or an order): not handled yet.

## Results: 6c.1

- Undo part out: new route `scannerUndoPartOut`, the Undo part out button on the parted-out fig row (`undo-part-out`), its offline
  and pieces-decided messages, focus to the fig heading after Undo. The reducer drops voided cards from state (they never come back,
  even if a later event names the same id); card order uses a running counter, so new cards never share an order number with an
  existing one after a void. The browser's waiting-event overlay drops a voided card too.
- Sync hole: `LOCK part-out-undo-route-only` failed on main's code (the device's `card.reopened` on the parted-out fig was acked);
  it passes with the one-line rejectReason fix.
- Replay: the answer is rebuilt from the log (the void events written right after the fig event that carries the key), so a replay
  names the same removed cards and writes nothing.
- Write safety: Undo writes 1 + N events in one append through the same `write()` path as part-out, so the local server's
  one-request-at-a-time rule covers it.
- A&S I1 to I3 done. 3818, 3819 and 3820 stay false (now on the false list too).
- structure.test.js: the ACTIONS.md slice column and the "Shipped so far" line now accept dotted sub-slices (`6c.1`); the money
  guard and its allowed list are unchanged.

## Results: 6c.2

- L-40 narrowed (Chris, Nov 29 9:16 PM), and only for a minifig card's `minifig` object. The server sends it to the roles `sorter`,
  `team` and `admin` by name (`FIG_VALUE_ROLES` in `src/scanner/fig-value.ts`), so a pending or unknown role still gets `null`.
  Batch value, finish value, the batch list, `include[]=values` on part cards (part-out piece cards too), rare badges, exports and
  finds stay team and admin only. `LOCK sorter-no-value-outside-figs` checks a sorter's batch, finish and part-card answers.
- New card fields for everyone: `fig_piece_count` and `fig_pieces` (part, name, color, qty; no values). The `minifig` object gains
  `suggestion_reason`, `pieces_known`, `pieces_valued`, `new_lot_pieces` and `piece_values` (one value per piece, in list order).
  No totals across cards anywhere a sorter can see.
- Catalog: `figValue` and `partOutValue` (the parts total only when every piece has a value; NotConfiguredCatalog throws, so
  production keeps answering 503 per L-45). Fixture test figs cty0002 (keep), cty0003 (close, part out: 2 new lots),
  cty0004 (a piece with no value) and cty0005 (no pieces known); cty0001 is unchanged.
- Screen: "Pieces in this fig (N)" opens in place under the card (`fig-pieces`, screen only, no event). Each piece has its color
  swatch (the "picture": no outside images under the CSP), part number and name, color, qty, its value and an icon-only part page
  link (`fig-piece-page`); the fig has its own icon-only link (`fig-page`). A fig with no known pieces says "Piece list not known
  yet" and has no Part out (allowed decisions are unchanged on the server).
- One money renderer: `ui/team-value.js` draws the fig values and each piece's value. The structure test's allowed list of files
  that import it is now card.js, finish.js and the new `ui/fig-pieces.js` (for A&S to review); the no-money guard still covers
  fig-pieces.js itself.
- Test titles from the brief were reworded for the 9:16 decision (the gate test now names sorter, team and admin; the e2e tests say
  "team and a sorter").
- A&S PR #41 L1: `tests/owner-write-matrix.test.ts` committed as A&S wrote it; its titles are on L-57 (new) and L-53.

## Results: 6c.3

- `isWanted` is gone. `wantedFor` and `openOrdersNeeding` replace it; NotConfiguredCatalog throws for both. A part is wanted
  when either answers. An open order wins when both match, so the card shows one badge (`order_needs`, else `parts_we_need`)
  and the recorded `wanted` reason matches. A whole fig is never wanted.
- The Set aside button writes `card.decided` through the event log, so the server stamps `wanted` (`parts_we_need` or
  `order`) onto an accepted set-aside, on that path and on the decide route. A device that sends `wanted` is `route_only`
  (checked before the unknown-key check, since `wanted` is not a client payload key). The word is stored, never the ref.
  `order_ref` is read from the catalog when the finds list is built. `order_refs` is omitted unless the reader is team or
  admin (`seesValue`) and the card is an order. Reopening clears `wanted`.
- Copy, on the card only (`data-slot="wanted-flag"`): "Wanted part found. Set it aside: don't put this in the drawer."
  and, for an order, "An open order needs this part." No order ref and no amount on the card. The finds page (`finds-tab`,
  `data-index` held / wanted) has Held figs and Wanted found. Wanted found lists those set-asides with the reason, the
  drawer, the batch and Open, and for team and admin the order ref. No amount. The type name stays `parts_we_need`. The
  closed-panel heading stays "Held figs is for the team". Both reasons still count as `finds_count.parts_we_need`.
- Stand-in catalog only: Parts We Need `3005|3` (unchanged) and `3626|3` (a minifig piece), plus one fake open order
  `ORD-TEST-1` for `3624|1` (not in any test fig's piece list). Because the parted-out head is now Parts We Need, the
  undo-refused test decides the torso and the hips instead of dropping the head.
- Piece rows: picture is the color swatch, name on one line, color + qty + value on the next. The swatch is square with an
  ink border, and only inside `.piece-row` (card color chips stay round). `ui/team-value.js` is still the only money
  formatter; the structure allowlist is unchanged.
- A&S PR #42 L1: `sorter-money-only-in-fig-slots.spec.js` committed as A&S wrote it, its title on L-40, and the page-wide
  `$` check (outside the fig slots) is back in `minifigs.spec.js`.
- No D1 schema, no new event type, no new route, no wrangler, workflow, dependency, header or auth change. 6c.4 is not started.

## Results: 6c.4

- Hold on a fig with known pieces opens the chooser in place (`missing-piece` chips, `hold-confirm`, `hold-unsure`). "Not sure
  which" sends the same request as before; a fig with no known pieces still holds in one tap. The named pieces ride on the
  existing `card.decided` as `missing` (part, color, qty), checked against the fig's catalog pieces (unknown piece, other color,
  more than the fig has, the same piece twice: 400 `invalid_request` on `json.missing.N`). The held row says
  "Held: missing Torso (White)". Reopening clears `missing`.
- The match is read-time. On card reads, card lists, card writes and `expand[]=cards`, the server builds one index from the
  batch OWNER's other batches (`ownerBatchesWithFinds`: newest 20 with a held find, processed left out, plus the batches with a
  `fig_completion` find so a piece already used is not offered twice). The current batch's own held figs count too. Newest held
  fig wins when several match. No new table, index or cache.
- Badges: one only. An open order first (team `order_needs`, sorter `wanted`), then `held_fig`, then Parts We Need (team
  `parts_we_need`, sorter `wanted`). Under an open order the card sends no `fig_match` and Use for that fig is refused with the
  generic `decision_not_allowed`, so a sorter never learns an order wants it. A held-fig match that is also on Parts We Need
  shows Use for that fig and Set aside (Approve stays refused). The slice's "mention the others in one quiet line" is not built:
  with one badge and order kinds team-only, that line would tell a sorter what I1 hides.
- `POST /scanner/cards/{card_id}/use-for-fig {fig_card_id, fig_batch_id}` (owner write; in the owner-write and security tables).
  It re-checks the match against that one fig, then writes `card.decided {state: 'set_aside', completes: {...}}` on the piece's
  batch only (no `wanted` stamp). 409 `no_fig_match` when it is not a match (other part, other fig, other owner, already found).
  The piece shows "Set aside for held fig X" with the `held_fig` badge, and is a `fig_completion` find (not Wanted found). A device
  that sends `completes` or `missing` is `route_only`.
- Finds: third tab "Pieces found" (`finds-tab` `data-index="completion"`): "Piece found for held fig X", the piece's drawer and
  batch, the fig's drawer and batch, Open (to the piece's batch). Every find now carries `fig_card_id`, `fig_batch_id`,
  `fig_batch_name`, `fig_drawer_code`, `fig_name` (null except on `fig_completion`). `finds_count` gains `fig_completion`.
- Team and admin, on a held fig with named pieces: `missing_value_cents`, `net_if_ordered_cents`, `present_parts_value_cents`,
  `order_suggestion` (6c.2 margin), shown by `team-value.js` as "Missing piece: $1.50 · Suggested: part it out (fig after ordering
  $3.00 vs parted out $6.80)". Sorters get none of these keys.
- A&S #43: I1 (sorters see `wanted`, their event log shows `wanted: true`, the order line on the card is team-only; new LOCK
  `wanted-kind-team-only`), I4 (Wanted found leaves out ordinary set-asides) and I5 (`cty0002|0` is on the fixture wanted list;
  a whole fig is still a fig with no wanted badge). The L-55 tests now check the sorter's `wanted` badge and the team's specific one.
- Preview at 390 (Web Boss, Nov 30): piece names wrap to two lines instead of an ellipsis, and color, qty and value stay on one
  line with the value at the right. On a phone the name now takes the row's full width (the info column is only 170 px wide, so
  beside the swatch it had 82 px), with the swatch beside the color line. The L-54 piece-list test's 390 layout check follows the
  new layout.
- The 6c.4 browser tests live in `fig-completion.spec.js` (`minifigs.spec.js` is near the 300-line cap); LOCKED.md names that file.
  A test-only recognizer answer `plaintorso` (973 with no category) gives a loose torso without a fig search.
- No D1 schema, no new event type, no wrangler, workflow, dependency, header or auth change. One new route (`use-for-fig`), as
  this slice specifies.

## Results: 6c.5

- A&S #44 L1: the "slot already filled" lookup no longer comes from the owner's newest 20 completion batches. `Store.batchesFillingFigsIn`
  asks D1 directly for the owner's batches holding a `card.decided` with `completes.batch_id` in the batches of the held figs being
  read (the owner's newest 20 held batches plus the batch being read, at most 21 ids), then reduces only those batches. It has no
  count limit, so a slot stays filled however many newer completion batches exist. Reopening the fig batch cannot make it offer
  that slot again. The held-batch list is still the newest 20 (that limit decides which held figs are offered, not whether a slot
  is filled). No schema change: it reads `scan_events` the way `cardBatch` already does.
- A&S #44 L2 and the three A&S proposed locks are committed as written in `fig-completion-locks.test.ts` (order beats held fig,
  one slot across batches, not processed).
- Missing piece found (Web Boss, Nov 30): when a piece is used for a held fig, the fig stays held. The held card gets
  `missing_found` (part, name, color, the piece's batch name and drawer), derived from the completion events, and the held find
  carries the same list. The card and the Held figs row say "Missing piece found: Torso (White), set aside in batch <name>, drawer
  <code>". No money in it. Sorters can only read their own batches, so no other sorter sees it; team and admin see it on the Held
  figs list and on the card. Reopening the piece takes the line away. No new event type, route, table or auth change.

## Results: 6c.6

- A&S #45 L1 (cost): `Store.batchesFillingFigsIn` now also requires `json_extract(b.summary_json, '$.finds_count.fig_completion') > 0`, so
  only batches that hold a completion are read and replayed, and asks in chunks of 50 ids. The Held figs list (`GET /finds?type=held`) used
  to ask once per batch; it now asks once per owner for all of that owner's rows and shares the answer. No index or schema change.
- Is the count reliable? Yes. Every write path (the `write()` helper behind the routes, batch create, and device sync
  `appendBatchEvents`) calls `store.append` with `summary_json` rebuilt from the reduced state by `summaryOf`, in the same D1 batch as the
  events. `finds()` emits a `fig_completion` exactly when a card is `set_aside` with `completes`, which is the condition `foundPieces`
  uses to mark a slot filled, so the count is above 0 if and only if the batch fills a slot. Locked by `LOCK fig-completion-count-reliable`
  (route use, device-sync reopen, finish, reopen) and a test that the held list asks once per owner.
- A&S #45 L2: his test is added as written in `fig-slot-owner.test.ts` as `LOCK fig-slot-lookup-owner-only`, named in LOCKED.md (L-56).
- Preview fixes (Web Boss, Nov 30): on a held fig's thin card the "Missing piece found" line and the admin order text now span the full
  card width (`grid-column:1/-1`, like `.row-note`), under the title, at 390. A 390px layout check covers sorter and admin. The Held figs
  list row names the missing pieces like the card does ("Held: missing Torso (White)"); the held find gained `missing_pieces` (same shape
  as the card, no money, null when the sorter wasn't sure). Additive field on `ScannerFind`.

## Results: 6c.7

- A&S #46 L1: his chunking test is added as written in `fig-slot-chunks.test.ts` as `LOCK fig-slot-lookup-chunks`, named in LOCKED.md (L-56).
  It passes on the 50-id chunking and fails when the lookup reads only the first chunk (checked by hand: `51@50` finds nothing).
- A&S #46 I2: `foundPieces` now also requires `!c.held`, so a held card's piece is never read as a found piece. No route writes a held
  card with `completes` (the hold route writes none; use-for-fig writes `held` false), so nothing changes in behavior; it closes the gap if a bad row ever appears.
- No UI, schema, binding or flag change.

