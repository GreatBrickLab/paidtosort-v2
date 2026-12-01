// The public contract (contract/openapi.json, 0.2.0-draft1, platform job P): the rulings in slices/bricqer-shape-map.md,
// checked on the document itself. Live answers are checked through the API edge in the edge tests.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { REJECT_REASONS } from '../src/scanner/reject-reasons';
import { BRANCHED_409 } from '../src/platform/shape';
import { PUBLIC_SPEC as D, SPEC as INTERNAL } from './helpers/harness';

const METHODS = ['get', 'post', 'patch', 'put', 'delete'];
const ops = () => Object.entries<any>(D.paths).flatMap(([path, item]) => Object.entries<any>(item).filter(([m]) => METHODS.includes(m)).map(([method, op]) => ({ path, method, op })));
const S = D.components.schemas;
/** Every property name in every schema, response, example and request body. */
function keysIn(x: any, out: string[] = [], inExample = false): string[] {
  if (Array.isArray(x)) { for (const y of x) keysIn(y, out, inExample); return out; }
  if (!x || typeof x !== 'object') return out;
  for (const [k, v] of Object.entries<any>(x)) {
    if (k === 'properties') { out.push(...Object.keys(v)); for (const y of Object.values(v)) keysIn(y, out); continue; }
    if (k === 'required' && Array.isArray(v)) { out.push(...v); continue; }
    if (k === 'value' || k === 'example') { if (v && typeof v === 'object') keysIn({ properties: v }, out); continue; }
    keysIn(v, out, inExample);
  }
  return out;
}
const opBy = (id: string) => ops().find((o) => o.op.operationId === id)!;

test('version 0.2.0-draft1; every path singular with a trailing slash (openapi.json kept, O-1); app root and /me/', () => {
  expect(D.info.version).toBe('0.2.0-draft1');
  for (const p of Object.keys(D.paths)) expect(p === '/scanner/openapi.json' || p.endsWith('/'), p).toBe(true);
  expect(D.paths['/scanner/']?.get).toBeTruthy();
  expect(D.paths['/scanner/me/']?.get?.operationId).toBe('scannerGetMe');
  for (const old of ['/scanner/batches', '/scanner/cards/{card_id}', '/scanner/badges', '/scanner/finds', '/scanner/me', '/scanner/exports/{export_id}']) expect(D.paths[old], old).toBeUndefined();
  for (const p of Object.keys(D.paths)) expect(p, p).not.toMatch(/\/(batches|cards|badges|finds|exports|events|drawers|photos)\b/);
  expect(Object.keys(D.paths).length).toBe(Object.keys(INTERNAL.paths).length + 1);
});

test('no snake_case key anywhere in documented JSON; no `object` member; money as strings without Cents', () => {
  const keys = new Set(keysIn({ s: S, p: D.paths }));
  const snake = [...keys].filter((k) => /_/.test(k) && !/^[A-Z0-9_]+$/.test(k));
  expect(snake).toEqual([]);
  expect([...keys].filter((k) => /Cents$/.test(k))).toEqual([]);
  for (const [n, sc] of Object.entries<any>(S)) expect(sc.properties?.object, n).toBeUndefined();
  const money = ['estimatedValue', 'value', 'figValue', 'partOutValue'];
  const found: string[] = [];
  JSON.stringify(S, (k, v) => { if (money.includes(k) && v && typeof v === 'object' && !Array.isArray(v) && (v.type || v.anyOf || v.oneOf)) { found.push(k); const t = JSON.stringify(v); expect(t, k).toMatch(/"string"/); expect(t, k).not.toMatch(/"integer"/); } return v; });
  expect(found.length).toBeGreaterThan(0);
});

test('C2: no 401 and no WWW-Authenticate anywhere; every operation documents the one 403 body; Api-Key scheme', () => {
  const text = JSON.stringify(D);
  for (const { op } of ops()) for (const r of Object.values<any>(op.responses)) expect(Object.keys(r.headers ?? {}).map((h) => h.toLowerCase())).not.toContain('www-authenticate');
  expect(text).not.toMatch(/problem\+json/);
  for (const { method, path, op } of ops()) {
    expect(op.responses['401'], `${method} ${path}`).toBeUndefined();
    expect(op.responses['403'], `${method} ${path}`).toBeTruthy();
  }
  expect(text).toContain('Authentication credentials were not provided.');
  expect(D.components.securitySchemes.api_key).toMatchObject({ type: 'apiKey', in: 'header', name: 'Authorization' });
  expect(D.components.securitySchemes.api_key.description).toContain('Api-Key <key>');
  expect(text).not.toMatch(/Bearer/);
});

