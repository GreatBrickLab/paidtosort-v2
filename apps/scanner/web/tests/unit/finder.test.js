// The part finder and photo checks on made-up pixel data (test fixtures we draw; never real photos).
import {describe, it, expect} from 'vitest';
import {findBoxes, looksCutOff, readingOrder, twoPartsHint, padBox, isEmptyCrop, quality, CROP, FINDER} from '../../../../../public/scanner/js/shared/finder.js';
import {detect, DETECT} from '../../../../../public/scanner/js/shared/detect.js';
import {proposeSplit} from '../../../../../public/scanner/js/shared/split.js';
import {readLabel, colorSpaceOf} from '../../../../../public/scanner/js/capture.js';

/** A plain mat (light by default) with solid parts: rects [{x, y, w, h, rgb}]. */
function picture(width, height, rects = [], mat = [230, 226, 214]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...mat, 255], i * 4);
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) data.set([...(r.rgb ?? [180, 30, 30]), 255], (y * width + x) * 4);
  return {data, width, height};
}

/** Mat grain: a fixed pseudo-random +-6 on every pixel, the same on all three channels. */
function grainy(img) {
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < img.width * img.height; i++) { const n = Math.round((rnd() - 0.5) * 12); for (let c = 0; c < 3; c++) img.data[i * 4 + c] += n; }
  return img;
}
const xywh = boxes => boxes.map(({x, y, w, h}) => ({x, y, w, h}));

const find = (img, o) => findBoxes(img, o);
/** Paints f(x, y) → [r, g, b] (or null to leave the pixel) over the whole picture. */
function paint(img, f) {
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const c = f(x, y, img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)); if (c) img.data.set(c, (y * img.width + x) * 4);
  }
  return img;
}

