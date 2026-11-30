// Cards as the screens see them: the server's card views (it alone works out names, colors, badges, lots and which
// decisions are allowed), with this device's not-yet-sent card events laid on top so a tap shows at once, offline too.
// web/tests/unit/cards-parity.test.js checks that the overlay agrees with the server's reducer on what it changes.
export const DECIDED = ['approved', 'dropped', 'set_aside', 'unknown', 'parted_out'];
export const isDecided = c => DECIDED.includes(c.state);

function undecidedState(c) {
  const s = c.identify?.status;
  if (s === 'identifying' || s === 'error') return s;
  if (s === 'none') return 'no_match';
  return c.chosen ? 'pending' : 'check_by_hand';
}
function allowedFor(c) {
  if (c.state !== 'pending') return ['dropped', 'unknown'];
  if (['wanted', 'parts_we_need', 'order_needs'].some(b => c.badges.includes(b))) return ['set_aside'];
  if (c.item_type === 'P' && c.color_id === null) return ['dropped', 'set_aside', 'unknown'];
  return ['approved', 'dropped', 'set_aside', 'unknown'];
}

/** cards: server views; events: this device's waiting events (any type), oldest first. Returns new objects. */
export function overlay(cards, events) {
  const by = new Map(cards.map(c => [c.id, {...c}]));
  for (const e of events) {
    const p = e.payload || {}; const c = by.get(p.card_id);
    if (!c || !e.type.startsWith('card.')) continue;
    if (e.type === 'card.updated' && p.voided === true) { by.delete(c.id); continue; } // Undo part out removed this piece (L-53)
    if (e.type === 'card.decided' && c.allowed_decisions.includes(p.state)) { c.state = p.state; c.allowed_decisions = []; }
    if (e.type === 'card.reopened' && isDecided(c)) { c.state = undecidedState(c); c.allowed_decisions = allowedFor(c); }
    if (e.type !== 'card.edited' || isDecided(c)) continue;
    if (p.field === 'qty' && Number.isInteger(p.to) && p.to >= 1 && p.to <= 9999) c.qty = p.to;
    const known = (c.valid_colors ?? c.colors).find(x => x.color_id === p.to);
    if (p.field === 'color_id' && known) {
      c.color_id = p.to; c.badges = c.badges.filter(b => b !== 'check_color');
      // The chip row always shows the chosen color: one picked from "More colors" takes the first chip and pushes the last one out.
      if (!c.colors.some(x => x.color_id === p.to)) c.colors = [{...known, score: null}, ...c.colors].slice(0, 3);
    }
    if (p.field === 'pick' && c.identify?.candidates?.[p.to]) {
      const next = c.identify.candidates[p.to];
      // Colors and badges for a newly picked part come from the server on the next refresh.
      if (next.part_no !== c.chosen?.part_no) Object.assign(c, {colors: [], valid_colors: [], color_id: null, badges: []});
      Object.assign(c, {pick: p.to, chosen: next, state: 'pending'}); c.allowed_decisions = allowedFor(c);
    }
  }
  return cards.filter(c => by.has(c.id)).map(c => by.get(c.id));
}
