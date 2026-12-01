// JSON shapes the API returns. They must match openapi.yaml (the contract tests check every answer against it).
import type { Catalog } from './adapters/catalog';
import { CURRENCY, toCents } from '../platform/conventions';
import { figSuggestion } from './fig-value';
import { type DisplayCtx, batchDisplay, cardDisplay } from './display';
import { colorChoices, checkColorShown, colorSourceOf } from './color-guess';
import { badgeDetails } from './badges';
import { NAME_RULES_VERSION, colorNames, figNames, partNames, pieceNames } from './display-names';
import { EMPTY_INDEX, type FigIndex, figMatch, foundPieces, missingFound, orderSuggestion } from './fig-completion';
import {
  type BatchState, type Card, allowedDecisions, batchValue, cardColorId, cardState, chosen, counts, finds, itemType, wantedKind,
  lots, mergesInto,
} from './reducer';

export interface BatchRow {
  id: string; owner_user_id: string; name: string; condition: 'U' | 'N'; status: 'open' | 'finished' | 'processed'; last_seq: number;
  summary_json: string; created_at: string; updated_at: string; finished_at: string | null; processed_at: string | null; processed_by: string | null;
}

const findCounts = (fs: Record<string, unknown>[]) => ({ held: fs.filter((f) => f.type === 'held').length, parts_we_need: fs.filter((f) => f.type === 'parts_we_need').length,
  fig_completion: fs.filter((f) => f.type === 'fig_completion').length });

/** The cached summary stored in scan_batches.summary_json, rebuilt on every append. Counts only (bounded size, ADR 0009). */
export function summaryOf(s: BatchState, cat: Catalog) {
  return { owner_name: s.batch.owner_name, note: s.batch.note, counts: counts(s, cat), estimated_value_cents: toCents(batchValue(s, cat)),
    current_drawer: s.current_drawer, exports: s.exports.length, finds_count: findCounts(finds(s, cat)) };
}

/** Batch money (estimated value and its currency) is for team and admin only: sorters never see prices (Chris; Web Boss, Nov 29). */
const money = (seesValue: boolean, cents: number | null) => (seesValue ? { estimated_value_cents: cents, currency: CURRENCY } : {});

export function batchView(row: BatchRow, seesValue: boolean, zone: DisplayCtx) {
  const sum = JSON.parse(row.summary_json || '{}');
  return {
    id: row.id, object: 'batch' as const, name: row.name, status: row.status, condition: row.condition, note: sum.note ?? '',
    owner: { id: row.owner_user_id, name: sum.owner_name ?? '' }, counts: sum.counts, ...money(seesValue, sum.estimated_value_cents ?? null),
    current_drawer: sum.current_drawer ?? null, exports: sum.exports ?? 0, last_seq: row.last_seq, created_at: row.created_at,
    updated_at: row.updated_at, finished_at: row.finished_at, processed_at: row.processed_at, name_rules_version: NAME_RULES_VERSION, display: batchDisplay(row, zone),
  };
}

export function drawerViews(s: BatchState) {
  return s.drawers.map((d) => ({ object: 'drawer' as const, code: d.code, drawer_code_entered: d.entered, is_current: s.current_drawer === d.code, order: d.order,
    cards: s.cards.filter((c) => c.drawer === d.code).length, photos: s.photos.filter((p) => p.drawer === d.code).length }));
}

const RARE: [number, 'rare_20' | 'rare_5' | 'rare_1'][] = [[20, 'rare_20'], [5, 'rare_5'], [1, 'rare_1']];

/** Slice 6c.2 (L-54): the fig and part-out values, the suggestion and each piece's value. The only fig money maths is in the Catalog. */
function minifigValues(s: BatchState, c: Card, figNo: string, pieces: { part_no: string; color_id: number; qty: number }[], cat: Catalog, seesValue: boolean) {
  const fig = cat.figValue(figNo); const out = cat.partOutValue(figNo);
  // A piece is a new lot when it is not in stock and no other approved card in this batch (not this fig's own pieces) has it.
  const inBatch = (no: string, color: number) => s.cards.some((x) => x.id !== c.id && x.parent_card_id !== c.id && cardState(x) === 'approved' && chosen(x)?.part_no === no && cardColorId(x, cat) === color);
  const newLots = pieces.filter((x) => !cat.inStock(x.part_no, x.color_id) && !inBatch(x.part_no, x.color_id)).length;
  const sug = figSuggestion({ fig, partOut: out.total, piecesKnown: out.pieces_known, newLotPieces: newLots });
  return { fig_value_cents: toCents(fig), part_out_value_cents: toCents(out.total), currency: CURRENCY, suggestion: sug.suggestion, suggestion_reason: sug.reason,
    pieces_known: out.pieces_known, pieces_valued: out.pieces_valued, new_lot_pieces: newLots,
    piece_values: pieces.map((x) => ({ part_no: x.part_no, color_id: x.color_id, value_cents: toCents(cat.value(x.part_no, x.color_id)) })),
    ...(seesValue && c.held && c.missing?.length ? heldOrder(c, fig, out.total, cat) : {}) };
}

