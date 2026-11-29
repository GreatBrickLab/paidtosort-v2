# Finish waits for the sync already running, and the test minifig lists its color

Builder: Part Scanner v2. Written Nov 29 2026, on `main` after #27 (`6a034ffd`). No migration, no deploy.

## Why Finish sometimes never showed "Batch finished"

`scanner-e2e` failed on main twice in the finish axe test (`a11y.spec.js`, 1280 light at `0c0674ac`, 1280 dark at `6a034ffd` run 46250323717). After the Finish click, `#finished-h` was not there within 5 seconds. The other three finish variants passed.

Finish asks the outbox to send, then posts finish, then asks again so the finished event comes back and the panel can render. `sync()` returned immediately whenever a sync was already running (a poll, or the last card decision still pulling). Finish then either still saw changes waiting and stopped on "Still saving…", or posted and drew the page before the follow-up pull brought `batch.finished` back. The heading never appeared. Waiting longer in the test would not have drawn it.

`retryNow()` now waits for the sync in progress and for the follow-up that sends anything that arrived during it. The local test server still runs one request at a time; that only avoids a D1 overlap in tests, and this failure happened with that already in place.

## The test minifig

`cty0001` already had pieces and a fig value at color 0 (`4.5`, part-out `8.3` from the piece values). Its color list was empty, so a preview check could not see the color the value is stored under. The list is now `[0]` (Not Applicable). Still the stand-in fixture only.

## Results

`retryNow` now stays unsettled while a pull is gated, then sends the change that arrived during it (`batch-log.test.js`). The four finish axe tests (390 and 1280, light and dark) passed 10 times each, 40/40, in 4.0 minutes. The catalog test locks `cty0001`: color 0, pieces 973 / 970c00 / 3626, fig value 4.5, part-out 8.3.
