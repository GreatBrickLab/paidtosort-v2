// Slice 4c: the crop the namer sees must look like Chris's real photo. Crops are cut 1:1 from the decoded original in its
// own color space; his sample is a Display P3 JPEG, which a default (sRGB) canvas would convert.
import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

const CHRIS = readFileSync(new URL('../fixtures/chris-mat-4parts-20261128.jpg', import.meta.url)).toString('base64');

test.beforeEach(async ({page}) => { await page.goto('/scanner/'); });

/** Runs in the page: compares a crop with the same rectangle of the decoded original, both read as `space` pixels. */
const inPage = async ({b64, box, space}) => {
  const m = await import('/scanner/js/capture.js');
  const file = new File([Uint8Array.from(atob(b64), ch => ch.charCodeAt(0))], 'photo.jpg', {type: 'image/jpeg'});
  const read = (src, w, h, sx = 0, sy = 0) => {
    const c = new OffscreenCanvas(w, h); const g = c.getContext('2d', {colorSpace: space});
    g.drawImage(src, sx, sy, w, h, 0, 0, w, h); return g.getImageData(0, 0, w, h, {colorSpace: space}).data;
  };
  const diff = (a, b) => { let max = 0; let sum = 0; for (let i = 0; i < a.length; i++) { if (i % 4 === 3) continue; const d = Math.abs(a[i] - b[i]); sum += d; if (d > max) max = d; } return {max, mean: sum / (a.length * 0.75)}; };
  const frame = await m.frameFromFile(file);
  const area = m.cropArea(frame, box);
  const original = await createImageBitmap(file, {imageOrientation: 'from-image'});
  const want = read(original, area.w, area.h, area.x, area.y);
  const pre = m.cropCanvas(frame, area);
  const preOut = {w: pre.width, h: pre.height, ...diff(read(pre, pre.width, pre.height), want)};
  const srgb = document.createElement('canvas'); srgb.width = area.w; srgb.height = area.h;
  srgb.getContext('2d').drawImage(original, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);
  // Stored values, as a namer that ignores the color profile would read them.
  const srgbOut = diff(srgb.getContext('2d').getImageData(0, 0, area.w, area.h).data, want);
  const [crop] = await m.cropBoxes(frame, [box]);
  const decoded = await createImageBitmap(crop.blob);
  const at95 = await new Promise(r => pre.toBlob(r, 'image/jpeg', 0.95));
  return {
    space: await m.colorSpaceOf(file), frame: {w: frame.width, h: frame.height}, original: {w: original.width, h: original.height}, area,
    pre: preOut, srgb: srgbOut, crop: {w: decoded.width, h: decoded.height, bytes: crop.blob.size, at95: at95.size, space: await m.colorSpaceOf(crop.blob), ...diff(read(decoded, decoded.width, decoded.height), want)},
  };
};

test("crop fidelity: Chris's Display P3 photo is cropped 1:1 in P3; the canvas matches the original exactly and the JPEG within JPEG tolerance", async ({page}) => {
  const r = await page.evaluate(inPage, {b64: CHRIS, box: {x: 300, y: 450, w: 420, h: 380}, space: 'display-p3'});
  expect(r.space).toBe('display-p3');
  expect(r.pre).toEqual({w: r.area.w, h: r.area.h, max: 0, mean: 0});
  expect(r.srgb.max, 'a default sRGB canvas would have changed the stored colors').toBeGreaterThan(8);
  expect(r.crop).toMatchObject({w: r.area.w, h: r.area.h, space: 'display-p3'});
  expect(r.crop.bytes).toBe(r.crop.at95);
  expect(r.crop.mean).toBeLessThan(2);
  expect(r.crop.max).toBeLessThan(24);
});

test('crop fidelity: an untagged photo is cropped 1:1 in sRGB, exactly before encoding', async ({page}) => {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 900; c.height = 700; const g = c.getContext('2d');
    for (let i = 0; i < 60; i++) { g.fillStyle = `hsl(${i * 37} 70% ${30 + (i % 5) * 10}%)`; g.fillRect((i * 97) % 820, (i * 53) % 640, 80, 60); }
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    const bytes = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s);
  });
  const r = await page.evaluate(inPage, {b64, box: {x: 100, y: 120, w: 300, h: 200}, space: 'srgb'});
  expect(r.space).toBe('srgb');
  expect(r.pre).toEqual({w: r.area.w, h: r.area.h, max: 0, mean: 0});
  expect(r.crop).toMatchObject({w: r.area.w, h: r.area.h});
  expect(r.crop.mean).toBeLessThan(2.5);
});

test('crop fidelity: crops come from the full-size original, not the 4096 px screen copy; only a box over 1024 px is scaled, to 1024', async ({page}) => {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 6000; c.height = 900; const g = c.getContext('2d');
    for (let i = 0; i < 200; i++) { g.fillStyle = `hsl(${i * 41} 65% ${35 + (i % 4) * 10}%)`; g.fillRect((i * 293) % 5900, (i * 71) % 820, 90, 70); }
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    const bytes = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s);
  });
  const small = await page.evaluate(inPage, {b64, box: {x: 1000, y: 100, w: 400, h: 300}, space: 'srgb'});
  expect(small.frame).toEqual({w: 4096, h: 614});
  expect(small.original).toEqual({w: 6000, h: 900});
  expect(Math.max(small.area.w, small.area.h)).toBeGreaterThan(400);
  expect(small.pre).toEqual({w: small.area.w, h: small.area.h, max: 0, mean: 0});
  expect(small.crop).toMatchObject({w: small.area.w, h: small.area.h});
  const big = await page.evaluate(async ({b64}) => {
    const m = await import('/scanner/js/capture.js');
    const file = new File([Uint8Array.from(atob(b64), ch => ch.charCodeAt(0))], 'p.jpg', {type: 'image/jpeg'});
    const frame = await m.frameFromFile(file); const area = m.cropArea(frame, {x: 0, y: 0, w: 2000, h: 500});
    const [crop] = await m.cropBoxes(frame, [{x: 0, y: 0, w: 2000, h: 500}]); const d = await createImageBitmap(crop.blob);
    return {area, w: d.width, h: d.height};
  }, {b64});
  expect(big.area.w).toBeGreaterThan(1024);
  expect(big.w).toBe(1024); expect(big.h).toBe(Math.round(big.area.h * 1024 / big.area.w));
});
