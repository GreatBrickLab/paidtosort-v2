# Slice 6a.2: a confident minifig part triggers the minifig search

Builder: Part Scanner v2. Called 6a.2 / L-52 everywhere (the earlier A&S naming-locks slice is `06a2-naming-locks.md`, which also carries the 6a.2 name; this one is `06a2-fig-components.md`). Written Nov 29 2026, on `main` `b867d4a`. No migration, no schema change, no deploy, no new cost.

## The problem

Chris verified it: the box drawn around a whole minifig goes to the parts search, and Brickognize answers with a confident minifig PART (torso, legs, head, hair ...). The 6a.1 fallback only runs on no result or a top score under 0.30, so it never ran and whole figs became part cards.

## What triggers the minifig search

After the parts search, ONE minifig search runs on the same crop, with the same slot, caps and key rule as 6a.1 (`<key>:fig`, per-sorter 100/hr, global 600/hr, skipped when a cap is full), when either:

1. the parts answer is none, or its top score is under 0.30 (6a.1, unchanged); or
2. (new) the top part scores 0.30 or more and is a minifig component. A component is either:
   - the namer's own `category` starts with "Minifigure" and the part after the comma is head, hair, headgear, torso, legs, hips, arm, hand, neckwear or body wear. Utensils, weapons, capes and other accessories are not triggers (they are sorted loose); or
   - the part number is on a short vetted list of body-part molds, matched exactly: the base number alone, or the base number followed by a letter-led print or variant suffix (a digit right after the base is a different part, so 36260, 39010 and 9730 never match). Torso 973 (973pb0001c01, 973c01, 973b...), 76382, 88585; legs 970 (970c00, 970d01, 970x, 970b...), 41879, 37364, 16709; hips 971 (971x); hips and legs 3815/3816/3817 (3815c01, 3815pr0001); head 3626 (3626b, 3626bpb0123, 3626cpb0123), 28621; arms 981/982, hands 983, hair 3625/3901/62810/6093/92081 (the 6c.1 additions are A&S's #40 review I1; 3818, 3819 and 3820 stay off the list because our names number arms and hands 981 to 983).

The rule is `isMinifigComponent` in `fig-search.ts`. The category is read from the namer answer (`mapBrickognize` keeps up to 64 clean characters of it) and is never stored on a card; the id list covers a namer that sends no category.

Never after a parts error (the parts search must be `ok`). Never twice. A hand-named "This is a minifig" tap is unchanged (L-51).

## What the card becomes (component trigger only): the exact rule

Chris (Nov 23): LOOSE minifig pieces stay normal part cards. So the part wins unless the figure is clearly the better answer. Let `part` be the top part score and `fig` the top fig score.

| Fig answer | Result |
|---|---|
| Clears L-10 (fig at least 0.70, top is a minifig, not within 0.05 of the next) AND `fig > part` (strictly; equal stays a part) | fig card |
| Clears L-10, `fig <= part`, crop is a long box (long side / short side from 1.5 to 2.4: the shape of a whole figure) | fig card |
| Clears L-10, `fig <= part`, any other crop shape (a torso with arms is about 1.3, a head or legs about 1) | part card, unchanged |
| Does not clear L-10 and `part < 0.70` and `fig > part` | check-by-hand fig card (L-41) |
| Does not clear L-10 and `part >= 0.70` (a confident part), whatever the fig score or the crop shape | part card, unchanged |
| Fig error, no fig, or a part answer from the fig search | part card, unchanged |

So the check-by-hand fig path alone never turns a confident part into a fig, and crop shape alone never converts a fig that does not clear the cutoff. The crop's shape is read from the JPEG header of the crop already sent (original pixels, untouched). When a fig card is made, the parts answer (top 3) is kept as `identify.parts` in the `card.added` event, hidden: it is not in the card the API returns and not on screen. A "not a minifig" action to bring it back would be a follow-up with its own UI. The slot is spent either way.

The 6a.1 path keeps its own rule (a fig that does not clear the cutoff leaves no match).

## Extra naming calls

Each fig try spends one naming slot (same per-sorter 100/hr and global 600/hr caps; when a cap is full the fig try is skipped and the part card stands).

- A typical 20-part photo of loose parts: 20 part calls as before, plus 0 to 2 fig calls, one for each box whose top part is a minifig component (and the 6a.1 fallback for any no-match or under-0.30 box, unchanged). Roughly 20 to 22 slots.
- A drawer of minifig pieces is the worst case: every box is a component, so 20 parts is 40 calls, and the 100/hr cap covers 2 such photos.

## Not changed

Crops are the same original pixels. No new service. No schema change: `identify.parts` lives inside the existing event payload (size checked, well under the 8000 limit).

## Follow-ups after #39 (A&S)

- `fig-component-edges.test.ts` (A&S, verbatim, no import change) is in L-52 with its 5 titles. It passes against the code as merged, so it exposed no code gap.
- The id match is exact (see above). 3626, 3625 and 3901 used to match any number starting with them.
- The slice was first called 6a.3; it is 6a.2 / L-52 in the file name, the notes, the code comments and LOCKED.md.
