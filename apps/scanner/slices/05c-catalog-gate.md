# Slice 5c: gate the stand-in catalog, check downloads (A&S follow-ups on #23)

Builder: Part Scanner v2. Written Nov 29 2026, on `main` after #23. No migration, no deploy, no binding change.

## 1. The fixture catalog never serves production (MUST before go-live)

`FixtureCatalog` was created unconditionally in `app.ts`. Now `pickCatalog(env, url)` does what `pickRecognizer` does:
the fixture only when `AUTH_MODE=preview` **and** the host matches the preview rule (`*.pts-v2.pages.dev`); anything else
gets `NotConfiguredCatalog`.

- A middleware after auth and roles answers every `/scanner/*` call except `/scanner/openapi.json` with **503
  `catalog_not_configured`** (problem+json, "The part catalog is not connected here") and saves nothing. Unsigned callers still get 401 first.
- The fixture file is still inside `scanner.mjs`, because one bundle serves preview and production; the gate stops it from being used.
  `new FixtureCatalog()` appears once in `app.ts`, in `pickCatalog`, and a test pins that.
- `NotConfiguredCatalog` methods throw, as a backstop if anything ever reached a catalog call.
- Tests and local dev inject `FixtureCatalog` (`harness.ts`, `local-server.ts`) like they inject the recognizer.
- The spec description says what a deployment without the stand-in catalog does.

**Tests (L-45):** `pickCatalog` over production hosts, bad AUTH_MODE values, look-alike hosts and no env; the shipped app on
production hosts returns 503 for `/me`, batches, finds with no event saved, while `/openapi.json` still serves; with the preview env
on a preview host the shipped app works.

## 2. Downloads are checked before saving

`downloadFile` accepts a 2xx only if `Content-Type` is `application/xml`, `text/xml`, `text/csv` or `application/json`, and an XML
file starts with `<?xml`. Otherwise it returns `not_an_export` and nothing is saved; the panel says "The download was not the
inventory file (a sign-in or network page may have answered). Check your connection, then download it again."

Tests: a unit test over an HTML page, no type, XML type with HTML inside, a leading space, text/plain and an image (all refused), and
CSV, JSON and XML (saved); the e2e test now also fulfils a 200 HTML page and expects the message with no download.

## 3. Referer look-alikes

The old-Safari test now also refuses `http://localhost.evil.com/`, `http://host.evil.com/`, `http://localhost@evil.example/`,
`http://host@evil/` and `http://evil@localhost.evil.com/`.

## Results

Local, Nov 29: spec, lint:spec, typecheck, `npm test` (490 passed, 1 skipped), bundle:pages, gitleaks (no leaks), merge-platform-spec
(regenerated, then `--check` up to date). Full e2e: 94 passed.
