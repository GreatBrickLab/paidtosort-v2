# Slice 4e.1: A&S follow-ups to 4e (names, the part-values setting, HEIC size)

Builder: Part Scanner v2. Written Nov 29 2026. Base: `main` at `99eb876b` (#16 merged).

These are A&S's three follow-ups from the #16 review, passed on by Web Boss. They are a small PR of their own rather than
part of slice 5, so each can be reviewed alone. There is no deploy, no migration and no spec change.

## 1. Upstream names (`mapBrickognize` → `cleanName`)

On top of 4e's list (control characters, bidi marks and overrides, zero-width marks, line and paragraph separators, the
byte order mark), names now also lose:

- Unicode tag characters U+E0000 to U+E007F;
- variation selectors U+FE00 to U+FE0F and U+E0100 to U+E01EF;
- the soft hyphen U+00AD;
- the Hangul fillers U+115F, U+1160, U+3164 and U+FFA0;
- the Mongolian vowel separator U+180E;
- the interlinear annotation and object replacement marks U+FFF9 to U+FFFC.

The name goes through `toWellFormed()` first, so a lone surrogate becomes U+FFFD. Each removed character becomes a space, and
runs of white space become one space. The 200-character cut counts whole code points, as before.

**Tests:** `recognizer.test.ts › upstream names also lose tag characters, variation selectors, soft hyphens, Hangul fillers
and object marks; lone surrogates become U+FFFD`. It checks every listed character inside a name, all of them together, lone
high and low surrogates, a name made only of them (it becomes empty), and an ordinary emoji (kept).

**Side effect:** emoji that need a variation selector or a joiner to show in color lose it and show in their plain form.
Part names upstream don't use them.

## 2. The "show part values" setting is hidden from sorters

The setting is not on any screen yet: it joins when cards can show values (slice 6), because a setting that changes nothing
is v1 failure #9. To keep it from ever reaching a sorter, the gate sits in the settings schema rather than in the screen:

- `showPartValues` now has `roles: ['team', 'admin']`.
- `settingsFor(role)` lists the settings a role may have. It fails closed: a sorter, a pending user, an unknown role or no
  role at all gets only `theme` and `captureMode`.
- `forRole(prefs, role)` (and `prefsFor(role)` in `prefs.js`) makes a setting the role may not have read as its default, so a
  stored `true` reads as off for a sorter.
- `savePref(key, value, role)` refuses a setting the role may not have.
- The settings panel only builds controls for `settingsFor(role)`, using the signed-in person's role.

The server already ignores `include[]=values` for sorters (L-40), so this hides the switch, not data.

**Tests:** `settings.test.js › LOCK part-values setting: team and admin only; a sorter (or no role) never gets it, and a
stored true reads as off`. L-18 is updated.

## 3. HEIC size past 256 KB: **both a bounded scan and a reject**

- **Bounded scan.** When a HEIC/AVIF's first 256 KB don't hold its size, the screen walks the top-level box headers,
  reading 16 bytes per box and skipping `mdat` without reading it. It stops at the `meta` box and reads that box whole only
  if it is 1 MB or less. The limits are 64 boxes and a 1 MB meta box (`HEIF_SCAN`). The picture size comes from the largest
  `ispe` in that box, as in 4e. Real phone HEICs put `meta` near the start, so this costs a few small reads at most.
- **Reject.** If the size still can't be read (no `meta`, too many boxes, a `meta` over 1 MB, a box running past the end of
  the file, or no `ispe`), the photo is refused before decoding with a plain message: "This photo's size can't be read before
  opening it, so it wasn't opened. Use a JPEG, or take it with the camera here."

**Tests:**
- Unit: a 108 MP HEIC with its `meta` after a 260 KB `mdat` is read with only 3 header reads plus the meta box. Each give-up
  case returns null.
- E2E (`photo-limits.spec.js`), through the real upload path with `createImageBitmap` counted:
  - a HEIC with `meta` after a 300 KB `mdat` is refused as too big;
  - a HEIC with no `ispe` is refused with the plain message;
  - neither is decoded.

New LOCKED row L-42 holds these with the existing 100 MP guard.

## Results (local, Nov 29)

- spec, lint:spec, typecheck, `npm test` (475 passed, 1 skipped), bundle:pages, gitleaks (no leaks), merge-platform-spec
  `--check` (up to date).
- Full e2e: 82 passed.
