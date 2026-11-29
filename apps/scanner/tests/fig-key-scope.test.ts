// A&S proposed lock for PR #37 (not part of the PR). Each test kills a mutant that survives the full suite at 0fa729b3:
//  1. figHeld lookup without user_id (another user's fig row turns my 429 into 409 fig_in_flight)
//  2. naming replay broken only for ':' / 128-char keys (slot-key-replay never reaches nameOnce: the event replay answers first)
//  3. cachedIdentify without user_id (another user's stored answer replays for me)
//  4. a LOCKED test turned into test.skip / .only / describe.skip (structure.test.js only checks the title text exists)
import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setup, batchWithDrawer, addCard, cardForm, crop } from './helpers/harness';

describe('slot key scope (A&S #37 follow-ups)', () => {
  test('LOCK fig-held-user-scope: when my as-fig is refused by the cap, another user\'s fig row for my card never turns the 429 into fig_in_flight', async () => {
    const h: any = await setup({ limit: 1 });
    const { batch } = await batchWithDrawer(h, 'sorterA');
    const card = (await addCard(h, batch.id, 'sure')).json; // spends my only slot this hour
    await h.db.prepare('INSERT INTO scan_identify_calls (user_id, at, request_id, idempotency_key, crop_sha256, result_json) VALUES (?, ?, ?, ?, ?, NULL)')
      .bind('usr_pat_test', new Date(Date.now() - 1_000).toISOString(), 'req-plant', `fig:${card.id}:${'0'.repeat(32)}`, 'b'.repeat(64)).run();
    const c0 = h.recognizer.calls;
    const r = await h.call('sorterA', 'POST', `/scanner/cards/${card.id}/as-fig`, { form: crop('fig') });
    expect(r.status, r.text).toBe(429); expect(r.json.code).toBe('rate_limited');
    expect(h.recognizer.calls - c0).toBe(0);
  });
  test('LOCK slot-key-replay-naming: the stored naming answer replays for a ":" key and a 128-character key when no event exists yet (no second call, no second slot)', async () => {
    const h: any = await setup({ limit: 200, perMinute: 200 });
    const slots = async () => (await h.db.prepare('SELECT count(*) n FROM scan_identify_calls').first()).n as number;
    for (const key of ['a:b:c:d:e:f:g:h', `k:${'x'.repeat(126)}`]) {
      const c0 = h.recognizer.calls; const s0 = await slots();
      // same caller, key and crop in the next batch: the event replay is per batch, so only nameOnce's stored answer can save the call
      const b1 = (await batchWithDrawer(h, 'sorterA')).batch;
      const first = await h.call('sorterA', 'POST', `/scanner/batches/${b1.id}/cards`, { form: cardForm({}, 'sure'), key });
      expect(first.status, first.text).toBe(201);
      expect((await h.call('sorterA', 'POST', `/scanner/cards/${first.json.id}/decision`, { body: { state: 'approved' } })).status).toBeLessThan(300);
      expect((await h.call('sorterA', 'POST', `/scanner/batches/${b1.id}/finish`)).status).toBe(200);
      const b2 = (await batchWithDrawer(h, 'sorterA')).batch;
      const again = await h.call('sorterA', 'POST', `/scanner/batches/${b2.id}/cards`, { form: cardForm({}, 'sure'), key });
      expect(again.status, again.text).toBe(201);
      expect(h.recognizer.calls - c0).toBe(1); expect((await slots()) - s0).toBe(1);
      expect((await h.call('sorterA', 'POST', `/scanner/cards/${again.json.id}/decision`, { body: { state: 'approved' } })).status).toBeLessThan(300);
      expect((await h.call('sorterA', 'POST', `/scanner/batches/${b2.id}/finish`)).status).toBe(200);
    }
  });
  test('LOCK naming-replay-user-scope: another user with the same key and the same crop gets their own recognizer call', async () => {
    const h: any = await setup({ limit: 200, perMinute: 200 });
    const a = (await batchWithDrawer(h, 'sorterA')).batch; const b = (await batchWithDrawer(h, 'sorterB')).batch;
    const key = 'shared-key-0001'; const c0 = h.recognizer.calls;
    expect((await h.call('sorterA', 'POST', `/scanner/batches/${a.id}/cards`, { form: cardForm({}, 'sure'), key })).status).toBe(201);
    expect((await h.call('sorterB', 'POST', `/scanner/batches/${b.id}/cards`, { form: cardForm({}, 'sure'), key })).status).toBe(201);
    expect(h.recognizer.calls - c0).toBe(2);
  });
  test('LOCK locked-tests-run: every test named in LOCKED.md is a plain test()/it()/describe() title, and no LOCK file skips or focuses anything', () => {
    const ROOT = join(__dirname, '..');
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return n === 'node_modules' ? [] : statSync(p).isDirectory() ? walk(p) : [p]; });
    const files = [...walk(join(ROOT, 'web/tests')), ...walk(join(ROOT, 'tests'))];
    const names = [...readFileSync(join(ROOT, 'web/LOCKED.md'), 'utf8').matchAll(/`(\w[\w.-]*\.(?:test|spec)\.[jt]s) › ([^`]+)`/g)].map((m) => [m[1], m[2]]);
    expect(names.length).toBeGreaterThan(20);
    const bad: string[] = [];
    for (const [file, title] of names) {
      const f = files.find((p) => p.endsWith(`/${file}`)); if (!f) { bad.push(`${file}: missing`); continue; }
      const text = readFileSync(f, 'utf8').replace(/\\(['"])/g, '$1');
      const i = text.indexOf(title); if (i < 0) { bad.push(`${file} › ${title}: missing`); continue; }
      if (!/\b(?:test|it|describe)\(\s*(?:['"]|`[^`]*)$/.test(text.slice(Math.max(0, i - 80), i))) bad.push(`${file} › ${title}: not a plain test()/it()/describe() title`);
      if (/\b(?:describe|test|it)\.(?:skip|only|todo|skipIf|runIf)\b|\bx(?:it|test|describe)\(/.test(text)) bad.push(`${file}: has skip/only/todo`);
    }
    expect([...new Set(bad)]).toEqual([]);
  });
});
