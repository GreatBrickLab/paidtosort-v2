# Slice 4c: crops that look like the real photo (stacked on slice 4b, PR #11)

Builder: Part Scanner v2. Written Nov 29 2026. Base: the slice 4b branch (`cursor/slice-04b-brickognize-7668`). Merge #11
first.

Chris's rule (Nov 29, via Web Boss): the crop Brickognize sees must look like his real photo. This slice changes only how
crops are cut and encoded in `public/scanner/js/capture.js`. The box finder is unchanged; the robust-v2 finder port is the
next slice.

No server change, no deploy, no new storage. Photos and crops stay in memory only.

## What changed

- **Crops come from the decoded original.**
  - `frameFromFile` keeps the full-size decoded photo, with its color space, next to the frame. The frame is still the
    screen copy (at most 4096 px), and the box finder still runs on its own 500 px copy.
  - Boxes, which are in frame pixels, are mapped to original pixels (`cropArea`) and padded there.
  - `release(frame)` closes the original, as before when the check ends.
- **Same color space as the source.**
  - `colorSpaceOf(file)` is the reference's check: a JPEG with an ICC profile named "Display P3" is `display-p3`;
    anything else is `srgb`.
  - The crop canvas uses that color space, so P3 values are kept and the JPEG carries the P3 profile.
  - A browser that can't make a P3 canvas gets an sRGB crop, converted, which is as close as it allows (the reference
    throws instead).
  - Camera frames are already sRGB.
- **No resizing at or under 1024 px.** A box (with padding) whose long side is at most 1024 px is copied 1:1, with
  smoothing off. A larger box is scaled down to 1024 px with high-quality smoothing, because the naming route refuses
  anything over 1024 px.
- **JPEG quality from 0.95.** The steps are 0.95, 0.92, 0.9, 0.87, 0.85, 0.8 and so on down to 0.55, and the first one at
  or under 300 KB is used. Only if even 0.55 is over 300 KB is the crop made smaller; a 1024 px crop of a real part
  doesn't get there.
- The route still takes JPEG only (G-18), so the crop is a JPEG, not the reference's PNG.

## Tests

| Test | What it proves |
|---|---|
| `crop-fidelity.spec.js`, Chris's P3 photo | `display-p3` is detected. The pre-encode canvas equals the same rectangle of the decoded original **exactly** (max difference 0, read in P3). The JPEG is the quality 0.95 encoding, is tagged P3, keeps the box size, and decodes within JPEG tolerance (mean below 2, max below 24 out of 255; measured mean 1.0, max 10). The old sRGB route changes the stored values by up to 25 (mean 4.7). |
| `crop-fidelity.spec.js`, untagged photo | `srgb` is detected, and the pre-encode canvas equals the original exactly |
| `crop-fidelity.spec.js`, 6000 px photo | The screen copy is 4096 px, but the crop comes from the 6000 px original: 1:1 with an exact match. A box over 1024 px is scaled to exactly 1024. |
| `finder.test.js` | Quality starts at 0.95 and steps down by at most 0.05. `colorSpaceOf` handles ASCII and UTF-16 profile names, and reports `srgb` for an sRGB profile, no profile, or a stray name. |

The first and third tests fail against the old `capture.js` (checked).

## Results (local, Chromium, Nov 29)

| Check | Result |
|---|---|
| `npx vitest run` | **440 passed, 1 skipped** |
| `npm run e2e` | **72 passed** (local and shipped) |
| `npm run gitleaks` | no leaks |

No UI change, so the slice 4 screenshots and axe runs apply.

## Limits (from Claude's notes, still true)

- Tested only in desktop Chromium. A person should run `crop-fidelity.spec.js`'s comparison on iPhone Safari and Android,
  including a portrait shot, once a preview exists (G-11).
- Profiles other than Display P3 (Adobe RGB, for example), and P3 in formats other than JPEG, are converted to sRGB.
- The JPEG is a new file without the camera metadata. Brickognize should honor the P3 profile; if it ignores it, it reads
  P3 values as sRGB.
- Memory: during the box check, the full-size original is held next to the screen copy (about 190 MB more for a 48 MP
  photo). It is closed when the check ends.
