// A&S, slice 3: on a shared device one sorter's unsent changes never go out under the next person's session.
// One browser context = one device (one IndexedDB, one cookie jar). Titles are guards in LOCKED.md.
import {test, expect} from '@playwright/test';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';

const EVENTS = '**/api/v1/scanner/batches/*/events';
const sync = page => page.locator('.live-edge [data-slot="sync"]');
const hold503 = r => (r.request().method() === 'POST'
  ? r.fulfill({status: 503, contentType: 'application/problem+json', body: JSON.stringify({type: 'about:blank', title: 'The scanner is busy', status: 503, code: 'unavailable', request_id: 'req_test'})})
  : r.continue());
/** Reads this device's IndexedDB the way an auditor would (test code only; the site reads it only in batch-log.js). */
const stores = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('pts-scanner');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction(['outbox', 'quarantine']); const out = {};
    tx.objectStore('outbox').getAll().onsuccess = e => { out.outbox = e.target.result.map(r => [r.user_id, r.payload.code]); };
    tx.objectStore('quarantine').getAll().onsuccess = e => { out.quarantine = e.target.result.map(r => [r.user_id, r.payload.code]); };
    tx.oncomplete = () => { open.result.close(); resolve(out); };
  };
}));
let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test("shared device: the next sorter's session never sends the last sorter's changes; they are held, then sent when the owner is back", async ({page}) => {
  await signIn(page, 'sorterA');
  const samBatch = await startBatch(page, 'U', {stay: true});
  await page.route(EVENTS, hold503);
  await scanLabel(page, 's1');
  await expect(sync(page)).toHaveText(/^Not sent: .+ · 1 change waiting$/);
  expect(await stores(page)).toEqual({outbox: [['usr_sam_test', 's1']], quarantine: []}); // the code as typed (drawer-code widening)
  await page.unroute(EVENTS);

  const sent = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/events')) sent.push(r.postData()); });
  await signIn(page, 'sorterB');
  await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'p1');
  await expect.poll(() => stores(page)).toEqual({outbox: [], quarantine: [['usr_sam_test', 's1']]});
  await expect(sync(page)).toHaveText(/^All changes synced/);
  expect(sent.join('\n')).toContain('"code":"p1"');
  expect(sent.join('\n')).not.toContain('"code":"s1"');

  await signIn(page, 'sorterA');
  await page.goto(`/scanner/batch?id=${samBatch}`); await page.waitForSelector('body[data-ready="true"]');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await expect(page.locator('.divider[data-drawer="S1"]')).toBeVisible();
  await expect.poll(() => stores(page)).toEqual({outbox: [], quarantine: []});
  await page.reload(); await page.waitForSelector('body[data-ready="true"]');
  await expect(page.locator('.divider[data-drawer="S1"]')).toBeVisible();
});

test('shared device: rows saved before user tagging (outbox version 1) are moved to quarantine on upgrade, never sent', async ({page}) => {
  await signIn(page, 'sorterA');
  await page.evaluate(() => new Promise((resolve, reject) => {
    const gone = indexedDB.deleteDatabase('pts-scanner');
    gone.onerror = () => reject(gone.error);
    gone.onsuccess = () => {
      const open = indexedDB.open('pts-scanner', 1);
      open.onupgradeneeded = () => { open.result.createObjectStore('outbox', {keyPath: 'client_event_id'}).createIndex('batch_id', 'batch_id'); open.result.createObjectStore('meta'); };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('outbox', 'readwrite');
        tx.objectStore('outbox').put({client_event_id: 'ce-old-1', batch_id: 'bat_old', device_id: 'dev-old', type: 'drawer.opened', payload: {code: 'old1'}, n: 0});
        tx.oncomplete = () => { open.result.close(); resolve(); };
      };
    };
  }));
  const sent = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/events')) sent.push(r.postData()); });
  await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'n1');
  await expect(page.locator('.divider[data-drawer="N1"]')).toBeVisible();
  await expect.poll(() => stores(page)).toEqual({outbox: [], quarantine: [['', 'old1']]});
  await expect(sync(page)).toHaveText(/^All changes synced/);
  expect(sent.join('\n')).not.toContain('old1');
});

test('shared device: a tab left open stops sending when someone else signs in, and keeps the changes', async ({page, context}) => {
  await signIn(page, 'sorterA');
  await startBatch(page, 'U', {stay: true});
  await page.route(EVENTS, hold503);
  await scanLabel(page, 't1');
  await expect(sync(page)).toHaveText(/^Not sent: .+ · 1 change waiting$/);
  const other = await context.newPage(); await signIn(other, 'sorterB'); await other.close();
  await page.unroute(EVENTS);
  const sent = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/events')) sent.push(r.postData()); });
  await page.click('[data-action="retry-sync"]');
  await expect(sync(page)).toHaveText(/^Signed in as .+ now · 1 change waiting, kept on this device for the sorter who made them$/);
  await expect(page.locator('.live-edge [data-action="sign-in"]')).toBeVisible();
  expect(sent).toEqual([]);
  expect(await stores(page)).toEqual({outbox: [['usr_sam_test', 't1']], quarantine: []});
});
