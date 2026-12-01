// The public API edge (platform job P). Every public request goes through here; the internal app (createApp) keeps its
// internal names and behavior and is never reachable by its old paths. The same rules as the public contract
// (shape.ts publicDoc) are applied to live traffic:
//   paths  singular with a trailing slash (old paths are a JSON 404), app root, OPTIONS metadata + Allow, HEAD on every GET
//   auth   `Authorization: Api-Key <key>`; any other scheme is a bad key; one 403 not-authenticated body, no 401 (C2)
//   query  `seq__gt`; choices UPPER_CASE, no folding (O-7); `?page=N` lists with one COUNT
//   bodies camelCase in, internal snake_case to the views (publicBody, after auth and the body guards: A&S M1)
//   output camelCase, no `object`, money strings, UPPER choices, scanner:camel events, store-offset times, page envelope
//   errors DRF bodies (O-5): the six branched 409s keyed (ruling 5), Retry-After only on 409 write_conflict, 429 and 503
//   logs   a 403 "not allowed" logs its reason as `denied_by` against x-request-id; the body never says it (C3)
import type { Context, MiddlewareHandler } from 'hono';
import { newId } from './ids';
import { problem } from './problem';
import { applyStandardHeaders, hasSessionCookie } from './security';
import { AMBIGUOUS, BRANCHED_409, NOT_AUTHENTICATED, NOT_FOUND, NO_PERMISSION, PAGE_SIZE, camel, newPath, publicEnum, upper } from './shape';

type J = Record<string, any>;
type Inner = (req: Request, env: unknown, ctx?: unknown) => Response | Promise<Response>;
const API = '/api/v1';
/** Per-request edge context, handed to the internal app on a symbol key of its env (never readable from a request). */
export const EDGE = Symbol('pts-edge');
interface EdgeCtx { op: Op; spec: J; tz?: string; choice: Map<string, string> }
interface Op { method: string; tpl: string; pub: string; re: RegExp; params: string[]; id: string; op: J; paged: boolean }

/** Free-text machine codes that are UPPER_CASE publicly (the outbox rejection reasons). */
export const REASON_CODE = /AppendEventsResponse\.rejected\[\]\.reason$/;
const MONEY_RE = /^-?\d+\.\d{2}$/;
/** A request value inside an error message: at most 64 characters, control characters removed (A&S P condition 2). */
export const safeEcho = (v: string) => v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').slice(0, 64);
const choiceText = (v: string) => `"${safeEcho(v)}" is not a valid choice.`;
const snake = (k: string) => k.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);
/** `scanner:cardPartedOut` -> `card.parted_out` (the inverse of eventNew, O-9). */
export const eventOld = (v: string) => { const m = /^scanner:([a-z]+)([A-Z][A-Za-z]*)$/.exec(v); return m ? `${m[1]}.${snake(m[2][0].toLowerCase() + m[2].slice(1))}` : null; };
const money = (cents: number) => { const neg = cents < 0; const a = Math.abs(cents); return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`; };
const cents = (s: string) => { const neg = s.startsWith('-'); const [w, f] = s.replace('-', '').split('.'); const n = Number(w) * 100 + Number(f); return neg ? -n : n; };

/** ISO time with the store's UTC offset (§5.4): 2026-11-30T12:41:00Z -> 2026-11-30T06:41:00-06:00. */
export function storeTime(iso: string, tz?: string): string {
  const d = new Date(iso);
  if (!tz || Number.isNaN(d.getTime())) return iso;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset' })
    .formatToParts(d).map((p) => [p.type, p.value]));
  const off = /GMT([+-]\d{2}:\d{2})?/.exec(parts.timeZoneName ?? '')?.[1] ?? '+00:00';
  const ms = d.getUTCMilliseconds() ? `.${String(d.getUTCMilliseconds()).padStart(3, '0')}` : '';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${ms}${off}`;
}

