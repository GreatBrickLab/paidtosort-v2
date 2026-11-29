// Composition: the platform shell (src/platform) + the scanner section (src/scanner), mounted at /api/v1.
import { API_BASE } from './platform/conventions';
import { type AuthVerifier, requireAuth, requireRole } from './platform/auth';
import { PREVIEW_HOST_RE, PreviewVerifier, type PreviewAuthEnv, SignInLimiter, mountPreviewAuth } from './platform/preview-auth';
import { bodyCap, noImagesExcept, oneCredentialOnly, sameSiteForCookies } from './platform/security';
import { ID_LIMITS, MAX_JSON_BODY_BYTES, cropCountGuard } from './scanner/limits';
import { createPlatformApp, newSectionRouter } from './platform/base';
import { createScannerRouter, type ScannerDeps } from './scanner/api';
import { FixtureCatalog } from './scanner/adapters/catalog';
import { BrickognizeRecognizer, NotConfiguredRecognizer, type Recognizer } from './scanner/adapters/recognizer';
import { SampleRecognizer } from './scanner/adapters/sample-recognizer';
import { R } from './scanner/routes';
import spec from '../contract/openapi.json';

export interface Env extends PreviewAuthEnv { DB: D1Database; RECOGNIZER?: string; IDENTIFY_HOURLY_LIMIT?: string; IDENTIFY_PER_MINUTE_LIMIT?: string }

export interface AppOverrides {
  verifier?: AuthVerifier; deps?: Partial<ScannerDeps>; log?: (l: Record<string, unknown>) => void;
  /** Tests only: a clock (seconds) and limiter for the A&S preview sign-in. */
  previewAuth?: { now?: () => number; limiter?: SignInLimiter };
}

export const SPEC_DOC = {
  openapi: '3.1.0',
  info: {
    title: 'Paid to Sort v2 API: Part Scanner section', version: '0.1.0-draft1',
    contact: { name: 'Part Scanner v2 (paidtosort staff tools)', url: 'https://paidtosort.com' },
    description: [
      '**DRAFT 1** (Chris\'s process: draft → review → rebuilt twice into a clean final spec). Local work in progress; not deployed.',
      'Merged into the platform spec at `/api/v1/openapi.json` (server `/api/v1`, paths under `/scanner/`, operationIds and components prefixed `scanner`/`Scanner`).',
      'Every request needs exactly one credential: the platform session cookie (browsers, sent by the sign-in page) or an API key (`Authorization: Bearer …`, scripts). Both on one request is 400 `ambiguous_credentials`. Identity, roles and keys belong to Accounts and Security; the scanner only reads the scopes A&S gives it.',
      'Every POST/PATCH needs `Idempotency-Key`. Errors are RFC 9457 `application/problem+json` with `code` and `request_id`. Lists use `limit` + `cursor`. snake_case, UTC ISO 8601, money in integer cents with `currency`.',
      'Photos are never uploaded or stored; one small crop per part is named on the server by the free recognizer tier and held in memory for that call only.',
    ].join('\n\n'),
  },
  servers: [{ url: '/api/v1', description: 'Platform API base' }],
  security: [{ api_key: [] }],
  tags: Object.entries({
    me: 'Who the calling key belongs to, with role and scopes.',
    batches: 'A sorter\'s batches: create, rename, finish, reopen, mark processed.',
    sync: 'The batch event log, for offline devices and resume.',
    drawers: 'Drawer labels scanned into a batch.',
    photos: 'Photo counts only; photos are never uploaded.',
    cards: 'One card per found part: crop → name, edit, decide.',
    minifigs: 'Minifig part-out, hold and need-help.',
    exports: 'BSX (XML lot list), CSV and JSON exports of approved lots (admin).',
    finds: 'Team lists: held figs and Parts We Need finds.',
    meta: 'The scanner section of the OpenAPI spec.',
  }).map(([t, description]) => ({ name: `scanner-${t}`, description })),
};

export function buildScannerRouter(getDeps: Parameters<typeof createScannerRouter>[0]) {
  const r = createScannerRouter(getDeps);
  r.openAPIRegistry.registerComponent('securitySchemes', 'api_key', { type: 'http', scheme: 'bearer',
    description: 'Scripts send an API key (`Authorization: Bearer …`), issued and verified by the platform account service. Keys carry scopes; every query is scoped to the key owner.' });
  return r;
}

