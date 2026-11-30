# Slice 6e.1: card redesign, direction C

Builder: Part Scanner v2 (Page Builder, standing in for the cloud builder). Nov 30 2026, off `main` at aac9548 (#49). Screens only:
no server, contract, schema (database), binding, flag, money-gate, CSP or auth change.

Chris picked direction C on Nov 30, 6:49 AM CT (relayed by Web Boss). His complaint: too much wasted space, buttons too large, too much
scrolling to see one part's info.

## What changed

- **Slim rows (L-62).** Every undecided card that isn't open is one row of at most 80 px (about 74): crop thumb, catalog thumb, part
  no and a one-line name (ends in …; the full name is on the open card), the main badge, "× qty", and a quick **Approve** for a part
  that can be approved as it stands (`pending`, not a fig, not a fig match, owner only). The whole row is the `expand` button
  (`aria-expanded="false"`).
- **Open in place.** The open card is the "next" card, as before: its row on top (picture, full title, where, %, qty, every badge)
  and a chevron `collapse` button (`aria-expanded="true"`), then the detail in full width: state note, wanted note, fig match, fig value
  (sorter-visible per L-40/L-54), Pieces in this fig, Other matches with %, color chips and More colors, qty, decisions, part link.
  Closing it is screen only (no event); the next card stays the walking pointer for Approve and Next card.
- **Done rows.** Decided cards are thin rows (40 px thumb) with Undo, Reopen or Undo part out.
- **Small-looking controls, 44 px taps.** In cards, a button's visible pill is its padding box: 28 px (Approve 34 px, gold). The
  transparent top and bottom border keeps the tap area at 44 px, so L-24 holds unchanged.
- **1280.** At 1100 px and up the batch screen is two columns: the list, and the live edge (Next, drawer label, camera) beside it.
- **QA 03fdd52f baseline.** Part card 626 px → open card about 270 px, closed row about 74 px. Check card picks are one compact row each,
  not 170x159 tiles. Approve is gold and taller than the rest. No tall blank grey picture column: no crop on this device is a small
  frame mark (the words stay for screen readers). Fig titles are one line in the row. Finds tabs: one line at 390, the chosen tab is
  filled. 1280 uses the width. The read-only check card says "Only the batch owner can pick the right part." (no "below"). Sign out
  is in the top bar of every signed-in scanner screen.
- **API-first.** Cards render only from card fields the API already sends. `image_url` is not in the API yet: the catalog thumb is a
  marked TODO (card-data 7c). It draws only when `new URL(image_url, location.origin)` is this origin and its path starts with `/img/`,
  uses the string exactly as sent, and refuses any backslash. Anything else, null, or a picture that fails to load collapses the box,
  so the CSP stays `img-src 'self' data:` (API-RULES rev 7.4 §21.1, image-url addendum 2; API Manager review F2, A&S L1).
- **Review fixes (API Manager FAIL at 6211c136; A&S L1, L2).** F1/L2: a closed row has no quick Approve when the card has Check color
  or Check mold, so the sorter opens it and sees the check (API-RULES §8.5.5, L-59). F2/L1: the picture rule above. N1: the top bar's
  name slot is `role="status"`, so "Couldn't sign out" is announced.

## Not done, and why

- **24 px minimum / 28 px typical tap targets.** The brief's sizes conflict with L-24 (44 px taps), which only Chris's own words can
  change. The controls *look* 28/34 px; the tap area stays 44 px. If Chris wants real 24-28 px targets, L-24 and its tests change together.
- **Mockup zoom dialog and More colors dialog.** L-20 bans dialogs; More colors stays the inline grid (6d.1), and there is no zoom.
- **Edit button and sidebar filter tabs (All / To check / Held / Approved).** Neither is an action in ACTIONS.md, and the brief says to keep
  every existing behavior; they need their own slice.
- **Sign out off preview.** The button calls `POST /api/v1/auth/sign-out`, which exists only on preview today (A&S). Elsewhere it says
  "Couldn't sign out" and stays signed in. Phase 1 auth owns the real route.

## Tests

- New `web/tests/e2e/card-c.spec.js` (390 and 1280): collapsed row height, open/close and focus, quick Approve, fig row expand, visible
  pill sizes (28/34) with 44 px taps, axe 0, 1280 two columns, read-only copy, Sign out, Finds tabs.
- `checks.js › cardLayout` checks the new template (no overlaps, nothing sticks out, rows at most 80 px, no gap over 14 px in the open
  card). The T16 guard is renamed for the new template; L-22's behavior is unchanged.
- Review fixes: `card-c.spec.js` F1 (Wanted + Check color, Check color alone, Check mold, Wanted + Check mold, both checks: no quick
  Approve, the open card shows every badge; no check or Wanted alone keeps it) and F2 (same-origin `/img/` draws as sent, absolute or
  path; null, backslash form, `//host`, another https host and a non-`/img/` path collapse; a 404 picture collapses). New unit
  `web/tests/unit/picture-url.test.js` is addendum 2 cases C1-C14; C15 (404 collapses) is the e2e case. The Sign out test also checks `role="status"`.