function buildOps(spec: J): Op[] {
  const ops: Op[] = [];
  for (const [tpl, item] of Object.entries<J>(spec.paths ?? {})) for (const [method, op] of Object.entries<J>(item)) {
    if (!op?.operationId) continue;
    const pub = newPath(tpl); const params: string[] = [];
    const re = new RegExp(`^${pub.replace(/[.]/g, '\\.').replace(/\{([^}]+)\}/g, (_, n: string) => { params.push(n); return '([^/]+)'; })}$`);
    const paged = (op.parameters ?? []).some((p: J) => p.in === 'query' && p.name === 'page');
    ops.push({ method: method.toUpperCase(), tpl, pub, re, params, id: op.operationId, op, paged });
  }
  return ops;
}

/** Resolves a $ref; a component starts a new `where` (the schema path publicEnum reads, as in publicDoc). */
function deref(spec: J, s: J, where: string): [J, string] {
  let w = where; let x = s;
  for (let i = 0; x?.$ref && i < 10; i++) { const n = String(x.$ref).split('/').pop()!; x = spec.components?.schemas?.[n]; w = n; }
  return [x ?? {}, w];
}
function branches(spec: J, s: J, where: string): [J, string][] {
  const [b, w] = deref(spec, s, where);
  const out: [J, string][] = [[b, w]];
  for (const k of ['allOf', 'anyOf', 'oneOf']) for (const y of b[k] ?? []) out.push(...branches(spec, y, w));
  return out;
}
/** Field name -> internal choice values, for free-form event payloads. */
function payloadChoices(spec: J): Map<string, string[]> {
  const m = new Map<string, Set<string>>();
  const walk = (s: J, depth = 0) => {
    if (!s || typeof s !== 'object' || depth > 8) return;
    for (const [k, v] of Object.entries<J>(s.properties ?? {})) {
      const [b] = deref(spec, v, k);
      const en = [b, ...(b.anyOf ?? []), ...(b.oneOf ?? [])].map((x) => deref(spec, x, k)[0]).flatMap((x) => (Array.isArray(x.enum) ? x.enum : []));
      if (en.length) for (const e of en) if (typeof e === 'string') (m.get(k) ?? m.set(k, new Set()).get(k)!).add(e);
      walk(b, depth + 1);
    }
  };
  for (const s of Object.values<J>(spec.components?.schemas ?? {})) walk(s);
  return new Map([...m].map(([k, v]) => [k, [...v]]));
}

// ---------- output: internal JSON -> public JSON ----------
function deepCamel(v: any, choices: Map<string, string[]>, key = ''): any {
  if (Array.isArray(v)) return v.map((x) => deepCamel(x, choices, key));
  if (v && typeof v === 'object') {
    const o: J = {};
    for (const [k, x] of Object.entries(v)) {
      if (k.endsWith('_cents') && typeof x === 'number') { o[camel(k.slice(0, -6))] = money(x); continue; }
      o[camel(k)] = k === 'field' && typeof x === 'string' ? camel(x) : deepCamel(x, choices, k); // card.edited names a field
    }
    return o;
  }
  if (typeof v === 'string' && choices.get(key)?.includes(v)) return publicEnum(`payload.${key}`, v);
  return v;
}
function toPublic(spec: J, v: any, s: J, where: string, x: { tz?: string; choices: Map<string, string[]> }): any {
  if (v === null || v === undefined) return v;
  const bs = branches(spec, s, where);
  if (Array.isArray(v)) { const it = bs.find(([b]) => b.items); return it ? v.map((y) => toPublic(spec, y, it[0].items, `${it[1]}[]`, x)) : deepCamel(v, x.choices); }
  if (typeof v === 'object') {
    const props: Record<string, [J, string]> = {}; let addl: [J, string] | null = null; let byType: J | null = null;
    for (const [b, w] of bs) { for (const [k, sub] of Object.entries<J>(b.properties ?? {})) props[k] ??= [sub, `${w}.${k}`]; if (b.additionalProperties && typeof b.additionalProperties === 'object' && !addl) addl = [b.additionalProperties, `${w}{}`]; if (b['x-payload-by-type']) byType = b['x-payload-by-type']; }
    if (byType && typeof v.type === 'string') { /* handled by the parent through payload */ }
    const o: J = {};
    for (const [k, y] of Object.entries<any>(v)) {
      if (k === 'object') continue; // §5.2
      if (k.endsWith('_cents')) { o[camel(k.slice(0, -6))] = typeof y === 'number' ? money(y) : y; continue; }
      const p = props[k];
      if (k === 'payload' && p) {
        const [pb] = deref(spec, p[0], p[1]); const typed = pb['x-payload-by-type']?.[v.type];
        o.payload = typed ? toPublic(spec, y, typed, 'payload', x) : deepCamel(y, x.choices);
        continue;
      }
      o[camel(k)] = p ? toPublic(spec, y, p[0], p[1], x) : addl ? toPublic(spec, y, addl[0], addl[1], x) : deepCamel(y, x.choices, k);
    }
    return o;
  }
  if (typeof v === 'string') {
    if (REASON_CODE.test(where)) return upper(v);
    for (const [b, w] of bs) if (Array.isArray(b.enum) && b.enum.includes(v)) return publicEnum(w, v);
    if (bs.some(([b]) => b.format === 'date-time')) return storeTime(v, x.tz);
  }
  return v;
}
function envelope(body: J, url: URL, number: number): J {
  const { data, has_more: more, count, ...extras } = body;
  const link = (n: number) => { const u = new URL(url); u.searchParams.set('page', String(n)); return u.toString(); };
  return { page: { count: count ?? data.length, number, size: PAGE_SIZE, links: { next: more ? link(number + 1) : null, previous: number > 1 ? link(number - 1) : null } }, ...extras, results: data };
}

