# Part Scanner: every action and its one home

v1 failure #8 was duplicate and leftover controls. Every `data-action` the screens can render must be listed here, with the
one place it lives and the slice that ships it. `web/tests/unit/structure.test.js` fails if code renders an action that is
not in this table, if an action marked for a shipped slice is missing from the code, or if a banned action shows up.
Card actions repeat once per card; every other action appears at most once per screen (T3).

Carried over from the parked front end (Nov 24) and re-cut into slices. Shipped so far: **slice 5**, and of slice 6 (one PR per feature): **6a**, **6b**, **6c.1**, **6c.2**, **6c.3**, **6c.4**, **6d.1**, **6e.1**.

Screens: S1 batch list (`/scanner/`), NB New batch (`/scanner/new`), S2 batch screen (`/scanner/batch?id=…`), P1 phone camera (later), SI preview test sign-in (`/scanner/sign-in`, A&S HANDOFF 0005: preview hosts only, linked from nowhere).

| Action | Home | What it does | Slice |
|---|---|---|---|
| `sign-in` | Any screen's signed-out row; S2 sync line when signed out | Goes to the platform sign-in | 1 |
| `preview-sign-in` | SI, test key form | Sends the test key once; the server sets the session cookie | 3 |
| `sign-out` | SI, when signed in; the top bar of S1, NB, S2 and Finds when signed in (6e.1) | Ends the session (unsent changes stay on this device for their owner) | 3 |
| `gate-sign-out` | The pending and no-store rows on S1, NB, S2 and Finds (QA 7dec9a6f F2) | Ends the session, the same as `sign-out`; no retry there, only an admin can fix those states | 1 |
| `reload-list` | Any screen's "couldn't reach" row; S1 load error row | Try loading again | 1 |
| `start-new` | S1, "No open batch" panel | Goes to the New batch screen | 2 |
| `condition` | NB, "Start a batch" panel | Used / New for the batch | 1 |
| `new-batch` | NB, "Start a batch" panel (only when you have no open batch) | Starts a batch; the server names it, then opens it | 1 |
| `rename` | S1, each of your own batch rows (not Processed) | Shows the inline name field | 1 |
| `save-name` | S1, inline name field | Saves the new name | 1 |
| `cancel-name` | S1, inline name field | Keeps the old name | 1 |
| `filter-mine` | S1 (team and admin only) | Show your batches | 1 |
| `filter-all` | S1 (team and admin only) | Show all sorters' batches | 1 |
| `more-batches` | S1, end of the list (when there are more) | Loads the next page | 1 |
| `setting-theme` | S1, Your settings | Light / dark / follow device | 1 |
| `resume` | S1, your open batch row (top); NB, "You already have an open batch" panel | Opens your open batch | 2 |
| `open-batch` | S1, other batch rows | Opens a finished / processed / other sorter's batch | 2 |
| `open-drawer` | S2 live edge, drawer field | Opens the typed or scanned drawer | 2 |
| `scan-label` | S2 camera dock, while the camera is on and the browser can read barcodes | Reads a Code 128 drawer label with the camera (a barcode reader already works by typing into the drawer field) | 3 |
| `retry-sync` | S2 sync label, after a sync problem | Try sending now | 2 |
| `dismiss-rejected` | S2 row when the server refused a change | OK | 2 |
| `back-to-batches` | S2 top; NB start panel or open-batch panel; "couldn't find that batch" row | To S1 | 2 |
| `start-camera` | S2 / P1 camera dock | Turns the camera on | 3 |
| `stop-camera` | S2 / P1 camera dock | Turns it off | 3 |
| `torch` | S2 / P1 camera dock (only when the camera has a light) | Light on/off | 3 |
| `shutter` | S2 / P1 camera dock | Take photo | 3 |
| `upload` | S2 camera dock (desktop only: a mouse or trackpad, never a phone) | Pick a photo from this computer | 3 |
| `use-anyway` | S2 / P1 dock, dark or blurry photo row | Go on to the box check anyway | 3 |
| `retake` | S2 / P1 dock, photo row and box check | Throw the photo away | 3 |
| `looks-good` | S2 / P1 box check | Keep these boxes | 3 |
| `delete-box` | S2 / P1 box check, the touched box | Delete it (Undo in the row) | 3 |
| `undo-box` | S2 / P1 box check row after a delete | Bring the box back | 3 |
| `setting-captureMode` | S1, Your settings | Photos first / one at a time (it is about deciding cards, so it ships with cards) | 4 |
| `approve` | Card (pending, or check by hand after a pick); quick Approve on a collapsed row of a sure part (6e.1) | Approve | 4 |
| `drop` | Card | Drop (instant; Undo in the row) | 4 |
| `unknown` | Card | To the unknowns bin (left out of the file) | 4 |
| `undo` | Dropped / set-aside / unknown row | Back to undecided | 4 |
| `reopen` | Approved row | Back to undecided | 4 |
| `expand` | Undecided collapsed row (the whole row is the button; `aria-expanded=false`) | Opens that card in place | 4 |
| `collapse` | The open card's row (chevron, `aria-expanded=true`) | Closes the open card back to its row (screen only: no event, no state change) | 6e.1 |
| `pick` | Check-by-hand card | Picks one of the top candidates | 4 |
| `color` | Card color chips (best 3 guesses) and the More colors grid | Sets the color (picking from the grid closes it) | 4 |
| `grid-color` | Card, More colors grid | Sets the color to the tapped one of all the part's colors and closes the grid | 6d.1 |
| `more-colors` | Card color chips | Opens or closes the grid of every color that exists for the part, right in the card (screen only) | 6d.1 |
| `qty-minus` | Card | One fewer | 4 |
| `qty-plus` | Card | One more | 4 |
| `retry-identify` | Error card, or a box whose naming stopped before it got a card (while the crop is still in memory) | Try naming it again | 4 |
| `name-as-fig` | A part or no-match card, while its crop is still on this device | Name that box as a minifig | 6a |
| `part-page` | Card (icon only, label "Open part page") | Opens the outside part page in a new tab | 4 |
| `setting-showPartValues` | S1, Your settings | Part values on cards (off by default) | 6 |
| `next-card` | S2 live edge status row | Jumps to the first undecided card | 5 |
| `next-hand` | S2 live edge status row, when a card needs checking by hand | Jumps to the first check-by-hand card | 5 |
| `finish` | S2 live edge, **only** when every card is decided | Finish batch | 5 |
| `reopen-batch` | S2 finished panel (own batch, not processed) | Reopen | 5 |
| `export-bsx` | S2 finished panel (admin; S1 rows open the batch instead) | Download the inventory file | 5 |
| `export-csv` | S2 finished panel (admin) | Download the spreadsheet | 5 |
| `mark-processed` | S2 export panel, after a download (admin) | Mark Processed | 5 |
| `processed-not-now` | S2 export panel, after an export (admin) | Keep it Finished for now | 5 |
| `set-aside` | Card (Parts We Need cards, instead of Approve) | Set aside, left out of the file | 4 |
| `keep-fig` | Minifig card | Keep it as one fig (approve the fig) | 6a |
| `part-out` | Minifig card | Part it out: its pieces become cards right under it | 6a |
| `hold-fig` | Minifig card | Hold it: a piece is missing (admins see it on Held figs) | 6a |
| `fig-pieces` | Minifig card | Open or close "Pieces in this fig" in place (screen only: no event, no state change) | 6c.2 |
| `missing-piece` | Minifig card (hold chooser) | Picks or unpicks one of the fig's pieces as missing (screen only until Hold) | 6c.4 |
| `hold-confirm` | Minifig card (hold chooser) | Holds the fig naming the picked missing pieces | 6c.4 |
| `hold-unsure` | Minifig card (hold chooser) | Holds the fig without naming a piece (same as before 6c.4) | 6c.4 |
| `use-for-fig` | Part card that finishes a held fig | Sets this piece aside for that held fig (never changes the fig's batch) | 6c.4 |
| `fig-page` | Minifig card | Icon-only link to the fig's own catalog page | 6c.2 |
| `fig-piece-page` | Pieces in this fig list | Icon-only link to one piece's part page | 6c.2 |
| `undo-part-out` | Parted-out fig row | Undo part out: its piece cards go and the fig is undecided again (only while no piece is decided) | 6c.1 |
| `held-figs` | S1 (team and admin only) | Opens the finds list (Held figs and Wanted found) | 6b |
| `finds-tab` | Finds page | Switches between Held figs, Wanted found and Pieces found | 6c.3 |
| `open-find` | Finds list, each row | Opens that batch | 6b |
| `more-finds` | Held figs list, when there are more | Loads the next page | 6b |
| `use-phone` | S2 camera dock (desktop) | Shows the code that opens P1 on a phone | 6 |
| `expand-drawer` | S2 timeline, a finished drawer's divider | Shows its cards again | 6 |

## Banned (must never render)
`find-parts`, `add-box`, `draw-box`, `split-box`, `undo-edit`, `start-fresh`, `zoom`, `close-drawer`, `drop-unreviewed`, `pair`, `add-phone`, `photo-fallback`, `switch-camera`, `toast`, `fab`.

Slice 3 re-cut: `new-drawer` and `cancel-drawer` are gone. The drawer field never hides behind the camera dock (a barcode
reader types into it at any time), so there is nothing to show or keep.

Changes from the parked list: `photo-fallback` (phone library upload) is banned by Chris, Nov 23 2:42 PM ("no phone-library
upload, no front/back switch"). `add-box` / `draw-box` / `split-box` are banned by Nov 24 10:12 and 10:28 AM (drag on empty photo
draws a box; no split). `looks-good`, `delete-box`, `undo-box` are new for the box check (Nov 24, 9:45 to 10:28 AM).

Slice 4 re-cut: `set-aside` ships with cards, because the server already lets a Parts We Need card only be set aside, so a
card without it could not be decided. `more-colors` moved to slice 6, and shipped in 6d.1 (the card sends every
valid color for the part, so no extra route was needed). `setting-showPartValues` moves to slice 6: cards show
no prices in this slice, so the setting would change nothing (v1 failure #9).
