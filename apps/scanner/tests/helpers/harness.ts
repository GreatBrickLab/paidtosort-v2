// Test harness: the real app + a real local D1 (Miniflare, in memory) + fake auth + stub recognizer + contract checks.
// Nothing here touches a network, a real database, or the real recognizer.
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { jpegHeader } from '../../src/scanner/crop';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { expect } from 'vitest';
import { createApp, createPublicApp } from '../../src/app';
import { FixtureCatalog } from '../../src/scanner/adapters/catalog';
import type { Principal } from '../../src/platform/auth';
import { FakeLocalVerifier } from './fake-auth';
import { SESSION_COOKIE } from '../../src/platform/security';
import { rand } from '../../src/platform/ids';
import { StubRecognizer } from './stub-recognizer';
import { PEOPLE, type Who, loadSchema } from './people';

/** The internal layer's document (contract/internal.json): what the views answer before the API edge (src/platform/shape.ts). */
export const SPEC = JSON.parse(readFileSync(new URL('../../contract/internal.json', import.meta.url), 'utf8'));
/** The public contract (contract/openapi.json, 0.2.0-draft1). */
export const PUBLIC_SPEC = JSON.parse(readFileSync(new URL('../../contract/openapi.json', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: 'spec', components: SPEC.components });
ajv.addSchema({ $id: 'pub', components: PUBLIC_SPEC.components });
export const publicCovered = new Set<string>(); // "operationId status" through the edge
export const covered = new Set<string>(); // "operationId status"

export { PEOPLE, type Who } from './people';

export async function setup(opts: { limit?: number; perMinute?: number; globalPerMinute?: number; globalPerHour?: number; eventsPerBatch?: number; writeAttempts?: number; purgeChance?: number; defaults?: boolean; defaultRecognizer?: boolean; defaultCatalog?: boolean; env?: Record<string, string>; now?: () => Date; stores?: import('../../src/scanner/tenant').StoreRegistry; people?: Record<string, Principal>; rateLimit?: import('../../src/platform/ratelimit').RateLimitHook } = {}) {
  const mf = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response(null) } }', d1Databases: ['DB'] });
  const db = await mf.getD1Database('DB');
  await loadSchema(db);
  const tokens: Record<string, Principal> = {}; const tokenOf = {} as Record<Who, string>;
  for (const [k, v] of Object.entries({ ...PEOPLE, ...opts.people })) { const t = `pts_test_${rand(32).replace(/[^A-Za-z0-9]/g, 'x')}`; tokens[t] = v; tokenOf[k as Who] = t; }
  const recognizer = new StubRecognizer();
  const logs: Record<string, unknown>[] = [];
  // `defaults: true` builds the app exactly as shipped (PreviewVerifier with no preview env = refuse all, no recognizer configured): nothing injected.
  const verifier = new FakeLocalVerifier(tokens);
  const overrides = () => (opts.defaults ? { log: (l: Record<string, unknown>) => logs.push(l) } : ({ verifier, deps: { ...(opts.defaultCatalog ? {} : { catalog: new FixtureCatalog() }), ...(opts.defaultRecognizer ? {} : { recognizer }), identifyHourlyLimit: opts.limit ?? 100, identifyPerMinuteLimit: opts.perMinute ?? 20,
    identifyGlobalPerMinute: opts.globalPerMinute, identifyGlobalPerHour: opts.globalPerHour, eventsPerBatch: opts.eventsPerBatch, writeAttempts: opts.writeAttempts, identifyPurgeChance: opts.purgeChance ?? 0,
    now: opts.now, rateLimit: opts.rateLimit, ...(opts.stores ? { stores: opts.stores } : {}) }, log: (l: Record<string, unknown>) => logs.push(l) }) as Parameters<typeof createApp>[0]);
  const make = () => createApp({ ...overrides(), testDirect: true }); // the internal layer, called directly (tests only)
  const pub = createPublicApp(overrides());
  // app2 = a second isolate on the same D1 (its own in-memory per-batch queue), for cross-isolate race tests.
  const app = make(); const app2 = make();
  const env = { DB: db, ...opts.env };

  async function call(who: Who | (string & {}) | null, method: string, path: string, o: { body?: unknown; form?: FormData; raw?: BodyInit; key?: string | null; headers?: Record<string, string>; host?: string; app?: 1 | 2; via?: 'key' | 'cookie' } = {}) {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (who && o.via === 'cookie') headers.cookie = `${SESSION_COOKIE}=${(tokenOf as Record<string, string>)[who]}`;
    else if (who) headers.authorization = `Bearer ${(tokenOf as Record<string, string>)[who]}`;
    if (['POST', 'PATCH'].includes(method) && o.key !== null) headers['idempotency-key'] = o.key ?? `k-${rand(16)}`;
    let body: BodyInit | undefined;
    if (o.raw !== undefined) body = o.raw; else if (o.form) body = o.form; else if (o.body !== undefined) { body = JSON.stringify(o.body); headers['content-type'] = 'application/json'; }
    const init: RequestInit & { duplex?: 'half' } = { method, headers, body };
    if (body instanceof ReadableStream) init.duplex = 'half';
    const res = await (o.app === 2 ? app2 : app).request(o.host ? `https://${o.host}/api/v1${path}` : `/api/v1${path}`, init, env);
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, headers: res.headers, text, json };
  }
  /**
   * The public API (platform job P): the same app behind the edge. `via: 'key'` (default) sends `Authorization: Api-Key <key>`;
   * `via: 'bearer'` sends the old scheme; `via: 'cookie'` the session cookie. Paths are public (`/scanner/batch/`).
   */
  async function callPublic(who: Who | (string & {}) | null, method: string, path: string, o: { body?: unknown; form?: FormData; raw?: BodyInit; key?: string | null; headers?: Record<string, string>; host?: string; via?: 'key' | 'cookie' | 'bearer' } = {}) {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    const tok = who ? (tokenOf as Record<string, string>)[who] : undefined;
    if (who && o.via === 'cookie') headers.cookie = `${SESSION_COOKIE}=${tok}`;
    else if (who && o.via === 'bearer') headers.authorization = `Bearer ${tok}`;
    else if (who) headers.authorization = `Api-Key ${tok}`;
    if (['POST', 'PATCH'].includes(method) && o.key !== null) headers['idempotency-key'] = o.key ?? `k-${rand(16)}`;
    let body: BodyInit | undefined;
    if (o.raw !== undefined) body = o.raw; else if (o.form) body = o.form; else if (o.body !== undefined) { body = JSON.stringify(o.body); headers['content-type'] = 'application/json'; }
    const res = await pub.fetch(new Request(`https://${o.host ?? 'scanner.test'}/api/v1${path}`, { method, headers, body }), env);
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, headers: res.headers, text, json };
  }
  return { mf, db, app, env, call, callPublic, pub, recognizer, verifier, logs, tokenOf, close: () => mf.dispose() };
}
export type H = Awaited<ReturnType<typeof setup>>;

