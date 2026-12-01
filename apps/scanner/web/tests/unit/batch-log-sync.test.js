// batch-log: what a sync keeps (the first typed spelling, L-63/L-64) and how a refused call is read (shared isSignedOut, C1).
import {describe, it, expect} from 'vitest';
import {syncText} from '../../../../../public/scanner/js/batch-log.js';
import {memOutbox, fakeServer, open, tick} from './batch-log-fakes.js';

describe('first typed spelling (e2e T17)', () => {
  it('the first typed spelling survives a sync while the pull has not brought the event back yet (L-63, L-64; e2e T17)', async () => {
    const srv = fakeServer(); srv.api.listEvents = async () => ({ok: true, status: 200, data: {page: {count: 0, number: 1, size: 100, links: {next: null, previous: null}}, lastSeq: 0, results: []}});
    const log = await open(srv, memOutbox());
    await log.append('drawer.opened', {code: '3d'}); await tick();
    expect(log.status().pending).toBe(0);
    expect(log.state().drawers.map(d => [d.code, d.entered])).toEqual([['3D', '3d']]);
    await log.append('drawer.opened', {code: '3D'}); await tick();
    expect(log.state().drawers.map(d => [d.code, d.entered])).toEqual([['3D', '3d']]);
  });
});

describe('signed out uses the shared isSignedOut check (C1): never "gone" when /me is refused too', () => {
  it('a 403 on send with /me refused too is signed out, outbox kept; with /me 200 it is gone', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    srv.api.appendEvents = async () => ({ok: false, status: 403, problem: {kind: 'http', field: null, detail: 'You do not have permission to perform this action.', fields: {}}});
    await log.append('drawer.opened', {code: 'g1'}); await tick();
    expect(log.status()).toMatchObject({gone: true, signedOut: false});
    const srv2 = fakeServer(); const log2 = await open(srv2, memOutbox());
    srv2.api.appendEvents = async () => ({ok: false, status: 403, problem: {kind: 'http', field: null, detail: 'You do not have permission to perform this action.', fields: {}}});
    let calls = 0; const real2 = srv2.api.getMe;
    srv2.api.getMe = async () => (++calls === 1 ? real2() : {ok: false, status: 403, problem: {kind: 'http', field: null, detail: 'You do not have permission to perform this action.', fields: {}}});
    await log2.append('drawer.opened', {code: 'g2'}); await tick();
    expect(log2.status()).toMatchObject({gone: false, signedOut: true, pending: 1});
    expect(syncText(log2.status())).toMatchObject({signIn: true});
  });
  it('/me refused before a send (the same-user check) is signed out, not gone', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    srv.api.getMe = async () => ({ok: false, status: 403, problem: {kind: 'http', field: null, detail: 'You do not have permission to perform this action.', fields: {}}});
    await log.append('drawer.opened', {code: 'g3'}); await tick();
    expect(log.status()).toMatchObject({gone: false, signedOut: true, pending: 1});
  });
});


describe('a 403 on the sync pull step goes through isSignedOut (A&S #61 review L1)', () => {
  it('pull 403 with /me refused too: signed out, never gone, and a change made then stays in the outbox', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    srv.api.listEvents = async () => ({ok: false, status: 403, problem: {kind: 'http', field: null, detail: 'You do not have permission to perform this action.', fields: {}}});
    srv.api.getMe = async () => ({ok: false, status: 403, problem: {kind: 'http', field: null, detail: 'You do not have permission to perform this action.', fields: {}}});
    await log.retryNow();
    expect(log.status()).toMatchObject({gone: false, signedOut: true});
    await log.append('drawer.opened', {code: 'h1'}); await tick();
    expect(log.status()).toMatchObject({gone: false, signedOut: true, pending: 1});
    expect(syncText(log.status())).toMatchObject({signIn: true, text: 'Signed out · 1 change waiting, kept on this device'});
  });
  it('pull 403 with /me 200 is gone (no access to this batch), not signed out', async () => {
    const srv = fakeServer(); const log = await open(srv, memOutbox());
    srv.api.listEvents = async () => ({ok: false, status: 403, problem: {kind: 'http', field: null, detail: 'You do not have permission to perform this action.', fields: {}}});
    await log.retryNow();
    expect(log.status()).toMatchObject({gone: true, signedOut: false});
  });
});
