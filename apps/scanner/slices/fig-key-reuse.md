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

## Follow-up: the slot holds across isolates (A&S G1)

The in-memory mark is gone. The as-fig slot is a row in `scan_identify_calls` under `fig:<card_id>:<hash of the client key>`, taken by the same atomic INSERT as every slot with one more `NOT EXISTS`: refuse when a fig row for that card is in flight (no answer) or answered without error in the last 30 s. In flight is 409 `fig_in_flight` (client keeps the key and says "Still looking..."); answered is 409 `decision_not_allowed`. An error row never blocks, so a 502 retry works; a row left by a dead isolate stops blocking after 30 s, and a recognizer that throws writes an error answer so it does not hold the card. No schema change, no event row.

Changes from the scratch prototype: the prefix range is bound as NULL for non-fig slots (`?12 IS NULL OR NOT EXISTS`) instead of an empty range; the 30 s window is one shared constant; in flight and answered are told apart after a refusal (the prototype threw one code); the throw path and the client keeping its key on `fig_in_flight` are new.

## Follow-up: A&S's #36 follow-ups

- A&S's `fig-guard-scope` lock is committed verbatim. Checked by mutation: without `user_id` in the guard, or without `Retry-After` on `fig_in_flight`, it fails.
- A part-naming request with a client key like `fig:<card>:<32 hex>` could leave a row the guard read as a fig slot, blocking the sender's own card for up to 30 s. Fix: part slots are stored under `nm:<hash of key>`, so only As-fig writes `fig:` rows. Chosen over rejecting ':' because keys with ':' are valid today (400 would break clients), and the hash also keeps the stored key under the 128-character column limit however long the client key is. Replays of the same client key are unchanged (same hash); rows already in the table under raw keys only lose replay for requests still in flight at deploy.
- Because part keys no longer reach the table as sent, A&S's T1 mutant (no `user_id`) can no longer be caught by planting a row through a part request. `fig-key-namespace` plants the fig-shaped row of another user directly in the table and fails when `user_id` is dropped from the INSERT guard. It does not cover the in-flight lookup (`figHeld`): that is only reached after the INSERT is refused, which `fig-key-scope` covers (below).

## Follow-up: A&S's #37 follow-ups

`fig-key-scope.test.ts` is committed verbatim (one header comment line reworded, in its own commit: the comment said "test.skip", and the test's own skip scan matched it). It is in L-51 with its 4 titles.

- L1 (in-flight lookup without `user_id`), L2 (replay for ':' and 128-character keys) and L3 (stored-answer lookup without `user_id`) were already right in the code: `figHeld` and `cachedIdentify` both filter on `user_id`, and a ':' key hashes to the same `nm:` key every time. The test fails when each is mutated (checked), so no source change was needed; they are now locked.
- L4 was real. `structure.test.js` now also requires every test named in LOCKED.md to be a plain `test()`/`it()`/`describe()` title in a file with no skip, only, todo, or fixme. Checked by turning a locked unit test into `test.skip` and `test.only`, a describe into `describe.skip`, and an e2e into `test.fixme`: the structure guard and A&S's test both fail.
