// Composition: the platform shell (src/platform) + the scanner section (src/scanner), mounted at /api/v1.
import { API_BASE } from './platform/conventions';
import { type AuthVerifier, requireAuth, requireRole } from './platform/auth';
import { problem } from './platform/problem';
import { PREVIEW_HOST_RE, PreviewVerifier, type PreviewAuthEnv, SignInLimiter, mountPreviewAuth } from './platform/preview-auth';
import { bodyCap, noImagesExcept, oneCredentialOnly, sameSiteForCookies } from './platform/security';
import { ID_LIMITS, MAX_JSON_BODY_BYTES, cropCountGuard } from './scanner/limits';
import { createPlatformApp, newSectionRouter } from './platform/base';
import { createScannerRouter, type ScannerDeps } from './scanner/api';
import { type Catalog, FixtureCatalog, NotConfiguredCatalog } from './scanner/adapters/catalog';
import { BrickognizeRecognizer, NotConfiguredRecognizer, type Recognizer } from './scanner/adapters/recognizer';
import { SampleRecognizer } from './scanner/adapters/sample-recognizer';
import { R } from './scanner/routes';
import { DEFAULT_STORES, bindStore } from './scanner/tenant';
import * as S from './scanner/schemas';
import spec from '../contract/internal.json';
import publicSpec from '../contract/openapi.json';
import { publicDoc } from './platform/shape';
import { EDGE, createEdge, publicBody } from './platform/edge';

export interface Env extends PreviewAuthEnv { DB: D1Database; RECOGNIZER?: string; IDENTIFY_HOURLY_LIMIT?: string; IDENTIFY_PER_MINUTE_LIMIT?: string }

export interface AppOverrides {
  verifier?: AuthVerifier; deps?: Partial<ScannerDeps>; log?: (l: Record<string, unknown>) => void;
  /** Tests only: a clock (seconds) and limiter for the A&S preview sign-in. */
  previewAuth?: { now?: () => number; limiter?: SignInLimiter };
  /**
   * Tests only: let tests call the internal layer directly. Shipped code never sets it, and createPublicApp forces it off,
   * so as served every scanner request must carry the edge's in-process marker (A&S #66 B1).
   */
  testDirect?: boolean;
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
      'Until the Parts and Orders catalog feed exists, a deployment without the stand-in catalog (everything except preview) answers every `/scanner/*` call except this document with 503 `catalog_not_configured` (problem+json) and saves nothing.',
      '**Behavior changes while in draft (no version bump yet; bump before any external release).** Slice 6d.1: a card\'s `color_id` starts at the device\'s color guess for the part, not the first catalog color; `colors` are the best three by that guess (`score` is now the guess fit, was always null); `check_color` is no longer on every untouched card; `valid_colors` is new on every card. Slice 6d.2: the guess carries a required `algo`, the server stamps it `source: client`, cards and CSV/JSON exports gain `color_source`, CSV gains a last column `Color source`, and the "sure" thresholds apply only to known algos. Drawer-code widening (API-RULES §9.9): `ScannerDrawerCode` (the matching key in responses) is wider (max 128, the Key A pattern), so strict clients must accept the new pattern; the drawer `code`/`drawer_code` inputs take 1-128 code points (LF and CRLF allowed, other control characters refused, not blank) and answer 400 `invalid_request` with `errors[].code` `drawer_code_too_long`, `drawer_code_invalid_character` or `drawer_code_blank` (sync: `rejected[]` `bad_drawer_code`) instead of silently using the current drawer; drawers and export lots add `drawer_code_entered` (the spelling as typed, which exports now write); new drawer events carry a server-set `drawer_key` payload marker.',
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
  r.openAPIRegistry.register('ScannerCardMeta', S.CardMeta);
  r.openAPIRegistry.register('ScannerCardAddedPayload', S.CardAddedPayload);
  r.openAPIRegistry.register('ScannerCardEditedPayload', S.CardEditedPayload);
  return r;
}

