// identify-queue.js with a fake naming API and a fake clock: what is sent, how often, and what the sorter sees.
import {describe, it, expect} from 'vitest';
import {createIdentifyQueue, MAX_IN_FLIGHT} from '../../../../../public/scanner/js/identify-queue.js';

const blob = n => new Blob([`crop ${n}`]);
const crops = n => Array.from({length: n}, (_, i) => ({blob: blob(i), empty: false}));
// Public refusals (platform job P) carry no code and no card id; a saved card is found by photo and box (api.findCardFor).
const bad = (status, retryAfterS = null) => ({ok: false, status, problem: {kind: 'http', field: null, detail: 'x', fields: {}}, retryAfterS});
const card = id => ({ok: true, status: 201, data: {id, state: 'PENDING'}});
const flush = () => new Promise(r => setTimeout(r, 0));

function harness(answer, extra = {}) {
  const calls = []; const timers = []; let t = 0; let n = 0; let online = true; const sent = new Set(['ev-1']); const cards = []; const looked = [];
  const pending = [];
  const api = {
    createCard: (batch, crop, meta, key) => new Promise(resolve => { calls.push({kind: 'create', meta, key}); pending.push(() => resolve(answer(calls.length, calls.at(-1)))); }),
    retryIdentify: (cardId, crop, key) => new Promise(resolve => { calls.push({kind: 'retry', cardId, key}); pending.push(() => resolve(answer(calls.length, calls.at(-1)))); }),
    findCardFor: async (batch, {photoId, box}) => { looked.push([photoId, box]); return extra.saved?.(calls.length) ?? null; },
  };
  const q = createIdentifyQueue('bat_test', {api, isSent: id => sent.has(id), isOnline: () => online, onCard: c => cards.push(c),
    now: () => t, setTimer: (fn, ms) => timers.push({fn, at: t + ms}), random: () => 0, makeKey: () => `key-${++n}`, ...(extra.colorGuess ? {colorGuess: extra.colorGuess} : {})});
  return {q, calls, cards, sent, pending, looked,
    async answerAll() { while (pending.length) { pending.shift()(); await flush(); } },
    async advance(ms) { t += ms; for (const tm of timers.filter(x => x.at <= t)) { timers.splice(timers.indexOf(tm), 1); tm.fn(); } await flush(); },
    setOnline(v) { online = v; }};
}

