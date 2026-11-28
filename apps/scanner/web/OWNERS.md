# OWNERS (scanner front end)

One owner per file (v1 failure #14: seven lanes hand-patching one file). `web/tests/unit/structure.test.js` checks that every
tracked front-end file matches a row, and that no source file is over 300 lines.

| Path (prefix) | Owner |
|---|---|
| `public/scanner/css/tokens.css` | Web Boss (copy of platform tokens; the additions at the bottom are PROPOSED) |
| `public/scanner/` | Part Scanner v2 (screens) |
| `apps/scanner/web/` | Part Scanner v2 (front-end tests, ACTIONS.md, LOCKED.md, this file) |
| `apps/scanner/tests/helpers/local-server.ts` | Part Scanner v2 (test-only local server; fakes stay in `tests/helpers/`) |
| `apps/scanner/src/platform/auth.ts` | Accounts and Security (the scanner only drafts changes for their review) |
