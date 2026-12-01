// Why the event log refused a device event (POST /batch/{id}/event/ `rejected[].reason`): one closed list, published in
// the contract as an extensible UPPER_CASE enum (API Manager #66 N4). rejectReason (reducer.ts) and the append route return only these.
export const REJECT_REASONS = [
  'payload_too_large', 'batch_event_limit', 'unknown_event_type', 'route_only', 'unknown_payload_key', 'bad_note', 'bad_drawer_code', 'bad_name',
  'bad_photo_id', 'duplicate_photo_id', 'bad_boxes', 'no_drawer_open', 'unknown_card', 'bad_field', 'bad_color', 'bad_pick', 'bad_qty',
  'card_decided', 'decision_not_allowed', 'not_decided', 'batch_processed', 'batch_finished',
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];