// ---------- input: public JSON -> internal JSON (inside the app, after auth and the body guards) ----------
function toInternal(spec: J, v: any, s: J, where: string, path: string, errs: { field: string; message: string }[], choices: Map<string, string[]>): any {
  if (v === null || v === undefined) return v;
  const bs = branches(spec, s, where);
  if (Array.isArray(v)) { const it = bs.find(([b]) => b.items); return it ? v.map((y, i) => toInternal(spec, y, it[0].items, `${it[1]}[]`, `${path}.${i}`, errs, choices)) : v; }
  if (v && typeof v === 'object') {
    const props: Record<string, [string, J, string]> = {};
    let free = false;
    for (const [b, w] of bs) { for (const [k, sub] of Object.entries<J>(b.properties ?? {})) props[k.endsWith('_cents') ? camel(k.slice(0, -6)) : camel(k)] ??= [k, sub, `${w}.${k}`]; if (b.additionalProperties && typeof b.additionalProperties === 'object' && !Object.keys(b.properties ?? {}).length) free = true; }
    const o: J = {};
    for (const [k, y] of Object.entries<any>(v)) {
      const p = props[k];
      if (!p) { o[free ? snakeDeepKey(k) : snake(k)] = free ? snakeDeep(y, choices, snake(k)) : y; continue; }
      const [ik, sub, w] = p; const at = path ? `${path}.${ik}` : ik;
      if (ik.endsWith('_cents')) { if (typeof y === 'string' && MONEY_RE.test(y)) o[ik] = cents(y); else { errs.push({ field: at, message: 'A valid amount with 2 decimals is required.' }); o[ik] = y; } continue; }
      if (ik === 'type' && /events/.test(w) && typeof y === 'string') { o[ik] = eventOld(y) ?? `unknown:${safeEcho(y)}`.slice(0, 40); continue; }
      o[ik] = ik === 'payload' ? snakeDeep(y, choices) : toInternal(spec, y, sub, w, at, errs, choices);
    }
    return o;
  }
  if (typeof v === 'string') {
    const en = bs.filter(([b]) => Array.isArray(b.enum));
    if (en.length) {
      for (const [b, w] of en) for (const iv of b.enum) if (typeof iv === 'string' && publicEnum(w, iv) === v) return iv;
      errs.push({ field: path, message: choiceText(v) });
    }
  }
  return v;
}
const snakeDeepKey = (k: string) => snake(k);
function snakeDeep(v: any, choices: Map<string, string[]>, key = ''): any {
  if (Array.isArray(v)) return v.map((x) => snakeDeep(x, choices, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [snake(k), k === 'field' && typeof x === 'string' ? snake(x) : snakeDeep(x, choices, snake(k))]));
  if (typeof v === 'string') { const iv = choices.get(key)?.find((c) => publicEnum(`payload.${key}`, c) === v); if (iv) return iv; }
  return v;
}

