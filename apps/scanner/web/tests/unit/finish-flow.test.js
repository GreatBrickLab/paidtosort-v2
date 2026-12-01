// Finish must not stay on "Finishing…" with its buttons off when the server never answers (A&S, #28 follow-up).
import {describe, it, expect, vi, afterEach} from 'vitest';
import {createFinishFlow} from '../../../../../public/scanner/js/finish-flow.js';

const realFetch = globalThis.fetch; const realTimeout = AbortSignal.timeout;
afterEach(() => { globalThis.fetch = realFetch; AbortSignal.timeout = realTimeout; });

describe('finish flow', () => {
  const log = () => ({retryNow: async () => {}, status: () => ({pending: 0})});
  // DRF bodies (platform job P): no code; the screen decides on status and field key, and shows the detail (C10).
  const refused = (detail, status = 409) => new Response(JSON.stringify({detail}), {status, headers: {'content-type': 'application/json'}});
  const FINISHED = 'This batch is already finished.';
  const NOT_AUTH = 'Authentication credentials were not provided.';
  const NO_PERM = 'You do not have permission to perform this action.';

  it('signed out is the shared isSignedOut check: a 403 with /me refused too says signed out; a 403 with /me 200 does not (C1)', async () => {
    for (const [meStatus, signedOut] of [[403, true], [200, false]]) {
      globalThis.fetch = async (url, init) => {
        if (String(url).endsWith('/scanner/me/')) return meStatus === 200 ? new Response(JSON.stringify({user: {id: 'usr_x', role: 'SORTER'}, storeKnown: true}), {status: 200, headers: {'content-type': 'application/json'}}) : refused(NOT_AUTH, 403);
        if ((init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify({id: 'bat_1', status: 'FINISHED'}), {status: 200, headers: {'content-type': 'application/json'}});
        return refused(NO_PERM, 403);
      };
      const flow = createFinishFlow({id: 'bat_1', log: log(), onChange() {}, focusCard() {}});
      await flow.reopen();
      expect(flow.state.message === 'You are signed out. Sign in again, then try again.', `me ${meStatus}`).toBe(signedOut);
    }
  });

  it('a hung finish call ends with the slow-connection line and the buttons come back', async () => {
    AbortSignal.timeout = () => { const c = new AbortController(); setTimeout(() => c.abort(), 20); return c.signal; };
    globalThis.fetch = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason ?? new Error('aborted'))));
    const onChange = vi.fn();
    const flow = createFinishFlow({id: 'bat_1', log: log(), onChange, focusCard() {}});
    const run = flow.finish();
    expect(flow.state.busy).toBe('finish');
    await run;
    expect(flow.state.busy).toBeNull();
    expect(flow.state.message).toBe('Slow connection, still saving. Try again.');
    expect(flow.state.tone).toBe('bad');
    expect(onChange).toHaveBeenCalled();
  });

  it('one finish reuses one Idempotency-Key, and batch_finished after the timeout is already done', async () => {
    AbortSignal.timeout = () => { const c = new AbortController(); setTimeout(() => c.abort(), 20); return c.signal; };
    const keys = [];
    let hang = true;
    globalThis.fetch = (url, init) => {
      if ((init.method ?? 'GET') === 'GET') return Promise.resolve(new Response(JSON.stringify({id: 'bat_1', status: 'FINISHED'}), {status: 200, headers: {'content-type': 'application/json'}}));
      keys.push(init.headers['idempotency-key']);
      if (hang) return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
      return Promise.resolve(refused(FINISHED));
    };
    const pulls = [];
    const flow = createFinishFlow({id: 'bat_1', log: {retryNow: async () => { pulls.push(1); }, status: () => ({pending: 0})}, onChange() {}, focusCard() {}});
    await flow.finish();
    expect(flow.state.message).toBe('Slow connection, still saving. Try again.');
    hang = false;
    await flow.finish();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(flow.state.message).toBeNull();
    expect(flow.state.busy).toBeNull();
    expect(pulls.length).toBeGreaterThanOrEqual(2);
  });

  it('a 409 after the timeout, with the fresh batch not finished, shows the real conflict', async () => {
    AbortSignal.timeout = () => { const c = new AbortController(); setTimeout(() => c.abort(), 20); return c.signal; };
    let hang = true; let reads = 0;
    globalThis.fetch = (url, init) => {
      if ((init.method ?? 'GET') === 'GET') { reads++; return Promise.resolve(new Response(JSON.stringify({id: 'bat_1', status: 'OPEN'}), {status: 200, headers: {'content-type': 'application/json'}})); }
      if (hang) return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
      return Promise.resolve(refused(FINISHED));
    };
    const flow = createFinishFlow({id: 'bat_1', log: log(), onChange() {}, focusCard() {}});
    await flow.finish();
    hang = false;
    await flow.finish();
    expect(reads).toBeGreaterThanOrEqual(1);
    expect(flow.state.message).toBe('This batch is already finished.');
    expect(flow.state.tone).toBe('bad');
  });

  it('batch_finished with no timeout before it is the mapped message, not a success', async () => {
    globalThis.fetch = () => Promise.resolve(refused(FINISHED));
    const flow = createFinishFlow({id: 'bat_1', log: log(), onChange() {}, focusCard() {}});
    await flow.finish();
    expect(flow.state.message).toBe('This batch is already finished.');
    expect(flow.state.tone).toBe('bad');
  });
});
