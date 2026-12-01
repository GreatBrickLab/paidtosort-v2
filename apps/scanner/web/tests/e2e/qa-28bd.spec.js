// QA 28bd7fb re-test: N4 (no line of the card meta starts with a separator dot, sorter and team views, checked on the
// rendered line boxes), an unsent change surviving sign-out for the same user, and the offline fig message on Part out,
// Hold and This is a minifig. Everything runs on the local test server (in-memory data, reset per test); the sync and
// sign-out routes are stood in for, so nothing reaches a real server. Axe with no rule filters at 390 and 1280.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {tapSizes, sidewaysOverflow} from './checks.js';
import {photo, TWO_PARTS} from './photos.js';

const SIZES = {390: {width: 390, height: 844}, 1280: {width: 1280, height: 800}};
const SHOTS = process.env.SHOTS_DIR;
const sync = page => page.locator('.live-edge [data-slot="sync"]');
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});
const FIGS = {parts: [{x: 60, y: 220, w: 130, h: 140}, {x: 330, y: 220, w: 130, h: 140, color: '#2050b0'}, {x: 600, y: 220, w: 130, h: 140, color: '#208040'}]};
const ONE = {parts: [{x: 300, y: 200, w: 160, h: 160}]};

async function axeAll(page, label) {
  await page.evaluate(() => document.activeElement?.blur());
  const {violations} = await new AxeBuilder({page}).analyze(); // every rule, no tag or rule filter
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), label).toEqual([]);
  expect(await tapSizes(page), `${label} taps`).toEqual([]);
  expect(await sidewaysOverflow(page), `${label} sideways overflow`).toBe(0);
  if (SHOTS) await page.screenshot({path: `${SHOTS}/qa-28bd-${label.replace(/[^\w]+/g, '-')}.png`, fullPage: true});
}
async function shoot(page, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(file);
  await expect(page.locator('[data-action="looks-good"]')).toBeEnabled();
  await page.click('[data-action="looks-good"]');
}
/**
 * The text of each rendered line of an element, from the line boxes of its characters (one Range per character,
 * grouped by their top edge). Whitespace is skipped, so a line's first character is the first one you see on it.
 */
const renderedLines = locator => locator.evaluate(el => {
  const r = document.createRange(); const chars = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) for (let i = 0; i < n.data.length; i++) {
    if (/\s/.test(n.data[i])) continue;
    r.setStart(n, i); r.setEnd(n, i + 1);
    const b = r.getClientRects()[0];
    if (b && b.width) chars.push({ch: n.data[i], top: b.top, left: b.left});
  }
  chars.sort((a, b) => a.top - b.top || a.left - b.left);
  const lines = [];
  for (const c of chars) {
    if (!lines.length || c.top - lines.at(-1).top > 4) lines.push({top: c.top, text: ''});
    lines.at(-1).text += c.ch;
  }
  return lines.map(l => l.text);
});

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

for (const size of [390, 1280]) {
  test(`N4: no rendered line of the card meta starts with a dot, on the sorter and team views @${size}`, async ({page, browser, request}) => {
    await page.setViewportSize(SIZES[size]);
    await signIn(page, 'sorterA');
    const id = await startBatch(page, 'U', {stay: true});
    await scanLabel(page, 'test-01-shelf-a');
    await expect(sync(page)).toHaveText(/^All changes synced/);
    await shoot(page, await photo(page, TWO_PARTS));
    const where = page.locator('.card-next .card-where');
    await expect(where).toContainText('× 1');
    const mine = await renderedLines(where);
    if (size === 390) expect(mine.length, `sorter meta wraps at 390: ${JSON.stringify(mine)}`).toBeGreaterThan(1);
    for (const line of mine) expect(line.startsWith('·'), `sorter line "${line}"`).toBe(false);
    await axeAll(page, `${size} sorter open card`);

    const team = await browser.newContext({baseURL: test.info().project.use.baseURL, viewport: SIZES[size]});
    const tp = await team.newPage(); const terrs = trackErrors(tp);
    await signIn(tp, 'team');
    await tp.goto(`/scanner/batch?id=${id}`); await tp.waitForSelector('body[data-ready="true"]');
    const metas = tp.locator('.card-where');
    await expect(metas.first()).toContainText('× 1');
    let wrapped = 0;
    for (const m of await metas.all()) {
      if (!(await m.isVisible())) continue;
      const lines = await renderedLines(m);
      if (lines.length > 1) wrapped++;
      for (const line of lines) expect(line.startsWith('·'), `team line "${line}"`).toBe(false);
    }
    if (size === 390) expect(wrapped, 'a team meta wraps at 390').toBeGreaterThan(0);
    await axeAll(tp, `${size} team batch`);
    expect(terrs).toEqual([]); await team.close();
  });
}

