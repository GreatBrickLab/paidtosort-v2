// Card-data v2 step 3 (BRIEF-card-data-v2-20261130 §4 and §10 step 3, API-RULES §18): the badge catalog and badge_details.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type H, addCard, batchWithDrawer, conforms, setup } from './helpers/harness';
import { BADGE_IDS, BADGE_INFO, TEAM_ONLY_BADGES, badgeCatalog, badgeDetails, badgeEtag, etagMatches } from '../src/scanner/badges';
import { NAME_RULES_VERSION, REMOVED_TERMS, REPLACED_TERMS, THEME_TERMS, VENDORS, displayName } from '../src/scanner/display-names';
import { Badge } from '../src/scanner/schemas';
import { createApp } from '../src/app';
import { FixtureCatalog } from '../src/scanner/adapters/catalog';
import type { Principal } from '../src/platform/auth';
import { FakeLocalVerifier } from './helpers/fake-auth';
import { PEOPLE } from './helpers/harness';

let h: H;
beforeAll(async () => { h = await setup(); });
afterAll(async () => { await h.close(); });
const T = '/scanner/badges';
const SORTER_HIDDEN = ['rare_1', 'rare_5', 'rare_20', 'parts_we_need', 'order_needs'];

describe('badge catalog route', () => {
  test('a sorter gets no rare_*, parts_we_need or order_needs; team and admin get every badge id', async () => {
    const s = conforms(await h.call('sorterA', 'GET', '/scanner/badges'), 'GET', T);
    expect(s.json.name_rules_version).toBe(NAME_RULES_VERSION);
    const sIds = s.json.data.map((b: any) => b.id);
    for (const id of SORTER_HIDDEN) expect(sIds).not.toContain(id);
    expect(sIds).toEqual(['wanted', 'held_fig', 'check_color', 'check_mold', 'new_lot']);
    for (const who of ['team', 'admin'] as const) {
      const r = conforms(await h.call(who, 'GET', '/scanner/badges'), 'GET', T);
      expect([...r.json.data.map((b: any) => b.id)].sort()).toEqual([...BADGE_IDS].sort());
    }
  });

  test('ETag and If-None-Match: 304 with no body for the current tag; a stale or other role\'s tag gets 200', async () => {
    const first = await h.call('team', 'GET', '/scanner/badges');
    const tag = first.headers.get('etag')!;
    expect(tag).toMatch(new RegExp(`^"${NAME_RULES_VERSION.replace(/\./g, '\\.')}\\.[0-9a-f]{24}"$`));
    const again = await h.call('team', 'GET', '/scanner/badges', { headers: { 'If-None-Match': tag } });
    expect(again.status).toBe(304);
    expect(again.text).toBe('');
    expect(again.headers.get('etag')).toBe(tag);
    expect(again.headers.get('x-request-id')).toMatch(/^req_/);
    // N1: the 304 carries the same caching headers as the 200 (A&S: private, no-store + Vary, never a max-age).
    for (const r of [first, again]) {
      expect(r.headers.get('cache-control')).toBe('private, no-store');
      expect(r.headers.get('vary')).toBe('Cookie, Authorization');
    }
    expect((await h.call('team', 'GET', '/scanner/badges', { headers: { 'If-None-Match': `W/${tag}, "other"` } })).status).toBe(304);
    expect((await h.call('team', 'GET', '/scanner/badges', { headers: { 'If-None-Match': '"names-2026-01-01.1.000000000000000000000000"' } })).status).toBe(200);
    // The sorter's catalog is different, so the team's tag is not current for a sorter.
    const sorter = await h.call('sorterA', 'GET', '/scanner/badges', { headers: { 'If-None-Match': tag } });
    expect(sorter.status).toBe(200);
    expect(sorter.headers.get('etag')).not.toBe(tag);
  });

  test('the ETag changes with name_rules_version and with any copy change', async () => {
    const data = badgeCatalog(true);
    const now = await badgeEtag(data);
    expect(await badgeEtag(data, 'names-2026-12-01.2')).not.toBe(now);
    expect(await badgeEtag(data.map((b, i) => (i === 0 ? { ...b, short_text: `${b.short_text}.` } : b)))).not.toBe(now);
    expect(await badgeEtag(badgeCatalog(true))).toBe(now); // stable
    expect(etagMatches('*', now)).toBe(true);
    expect(etagMatches(undefined, now)).toBe(false);
  });

  test('signed out is 401; a pending user is 403', async () => {
    expect((await h.call(null, 'GET', '/scanner/badges')).status).toBe(401);
    expect((await h.call('pending', 'GET', '/scanner/badges')).status).toBe(403);
  });
});

