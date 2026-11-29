// The part finder and photo checks on made-up pixel data (test fixtures we draw; never real photos).
import {describe, it, expect} from 'vitest';
import {findBoxes, detectParts, readingOrder, twoPartsHint, padBox, isEmptyCrop, quality, CROP, FINDER} from '../../../../../public/scanner/js/shared/finder.js';
import {readLabel, colorSpaceOf} from '../../../../../public/scanner/js/capture.js';

/** A plain mat (light by default) with solid parts: rects [{x, y, w, h, rgb}]. */
function picture(width, height, rects = [], mat = [230, 226, 214]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...mat, 255], i * 4);
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) data.set([...(r.rgb ?? [180, 30, 30]), 255], (y * width + x) * 4);
  return {data, width, height};
}

const xywh = boxes => boxes.map(({x, y, w, h}) => ({x, y, w, h}));

describe('findBoxes (Chris\'s lego-part-boxes.js method)', () => {
  it('settings match his tool: 500 px long side, sensitivity 30, specks under 0.04% (min 30 px), edge blobs dropped, touching at 3.2x', () => {
    expect(FINDER).toEqual({longSide: 500, sensitivity: 30, minAreaFraction: 0.0004, minAreaPixels: 30, ignoreEdge: true, touchingFactor: 3.2});
  });
  it('finds each loose part on a plain mat, in reading order (the colored blocks)', () => {
    const img = picture(320, 240, [{x: 200, y: 20, w: 30, h: 20}, {x: 20, y: 30, w: 40, h: 30}, {x: 40, y: 150, w: 25, h: 25}, {x: 220, y: 160, w: 30, h: 40}]);
    expect(xywh(findBoxes(img))).toEqual([{x: 20, y: 30, w: 40, h: 30}, {x: 200, y: 20, w: 30, h: 20}, {x: 40, y: 150, w: 25, h: 25}, {x: 220, y: 160, w: 30, h: 40}]);
    expect(findBoxes(img).every(b => b.touching === false)).toBe(true);
  });
  it('ignores specks', () => {
    expect(xywh(findBoxes(picture(320, 240, [{x: 10, y: 10, w: 5, h: 5}, {x: 100, y: 100, w: 40, h: 40}])))).toEqual([{x: 100, y: 100, w: 40, h: 40}]);
  });
  it('two touching parts come back as one box (the sorter is told to spread them out)', () => {
    expect(findBoxes(picture(320, 240, [{x: 50, y: 50, w: 40, h: 40}, {x: 90, y: 60, w: 40, h: 40, rgb: [20, 60, 160]}]))).toHaveLength(1);
  });
  it('a blob far bigger than the median is flagged touching', () => {
    const img = picture(400, 300, [{x: 20, y: 20, w: 30, h: 30}, {x: 120, y: 20, w: 30, h: 30}, {x: 220, y: 20, w: 30, h: 30}, {x: 60, y: 150, w: 120, h: 80}]);
    const boxes = findBoxes(img);
    expect(boxes.map(b => b.touching)).toEqual([false, false, false, true]);
    expect(twoPartsHint(boxes)).toEqual([4]);
  });
  it('an empty mat has no boxes', () => expect(findBoxes(picture(200, 150))).toEqual([]));
  it('an unevenly lit mat is still empty, and a part on it is still found', () => {
    const img = picture(320, 240, [{x: 150, y: 100, w: 30, h: 30, rgb: [40, 170, 210]}], [60, 80, 78]);
    for (let y = 0; y < 240; y++) for (let x = 0; x < 320; x++) {
      const o = (y * 320 + x) * 4; if (x >= 150 && x < 180 && y >= 100 && y < 130) continue;
      const lift = 40 * (x / 320) - 25 * (y / 240) ** 2;
      for (let c = 0; c < 3; c++) img.data[o + c] += lift;
    }
    expect(xywh(findBoxes(img))).toEqual([{x: 150, y: 100, w: 30, h: 30}]);
  });
  it('a clear part (only thin bright edges, mat showing through) is one box; glints inside it join it', () => {
    const edges = [{x: 60, y: 60, w: 80, h: 3}, {x: 60, y: 137, w: 80, h: 3}, {x: 60, y: 60, w: 3, h: 80}, {x: 137, y: 60, w: 3, h: 80}, {x: 90, y: 90, w: 8, h: 8}]
      .map(r => ({...r, rgb: [120, 140, 140]}));
    expect(xywh(findBoxes(picture(320, 240, edges, [70, 90, 88])))).toEqual([{x: 60, y: 60, w: 80, h: 80}]);
  });
  it('a blob touching the photo edge (the table past the mat, a cut-off part) is not a box', () => {
    const r = detectParts(picture(320, 240, [{x: 0, y: 0, w: 40, h: 50, rgb: [15, 15, 15]}, {x: 150, y: 100, w: 30, h: 30}], [70, 90, 88]));
    expect(xywh(r.parts)).toEqual([{x: 150, y: 100, w: 30, h: 30}]); expect(r.ignoredAtEdge).toBe(1);
  });
});

describe('reading order and the two-parts hint', () => {
  it('rows top to bottom, left to right inside a row', () => {
    const order = readingOrder([{x: 300, y: 12, w: 20, h: 20}, {x: 10, y: 200, w: 20, h: 20}, {x: 10, y: 10, w: 20, h: 30}, {x: 150, y: 20, w: 20, h: 20}]);
    expect(order.map(b => b.x)).toEqual([10, 150, 300, 10]);
  });
  it('the hint lists the boxes the finder flagged touching (1-based); boxes the sorter drew have no flag', () => {
    expect(twoPartsHint([{w: 10, h: 10, touching: false}, {w: 12, h: 10}, {w: 30, h: 20, touching: true}])).toEqual([3]);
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
