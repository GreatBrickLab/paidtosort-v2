# This is a minifig keeps the part, and keeps its key

Builder: Part Scanner v2. Written Nov 29 2026, on `main` `0288162b`. No migration, no deploy.

## The bug

On a part card with candidates, "This is a minifig" returned 200 and turned the card into a "No match" fig card. The part candidates were gone and the card could not go back.

## The fix

- The minifig search converts a card only when it answers with a minifig that clears the L-10 cutoff, or a minifig to check by hand. A part-only answer or no answer leaves the part card as it was, byte for byte. A `fig_tried` marker (an event, no schema change) records the one try, so a repeat tap is 409 and never calls the recognizer again. The slot is still spent.
- A failed search is the real error (429 / 502 / 504); the card is untouched and the sorter can tap again.
- The screen says "No minifig found. Pick a part, or drop it." and hides the button for that card.
- The key choice moved into `js/fig-name.js`: one Idempotency-Key per tap, reused for each retry of a request that got no answer, new after any answer.

## Results

Server tests (card row unchanged after an empty result; repeat is 409 with one recognizer call; error leaves the card alone; a weak fig converts to check by hand), an e2e for the part candidates staying, and a unit test for the key (it fails when each tap gets a new key). LOCKED L-51.

## Follow-up: one try under concurrency (A&S, after #34)

- Parallel taps with different keys: the check and an in-flight mark for the card happen in the batch queue before any slot or recognizer call. One tap goes out; the rest are 409. (The mark is per isolate, like the queue.)
- Approve racing the search: the check runs again in the queue before the conversion is written. An Approve that landed first wins, the answer is 409, and the card stays an approved part. The slot the search used stays counted.
- A&S's lock for `fig_tried` being route-only is committed as `fig-tried-route-only.test.ts` (import paths unchanged). All three are in L-51.
