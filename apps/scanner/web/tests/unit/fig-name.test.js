// "This is a minifig" sends one Idempotency-Key per tap and reuses it on every retry of that tap (A&S, #31 follow-up).
import {describe, it, expect} from 'vitest';
import {createFigNamer, stayedPart, NO_FIG} from '../../../../../public/scanner/js/fig-name.js';

const crop = new Blob(['x'], {type: 'image/jpeg'});
const card = itemType => ({ok: true, status: 200, data: {id: 'crd_1', itemType}}); // public card (P)
const hangs = (seen) => (url, init) => { seen.push(init.headers['idempotency-key']); return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))); };
const answers = (seen, status, body) => async (url, init) => { seen.push(init.headers['idempotency-key']); return new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}}); };
// DRF bodies (P): the one fig 409 with a field key is {"fig": [...]} (search still running); others are detail only.
const RUNNING = {fig: ['A minifig search for this card is already running. Wait a moment, then tap again.']};
const REFUSED = {detail: 'This change is not allowed right now.'};

describe('This is a minifig key', () => {
  it('a retry after a timed-out request sends the same Idempotency-Key, and the next tap after success gets a new one', async () => {
    const keys = []; const name = createFigNamer();
    const first = await name('crd_1', crop, {fetchImpl: hangs(keys), timeoutMs: 20});
    expect(first.problem.kind).toBe('timeout');
    const retry = await name('crd_1', crop, {fetchImpl: answers(keys, 200, {id: 'crd_1', itemType: 'M'})});
    expect(retry.ok).toBe(true);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    await name('crd_1', crop, {fetchImpl: answers(keys, 409, REFUSED)});
    expect(keys[2]).not.toBe(keys[0]);
  });
  it('after the server answers with an error, the next tap is a fresh search under a new key', async () => {
    const keys = []; const name = createFigNamer();
    const r = await name('crd_1', crop, {fetchImpl: answers(keys, 502, {detail: 'Naming failed.'})});
    expect(r.ok).toBe(false);
    await name('crd_1', crop, {fetchImpl: answers(keys, 200, {id: 'crd_1', itemType: 'P'})});
    expect(keys[1]).not.toBe(keys[0]);
  });
  it('a retry told the same search is still running keeps its key, so it replays once the search lands', async () => {
    const keys = []; const name = createFigNamer();
    await name('crd_1', crop, {fetchImpl: answers(keys, 409, RUNNING)});
    await name('crd_1', crop, {fetchImpl: answers(keys, 200, {id: 'crd_1', itemType: 'P'})});
    expect(keys[1]).toBe(keys[0]);
  });
  it('another card is another tap, with its own key', async () => {
    const keys = []; const name = createFigNamer();
    await name('crd_1', crop, {fetchImpl: hangs(keys), timeoutMs: 20});
    await name('crd_2', crop, {fetchImpl: hangs(keys), timeoutMs: 20});
    expect(keys[1]).not.toBe(keys[0]);
  });
  it('a 409 after the timeout is done only when the fresh card is a minifig', async () => {
    for (const [landed, ok] of [[true, true], [false, false]]) {
      const name = createFigNamer({landed: async () => landed}); const keys = [];
      await name('crd_1', crop, {fetchImpl: hangs(keys), timeoutMs: 20});
      const r = await name('crd_1', crop, {fetchImpl: answers(keys, 409, REFUSED)});
      expect(r.ok).toBe(ok);
      if (ok) expect(r.already).toBe(true); else expect(r.problem).toMatchObject({field: null, detail: REFUSED.detail});
    }
  });
  it('an answer that is still a part is "stayed a part", and a minifig or a replayed done is not', () => {
    expect(stayedPart(card('P'))).toBe(true);
    expect(stayedPart(card('M'))).toBe(false);
    expect(stayedPart({ok: true, already: true, data: null})).toBe(false);
    expect(stayedPart({ok: false, status: 502})).toBe(false);
    expect(NO_FIG).toBe('No minifig found. Pick a part, or drop it.');
  });
});
