// AUTH CODE, Accounts and Security (A&S). PREVIEW-ONLY test sign-in (v2-verifier-plan.md, Option 1b, Nov 28 2026).
//
// What it is: a stand-in for Better Auth on the pts-v2 PREVIEW environment only, so the scanner can be tested in a real
// browser before the auth tables exist. API keys (`pts_test_` + 64 hex) are known to the server only as SHA-256 hashes in
// the preview secret PREVIEW_TEST_KEYS. POST /api/v1/auth/preview-sign-in swaps a key for a signed session cookie
// (HMAC-SHA256 with the preview secret PREVIEW_SESSION_SECRET, 8 hours). The cookie has the name Better Auth will use, so
// the scanner front end and requireAuth do not change when Better Auth replaces this file.
//
// FAIL CLOSED. Everything here is OFF unless ALL THREE hold, checked on every request:
//   1. env AUTH_MODE === 'preview'   (set on the pts-v2 preview environment only)
//   2. both secrets are present and well formed (PREVIEW_TEST_KEYS parses; PREVIEW_SESSION_SECRET >= 32 bytes)
//   3. the request host is a preview deployment host: <name>.pts-v2.pages.dev (never pts-v2.pages.dev, never
//      v2.paidtosort.com or any other host)
// Otherwise both verifier paths return null (401) and the auth routes answer 404, exactly like production.
//
// No raw key, cookie value or secret is ever logged, stored or echoed.
import type { Context, MiddlewareHandler } from 'hono';
import type { AuthVerifier, Principal, Role, Scope } from './auth';
import { problem } from './problem';
import { SESSION_COOKIE } from './security';

export interface PreviewAuthEnv { AUTH_MODE?: string; PREVIEW_TEST_KEYS?: string; PREVIEW_SESSION_SECRET?: string }

/** Preview deployment hosts only: <branch-or-hash>.pts-v2.pages.dev. The production alias pts-v2.pages.dev has no label. */
export const PREVIEW_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pts-v2\.pages\.dev$/;
export const KEY_RE = /^pts_test_[0-9a-f]{64}$/;
export const SESSION_TTL_S = 8 * 60 * 60;
const MAX_ENTRIES = 50;
const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
// pending: a signed-in account with no scanner role yet (no scopes; every scanner route answers 403 `need: role`). For testing
// the pending screens on preview (Web Boss, Nov 30).
const ROLES: readonly Role[] = ['sorter', 'team', 'admin', 'pending'];
/** Optional per-entry store id (the phase 1 shape); same pattern as ScannerStore.id. */
const STORE_ID_RE = /^sto_[a-z0-9]{10,32}$/;

/** Role -> scopes. The server decides scopes; nothing in a secret or a cookie can grant extra ones. */
export const ROLE_SCOPES: Record<'sorter' | 'team' | 'admin' | 'pending', Scope[]> = {
  sorter: ['scan:write', 'batches:read'],
  team: ['scan:write', 'batches:read', 'batches:read_all'],
  admin: ['scan:write', 'batches:read', 'batches:read_all', 'exports:create', 'batches:process'],
  pending: [],
};

interface Entry { hash: Uint8Array; hashHex: string; user_id: string; name: string; role: 'sorter' | 'team' | 'admin' | 'pending'; store_id: string | null }
interface Config { entries: Entry[]; secret: Uint8Array<ArrayBuffer> }

const enc = new TextEncoder();
const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
const bytesToHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => { const p = s.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(p + '='.repeat((4 - (p.length % 4)) % 4)), (ch) => ch.charCodeAt(0)); };
const sha256 = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** Constant-time equality for equal-length byte strings (no early exit). */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/**
 * Parses PREVIEW_TEST_KEYS: a JSON array of {sha256, user_id, name, role, store_id?}. sha256 is the lowercase hex SHA-256 of the full
 * key string. role is sorter, team, admin or pending (no scopes). store_id is optional (`sto_` + 10-32 lower-case letters or
 * digits); when present it goes on the principal, where the tenant helper reads it. Entries without it work as before. Any problem (bad JSON, bad field, duplicate hash or user) disables preview auth entirely (fail closed).
 */
export function parseKeys(raw: string | undefined): Entry[] | null {
  if (!raw) return null;
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_ENTRIES) return null;
  const out: Entry[] = []; const hashes = new Set<string>(); const users = new Set<string>();
  for (const x of list as Record<string, unknown>[]) {
    if (!x || typeof x !== 'object') return null;
    const { sha256: h, user_id, name, role, store_id } = x;
    if (typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h)) return null;
    if (typeof user_id !== 'string' || !USER_ID_RE.test(user_id)) return null;
    if (typeof name !== 'string' || name.length < 1 || name.length > 60) return null;
    if (typeof role !== 'string' || !ROLES.includes(role as Role)) return null;
    if (store_id !== undefined && (typeof store_id !== 'string' || !STORE_ID_RE.test(store_id))) return null;
    if (hashes.has(h) || users.has(user_id)) return null;
    hashes.add(h); users.add(user_id);
    out.push({ hash: hexToBytes(h), hashHex: h, user_id, name, role: role as Entry['role'], store_id: typeof store_id === 'string' ? store_id : null });
  }
  return out;
}

