// TEST ONLY. Local stand-in for "Pages preview" used by the Playwright tests: serves the repo's public/ folder and
// mounts the real public scanner API (createPublicApp: the edge over createApp) on an in-memory local D1 loaded with proposed-schema/, with the fake
// verifier injected. Never shipped, never selected by an env var, never talks to Cloudflare or a real recognizer.
// Session tokens live in memory for the life of the process only.
//   npx tsx tests/helpers/local-server.ts --port 4791
// Test-only routes: GET /__test/sign-in?as=<who>&next=/scanner/ , GET /__test/sign-out , POST /__test/reset ,
//   POST /__test/recognizer {next:[busy|error|timeout|none|hang|sure|unsure|low|longname|wanted|fig|weak|figlow|figclose|torso|torsoweak|figkeep|figcloseval|figmissing|fignopieces|fighead|orderpiece|plaintorso]} (forced answers, in order), GET /__test/recognizer (crop sizes seen)
// Part naming is the sample stand-in (SampleRecognizer) unless a test forces answers.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { Miniflare } from 'miniflare';
import { createPublicApp } from '../../src/app';
import { FixtureCatalog } from '../../src/scanner/adapters/catalog';
import type { Principal } from '../../src/platform/auth';
import { rand } from '../../src/platform/ids';
import { SESSION_COOKIE } from '../../src/platform/security';
import { FakeLocalVerifier } from './fake-auth';
import { PEOPLE, SCHEMA_TABLES, type Who, loadSchema } from './people';
import { headersFor, loadHeaders } from './pages-headers';
import { type Forced, SwitchRecognizer } from './switch-recognizer';

const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 4791;
const PUBLIC = new URL('../../../../public/', import.meta.url).pathname;
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

const mf = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response(null) } }', d1Databases: ['DB'] });
const db = await mf.getD1Database('DB');
async function resetDb() {
  for (const t of [...SCHEMA_TABLES].reverse()) await db.prepare(`DROP TABLE IF EXISTS ${t}`).run();
  await loadSchema(db);
}
await resetDb();

const tokens: Record<string, Principal> = {}; const tokenOf = {} as Record<Who, string>;
for (const [k, v] of Object.entries(PEOPLE)) { const t = `pts_test_${rand(32).replace(/[^A-Za-z0-9]/g, 'x')}`; tokens[t] = v; tokenOf[k as Who] = t; }
const recognizer = new SwitchRecognizer();
const app = createPublicApp({ verifier: new FakeLocalVerifier(tokens), log: () => {}, deps: { recognizer, catalog: new FixtureCatalog() } });

const HEADERS = loadHeaders(join(PUBLIC, '_headers'));
async function staticFile(path: string): Promise<Response> {
  let p = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '');
  if (p.endsWith('/')) p += 'index.html';
  else if (!extname(p)) p += '.html'; // like Pages: /scanner/batch serves batch.html
  const headers = { ...headersFor(HEADERS, path), 'cache-control': 'no-store' };
  try {
    const body = await readFile(join(PUBLIC, p));
    return new Response(body, { headers: { ...headers, 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' } });
  } catch {
    if (p.endsWith('.html') && !path.endsWith('.html') && !path.endsWith('/')) return new Response(null, { status: 308, headers: { location: `${path}/` } });
    return new Response('Not found', { status: 404, headers });
  }
}

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/')) return app.fetch(req, { DB: db });
  if (url.pathname === '/__test/reset' && req.method === 'POST') { await resetDb(); recognizer.reset(); return new Response(null, { status: 204 }); }
  if (url.pathname === '/__test/recognizer') {
    if (req.method === 'POST') { recognizer.queue.push(...((await req.json()) as { next: Forced[] }).next); return new Response(null, { status: 204 }); }
    return Response.json({ queued: recognizer.queue.length, seen: recognizer.seen });
  }
  if (url.pathname === '/__test/sign-in') {
    const who = url.searchParams.get('as') as Who;
    if (!tokenOf[who]) return new Response('unknown test user', { status: 400 });
    const next = url.searchParams.get('next')?.startsWith('/') ? url.searchParams.get('next')! : '/scanner/';
    return new Response(null, { status: 302, headers: { location: next, 'set-cookie': `${SESSION_COOKIE}=${tokenOf[who]}; Path=/; Secure; HttpOnly; SameSite=Lax` } });
  }
  if (url.pathname === '/__test/sign-out') return new Response(null, { status: 302, headers: { location: '/scanner/', 'set-cookie': `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0` } });
  return staticFile(url.pathname);
}

// This D1 build deadlocks when a write of several events (part-out) overlaps a card-list read, and the request never
// finishes. Run one request at a time. A batch is written that way anyway.
let apiTail: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = apiTail.then(fn, fn);
  apiTail = run.then(() => {}, () => {});
  return run;
}

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v); else if (Array.isArray(v)) headers.set(k, v.join(', '));
  const body = chunks.length && !['GET', 'HEAD'].includes(req.method ?? 'GET') ? Buffer.concat(chunks) : undefined;
  const out = await oneAtATime(() => route(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body })));
  const head: Record<string, string> = {}; out.headers.forEach((v, k) => { head[k] = v; });
  res.writeHead(out.status, head);
  res.end(Buffer.from(await out.arrayBuffer()));
});
// Node closes idle keep-alive sockets after 5 s, but the browser may reuse one at that moment (e.g. right after a reload) and
// the request fails as "no connection". Keep idle sockets well past the browser's own reuse window.
server.keepAliveTimeout = 120_000;
server.headersTimeout = 125_000;
server.listen(port, () => console.log(`local test server on http://localhost:${port}/scanner/`));