/** Slice 6c.4 (L-56), team and admin only: the missing pieces' cost, the fig after ordering them, the pieces still here, and which way to go. */
function heldOrder(c: Card, fig: number | null, partOut: number | null, cat: Catalog) {
  const costs = c.missing!.map((m) => { const v = cat.value(m.part_no, m.color_id); return v === null ? null : v * m.qty; });
  const missing = costs.some((v) => v === null) ? null : Math.round(costs.reduce((n: number, v) => n + (v as number), 0) * 100) / 100;
  const o = orderSuggestion(fig, partOut, missing);
  return { missing_value_cents: toCents(missing), net_if_ordered_cents: toCents(o.net), present_parts_value_cents: toCents(o.present), order_suggestion: o.suggestion };
}

/** One match a card can show, by the order Web Boss set (Nov 30): an open order, then finishing a held fig, then Parts We Need. */
const matchView = (m: { fig_card_id: string; fig_batch_id: string; fig_name: string; batch_name: string; drawer_code: string }) =>
  ({ fig_card_id: m.fig_card_id, fig_batch_id: m.fig_batch_id, fig_name: m.fig_name, ...figNames(m), batch_name: m.batch_name, drawer_code: m.drawer_code });

/** Card-data v2 step 1 (API-RULES §18): every catalog name goes out with its display-safe twin. */
type Cand = { part_no: string; name: string; item_type: 'P' | 'M'; score: number };
const candidateView = <T extends Cand>(x: T) => ({ ...x, ...partNames(x) });
/** A fig piece or a missing piece, with the raw and display names of the part and its color. */
export const pieceView = (cat: Catalog, x: { part_no: string; color_id: number; qty: number }) => {
  const v = { part_no: x.part_no, name: cat.part(x.part_no)?.name ?? '', color_id: x.color_id, color_name: cat.colorName(x.color_id), qty: x.qty };
  return { ...v, ...pieceNames(v) };
};

