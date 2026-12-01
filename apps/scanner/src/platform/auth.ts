// AUTH SEAM. Accounts and Security owns identity: sign-in, sessions, roles, API keys, secrets (Huddle, Nov 24 2026 11:43 AM CT).
// This file is ONLY the seam where A&S's verifier plugs in, plus the credential rule A&S wrote for it
// (v2-requireAuth-spec.md, Nov 28 2026): cookie for the browser OR key for scripts, never both; the verifier decides.
//     verifySession(request) / verifyKey(request) -> Principal { user_id, role, scopes, ... }   or null (→ 401)
// Scope checks (→ 403) use the scopes A&S returns. Nothing here issues, stores, hashes or rotates keys or sessions.
// Shipped default: DenyAllVerifier (every call 401) until A&S's verifier lands. The test stand-in lives only in
// tests/helpers/fake-auth.ts and is injected by the test harness, never switched on by env. See BACKEND-REQUEST-AS-v2.md.
import type { Context, MiddlewareHandler } from 'hono';
import { problem } from './problem';
import { hasKeyCredential, hasSessionCookie } from './security';

export type Scope = 'scan:write' | 'batches:read' | 'batches:read_all' | 'exports:create' | 'batches:process';
// Roles per V2-SECURITY-CONTRACT.md §4. No partner role for now (Huddle 11:56 AM CT); every query stays scoped by owner
// so a scoped partner role can be added later without changing the scanner's access rules.
export type Role = 'sorter' | 'team' | 'admin' | 'pending';

export interface Principal {
  user_id: string; name: string; role: Role; scopes: Scope[];
  key_id: string | null; mode: 'test' | 'live';
  /** Set by requireAuth: which credential signed this request in. */
  auth?: 'cookie' | 'key';
}

/**
 * The one interface A&S's auth replaces. Each returns null when that credential is not valid. requireAuth picks exactly
 * one of them from the request's headers and never falls back to the other.
 */
export interface AuthVerifier {
  verifySession(request: Request): Promise<Principal | null>;
  verifyKey(request: Request): Promise<Principal | null>;
}

/** user ids must fit the scan_* tables (1 to 64 characters); anything else from a verifier fails closed. */
const validUserId = (id: unknown) => typeof id === 'string' && id.length >= 1 && id.length <= 64;
const BEARER = /^Bearer\s+\S+$/i;

/**
 * A&S requireAuth spec §2, rows 1 to 5. Header-only: never reads the body (M1). Runs after oneCredentialOnly and
 * sameSiteForCookies, so row 1 and the cookie same-site check have already happened; row 1 is repeated here so this
 * middleware is safe on its own.
 */
export function requireAuth(getVerifier: (c: Context) => AuthVerifier): MiddlewareHandler {
  return async (c, next) => {
    const key = hasKeyCredential(c.req.header('authorization'));
    const cookie = hasSessionCookie(c.req.header('cookie'));
    if (key && cookie) throw problem(400, 'ambiguous_credentials', { detail: 'Use either an API key or a session cookie, not both.' });
    if (!key && !cookie) throw problem(401, 'unauthenticated', { detail: 'Sign in, or send Authorization: Bearer <your API key>.' }, { 'WWW-Authenticate': 'Bearer realm="paidtosort"' });
    let p: Principal | null;
    if (key) {
      p = BEARER.test(c.req.header('authorization')!.trim()) ? await getVerifier(c).verifyKey(c.req.raw) : null;
      if (!p || !validUserId(p.user_id)) throw problem(401, 'api_key_invalid', { detail: 'The key is unknown, revoked or expired, or not for this environment.' }, { 'WWW-Authenticate': 'Bearer realm="paidtosort", error="invalid_token"' });
      p = { ...p, auth: 'key' };
    } else {
      p = await getVerifier(c).verifySession(c.req.raw);
      if (!p || !validUserId(p.user_id)) throw problem(401, 'session_invalid', { detail: 'Your sign-in has ended. Sign in again.' });
      p = { ...p, auth: 'cookie' };
    }
    c.set('principal' as never, p as never);
    await next();
  };
}

/** Allow-list: only sorter, team and admin may use the scanner. Pending, declined or any other role gets 403 (contract §4). */
const SCANNER_ROLES: ReadonlySet<string> = new Set(['sorter', 'team', 'admin']);
export const isScannerRole = (role: unknown): role is 'sorter' | 'team' | 'admin' => typeof role === 'string' && SCANNER_ROLES.has(role);
export const requireRole: MiddlewareHandler = async (c, next) => {
  if (!SCANNER_ROLES.has(principalOf(c).role)) throw problem(403, 'forbidden', { need: 'role', detail: 'This account has no scanner role yet. Ask an admin.' });
  await next();
};

export const principalOf = (c: Context): Principal => c.get('principal' as never) as Principal;
export const hasScope = (p: Principal, s: Scope) => p.scopes.includes(s);
/** Function-level check: 403 `forbidden` with `need` = the missing scope. Object-level checks live in scanner/access.ts. */
export function requireScope(c: Context, s: Scope): Principal {
  const p = principalOf(c);
  if (!hasScope(p, s)) throw problem(403, 'forbidden', { need: s, detail: `This account needs the ${s} scope.` });
  return p;
}

/** Fail-closed verifier for shared deploys until A&S's real verifier lands: every key and session is refused (401). */
export class DenyAllVerifier implements AuthVerifier {
  async verifySession(): Promise<Principal | null> { return null; }
  async verifyKey(): Promise<Principal | null> { return null; }
}
