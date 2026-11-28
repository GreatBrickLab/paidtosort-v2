# Part Scanner front end

The screens live in `public/scanner/` (plain ES modules, no build step; Pages serves them at `/scanner/`). This folder holds
their tests and the three rule files: `ACTIONS.md` (one home per action), `LOCKED.md` (approved behaviors and their guard
tests) and `OWNERS.md`. The parked Nov 24 front end was used as a parts bin: tokens, theme, settings schema and the
structure/axe checks were carried over; everything that talks to the network was rewritten for `/api/v1/scanner`.

## Ports (fixed)
| Port | Use |
|---|---|
| 4791 | Playwright: local test server (`tests/helpers/local-server.ts`): `public/` + the real scanner app on an in-memory local D1 with the proposed schema and the **test-only** fake verifier |
| 4792 | Playwright: `wrangler pages dev public` exactly as shipped (DenyAllVerifier, so every scanner call is 401) |
| 4794, 4797 | `npm run dev` (API only), unchanged |

## Run (from `apps/scanner`)
```bash
npm ci
npx playwright install chromium   # once
npm test                          # API tests + front-end unit tests (web/tests/unit)
npm run e2e                       # Playwright: batch list trip, v1 failure guards, axe at 390/1280 light/dark
npm run serve:local               # http://localhost:4791/__test/sign-in?as=sorterA  (sorterA, sorterB, team, admin, pending)
```
The local server's sign-in route and fake sessions exist only in `tests/helpers/`. Nothing in `public/` or `src/` knows
about them, and no env var turns them on.
