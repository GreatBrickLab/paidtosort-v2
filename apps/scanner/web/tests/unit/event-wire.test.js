// The outbox keeps events in the stored form; shared/event-wire.js converts to and from the public API form (O-9, O-7,
// API Manager #66 F1/N5: camelCase payload keys only, UPPER choices only, card.edited `field` as the public field name).
import {describe, it, expect} from 'vitest';
import {toWire, fromWire, typeToWire, typeFromWire} from '../../../../../public/scanner/js/shared/event-wire.js';

const DEVICE_EVENTS = [
  {type: 'batch.renamed', payload: {name: 'Tuesday tub'}},
  {type: 'batch.noted', payload: {note: 'From the estate lot'}},
  {type: 'drawer.opened', payload: {code: 'a1'}},
  {type: 'photo.taken', payload: {photo_id: 'ph_1', boxes: [{x: 1, y: 2, w: 3, h: 4}]}},
  {type: 'card.edited', payload: {card_id: 'crd_1', field: 'color_id', to: 11}},
  {type: 'card.edited', payload: {card_id: 'crd_1', field: 'part_no', to: '3794', name: 'Plate', item_type: 'P'}},
  {type: 'card.edited', payload: {card_id: 'crd_1', field: 'qty', to: 3}},
  {type: 'card.decided', payload: {card_id: 'crd_1', state: 'set_aside'}},
  {type: 'card.decided', payload: {card_id: 'crd_1', state: 'held', reason: 'missing_piece'}},
  {type: 'card.reopened', payload: {card_id: 'crd_1'}},
];
const keysDeep = (v, out = []) => { if (Array.isArray(v)) v.forEach(x => keysDeep(x, out)); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); keysDeep(x, out); } return out; };

describe('event-wire', () => {
  it('types map both ways', () => {
    expect(typeToWire('card.parted_out')).toBe('scanner:cardPartedOut');
    expect(typeFromWire('scanner:cardPartedOut')).toBe('card.parted_out');
    expect(typeFromWire('something')).toBe('something');
  });
  it('every device event goes out camelCase with UPPER choices and round-trips to the stored form', () => {
    for (const e of DEVICE_EVENTS) {
      const w = toWire({client_event_id: 'ce-0001-test', device_id: 'dev-1', ...e});
      expect(w.clientEventId).toBe('ce-0001-test'); expect(w.deviceId).toBe('dev-1');
      expect(w.type).toMatch(/^scanner:[a-z]+[A-Z]/);
      expect(keysDeep(w).filter(k => k.includes('_')), e.type).toEqual([]);
      const back = fromWire({id: 'evt_1', seq: 1, type: w.type, payload: w.payload, userId: 'usr_1', keyId: null, deviceId: 'dev-1', at: 'x'});
      expect(back.type).toBe(e.type); expect(back.payload, e.type).toEqual(e.payload);
    }
  });
  it('N5: card.edited `field` is the public field name on the wire; other keys named field are untouched', () => {
    expect(toWire({client_event_id: 'ce-0002-test', type: 'card.edited', payload: {card_id: 'c', field: 'color_id', to: 5}}).payload).toEqual({cardId: 'c', field: 'colorId', to: 5});
    expect(fromWire({type: 'scanner:cardEdited', payload: {cardId: 'c', field: 'colorId', to: 5}}).payload).toEqual({card_id: 'c', field: 'color_id', to: 5});
    expect(toWire({client_event_id: 'ce-0003-test', type: 'batch.noted', payload: {field: 'some_text'}}).payload).toEqual({field: 'some_text'});
  });
  it('choices: UPPER out, lower-case in; free text is never changed', () => {
    const w = toWire({client_event_id: 'ce-0004-test', type: 'card.decided', payload: {card_id: 'c', state: 'set_aside'}});
    expect(w.payload.state).toBe('SET_ASIDE');
    expect(toWire({client_event_id: 'ce-0005-test', type: 'batch.noted', payload: {note: 'set_aside'}}).payload.note).toBe('set_aside');
  });
});