describe('findBoxes (edge-first detection, Nov 28 review port)', () => {
  it("settings: Chris's 500 px long side and sensitivity 30; the review's edge, shadow and grouping settings", () => {
    expect(FINDER).toEqual({longSide: 500, sensitivity: 30});
    expect(DETECT).toEqual({sensitivity: 30, edgeFactor: 4, edgeMin: 40, shadowMin: 0.5, shadowTint: 12, gap: 8, solidDiff: 60, solidFraction: 0.5, absorb: 0.25, minArea: 80, minEdgeSupport: 0.25,
      toneTint: 14, minColorful: 0.15, rimContrast: 2});
  });
  it('finds each loose part on a plain mat, in reading order, with tight boxes', () => {
    const img = picture(320, 240, [{x: 200, y: 20, w: 30, h: 20}, {x: 20, y: 30, w: 40, h: 30}, {x: 40, y: 150, w: 25, h: 25}, {x: 220, y: 160, w: 30, h: 40}]);
    const r = find(img);
    expect(xywh(r.boxes)).toEqual([{x: 20, y: 30, w: 40, h: 30}, {x: 200, y: 20, w: 30, h: 20}, {x: 40, y: 150, w: 25, h: 25}, {x: 220, y: 160, w: 30, h: 40}]);
    expect(r.boxes.every(b => b.split === false)).toBe(true); expect(r.clipped).toEqual([]);
  });
  it('ignores specks', () => {
    expect(xywh(find(picture(320, 240, [{x: 10, y: 10, w: 5, h: 5}, {x: 100, y: 100, w: 40, h: 40}])).boxes)).toEqual([{x: 100, y: 100, w: 40, h: 40}]);
  });
  it('an empty mat has no boxes', () => expect(find(picture(200, 150))).toEqual({boxes: [], clipped: []}));
  it('an unevenly lit mat is still empty, and a part on it is still found', () => {
    const img = picture(320, 240, [{x: 150, y: 100, w: 30, h: 30, rgb: [40, 170, 210]}], [60, 80, 78]);
    paint(img, (x, y, px) => (x >= 150 && x < 180 && y >= 100 && y < 130 ? null : [...px].map(v => v + 40 * (x / 320) - 25 * (y / 240) ** 2)));
    expect(xywh(find(img).boxes)).toEqual([{x: 150, y: 100, w: 30, h: 30}]);
  });
  it('a soft shadow beside a part is not part of its box, and a soft shadow alone is no box', () => {
    const mat = [230, 226, 214];
    const img = picture(320, 240, [{x: 60, y: 60, w: 40, h: 40}], mat);
    // The mat, up to 35% darker with the same tint, fading out over 20 px: right of the part, and on its own lower down.
    const dark = (x, y, cx, cy, r) => Math.max(0, 1 - Math.hypot(x - cx, y - cy) / r) * 0.35;
    paint(img, (x, y) => {
      if (x >= 60 && x < 100 && y >= 60 && y < 100) return null;
      const s = 1 - Math.max(x >= 100 && x < 125 && y >= 62 && y < 102 ? 0.35 * (1 - (x - 100) / 25) : 0, dark(x, y, 220, 170, 30));
      return mat.map(v => Math.round(v * s));
    });
    expect(xywh(find(img).boxes)).toEqual([{x: 60, y: 60, w: 40, h: 40}]);
  });
  it('soft glare (a smooth bright spot on the mat) is no box', () => {
    const img = picture(320, 240, [{x: 40, y: 40, w: 30, h: 30}], [150, 150, 140]);
    paint(img, (x, y, px) => (x >= 40 && x < 70 && y >= 40 && y < 70 ? null : px.map(v => Math.min(255, v + 90 * Math.max(0, 1 - Math.hypot(x - 200, y - 130) / 45)))));
    expect(xywh(find(img).boxes)).toEqual([{x: 40, y: 40, w: 30, h: 30}]);
  });
  it('a clear part (thin edges with gaps, mat showing through) is one box: fragments within 8 px are grouped, with a glint near its edge', () => {
    const edges = [{x: 60, y: 60, w: 34, h: 3}, {x: 100, y: 60, w: 40, h: 3}, {x: 60, y: 137, w: 80, h: 3}, {x: 60, y: 66, w: 3, h: 74}, {x: 137, y: 60, w: 3, h: 80}, {x: 66, y: 90, w: 6, h: 6}]
      .map(r => ({...r, rgb: [120, 140, 140]}));
    const boxes = find(picture(320, 240, edges, [70, 90, 88])).boxes;
    expect(boxes).toHaveLength(1);
    const [b] = boxes; expect(Math.abs(b.x - 60)).toBeLessThanOrEqual(1); expect(Math.abs(b.y - 60)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.w - 80)).toBeLessThanOrEqual(2); expect(Math.abs(b.h - 80)).toBeLessThanOrEqual(2);
  });
  // A washed-out spot: the mat, brighter, same tint. Radius 15 at +60% on +-6 grain gave the old finder a box and a cut-off part.
  const washed = (cx, cy) => (x, y, px) => { const d = Math.hypot(x - cx, y - cy) / 15; return d >= 1 ? null : [...px].map(v => v * (1 + 0.6 * (1 - d * d))); };
  it('a washed-out bright patch of grainy mat is not a box (slice 4d.1, preview: false box on an empty bright patch)', () => {
    const img = grainy(picture(400, 300, [{x: 60, y: 60, w: 40, h: 40, rgb: [40, 170, 210]}], [70, 110, 104]));
    paint(img, washed(300, 220));
    const r = find(img);
    expect(xywh(r.boxes)).toEqual([{x: 60, y: 60, w: 40, h: 40}]); expect(r.clipped).toEqual([]);
  });
  it('a washed-out patch at the photo edge is not a cut-off part; the one real cut-off part is counted once', () => {
    const img = grainy(picture(400, 300, [{x: 0, y: 120, w: 30, h: 50, rgb: [40, 170, 210]}, {x: 200, y: 120, w: 40, h: 40, rgb: [150, 40, 160]}], [70, 110, 104]));
    paint(img, washed(150, 299)); paint(img, washed(399, 40));
    const r = find(img);
    expect(xywh(r.boxes)).toEqual([{x: 200, y: 120, w: 40, h: 40}]);
    expect(r.clipped.filter(c => c.cutOffPart)).toEqual([expect.objectContaining({x: 0, y: 120, w: 30, h: 50})]);
  });
  it('a gray part on a gray mat (only darker, same tint) is still found by its crisp outline', () => {
    const boxes = find(grainy(picture(320, 240, [{x: 100, y: 80, w: 50, h: 40, rgb: [70, 72, 70]}], [150, 154, 150]))).boxes;
    expect(boxes).toHaveLength(1);
    const [b] = boxes; for (const [k, v] of Object.entries({x: 100, y: 80, w: 50, h: 40})) expect(Math.abs(b[k] - v), k).toBeLessThanOrEqual(2);
  });
  it('two solid parts 4 px apart stay two boxes: a group never holds two solid parts', () => {
    expect(xywh(find(picture(320, 240, [{x: 50, y: 50, w: 40, h: 40}, {x: 94, y: 50, w: 40, h: 40, rgb: [20, 60, 160]}])).boxes))
      .toEqual([{x: 50, y: 50, w: 40, h: 40}, {x: 94, y: 50, w: 40, h: 40}]);
  });
  it('a part cut off by the photo edge is never a box; it is listed as clipped and asks to be moved in', () => {
    const r = find(picture(320, 240, [{x: 0, y: 100, w: 30, h: 40}, {x: 150, y: 100, w: 30, h: 30}]));
    expect(xywh(r.boxes)).toEqual([{x: 150, y: 100, w: 30, h: 30}]);
    expect(r.clipped).toEqual([expect.objectContaining({x: 0, y: 100, w: 30, h: 40, cutOffPart: true})]);
  });
  it('the table past the mat (in a corner, or along a whole side) is clipped but not called a cut-off part', () => {
    const corner = find(picture(320, 240, [{x: 0, y: 0, w: 15, h: 35, rgb: [15, 15, 15]}, {x: 150, y: 100, w: 30, h: 30}], [200, 200, 190]));
    expect(corner.clipped).toEqual([expect.objectContaining({cutOffPart: false})]);
    const band = find(picture(320, 240, [{x: 0, y: 220, w: 300, h: 20, rgb: [15, 15, 15]}, {x: 150, y: 100, w: 30, h: 30}], [200, 200, 190]));
    expect(band.clipped).toEqual([expect.objectContaining({cutOffPart: false})]);
    expect(looksCutOff({x: 0, y: 50, w: 200, h: 100}, [{w: 20, h: 20}], 320, 240)).toBe(false);
  });
  it('touching parts of different colors are one box with a split proposal (not applied)', () => {
    const r = find(picture(320, 240, [{x: 50, y: 50, w: 40, h: 40}, {x: 90, y: 60, w: 40, h: 40, rgb: [20, 60, 160]}]));
    expect(r.boxes).toHaveLength(1); expect(r.boxes[0].split).toBe(true);
  });
  it('the worker gets plain numbers only (no pixel lists to copy across threads)', () => {
    const r = find(picture(320, 240, [{x: 0, y: 100, w: 30, h: 40}, {x: 150, y: 100, w: 30, h: 30}]));
    for (const b of [...r.boxes, ...r.clipped]) expect(Object.values(b).every(v => typeof v === 'number' || typeof v === 'boolean')).toBe(true);
  });
});

