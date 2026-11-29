// One key per tap (finish, hold, part-out, keep, this is a minifig). A 409 after a timeout is done only when the fresh state
// shows what the sorter tapped; otherwise it is the real conflict.
import {describe, it, expect} from 'vitest';
import {stickyAction} from '../../../../../public/scanner/js/api.js';
import {keepPlan, LANDED} from '../../../../../public/scanner/js/action-retry.js';

const timeout = {ok: false, status: 0, problem: {code: 'timeout'}};
const conflict = code => ({ok: false, status: 409, problem: {code}});
const yes = async () => true; const no = async () => false;

describe('one key per action', () => {
  it('reuses the key after a timeout, and an already-done 409 succeeds only when the fresh state matches', async () => {
    for (const code of ['batch_finished', 'decision_not_allowed', 'card_decided']) {
      const act = stickyAction();
      const keys = [];
      expect((await act.run(key => { keys.push(key); return timeout; }, yes)).problem.code).toBe('timeout');
      const second = await act.run(key => { keys.push(key); return conflict(code); }, yes);
      expect(keys[0]).toBe(keys[1]);
      expect(second).toMatchObject({ok: true, already: true});
    }
  });
  it('a 409 after a timeout whose fresh state does not match is the real conflict, and the next tap gets a new key', async () => {
    const act = stickyAction();
    const keys = [];
    await act.run(key => { keys.push(key); return timeout; }, no);
    const r = await act.run(key => { keys.push(key); return conflict('decision_not_allowed'); }, no);
    expect(r).toMatchObject({ok: false, status: 409, problem: {code: 'decision_not_allowed'}});
    expect(r.already).toBeUndefined();
    await act.run(key => { keys.push(key); return conflict('decision_not_allowed'); }, yes);
    expect(keys[2]).not.toBe(keys[1]);
  });
  it('with no state check given, a 409 after a timeout is never assumed done', async () => {
    const act = stickyAction();
    await act.run(() => timeout);
    expect((await act.run(() => conflict('batch_finished'))).ok).toBe(false);
  });
  it('a write_conflict after a timeout is still a failure, and the same key is kept for the real retry', async () => {
    const act = stickyAction();
    const keys = [];
    let checked = false;
    await act.run(key => { keys.push(key); return timeout; });
    const again = await act.run(key => { keys.push(key); return conflict('write_conflict'); }, async () => { checked = true; return true; });
    expect(again.problem.code).toBe('write_conflict');
    expect(checked).toBe(false);
    await act.run(key => { keys.push(key); return {ok: true, status: 200, data: {}}; });
    expect(new Set(keys).size).toBe(1);
  });
  it('a 409 that did not follow a timeout stays an error, without reading the state', async () => {
    const act = stickyAction();
    let checked = false;
    const r = await act.run(() => conflict('batch_finished'), async () => { checked = true; return true; });
    expect(r.ok).toBe(false); expect(checked).toBe(false);
  });
  it('the fresh state each tap must show', () => {
    expect(LANDED.finish({status: 'finished'})).toBe(true); expect(LANDED.finish({status: 'open'})).toBe(false);
    expect(LANDED.hold({held: true, state: 'set_aside'})).toBe(true); expect(LANDED.hold({held: false, state: 'set_aside'})).toBe(false);
    expect(LANDED['part-out']({state: 'parted_out'})).toBe(true); expect(LANDED['part-out']({state: 'pending'})).toBe(false);
    expect(LANDED.keep({item_type: 'M', state: 'approved'})).toBe(true); expect(LANDED.keep({item_type: 'M', state: 'dropped'})).toBe(false);
    expect(LANDED['as-fig']({item_type: 'M'})).toBe(true); expect(LANDED['as-fig']({item_type: 'P'})).toBe(false);
    expect(LANDED.keep(undefined)).toBe(false);
  });
});

describe('keep', () => {
  const id = 'web-keep-key-12345678';
  const ev = (cid, card = 'crd_1', state = 'approved') => ({client_event_id: cid, payload: {card_id: card, state}});
  const base = {id, cardId: 'crd_1', used: true, waiting: [], rejected: [], timedOut: false, landed: false};
  it('sends once, then resends that same event while it is the card\'s latest', () => {
    expect(keepPlan({...base, used: false})).toBe('send');
    expect(keepPlan({...base, waiting: [ev(id)]})).toBe('retry');
    expect(keepPlan({...base, waiting: [ev(id), ev('ce-other', 'crd_2')]})).toBe('retry');
  });
  it('Keep, Reopen, Drop, Keep: the last Keep is a new event, not a resend of the first', () => {
    const waiting = [ev(id), ev('ce-reopen'), ev('ce-drop', 'crd_1', 'dropped')];
    expect(keepPlan({...base, waiting})).toBe('new');
  });
  it('a keep that already went out, then Reopen, then Keep, is a new event', () => {
    expect(keepPlan({...base, waiting: [ev('ce-reopen')]})).toBe('new');
    expect(keepPlan(base)).toBe('new');
  });
  it('a refusal after a timeout is done only when the fresh card is kept', () => {
    const rejected = [{client_event_id: id, reason: 'decision_not_allowed'}];
    expect(keepPlan({...base, rejected, timedOut: true, landed: true})).toBe('done');
    expect(keepPlan({...base, rejected, timedOut: true, landed: false})).toBe('leave');
    expect(keepPlan({...base, rejected, timedOut: false, landed: true})).toBe('leave');
    expect(keepPlan({...base, rejected: [{client_event_id: id, reason: 'payload_too_large'}], timedOut: true, landed: true})).toBe('leave');
  });
});
