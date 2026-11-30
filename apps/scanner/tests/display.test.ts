// Card-data v2 step 5 (BRIEF-card-data-v2-20261130 §5 and §10 step 5): `display` on cards and batches, made by the server in the
// store's time zone and locale. Raw UTC fields are unchanged.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type H, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';
import { DEFAULT_ZONE, batchDisplay, cardDisplay, drawerLabel, localTimestamp, photoLabel, timeText } from '../src/scanner/display';

const CHI = { time_zone: 'America/Chicago', locale: 'en-US' };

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
  test('labels and their null cases', () => {
    expect(drawerLabel('TEST-A1')).toBe('Drawer TEST-A1');
    expect(drawerLabel(null)).toBeNull(); expect(drawerLabel('')).toBeNull();
    expect(photoLabel(1, 4)).toBe('Photo 1 · box 4');
    expect(photoLabel(2, null)).toBe('Photo 2');
    expect(photoLabel(null, 4)).toBeNull(); expect(photoLabel(null, null)).toBeNull();
    expect(cardDisplay({ created_at: '2026-11-30T12:41:00Z', drawer_code: null, photo_number: null, box: null }, CHI))
      .toEqual({ drawer_label: null, photo_label: null, created_at_text: 'Nov 30, 6:41 AM', created_at_local: '2026-11-30T06:41:00-06:00', time_zone: 'America/Chicago' });
    expect(batchDisplay({ name: 'Sam 11-30-26', created_at: '2026-11-30T12:12:00Z', finished_at: null, processed_at: null }, CHI))
      .toEqual({ name: 'Sam 11-30-26', created_at_text: 'Mon Nov 30, 6:12 AM', finished_at_text: null, processed_at_text: null, time_zone: 'America/Chicago' });
    expect(DEFAULT_ZONE).toEqual(CHI);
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
    expect(c.display.drawer_label).toBe(`Drawer ${c.drawer_code}`);
    expect(c.display.photo_label).toBe(photoLabel(c.photo_number, c.box));
    expect(c.display.created_at_text).toBe(timeText(c.created_at, CHI));
    expect(Date.parse(c.display.created_at_local)).toBe(Math.floor(Date.parse(c.created_at) / 1000) * 1000);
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