/** The three fail-closed conditions. Returns the parsed config, or null when preview auth must be off. */
export function previewConfig(env: PreviewAuthEnv | undefined, requestUrl: string): Config | null {
  if (!env || env.AUTH_MODE !== 'preview') return null;
  let host: string;
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { return null; }
  if (!PREVIEW_HOST_RE.test(host)) return null;
  const entries = parseKeys(env.PREVIEW_TEST_KEYS);
  const secret = env.PREVIEW_SESSION_SECRET ? new Uint8Array(enc.encode(env.PREVIEW_SESSION_SECRET)) : null;
  if (!entries || !secret || secret.length < 32) return null;
  return { entries, secret };
}

// store_id rides as an extra field (the Principal type is the A&S seam; scanner/tenant.ts reads it). Only set when the entry has one.
const principalOf = (e: Entry): Principal => ({
  user_id: e.user_id, name: e.name, role: e.role, scopes: [...ROLE_SCOPES[e.role]], key_id: `kid_${e.hashHex.slice(0, 12)}`, mode: 'test',
  ...(e.store_id ? { store_id: e.store_id } : {}),
} as Principal);

/** Finds the entry for a presented key. Hashes it, then compares against EVERY entry (no early exit, constant time). */
async function entryForKey(cfg: Config, key: string): Promise<Entry | null> {
  if (!KEY_RE.test(key)) return null;
  const h = await sha256(key);
  let found: Entry | null = null;
  for (const e of cfg.entries) if (timingSafeEqual(h, e.hash) && !found) found = e;
  return found;
}

const hmacKey = (secret: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

/** Cookie value: base64url(JSON {v, kid, iat, exp}) "." base64url(HMAC-SHA256(secret, first part)). No name, role or scopes inside. */
export async function signSession(cfg: Config, e: Entry, nowS: number): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ v: 1, kid: e.hashHex.slice(0, 32), iat: nowS, exp: nowS + SESSION_TTL_S })));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(cfg.secret), enc.encode(body)));
  return `${body}.${b64url(mac)}`;
}

/** Checks the HMAC (crypto.subtle.verify, constant time), the lifetime, and that the key is still listed. Role comes from the secret now. */
export async function readSession(cfg: Config, value: string, nowS: number): Promise<Entry | null> {
  if (value.length > 512) return null;
  const m = /^([A-Za-z0-9_-]{1,400})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!m) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await hmacKey(cfg.secret), unb64url(m[2]), enc.encode(m[1])); } catch { return null; }
  if (!ok) return null;
  let p: { v?: unknown; kid?: unknown; iat?: unknown; exp?: unknown };
  try { p = JSON.parse(new TextDecoder().decode(unb64url(m[1]))); } catch { return null; }
  if (p.v !== 1 || typeof p.kid !== 'string' || !/^[0-9a-f]{32}$/.test(p.kid)) return null;
  if (typeof p.iat !== 'number' || typeof p.exp !== 'number' || !Number.isInteger(p.iat) || !Number.isInteger(p.exp)) return null;
  if (p.exp - p.iat !== SESSION_TTL_S || p.iat > nowS + 60 || nowS >= p.exp) return null;
  const kid = enc.encode(p.kid);
  let found: Entry | null = null;
  for (const e of cfg.entries) if (timingSafeEqual(kid, enc.encode(e.hashHex.slice(0, 32))) && !found) found = e;
  return found;
}

function cookieValue(header: string | null | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) return part.slice(i + 1).trim() || null;
  }
  return null;
}

export const sessionCookie = (value: string) => `${SESSION_COOKIE}=${value}; Max-Age=${SESSION_TTL_S}; Path=/; HttpOnly; Secure; SameSite=Lax`;
export const clearedCookie = () => `${SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`;

/** The real verifier for pts-v2 until Better Auth: preview-only, and the same as DenyAllVerifier everywhere else. */
export class PreviewVerifier implements AuthVerifier {
  constructor(private env: PreviewAuthEnv | undefined, private now: () => number = () => Math.floor(Date.now() / 1000)) {}
  async verifyKey(request: Request): Promise<Principal | null> {
    const cfg = previewConfig(this.env, request.url); if (!cfg) return null;
    const m = /^Bearer\s+(\S+)$/i.exec((request.headers.get('authorization') ?? '').trim());
    const e = m ? await entryForKey(cfg, m[1]) : null;
    return e ? principalOf(e) : null;
  }
  async verifySession(request: Request): Promise<Principal | null> {
    const cfg = previewConfig(this.env, request.url); if (!cfg) return null;
    const v = cookieValue(request.headers.get('cookie'));
    const e = v ? await readSession(cfg, v, this.now()) : null;
    return e ? principalOf(e) : null;
  }
}

