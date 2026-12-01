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
import { previewConfig, type PreviewAuthEnv } from './preview-auth';
import { AMBIGUOUS, BRANCHED_409, NOT_AUTHENTICATED, NOT_FOUND, NO_PERMISSION, PAGE_SIZE, camel, newPath, publicEnum, upper } from './shape';

type J = Record<string, any>;
type Inner = (req: Request, env: unknown, ctx?: unknown) => Response | Promise<Response>;
const API = '/api/v1';
/** Per-request edge context, handed to the internal app on a symbol key of its env (never readable from a request). */
export const EDGE = Symbol('pts-edge');
interface EdgeCtx { op: Op; spec: J; tz?: string; choice: Map<string, string> }
interface Op { method: string; tpl: string; pub: string; re: RegExp; params: string[]; id: string; op: J; paged: boolean }

const MONEY_RE = /^-?\d+\.\d{2}$/;
/** A request value inside an error message: at most 64 characters, control characters removed (A&S P condition 2). */
export const safeEcho = (v: string) => v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').slice(0, 64);
const choiceText = (v: string) => `"${safeEcho(v)}" is not a valid choice.`;
/** A query filter's choice error (§3.4, as DRF's filter forms say it); the value capped and cleaned (C6). */
const queryChoiceText = (v: string) => `Select a valid choice. ${safeEcho(v)} is not one of the available choices.`;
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
export function payloadChoices(spec: J): Map<string, string[]> {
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
/** card.edited names the card field it changed; publicly those are field names too (N5): internal -> public. */
export const EDIT_FIELDS: Record<string, string> = { qty: 'qty', color_id: 'colorId', pick: 'pick', part_no: 'partNo', note: 'note' };
const EDITED = 'card.edited';
function deepCamel(v: any, choices: Map<string, string[]>, key = '', type = ''): any {
  if (Array.isArray(v)) return v.map((x) => deepCamel(x, choices, key));
  if (v && typeof v === 'object') {
    const o: J = {};
    for (const [k, x] of Object.entries(v)) {
      if (k.endsWith('_cents') && typeof x === 'number') { o[camel(k.slice(0, -6))] = money(x); continue; }
      o[camel(k)] = type === EDITED && k === 'field' && typeof x === 'string' ? EDIT_FIELDS[x] ?? camel(x) : deepCamel(x, choices, k);
    }
    return o;
  }
  if (typeof v === 'string' && choices.get(key)?.includes(v)) return publicEnum(`payload.${key}`, v);
  return v;
}
export function toPublic(spec: J, v: any, s: J, where: string, x: { tz?: string; choices: Map<string, string[]> }): any {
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
        o.payload = typed ? toPublic(spec, y, typed, 'payload', x) : deepCamel(y, x.choices, '', String(v.type ?? ''));
        continue;
      }
      o[camel(k)] = p ? toPublic(spec, y, p[0], p[1], x) : addl ? toPublic(spec, y, addl[0], addl[1], x) : deepCamel(y, x.choices, k);
    }
    return o;
  }
  if (typeof v === 'string') {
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
      // F1: only public names are accepted. An internal (snake_case) name, or any other key the public schema doesn't have,
      // is a 400 under the key as sent; nothing is aliased.
      if (!p) { if (free && /^[a-z][A-Za-z0-9]*$/.test(k)) o[snake(k)] = payloadIn(y, choices, `${path ? `${path}.` : ''}${snake(k)}`, errs, '', snake(k)); else errs.push({ field: `${path ? `${path}.` : ''}${RAW}${k}`, message: 'Unknown field.' }); continue; }
      const [ik, sub, w] = p; const at = path ? `${path}.${ik}` : ik;
      if (ik.endsWith('_cents')) { if (typeof y === 'string' && MONEY_RE.test(y)) o[ik] = cents(y); else { errs.push({ field: at, message: 'A valid amount with 2 decimals is required.' }); o[ik] = y; } continue; }
      if (ik === 'type' && /events/.test(w) && typeof y === 'string') { o[ik] = eventOld(y) ?? `unknown:${safeEcho(y)}`.slice(0, 40); continue; }
      o[ik] = ik === 'payload' ? payloadIn(y, choices, at, errs, typeof v.type === 'string' ? eventOld(v.type) ?? '' : '') : toInternal(spec, y, sub, w, at, errs, choices);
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
/** Marks a field-error path segment kept exactly as sent (an unknown key), so fieldName doesn't camelCase it. */
const RAW = '\u0001';
const PUBLIC_EDIT = new Map(Object.entries(EDIT_FIELDS).map(([i, p]) => [p, i]));
/**
 * A free-form event payload, public -> internal (F1, N5): camelCase keys only (a snake_case or other key is a 400 under
 * that key); a choice field takes only its public spelling (`SET_ASIDE`, never `set_aside`: O-7, no folding); card.edited's
 * `field` takes only the public field names (`colorId`, never `color_id`).
 */
function payloadIn(v: any, choices: Map<string, string[]>, path: string, errs: { field: string; message: string }[], type: string, key = ''): any {
  if (Array.isArray(v)) return v.map((x, i) => payloadIn(x, choices, `${path}.${i}`, errs, '', key));
  if (v && typeof v === 'object') {
    const o: J = {};
    for (const [k, x] of Object.entries(v)) {
      if (!/^[a-z][A-Za-z0-9]*$/.test(k)) { errs.push({ field: `${path}.${RAW}${k}`, message: 'Unknown field.' }); continue; }
      const sk = snake(k);
      if (type === EDITED && k === 'field') {
        const iv = typeof x === 'string' ? PUBLIC_EDIT.get(x) : undefined;
        if (iv) o.field = iv; else errs.push({ field: `${path}.field`, message: choiceText(String(x)) });
        continue;
      }
      o[sk] = payloadIn(x, choices, `${path}.${sk}`, errs, '', sk);
    }
    return o;
  }
  if (typeof v === 'string') {
    const cs = choices.get(key);
    if (cs) {
      const iv = cs.find((c) => publicEnum(`payload.${key}`, c) === v);
      if (iv !== undefined) return iv;
      if (cs.includes(v)) errs.push({ field: path, message: choiceText(v) }); // an internal spelling is not a public value
    }
  }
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
      const ik = names[k];
      if (!ik) { errs.push({ field: `${RAW}${k}`, message: 'Unknown field.' }); continue; } // F1: public names only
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
  return segs.map((s) => (s.startsWith(RAW) ? safeEcho(s.slice(1)) : s.endsWith('_cents') ? camel(s.slice(0, -6)) : camel(s))).join('.') || 'nonFieldErrors';
};
const cleanMessage = (m: string) => safeEcho(String(m).replace(/,? ?received '[^']*'/g, '').replace(/[\u0000-\u001f]/g, '')).trim() || 'This value is not valid.';

export interface Drf { status: number; body: unknown; retryAfter?: string | null; deniedBy?: string }
export const INVALID_PAGE = { detail: 'Invalid page.' };
export function drfError(status: number, p: J, opId: string, retryHeader: string | null, choice: Map<string, string>): Drf {
  const detail = (fallback: string) => (typeof p.detail === 'string' && p.detail ? p.detail : typeof p.title === 'string' && p.title ? p.title : fallback);
  const code = String(p.code ?? '');
  if (status === 401) return { status: 403, body: NOT_AUTHENTICATED };
  if (status === 403) {
    if (code === 'forbidden') return { status: 403, body: NO_PERMISSION, deniedBy: String(p.need ?? 'unknown') };
    if (code === 'cross_origin_refused') return { status: 403, body: { detail: 'Cross-site requests are refused.' }, deniedBy: 'same_site' };
    if (code === 'download_not_same_origin') return { status: 403, body: { detail: 'Open the batch in the scanner and download it from there.' }, deniedBy: 'download_origin' }; // N9: fixed text
    return { status: 403, body: NO_PERMISSION, deniedBy: code || 'unknown' };
  }
  if (status === 404) return { status: 404, body: NOT_FOUND };
  if (status === 405) return { status: 405, body: { detail: 'Method not allowed.' } };
  if (status === 415) return { status: 415, body: { detail: 'Unsupported media type in request.' } };
  if (status === 400) {
    if (code === 'ambiguous_credentials') return { status: 400, body: AMBIGUOUS };
    if (code === 'idempotency_key_missing') return { status: 400, body: { 'Idempotency-Key': [detail('This header is required.')] } };
    if (code === 'too_many_crops') return { status: 400, body: { crop: [detail('Send 1 crop per request.')] } }; // F8: keyed by the form file field, as the contract says
    // B3 (b): a page number the list refuses (0, not a number, over 100000) is the 404 "Invalid page." (after auth, role, store).
    if (Array.isArray(p.errors) && p.errors.some((e: J) => e?.field === 'query.page')) return { status: 404, body: INVALID_PAGE };
    if (Array.isArray(p.errors) && p.errors.length) {
      const out: Record<string, string[]> = {};
      for (const e of p.errors) {
        const f = fieldName(String(e.field ?? ''));
        const orig = choice.get(f);
        (out[f] ??= []).push(orig !== undefined ? queryChoiceText(orig) : cleanMessage(e.message));
      }
      return { status: 400, body: out };
    }
    // A body that could not be read at all (not JSON): DRF's ParseError shape. Only ambiguous_credentials is a bare list.
    return { status: 400, body: { detail: detail('The request is not valid.') } };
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

// The one link the internal layer writes into a body (an export's file): rewritten to its public path, so a client
// never sees or follows an internal path (the old one is the JSON 404 publicly).
const INTERNAL_FILE = /^\/api\/v1\/scanner\/exports\/([A-Za-z0-9_]+)\/file$/;
export function publicLinks(v: any): any {
  if (Array.isArray(v)) return v.map(publicLinks);
  if (!v || typeof v !== 'object') return v;
  const out: J = {};
  for (const [k, x] of Object.entries(v)) out[k] = k === 'downloadUrl' && typeof x === 'string' ? x.replace(INTERNAL_FILE, '/api/v1/scanner/export/$1/file/') : typeof x === 'object' ? publicLinks(x) : x;
  return out;
}

// ---------- the edge ----------
// ---------- OPTIONS `actions` (§1.4, F6): DRF-style metadata for the write methods, from the public contract ----------
function pubResolve(spec: J, s: any): J {
  let x = s ?? {};
  for (let i = 0; i < 10 && x.$ref; i++) x = String(x.$ref).replace(/^#\//, '').split('/').reduce((a: any, k) => a?.[k], spec) ?? {};
  for (const k of ['anyOf', 'oneOf']) if (Array.isArray(x[k])) { const rest = x[k].map((y: J) => pubResolve(spec, y)).filter((y: J) => y.type !== 'null'); if (rest.length === 1) x = { ...rest[0], ...(x.description ? { description: x.description } : {}) }; }
  if (Array.isArray(x.allOf) && x.allOf.length === 1) x = { ...pubResolve(spec, x.allOf[0]), ...(x.description ? { description: x.description } : {}) };
  return x;
}
const label = (k: string) => { const w = k.replace(/([A-Z])/g, ' $1').toLowerCase(); return w[0].toUpperCase() + w.slice(1); };
function describeField(spec: J, p0: unknown, required: boolean, name: string, depth = 0): J {
  const p = pubResolve(spec, p0);
  const t = (Array.isArray(p.type) ? p.type.filter((x: string) => x !== 'null')[0] : p.type) as string | undefined;
  const enumv: unknown[] | undefined = Array.isArray(p.enum) ? p.enum : undefined;
  const type = enumv ? 'choice' : p.format === 'binary' || p.contentMediaType ? 'file upload' : t === 'integer' ? 'integer' : t === 'number' ? 'float' : t === 'boolean' ? 'boolean' : t === 'array' ? 'list' : t === 'object' ? 'nested object' : t === 'string' ? 'string' : 'field';
  const f: J = { type, required, read_only: false, label: label(name) };
  if (typeof p.description === 'string') f.help_text = p.description;
  if (typeof p.maxLength === 'number') f.max_length = p.maxLength;
  if (enumv) f.choices = enumv.filter((v) => typeof v === 'string').map((v) => ({ value: v, display_name: v }));
  if (depth < 4 && type === 'nested object' && p.properties) f.children = fieldsOf(spec, p, depth + 1);
  if (depth < 4 && type === 'list' && p.items) { const { required: _r, ...child } = describeField(spec, p.items, false, name, depth + 1); f.child = child; }
  return f;
}
function fieldsOf(spec: J, s: J, depth = 0): J {
  const req = new Set<string>(Array.isArray(s.required) ? s.required : []);
  return Object.fromEntries(Object.entries<J>(s.properties ?? {}).map(([k, p]) => [k, describeField(spec, p, req.has(k), k, depth)]));
}
/** `{"POST": {<publicField>: {type, required, read_only, label, help_text?, max_length?, choices?, children?/child?}}}` for POST/PUT/PATCH. */
export function optionsActions(publicSpec: J | undefined, matches: { method: string; pub: string }[]): J | undefined {
  if (!publicSpec) return undefined;
  const out: J = {};
  for (const m of matches) {
    if (!['POST', 'PUT', 'PATCH'].includes(m.method)) continue;
    const content = publicSpec.paths?.[m.pub]?.[m.method.toLowerCase()]?.requestBody?.content ?? {};
    const body = content['application/json'] ?? content['multipart/form-data'];
    out[m.method] = body ? fieldsOf(publicSpec, pubResolve(publicSpec, body.schema)) : {};
  }
  return Object.keys(out).length ? out : undefined;
}

export function createEdge(inner: Inner, o: { spec: J; publicSpec?: J; log: (line: Record<string, unknown>) => void }) {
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

  /** The in-process marker (B1): only the edge puts EDGE on the env it hands the internal app; createApp refuses scanner requests without it. */
  const marked = (env: unknown, e: EdgeCtx) => { const env2 = Object.create((env as object) ?? null); env2[EDGE] = e; return env2; };
  const meOp = ops.find((x) => x.id === 'scannerGetMe');

  return async function edge(req: Request, env: unknown, ctx?: unknown): Promise<Response> {
    const url = new URL(req.url);
    // B1: the scanner prefix must be written exactly. An encoded (`/%61pi/`), odd-case (`/API/`), doubled-slash or `%2F`
    // spelling that a router could decode into it is the JSON 404 here, and is never handed to the internal app.
    const raw = url.pathname;
    let decoded = raw; try { decoded = decodeURIComponent(raw); } catch { /* malformed escapes: judged on the raw text */ }
    const squashed = decoded.replace(/\/{2,}/g, '/').toLowerCase();
    const looksApi = squashed.startsWith(`${API}/`) || squashed === API;
    const exact = raw.startsWith(`${API}/`) && !/%|\/\//.test(raw.slice(API.length));
    if (looksApi && !exact) return own(404, NOT_FOUND, req.method, '(non-canonical path)');
    if (!looksApi && /^\/+api(?:\/|$)/i.test(raw.replace(/%2f/gi, '/'))) return own(404, NOT_FOUND, req.method, '(non-canonical path)');
    if (!url.pathname.startsWith(`${API}/scanner/`) && url.pathname !== `${API}/scanner`) {
      if (!url.pathname.startsWith(`${API}/`)) return inner(req, env, ctx); // unmarked: not an API route
      if (!url.pathname.startsWith(`${API}/auth/`)) return own(404, NOT_FOUND, req.method, url.pathname); // C5: any unrouted /api/v1 path
      // L9: off preview the auth routes are not there at all, so the edge answers the C5 404 before the internal chain's
      // header guards (two credentials 400, cross-site cookie 403) can run. Same test A&S's routes use (previewConfig, read only).
      if (!previewConfig(env as PreviewAuthEnv | undefined, req.url)) return own(404, NOT_FOUND, req.method, url.pathname);
      // A&S's auth routes answer for themselves (unmarked), except that a route that isn't there (off preview, or unknown)
      // is the same C5 JSON 404 as any unrouted /api/v1 path (N13), not the internal not-found body.
      return Promise.resolve(inner(req, env, ctx)).then((res) => (res.status === 404 ? own(404, NOT_FOUND, req.method, url.pathname) : res));
    }
    const rel = url.pathname.slice(API.length);
    const method = req.method.toUpperCase();
    const head = method === 'HEAD';
    // Locked order (A&S #66 ruling (a)): 1 unrouted 404, 2 ambiguous 400, 3 signed out 403, 4 wrong method 405 + Allow,
    // 5 role/store 403, 6 handler.
    // 1) Unrouted: before anything else, like URL resolution.
    if (rel === '/scanner') return own(404, NOT_FOUND, method, url.pathname);
    const matches = rel === '/scanner/' ? [] : ops.filter((x) => x.re.test(rel));
    if (rel !== '/scanner/' && !matches.length) return own(404, NOT_FOUND, method, url.pathname);
    // 2) Ruling 3 (A&S): presence only, before any lookup, hash or compare, and before anything is read or counted. A non-empty
    // Authorization or Api-Key header counts as a key; a header that is empty or only spaces does not. GUARD: this must stay
    // ahead of every credential check; if it ever moves after one, it must collapse into the C2 403 instead.
    const keyPresent = (req.headers.get('authorization') ?? '').trim() !== '' || (req.headers.get('api-key') ?? '').trim() !== '';
    if (keyPresent && hasSessionCookie(req.headers.get('cookie'))) return own(400, AMBIGUOUS, req.method, url.pathname);

    const allow = rel === '/scanner/' ? ['GET', 'HEAD', 'OPTIONS'] : [...new Set(matches.flatMap((m) => (m.method === 'GET' ? ['GET', 'HEAD'] : [m.method])).concat('OPTIONS'))];
    const want = head ? 'GET' : method;
    const op = matches.find((m) => m.method === want); // none for the root, which the edge answers itself

    // Credential header: `Api-Key <key>` is passed on; any other Authorization (Bearer included) is a bad key (403 below).
    const headers = new Headers(req.headers);
    const auth = (headers.get('authorization') ?? '').trim(); const apiKeyHeader = (headers.get('api-key') ?? '').trim();
    headers.delete('api-key');
    if (auth) { const m = /^Api-Key\s+(\S+)$/i.exec(auth); headers.set('authorization', m ? `Bearer ${m[1]}` : 'Invalid'); } else if (apiKeyHeader) headers.set('authorization', 'Invalid');

    // Answers the edge makes itself (the root, OPTIONS, a wrong method, HEAD on /me/) decide auth with ONE in-process GET /me
    // through the internal app's own chain; nothing else is read. Then: 405 needs no role or store step (there is no
    // operation); the root, OPTIONS and HEAD /me/ are gated on role and store like every route (only GET /me/ is exempt, L-65).
    const wrongMethod = rel === '/scanner/' ? !['GET', 'HEAD', 'OPTIONS'].includes(method) : method !== 'OPTIONS' && !op;
    const meHead = head && op?.id === 'scannerGetMe';
    if (rel === '/scanner/' || method === 'OPTIONS' || wrongMethod || meHead) {
      const me = await inner(new Request(new URL(`${API}/scanner/me`, url), { method: 'GET', headers }), marked(env, { op: meOp!, spec: o.spec, choice: new Map() }), ctx);
      if (me.status !== 200) return mapError(me, 'scannerGetMe', url, new Map(), head, method); // 3) signed out: C2 403
      const rid = me.headers.get('x-request-id') ?? newId('req');
      const logged = (status: number) => o.log({ level: 'info', service: 'pts-scanner', request_id: rid, method, path: url.pathname, route: 'edge', status }); // L7: the public method and path
      if (wrongMethod) { logged(405); return reply(405, head ? null : { detail: 'Method not allowed.' }, rid, { Allow: allow.join(', ') }); } // 4)
      const who = (await me.json().catch(() => ({}))) as J;
      const denied = who?.user?.role === 'pending' || !['sorter', 'team', 'admin'].includes(String(who?.user?.role)) ? 'role' : who?.store_known === true ? null : 'store';
      if (denied) { // 5) role/store: the not-allowed 403, reason in the denied_by line only (C3)
        o.log({ level: 'info', service: 'pts-scanner', request_id: rid, path: url.pathname, denied_by: denied }); logged(403);
        return reply(403, head ? null : NO_PERMISSION, rid);
      }
      logged(200);
      if (meHead) return reply(200, null, rid);
      if (method === 'OPTIONS') {
        const m0 = matches[0]; const first = (m0 && o.publicSpec?.paths?.[m0.pub]?.[m0.method.toLowerCase()]) ?? m0?.op; // public text (F4)
        const actions = optionsActions(o.publicSpec, matches);
        return reply(200, { name: first?.summary ?? 'Part Scanner', description: first?.description ?? '', renders: ['application/json'], parses: ['application/json', 'multipart/form-data'], ...(actions ? { actions } : {}) }, rid, { Allow: allow.join(', ') });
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
      // B3: the page number goes to the internal list as sent, so a bad one is refused there, after auth, role and store.
      if (pr.name === 'page') { const pg = url.searchParams.get('page'); if (pg !== null) { iq.set('page', pg.slice(0, 16)); pageNo = Number(pg); } continue; }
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
    if (op!.paged && !iq.has('page')) iq.set('page', '1');
    const target = new URL(`${API}${ipath}${iq.size ? `?${iq}` : ''}`, url);
    const e: EdgeCtx = { op: op!, spec: o.spec, choice };
    const env2 = marked(env, e);
    const init: RequestInit & { duplex?: 'half' } = { method: want, headers, body: ['GET', 'HEAD'].includes(want) ? undefined : req.body };
    if (init.body) init.duplex = 'half';
    const res = await inner(new Request(target, init), env2, ctx);
    if (res.status >= 400) return mapError(res, op!.id, url, choice, head, method);

    // Success: the public shape (JSON only; files other than JSON and 204/304 pass as they are).
    const ct = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    const out = new Headers(res.headers);
    if (ct !== 'application/json' || op!.id === 'scannerGetSpec' || res.status === 204 || res.status === 304) return new Response(head ? null : res.body, { status: res.status, headers: out }); // F2: the public contract is served as it is
    const body: any = await res.json();
    const schema = op!.op.responses?.[String(res.status)]?.content?.['application/json']?.schema ?? {};
    let pub = toPublic(o.spec, body, schema, op!.id, { tz: e.tz, choices });
    pub = publicLinks(pub);
    if (op!.paged && body && typeof body === 'object' && Array.isArray(body.data)) {
      // B3 (b): a page past the end is the 404 "Invalid page." (page 1 of an empty list is a 200). `count` is the list's own
      // count under the same filter, which this caller already sees in the envelope.
      if (pageNo > 1 && typeof body.count === 'number' && pageNo > Math.ceil(body.count / PAGE_SIZE)) return invalidPage(res, url, method);
      const { hasMore: _h, nextCursor: _c, count: _n, number: _p, ...rest } = pub;
      pub = envelope({ ...rest, has_more: body.has_more, count: body.count }, url, pageNo);
    }
    out.delete('content-length');
    return new Response(head ? null : JSON.stringify(pub), { status: res.status, headers: out });
  };

  function invalidPage(res: Response, url: URL, method: string): Response {
    const rid = res.headers.get('x-request-id') ?? newId('req');
    o.log({ level: 'info', service: 'pts-scanner', request_id: rid, method, path: url.pathname, route: 'edge', status: 404 });
    return reply(404, method === 'HEAD' ? null : INVALID_PAGE, rid);
  }
  async function mapError(res: Response, opId: string, url: URL, choice: Map<string, string>, head: boolean, method = 'GET'): Promise<Response> {
    let p: J = {};
    try { p = await res.json(); } catch { /* not JSON */ }
    const d = drfError(res.status, p, opId, res.headers.get('retry-after'), choice);
    const rid = res.headers.get('x-request-id') ?? newId('req');
    if (d.status === 404 && d.body === INVALID_PAGE) o.log({ level: 'info', service: 'pts-scanner', request_id: rid, method, path: url.pathname, route: 'edge', status: 404 });
    if (d.deniedBy) o.log({ level: 'info', service: 'pts-scanner', request_id: rid, path: url.pathname, denied_by: d.deniedBy }); // C3: only here
    const h = new Headers(res.headers);
    h.delete('www-authenticate'); h.delete('content-length'); h.delete('retry-after');
    h.set('content-type', 'application/json');
    if (d.retryAfter) h.set('Retry-After', d.retryAfter);
    h.set('x-request-id', rid); // L6: the reply carries the id the log line used, even when the inner answer had none
    applyStandardHeaders(h);
    return new Response(head ? null : JSON.stringify(d.body), { status: d.status, headers: h });
  }
}
