// The Brickognize adapter with a FAKE fetch. No test ever calls the real service (tests/helpers/no-network.ts blocks it).
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { BrickognizeRecognizer, cleanName, mapBrickognize, readCapped, wellFormed } from '../src/scanner/adapters/recognizer';

const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' });
type Answer = Response | Error;
function fakes(...answers: Answer[]) {
  const calls: { url: string; init: RequestInit }[] = []; const waits: number[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init }); const a = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (a instanceof Error) throw a; return a.clone();
  }) as unknown as typeof fetch;
  const r = new BrickognizeRecognizer({ base: 'https://example.invalid', timeoutMs: 50, fetchFn, sleep: async (ms) => { waits.push(ms); } });
  return { r, calls, waits };
}
const timeoutErr = () => Object.assign(new Error('t'), { name: 'TimeoutError' });

test('ok answer → top candidates, sorted, figs as M', async () => {
  const { r } = fakes(Response.json({ items: [{ id: '3023', name: 'Plate 1 x 2', type: 'part', score: 0.5 }, { id: 'cty0001', name: 'Fig', type: 'fig', score: 0.9 }, { id: 'bad id!', score: 0.99 }] }));
  expect(await r.identify(blob, { kind: 'part' })).toEqual({ status: 'ok', candidates: [{ part_no: 'cty0001', name: 'Fig', item_type: 'M', score: 0.9 }, { part_no: '3023', name: 'Plate 1 x 2', item_type: 'P', score: 0.5 }] });
});
test('upstream names lose control and bidi characters: no spoofed or reordered text reaches a card', () => {
  const name = 'Plate\u202E 1 x 2\u0000\u200B\u0007\n\ttop\u2066\u2069 \u061C\ufeff\u2028end\u009f';
  const out = mapBrickognize({ items: [{ id: '3023', name, type: 'part', score: 0.9 }] });
  expect(out).toEqual({ status: 'ok', candidates: [{ part_no: '3023', name: 'Plate 1 x 2 top end', item_type: 'P', score: 0.9 }] });
  expect((out as { candidates: { name: string }[] }).candidates[0].name).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/);
  expect(mapBrickognize({ items: [{ id: '3023', name: 'é'.repeat(300), type: 'part', score: 0.9 }] })).toMatchObject({ candidates: [{ name: 'é'.repeat(200) }] });
  expect(mapBrickognize({ items: [{ id: '3023', name: '😀'.repeat(300), type: 'part', score: 0.9 }] })).toMatchObject({ candidates: [{ name: '😀'.repeat(200) }] });
  expect(mapBrickognize({ items: [{ id: '3023', name: '\u202E\u0000', type: 'part', score: 0.9 }] })).toMatchObject({ candidates: [{ name: '' }] });
});
test('upstream names also lose tag characters, variation selectors, soft hyphens, Hangul fillers and object marks; lone surrogates become U+FFFD', () => {
  const name = (n: string) => (mapBrickognize({ items: [{ id: '3023', name: n, type: 'part', score: 0.9 }] }) as { candidates: { name: string }[] }).candidates[0].name;
  const odd = ['\u{E0001}', '\u{E0041}', '\u{E007F}', '\uFE00', '\uFE0F', '\u{E0100}', '\u{E01EF}', '\u00AD', '\u115F', '\u1160', '\u3164', '\uFFA0', '\u180E', '\uFFF9', '\uFFFA', '\uFFFB', '\uFFFC'];
  for (const c of odd) expect(name(`Plate${c}1 x 2`), `U+${c.codePointAt(0)!.toString(16).toUpperCase()}`).toBe('Plate 1 x 2');
  expect(name(`Tile${odd.join('')}2 x 2`)).toBe('Tile 2 x 2');
  expect(name('Brick\uD800 1 x 1\uDC00')).toBe('Brick\uFFFD 1 x 1\uFFFD');
  expect(name('Brick\uD800 1 x 1')).not.toMatch(/[\uD800-\uDFFF]/u);
  expect(name('\u{E0041}\uFE0F\u3164')).toBe('');
  expect(name('Minifig, Torso 😀')).toBe('Minifig, Torso 😀');
});
test('without String.prototype.toWellFormed the fallback gives the same names', () => {
  const names = ['Brick\uD800 1 x 1\uDC00', 'a\uDC00\uD800b', 'Torso 😀', '\uD83D', 'Plate\u202E 1 x 2'];
  const native = names.map((n) => cleanName(n));
  const proto = String.prototype as { toWellFormed?: unknown }; const real = proto.toWellFormed;
  try { delete proto.toWellFormed; expect(names.map((n) => cleanName(n))).toEqual(native); expect(wellFormed('x\uD800y\uDFFFz')).toBe('x\uFFFDy\uFFFDz'); }
  finally { proto.toWellFormed = real; }
  expect(native).toEqual(['Brick\uFFFD 1 x 1\uFFFD', 'a\uFFFD\uFFFDb', 'Torso 😀', '\uFFFD', 'Plate 1 x 2']);
});
test('empty list → none', async () => { expect(mapBrickognize({ items: [] })).toEqual({ status: 'none' }); });
test('429 → busy with Retry-After, never retried here; missing Retry-After → 30 s', async () => {
  const a = fakes(new Response('', { status: 429, headers: { 'Retry-After': '12' } }));
  expect(await a.r.identify(blob, { kind: 'part' })).toEqual({ status: 'error', kind: 'busy', retry_after_s: 12, upstream_status: 429, error_class: 'busy' });
  expect(a.calls).toHaveLength(1);
  const b = fakes(new Response('', { status: 429 }));
  expect(await b.r.identify(blob, { kind: 'part' })).toMatchObject({ kind: 'busy', retry_after_s: 30 });
});
test('500 → error, 504 → timeout, our timeout → timeout, junk → error; none of these are retried', async () => {
  for (const [ans, kind] of [[new Response('', { status: 500 }), 'error'], [new Response('', { status: 504 }), 'timeout'], [timeoutErr(), 'timeout'], [new Response('not json', { status: 200 }), 'error']] as [Answer, string][]) {
    const f = fakes(ans);
    expect(await f.r.identify(blob, { kind: 'part' })).toMatchObject({ status: 'error', kind });
    expect(f.calls).toHaveLength(1);
  }
});
test('a dropped connection or 502/503 is tried once more after a short wait, then gives up with the real reason', async () => {
  const a = fakes(new TypeError('fetch failed', { cause: new Error('connect ECONNRESET') }), Response.json({ items: [{ id: '3023', name: 'Plate', type: 'part', score: 0.9 }] }));
  expect(await a.r.identify(blob, { kind: 'part' })).toMatchObject({ status: 'ok' });
  expect(a.calls).toHaveLength(2); expect(a.waits).toEqual([500]);
  const b = fakes(new Response('', { status: 503 }), new Response('', { status: 502 }), Response.json({ items: [] }));
  expect(await b.r.identify(blob, { kind: 'part' })).toEqual({ status: 'error', kind: 'error', upstream_status: 502, error_class: 'upstream_status' });
  expect(b.calls).toHaveLength(2);
  const c = fakes(new Response('', { status: 503 }), timeoutErr());
  expect(await c.r.identify(blob, { kind: 'part' })).toEqual({ status: 'error', kind: 'timeout', error_class: 'timeout' });
  const d = fakes(new Error('Network connection lost.'), Response.json({ items: [] }));
  expect(await d.r.identify(blob, { kind: 'part' })).toEqual({ status: 'none' });
  expect(d.calls).toHaveLength(2);
});
test('a fetch the runtime refuses (a bad option) fails at once: never retried, logged as fetch_refused', async () => {
  const refused = new TypeError('Invalid redirect value, must be one of "follow" or "manual" ("error" won\'t be implemented since it does not make sense at the edge; use "manual" and check the response status code).');
  const f = fakes(refused, Response.json({ items: [] }));
  expect(await f.r.identify(blob, { kind: 'part' })).toEqual({ status: 'error', kind: 'error', error_class: 'fetch_refused' });
  expect(f.calls).toHaveLength(1); expect(f.waits).toEqual([]);
});
test('a redirect is a naming error at once, never followed or retried: a 3xx answer, and an opaque redirect', async () => {
  for (const status of [301, 302, 307, 308]) {
    const f = fakes(new Response(null, { status, headers: { Location: 'https://elsewhere.invalid/' } }), Response.json({ items: [] }));
    expect(await f.r.identify(blob, { kind: 'part' })).toEqual({ status: 'error', kind: 'error', upstream_status: status, error_class: 'redirect' });
    expect(f.calls).toHaveLength(1);
  }
  const opaque = Object.defineProperties(new Response(null, { status: 200 }), { type: { value: 'opaqueredirect' }, status: { value: 0 }, clone: { value() { return this; } } });
  const o = fakes(opaque);
  expect(await o.r.identify(blob, { kind: 'part' })).toEqual({ status: 'error', kind: 'error', upstream_status: 0, error_class: 'redirect' });
  expect(o.calls).toHaveLength(1);
});
test('every try has its own timeout signal', async () => {
  const f = fakes(new Response('', { status: 503 }), Response.json({ items: [] }));
  await f.r.identify(blob, { kind: 'part' });
  expect(f.calls.map((x) => x.init.signal)).toEqual([expect.any(AbortSignal), expect.any(AbortSignal)]);
  expect(f.calls[0].init.signal).not.toBe(f.calls[1].init.signal);
});
test('figs go to the fig endpoint; the crop is sent as multipart and nothing else', async () => {
  const f = fakes(Response.json({ items: [] }));
  await f.r.identify(blob, { kind: 'fig' });
  expect(f.calls[0].url).toBe('https://example.invalid/predict/figs/');
  const body = f.calls[0].init.body as FormData;
  expect(body).toBeInstanceOf(FormData); expect([...body.keys()]).toEqual(['query_image']);
  const sent = body.get('query_image') as File;
  expect(sent.name).toBe('crop.jpg'); expect(sent.type).toBe('image/jpeg');
  expect(new Uint8Array(await sent.arrayBuffer())).toEqual(new Uint8Array(await blob.arrayBuffer()));
});
test('only a JPEG crop of at most 300 KB is ever sent', async () => {
  for (const bad of [new Blob([]), new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])]), new Blob([new Uint8Array([0xff, 0xd8, 0xff]), new Uint8Array(300 * 1024)])]) {
    const f = fakes(Response.json({ items: [] }));
    expect(await f.r.identify(bad, { kind: 'part' })).toEqual({ status: 'error', kind: 'error', error_class: 'bad_crop' });
    expect(f.calls).toHaveLength(0);
  }
});
const items = (n: number) => ({ items: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: 'x'.repeat(100), type: 'part', score: 0.5 })) });
test('an oversized answer is refused as a generic naming error: by Content-Length, and while streaming when no length is sent', async () => {
  const big = JSON.stringify(items(3000)); expect(big.length).toBeGreaterThan(256 * 1024);
  const declared = fakes(new Response(big, { headers: { 'Content-Length': String(big.length), 'Content-Type': 'application/json' } }));
  expect(await declared.r.identify(blob, { kind: 'part' })).toEqual({ status: 'error', kind: 'error', upstream_status: 200, error_class: 'oversize' });
  let pulled = 0; const chunk = new TextEncoder().encode(' '.repeat(64 * 1024));
  const endless = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(chunk); } });
  const streamed = fakes(new Response(endless));
  expect(await streamed.r.identify(blob, { kind: 'part' })).toEqual({ status: 'error', kind: 'error', upstream_status: 200, error_class: 'oversize' });
  expect(pulled).toBeLessThan(10);
  const lying = new Response(big, { headers: { 'Content-Length': '10' } });
  expect(await readCapped(lying)).toBeNull();
});
test('an answer under the cap is read in full', async () => {
  const ok = JSON.stringify(items(5));
  expect(await readCapped(new Response(ok))).toBe(ok);
  const f = fakes(new Response(ok, { headers: { 'Content-Length': String(ok.length) } }));
  expect(await f.r.identify(blob, { kind: 'part' })).toMatchObject({ status: 'ok' });
});
test("redirects are not followed ('manual': the Workers runtime refuses 'error'); Retry-After is capped at 300 s", async () => {
  const f = fakes(Response.json({ items: [] }));
  await f.r.identify(blob, { kind: 'part' });
  expect(f.calls[0].init.redirect).toBe('manual');
  const g = fakes(new Response('', { status: 429, headers: { 'Retry-After': '3600' } }));
  expect(await g.r.identify(blob, { kind: 'part' })).toMatchObject({ kind: 'busy', retry_after_s: 300 });
});
test('the test network guard blocks the real namer', async () => {
  await expect(fetch('https://api.brickognize.com/predict/parts/', { method: 'POST' })).rejects.toThrow(/blocked outside network call/);
});
test('CI and the e2e servers never switch on the real namer', () => {
  const files = ['../../.github/workflows/ci.yml', 'web/playwright.config.js', 'tests/helpers/local-server.ts', 'wrangler.toml', '../../public/.dev.vars', '.dev.vars'];
  const settings = (f: string) => readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(#|\/\/)/.test(l)).join('\n');
  for (const f of files) if (existsSync(f)) expect(settings(f), f).not.toMatch(/RECOGNIZER["']?\s*[:=]\s*["']?brickognize/i);
  expect(readFileSync('tests/helpers/local-server.ts', 'utf8')).not.toMatch(/pickRecognizer|BrickognizeRecognizer/);
});