const edgeOf = (c: Context): EdgeCtx | undefined => (c.env as J | undefined)?.[EDGE as never];
/**
 * Inside the app, after auth, the role and store steps and the body guards (A&S M1: a signed-out caller's body is never
 * read): turns a public JSON or form body into internal names, and records the store's time zone for the answer.
 * Does nothing for a request that did not come through the edge (the internal layer's own tests).
 */
export const publicBody: MiddlewareHandler = async (c, next) => {
  const e = edgeOf(c);
  if (!e) return next();
  try { const s = c.get('scanner_store' as never) as { time_zone?: string } | undefined; e.tz = s?.time_zone; } catch { /* no store (lenient /me) */ }
  const raw = c.req.raw;
  if (!['POST', 'PATCH', 'PUT'].includes(c.req.method) || !raw.body) return next();
  const ctype = (c.req.header('content-type') ?? '').toLowerCase();
  const content = e.op.op.requestBody?.content ?? {};
  const errs: { field: string; message: string }[] = [];
  const choices = payloadChoices(e.spec);
  if (ctype.startsWith('application/json') && content['application/json']) {
    let body: unknown;
    try { body = JSON.parse(await raw.clone().text()); } catch { throw problem(400, 'invalid_request', { detail: 'JSON parse error.' }); }
    const out = toInternal(e.spec, body, content['application/json'].schema, e.op.id, '', errs, choices);
    if (errs.length) throw problem(400, 'invalid_request', { errors: errs.map((x) => ({ field: `json.${x.field}`, message: x.message })) });
    const headers = new Headers(raw.headers); headers.delete('content-length');
    (c.req as { raw: Request }).raw = new Request(raw.url, { method: raw.method, headers, body: JSON.stringify(out) });
  } else if (ctype.startsWith('multipart/form-data') && content['multipart/form-data']) {
    const [form] = deref(e.spec, content['multipart/form-data'].schema, e.op.id);
    const fd = await raw.clone().formData(); const out = new FormData();
    const names: Record<string, string> = {}; for (const k of Object.keys(form.properties ?? {})) names[camel(k)] = k;
    for (const [k, v] of fd.entries()) {
      const ik = names[k] ?? snake(k);
      const meta = form.properties?.[ik]?.contentSchema;
      if (typeof v === 'string' && meta) {
        let parsed: unknown; try { parsed = JSON.parse(v); } catch { out.append(ik, v); continue; }
        const conv = toInternal(e.spec, parsed, meta, e.op.id, ik, errs, choices); out.append(ik, JSON.stringify(conv));
      } else out.append(ik, v as never);
    }
    if (errs.length) throw problem(400, 'invalid_request', { errors: errs.map((x) => ({ field: `form.${x.field}`, message: x.message })) });
    const headers = new Headers(raw.headers); headers.delete('content-length'); headers.delete('content-type');
    (c.req as { raw: Request }).raw = new Request(raw.url, { method: raw.method, headers, body: out });
  }
  await next();
};

