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

## WebKit and the CSP

The e2e suite runs in Chromium. `npm run webkit:csp` (optional, not in CI; needs `npx playwright install webkit` and its system libraries) walks the
scanner in WebKit under the shipped CSP and expects no console messages. With `--screenshot` it also shows the one WebKit-only warning,
"Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive": it appears
once per `page.screenshot()` / `locator.screenshot()` call, because Playwright adds a `<style>` for the shot and WebKit applies the page's
`style-src` to it. It is Playwright's, not the app's, so the CSP is not loosened. A unit test (`csp-inline-style.test.js`) keeps the app free of
inline styles.

WebKit r2370 (the build Playwright ships today) also logs that same "Refused to apply a stylesheet" message once per `<select>` on the page.
That one is a WebKit bug, a false positive: Playwright [#43416](https://github.com/microsoft/playwright/issues/43416), [#43497](https://github.com/microsoft/playwright/issues/43497)
and [#43617](https://github.com/microsoft/playwright/issues/43617), fixed in WebKit r2383. The settings `<select>` elements are ordinary and have no inline style.
Web Boss is running the real-preview WebKit check with cookies.
