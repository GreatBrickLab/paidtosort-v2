// Slice 3: photo to box check, browser only. Chromium's fake camera plays tests/e2e/photos.js CLIP (three parts on a mat);
// uploads are pictures drawn in the test. Titles are guards in LOCKED.md.
import {test, expect} from '@playwright/test';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo, TWO_PARTS, TOUCHING, CUT_OFF, DARK} from './photos.js';
import {hitTest, duplicateActions, renderedActions, sidewaysOverflow} from './checks.js';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const LISTED = [...readFileSync(new URL('../../ACTIONS.md', import.meta.url), 'utf8').matchAll(/^\| `([\w-]+)` \|/gm)].map(m => m[1]);

const sync = page => page.locator('.live-edge [data-slot="sync"]');
const boxes = page => page.locator('[data-slot="box-check"] .viewer-box');
const count = page => page.locator('[data-slot="box-count"]');
const boxStyle = (page, n) => page.locator(`.viewer-box[data-box="${n}"]`).evaluate(el => ({left: parseFloat(el.style.left), top: parseFloat(el.style.top), width: parseFloat(el.style.width), height: parseFloat(el.style.height)}));
/** Every request the page makes from now on: method, url, content type and body size. */
function network(page) {
  const seen = [];
  page.on('request', r => seen.push({method: r.method(), url: r.url(), type: r.headers()['content-type'] ?? '', body: r.postData() ?? '', bytes: r.postDataBuffer()?.length ?? 0}));
  return seen;
}
async function upload(page, picture) {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(await photo(page, picture));
}
async function ready(page, drawer = 'a1') {
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  if (drawer) { await scanLabel(page, drawer); await expect(page.locator('.divider-current')).toBeVisible(); await expect(sync(page)).toHaveText(/^All changes synced/); }
  return id;
}
let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('camera: take a photo, see numbered boxes and a count, Looks good records the photo with counts only; crops go only to the card route', async ({page, browser}) => {
  const id = await ready(page);
  const workers = []; page.on('worker', w => workers.push(new URL(w.url()).pathname));
  await page.click('[data-action="start-camera"]');
  await expect(page.locator('.viewer-live')).toBeVisible();
  await expect.poll(() => page.locator('.viewer-video').evaluate(v => v.readyState >= 2 && v.videoWidth)).toBe(640);
  await expect(page.locator('.viewer-guide')).toBeVisible();
  const sent = network(page);
  await page.click('[data-action="shutter"]');
  await expect(boxes(page)).toHaveCount(3);
  expect(workers).toEqual(['/scanner/js/finder-worker.js']);
  await expect(boxes(page).locator('.viewer-num')).toHaveText(['1', '2', '3']);
  await expect(count(page)).toHaveText('3 boxes. Fix any box, then tap Looks good.');
  await expect(page.locator('[data-action="retake"]')).toBeVisible();
  await page.click('[data-action="looks-good"]');
  await expect(page.locator('[data-slot="dock"] [role="status"]').filter({hasText: 'Photo 1 in drawer A1'})).toHaveText(/3 boxes kept\. Each part's card shows up in the list as it is named\.$/);
  await expect(page.locator('.photo-row')).toHaveText(/Photo 1 · 3 boxes/);
  await expect(page.locator('.photo-row .card')).toHaveCount(3);
  await expect(page.locator('.photo-row .card canvas')).toHaveCount(3);
  await expect(page.locator('.viewer-live')).toBeVisible();
  await expect(sync(page)).toHaveText(/^All changes synced/);
  const cardRoute = `/api/v1/scanner/batch/${id}/card/`;
  const posts = sent.filter(r => r.method !== 'GET');
  expect(posts.map(r => new URL(r.url).pathname)).toEqual([`/api/v1/scanner/batch/${id}/event/`, cardRoute, cardRoute, cardRoute]);
  for (const r of posts.slice(1)) { expect(r.type).toMatch(/^multipart\/form-data/); expect(r.bytes).toBeLessThan(300 * 1024 + 2048); }
  const [ev] = JSON.parse(posts[0].body).events;
  expect(ev).toMatchObject({type: 'scanner:photoTaken', payload: {boxes: 3, drawerCode: 'A1'}}); // the public event form
  expect(Object.keys(ev.payload).sort()).toEqual(['boxes', 'drawerCode', 'photoId']);
  expect(ev.payload.photoId).toMatch(/^pho_[A-Za-z0-9]{16}$/);
  for (const r of sent.filter(x => new URL(x.url).pathname !== cardRoute || x.method === 'GET')) { expect(r.type, r.url).not.toMatch(/image|multipart|octet/); expect(r.bytes, r.url).toBeLessThan(2048); expect(r.body, r.url).not.toMatch(/data:|base64|\/9j\//); }
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('.photo-row')).toHaveText(/Photo 1 · 3 boxes/);
  await expect(page.locator('.photo-row .card')).toHaveCount(3);
  await expect(page.locator('.photo-row canvas')).toHaveCount(0);
  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const two = await ctx.newPage(); await signIn(two, 'sorterA');
  await two.goto(`/scanner/batch?id=${id}`); await two.waitForSelector('body[data-ready="true"]');
  await expect(two.locator('.divider[data-drawer="A1"] .photo-row')).toHaveText(/Photo 1 · 3 boxes/);
  await ctx.close();
  await page.click('[data-action="start-camera"]'); await page.click('[data-action="stop-camera"]');
  await expect(page.locator('.viewer-live')).toBeHidden();
  await expect(page.locator('[data-action="start-camera"]')).toBeVisible();
});

test('box check: delete with Undo, drag on empty photo draws a box, drag moves and resizes, keys N, arrows and Delete; renumbered in reading order', async ({page}) => {
  await ready(page);
  await upload(page, TWO_PARTS);
  await expect(boxes(page)).toHaveCount(2);
  await boxes(page).nth(0).click();
  await expect(boxes(page).nth(0)).toHaveAttribute('aria-pressed', 'true');
  await page.click('[data-action="delete-box"]');
  await expect(count(page)).toHaveText('1 box. Fix any box, then tap Looks good.');
  await expect(page.locator('[data-slot="dock"]')).toContainText('Box 1 deleted.');
  await page.click('[data-action="undo-box"]');
  await expect(boxes(page)).toHaveCount(2);
  const r = await page.locator('[data-slot="box-photo"]').boundingBox();
  const to = (fx, fy) => [r.x + fx * r.width, r.y + fy * r.height];
  await page.mouse.move(...to(0.05, 0.05)); await page.mouse.down(); await page.mouse.move(...to(0.15, 0.12), {steps: 4}); await page.mouse.up();
  await expect(boxes(page)).toHaveCount(3);
  const drawn = await boxStyle(page, 3);
  expect(drawn.left).toBeCloseTo(5, 0); expect(drawn.width).toBeCloseTo(10, 0);
  const before = await boxStyle(page, 2);
  const b2 = await page.locator('.viewer-box[data-box="2"]').boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2); await page.mouse.down();
  await page.mouse.move(b2.x + b2.width / 2 - 0.1 * r.width, b2.y + b2.height / 2, {steps: 4}); await page.mouse.up();
  expect((await boxStyle(page, 2)).left).toBeCloseTo(before.left - 10, 0);
  const handle = await page.locator('.viewer-box[data-box="2"] .viewer-handle').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 0.05 * r.width, handle.y + handle.height / 2, {steps: 4}); await page.mouse.up();
  expect((await boxStyle(page, 2)).width).toBeCloseTo(before.width + 5, 0);
  await page.locator('[data-slot="box-photo"]').focus();
  await page.keyboard.press('n');
  await expect(boxes(page)).toHaveCount(4);
  await expect(page.locator('.viewer-box[data-box="4"]')).toBeFocused();
  const added = await boxStyle(page, 4);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowDown');
  const moved = await boxStyle(page, 4);
  expect(moved.left).toBeCloseTo(added.left + 1, 1); expect(moved.height).toBeCloseTo(added.height + 1, 1);
  await page.keyboard.press('Delete');
  await expect(boxes(page)).toHaveCount(3);
  await page.click('[data-action="looks-good"]');
  await expect(page.locator('.photo-row')).toHaveText(/Photo 1 · 3 boxes/);
  await expect(page.locator('.photo-row .mats .mat-label')).toHaveText(['Box 1 · Not a part?']);
  await expect(page.locator('.photo-row .mats .mat')).toHaveAttribute('data-empty', 'true');
  await expect(page.locator('.photo-row .card')).toHaveCount(2);
  await expect.poll(async () => (await (await page.request.get('/__test/recognizer')).json()).seen.length).toBe(2);
});

