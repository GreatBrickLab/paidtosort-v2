# Slice 4e: no card values for sorters (stacked on #15)

Builder: Part Scanner v2. Written Nov 29 2026. Base: `cursor/slice-04d-finder-7668` (#15).

Web Boss's decision (Nov 29, Chris's no-prices-for-sorters rule): hide both remaining price fields from the sorter role on
the server. Team and admin keep both. There is no deploy, no setting change, no migration and no UI change; the scanner
pages never showed these fields.

## What changed

- **Per-part value.**
  - `include[]=values` is ignored for sorters and for any role not named: no `value_cents` and no `currency` on any card
    answer (card, card list, batch with `expand[]=cards`, part-out).
  - Team and admin still get `value_cents` when they ask for it.
- **Minifig values.**
  - For sorters, a minifig card's `minifig` object holds only `suggestion` (`keep` / `part_out`), which carries no price.
    `fig_value_cents`, `part_out_value_cents` and `currency` are sent only to team and admin.
- **Where the role check lives.** It is the same one as L-40: `seesValue` in `api.ts`, which is true only for `team` and
  `admin`, so any other role gets no values.
- **Spec.** The three minifig money fields are optional and marked team/admin only. The `value_cents` and `include[]`
  descriptions say sorters never get values. The contract and the merged platform spec are regenerated.
- **LOCKED.** L-40 now covers card values and lists the new guard. L-18 notes the per-part setting has no effect for
  sorters.

## Tests

| Test | What it proves |
|---|---|
| `rules.test.ts › LOCK values: batch, per-part and minifig values for team and admin only, never for sorters; per-part value only when asked` | A sorter asking `include[]=values` gets no `value_cents` or `currency` (the answer matches the spec). Team and admin get `value_cents` only when they ask. |
| `rules.test.ts › LOCK minifig values: team and admin see the fig and part-out values; sorters get only the keep or part-out suggestion` | A sorter's fig card has `minifig: {suggestion}` only, with no money anywhere, even with `include[]=values` and in the part-out answer. Team and admin get all four fields. |
| `routes.test.ts › get card: values opt-in, and never for a sorter`, `minifig: part out …` | The same checks along the main route walk-through. |

The new sorter checks fail against #15's code, which sent both fields to sorters.

## Results (local, Nov 29)

- `spec`, `lint:spec`, `typecheck`, `npm test` (465 passed, 1 skipped), `bundle:pages`, `gitleaks` (no leaks) and
  `merge-platform-spec.mjs --check` all pass.
- `npm run e2e`: 75 passed (3.3 min).

## Left as is

The `rare_20` / `rare_5` / `rare_1` badges are derived from the value but show no amount. They were shown to sorters
before this slice and still are. Flag this to Web Boss if Chris's rule should cover them too.