/** Asserts the answer matches contract/internal.json for that operation and status, and records coverage. */
export function conforms(r: { status: number; headers: Headers; json: any; text: string }, method: string, template: string) {
  const op = SPEC.paths[template]?.[method.toLowerCase()];
  expect(op, `${method} ${template} is in the contract`).toBeTruthy();
  const resp = op.responses[String(r.status)];
  expect(resp, `${method} ${template} documents status ${r.status} (body: ${r.text.slice(0, 300)})`).toBeTruthy();
  const ctype = (r.headers.get('content-type') ?? '').split(';')[0];
  const media = resp.content?.[ctype];
  expect(media, `${method} ${template} ${r.status} documents ${ctype}`).toBeTruthy();
  if (media.schema && (ctype.includes('json'))) {
    const validate = ajv.compile(wrap(media.schema));
    const okv = validate(r.json);
    expect(okv, `${method} ${template} ${r.status} matches the contract: ${ajv.errorsText(validate.errors)}`).toBe(true);
  }
  expect(r.headers.get('x-request-id')).toMatch(/^req_/);
  covered.add(`${op.operationId} ${r.status}`);
  return r;
}
const wrap = (schema: any, id = 'spec') => JSON.parse(JSON.stringify(schema).replace(/"#\/components\//g, `"${id}#/components/`));

/** Asserts a public answer matches contract/openapi.json (0.2.0-draft1) for that public template and status. */
export function conformsPublic(r: { status: number; headers: Headers; json: any; text: string }, method: string, template: string) {
  const op = PUBLIC_SPEC.paths[template]?.[method.toLowerCase()];
  expect(op, `${method} ${template} is in the public contract`).toBeTruthy();
  const resp = op.responses[String(r.status)];
  expect(resp, `${method} ${template} documents status ${r.status} (body: ${r.text.slice(0, 300)})`).toBeTruthy();
  const ctype = (r.headers.get('content-type') ?? '').split(';')[0];
  const media = resp.content?.[ctype];
  expect(media, `${method} ${template} ${r.status} documents ${ctype}`).toBeTruthy();
  if (media?.schema && ctype.includes('json')) {
    const validate = ajv.compile(wrap(media.schema, 'pub'));
    expect(validate(r.json), `${method} ${template} ${r.status} matches the public contract: ${ajv.errorsText(validate.errors)} (body: ${r.text.slice(0, 300)})`).toBe(true);
  }
  expect(r.headers.get('x-request-id')).toMatch(/^req_/);
  publicCovered.add(`${op.operationId} ${r.status}`);
  return r;
}

/** A test crop: a tiny JPEG header (w x h) whose comment carries the stub directive; `size` pads it to that many bytes. */
export const crop = (directive = '', size = 0, px: [number, number] = [320, 240]) => {
  const fd = new FormData();
  const head = jpegHeader(px[0], px[1], directive ? `STUB:${directive} ` : 'jpegbytes');
  const bytes = new Uint8Array(Math.max(size, head.length)).fill(65); bytes.set(head);
  fd.append('crop', new File([bytes], 'crop.jpg', { type: 'image/jpeg' }));
  return fd;
};
export const cardForm = (meta: Record<string, unknown> = {}, directive = '', size = 0) => { const fd = crop(directive, size); fd.append('meta', JSON.stringify(meta)); return fd; };

/** A sorter's open batch with one drawer and one photo of 5 boxes. */
export async function batchWithDrawer(h: H, who: Who = 'sorterA', condition: 'U' | 'N' = 'U') {
  const b = await h.call(who, 'POST', '/scanner/batches', { body: { condition } });
  expect(b.status, b.text).toBe(201);
  const d = await h.call(who, 'POST', `/scanner/batches/${b.json.id}/drawers`, { body: { code: 'test-a1' } });
  expect(d.status, d.text).toBe(201);
  const ph = await h.call(who, 'POST', `/scanner/batches/${b.json.id}/photos`, { body: { boxes: 5 } });
  expect(ph.status, ph.text).toBe(201);
  return { batch: b.json, photo: ph.json };
}
export async function addCard(h: H, batchId: string, directive = '', meta: Record<string, unknown> = {}, who: Who = 'sorterA') {
  return h.call(who, 'POST', `/scanner/batches/${batchId}/cards`, { form: cardForm(meta, directive) });
}