describe('proposeSplit (a proposal only)', () => {
  const one = (img, o) => detect(img, o).parts[0];
  it('two same-color parts joined at a narrow neck split into two pieces', () => {
    const img = picture(320, 240, [{x: 40, y: 60, w: 50, h: 50}, {x: 88, y: 80, w: 8, h: 8}, {x: 94, y: 60, w: 50, h: 50}]);
    const pieces = proposeSplit(one(img), img);
    expect(pieces).toHaveLength(2);
    expect(pieces.map(p => p.x).sort((a, b) => a - b)[0]).toBe(40);
  });
  it('flush parts of different hues split by color', () => {
    const img = picture(320, 240, [{x: 40, y: 60, w: 50, h: 50}, {x: 90, y: 60, w: 50, h: 50, rgb: [30, 150, 50]}]);
    expect(proposeSplit(one(img), img)).toHaveLength(2);
  });
  it('one plain part, or two flush parts of one color, get no proposal', () => {
    const a = picture(320, 240, [{x: 40, y: 60, w: 60, h: 40}]);
    expect(proposeSplit(one(a), a)).toBeNull();
    const b = picture(320, 240, [{x: 40, y: 60, w: 50, h: 50}, {x: 90, y: 60, w: 50, h: 50}]);
    expect(proposeSplit(one(b), b)).toBeNull();
  });
});

describe('reading order and the two-parts hint', () => {
  it('rows top to bottom, left to right inside a row', () => {
    const order = readingOrder([{x: 300, y: 12, w: 20, h: 20}, {x: 10, y: 200, w: 20, h: 20}, {x: 10, y: 10, w: 20, h: 30}, {x: 150, y: 20, w: 20, h: 20}]);
    expect(order.map(b => b.x)).toEqual([10, 150, 300, 10]);
  });
  it('the hint lists the boxes with a split proposal (1-based); boxes the sorter drew or moved have no flag', () => {
    expect(twoPartsHint([{w: 10, h: 10, split: false}, {w: 12, h: 10}, {w: 30, h: 20, split: true}])).toEqual([3]);
    expect(twoPartsHint([{w: 90, h: 90}])).toEqual([]);
  });
});