test('C8/C7: every error is application/json ScannerApiError with x-request-id; Retry-After on 429 and 503, and on 409 only for the write conflict', () => {
  for (const { method, path, op } of ops()) for (const [status, r] of Object.entries<any>(op.responses)) {
    if (Number(status) < 400) continue;
    const where = `${method} ${path} ${status}`;
    expect(Object.keys(r.content ?? {}), where).toEqual(['application/json']);
    expect(r.content['application/json'].schema.$ref, where).toBe('#/components/schemas/ScannerApiError');
    expect(r.headers?.['x-request-id'], where).toBeTruthy();
    expect(r.headers?.['X-Content-Type-Options'], where).toBeTruthy();
    if (['429', '503'].includes(status)) expect(r.headers?.['Retry-After'], where).toBeTruthy();
    if (status === '409') expect(r.headers?.['Retry-After']?.description ?? '', where).toMatch(/write conflict/);
  }
  const err = JSON.stringify(S.ScannerApiError);
  expect(err).toMatch(/detail/);
});

test('C6 / O-7 / O-8 / rulings 1-2: choices UPPER, protocol tokens kept (key.mode, tone, scopes, currency, formats)', () => {
  const lower: string[] = [];
  JSON.stringify({ S, P: D.paths }, (_k, v) => { if (v && typeof v === 'object' && Array.isArray(v.enum)) for (const e of v.enum) if (typeof e === 'string' && /[a-z]/.test(e)) lower.push(e); return v; });
  const allowed = new Set(['qty', 'colorId', 'pick', 'partNo', 'note', 'test', 'live', 'private, no-store', 'nosniff', 'USD', 'true', 'Cookie, Authorization'].concat(lower.filter((e) => /:/.test(e) || /^[a-z]$/.test(e) || /^(bsx|csv|json)$/.test(e) || /^(info|attention|success|rare|wanted)$/.test(e) || /^gbl-|^v\d/.test(e))));
  expect(lower.filter((e) => !allowed.has(e))).toEqual([]);
  expect(S.ScannerMe.properties.key.properties.mode.enum).toEqual(['test', 'live']);
  expect(S.ScannerMe.properties.user.properties.role.enum).toEqual(['SORTER', 'TEAM', 'ADMIN', 'PENDING']);
  expect(S.ScannerMe.properties.storeKnown.type).toBe('boolean');
  expect(S.ScannerBadge.enum.every((b: string) => b === b.toUpperCase())).toBe(true);
});

test('include[] and expand[] choices are UPPER; O-9: event types are scanner:camelVerb', () => {
  let seen = 0;
  for (const { op } of ops()) for (const p of op.parameters ?? []) if (/^(include|expand)(\[\])?$/.test(p.name)) {
    seen++; const en = p.schema?.items?.enum ?? p.schema?.enum ?? [];
    for (const e of en) expect(e).toBe(e.toUpperCase());
  }
  expect(seen).toBeGreaterThan(0);
  for (const t of S.ScannerEventType.enum) expect(t).toMatch(/^scanner:[a-z][A-Za-z]*$/);
});

test('lists: `page` only (no page_size, cursor or limit), page envelope; O-3 seq__gt replaces after_seq', () => {
  for (const { method, path, op } of ops()) for (const p of op.parameters ?? []) expect(['page_size', 'cursor', 'limit', 'after_seq'], `${method} ${path}`).not.toContain(p.name);
  for (const id of ['scannerListBatches', 'scannerListBatchEvents', 'scannerListDrawers', 'scannerListCards', 'scannerListFinds']) expect(opBy(id).op.parameters.some((p: any) => p.name === 'page'), id).toBe(true);
  const env = S.ScannerBatchList;
  expect(Object.keys(env.properties)).toEqual(expect.arrayContaining(['page', 'results']));
  expect(Object.keys(env.properties.page.properties)).toEqual(expect.arrayContaining(['count', 'number', 'size', 'links']));
  expect(opBy('scannerListBatchEvents').op.parameters.some((p: any) => p.name === 'seq__gt')).toBe(true);
  expect(JSON.stringify(D)).not.toMatch(/after_seq|page_size|next_cursor|has_more/);
});

