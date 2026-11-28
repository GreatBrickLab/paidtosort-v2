// TEST ONLY. Maps opaque in-memory `pts_test_…` tokens to principals. Injected by tests/helpers/harness.ts and
// tests/helpers/local-server.ts; never shipped in the Pages bundle and never selected by an env var.
import type { AuthVerifier, Principal } from '../../src/platform/auth';
import { SESSION_COOKIE } from '../../src/platform/security';

const TOKEN = /^pts_test_[A-Za-z0-9]{16,64}$/;

/**
 * Test/dev stand-in. Takes a map of opaque tokens to principals (built in memory by the tests). The same token works as
 * a Bearer key or as the session cookie value, so tests can drive both the script path and the browser path.
 * No hashing, no storage, no issuance.
 */
export class FakeLocalVerifier implements AuthVerifier {
  constructor(private tokens: Record<string, Principal>) {}
  async verify(request: Request): Promise<Principal | null> {
    const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const cookie = (request.headers.get('cookie') ?? '').split(';').map((p) => p.trim())
      .find((p) => p.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
    const t = bearer ?? cookie;
    return t && TOKEN.test(t) ? this.tokens[t] ?? null : null;
  }
}