describe('crops', () => {
  it('8% padding on every side, kept inside the photo', () => {
    expect(padBox({x: 100, y: 100, w: 50, h: 100}, CROP.pad, 1000, 1000)).toEqual({x: 96, y: 92, w: 58, h: 116});
    expect(padBox({x: 0, y: 0, w: 50, h: 50}, CROP.pad, 52, 52)).toEqual({x: 0, y: 0, w: 52, h: 52});
  });
  it('limits: 1024 px long side, 300 KB, JPEG', () => {
    expect(CROP).toMatchObject({longSide: 1024, pad: 0.08, maxBytes: 300 * 1024});
    expect(CROP.qualities.every(q => q > 0 && q < 1)).toBe(true);
  });
  it('JPEG quality starts at 0.95 and steps down in small steps, only as far as the 300 KB cap needs', () => {
    expect(CROP.qualities[0]).toBe(0.95);
    for (let i = 1; i < CROP.qualities.length; i++) expect(CROP.qualities[i - 1] - CROP.qualities[i]).toBeGreaterThan(0);
    for (let i = 1; i < CROP.qualities.length; i++) expect(CROP.qualities[i - 1] - CROP.qualities[i]).toBeLessThanOrEqual(0.05 + 1e-9);
  });
  it('a photo with a Display P3 profile is cropped in P3 (the name may be UTF-16); anything else in sRGB', async () => {
    const utf16 = t => [...t].flatMap(ch => [0, ch.charCodeAt(0)]);
    const ascii = t => [...t].map(ch => ch.charCodeAt(0));
    const jpeg = (...parts) => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe2, ...parts.flat()])], {type: 'image/jpeg'});
    expect(await colorSpaceOf(jpeg(ascii('ICC_PROFILE'), [0, 1, 1], utf16('Display P3')))).toBe('display-p3');
    expect(await colorSpaceOf(jpeg(ascii('ICC_PROFILE'), [0], ascii('Display P3')))).toBe('display-p3');
    expect(await colorSpaceOf(jpeg(ascii('ICC_PROFILE'), [0], ascii('sRGB IEC61966-2.1')))).toBe('srgb');
    expect(await colorSpaceOf(jpeg(ascii('Display P3')))).toBe('srgb');
    expect(await colorSpaceOf(jpeg([1, 2, 3]))).toBe('srgb');
  });
  it('a flat crop is empty ("Not a part?", never sent); a crop with a part is not', () => {
    expect(isEmptyCrop(picture(64, 64))).toBe(true);
    expect(isEmptyCrop(picture(64, 64, [{x: 16, y: 16, w: 32, h: 32}]))).toBe(false);
  });
});

describe('photo quality warning', () => {
  it('a dark photo is dark', () => expect(quality(picture(160, 120, [{x: 40, y: 40, w: 30, h: 30, rgb: [60, 60, 60]}], [20, 20, 22]))).toMatchObject({dark: true}));
  it('a flat, featureless photo reads as blurry', () => expect(quality(picture(160, 120))).toMatchObject({dark: false, blurry: true}));
  it('sharp parts on a light mat pass', () => expect(quality(picture(160, 120, [{x: 20, y: 20, w: 30, h: 30}, {x: 90, y: 60, w: 30, h: 30}]))).toMatchObject({dark: false, blurry: false}));
});

describe('drawer label from the camera', () => {
  const clock = () => { let t = 0; return {now: () => t, wait: async ms => { t += ms; }}; };
  it('reads a Code 128 label', async () => {
    let tries = 0;
    class Detector { constructor(o) { expect(o.formats).toEqual(['code_128']); } async detect() { return ++tries < 3 ? [] : [{rawValue: 'a-14'}]; } }
    expect(await readLabel({}, {Detector, ...clock()})).toEqual({code: 'a-14'});
  });
  it('gives up after the time limit, so the sorter can type it', async () => {
    class Detector { async detect() { return []; } }
    expect(await readLabel({}, {Detector, timeoutMs: 2000, ...clock()})).toEqual({error: 'timeout'});
  });
  it('says when the browser has no barcode reader', async () => expect(await readLabel({}, {Detector: undefined})).toEqual({error: 'unsupported'}));
});
