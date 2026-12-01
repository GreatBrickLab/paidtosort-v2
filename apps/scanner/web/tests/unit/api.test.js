// The API client: the one place that calls fetch.
import {describe, it, expect} from 'vitest';
import {call, createBatch, downloadFile, listFinds, reason, retryAfterSeconds, AUTO_RETRY_MAX_S, stickyAction, SLOW_CONNECTION} from '../../../../../public/scanner/js/api.js';

// Public API (0.2.0-draft1, platform job P): DRF error bodies, application/json, no codes.
const reply = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), {status, headers: {'content-type': 'application/json', ...headers}});
function fakeFetch(...replies) {
  const calls = [];
  const f = async (url, init) => { calls.push({url, init}); const r = replies.shift(); if (r instanceof Error) throw r; return r; };
  return {f, calls};
}
const noSleep = () => Promise.resolve();

const hangs = () => ({calls: [], f(url, init) { this.calls.push(init); return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason ?? new Error('aborted')))); }});

describe('api timeout', () => {
  it('a request that never answers ends as a slow connection, not as no connection', async () => {
    const h = hangs();
    const r = await call('POST', '/batch/bat_1/finish/', {fetchImpl: (u, i) => h.f(u, i), timeoutMs: 20});
    expect(r).toMatchObject({ok: false, status: 0, problem: {kind: 'timeout'}});
    expect(reason(r)).toBe(SLOW_CONNECTION);
    expect(reason(r)).not.toMatch(/offline|no connection/i);
    expect(h.calls[0].signal).toBeInstanceOf(AbortSignal);
  });
  it('uses AbortSignal.timeout at 25 s for a normal call and 60 s for a photo upload', async () => {
    const seen = [];
    const real = AbortSignal.timeout;
    AbortSignal.timeout = ms => { seen.push(ms); return new AbortController().signal; };
    try {
      const {f} = fakeFetch(reply(200, {}), reply(200, {}));
      await call('GET', '/me/', {fetchImpl: f});
      await call('POST', '/batch/bat_1/card/', {fetchImpl: f, form: new FormData()});
    } finally { AbortSignal.timeout = real; }
    expect(seen).toEqual([25000, 60000]);
  });
  it('without AbortSignal.timeout a timer and AbortController still end the request', async () => {
    const real = AbortSignal.timeout;
    AbortSignal.timeout = undefined;
    try {
      const h = hangs();
      const r = await call('GET', '/me/', {fetchImpl: (u, i) => h.f(u, i), timeoutMs: 20});
      expect(r).toMatchObject({ok: false, status: 0, problem: {kind: 'timeout'}});
    } finally { AbortSignal.timeout = real; }
  });
  it('a real network failure is still "No connection"', async () => {
    const {f} = fakeFetch(new TypeError('Failed to fetch'));
    const r = await call('GET', '/me/', {fetchImpl: f});
    expect(r).toMatchObject({status: 0, problem: {kind: 'offline'}});
  });
});

