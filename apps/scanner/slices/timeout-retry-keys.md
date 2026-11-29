# One key per tap, and a timeout is a slow connection

Builder: Part Scanner v2. Written Nov 29 2026, on `main` after #29 (`f0baa0fb`). No migration, no deploy.

A&S follow-ups on the 25 s request deadline.

## One Idempotency-Key per tap

Finish, Hold, Part out, and Keep each keep one key until that tap is settled, and every retry of that tap sends it again. A retry after a response that never came back is the same write, so the server can replay it. A 409 of `batch_finished`, `card_decided`, or `decision_not_allowed` after a timeout is treated as already done. `write_conflict` is not: nothing was saved, and the same key is kept for the real retry. Finish's problem map now includes `batch_finished`.

Keep's key is the outbox `client_event_id`. A second tap does not append a second decision. If that event comes back refused after a timeout, it is dropped and the card list is reloaded. A real refusal, with no timeout before it, stays until OK.

## One wait on a dead server

`retryNow` still waits for a sync that is already running, and still runs the follow-up when that pass succeeded or failed quickly (coming back online mid-send). When the pass timed out, it does not pull and it does not start the follow-up. The worst case is one deadline, not a second pass on top of it.

## The words

A timeout is code `timeout`, and the screen says "Slow connection, still saving. Try again." A real network failure is still "No connection" and the sync line still says Offline.
