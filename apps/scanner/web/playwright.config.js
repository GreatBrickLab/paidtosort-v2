// Playwright for the scanner screens. Two servers on fixed ports (web/README.md):
//   local    4791: public/ + the real scanner app, local in-memory D1, test-only fake verifier (tests/helpers/local-server.ts)
//   shipped  4792: `wrangler pages dev public` as shipped (DenyAllVerifier: every scanner call is the signed-out 403)
import {defineConfig} from '@playwright/test';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeCameraClip} from './tests/e2e/photos.js';

// Chromium's fake camera plays a made-up clip of three parts on a mat (tests/e2e/photos.js); camera permission is auto-granted.
const CLIP = join(tmpdir(), 'pts-scanner-camera.y4m');
writeCameraClip(CLIP);
const CAMERA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${CLIP}`];

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60000,
  reporter: [['list']],
  use: {viewport: {width: 1280, height: 800}, timezoneId: 'America/Chicago', locale: 'en-US'},
  projects: [
    {name: 'local', testIgnore: /shipped\.spec\.js/, use: {baseURL: 'http://localhost:4791', launchOptions: {args: CAMERA}}},
    {name: 'shipped', testMatch: /shipped\.spec\.js/, use: {baseURL: 'http://127.0.0.1:4792'}},
  ],
  webServer: [
    {command: 'npx tsx tests/helpers/local-server.ts --port 4791', cwd: '..', url: 'http://localhost:4791/scanner/', reuseExistingServer: false, timeout: 30000},
    // From the repo root so Pages finds functions/, like the CI contract job; wrangler comes from apps/scanner's devDependencies.
    {command: 'apps/scanner/node_modules/.bin/wrangler pages dev public --d1 DB=pts-v2-e2e --ip 127.0.0.1 --port 4792', cwd: '../../..', url: 'http://127.0.0.1:4792/scanner/', reuseExistingServer: false, timeout: 90000,
      env: {WRANGLER_SEND_METRICS: 'false'}},
  ],
});