/** The answer to include[]=values (card-data v2 item 2): granted only to the roles that may see part values (team, admin). */
export function valuesStatus(opts: { values?: boolean; seesValue?: boolean }) {
  const requested = Boolean(opts.values);
  const granted = requested && Boolean(opts.seesValue);
  return { requested, granted, reason: granted ? null : requested ? 'role' as const : 'not_requested' as const };
}
export function cardView(s: BatchState, c: Card, cat: Catalog, opts: { values?: boolean; seesValue?: boolean; seesFigValue?: boolean; figs?: FigIndex; zone: DisplayCtx }) {
  const p = chosen(c); const t = itemType(c); const color = cardColorId(c, cat);
  const badges: string[] = [];
  const choices = p && t === 'P' ? colorChoices(c.color_guess, p.part_no, cat.validColors(p.part_no)) : null;
  const kind = p && t === 'P' ? wantedKind(c, cat) : null;
  const match = p && t === 'P' && kind !== 'order' ? figMatch(s, c, cat, opts.figs ?? EMPTY_INDEX) : null; // an open order comes first
  if (p && t === 'P') {
    // One badge. Which list wants the part (an order or Parts We Need) is team and admin only; a sorter sees `wanted` (A&S #43 I1).
    if (kind === 'order') badges.push(opts.seesValue ? 'order_needs' : 'wanted');
    else if (match || (c.completes && c.decision === 'set_aside')) badges.push('held_fig');
    else if (kind === 'parts_we_need') badges.push(opts.seesValue ? 'parts_we_need' : 'wanted');
    else {
      if (!cat.inStock(p.part_no, color) && !mergesInto(s, c, cat)) badges.push('new_lot');
      if (checkColorShown(c.color_edited, choices)) badges.push('check_color');
      if (cat.part(p.part_no)?.mold_variants?.length) badges.push('check_mold');
      const v = cat.value(p.part_no, color);
      // A rarity tier is the value in disguise, so it follows the same role gate as every price (fails closed).
      const tier = v === null || !opts.seesValue ? undefined : RARE.find(([min]) => v >= min);
      if (tier) badges.push(tier[1]);
    }
  }
  const colorView = (id: number, score: number | null) => { const name = cat.colorName(id); return { color_id: id, name, ...colorNames({ name }), score }; };
  const chip = (x: { color_id: number; fit: number | null }) => colorView(x.color_id, x.fit);
  const colors = choices ? choices.ordered.slice(0, 3).map(chip) : [];
  // A color picked from More colors takes the first chip, so the chosen color is always on screen.
  if (choices && c.color_edited && c.color_id !== null && !colors.some((x) => x.color_id === c.color_id) && choices.ordered.some((x) => x.color_id === c.color_id))
    colors.splice(0, 3, chip(choices.ordered.find((x) => x.color_id === c.color_id)!), ...colors.slice(0, 2));
  const validColors = choices ? choices.ordered.map((x) => colorView(x.color_id, null))
    .sort((a, b) => a.display_name.localeCompare(b.display_name) || a.color_id - b.color_id) : [];
  const figPieces = t === 'M' && p ? cat.figPieces(p.part_no) : null;
  let minifig = null;
  if (figPieces && p && opts.seesFigValue) minifig = minifigValues(s, c, p.part_no, figPieces, cat, Boolean(opts.seesValue));
  const photo = c.photo_id ? s.photos.find((x) => x.id === c.photo_id) : undefined;
  const identify: Record<string, unknown> = { status: c.identify.status };
  if (c.identify.candidates) identify.candidates = c.identify.candidates.map(candidateView);
  if (c.identify.source) identify.source = c.identify.source;
  if (c.identify.error_code) identify.error_code = c.identify.error_code;
  if (c.identify.retry_after_s !== undefined) identify.retry_after_s = c.identify.retry_after_s;
  const out: Record<string, unknown> = {
    id: c.id, object: 'card', batch_id: s.batch.id, photo_id: c.photo_id, photo_number: photo?.number ?? null, box: c.box, drawer_code: c.drawer,
    parent_card_id: c.parent_card_id, item_type: t, state: cardState(c), identify, pick: c.pick, chosen: p ? candidateView(p) : null, qty: c.qty, color_id: color,
    colors, valid_colors: validColors, color_source: colorSourceOf(c.color_edited, choices), note: c.note, badges: badgeDetails(badges).map((b) => b.id), badge_details: badgeDetails(badges) /* one display order for both (QA N1) */, allowed_decisions: allowedDecisions(c, cat), held: c.held, hold_reason: c.hold_reason, help_text: c.help_text,
    merges_into: mergesInto(s, c, cat), fig_piece_count: figPieces ? figPieces.length : null,
    fig_pieces: figPieces ? figPieces.map((x) => pieceView(cat, x)) : null,
    minifig, missing_pieces: c.held && c.missing?.length ? c.missing.map((m) => pieceView(cat, m)) : null,
    missing_found: missingFound(c, cat, new Map([...(opts.figs ?? EMPTY_INDEX).found, ...foundPieces(s)])),
    fig_match: match ? matchView(match) : null,
    completes: c.completes && c.decision === 'set_aside' ? matchView({ fig_card_id: c.completes.card_id, fig_batch_id: c.completes.batch_id, fig_name: c.completes.fig_name, batch_name: c.completes.batch_name, drawer_code: c.completes.drawer_code }) : null,
    name_rules_version: NAME_RULES_VERSION, created_at: c.created_at, updated_at: c.updated_at,
  };
  const drawerEntered = c.drawer ? s.drawers.find((d) => d.code === c.drawer)?.entered ?? null : null;
  out.display = cardDisplay({ ...(out as { created_at: string; drawer_code: string | null; photo_number: number | null; box: number | null }), drawer_entered: drawerEntered }, opts.zone);
  out.values = valuesStatus(opts);
  if (opts.values && opts.seesValue) { out.value_cents = p ? toCents(cat.value(p.part_no, color)) : null; out.currency = CURRENCY; }
  // Order refs are team and admin only (the same fail-closed gate as batch money). A sorter never gets the key.
  if (kind === 'order' && opts.seesValue && p) {
    const refs = cat.openOrdersNeeding(p.part_no, color).map((o) => o.order_ref);
    if (refs.length) out.order_refs = refs;
  }
  return out;
}

export function finishSummary(s: BatchState, cat: Catalog, row: BatchRow, seesValue: boolean, zone: DisplayCtx) {
  const ls = lots(s, cat);
  return { object: 'finish_summary' as const, batch: batchView(row, seesValue, zone), parts: ls.reduce((n, l) => n + l.qty, 0), lots: ls.length,
    drawers: s.drawers.length, new_lots: ls.filter((l) => !cat.inStock(l.part_no, l.color_id)).length,
    held_figs: s.cards.filter((c) => c.held).length, ...money(seesValue, toCents(batchValue(s, cat))) };
}
