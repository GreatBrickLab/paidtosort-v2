// Slice 4d (A&S follow-ups): a photo too big to decode safely is refused with a plain message, before it is decoded; when the
// browser can't give a canvas (out of memory) the photo is refused too, and the full-size decoded photo is closed, not leaked.
import {test, expect} from '@playwright/test';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';

/** Just a PNG header that says width x height; the finder never gets as far as decoding it. */
function pngHeader(width, height) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
  b[24] = 8; b[25] = 6;
  return b;
}

let errs;
test.beforeEach(async ({request, page}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('a photo over 100 megapixels is refused with a plain message, before it is decoded', async ({page}) => {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true}); await scanLabel(page, 'a1');
  await page.evaluate(() => { window.decoded = 0; const real = window.createImageBitmap; window.createImageBitmap = (...a) => { window.decoded++; return real(...a); }; });
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles({name: 'huge.png', mimeType: 'image/png', buffer: pngHeader(12000, 9000)});
  await expect(page.locator('[data-slot="dock"]')).toContainText('This photo is too big (108 megapixels). Use one under 100 megapixels, or take it with the camera here.');
  await expect(page.locator('[data-slot="box-check"]')).toBeHidden();
  expect(await page.evaluate(() => window.decoded)).toBe(0);
});

test('no canvas memory: the photo is refused with a plain message and the full-size decoded photo is closed', async ({page}) => {
  await page.goto('/scanner/');
  const out = await page.evaluate(async () => {
    const m = await import('/scanner/js/capture.js');
    const c = document.createElement('canvas'); c.width = 64; c.height = 48;
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    let closed = 0; const close = ImageBitmap.prototype.close;
    ImageBitmap.prototype.close = function () { closed++; return close.call(this); };
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = () => null;
    try { await m.frameFromFile(new File([blob], 'p.png', {type: 'image/png'})); return {threw: false}; }
    catch (e) { return {threw: true, plain: e instanceof m.PhotoError, message: e.message, closed}; }
    finally { HTMLCanvasElement.prototype.getContext = getContext; ImageBitmap.prototype.close = close; }
  });
  expect(out).toEqual({threw: true, plain: true, message: 'This device ran out of memory for the photo. Close other tabs or apps and try again.', closed: 1});
});
