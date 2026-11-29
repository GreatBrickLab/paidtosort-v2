// Entry for mounting the scanner inside pts-v2's Pages Functions router (functions/api/[[path]].js).
// Built into pages-bundle/scanner.mjs by `npm run bundle:pages` (pts-v2 CI has no npm install step).
//
// FAIL-CLOSED: createApp() defaults to A&S's PreviewVerifier, which refuses every call (401) unless AUTH_MODE=preview, both
// preview secrets and a <name>.pts-v2.pages.dev preview host all hold (src/platform/preview-auth.ts), and to no recognizer
// (503) unless RECOGNIZER=brickognize, or RECOGNIZER=sample on a preview host with AUTH_MODE=preview (see pickRecognizer in app.ts). Tests inject fakes through tests/helpers only.
import { createApp, type Env } from './app';

const app = createApp({ log: () => {} }); // the pts-v2 router writes the one log line

export function handleScanner(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> | Response {
  return app.fetch(request, env, ctx);
}