/** The OpenAPI document generated from the zod schemas (single source). */
export function generateSpec() {
  const r = buildScannerRouter(() => { throw new Error('spec only'); });
  return r.getOpenAPI31Document(SPEC_DOC as never);
}

export function createApp(over: AppOverrides = {}) {
  const knownPaths = Object.values(R).map((x: any) => `${API_BASE}${x.path}`);
  const app = createPlatformApp({ log: over.log, knownPaths: () => knownPaths });
  // Shipped default: A&S's PreviewVerifier, which is fail-closed (every caller 401, same as DenyAllVerifier) unless
  // AUTH_MODE=preview, both preview secrets and a *.pts-v2.pages.dev preview host all hold. Tests may inject a fake one.
  const getVerifier = (c: { env: unknown }): AuthVerifier => over.verifier ?? new PreviewVerifier(c.env as Env, over.previewAuth?.now);
  const isIdRoute = (m: string, p: string) => m === 'POST' && (/^\/api\/v1\/scanner\/batches\/[^/]+\/cards$/.test(p) || /^\/api\/v1\/scanner\/cards\/[^/]+\/identify$/.test(p));
  // 1) header-only guards (one credential, then the cookie same-site check), 2) auth, 3) only then read the body (A&S M1).
  app.use(`${API_BASE}/*`, oneCredentialOnly);
  app.use(`${API_BASE}/*`, sameSiteForCookies);
  app.use(`${API_BASE}/scanner/*`, requireAuth(getVerifier));
  app.use(`${API_BASE}/scanner/*`, requireRole);
  app.use(`${API_BASE}/scanner/*`, bodyCap((m, p) => (isIdRoute(m, p) ? ID_LIMITS.maxIdBodyBytes : MAX_JSON_BODY_BYTES)));
  app.use(`${API_BASE}/scanner/*`, noImagesExcept(isIdRoute));
  app.use(`${API_BASE}/scanner/*`, cropCountGuard(isIdRoute));
  const scanner = buildScannerRouter((c) => {
    const env = c.env as Env;
    return {
      db: env.DB, catalog: new FixtureCatalog(),
      recognizer: pickRecognizer(env, c.req.url),
      identifyHourlyLimit: env.IDENTIFY_HOURLY_LIMIT ? Number(env.IDENTIFY_HOURLY_LIMIT) : ID_LIMITS.perHour,
      identifyPerMinuteLimit: env.IDENTIFY_PER_MINUTE_LIMIT ? Number(env.IDENTIFY_PER_MINUTE_LIMIT) : ID_LIMITS.perMinute,
      spec, ...over.deps,
    } as ScannerDeps;
  });
  // A&S preview-only sign-in / sign-out (404 everywhere else). Not part of the scanner OpenAPI section.
  mountPreviewAuth(app as never, API_BASE, over.previewAuth);
  app.route(API_BASE, scanner);
  return app;
}

export { newSectionRouter };

/**
 * RECOGNIZER picks part naming, per request. Anything else refuses with 503 `recognizer_not_configured`:
 * - `brickognize`: the free public Brickognize API, server side, crops only (Chris's pick, G-20, Nov 28).
 * - `sample` (the free offline stand-in, names end in "(sample name)") only when AUTH_MODE=preview AND the request host is
 *   a preview deployment host (PREVIEW_HOST_RE, the same rule as A&S's preview sign-in). Anywhere else it is off.
 * Exported for tests.
 */
export function pickRecognizer(env: Pick<Env, 'RECOGNIZER' | 'AUTH_MODE'> | undefined, requestUrl: string): Recognizer {
  if (env?.RECOGNIZER === 'brickognize') return new BrickognizeRecognizer();
  if (env?.RECOGNIZER === 'sample' && env.AUTH_MODE === 'preview' && isPreviewHost(requestUrl)) return new SampleRecognizer();
  return new NotConfiguredRecognizer();
}
function isPreviewHost(url: string): boolean {
  try { return PREVIEW_HOST_RE.test(new URL(url).hostname.toLowerCase()); } catch { return false; }
}
