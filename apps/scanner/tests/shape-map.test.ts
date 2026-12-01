// API Manager #66 F7: slices/bricqer-shape-map.md is generated from the same rules the edge runs (src/platform/shape.ts
// and edge.ts), so the map can't drift from the code. The committed map must be exactly what the generator makes now.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
// @ts-expect-error the generator is plain ESM JavaScript with no type declarations
import { buildMap } from '../scripts/bricqer-shape-map.mjs';
import { BRANCHED_409, publicEnum } from '../src/platform/shape';
import { drfError } from '../src/platform/edge';

const at = (p: string) => new URL(`../${p}`, import.meta.url).pathname;
const MAP = readFileSync(at('slices/bricqer-shape-map.md'), 'utf8');
const GEN = readFileSync(at('scripts/bricqer-shape-map.mjs'), 'utf8');

test('the committed map is exactly what the generator makes from shape.ts and edge.ts', () => {
  const sources = /\(version [^)]*\): (.*)\.$/m.exec(MAP)![1];
  const made = buildMap({ specs: [at('contract/internal.json')], codesFile: at('slices/bricqer-shape-map-codes.txt'), clientDir: at('../../public/scanner/js'), sources });
  expect(made === MAP, 'regenerate: npx tsx apps/scanner/scripts/bricqer-shape-map.mjs … (command in the PR body)').toBe(true);
});

test('the generator keeps no copy of the rules: it imports them', () => {
  expect(GEN).toMatch(/import \{ BRANCHED_409, camel, eventNew, newPath, publicEnum \} from '\.\.\/src\/platform\/shape'/);
  expect(GEN).toMatch(/import \{ INVALID_PAGE, drfError \} from '\.\.\/src\/platform\/edge'/);
  for (const copy of [/const SINGULAR\b/, /const (camel|upper|eventNew|newPath) =/, /function (camel|upper|eventNew|newPath)\b/, /not allowed\./, /Unsupported media type/, /part-out\//, /\.toUpperCase\(\)\.replace/]) expect(GEN, String(copy)).not.toMatch(copy);
});

test('every enum row is publicEnum(where, value), the call the edge makes', () => {
  const section = MAP.slice(MAP.indexOf('## Enum values'), MAP.indexOf('## Event types'));
  const enumRows = [...section.matchAll(/^\| `([^`]+)` \| `([^`]+)` \| `([^`]+)` \|/gm)].map((m) => [m[1], m[2], m[3]]);
  expect(enumRows.length).toBeGreaterThan(100);
  for (const [where, old, neu] of enumRows) expect(neu, `${where} ${old}`).toBe(publicEnum(where, old));
});

test('the four F7 facts: card.edited field names, the fixed 405 and 415 texts, pieces_decided on undo-part-out', () => {
  for (const [v, pub] of [['color_id', 'colorId'], ['note', 'note'], ['part_no', 'partNo'], ['pick', 'pick'], ['qty', 'qty']]) {
    expect(MAP).toContain(`| \`ScannerCardEditedPayload.field\` | \`${v}\` | \`${pub}\` |`);
    expect(publicEnum('ScannerCardEditedPayload.field', v)).toBe(pub);
  }
  expect(MAP).not.toMatch(/`(COLOR_ID|PART_NO)`/);
  const row = (code: string) => MAP.split('\n').find((l) => l.startsWith(`| \`${code}\` | `))!;
  expect(row('method_not_allowed')).toContain(`405 \`${JSON.stringify(drfError(405, {}, '', null, new Map()).body)}\``);
  expect(row('method_not_allowed')).toContain('{"detail":"Method not allowed."}');
  expect(row('unsupported_media_type')).toContain('415 `{"detail":"Unsupported media type in request."}`');
  expect(MAP).not.toMatch(/Method \\?"<M>\\?"|media type \\?"<type>\\?"/);
  expect(BRANCHED_409.pieces_decided.ops).toEqual(['scannerUndoPartOut']);
  const branch = MAP.split('\n').filter((l) => l.startsWith('| `pieces_decided` | `POST'));
  expect(branch).toHaveLength(1);
  expect(branch[0]).toContain('`POST card/{card_id}/undo-part-out/`');
  expect(branch[0]).not.toContain('`POST card/{card_id}/part-out/`');
  expect(MAP).toContain('404 `{"detail":"Invalid page."}`');
  expect(MAP).toMatch(/`events\[\]\.type` list is extensible \(N11\)/);
});

test('#66 da4548d review: too_many_crops is keyed by crop (F8), C9 says the preview 401 (N12), auth off preview is the C5 404 (N13)', () => {
  const row = (code: string) => MAP.split('\n').find((l) => l.startsWith(`| \`${code}\` | `))!;
  expect(row('too_many_crops')).toContain('400 `{"crop":["<today\'s message>"]}`');
  expect(MAP.match(/only 400 without a field key/g)).toHaveLength(1);
  expect(row('ambiguous_credentials')).toContain('only 400 without a field key');
  expect(MAP).toContain('answers a bad key with its own 401 `api_key_invalid` (no `WWW-Authenticate`)');
  expect(MAP).not.toContain('bad key gets the same 403 body');
  expect(MAP).toContain('`/api/v1/auth/*` off preview, N13) | 404 | 404 `{"detail":"Not found."}`');
  expect(MAP).toContain('400 `{"detail":"JSON parse error."}`');
});

test('N11: the map says the request events[].type list is marked x-extensible', () => {
  expect(MAP).toContain('list is extensible (N11), marked `x-extensible: true` in the contract');
});