test('crops: 8% padding, at most 1024 px on the long side and 300 KB, even from a noisy 12 MP frame', async ({page}) => {
  await ready(page, null);
  const out = await page.evaluate(async () => {
    const {cropBoxes} = await import('/scanner/js/capture.js');
    const f = document.createElement('canvas'); f.width = 4000; f.height = 3000;
    const g = f.getContext('2d'); const img = g.createImageData(4000, 3000);
    for (let i = 0; i < img.data.length; i++) img.data[i] = (i % 4 === 3) ? 255 : (Math.random() * 256) | 0;
    g.putImageData(img, 0, 0);
    const crops = await cropBoxes(f, [{x: 0, y: 0, w: 4000, h: 3000}, {x: 1000, y: 1000, w: 100, h: 50}]);
    return Promise.all(crops.map(async c => { const b = await createImageBitmap(c.blob); return {bytes: c.blob.size, type: c.blob.type, w: b.width, h: b.height}; }));
  });
  expect(out[0].type).toBe('image/jpeg');
  expect(out[0].bytes).toBeLessThanOrEqual(300 * 1024);
  expect(Math.max(out[0].w, out[0].h)).toBeLessThanOrEqual(1024);
  expect(out[1]).toMatchObject({w: 116, h: 58, type: 'image/jpeg'});
});

