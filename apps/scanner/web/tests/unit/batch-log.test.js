// batch-log.js with a fake outbox and a fake API: the outbox survives a reload, nothing is lost on errors,
// and the sync line never says "synced" while anything is waiting (v1 failures #1, #10, #11).
import {describe, it, expect} from 'vitest';
import {openBatchLog, syncText} from '../../../../../public/scanner/js/batch-log.js';

function memOutbox(rows = new Map()) {
  return {rows, list: async id => [...rows.values()].filter(r => r.batch_id === id), put: async e => { rows.set(e.client_event_id, e); },
    remove: async ids => ids.forEach(i => rows.delete(i)), deviceId: async () => 'dev-test', close() {}};
}
function fakeServer() {
  const events = []; const s = {events, down: 0, offline: false, refuse: null, posts: 0};
  s.api = {
    async listEvents(_id, {afterSeq}) {
      if (s.offline) return {ok: false, status: 0, problem: {code: 'offline'}};
      return {ok: true, status: 200, data: {data: events.filter(e => e.seq > afterSeq), has_more: false, next_cursor: null}};
    },
    async appendEvents(_id, list) {
      s.posts++;
      if (s.offline) return {ok: false, status: 0, problem: {code: 'offline'}};
      if (s.down) return {ok: false, status: s.down, problem: {code: 'unavailable', title: 'The scanner is busy'}};
      const acks = []; const rejected = [];
      for (const e of list) {
        if (s.refuse) { rejected.push({client_event_id: e.client_event_id, reason: s.refuse}); continue; }
        const have = events.find(x => x.cid === e.client_event_id);
        if (have) { acks.push({client_event_id: e.client_event_id, seq: have.seq, replayed: true}); continue; }
        const row = {seq: events.length + 1, type: e.type, payload: {...e.payload, code: String(e.payload.code).toUpperCase()}, user_id: 'usr_sam_test', device_id: e.device_id, at: '2026-11-28T12:00:00.000Z', cid: e.client_event_id};
        events.push(row); acks.push({client_event_id: e.client_event_id, seq: row.seq, replayed: false});
      }
      return {ok: true, status: 200, data: {acks, rejected, last_seq: events.length}};
    },
  };
  return s;
}
const timers = () => { const q = []; return {setTimer: (fn, ms) => { q.push({fn, ms}); return q.length; }, clearTimer: () => {}, q}; };
const open = (srv, outbox, extra = {}) => openBatchLog('bat_test', {outbox, api: srv.api, ...timers(), ...extra});
const tick = () => new Promise(r => setTimeout(r, 0));

