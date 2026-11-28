// Playwright for the scanner screens. Two servers on fixed ports (web/README.md):
//   local    4791: public/ + the real scanner app, local in-memory D1, test-only fake verifier (tests/helpers/local-server.ts)
//   shipped  4792: `wrangler pages dev public` as shipped (DenyAllVerifier: every scanner call is 401)
import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60000,
  reporter: [['list']],
  use: {viewport: {width: 1280, height: 800}, timezoneId: 'America/Chicago', locale: 'en-US'},
  projects: [
    {name: 'local', testIgnore: /shipped\.spec\.js/, use: {baseURL: 'http://localhost:4791'}},
    {name: 'shipped', testMatch: /shipped\.spec\.js/, use: {baseURL: 'http://127.0.0.1:4792'}},
  ],
  webServer: [
    {command: 'npx tsx tests/helpers/local-server.ts --port 4791', cwd: '..', url: 'http://localhost:4791/scanner/', reuseExistingServer: false, timeout: 30000},
    {command: 'npx wrangler pages dev ../../public --ip 127.0.0.1 --port 4792 --compatibility-date 2026-11-01', cwd: '..', url: 'http://127.0.0.1:4792/scanner/', reuseExistingServer: false, timeout: 90000,
      env: {WRANGLER_SEND_METRICS: 'false'}},
  ],
});