test('Retake discards the frame: nothing kept, nothing sent', async ({page}) => {
  await ready(page);
  const sent = network(page);
  await upload(page, TWO_PARTS);
  await expect(boxes(page)).toHaveCount(2);
  await page.click('[data-action="retake"]');
  await expect(page.locator('[data-slot="box-check"]')).toBeHidden();
  await expect(page.locator('[data-slot="box-check"] canvas')).toHaveCount(0);
  await expect(page.locator('[data-slot="dock"]')).toContainText('Photo thrown away. Nothing was kept.');
  await expect(page.locator('.photo-row')).toHaveCount(0);
  expect(sent.filter(r => r.method !== 'GET')).toEqual([]);
});

test('a dark or blurry photo gets a warning with tips; Retake or Use anyway', async ({page}) => {
  await ready(page);
  await upload(page, DARK);
  await expect(page.locator('[data-slot="dock"]')).toContainText('This photo looks dark or blurry. Add light, hold still, and use a plain light mat.');
  await expect(boxes(page)).toHaveCount(0);
  await page.click('[data-action="use-anyway"]');
  await expect(page.locator('[data-slot="box-check"]')).toBeVisible();
  await page.click('[data-action="retake"]');
  await upload(page, DARK);
  await page.click('[data-action="retake"]');
  await expect(page.locator('[data-slot="box-check"]')).toBeHidden();
});

test('"Two parts in one box?" when the finder proposes a split (two flush parts of different colors); nothing is split', async ({page}) => {
  await ready(page);
  await upload(page, TOUCHING);
  await expect(boxes(page)).toHaveCount(3);
  await expect(page.locator('[data-slot="dock"]')).toContainText('Two parts in one box? Spread them out and retake. (Box 3)');
});

test('a part cut off by the photo edge gets no box and a plain "move it in from the edge" line', async ({page}) => {
  await ready(page);
  await upload(page, CUT_OFF);
  await expect(boxes(page)).toHaveCount(1);
  await expect(page.locator('[data-slot="dock"]')).toContainText('A part is cut off at the edge of the photo. Move it in from the edge and retake.');
  await page.click('[data-action="retake"]');
  await expect(page.locator('[data-slot="dock"]')).not.toContainText('cut off at the edge');
});

