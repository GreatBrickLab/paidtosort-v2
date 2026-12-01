// The one "signed out?" check (A&S API-O5-O6 C1; QA 7dec9a6f): 401 today, or a 403 whose GET /me is refused too (after P).
// A 403 with /me answering is "not allowed", and `need` is never read.
import {describe, it, expect} from 'vitest';
import {isSignedOut} from '../../../../../public/scanner/js/api.js';

const me = status => { const f = async () => { f.calls++; return {status, ok: status === 200}; }; f.calls = 0; return f; };

describe('isSignedOut', () => {
  it('401 is signed out without asking /me', async () => {
    const m = me(200); expect(await isSignedOut({status: 401}, m)).toBe(true); expect(m.calls).toBe(0);
  });
  it('403 is signed out only when /me is refused too', async () => {
    expect(await isSignedOut({status: 403}, me(403))).toBe(true);
    expect(await isSignedOut({status: 403}, me(401))).toBe(true);
    expect(await isSignedOut({status: 403}, me(200))).toBe(false);
  });
  it('ignores `need` in the body', async () => {
    expect(await isSignedOut({status: 403, problem: {need: 'role'}}, me(200))).toBe(false);
    expect(await isSignedOut({status: 403, problem: {need: 'store'}}, me(200))).toBe(false);
  });
  it('anything else is not signed out, and /me is not called', async () => {
    for (const status of [0, 400, 404, 409, 500, 503]) { const m = me(403); expect(await isSignedOut({status}, m)).toBe(false); expect(m.calls).toBe(0); }
  });
});
