// TEST ONLY. Maps opaque in-memory `pts_test_…` tokens to principals. Injected by tests/helpers/harness.ts and
// tests/helpers/local-server.ts; never shipped in the Pages bundle and never selected by an env var.
import type { AuthVerifier, Principal } from '../../src/platform/auth';
import { SESSION_COOKIE } from '../../src/platform/security';

const TOKEN = /^pts_test_[A-Za-z0-9]{16,64}$/;

/**
 * Test/dev stand-in for A&S's verifier. The same in-memory token works as a Bearer key or as the session cookie value,
 * so tests can drive both paths. Counts calls so tests can prove a path was never tried. No hashing, no storage.
 */
export class FakeLocalVerifier implements AuthVerifier {
  public sessionCalls = 0;
  public keyCalls = 0;
  constructor(private tokens: Record<string, Principal>) {}
  async verifySession(request: Request): Promise<Principal | null> {
    this.sessionCalls++;
    const t = (request.headers.get('cookie') ?? '').split(';').map((p) => p.trim())
      .find((p) => p.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
    return t && TOKEN.test(t) ? this.tokens[t] ?? null : null;
  }
  async verifyKey(request: Request): Promise<Principal | null> {
    this.keyCalls++;
    const t = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    return t && TOKEN.test(t) ? this.tokens[t] ?? null : null;
  }
  get calls() { return this.sessionCalls + this.keyCalls; }
}
