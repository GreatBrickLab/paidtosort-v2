// The naming adapter on the real Workers runtime (workerd, through Miniflare), with every outside call answered by a mock.
// Node's fetch accepted redirect: 'error', which workerd refuses, so the preview's naming broke while every Node test passed.
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare, type Request as MfRequest, supportedCompatibilityDate } from 'miniflare';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

const toml = readFileSync('wrangler.toml', 'utf8');
// Ours, or the newest this workerd knows when ours is newer (as wrangler does locally).
const ours = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml)![1];
const compatibilityDate = ours < supportedCompatibilityDate ? ours : supportedCompatibilityDate;
const compatibilityFlags = JSON.parse(/^compatibility_flags\s*=\s*(\[.*\])/m.exec(toml)![1]) as string[];

type Seen = { url: string; method: string; type: string; parts: string[] };
let seen: Seen[] = []; let answers: (() => Response)[] = [];
let mf: Miniflare;

beforeAll(async () => {
  const out = await build({ entryPoints: ['tests/helpers/workerd-namer.ts'], bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', write: false, logLevel: 'silent' });
  mf = new Miniflare({
    modules: true, script: out.outputFiles[0].text, compatibilityDate, compatibilityFlags,
    // Every fetch the Worker makes lands here instead of the network.
    outboundService: async (req: MfRequest) => {
      const form = req.method === 'POST' ? await req.formData() : null;
      seen.push({ url: req.url, method: req.method, type: req.headers.get('content-type')?.split(';')[0] ?? '', parts: form ? [...form.keys()] : [] });
      const next = answers.shift();
      return next ? next() : new Response('no answer queued', { status: 500 });
    },
  });
});
afterAll(async () => { await mf?.dispose(); });
beforeEach(() => { seen = []; answers = []; });
const name = async (kind = 'part') => (await mf.dispatchFetch(`http://namer.test/?kind=${kind}`)).json() as Promise<Record<string, unknown>>;

test("workerd refuses redirect: 'error' (the option that broke the preview) and accepts 'manual'", async () => {
  expect(await (await mf.dispatchFetch('http://namer.test/?redirect=error')).json()).toMatchObject({ threw: 'TypeError', message: expect.stringMatching(/Invalid redirect value/) });
  answers = [() => new Response('ok')];
  expect(await (await mf.dispatchFetch('http://namer.test/?redirect=manual')).json()).toEqual({ status: 200 });
});

test('a crop is named on workerd: one multipart POST of the crop', async () => {
  answers = [() => Response.json({ items: [{ id: '3023', name: 'Plate 1 x 2', type: 'part', score: 0.9 }] })];
  expect(await name()).toEqual({ status: 'ok', candidates: [{ part_no: '3023', name: 'Plate 1 x 2', item_type: 'P', score: 0.9 }] });
  expect(seen).toEqual([{ url: 'https://api.brickognize.com/predict/parts/', method: 'POST', type: 'multipart/form-data', parts: ['query_image'] }]);
});

test('on workerd a redirect is a naming error at once, never followed or retried', async () => {
  answers = [() => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.invalid/' } }), () => Response.json({ items: [] })];
  expect(await name('fig')).toEqual({ status: 'error', kind: 'error', upstream_status: 302, error_class: 'redirect' });
  expect(seen.map((s) => s.url)).toEqual(['https://api.brickognize.com/predict/figs/']);
});

test('on workerd a 503 is tried once more; a 429 is not', async () => {
  answers = [() => new Response('', { status: 503 }), () => Response.json({ items: [] })];
  expect(await name()).toEqual({ status: 'none' });
  expect(seen).toHaveLength(2);
  seen = []; answers = [() => new Response('', { status: 429, headers: { 'Retry-After': '9' } })];
  expect(await name()).toEqual({ status: 'error', kind: 'busy', retry_after_s: 9, upstream_status: 429, error_class: 'busy' });
  expect(seen).toHaveLength(1);
});
