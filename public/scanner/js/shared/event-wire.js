// The outbox and the shared reducer keep events in their stored form (`card.decided`, snake_case payload keys, lower-case
// choices): that is what IndexedDB rows already queued on a device hold, and what the server's reducer reads, so
// web/tests/unit/reducer-parity.test.js compares like with like. The public API (0.2.0-draft1) names the same events
// `scanner:cardDecided` with camelCase keys and UPPER choices (O-9, O-7). These two functions are the only place that
// converts, in api.js listEvents/appendEvents; web/tests/unit/event-wire.test.js round-trips every event the screens send.

const camel = k => k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const snake = k => k.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
/** Payload keys whose string values are API choices (UPPER on the wire). */
const CHOICES = new Set(['state', 'reason', 'kind', 'decision', 'source', 'status']);
/** card.edited's `field` names a card field: `colorId` on the wire, `color_id` stored. Only these five (the server refuses others). */
const EDIT_TO_WIRE = {qty: 'qty', color_id: 'colorId', pick: 'pick', part_no: 'partNo', note: 'note'};
const EDIT_FROM_WIRE = Object.fromEntries(Object.entries(EDIT_TO_WIRE).map(([s, w]) => [w, s]));

/** `card.parted_out` -> `scanner:cardPartedOut`. */
export const typeToWire = t => `scanner:${t.split(/[._]/).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('')}`;
/** `scanner:cardPartedOut` -> `card.parted_out`; anything else is kept as it came. */
export function typeFromWire(t) {
  const m = /^scanner:([a-z]+)([A-Z][A-Za-z]*)$/.exec(String(t));
  return m ? `${m[1]}.${snake(m[2][0].toLowerCase() + m[2].slice(1))}` : String(t);
}

function deep(v, keyFn, valFn, key = '') {
  if (Array.isArray(v)) return v.map(x => deep(x, keyFn, valFn, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [keyFn(k), deep(x, keyFn, valFn, keyFn(k))]));
  return valFn(v, key);
}
/** The payload, with card.edited's `field` value mapped by the table (any other event's `field` is left alone). */
function payloadOf(type, payload, keyFn, valFn, fields) {
  const out = deep(payload ?? {}, keyFn, valFn);
  if (type === 'card.edited' && typeof out.field === 'string') out.field = fields[out.field] ?? out.field;
  return out;
}
const up = (v, key) => (typeof v === 'string' && CHOICES.has(snake(key)) && /^[a-z][a-z0-9_]*$/.test(v) ? v.toUpperCase() : v);
const down = (v, key) => (typeof v === 'string' && CHOICES.has(key) && /^[A-Z][A-Z0-9_]*$/.test(v) ? v.toLowerCase() : v);

/** A stored-form event (outbox row) as the API takes it: {clientEventId, type, payload, deviceId}. */
export function toWire({client_event_id, type, payload, device_id}) {
  return {clientEventId: client_event_id, type: typeToWire(type), payload: payloadOf(type, payload, camel, up, EDIT_TO_WIRE), ...(device_id ? {deviceId: device_id} : {})};
}
/** An API event as the reducer reads it: {id, seq, type, payload, user_id, key_id, device_id, at}. */
export function fromWire(e) {
  const type = typeFromWire(e.type);
  return {id: e.id, seq: e.seq, type, payload: payloadOf(type, e.payload, snake, down, EDIT_FROM_WIRE), user_id: e.userId, key_id: e.keyId ?? null, device_id: e.deviceId ?? null, at: e.at};
}
