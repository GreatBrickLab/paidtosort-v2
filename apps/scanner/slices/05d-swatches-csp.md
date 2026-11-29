# Slice 5d: swatches for every catalog color, the WebKit CSP warnings, and A&S's config guards

Builder: Part Scanner v2. Written Nov 29 2026, on `main` after #24. No migration, no deploy, no `_headers` change.

## 1. A swatch for every catalog color (Web Boss, preview check)

The dot was empty or white for Medium Azure (156) and Trans-Clear (12), and for Tan 2, Green 6, Light Gray 9, Trans-Light Blue 15 and
Dark Azure 153. `tokens.css` now has a hex for every color in the stand-in catalog, and `scanner.css` a `.part-N` rule for each:

| Id | Color | Hex |
| --- | --- | --- |
| 2 | Tan | `#E4CD9E` |
| 6 | Green | `#237841` |
| 9 | Light Gray | `#9BA19D` |
| 12 | Trans-Clear | `#C4D4DE`, striped with white |
| 15 | Trans-Light Blue | `#AEE9EF`, striped with white |
| 153 | Dark Azure | `#078BC9` |
| 156 | Medium Azure | `#36AEBF` |

The see-through colors have diagonal stripes of the color and white, so they never read as a plain white or empty dot, and every
swatch keeps its ring. A swatch whose color has no rule is now a plain wash dot instead of transparent.
`swatches.test.js` reads `fixtures/catalog.json` and checks every color has a hex and a rule that uses it, no leftover hex or rule,
distinct hexes (only White is `#FFFFFF`), and that every `Trans-` color is striped. A picture of all the swatches is attached to the PR.

When Parts and Orders' real color list arrives, the same test (pointed at it) will say which colors still need a hex.

## 2. The WebKit CSP warnings

**Reproduced** in Playwright WebKit (WebKit libraries installed on the VM): "Refused to apply a stylesheet because its hash, its nonce,
or 'unsafe-inline' does not appear in the style-src directive" appears **once per `page.screenshot()` or `locator.screenshot()`**, on any
page, even with `animations: 'allow'` and `caret: 'initial'`. Chromium logs nothing. Playwright adds a `<style>` for the shot and WebKit
applies the page's `style-src` to it.

**The app is clean:** a WebKit walk of the batch list, New batch, a batch screen, a drawer scan and the box editor (the one place script
writes styles, with CSSOM property writes) logs **no console messages at all**. No page has a `<style>` or a `style` attribute.
So the CSP is not loosened and `_headers` is unchanged.

- `npm run webkit:csp` (optional, not in CI) repeats the WebKit walk and expects no messages; with `--screenshot` it shows the warning, one
  per screenshot.
- `csp-inline-style.test.js` (runs in CI): both CSP lines keep `style-src 'self'` with no `unsafe-inline`, `nonce-` or hash; no page has
  `<style>` or `style=`; no script builds a style attribute, `<style>` element, `cssText` or `innerHTML`, and only the box editor touches `.style`.
- The e2e suite stays Chromium. `web/README.md` explains the WebKit warning.

## 3. A&S's non-blocking items from #24

1. **Config guard.** `tests/config-guard.test.ts` reads every tracked `wrangler.*`, `.dev.vars*`, `.env*`, `*.yml`/`*.yaml` and `*.toml` file
   (comments stripped) and fails if any sets `AUTH_MODE` or `PREVIEW_*`. It also fails if a `.dev.vars` is tracked, and checks a
   `.dev.vars` on the machine. I checked it fails when `AUTH_MODE` is added to `wrangler.toml` `[vars]`.
2. **A refusal leaves the counters alone.** `review-fixes.test.ts › LOCK catalog-gate: a catalog refusal leaves scan_identify_calls, …`
   sends 60 naming calls and 60 re-identify calls on production hosts: every one is 503, and `scan_identify_calls`, `scan_events`,
   `scan_batches`, the recognizer call count and the rate-limit hook are all unchanged.
3. **BOM comment.** `downloadFile` now says a file starting with a byte-order mark fails the `<?xml` check on purpose.

LOCKED: L-46.

## Results

Local, Nov 29: spec, lint:spec, typecheck, `npm test` (505 passed, 1 skipped), bundle:pages (unchanged), gitleaks (no leaks),
merge-platform-spec `--check`. Full e2e (Chromium): 94 passed. `npm run webkit:csp`: no console messages; with `--screenshot`, one warning per shot.
