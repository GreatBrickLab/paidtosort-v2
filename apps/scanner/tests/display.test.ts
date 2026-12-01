// Card-data v2 step 5 (BRIEF-card-data-v2-20261130 §5 and §10 step 5): `display` on cards and batches, made by the server in the
// store's time zone and locale. Raw UTC fields are unchanged.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type H, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';
import { batchDisplay, cardDisplay, drawerLabel, localTimestamp, photoLabel, timeText } from '../src/scanner/display';
// @ts-expect-error plain browser module, no types
import { where } from '../../../public/scanner/js/ui/card.js';

const CHI = { time_zone: 'America/Chicago', locale: 'en-US' };
const NOW = new Date('2026-11-30T20:00:00Z');
const CHI_NOW = { ...CHI, now: NOW };

describe('formatting in America/Chicago', () => {
  test('across the DST change (2026-11-01): same wall clock, different offsets', () => {
    expect(timeText('2026-11-01T06:30:00Z', CHI)).toBe('Nov 1, 1:30 AM'); // CDT
    expect(localTimestamp('2026-11-01T06:30:00Z', CHI.time_zone)).toBe('2026-11-01T01:30:00-05:00');
    expect(timeText('2026-11-01T07:30:00Z', CHI)).toBe('Nov 1, 1:30 AM'); // CST, after the change at 07:00Z
    expect(localTimestamp('2026-11-01T07:30:00Z', CHI.time_zone)).toBe('2026-11-01T01:30:00-06:00');
    expect(timeText('2026-11-01T08:30:00Z', CHI)).toBe('Nov 1, 2:30 AM');
    expect(localTimestamp('2026-11-01T08:30:00Z', CHI.time_zone)).toBe('2026-11-01T02:30:00-06:00');
    // Spring forward (2026-03-08 08:00Z): 07:59Z is 1:59 CST, 08:00Z is 3:00 CDT.
    expect(localTimestamp('2026-03-08T07:59:00Z', CHI.time_zone)).toBe('2026-03-08T01:59:00-06:00');
    expect(localTimestamp('2026-03-08T08:00:00Z', CHI.time_zone)).toBe('2026-03-08T03:00:00-05:00');
  });
  test('brief examples, midnight, noon, the date line in UTC, and milliseconds', () => {
    expect(timeText('2026-11-30T12:41:00Z', CHI)).toBe('Nov 30, 6:41 AM');
    expect(localTimestamp('2026-11-30T12:41:00Z', CHI.time_zone)).toBe('2026-11-30T06:41:00-06:00');
    expect(timeText('2026-11-30T12:12:00Z', CHI, true)).toBe('Mon Nov 30, 6:12 AM');
    expect(timeText('2026-12-01T06:00:00Z', CHI)).toBe('Dec 1, 12:00 AM');
    expect(timeText('2026-11-30T18:05:00Z', CHI)).toBe('Nov 30, 12:05 PM');
    expect(timeText('2026-12-01T03:00:00Z', CHI, true)).toBe('Mon Nov 30, 9:00 PM'); // already Dec 1 in UTC
    expect(localTimestamp('2026-11-30T12:41:07.999Z', CHI.time_zone)).toBe('2026-11-30T06:41:07-06:00');
  });
  test('every created_at_local names the same instant as created_at', () => {
    for (let t = Date.parse('2026-01-01T00:00:00Z'); t < Date.parse('2027-01-01T00:00:00Z'); t += 7 * 3600 * 1000 + 13 * 60 * 1000) {
      const iso = new Date(t).toISOString();
      expect(Date.parse(localTimestamp(iso, CHI.time_zone))).toBe(Math.floor(t / 1000) * 1000);
    }
  });
  test('another store zone and locale uses Intl with plain spaces', () => {
    const z = { time_zone: 'Europe/Berlin', locale: 'de-DE' };
    expect(localTimestamp('2026-11-30T12:41:00Z', z.time_zone)).toBe('2026-11-30T13:41:00+01:00');
    const t = timeText('2026-11-30T12:41:00Z', z);
    expect(t).toMatch(/13:41/); expect(t).not.toMatch(/[\u202f\u00a0]/);
    expect(localTimestamp('2026-11-30T12:41:00Z', 'Asia/Kolkata')).toBe('2026-11-30T18:11:00+05:30');
  });
  test('the year is added only when the local year differs from now\'s local year in the store zone (display addendum)', () => {
    expect(timeText('2025-11-30T12:41:00Z', CHI, false, NOW)).toBe('Nov 30, 2025, 6:41 AM');
    expect(timeText('2025-11-30T12:12:00Z', CHI, true, NOW)).toBe('Sun Nov 30, 2025, 6:12 AM');
    expect(timeText('2026-11-30T12:41:00Z', CHI, false, NOW)).toBe('Nov 30, 6:41 AM');
    // Local years, not UTC years: 2026-01-01T03:00Z is Dec 31, 2025 in Chicago.
    expect(timeText('2026-01-01T03:00:00Z', CHI, false, NOW)).toBe('Dec 31, 2025, 9:00 PM');
    // ...and a "now" of 2027-01-01T03:00Z is still 2026 in Chicago, so a 2026 time has no year.
    expect(timeText('2026-02-01T12:00:00Z', CHI, false, new Date('2027-01-01T03:00:00Z'))).toBe('Feb 1, 6:00 AM');
    expect(timeText('2026-02-01T12:00:00Z', CHI, false, new Date('2027-01-01T06:00:00Z'))).toBe('Feb 1, 2026, 6:00 AM');
    // A time in the future year too (clock skew between devices).
    expect(timeText('2027-01-02T12:00:00Z', CHI, false, NOW)).toBe('Jan 2, 2027, 6:00 AM');
    // Without now (formatting helpers only), no year.
    expect(timeText('2025-11-30T12:41:00Z', CHI)).toBe('Nov 30, 6:41 AM');
    const old = { name: 'Old', created_at: '2025-11-30T12:12:00Z', finished_at: '2025-12-01T13:00:00Z', processed_at: '2026-01-02T15:00:00Z' };
    expect(batchDisplay(old, CHI_NOW)).toEqual({ name: 'Old', created_at_text: 'Sun Nov 30, 2025, 6:12 AM', finished_at_text: 'Mon Dec 1, 2025, 7:00 AM',
      processed_at_text: 'Fri Jan 2, 9:00 AM', time_zone: 'America/Chicago' });
    expect(cardDisplay({ created_at: '2025-11-30T12:41:00Z', drawer_code: 'A1', photo_number: 1, box: 4 }, CHI_NOW).created_at_text).toBe('Nov 30, 2025, 6:41 AM');
    const de = timeText('2025-11-30T12:41:00Z', { time_zone: 'Europe/Berlin', locale: 'de-DE' }, false, NOW);
    expect(de).toMatch(/2025/); expect(de).not.toMatch(/[\u202f\u00a0]/);
  });
  test('labels and their null cases', () => {
    expect(drawerLabel('TEST-A1')).toBe('Drawer TEST-A1');
    expect(drawerLabel(null)).toBeNull(); expect(drawerLabel('')).toBeNull();
    // QA e69e8c50 #2: the typed spelling, not the folded key; trimmed with spaces collapsed; the key when nothing was stored.
    expect(drawerLabel('TEST-A1', 'test-a1')).toBe('Drawer test-a1');
    expect(drawerLabel('SHELF 3', '  Shelf\n 3 ')).toBe('Drawer Shelf 3');
    expect(drawerLabel('TEST-A1', null)).toBe('Drawer TEST-A1'); expect(drawerLabel(null, 'x')).toBeNull();
    expect(photoLabel(1, 4)).toBe('Photo 1 · Box 4'); // the same text the card line shows (QA e69e8c50 #3)
    expect(photoLabel(2, null)).toBe('Photo 2');
    expect(photoLabel(null, 4)).toBeNull(); expect(photoLabel(null, null)).toBeNull();
    expect(cardDisplay({ created_at: '2026-11-30T12:41:00Z', drawer_code: null, photo_number: null, box: null }, CHI_NOW))
      .toEqual({ drawer_label: null, photo_label: null, created_at_text: 'Nov 30, 6:41 AM', created_at_local: '2026-11-30T06:41:00-06:00', time_zone: 'America/Chicago' });
    expect(batchDisplay({ name: 'Sam 11-30-26', created_at: '2026-11-30T12:12:00Z', finished_at: null, processed_at: null }, CHI_NOW))
      .toEqual({ name: 'Sam 11-30-26', created_at_text: 'Mon Nov 30, 6:12 AM', finished_at_text: null, processed_at_text: null, time_zone: 'America/Chicago' });
  });
});