// ---------- errors: internal problem+json -> DRF bodies ----------
const fieldName = (f: string) => {
  const [where, ...rest] = f.split('.');
  if (where === 'header') return rest.join('.').toLowerCase() === 'idempotency-key' ? 'Idempotency-Key' : rest.join('.');
  if (where === 'query') return rest[0] === 'after_seq' ? 'seq__gt' : rest.join('.');
  if (where === 'param') return rest.join('.');
  const segs = (where === 'json' || where === 'form' ? rest : [where, ...rest]).filter((x) => x !== '');
  return segs.map((s) => (s.endsWith('_cents') ? camel(s.slice(0, -6)) : camel(s))).join('.') || 'nonFieldErrors';
};
const cleanMessage = (m: string) => safeEcho(String(m).replace(/,? ?received '[^']*'/g, '').replace(/[\u0000-\u001f]/g, '')).trim() || 'This value is not valid.';

export interface Drf { status: number; body: unknown; retryAfter?: string | null; deniedBy?: string }
export function drfError(status: number, p: J, opId: string, retryHeader: string | null, choice: Map<string, string>): Drf {
  const detail = (fallback: string) => (typeof p.detail === 'string' && p.detail ? p.detail : typeof p.title === 'string' && p.title ? p.title : fallback);
  const code = String(p.code ?? '');
  if (status === 401) return { status: 403, body: NOT_AUTHENTICATED };
  if (status === 403) {
    if (code === 'forbidden') return { status: 403, body: NO_PERMISSION, deniedBy: String(p.need ?? 'unknown') };
    if (code === 'cross_origin_refused') return { status: 403, body: { detail: 'Cross-site requests are refused.' }, deniedBy: 'same_site' };
    if (code === 'download_not_same_origin') return { status: 403, body: { detail: detail('Open the batch in the scanner and download it from there.') }, deniedBy: 'download_origin' };
    return { status: 403, body: NO_PERMISSION, deniedBy: code || 'unknown' };
  }
  if (status === 404) return { status: 404, body: NOT_FOUND };
  if (status === 405) return { status: 405, body: { detail: 'Method not allowed.' } };
  if (status === 415) return { status: 415, body: { detail: 'Unsupported media type in request.' } };
  if (status === 400) {
    if (code === 'ambiguous_credentials') return { status: 400, body: AMBIGUOUS };
    if (code === 'idempotency_key_missing') return { status: 400, body: { 'Idempotency-Key': [detail('This header is required.')] } };
    if (Array.isArray(p.errors) && p.errors.length) {
      const out: Record<string, string[]> = {};
      for (const e of p.errors) {
        const f = fieldName(String(e.field ?? ''));
        const orig = choice.get(f);
        (out[f] ??= []).push(orig !== undefined ? choiceText(orig) : cleanMessage(e.message));
      }
      return { status: 400, body: out };
    }
    return { status: 400, body: [detail('The request is not valid.')] };
  }
  if (status === 409) {
    const b = BRANCHED_409[code];
    if (code === 'write_conflict') return { status: 409, body: { detail: BRANCHED_409.write_conflict.message }, retryAfter: retryHeader ?? (p.retry_after_s != null ? String(p.retry_after_s) : '1') };
    if (b?.key && (b.ops === 'writes' || b.ops.includes(opId))) return { status: 409, body: { [b.key]: [b.message] } };
    return { status: 409, body: { detail: detail('This change is not allowed right now.') } };
  }
  if (status === 413) return { status: 413, body: code.startsWith('crop') ? { crop: [detail('This crop is too large.')] } : { detail: detail('Request body is too large.') } };
  if (status === 422) return { status: 422, body: code === 'idempotency_mismatch' ? { 'Idempotency-Key': [detail('This key was used with a different request.')] } : { detail: detail('This value could not be saved.') } };
  if (status === 429) {
    const n = retryHeader ?? (p.retry_after_s != null ? String(p.retry_after_s) : '60');
    return { status: 429, body: { detail: `Request was throttled. Expected available in ${n} seconds.` }, retryAfter: n };
  }
  // 503, db_unavailable (the health check) included: always a wait (A&S P condition 3).
  if (status === 503) return { status: 503, body: { detail: detail('Service temporarily unavailable.') }, retryAfter: retryHeader ?? (p.retry_after_s != null ? String(p.retry_after_s) : '30') };
  if (status === 500) return { status: 500, body: { detail: 'A server error occurred.' } };
  return { status, body: { detail: detail('The request could not be completed.') } };
}

// ---------- the edge ----------
export function createEdge(inner: Inner, o: { spec: J; log: (line: Record<string, unknown>) => void }) {
  const ops = buildOps(o.spec);
  const choices = payloadChoices(o.spec);
  const reply = (status: number, body: unknown, rid: string, extra: Record<string, string> = {}) => {
    const h = new Headers({ 'content-type': 'application/json', 'x-request-id': rid, ...extra });
    applyStandardHeaders(h);
    return new Response(body === null ? null : JSON.stringify(body), { status, headers: h });
  };
  const own = (status: number, body: unknown, method: string, path: string, extra: Record<string, string> = {}) => {
    const rid = newId('req');
    o.log({ level: 'info', service: 'pts-scanner', request_id: rid, method, path, route: 'edge', status });
    return reply(status, body, rid, extra);
  };

  return async function edge(req: Request, env: unknown, ctx?: unknown): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith(`${API}/scanner/`) && url.pathname !== `${API}/scanner`) {
      if (url.pathname.startsWith(`${API}/auth/`) || !url.pathname.startsWith(`${API}/`)) return inner(req, env, ctx);
      return own(404, NOT_FOUND, req.method, url.pathname); // C5: any unrouted /api/v1 path
    }
    // Ruling 3 (A&S): presence only, before any lookup, hash or compare, and before anything is read or counted. A non-empty
    // Authorization or Api-Key header counts as a key; a header that is empty or only spaces does not. GUARD: this must stay
    // ahead of every credential check; if it ever moves after one, it must collapse into the C2 403 instead.
    const keyPresent = (req.headers.get('authorization') ?? '').trim() !== '' || (req.headers.get('api-key') ?? '').trim() !== '';
    if (keyPresent && hasSessionCookie(req.headers.get('cookie'))) return own(400, AMBIGUOUS, req.method, url.pathname);

    const rel = url.pathname.slice(API.length);
    const method = req.method.toUpperCase();
    const head = method === 'HEAD';
    if (rel === '/scanner/' || rel === '/scanner') {
      if (rel === '/scanner') return own(404, NOT_FOUND, method, url.pathname);
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) return own(405, { detail: 'Method not allowed.' }, method, url.pathname, { Allow: 'GET, HEAD, OPTIONS' });
    }
    const matches = rel === '/scanner/' ? [] : ops.filter((x) => x.re.test(rel));
    if (rel !== '/scanner/' && !matches.length) return own(404, NOT_FOUND, method, url.pathname);
    const allow = rel === '/scanner/' ? ['GET', 'HEAD', 'OPTIONS'] : [...new Set(matches.flatMap((m) => (m.method === 'GET' ? ['GET', 'HEAD'] : [m.method])).concat('OPTIONS'))];
    const want = head ? 'GET' : method;
    const op = matches.find((m) => m.method === want);
    if (method !== 'OPTIONS' && rel !== '/scanner/' && !op) return own(405, { detail: 'Method not allowed.' }, method, url.pathname, { Allow: allow.join(', ') });

    // Credential header: `Api-Key <key>` is passed on; any other Authorization (Bearer included) is a bad key (403 below).
    const headers = new Headers(req.headers);
    const auth = (headers.get('authorization') ?? '').trim(); const apiKeyHeader = (headers.get('api-key') ?? '').trim();
    headers.delete('api-key');
    if (auth) { const m = /^Api-Key\s+(\S+)$/i.exec(auth); headers.set('authorization', m ? `Bearer ${m[1]}` : 'Invalid'); } else if (apiKeyHeader) headers.set('authorization', 'Invalid');

    // The root and OPTIONS answer after the same auth as every route (GET /me decides it; nothing else is read).
    if (rel === '/scanner/' || method === 'OPTIONS') {
      const me = await inner(new Request(new URL(`${API}/scanner/me`, url), { method: 'GET', headers }), env, ctx);
      if (me.status !== 200) return mapError(me, 'scannerGetMe', url, new Map(), head);
      const rid = me.headers.get('x-request-id') ?? newId('req');
      if (method === 'OPTIONS') {
        const first = matches[0]?.op;
        return reply(200, { name: first?.summary ?? 'Part Scanner', description: first?.description ?? '', renders: ['application/json'], parses: ['application/json', 'multipart/form-data'] }, rid, { Allow: allow.join(', ') });
      }
      const top = [...new Set(ops.map((x) => x.pub.split('/')[2]).filter((s) => s && !s.includes('{') && s !== 'openapi.json'))];
      return reply(200, head ? null : Object.fromEntries(top.map((t) => [t, new URL(`${API}/scanner/${t}/`, url).toString()])), rid);
    }

    // Internal path and query.
    const vals = op!.re.exec(rel)!.slice(1);
    let ipath = op!.tpl; op!.params.forEach((n, i) => { ipath = ipath.replace(`{${n}}`, vals[i]); });
    const iq = new URLSearchParams(); const choice = new Map<string, string>();
    let pageNo = 1;
    for (const pr of op!.op.parameters ?? []) {
      if (pr.in !== 'query' || pr.name === 'cursor' || pr.name === 'limit') continue;
      if (pr.name === 'page') { const raw = url.searchParams.get('page'); if (raw !== null) { const n = Number(raw); pageNo = Number.isInteger(n) && n >= 1 ? n : NaN; } continue; }
      const pubName = pr.name === 'after_seq' ? 'seq__gt' : pr.name;
      const where = `query ${pr.name}${pr.name === 'type' && /events/.test(op!.tpl) ? '@events' : ''}`;
      const [sc] = deref(o.spec, pr.schema ?? {}, where);
      const en: string[] | undefined = (sc.enum ?? deref(o.spec, sc.items ?? {}, where)[0].enum);
      for (const v of url.searchParams.getAll(pubName)) {
        if (en) {
          const iv = en.find((x) => publicEnum(where, x) === v);
          if (iv === undefined) { choice.set(pubName, v); iq.append(pr.name, '\u0000invalid'); } else iq.append(pr.name, iv);
        } else iq.append(pr.name, v);
      }
    }
    if (op!.paged) {
      if (Number.isNaN(pageNo)) return own(404, { detail: 'Invalid page.' }, method, url.pathname);
      iq.set('page', String(pageNo));
    }
    const target = new URL(`${API}${ipath}${iq.size ? `?${iq}` : ''}`, url);
    const e: EdgeCtx = { op: op!, spec: o.spec, choice };
    const env2 = Object.create((env as object) ?? null); env2[EDGE] = e;
    const init: RequestInit & { duplex?: 'half' } = { method: want, headers, body: ['GET', 'HEAD'].includes(want) ? undefined : req.body };
    if (init.body) init.duplex = 'half';
    const res = await inner(new Request(target, init), env2, ctx);
    if (res.status >= 400) return mapError(res, op!.id, url, choice, head);

    // Success: the public shape (JSON only; files other than JSON and 204/304 pass as they are).
    const ct = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    const out = new Headers(res.headers);
    if (ct !== 'application/json' || res.status === 204 || res.status === 304) return new Response(head ? null : res.body, { status: res.status, headers: out });
    const body: any = await res.json();
    const schema = op!.op.responses?.[String(res.status)]?.content?.['application/json']?.schema ?? {};
    let pub = toPublic(o.spec, body, schema, op!.id, { tz: e.tz, choices });
    if (op!.paged && body && typeof body === 'object' && Array.isArray(body.data)) {
      const { hasMore: _h, nextCursor: _c, count: _n, number: _p, ...rest } = pub;
      pub = envelope({ ...rest, has_more: body.has_more, count: body.count }, url, pageNo);
    }
    out.delete('content-length');
    return new Response(head ? null : JSON.stringify(pub), { status: res.status, headers: out });
  };

  async function mapError(res: Response, opId: string, url: URL, choice: Map<string, string>, head: boolean): Promise<Response> {
    let p: J = {};
    try { p = await res.json(); } catch { /* not JSON */ }
    const d = drfError(res.status, p, opId, res.headers.get('retry-after'), choice);
    const rid = res.headers.get('x-request-id') ?? newId('req');
    if (d.deniedBy) o.log({ level: 'info', service: 'pts-scanner', request_id: rid, path: url.pathname, denied_by: d.deniedBy }); // C3: only here
    const h = new Headers(res.headers);
    h.delete('www-authenticate'); h.delete('content-length'); h.delete('retry-after');
    h.set('content-type', 'application/json');
    if (d.retryAfter) h.set('Retry-After', d.retryAfter);
    applyStandardHeaders(h);
    return new Response(head ? null : JSON.stringify(d.body), { status: d.status, headers: h });
  }
}
