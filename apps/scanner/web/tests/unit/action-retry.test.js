// One key per tap (finish, hold, part-out, keep, this is a minifig). A 409 after a timeout is done only when the fresh state
// shows what the sorter tapped; otherwise it is the real conflict.
import {describe, it, expect} from 'vitest';
import {stickyAction} from '../../../../../public/scanner/js/api.js';
import {keepPlan, LANDED} from '../../../../../public/scanner/js/action-retry.js';

// Public error shape (platform job P): a 409 is told apart by status, field key and Retry-After only, never by text (C10).
const timeout = {ok: false, status: 0, problem: {kind: 'timeout', field: null, detail: 'slow', fields: {}}, retryAfterS: null};
/** A rule refusal: 409, detail only, no Retry-After. */
const conflict = (detail = 'This change is not allowed right now.') => ({ok: false, status: 409, problem: {kind: 'http', field: null, detail, fields: {}}, retryAfterS: null});
/** The write conflict: the one 409 with Retry-After (C7). */
const writeConflict = {ok: false, status: 409, problem: {kind: 'http', field: null, detail: 'busy', fields: {}}, retryAfterS: 1};
/** A branched 409 with a field key ({"card": [...]}) is a real answer, not "already done". */
const fieldConflict = {ok: false, status: 409, problem: {kind: 'http', field: 'card', detail: 'x', fields: {card: ['x']}}, retryAfterS: null};
const yes = async () => true; const no = async () => false;

describe('one key per action', () => {
  it('reuses the key after a timeout, and an already-done 409 succeeds only when the fresh state matches', async () => {
    for (const detail of ['This batch is already finished.', 'Not allowed now.', 'Any wording at all']) {
      const act = stickyAction();
      const keys = [];
      expect((await act.run(key => { keys.push(key); return timeout; }, yes)).problem.kind).toBe('timeout');
      const second = await act.run(key => { keys.push(key); return conflict(detail); }, yes);
      expect(keys[0]).toBe(keys[1]);
      expect(second).toMatchObject({ok: true, already: true});
    }
  });
  it('a 409 after a timeout whose fresh state does not match is the real conflict, and the next tap gets a new key', async () => {
    const act = stickyAction();
    const keys = [];
    await act.run(key => { keys.push(key); return timeout; }, no);
    const r = await act.run(key => { keys.push(key); return conflict(); }, no);
    expect(r).toMatchObject({ok: false, status: 409});
    expect(r.already).toBeUndefined();
    await act.run(key => { keys.push(key); return conflict(); }, yes);
    expect(keys[2]).not.toBe(keys[1]);
  });
  it('with no state check given, a 409 after a timeout is never assumed done', async () => {
    const act = stickyAction();
    await act.run(() => timeout);
    expect((await act.run(() => conflict())).ok).toBe(false);
  });
  it('a write_conflict after a timeout is still a failure, and the same key is kept for the real retry', async () => {
    const act = stickyAction();
    const keys = [];
    let checked = false;
    await act.run(key => { keys.push(key); return timeout; });
    const again = await act.run(key => { keys.push(key); return writeConflict; }, async () => { checked = true; return true; });
    expect(again.retryAfterS).toBe(1);
    expect(checked).toBe(false);
    const branched = await act.run(key => { keys.push(key); return fieldConflict; }, async () => { checked = true; return true; });
    expect(branched.ok).toBe(false); expect(checked).toBe(false);
    await act.run(key => { keys.push(key); return {ok: true, status: 200, data: {}}; });
    expect(new Set(keys).size).toBe(1);
  });
  it('a 409 that did not follow a timeout stays an error, without reading the state', async () => {
    const act = stickyAction();
    let checked = false;
    const r = await act.run(() => conflict(), async () => { checked = true; return true; });
    expect(r.ok).toBe(false); expect(checked).toBe(false);
  });
  it('the fresh state each tap must show', () => {
    expect(LANDED.finish({status: 'FINISHED'})).toBe(true); expect(LANDED.finish({status: 'OPEN'})).toBe(false);
    expect(LANDED.hold({held: true, state: 'SET_ASIDE'})).toBe(true); expect(LANDED.hold({held: false, state: 'SET_ASIDE'})).toBe(false);
    expect(LANDED['part-out']({state: 'PARTED_OUT'})).toBe(true); expect(LANDED['part-out']({state: 'PENDING'})).toBe(false);
    expect(LANDED.keep({itemType: 'M', state: 'APPROVED'})).toBe(true); expect(LANDED.keep({itemType: 'M', state: 'DROPPED'})).toBe(false);
    expect(LANDED['as-fig']({itemType: 'M'})).toBe(true); expect(LANDED['as-fig']({itemType: 'P'})).toBe(false);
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
