// "One reducer" for cards: the server's views after the events must match the browser's overlay of the same events on
// the views from before them, for everything the overlay changes (state, qty, color, pick, allowed decisions).
import {describe, it, expect} from 'vitest';
import {overlay} from '../../../../../public/scanner/js/shared/cards.js';
import {reduce, rejectReason} from '../../../src/scanner/reducer';
import {cardView} from '../../../src/scanner/views';
import {FixtureCatalog} from '../../../src/scanner/adapters/catalog';
import {payloadChoices, toPublic} from '../../../src/platform/edge';
import {readFileSync} from 'node:fs';

// The browser reads public cards (camelCase, UPPER choices: platform job P), so the server's views go through the same
// public mapping the API edge applies before they are compared; the events stay in the stored form, as in the outbox.
const SPEC = JSON.parse(readFileSync(new URL('../../../contract/internal.json', import.meta.url), 'utf8'));
const CHOICES = payloadChoices(SPEC);
const pub = c => toPublic(SPEC, c, {$ref: '#/components/schemas/ScannerCard'}, 'scannerGetCard', {tz: 'America/Chicago', choices: CHOICES});

const cat = new FixtureCatalog();
const ZONE = {time_zone: 'America/Chicago', locale: 'en-US', now: new Date('2026-11-29T18:00:00.000Z')}; // zone is required (no default)
let seq = 0;
const ev = (type, payload = {}) => ({seq: ++seq, type, payload, user_id: 'usr_sam_test', device_id: null, at: '2026-11-29T12:00:00.000Z'});
const sure = part => ({status: 'ok', candidates: [{part_no: part, name: '', item_type: 'P', score: 0.93}]});
const close = {status: 'ok', candidates: [{part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.74}, {part_no: '3023', name: 'Plate 1 x 2', item_type: 'P', score: 0.72}]};
const BASE = () => { seq = 0; return [ev('batch.created', {name: 'Sam', condition: 'U'}), ev('drawer.opened', {code: 'A1'}),
  ev('card.added', {card_id: 'crd_a', identify: sure('3001')}), ev('card.added', {card_id: 'crd_b', identify: close}),
  ev('card.added', {card_id: 'crd_c', identify: {status: 'none'}}), ev('card.added', {card_id: 'crd_d', identify: {status: 'error', error_code: 'id_service_error'}})]; };
const views = events => { const s = reduce('bat_test', events); return s.cards.map(c => pub(cardView(s, c, cat, {zone: ZONE}))); };
const KEYS = ['id', 'state', 'qty', 'colorId', 'pick', 'allowedDecisions'];
const pick = (cards, keys = KEYS) => cards.map(c => ({...Object.fromEntries(keys.map(k => [k, k === 'chips' ? c.colors.map(x => x.colorId) : c[k]])), part: c.chosen?.partNo ?? null}));

function same(more, keys) {
  const base = BASE(); const before = views(base);
  const accepted = [...base];
  for (const e of more) if (!rejectReason(reduce('bat_test', accepted), e, cat)) accepted.push(e);
  const after = views(accepted);
  expect(pick(overlay(before, more), keys)).toEqual(pick(after, keys));
}

describe('browser card overlay = server reducer', () => {
  it('approve, drop, unknown', () => same([ev('card.decided', {card_id: 'crd_a', state: 'approved'}), ev('card.decided', {card_id: 'crd_c', state: 'dropped'}), ev('card.decided', {card_id: 'crd_d', state: 'unknown'})]));
  it('a decision the card does not allow is ignored (check by hand cannot be approved)', () => same([ev('card.decided', {card_id: 'crd_b', state: 'approved'})]));
  it('drop then Undo, approve then reopen', () => same([ev('card.decided', {card_id: 'crd_a', state: 'approved'}), ev('card.reopened', {card_id: 'crd_a'}),
    ev('card.decided', {card_id: 'crd_c', state: 'dropped'}), ev('card.reopened', {card_id: 'crd_c'})]));
  it('qty minus and plus (0 is refused by both), and color from the top 3', () => same([ev('card.edited', {card_id: 'crd_a', field: 'qty', to: 3}),
    ev('card.edited', {card_id: 'crd_a', field: 'qty', to: 0}), ev('card.edited', {card_id: 'crd_a', field: 'color_id', to: 11})]));
  it('a color from More colors (not one of the three chips) is taken by both and takes the first chip; one the part does not come in is refused by both', () => {
    same([ev('card.edited', {card_id: 'crd_a', field: 'color_id', to: 7})], [...KEYS, 'chips']);
    same([ev('card.edited', {card_id: 'crd_a', field: 'color_id', to: 3})], [...KEYS, 'chips']);
  });
  it('a decided card ignores edits', () => same([ev('card.decided', {card_id: 'crd_a', state: 'approved'}), ev('card.edited', {card_id: 'crd_a', field: 'qty', to: 5})]));
  // Colors, badges and Approve for a newly picked part need the catalog, so they arrive with the next refresh.
  it('check by hand: picking a guess makes it pending with that part', () => {
    same([ev('card.edited', {card_id: 'crd_b', field: 'pick', to: 0})], ['id', 'state', 'qty', 'pick']);
    same([ev('card.edited', {card_id: 'crd_b', field: 'pick', to: 1})], ['id', 'state', 'qty', 'pick']);
  });
});
