// Finish must not stay on "Finishing…" with its buttons off when the server never answers (A&S, #28 follow-up).
import {describe, it, expect, vi, afterEach} from 'vitest';
import {createFinishFlow} from '../../../../../public/scanner/js/finish-flow.js';

const realFetch = globalThis.fetch; const realTimeout = AbortSignal.timeout;
afterEach(() => { globalThis.fetch = realFetch; AbortSignal.timeout = realTimeout; });

describe('finish flow', () => {
  it('a hung finish call ends with "Still saving, try again." and the buttons come back', async () => {
    AbortSignal.timeout = () => { const c = new AbortController(); setTimeout(() => c.abort(), 20); return c.signal; };
    globalThis.fetch = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason ?? new Error('aborted'))));
    const log = {retryNow: async () => {}, status: () => ({pending: 0})};
    const onChange = vi.fn();
    const flow = createFinishFlow({id: 'bat_1', log, onChange, focusCard() {}});
    const run = flow.finish();
    expect(flow.state.busy).toBe('finish');
    await run;
    expect(flow.state.busy).toBeNull();
    expect(flow.state.message).toBe('Still saving, try again.');
    expect(flow.state.tone).toBe('bad');
    expect(onChange).toHaveBeenCalled();
  });
});