describe('display on API answers', () => {
  let h: H; let batchId: string; let cardId: string;
  beforeAll(async () => {
    h = await setup();
    const { batch } = await batchWithDrawer(h, 'sorterA');
    batchId = batch.id;
    const c = await addCard(h, batchId, 'part=3001,score=0.9');
    expect(c.status, c.text).toBe(201);
    cardId = c.json.id;
  });
  afterAll(async () => { await h.close(); });

  test('card: display matches the raw fields, which are unchanged (UTC Z)', async () => {
    const r = conforms(await h.call('sorterA', 'GET', `/scanner/cards/${cardId}`), 'GET', '/scanner/cards/{card_id}');
    const c = r.json;
    expect(c.created_at).toMatch(/Z$/);
    expect(c.display.time_zone).toBe('America/Chicago');
    // The harness opens the drawer as `test-a1`: the key is TEST-A1, the label keeps the typed spelling (QA e69e8c50 #2).
    expect(c.drawer_code).toBe('TEST-A1');
    expect(c.display.drawer_label).toBe('Drawer test-a1');
    expect(c.display.photo_label).toBe(photoLabel(c.photo_number, c.box));
    expect(c.display.created_at_text).toBe(timeText(c.created_at, CHI));
    expect(Date.parse(c.display.created_at_local)).toBe(Math.floor(Date.parse(c.created_at) / 1000) * 1000);
    // QA e69e8c50 #3: the label is the card line's own text ("Photo 1 · Box 4", capital B), and the screen shows the API labels.
    if (c.box != null) expect(c.display.photo_label).toBe(`Photo ${c.photo_number} · Box ${c.box}`);
    // The screen reads the public card (camelCase, platform job P): the same labels through the edge.
    const pub = (await h.callPublic('sorterA', 'GET', `/scanner/card/${cardId}/`)).json;
    expect(pub.display).toMatchObject({ photoLabel: c.display.photo_label, drawerLabel: c.display.drawer_label });
    expect(where(pub)).toBe([c.display.photo_label, c.display.drawer_label].filter(Boolean).join(' · '));
    expect(where({ photoNumber: 2, box: 3, drawerCode: 'TEST-A1' })).toBe(`${photoLabel(2, 3)} · ${drawerLabel('TEST-A1')}`); // no display: same text
    const list = conforms(await h.call('team', 'GET', `/scanner/batches/${batchId}/cards`), 'GET', '/scanner/batches/{batch_id}/cards');
    expect(list.json.data[0].display).toEqual(c.display);
  });
  test('batch: display on get, list and expand; finished_at_text appears after finish', async () => {
    const b = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batchId}?expand[]=cards`), 'GET', '/scanner/batches/{batch_id}');
    expect(b.json.created_at).toMatch(/Z$/);
    expect(b.json.display).toEqual({ name: b.json.name, created_at_text: timeText(b.json.created_at, CHI, true), finished_at_text: null, processed_at_text: null, time_zone: 'America/Chicago' });
    expect(b.json.cards[0].display.time_zone).toBe('America/Chicago');
    const l = conforms(await h.call('sorterA', 'GET', '/scanner/batches'), 'GET', '/scanner/batches');
    expect(l.json.data.find((x: any) => x.id === batchId).display.name).toBe(b.json.name);
    const d = await h.call('sorterA', 'POST', `/scanner/cards/${cardId}/decision`, { body: { state: 'approved' } });
    expect(d.status, d.text).toBe(200);
    const f = await h.call('sorterA', 'POST', `/scanner/batches/${batchId}/finish`);
    expect(f.status, f.text).toBe(200);
    const fb = f.json.batch ?? f.json;
    expect(fb.display.finished_at_text).toBe(timeText(fb.finished_at, CHI, true));
  });
});

describe('A&S L1 (#59): each card\'s drawer_label comes from its own drawer', () => {
  let h: H;
  beforeAll(async () => { h = await setup(); });
  afterAll(async () => { await h.close(); });
  test('two drawers spelled differently in one batch, one card in each', async () => {
    const { batch } = await batchWithDrawer(h, 'sorterA'); // drawer typed `test-a1`
    const a = await addCard(h, batch.id, 'part=3001,score=0.9');
    expect(a.status, a.text).toBe(201);
    const d2 = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/drawers`, { body: { code: '  Shelf\n  B2 ' } });
    expect(d2.status, d2.text).toBe(201);
    const ph = await h.call('sorterA', 'POST', `/scanner/batches/${batch.id}/photos`, { body: { boxes: 2 } });
    expect(ph.status, ph.text).toBe(201);
    const b = await addCard(h, batch.id, 'part=3001,score=0.9');
    expect(b.status, b.text).toBe(201);
    const list = conforms(await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}/cards`), 'GET', '/scanner/batches/{batch_id}/cards');
    const byId = new Map(list.json.data.map((c: any) => [c.id, c]));
    const ca: any = byId.get(a.json.id); const cb: any = byId.get(b.json.id);
    expect([ca.drawer_code, cb.drawer_code]).toEqual(['TEST-A1', 'SHELF B2']);
    expect(ca.display.drawer_label).toBe('Drawer test-a1');
    expect(cb.display.drawer_label).toBe('Drawer Shelf B2'); // its own first spelling, trimmed, spaces collapsed
    // A card read on its own gives the same label (no cross-talk from the current drawer).
    expect((await h.call('sorterA', 'GET', `/scanner/cards/${a.json.id}`)).json.display.drawer_label).toBe('Drawer test-a1');
  });
});

describe('the year uses the request clock (deps.now)', () => {
  let h: H; let clock = new Date('2025-11-30T12:41:00Z');
  beforeAll(async () => { h = await setup({ now: () => clock }); });
  afterAll(async () => { await h.close(); });
  test('a card and batch made in 2025 show 2025 once the clock is in 2026', async () => {
    const { batch } = await batchWithDrawer(h, 'sorterA');
    const c = await addCard(h, batch.id, 'part=3001,score=0.9');
    expect(c.status, c.text).toBe(201);
    expect(c.json.display.created_at_text).not.toMatch(/2025/);
    clock = new Date('2026-11-30T20:00:00Z');
    const r = conforms(await h.call('sorterA', 'GET', `/scanner/cards/${c.json.id}`), 'GET', '/scanner/cards/{card_id}');
    expect(r.json.display.created_at_text).toBe(timeText(r.json.created_at, CHI, false, clock));
    expect(r.json.display.created_at_text).toMatch(/, 2025, /);
    const b = await h.call('sorterA', 'GET', `/scanner/batches/${batch.id}`);
    expect(b.json.display.created_at_text).toMatch(/, 2025, /);
  });
});