test("Chris's real mat photo (4 parts, one clear) gets exactly 4 boxes, none flagged as two parts or cut off", async ({page}) => {
  await ready(page);
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(fileURLToPath(new URL('../fixtures/chris-mat-4parts-20261128.jpg', import.meta.url)));
  await expect(boxes(page)).toHaveCount(4);
  await expect(count(page)).toContainText('4');
  await expect(page.locator('[data-slot="dock"]')).not.toContainText('Two parts in one box?');
  await expect(page.locator('[data-slot="dock"]')).not.toContainText('cut off at the edge');
  if (process.env.SHOTS_DIR) await page.locator('[data-slot="box-photo"]').screenshot({path: `${process.env.SHOTS_DIR}/finder-chris-sample-4-boxes.png`});
});

// Slice 4d.1 (preview retest of e051a4fc): Chris's photo cut so that a part is sliced by the photo edge. The preview's own
// edge-test shots couldn't be copied here, so these are the same cuts made from the repo's copy of Chris's photo (1500 px wide):
// x = 164 is x = 440 on the full-size photo, slicing only the clear panel; y = 170 slices only the mask.
for (const [file, what] of [['edge-test-panel-cut-left.jpg', 'the clear panel cut by the left edge'], ['edge-test-mask-cut-top.jpg', 'the mask cut by the top edge']]) {
  test(`${what}: the 3 whole parts get boxes, exactly 1 part is cut off, no box on the empty bright mat`, async ({page}) => {
    await ready(page);
    const chooser = page.waitForEvent('filechooser');
    await page.click('[data-action="upload"]');
    await (await chooser).setFiles(fileURLToPath(new URL(`../fixtures/${file}`, import.meta.url)));
    await expect(boxes(page)).toHaveCount(3);
    await expect(page.locator('[data-slot="dock"]')).toContainText('A part is cut off at the edge of the photo. Move it in from the edge and retake.');
    await expect(page.locator('[data-slot="dock"]')).not.toContainText('parts are cut off');
    await expect(page.locator('[data-slot="dock"]')).not.toContainText('Two parts in one box?');
  });
}

test('photos wait for a drawer label, and pause while offline', async ({page, context}) => {
  await ready(page, null);
  await expect(page.locator('[data-action="upload"]')).toBeDisabled();
  await expect(page.locator('[data-slot="dock"]')).toContainText('Scan the drawer label first. Every photo goes into that drawer.');
  await scanLabel(page, 'b1');
  await expect(page.locator('[data-action="upload"]')).toBeEnabled();
  await page.click('[data-action="start-camera"]');
  await expect(page.locator('[data-action="shutter"]')).toBeEnabled();
  await context.setOffline(true);
  await expect(page.locator('[data-action="shutter"]')).toBeDisabled();
  await expect(page.locator('[data-slot="dock"]')).toContainText('Offline: taking photos is paused.');
  await context.setOffline(false);
  await expect(page.locator('[data-action="shutter"]')).toBeEnabled();
});

for (const [w, h] of [[390, 844], [1280, 800]]) {
  test(`T6/T7/T8 camera dock and box check: nothing covers a control, no sideways scroll, every action unique and listed @${w}`, async ({page}) => {
    await page.setViewportSize({width: w, height: h});
    await ready(page);
    const check = async label => {
      expect(await hitTest(page), label).toEqual([]);
      expect(await sidewaysOverflow(page), label).toBeLessThanOrEqual(0);
      expect(await duplicateActions(page), label).toEqual([]);
      expect((await renderedActions(page)).filter(a => !LISTED.includes(a)), label).toEqual([]);
    };
    await check('ready');
    await page.click('[data-action="start-camera"]'); await expect(page.locator('.viewer-live')).toBeVisible(); await check('camera on');
    await page.click('[data-action="shutter"]'); await expect(boxes(page)).toHaveCount(3);
    await boxes(page).nth(1).click(); await check('box check');
    await page.click('[data-action="delete-box"]'); await check('box deleted');
    await page.click('[data-action="looks-good"]'); await expect(page.locator('.photo-row')).toHaveCount(1); await check('photo kept');
    await page.click('[data-action="stop-camera"]');
    await upload(page, DARK); await check('dark photo');
  });
}
