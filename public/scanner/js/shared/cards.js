// Cards as the screens see them: the server's card views (it alone works out names, colors, badges, lots and which
// decisions are allowed), with this device's not-yet-sent card events laid on top so a tap shows at once, offline too.
// Card views are the public API's (camelCase, UPPER choices); the events are the outbox's stored form (`card.decided`,
// snake_case payload, lower-case choices; shared/event-wire.js), so a choice in an event is upper-cased here.
// web/tests/unit/cards-parity.test.js checks that the overlay agrees with the server's reducer on what it changes.
export const DECIDED = ['APPROVED', 'DROPPED', 'SET_ASIDE', 'UNKNOWN', 'PARTED_OUT'];
export const isDecided = c => DECIDED.includes(c.state);
const up = v => String(v ?? '').toUpperCase();

function undecidedState(c) {
  const s = c.identify?.status;
  if (s === 'IDENTIFYING' || s === 'ERROR') return s;
  if (s === 'NONE') return 'NO_MATCH';
  return c.chosen ? 'PENDING' : 'CHECK_BY_HAND';
}
function allowedFor(c) {
  if (c.state !== 'PENDING') return ['DROPPED', 'UNKNOWN'];
  if (['WANTED', 'PARTS_WE_NEED', 'ORDER_NEEDS'].some(b => c.badges.includes(b))) return ['SET_ASIDE'];
  if (c.itemType === 'P' && c.colorId === null) return ['DROPPED', 'SET_ASIDE', 'UNKNOWN'];
  return ['APPROVED', 'DROPPED', 'SET_ASIDE', 'UNKNOWN'];
}

/** cards: server views; events: this device's waiting events (any type, stored form), oldest first. Returns new objects. */
export function overlay(cards, events) {
  const by = new Map(cards.map(c => [c.id, {...c}]));
  for (const e of events) {
    const p = e.payload || {}; const c = by.get(p.card_id);
    if (!c || !e.type.startsWith('card.')) continue;
    if (e.type === 'card.updated' && p.voided === true) { by.delete(c.id); continue; } // Undo part out removed this piece (L-53)
    if (e.type === 'card.decided' && c.allowedDecisions.includes(up(p.state))) { c.state = up(p.state); c.allowedDecisions = []; }
    if (e.type === 'card.reopened' && isDecided(c)) { c.state = undecidedState(c); c.allowedDecisions = allowedFor(c); }
    if (e.type !== 'card.edited' || isDecided(c)) continue;
    if (p.field === 'qty' && Number.isInteger(p.to) && p.to >= 1 && p.to <= 9999) c.qty = p.to;
    const known = (c.validColors ?? c.colors).find(x => x.colorId === p.to);
    if (p.field === 'color_id' && known) {
      c.colorId = p.to; c.badges = c.badges.filter(b => b !== 'CHECK_COLOR');
      // The chip row always shows the chosen color: one picked from "More colors" takes the first chip and pushes the last one out.
      if (!c.colors.some(x => x.colorId === p.to)) c.colors = [{...known, score: null}, ...c.colors].slice(0, 3);
    }
    if (p.field === 'pick' && c.identify?.candidates?.[p.to]) {
      const next = c.identify.candidates[p.to];
      // Colors and badges for a newly picked part come from the server on the next refresh.
      if (next.partNo !== c.chosen?.partNo) Object.assign(c, {colors: [], validColors: [], colorId: null, badges: []});
      Object.assign(c, {pick: p.to, chosen: next, state: 'PENDING'}); c.allowedDecisions = allowedFor(c);
    }
  }
  return cards.filter(c => by.has(c.id)).map(c => by.get(c.id));
}