describe('batch-log', () => {
  it('a drawer label is sent, acknowledged and shows as synced', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    await log.append('drawer.opened', {code: '3d'}); await tick();
    expect(log.state().drawers.map(d => d.code)).toEqual(['3D']);
    expect(log.status().pending).toBe(0);
    expect(syncText(log.status()).text).toMatch(/^All changes synced/);
    expect(srv.events).toHaveLength(1);
  });
  it('while the server is down the change waits on the device, survives a reload, then syncs once', async () => {
    const srv = fakeServer(); srv.down = 503; const box = memOutbox();
    const log = await open(srv, box);
    await log.append('drawer.opened', {code: 'a1'}); await tick();
    expect(log.state().drawers.map(d => d.code)).toEqual(['A1']);
    expect(syncText(log.status())).toMatchObject({tone: 'bad', retry: true});
    expect(syncText(log.status()).text).toContain('1 change waiting');
    expect(syncText(log.status()).text).not.toMatch(/synced/i);
    log.close();
    const again = await open(srv, box);
    expect(again.state().drawers.map(d => d.code)).toEqual(['A1']);
    expect(again.status().pending).toBe(1);
    srv.down = 0; await again.retryNow();
    expect(again.status().pending).toBe(0); expect(srv.events).toHaveLength(1); expect(box.rows.size).toBe(0);
  });
  it('offline: "N changes waiting, kept on this device", then synced when back online', async () => {
    const srv = fakeServer(); let online = true;
    const log = await open(srv, memOutbox(), {isOnline: () => online});
    online = false; srv.offline = true;
    await log.append('drawer.opened', {code: 'b2'}); await log.append('drawer.opened', {code: 'b3'}); await tick();
    expect(syncText(log.status()).text).toBe('Offline · 2 changes waiting, kept on this device');
    online = true; srv.offline = false; await log.setOnline(true);
    expect(syncText(log.status()).text).toMatch(/^All changes synced/);
    expect(srv.events.map(e => e.payload.code)).toEqual(['B2', 'B3']);
  });
  it('a lost reply is safe: the resend is acknowledged as a replay, not stored twice', async () => {
    const srv = fakeServer(); const box = memOutbox();
    const log = await open(srv, box);
    const real = srv.api.appendEvents; let lose = true;
    srv.api.appendEvents = async (...a) => { const r = await real(...a); if (lose) { lose = false; return {ok: false, status: 0, problem: {code: 'offline'}}; } return r; };
    await log.append('drawer.opened', {code: 'c1'}); await tick();
    expect(log.status().pending).toBe(1);
    await log.retryNow();
    expect(log.status().pending).toBe(0); expect(srv.events).toHaveLength(1);
    expect(log.state().drawers).toHaveLength(1);
  });
  it('a refused change leaves the outbox and is listed, so the screen can say so', async () => {
    const srv = fakeServer(); srv.refuse = 'batch_finished';
    const log = await open(srv, memOutbox());
    await log.append('drawer.opened', {code: 'd1'}); await tick();
    expect(log.status().pending).toBe(0);
    expect(log.status().rejected).toMatchObject([{reason: 'batch_finished', event: {type: 'drawer.opened'}}]);
    expect(log.state().drawers).toEqual([]);
    log.dismissRejected(); expect(log.status().rejected).toEqual([]);
  });
  it("a second device sees the first device's drawers", async () => {
    const srv = fakeServer();
    const one = await open(srv, memOutbox()); await one.append('drawer.opened', {code: 'e1'}); await one.append('drawer.opened', {code: 'e2'}); await tick();
    const two = await open(srv, memOutbox());
    expect(two.state().drawers.map(d => d.code)).toEqual(['E1', 'E2']); expect(two.state().current_drawer).toBe('E2');
  });
  it('signed out and gone are reported, never shown as synced', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    srv.api.appendEvents = async () => ({ok: false, status: 401, problem: {code: 'unauthenticated'}});
    await log.append('drawer.opened', {code: 'f1'}); await tick();
    expect(syncText(log.status())).toMatchObject({tone: 'warn', signIn: true, text: 'Signed out · 1 change waiting, kept on this device'});
    srv.api.listEvents = async () => ({ok: false, status: 404, problem: {code: 'not_found'}});
    srv.api.appendEvents = async () => ({ok: false, status: 404, problem: {code: 'not_found'}});
    await log.retryNow(); expect(log.status().gone).toBe(true);
  });
});

describe('syncText never claims synced while anything waits', () => {
  const base = {online: true, signedOut: false, error: null, lastSyncAt: '2026-11-28T12:00:00.000Z'};
  it.each([[1, 'info'], [5, 'info']])('%i waiting', (n, tone) => {
    const t = syncText({...base, pending: n});
    expect(t.tone).toBe(tone); expect(t.text).toBe(`${n} change${n === 1 ? '' : 's'} waiting · sending`); expect(t.text).not.toMatch(/synced/i);
  });
  it('nothing waiting and a sync time → synced', () => expect(syncText({...base, pending: 0}, () => '6:00 AM').text).toBe('All changes synced · 6:00 AM'));
  it('error names the real cause and offers Try now', () => expect(syncText({...base, pending: 2, error: 'The scanner is busy (503).'})).toEqual({tone: 'bad', text: 'Not sent: The scanner is busy (503). · 2 changes waiting', retry: true}));
});
