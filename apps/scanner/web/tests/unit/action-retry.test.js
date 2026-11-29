// One key per tap (finish, hold, part-out, keep). A 409 that means "already done", after a timeout, is not a new failure.
import {describe, it, expect} from 'vitest';
import {stickyAction} from '../../../../../public/scanner/js/api.js';
import {keepPlan} from '../../../../../public/scanner/js/action-retry.js';

const timeout = {ok: false, status: 0, problem: {code: 'timeout'}};
const conflict = (code) => ({ok: false, status: 409, problem: {code}});

describe('one key per action', () => {
  it('finish, hold and part-out reuse the key after a timeout, and a following already-done 409 succeeds', async () => {
    for (const code of ['batch_finished', 'decision_not_allowed', 'card_decided']) {
      const act = stickyAction();
      const keys = [];
      const first = await act.run(key => { keys.push(key); return timeout; });
      expect(first.problem.code).toBe('timeout');
      const second = await act.run(key => { keys.push(key); return conflict(code); });
      expect(keys[0]).toBe(keys[1]);
      expect(second.already).toBe(true);
      expect(second.ok).toBe(true);
    }
  });
  it('a write_conflict after a timeout is still a failure, and the same key is kept for the real retry', async () => {
    const act = stickyAction();
    const keys = [];
    await act.run(key => { keys.push(key); return timeout; });
    const again = await act.run(key => { keys.push(key); return conflict('write_conflict'); });
    expect(again.already).toBeUndefined();
    expect(again.problem.code).toBe('write_conflict');
    await act.run(key => { keys.push(key); return {ok: true, status: 200, data: {}}; });
    expect(new Set(keys).size).toBe(1);
  });
  it('a finished keep can start a new one, and a timed-out keep cannot', async () => {
    const act = stickyAction();
    expect(act.fresh()).toBe(false);
    act.markUsed();
    expect(act.fresh()).toBe(true);
    act.markTimeout();
    expect(act.fresh()).toBe(false);
  });
  it('a 409 that did not follow a timeout stays an error', async () => {
    const act = stickyAction();
    const r = await act.run(() => conflict('batch_finished'));
    expect(r.ok).toBe(false);
    expect(r.already).toBeUndefined();
  });
  it('keep sends one event, retries that same id, and a refusal after a timeout is already done', () => {
    const id = 'web-keep-key-12345678';
    const waiting = [{client_event_id: id}];
    const rejected = [{client_event_id: id, reason: 'decision_not_allowed'}];
    expect(keepPlan({id, waiting: [], rejected: [], timedOut: false})).toBe('send');
    expect(keepPlan({id, waiting, rejected: [], timedOut: true})).toBe('retry');
    expect(keepPlan({id, waiting: [], rejected, timedOut: true})).toBe('done');
    expect(keepPlan({id, waiting: [], rejected, timedOut: false})).toBe('leave');
    expect(keepPlan({id, waiting: [], rejected: [{client_event_id: id, reason: 'payload_too_large'}], timedOut: true})).toBe('leave');
  });
});