describe('badge copy (CI copy check)', () => {
  const texts = BADGE_INFO.flatMap((b) => [b.title, b.short_text, b.description ?? ''].filter(Boolean).map((t) => [b.id, t] as const));
  test('every badge id has exactly one entry, in the schema enum, with lengths and tokens in range', () => {
    expect(BADGE_INFO.map((b) => b.id).sort()).toEqual([...BADGE_IDS].sort());
    expect([...Badge.options].sort()).toEqual([...BADGE_IDS].sort());
    for (const b of BADGE_INFO) {
      expect(b.title.length, b.id).toBeLessThanOrEqual(40);
      expect(b.short_text.length, b.id).toBeLessThanOrEqual(24);
      expect((b.description ?? '').length, b.id).toBeLessThanOrEqual(200);
      expect(b.icon, b.id).toMatch(/^[a-z0-9_]{1,32}$/);
    }
    for (const id of SORTER_HIDDEN) expect(TEAM_ONLY_BADGES.has(id as any)).toBe(true);
  });
  test('no listed term, vendor name, amount or urgency wording in any badge text', () => {
    const terms = [...REMOVED_TERMS, ...REPLACED_TERMS, ...THEME_TERMS, ...VENDORS];
    const URGENCY = /\b(hurry|now|today only|limited|last chance|act fast|don'?t miss|urgent|asap|only \d+ left|sale|deal|price|value|worth|cost)\b|!/i;
    for (const [id, t] of texts) {
      expect(displayName(t, 'part'), `${id}: ${t}`).toBe(t);
      for (const term of terms) expect(t.toLowerCase(), `${id}: ${t} has "${term}"`).not.toMatch(new RegExp(`(?<![a-z0-9])${term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`));
      expect(t, `${id}: amount`).not.toMatch(/[$€£¢]|\d/);
      expect(t, `${id}: urgency`).not.toMatch(URGENCY);
      expect(t, `${id}: markup`).not.toMatch(/[<>&]/);
    }
  });
});

describe('badge_details on the card', () => {
  test('the same objects as the catalog, for the card\'s own badges, in display order; ids unchanged', async () => {
    const { batch } = await batchWithDrawer(h);
    const c = conforms(await addCard(h, batch.id, 'part=3001,score=0.9'), 'POST', '/scanner/batches/{batch_id}/cards');
    expect(c.json.badges.length).toBeGreaterThan(0);
    expect(c.json.badge_details.map((b: any) => b.id)).toEqual(badgeDetails(c.json.badges).map((b) => b.id));
    expect([...c.json.badge_details.map((b: any) => b.id)].sort()).toEqual([...c.json.badges].sort());
    const cat = (await h.call('sorterA', 'GET', '/scanner/badges')).json.data;
    for (const d of c.json.badge_details) expect(d).toEqual(cat.find((x: any) => x.id === d.id));
  });
  test('display order and unknown ids', () => {
    expect(badgeDetails(['new_lot', 'check_color', 'nope']).map((b) => b.id)).toEqual(['check_color', 'new_lot']);
    expect(badgeDetails([])).toEqual([]);
  });
});

describe('A&S PR54 lows and API M1', () => {
  test('L1: a scanner-role key without batches:read gets 403 (need batches:read) on /badges', async () => {
    const tok = 'pts_test_noReadScopeSorter000001';
    const p: Principal = { ...PEOPLE.sorterA, user_id: 'usr_noread_test', scopes: ['scan:write'] };
    const app = createApp({ verifier: new FakeLocalVerifier({ [tok]: p }), deps: { catalog: new FixtureCatalog() }, testDirect: true });
    const r = await app.request('/api/v1/scanner/badges', { headers: { authorization: `Bearer ${tok}` } }, {});
    expect(r.status).toBe(403);
    const j = await r.json() as any;
    expect(j.code).toBe('forbidden'); expect(j.need).toBe('batches:read');
    expect(r.headers.get('content-type')).toMatch(/application\/problem\+json/);
  });
  test('L3: /badges refuses any query parameter with 400 invalid_request, like the card routes', async () => {
    for (const q of ['include[]=bogus', 'role=team', 'foo=1', 'include[]=values']) {
      const r = await h.call('sorterA', 'GET', `${T}?${q}`);
      expect(r.status, q).toBe(400); expect(r.json.code, q).toBe('invalid_request');
    }
    expect((await h.call('sorterA', 'GET', T)).status).toBe(200);
  });
  test('M1 / L4: neutral copy, no "your" wording (reads right when team views a sorter\'s card)', () => {
    const held = BADGE_INFO.find((b) => b.id === 'held_fig')!;
    expect(held.title).toBe('Finishes a held fig');
    expect(held.description).toBe('This part finishes a held figure in this batch. Set it aside for that figure.');
    for (const b of BADGE_INFO) for (const t of [b.title, b.short_text, b.description ?? '']) expect(t, b.id).not.toMatch(/\byours?\b/i);
  });
});