describe('api client', () => {
  it('writes carry an Idempotency-Key of 8 to 128 chars; reads do not', async () => {
    const {f, calls} = fakeFetch(reply(201, {id: 'bat_x'}), reply(200, {object: 'me'}));
    await createBatch({condition: 'U'}, {fetchImpl: f});
    await call('GET', '/me/', {fetchImpl: f});
    const key = calls[0].init.headers['idempotency-key'];
    expect(key.length).toBeGreaterThanOrEqual(8); expect(key.length).toBeLessThanOrEqual(128);
    expect(calls[1].init.headers['idempotency-key']).toBeUndefined();
    expect(calls[0].url).toBe('/api/v1/scanner/batch/');
    expect(calls[0].init.credentials).toBe('same-origin');
    expect(JSON.parse(calls[0].init.body)).toEqual({condition: 'U'});
  });
  it('a caller-given key is used as is (so a retry from the screen cannot make a second batch)', async () => {
    const {f, calls} = fakeFetch(reply(201, {}));
    await createBatch({condition: 'N'}, {fetchImpl: f, key: 'web-fixed-key-123'});
    expect(calls[0].init.headers['idempotency-key']).toBe('web-fixed-key-123');
  });
  it('reads DRF bodies: a field-keyed list gives the field and its first message; {"detail"} gives no field; a bare list too', async () => {
    const {f} = fakeFetch(reply(409, {batch: ['You already have an open batch.']}), reply(409, {detail: 'This batch has no cards'}), reply(400, ['Use one credential, not both.']));
    const r = await createBatch({condition: 'U'}, {fetchImpl: f});
    expect(r).toMatchObject({ok: false, status: 409, problem: {kind: 'http', field: 'batch', detail: 'You already have an open batch.', fields: {batch: ['You already have an open batch.']}}});
    expect(reason(r)).toBe('You already have an open batch (409).');
    expect((await createBatch({condition: 'U'}, {fetchImpl: f})).problem).toEqual({kind: 'http', field: null, detail: 'This batch has no cards', fields: {}});
    expect((await createBatch({condition: 'U'}, {fetchImpl: f})).problem).toEqual({kind: 'http', field: null, detail: 'Use one credential, not both.', fields: {}});
  });
  it('a non-JSON error still names the real status, never an empty result', async () => {
    const {f} = fakeFetch(new Response('upstream broke', {status: 502, statusText: 'Bad Gateway'}));
    const r = await call('GET', '/me/', {fetchImpl: f});
    expect(r).toMatchObject({ok: false, status: 502, problem: {kind: 'http', field: null}});
    expect(reason(r)).toBe('Bad Gateway (502).');
  });
  it('no connection → status 0 and a plain reason', async () => {
    const {f} = fakeFetch(new TypeError('Failed to fetch'));
    const r = await call('GET', '/me/', {fetchImpl: f});
    expect(r).toMatchObject({ok: false, status: 0}); expect(reason(r)).toBe('No connection to the server.');
  });
  it('a short Retry-After is waited out once, with the same Idempotency-Key', async () => {
    const waits = [];
    const {f, calls} = fakeFetch(reply(409, {detail: 'Someone else changed this at the same moment.'}, {'retry-after': '1'}), reply(200, {id: 'bat_1'}));
    const r = await call('PATCH', '/batch/bat_1/', {body: {name: 'x'}, fetchImpl: f, sleep: ms => { waits.push(ms); return Promise.resolve(); }});
    expect(r.ok).toBe(true); expect(waits).toEqual([1000]);
    expect(calls[0].init.headers['idempotency-key']).toBe(calls[1].init.headers['idempotency-key']);
  });
  it(`a Retry-After over ${AUTO_RETRY_MAX_S} s is handed back to the screen, not waited`, async () => {
    const {f, calls} = fakeFetch(reply(429, {detail: 'Request was throttled. Expected available in 40 seconds.'}, {'retry-after': '40'}));
    const r = await call('POST', '/batch/', {body: {}, fetchImpl: f, sleep: noSleep});
    expect(calls).toHaveLength(1); expect(r).toMatchObject({ok: false, status: 429, retryAfterS: 40});
  });
  it('gives up after the allowed tries and returns the last real error', async () => {
    const busy = () => reply(503, {detail: 'Part naming is not switched on here.'}, {'retry-after': '1'});
    const {f, calls} = fakeFetch(busy(), busy());
    const r = await call('GET', '/me/', {fetchImpl: f, sleep: noSleep});
    expect(calls).toHaveLength(2); expect(r.status).toBe(503);
  });
  it('reads Retry-After as seconds or an HTTP date', () => {
    expect(retryAfterSeconds('3')).toBe(3); expect(retryAfterSeconds(null)).toBe(null);
    expect(retryAfterSeconds(new Date(Date.now() + 10_000).toUTCString())).toBeGreaterThanOrEqual(9);
  });
  it('downloads an export file as a Blob with the session cookie, and turns a refusal into a plain problem', async () => {
    const seen = [];
    const ok = await downloadFile('/api/v1/scanner/export/exp_1/file/', {fetchImpl: async (url, init) => { seen.push([url, init.credentials]); return new Response('<?xml version="1.0"?><BrickStoreXML/>', {status: 200, headers: {'content-type': 'application/xml; charset=utf-8'}}); }});
    expect(ok.ok).toBe(true); expect(await ok.blob.text()).toBe('<?xml version="1.0"?><BrickStoreXML/>');
    expect(seen).toEqual([['/api/v1/scanner/export/exp_1/file/', 'same-origin']]);
    const no = await downloadFile('/x', {fetchImpl: async () => reply(403, {detail: 'Open the batch in the scanner and download it from there.'})});
    expect(no).toMatchObject({ok: false, status: 403, problem: {kind: 'http', field: null}});
    const html = await downloadFile('/x', {fetchImpl: async () => new Response('<html>', {status: 500, statusText: 'Internal Server Error'})});
    expect(html).toMatchObject({ok: false, status: 500, problem: {kind: 'http'}}); expect(reason(html)).toBe('Internal Server Error (500).');
    expect(await downloadFile('/x', {fetchImpl: async () => { throw new TypeError('offline'); }})).toMatchObject({ok: false, status: 0});
  });
  it('saves only what looks like an export: a captive-portal page answered 200 is refused', async () => {
    const answer = (body, type) => async () => new Response(body, {status: 200, headers: type ? {'content-type': type} : {}});
    for (const [name, body, type] of [['an HTML page', '<html>Sign in to the Wi-Fi</html>', 'text/html; charset=utf-8'], ['no type', '<?xml version="1.0"?>', null],
      ['XML type but not XML', '<html>portal</html>', 'application/xml'], ['XML with a leading space', ' <?xml version="1.0"?>', 'application/xml'], ['a plain page', 'hello', 'text/plain'], ['an image', 'GIF89a', 'image/gif']]) {
      const r = await downloadFile('/x', {fetchImpl: answer(body, type)});
      expect(r, name).toMatchObject({ok: false, status: 200, problem: {kind: 'not_an_export'}}); expect(r.blob, name).toBeUndefined();
    }
    for (const [body, type] of [['Drawer,Type\r\n', 'text/csv; charset=utf-8'], ['{"lots":[]}', 'application/json'], ['<?xml version="1.0"?>', 'text/xml']])
      expect(await downloadFile('/x', {fetchImpl: answer(body, type)}), type).toMatchObject({ok: true});
  });
  it('asks the finds list for held figs only, with no amount fields', async () => {
    const list = () => reply(200, {page: {count: 0, number: 1, size: 100, links: {next: null, previous: null}}, results: []});
    const {f, calls} = fakeFetch(list(), list());
    await listFinds('HELD', {}, {fetchImpl: f});
    await listFinds('HELD', {page: 2}, {fetchImpl: f});
    expect(calls.map(c => c.url)).toEqual(['/api/v1/scanner/find/?type=HELD', '/api/v1/scanner/find/?type=HELD&page=2']);
    expect(calls.every(c => c.init.method === 'GET' && !c.init.body)).toBe(true);
  });
});
