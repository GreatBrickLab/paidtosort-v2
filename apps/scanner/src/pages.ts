// Entry for mounting the scanner inside pts-v2's Pages Functions router (functions/api/[[path]].js).
// Built into pages-bundle/scanner.mjs by `npm run bundle:pages` (pts-v2 CI has no npm install step).
//
// FAIL-CLOSED: createApp() defaults to A&S's PreviewVerifier, which refuses every call (401) unless AUTH_MODE=preview, both
// preview secrets and a <name>.pts-v2.pages.dev preview host all hold (src/platform/preview-auth.ts), and to no recognizer
// (503) unless RECOGNIZER=brickognize, or RECOGNIZER=sample on a preview host with AUTH_MODE=preview (see pickRecognizer in app.ts). Tests inject fakes through tests/helpers only.
import { createApp, type Env } from './app';

/**
 * The pts-v2 router writes the one line per request, so the scanner's own line is kept only when naming failed: that line
 * adds `naming_error` and `upstream_status`, which the router can't see. Same line as everywhere else (src/platform/base.ts):
 * request id, method, path, route, status, time and those two fields; never a body, header, cookie or token.
 */
export function pagesLog(line: Record<string, unknown>, write: (s: string) => void = (s) => console.log(s)) {
  if (line.naming_error !== undefined) write(JSON.stringify(line));
}

const app = createApp({ log: (line) => pagesLog(line) });

export function handleScanner(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> | Response {
  return app.fetch(request, env, ctx);
}
