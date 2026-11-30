// Parts and Orders catalog feed, behind an interface. The real feed (names, valid colors, alternates, mold variants,
// values from BrickStore, stock, Parts We Need) is owned by Parts and Orders and is NOT read here. This WIP ships a
// tiny made-up fixture so every rule can be tested. Nothing here calls BrickLink, Bricqer or any other service.
import fixture from '../../../fixtures/catalog.json';

export interface CatalogPart { name: string; colors: number[]; mold_variants?: string[]; pieces?: { part_no: string; color_id: number; qty: number }[] }
export interface Catalog {
  /** True for the production default: no catalog feed exists yet, so every scanner route refuses (503 `catalog_not_configured`). */
  readonly notConfigured?: boolean;
  part(partNo: string): CatalogPart | null;
  /** Alternate id → main number ("Edit part number" maps alternates). */
  mainNumber(partNo: string): string;
  colorName(colorId: number): string;
  validColors(partNo: string): number[];
  value(partNo: string, colorId: number | null): number | null;
  inStock(partNo: string, colorId: number | null): boolean;
  /** Parts We Need still short of this part and color, or null. */
  wantedFor(partNo: string, colorId: number | null): { qty: number } | null;
  /** Open orders still missing this part and color. No amounts are shown to sorters; the refs are for team and admin. */
  openOrdersNeeding(partNo: string, colorId: number | null): { order_ref: string; qty: number }[];
  figPieces(figNo: string): { part_no: string; color_id: number; qty: number }[];
  /** A whole fig's value, or null when the catalog has none. */
  figValue(figNo: string): number | null;
  /** The sum of qty x value over the fig's pieces; total is null unless every known piece has a value. */
  partOutValue(figNo: string): { total: number | null; pieces_known: number; pieces_valued: number };
}

type Fixture = {
  colors: Record<string, string>; parts: Record<string, CatalogPart>; alternates: Record<string, string>;
  values: Record<string, number>; in_stock: string[]; wanted: string[];
  open_orders?: { order_ref: string; part_no: string; color_id: number; qty: number }[];
};

export class FixtureCatalog implements Catalog {
  private stock: Set<string>; private wanted: Set<string>;
  constructor(private f: Fixture = fixture as Fixture) { this.stock = new Set(f.in_stock); this.wanted = new Set(f.wanted); }
  part(p: string) { return this.f.parts[p] ?? null; }
  mainNumber(p: string) { return this.f.alternates[p] ?? p; }
  colorName(id: number) { return this.f.colors[String(id)] ?? ''; }
  validColors(p: string) { return this.f.parts[p]?.colors ?? []; }
  value(p: string, c: number | null) { const v = this.f.values[`${p}|${c ?? 0}`]; return typeof v === 'number' ? v : null; }
  inStock(p: string, c: number | null) { return this.stock.has(`${p}|${c ?? 0}`); }
  wantedFor(p: string, c: number | null) { return c !== null && this.wanted.has(`${p}|${c}`) ? { qty: 1 } : null; }
  openOrdersNeeding(p: string, c: number | null) {
    if (c === null) return [];
    return (this.f.open_orders ?? []).filter((o) => o.part_no === p && o.color_id === c).map((o) => ({ order_ref: o.order_ref, qty: o.qty }));
  }
  figPieces(f: string) { return this.f.parts[f]?.pieces ?? []; }
  figValue(f: string) { return this.value(f, 0); }
  partOutValue(f: string) {
    const pieces = this.figPieces(f); const vals = pieces.map((x) => this.value(x.part_no, x.color_id));
    const valued = vals.filter((v) => v !== null).length;
    const total = pieces.length && valued === pieces.length ? Math.round(pieces.reduce((n, x, i) => n + x.qty * (vals[i] as number), 0) * 100) / 100 : null;
    return { total, pieces_known: pieces.length, pieces_valued: valued };
  }
}

/**
 * Shipped default for production until Parts and Orders' catalog feed exists. app.ts refuses every scanner route (503
 * `catalog_not_configured`) while this is in use; the methods throw as a backstop so nothing can quietly run on made-up data.
 */
export class NotConfiguredCatalog implements Catalog {
  readonly notConfigured = true;
  private no(): never { throw new Error('catalog not configured'); }
  part(): never { return this.no(); }
  mainNumber(): never { return this.no(); }
  colorName(): never { return this.no(); }
  validColors(): never { return this.no(); }
  value(): never { return this.no(); }
  inStock(): never { return this.no(); }
  wantedFor(): never { return this.no(); }
  openOrdersNeeding(): never { return this.no(); }
  figPieces(): never { return this.no(); }
  figValue(): never { return this.no(); }
  partOutValue(): never { return this.no(); }
}
