# Slice 6a.2: A&S naming locks, and the #30 / #31 follow-ups

Builder: Part Scanner v2. Written Nov 29 2026, on top of #31 (`ecde6828`, slice 6a.1 merged with main `5d5c69eb`). No migration, no deploy.

## A&S lock tests

`tests/fig-search-locks.test.ts`, committed as A&S wrote it (the import path already matched the harness). Each test was checked by removing its control and seeing it fail:

| Control removed | Test that failed |
|---|---|
| A parts error also starts the minifig search | a parts error never starts a fig search |
| The minifig try skips the slot (calls the recognizer directly) | the fallback takes its own slot from the per-person cap |
| This is a minifig needs only read access, not ownership | as-fig: owner only, once, … |
| This is a minifig allowed on a fig or a decided card | as-fig: owner only, once, … |
| This is a minifig skips the slot | as-fig: owner only, once, … |

## #30 follow-ups

- A 409 after a timeout reads the fresh batch or card and counts as done only if it shows what was tapped: Finish needs the batch finished, Hold a held card, Part out a parted-out card, Keep a kept fig, This is a minifig a minifig. Otherwise the real conflict shows and the next tap gets a new key.
- Keep resends its waiting event only while that event is the card's latest change. Keep, Reopen, Drop, Keep sends a new Keep, so the last Keep is not lost.

## #31 follow-ups

- This is a minifig uses one key per tap, reused on every retry of that tap.
- If the minifig search fails after a weak parts answer, the weak part stays and the card is check by hand. With no parts answer, the card is still saved as an error so Retry works.
- A JSON body to any of the three naming routes is 415 `unsupported_media_type`, not 500, and no slot or recognizer call is spent.

## Results

Local, Nov 29: spec (23 paths), spectral clean, typecheck, `npm test` (541 passed, 1 skipped), bundle:pages, gitleaks (no leaks), merge-platform-spec up to date. Full e2e (Chromium): 103 passed.