test('ruling 5: each of the six branched 409s is documented with its field key on its operations', () => {
  for (const [code, b] of Object.entries(BRANCHED_409)) {
    const name = code.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const targets = b.ops === 'writes' ? ops().filter((o) => ['post', 'patch'].includes(o.method) && o.op.responses['409']).map((o) => o.op.operationId) : b.ops;
    expect(targets.length, code).toBeGreaterThan(0);
    for (const id of targets) {
      const ex = opBy(id)?.op.responses['409']?.content['application/json'].examples?.[name];
      expect(ex, `${code} on ${id}`).toBeTruthy();
      if (b.key) expect(Object.keys(ex.value), `${code} on ${id}`).toEqual([b.key]);
      else expect(Object.keys(ex.value), code).toEqual(['detail']);
    }
  }
  expect(Object.keys(BRANCHED_409).sort()).toEqual(['cards_undecided', 'fig_in_flight', 'open_batch_exists', 'pieces_decided', 'retry_not_needed', 'write_conflict']);
});

test('ruling 5: no operation has two 409s with the same field key, and every other 409 is detail only', () => {
  for (const { method, path, op } of ops()) {
    const exs = op.responses['409']?.content['application/json'].examples ?? {};
    const keys = Object.values<any>(exs).map((e) => Object.keys(e.value)[0]).filter((k) => k !== 'detail');
    expect(new Set(keys).size, `${method} ${path}: ${keys}`).toBe(keys.length);
  }
});

test('ruling 3 / ruling 4: ambiguous credentials is a 400 non-field list; Idempotency-Key is the field key for 400 and 422', () => {
  const text = JSON.stringify(D);
  expect(text).toMatch(/400 non-field list/);
  expect(text).toMatch(/Idempotency-Key/);
  const write = opBy('scannerCreateBatch').op;
  for (const s of ['400', '422']) expect(JSON.stringify(write.responses[s] ?? {}), s).toMatch(/Idempotency-Key/);
});

test('QA N1 / N2: badges and badgeDetails are in the same order; the badge ETag is an opaque validator that may be weak', () => {
  const card = JSON.stringify(S.ScannerCard);
  expect(card).toMatch(/`badgeDetails\[i\]\.id` is `badges\[i\]`/);
  const etag = JSON.stringify(opBy('scannerListBadges').op.responses['200'].headers.ETag);
  expect(etag).toMatch(/opaque validator/); expect(etag).toMatch(/weak/);
});

test('F4 (#66 review): the published document has no stored event names, no x-payload-by-type and no old plural paths', () => {
  const text = readFileSync(new URL('../contract/openapi.json', import.meta.url), 'utf8');
  expect(text.match(/\b(?:batch|drawer|photo|card)\.[a-z]+(?:_[a-z]+)*\b/g)).toBeNull(); // card.added, card.edited, ...
  expect(text).not.toContain('x-payload-by-type');
  expect(text.match(/\/scanner\/(?:badges|batches|cards|finds|exports|drawers|photos|events)\b/g)).toBeNull();
  expect(text.match(/\/scanner\/me\b(?!\/)/g)).toBeNull();
  const types = (S.ScannerAppendEventsRequest as any).properties.events.items.properties.type;
  expect(types.enum).toEqual(['scanner:batchRenamed', 'scanner:batchNoted', 'scanner:drawerOpened', 'scanner:photoTaken', 'scanner:cardEdited', 'scanner:cardDecided', 'scanner:cardReopened']);
  expect(Object.keys((S.ScannerEvent as any).properties.payload['x-payload-by-event'])).toEqual(['scanner:cardAdded', 'scanner:cardEdited']);
});

test('N4 / N5 (#66 review): outbox reasons are one extensible UPPER enum; card.edited names fields by their public names', () => {
  const reason = (S.ScannerAppendEventsResponse as any).properties.rejected.items.properties.reason;
  expect(reason['x-extensible']).toBe(true);
  expect(reason.enum).toEqual(REJECT_REASONS.map((r) => r.toUpperCase()));
  expect((S.ScannerCardEditedPayload as any).properties.field.enum).toEqual(['qty', 'colorId', 'pick', 'partNo', 'note']);
});

test('descriptions carry no error codes, no 401, no snake field names and no vendor names', () => {
  const text = JSON.stringify(D);
  for (const code of ['invalid_request', 'not_found', 'forbidden', 'unauthenticated', 'api_key_invalid', 'rate_limited', 'notFinished', 'invalidRequest']) expect(text, code).not.toContain(`\`${code}\``);
  expect(text).not.toMatch(/\b401\b/);
  expect(text).not.toMatch(/Bricqer|BrickLink|BrickOwl|Brickognize|Rebrickable/i);
});