/** The internal OpenAPI document generated from the zod schemas (single source): the views' own names. */
export function generateInternalSpec() {
  const r = buildScannerRouter(() => { throw new Error('spec only'); });
  return r.getOpenAPI31Document(SPEC_DOC as never);
}

/** The public description (platform job P): an independent product on common REST conventions (DRF style). */
export const PUBLIC_DESCRIPTION = [
  '**DRAFT** (0.2.0-draft1, platform job P). Local work in progress; not deployed. Breaking change from 0.1.0-draft1: every name, path, list, error and the auth header follow the conventions below (CHANGELOG).',
  'An independent product, built on common REST API conventions (Django REST Framework style): singular paths with a trailing slash, camelCase JSON, `?page=N` lists, DRF-style error bodies, `Authorization: Api-Key <key>`. Merged into the platform spec at `/api/v1/openapi.json` (server `/api/v1`, paths under `/scanner/`, operationIds and components prefixed `scanner`/`Scanner`).',
  'Every request needs exactly one credential: the platform session cookie (browsers, sent by the sign-in page) or an API key (`Authorization: Api-Key <key>`, scripts). Both on one request is a 400 non-field list, decided on presence only. Not signed in is always 403 `{"detail":"Authentication credentials were not provided."}`; `GET /scanner/me/` answers every signed-in caller, so a 403 there means signed out.',
  'Every POST/PATCH needs `Idempotency-Key`. Errors are `application/json` DRF bodies: `{"detail":...}`, `{"<field>":[...]}` or `[...]`, with the request id in `x-request-id` and waits in `Retry-After`. Lists are `{"page":{count,number,size,links},"results":[...]}`, 100 per page, `?page=N`; unknown query parameters are ignored. Choices are UPPER_CASE (protocol tokens, formats and outside codes are kept as they are); money is a 2-decimal string with `currency`; times are ISO 8601 with the store\'s UTC offset; event types are `scanner:<camelVerb>`.',
  'Photos are never uploaded or stored; one small crop per part is named on the server and held in memory for that call only.',
].join('\n\n');

/** The public OpenAPI document (contract/openapi.json): the internal one through the API edge rules (src/platform/shape.ts). */
export function generateSpec() {
  return publicDoc(generateInternalSpec(), PUBLIC_DESCRIPTION);
}