describe('identify queue', () => {
  it('sends only real crops (never "Not a part?"), at most 3 at a time, once the photo is on the server', async () => {
    const h = harness((i) => card(`crd_${i}`));
    h.q.add({photoId: 'pho_wait', eventId: 'ev-2', drawer: 'A1', crops: crops(2)});
    expect(h.calls).toHaveLength(0);
    h.q.add({photoId: 'pho_1', eventId: 'ev-1', drawer: 'A1', crops: [...crops(4), {blob: blob('e'), empty: true}]});
    expect(h.calls).toHaveLength(MAX_IN_FLIGHT);
    expect(h.calls.map(c => c.meta)).toEqual([1, 2, 3].map(box => ({photoId: 'pho_1', box, drawerCode: 'A1'})));
    await h.answerAll();
    expect(h.calls).toHaveLength(4);
    h.sent.add('ev-2'); h.q.pump(); await h.answerAll();
    expect(h.calls).toHaveLength(6);
    expect(h.q.jobs().every(j => j.state === 'done' && !j.hasCrop)).toBe(true);
    expect(h.q.open()).toBe(0);
  });
  it('our own rate limit (429, no card yet): waits Retry-After, then sends the same request with the same key', async () => {
    const h = harness(i => (i === 1 ? bad(429, 20) : card('crd_a')));
    h.q.add({photoId: 'pho_1', eventId: 'ev-1', drawer: 'A1', crops: crops(1)});
    await h.answerAll();
    expect(h.q.jobs()[0]).toMatchObject({state: 'retrying', retryAt: 20000, reason: 'Too many parts named in a short time (429).'});
    await h.advance(19999); expect(h.calls).toHaveLength(1);
    await h.advance(1); await h.answerAll();
    expect(h.calls.map(c => c.key)).toEqual(['key-1', 'key-1']);
    expect(h.q.jobs()[0]).toMatchObject({state: 'done', cardId: 'crd_a', tries: 1});
    expect(h.looked).toEqual([['pho_1', 1]]); // a 429 may follow a saved card, so it looked first: none
  });
  it('namer errors (502 / 504 / busy 429 with a card): retried after 1 s then 2 s, 3 tries at most, then Retry with the real reason', async () => {
    const h = harness(() => bad(502), {saved: () => ({id: 'crd_err'})});
    h.q.add({photoId: 'pho_1', eventId: 'ev-1', drawer: 'A1', crops: crops(1)});
    await h.answerAll();
    expect(h.q.jobs()[0]).toMatchObject({state: 'retrying', cardId: 'crd_err', retryAt: 1000});
    await h.advance(1000); await h.answerAll();
    expect(h.q.jobs()[0]).toMatchObject({state: 'retrying', retryAt: 3000});
    await h.advance(2000); await h.answerAll();
    expect(h.q.jobs()[0]).toMatchObject({state: 'failed', tries: 3, reason: 'Naming failed (502).', hasCrop: true});
    expect(h.calls.map(c => c.kind)).toEqual(['create', 'retry', 'retry']);
    expect(new Set(h.calls.map(c => c.key)).size).toBe(3);
    expect(h.q.retry('crd_err')).toBe(true); await h.answerAll();
    expect(h.calls).toHaveLength(4); expect(h.calls[3]).toMatchObject({kind: 'retry', cardId: 'crd_err'});
  });
  it('a busy namer that asks for a longer wait is waited out', async () => {
    const h = harness(i => (i === 1 ? bad(429, 30) : card('crd_b')), {saved: () => ({id: 'crd_b'})});
    h.q.add({photoId: 'pho_1', eventId: 'ev-1', drawer: 'A1', crops: crops(1)});
    await h.answerAll();
    expect(h.q.jobs()[0]).toMatchObject({state: 'retrying', retryAt: 30000, reason: 'Naming is busy right now (429).'});
  });
  it('no connection: nothing counts as a try; resent with the same key once back online', async () => {
    const h = harness(i => (i === 1 ? {ok: false, status: 0, problem: {kind: 'offline', field: null, detail: 'No connection to the server.', fields: {}}} : card('crd_o')));
    h.q.add({photoId: 'pho_1', eventId: 'ev-1', drawer: 'A1', crops: crops(1)});
    h.setOnline(false); await h.answerAll();
    expect(h.q.jobs()[0]).toMatchObject({state: 'waiting', tries: 0});
    h.setOnline(true); h.q.pump(); await h.answerAll();
    expect(h.calls.map(c => c.key)).toEqual(['key-1', 'key-1']);
    expect(h.q.jobs()[0].state).toBe('done');
  });
  it('naming switched off (503) stops with the real reason and no card', async () => {
    const h = harness(() => bad(503));
    h.q.add({photoId: 'pho_1', eventId: 'ev-1', drawer: 'A1', crops: crops(1)});
    await h.answerAll();
    expect(h.q.jobs()[0]).toMatchObject({state: 'failed', cardId: null, reason: 'Part naming isn\'t switched on here yet.'});
    expect(h.calls).toHaveLength(1);
  });
  it('reads each crop\'s color once, before the first send, and sends it with the card request; a resend and a naming retry do not read it again', async () => {
    const read = [];
    const colorGuess = async b => { read.push(b); return {algo: 'gbl-lab-v1', ranked: [{colorId: 7, fit: 0.9}]}; };
    const h = harness(i => (i === 1 ? bad(429, 20) : i === 2 ? bad(502) : card('crd_a')), {colorGuess, saved: n => (n >= 2 ? {id: 'crd_err'} : null)});
    h.q.add({photoId: 'pho_1', eventId: 'ev-1', drawer: 'A1', crops: crops(1)});
    await flush(); await h.answerAll();
    await h.advance(20000); await h.answerAll();
    await h.advance(1000); await h.answerAll();
    expect(read).toHaveLength(1);
    expect(h.calls.map(c => c.kind)).toEqual(['create', 'create', 'retry']);
    expect(h.calls[0].meta).toEqual({photoId: 'pho_1', box: 1, drawerCode: 'A1', colorGuess: {algo: 'gbl-lab-v1', ranked: [{colorId: 7, fit: 0.9}]}});
    expect(h.calls[1].meta.colorGuess).toEqual(h.calls[0].meta.colorGuess);
    expect(JSON.stringify(h.q.jobs())).not.toContain('colorId');
  });
  it('a crop whose color can\'t be read is still sent, with no guess', async () => {
    const h = harness(() => card('crd_a'), {colorGuess: async () => null});
    h.q.add({photoId: 'pho_1', eventId: 'ev-1', drawer: 'A1', crops: crops(1)});
    await flush();
    expect(h.calls[0].meta).toEqual({photoId: 'pho_1', box: 1, drawerCode: 'A1'});
  });
});

