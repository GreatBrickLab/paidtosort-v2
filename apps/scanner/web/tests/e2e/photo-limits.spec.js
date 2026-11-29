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

test("the size check reads real WebP files from this browser's encoder (extended, and the plain lossy form inside it) before decoding", async ({page}) => {
  await page.goto('/scanner/');
  const out = await page.evaluate(async () => {
    const {imageSize} = await import('/scanner/js/shared/photo-size.js');
    const tag = (b, i) => String.fromCharCode(...b.slice(i, i + 4));
    const le32 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
    /** The plain lossy file: RIFF + WEBP + the VP8 chunk found inside the browser's extended file. */
    function plain(b) {
      for (let i = 12; i + 8 <= b.length; i += 8 + le32(b, i + 4) + (le32(b, i + 4) & 1)) {
        if (tag(b, i) !== 'VP8 ') continue;
        const chunk = b.slice(i, i + 8 + le32(b, i + 4)); const f = new Uint8Array(12 + chunk.length);
        f.set([82, 73, 70, 70]); new DataView(f.buffer).setUint32(4, 4 + chunk.length, true); f.set([87, 69, 66, 80], 8); f.set(chunk, 12);
        return f;
      }
      return null;
    }
    const make = async (w, h, alpha) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d'); x.fillStyle = alpha ? 'rgba(200,40,40,0.5)' : '#c82828'; x.fillRect(0, 0, w / 2, h);
      const b = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/webp', 0.8))).arrayBuffer());
      const p = plain(b);
      const bmp = p ? await createImageBitmap(new Blob([p], {type: 'image/webp'})) : null;
      return {kind: tag(b, 12), size: imageSize(b), plain: p && {kind: tag(p, 12), size: imageSize(p), decoded: {w: bmp.width, h: bmp.height}}};
    };
    return [await make(1201, 803, false), await make(640, 481, true)];
  });
  expect(out[0]).toEqual({kind: 'VP8X', size: {w: 1201, h: 803}, plain: {kind: 'VP8 ', size: {w: 1201, h: 803}, decoded: {w: 1201, h: 803}}});
  expect(out[1]).toMatchObject({kind: 'VP8X', size: {w: 640, h: 481}});
});

/** An ISO box: 32-bit size, 4-letter type, body. full = with version and flags. */
const box = (type, ...body) => { const b = Buffer.concat(body); const h = Buffer.alloc(8); h.writeUInt32BE(8 + b.length); h.write(type, 4, 'latin1'); return Buffer.concat([h, b]); };
const full = (type, ...body) => box(type, Buffer.alloc(4), ...body);
const ispe = (w, h) => { const b = Buffer.alloc(8); b.writeUInt32BE(w); b.writeUInt32BE(h, 4); return full('ispe', b); };
/** A HEIC whose meta box comes after a 300 KB mdat, so the first 256 KB don't say its size. */
function lateMetaHeic(...sizes) {
  const ftyp = box('ftyp', Buffer.from('heic\0\0\0\0mif1heic', 'latin1'));
  const meta = full('meta', full('hdlr', Buffer.alloc(20)), box('iprp', box('ipco', ...sizes.map(([w, h]) => ispe(w, h)))));
  return Buffer.concat([ftyp, box('mdat', Buffer.alloc(300 * 1024, 9)), meta]);
}
async function upload(page, file) {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true}); await scanLabel(page, 'a1');
  await page.evaluate(() => { window.decoded = 0; const real = window.createImageBitmap; window.createImageBitmap = (...a) => { window.decoded++; return real(...a); }; });
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(file);
}

test('a HEIC whose size is past the first 256 KB is still read before decoding (a bounded walk to its meta box) and refused when too big', async ({page}) => {
  await upload(page, {name: 'late.heic', mimeType: 'image/heic', buffer: lateMetaHeic([512, 512], [12000, 9000])});
  await expect(page.locator('[data-slot="dock"]')).toContainText('This photo is too big (108 megapixels).');
  await expect(page.locator('[data-slot="box-check"]')).toBeHidden();
  expect(await page.evaluate(() => window.decoded)).toBe(0);
});

test("a HEIC whose size can't be read is refused before decoding, in plain words", async ({page}) => {
  await upload(page, {name: 'nosize.heic', mimeType: 'image/heic', buffer: lateMetaHeic()});
  await expect(page.locator('[data-slot="dock"]')).toContainText("This photo's size can't be read before opening it, so it wasn't opened. Use a JPEG, or take it with the camera here.");
  await expect(page.locator('[data-slot="box-check"]')).toBeHidden();
  expect(await page.evaluate(() => window.decoded)).toBe(0);
});