/**
 * Coarse sign-in limiter, per isolate (Pages has no shared counter without new infrastructure): at most `perIp` tries per
 * minute from one IP and `global` tries per minute in total. Keys are 256-bit random, so this is abuse control, not the
 * only defence against guessing. Failed tries count the same as good ones.
 */
export class SignInLimiter {
  private hits = new Map<string, number[]>(); private all: number[] = [];
  constructor(private perIp = 10, private global = 60, private windowMs = 60_000) {}
  take(ip: string, nowMs: number): number | null {
    const cut = nowMs - this.windowMs;
    this.all = this.all.filter((t) => t > cut);
    const mine = (this.hits.get(ip) ?? []).filter((t) => t > cut);
    if (mine.length >= this.perIp || this.all.length >= this.global) {
      const oldest = Math.min(mine.length >= this.perIp ? mine[0] : Infinity, this.all.length >= this.global ? this.all[0] : Infinity);
      return Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
    }
    mine.push(nowMs); this.all.push(nowMs); this.hits.set(ip, mine);
    if (this.hits.size > 5000) this.hits.clear();
    return null;
  }
}

/** Same-origin only (the sign-in page is on this site): exact Origin match; with no Origin, Sec-Fetch-Site: same-origin. */
function sameOriginOnly(c: Context) {
  const origin = c.req.header('origin'); const site = c.req.header('sec-fetch-site');
  const ok = origin ? origin === new URL(c.req.url).origin && (site === undefined || site === 'same-origin') : site === 'same-origin';
  if (!ok) throw problem(403, 'cross_origin_refused');
}

const SIGN_IN_MAX_BYTES = 1024;

/** Mounts POST /auth/preview-sign-in and POST /auth/sign-out on the platform app (under /api/v1). Both are 404 off preview. */
export function mountPreviewAuth(app: { post: (path: string, ...h: MiddlewareHandler[]) => unknown }, base: string,
  o: { limiter?: SignInLimiter; now?: () => number } = {}) {
  const limiter = o.limiter ?? new SignInLimiter();
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const off = () => problem(404, 'not_found', { detail: 'No such API route' });

  app.post(`${base}/auth/preview-sign-in`, async (c) => {
    const cfg = previewConfig(c.env as PreviewAuthEnv, c.req.url); if (!cfg) throw off();
    sameOriginOnly(c);
    if (c.req.header('authorization')) throw problem(400, 'invalid_request', { detail: 'Send the key in the body, not in Authorization.' });
    const wait = limiter.take(c.req.header('cf-connecting-ip') ?? 'unknown', now() * 1000);
    if (wait !== null) throw problem(429, 'rate_limited', { retry_after_s: wait, detail: 'Too many sign-in tries. Wait and try again.' }, { 'Retry-After': String(wait) });
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')) throw problem(400, 'invalid_request', { detail: 'Send JSON: {"key": "..."}' });
    const declared = Number(c.req.header('content-length'));
    if (Number.isFinite(declared) && declared > SIGN_IN_MAX_BYTES) throw problem(413, 'body_too_large', { limit_bytes: SIGN_IN_MAX_BYTES });
    const text = await readCapped(c.req.raw, SIGN_IN_MAX_BYTES);
    let body: unknown; try { body = JSON.parse(text); } catch { throw problem(400, 'invalid_request', { detail: 'Send JSON: {"key": "..."}' }); }
    const key = body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 1 ? (body as { key?: unknown }).key : undefined;
    if (typeof key !== 'string') throw problem(400, 'invalid_request', { detail: 'Send JSON: {"key": "..."}' });
    const e = await entryForKey(cfg, key.trim());
    if (!e) throw problem(401, 'api_key_invalid', { detail: 'That test key is not valid here.' });
    const value = await signSession(cfg, e, now());
    return new Response(JSON.stringify({ user: { id: e.user_id, name: e.name, role: e.role }, expires_in_s: SESSION_TTL_S }), {
      status: 200, headers: { 'content-type': 'application/json', 'set-cookie': sessionCookie(value) },
    });
  });

  app.post(`${base}/auth/sign-out`, async (c) => {
    const cfg = previewConfig(c.env as PreviewAuthEnv, c.req.url); if (!cfg) throw off();
    sameOriginOnly(c);
    return new Response(null, { status: 204, headers: { 'set-cookie': clearedCookie() } });
  });
}

async function readCapped(req: Request, limit: number): Promise<string> {
  if (!req.body) return '';
  const reader = req.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel().catch(() => {}); throw problem(413, 'body_too_large', { limit_bytes: limit }); }
    chunks.push(value);
  }
  const buf = new Uint8Array(total); let off = 0; for (const ch of chunks) { buf.set(ch, off); off += ch.byteLength; }
  return new TextDecoder().decode(buf);
}