test('an unsent change survives sign-out and is still there, and then sent, when the same person signs back in', async ({page}) => {
  await signIn(page, 'sorterA');
  const id = await startBatch(page, 'U', {stay: true});
  // The sync route is stood in for: every send is refused, so the label stays queued on this device.
  await page.route('**/api/v1/scanner/batches/*/events', r => (r.request().method() === 'POST'
    ? r.fulfill({status: 503, contentType: 'application/problem+json', body: JSON.stringify({type: 'about:blank', title: 'The scanner is busy', status: 503, code: 'unavailable', request_id: 'req_test'})})
    : r.continue()));
  await scanLabel(page, 'd4');
  await expect(sync(page)).toContainText('1 change waiting');
  await page.route('**/api/v1/auth/sign-out', r => r.fulfill({status: 204}));
  await page.click('.topbar [data-action="sign-out"]');
  await page.waitForURL(u => new URL(u).pathname === '/scanner/sign-in');
  const queued = () => page.evaluate(() => new Promise((resolve, reject) => {
    const o = indexedDB.open('pts-scanner');
    o.onerror = () => reject(o.error);
    o.onsuccess = () => { const q = o.result.transaction('outbox').objectStore('outbox').getAll(); q.onsuccess = () => { resolve(q.result.map(e => ({batch: e.batch_id, user: e.user_id}))); o.result.close(); }; };
  }));
  const kept = await queued();
  expect(kept.length).toBe(1);
  expect(kept[0].batch).toBe(id);

  await page.unroute('**/api/v1/scanner/batches/*/events');
  await signIn(page, 'sorterA');
  await page.goto(`/scanner/batch?id=${id}`); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('.divider[data-drawer="D4"]')).toBeVisible();
  await expect(sync(page)).toHaveText(/^All changes synced/);
  expect(await queued()).toEqual([]);
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('.divider[data-drawer="D4"]')).toBeVisible();
});

test('offline, Part out, Hold and This is a minifig each say they need the server, and nothing changes', async ({page, request}) => {
  const OFF = 'Parting out and holding need the server. Try again when you are back online.';
  const NAME_OFF = 'Naming this as a minifig needs the server. Try again when you are back online.';
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'a1'); await expect(sync(page)).toHaveText(/^All changes synced/);
  await force(request, ['sure']);
  await shoot(page, await photo(page, ONE));
  const part = page.locator('.card-next');
  await expect(part.locator('[data-action="name-as-fig"]')).toHaveText('This is a minifig');
  await page.context().setOffline(true);
  await part.locator('[data-action="name-as-fig"]').click();
  await expect(part.locator('[data-slot="fig-status"]')).toHaveText(NAME_OFF);
  await expect(part.locator('.card-title')).toHaveText('3001 Brick 2 x 4');
  await page.context().setOffline(false);
  await page.click('.card-next [data-action="approve"]');
  await force(request, ['fig', 'fig', 'fig']);
  await shoot(page, await photo(page, FIGS));
  const cards = page.locator('.photo-row .card[data-card]');
  await expect(cards).toHaveCount(4);
  const ids = (await cards.evaluateAll(els => els.map(e => e.dataset.card))).slice(-3);
  const openCard = async cid => { const b = page.locator(`[data-card="${cid}"] [data-action="expand"]`); if (await b.count()) await b.click(); return page.locator(`.card-next[data-card="${cid}"]`); };

  await page.context().setOffline(true);
  const partOut = await openCard(ids[0]);
  await partOut.locator('[data-action="part-out"]').click();
  await expect(partOut.locator('[data-slot="fig-status"]')).toHaveText(OFF);
  const hold = await openCard(ids[1]);
  await hold.locator('[data-action="hold-fig"]').click();
  const unsure = hold.locator('[data-action="hold-unsure"]');
  if (await unsure.count()) await unsure.click();
  await expect(hold.locator('[data-slot="fig-status"]')).toHaveText(OFF);
  await expect(cards).toHaveCount(4);
  await page.context().setOffline(false);

});
