// pages/batch.js fig routes: signed out comes from the shared isSignedOut check (A&S #61 review L2), never a status test.
import {describe, it, expect} from 'vitest';
import {figSay} from '../../../../../public/scanner/js/fig-say.js';

const OUT = 'You are signed out. Sign in again, then try again.';
const me = status => async () => ({ok: status === 200, status});

describe('figSay', () => {
  it('401 is signed out without asking /me', async () => {
    let asked = 0;
    expect(await figSay({ok: false, status: 401, problem: {code: 'unauthenticated'}}, async () => { asked++; return {status: 200}; })).toBe(OUT);
    expect(asked).toBe(0);
  });
  it('403 with /me refused too is signed out; 403 with /me 200 is not (it shows the reason instead)', async () => {
    expect(await figSay({ok: false, status: 403, problem: {code: 'forbidden', title: 'Not allowed'}}, me(403))).toBe(OUT);
    expect(await figSay({ok: false, status: 403, problem: {code: 'forbidden', title: 'Not allowed'}}, me(200))).not.toBe(OUT);
  });
  it('known problems, offline and timeouts keep their own lines', async () => {
    // Told apart by status and field key only (C10); the counts come from the screen (ctx), not the body.
    expect(await figSay({ok: false, status: 409, problem: {kind: 'http', field: 'fig', detail: 'x', fields: {}}}, me(200))).toBe('Still looking for a minifig. Wait a moment, then tap again.');
    expect(await figSay({status: 0}, me(200))).toBe('Parting out and holding need the server. Try again when you are back online.');
    expect(await figSay({ok: false, status: 409, problem: {kind: 'http', field: 'pieces', detail: 'x', fields: {}}}, me(200), {pieces: {decided: 2, total: 5}})).toMatch(/2 of 5 pieces/);
    expect(await figSay({ok: false, status: 409, problem: {kind: 'http', field: 'pieces', detail: 'x', fields: {}}}, me(200))).toBe("Some of this fig's pieces are already decided. Reopen them first, then undo.");
    expect(await figSay({ok: false, status: 409, problem: {kind: 'http', field: null, detail: 'This change is not allowed right now.', fields: {}}}, me(200))).toBe("That didn't work. This change is not allowed right now (409).");
  });
});
