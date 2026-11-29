# Slice 5d.1: A&S follow-ups on #25

Builder: Part Scanner v2. Written Nov 29 2026, on `main` after #25 (`e51fe1a6`). No migration, no deploy, no `_headers` change.

## 1. Inline-style pattern also catches `{style:` and `, style:`

`csp-inline-style.test.js` now forbids `/[{,]\s*style\s*:/` as well as the earlier patterns. The one exemption is the exact
`new Intl.NumberFormat('en-US', {style: 'currency', currency})` call in `team-value.js`: the test checks that call is present, strips it,
and then applies the pattern. A second `{style:` in that file would fail.

## 2. Config guard

`public/.dev.vars` is in the local-file check, with `.dev.vars` and `apps/scanner/.dev.vars`. Tracked `package.json` `scripts` are scanned
for `AUTH_MODE` and `PREVIEW_*` (every tracked `package.json`; today that is `apps/scanner/package.json`).

## 3. WebKit `<select>` false positive

`web/README.md` notes that WebKit r2370 logs "Refused to apply a stylesheet" once per `<select>` (Playwright #43416, #43497, #43617, fixed in
r2383). The settings selects have no inline style. Web Boss is running the real-preview WebKit check with cookies.

## Results

Local, Nov 29: the two guard tests and the LOCKED structure test passed (34). typecheck passed. No UI change, so e2e was not re-run.