export function createApp(over: AppOverrides = {}) {
  const knownPaths = Object.values(R).map((x: any) => `${API_BASE}${x.path}`);
  const app = createPlatformApp({ log: over.log, knownPaths: () => knownPaths });
  // Shipped default: A&S's PreviewVerifier, which is fail-closed (every caller 401, same as DenyAllVerifier) unless
  // AUTH_MODE=preview, both preview secrets and a *.pts-v2.pages.dev preview host all hold. Tests may inject a fake one.
  const getVerifier = (c: { env: unknown }): AuthVerifier => over.verifier ?? new PreviewVerifier(c.env as Env, over.previewAuth?.now);
  const isIdRoute = (m: string, p: string) => m === 'POST' && (/^\/api\/v1\/scanner\/batches\/[^/]+\/cards$/.test(p) || /^\/api\/v1\/scanner\/cards\/[^/]+\/(?:identify|as-fig)$/.test(p));
  // 1) header-only guards (one credential, then the cookie same-site check), 2) auth, 3) only then read the body (A&S M1).
  // B1 (A&S #66): the internal scanner layer answers only requests the public edge handed it, marked by the EDGE symbol on
  // the env object (set in-process by src/platform/edge.ts; no header, cookie or URL can carry it). Anything else is a 404.
  app.use(`${API_BASE}/scanner/*`, async (c, next) => {
    if (!over.testDirect && !(c.env as Record<symbol, unknown> | undefined)?.[EDGE]) throw problem(404, 'not_found', { detail: 'Not found.' });
    await next();
  });
  app.use(`${API_BASE}/*`, oneCredentialOnly);
  app.use(`${API_BASE}/*`, sameSiteForCookies);
  app.use(`${API_BASE}/scanner/*`, requireAuth(getVerifier));
  // GET /scanner/me answers every signed-in caller, pending and store-less too (A&S API-O5-O6 C1): it is GET-only, writes
  // nothing and returns only the caller's own role, scopes and store state, so screens can say why they are gated, and a 403
  // or 401 on /me always means signed out. Every other scanner route keeps the role and store steps.
  const isMe = (c: { req: { method: string; path: string } }) => c.req.method === 'GET' && c.req.path === `${API_BASE}/scanner/me`;
  app.use(`${API_BASE}/scanner/*`, async (c, next) => (isMe(c) ? next() : requireRole(c, next)));
  // The caller's store, once, before any handler (A&S PR57 M1): an unknown store is 403 `need: store` and nothing is written.
  app.use(`${API_BASE}/scanner/*`, bindStore(() => over.deps?.stores ?? DEFAULT_STORES, isMe));
  // Production has no catalog feed yet (see pickCatalog): refuse every scanner call clearly, after auth, never on made-up data.
  const catalogFor = (c: { env: unknown; req: { url: string } }): Catalog => over.deps?.catalog ?? pickCatalog(c.env as Env | undefined, c.req.url);
  app.use(`${API_BASE}/scanner/*`, async (c, next) => {
    if (c.req.path !== `${API_BASE}/scanner/openapi.json` && catalogFor(c).notConfigured)
      throw problem(503, 'catalog_not_configured', { detail: 'The part catalog is not connected in this environment yet. Nothing is saved.' });
    await next();
  });
  app.use(`${API_BASE}/scanner/*`, bodyCap((m, p) => (isIdRoute(m, p) ? ID_LIMITS.maxIdBodyBytes : MAX_JSON_BODY_BYTES)));
  app.use(`${API_BASE}/scanner/*`, noImagesExcept(isIdRoute));
  app.use(`${API_BASE}/scanner/*`, cropCountGuard(isIdRoute));
  // Public requests only (they come through createPublicApp's edge): public body names to internal ones, after every guard above.
  app.use(`${API_BASE}/scanner/*`, publicBody);
  const scanner = buildScannerRouter((c) => {
    const env = c.env as Env;
    return {
      db: env.DB, catalog: pickCatalog(env, c.req.url),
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
 * The app as served (platform job P): the public edge (src/platform/edge.ts) in front of the internal app. Public paths,
 * names, lists and errors follow contract/openapi.json; the internal app is reachable only through it.
 */
export function createPublicApp(over: AppOverrides = {}) {
  // GET /scanner/openapi.json serves the public contract (contract/openapi.json) byte for byte in JSON terms (#66 F2).
  const inner = createApp({ ...over, testDirect: false, deps: { spec: publicSpec, ...over.deps } });
  const log = over.log ?? ((l: Record<string, unknown>) => console.log(JSON.stringify(l)));
  const edge = createEdge((req, env, ctx) => inner.fetch(req, env as never, ctx as never), { spec, publicSpec, log });
  return {
    fetch: (req: Request, env?: unknown, ctx?: unknown) => edge(req, env, ctx),
    request: (input: string, init: RequestInit = {}, env?: unknown) => edge(new Request(new URL(input, 'http://localhost'), init), env),
  };
}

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
/**
 * The stand-in fixture catalog (made-up values, a handful of parts) only on a preview deployment: AUTH_MODE=preview AND a preview
 * host, the same rule as the sample recognizer. Everywhere else, production included, the catalog is not configured and the
 * scanner refuses (503 `catalog_not_configured`) until Parts and Orders' feed exists. Tests and local dev inject FixtureCatalog.
 * The fixture is still inside the bundle (one bundle serves preview and production); this keeps it from ever being used.
 * Exported for tests.
 */
export function pickCatalog(env: Pick<Env, 'AUTH_MODE'> | undefined, requestUrl: string): Catalog {
  if (env?.AUTH_MODE === 'preview' && isPreviewHost(requestUrl)) return new FixtureCatalog();
  return new NotConfiguredCatalog();
}

function isPreviewHost(url: string): boolean {
  try { return PREVIEW_HOST_RE.test(new URL(url).hostname.toLowerCase()); } catch { return false; }
}
