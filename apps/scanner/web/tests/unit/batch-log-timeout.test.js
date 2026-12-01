// A timed-out pass must not start another one (A&S, #29 follow-up). A fast failure still follows up, covered in batch-log.test.js.
import {describe, it, expect} from 'vitest';
import {openBatchLog, syncText} from '../../../../../public/scanner/js/batch-log.js';
import {SLOW_CONNECTION} from '../../../../../public/scanner/js/api.js';

const SAM = {id: 'usr_sam_test', name: 'Sam'};
const tick = () => new Promise(r => setTimeout(r, 0));
function box() {
  const rows = new Map();
  return {rows, list: async (id, user) => [...rows.values()].filter(r => r.batch_id === id && r.user_id === user), put: async e => { rows.set(e.client_event_id, e); },
    remove: async ids => ids.forEach(i => rows.delete(i)), deviceId: async () => 'dev-test', close() {}, quarantineOthers: async () => 0};
}
function open(api) {
  const q = [];
  return openBatchLog('bat_test', {user: SAM, outbox: box(), api, setTimer: fn => q.push(fn), clearTimer() {}});
}

describe('timeout is one wait', () => {
  it('retryNow during a timed-out send does not start a second pass, and the line says slow connection', async () => {
    let gate = null; let posts = 0; let pulls = 0;
    const api = {
      getMe: async () => ({ok: true, status: 200, data: {user: SAM}}),
      listEvents: async () => { pulls++; return {ok: true, status: 200, data: {page: {count: 0, number: 1, size: 100, links: {next: null, previous: null}}, lastSeq: 0, results: []}}; },
      appendEvents: async () => { posts++; await new Promise(r => { gate = r; }); return {ok: false, status: 0, problem: {kind: 'timeout', field: null, detail: 'slow', fields: {}}}; },
    };
    const log = await open(api);
    const first = log.append('drawer.opened', {code: 'a1'});
    await tick(); await tick();
    const waited = log.retryNow();
    let settled = false; waited.then(() => { settled = true; });
    await tick();
    expect(settled).toBe(false);
    expect(posts).toBe(1);
    const pullsAtHang = pulls;
    gate();
    await waited; await first; await tick();
    expect(posts).toBe(1);
    expect(pulls).toBe(pullsAtHang);
    expect(log.status().online).toBe(true);
    expect(log.status().error).toBe(SLOW_CONNECTION);
    expect(syncText(log.status()).text).not.toMatch(/Offline/);
    expect(syncText(log.status()).text).toContain(SLOW_CONNECTION);
  });
  it('a keep reuses one client_event_id, and forget drops that refusal', async () => {
    const id = 'web-keep-key-12345678';
    const api = {
      getMe: async () => ({ok: true, status: 200, data: {user: SAM}}),
      listEvents: async () => ({ok: true, status: 200, data: {page: {count: 0, number: 1, size: 100, links: {next: null, previous: null}}, lastSeq: 0, results: []}}),
      appendEvents: async () => ({ok: false, status: 0, problem: {kind: 'timeout', field: null, detail: 'slow', fields: {}}}),
    };
    const log = await open(api);
    await log.append('card.decided', {card_id: 'crd_1', state: 'approved'}, id);
    await log.append('card.decided', {card_id: 'crd_1', state: 'approved'}, id);
    await tick();
    expect(log.waitingEvents().map(e => e.client_event_id)).toEqual([id]);
    expect(log.status().online).toBe(true);
    api.appendEvents = async () => ({ok: true, status: 200, data: {acks: [], rejected: [{client_event_id: id, reason: 'decision_not_allowed'}], last_seq: 0}});
    await log.retryNow();
    expect(log.status().rejected.map(r => r.reason)).toEqual(['decision_not_allowed']);
    await log.forget(id);
    expect(log.status().rejected).toEqual([]);
    expect(log.waitingEvents()).toEqual([]);
  });
});
