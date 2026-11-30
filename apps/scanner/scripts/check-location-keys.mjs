#!/usr/bin/env node
// T4 of the drawer-code widening (API-RULES §9.9): the real-data key check, run OFFLINE on the box against a store export.
// It imports the shipped drawerKey and prints COUNTS ONLY (the same shape as P&O's location-key-collisions JSON). It never
// writes codes to a file. CI never runs it and the repo holds no real export.
//
// Usage (Node 22.18+ / 24, which load the .ts module directly):
//   node apps/scanner/scripts/check-location-keys.mjs <export-file> [--column <name>] [--list]
// <export-file>: .bsx/.xml (Remarks), .json (array of strings, or of objects with the column), .csv (header row; the column
//   defaults to the first of location_raw, location, drawer_code_entered, drawer_code, drawer, remarks), or any other file
//   as one code per line.
// --list  also prints each colliding group's codes to this terminal (stderr) only. Do not paste that output anywhere public.
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { drawerKey } from '../src/scanner/names.ts';

const args = process.argv.slice(2);
const list = args.includes('--list');
const ci = args.indexOf('--column');
const column = ci >= 0 ? args[ci + 1]?.toLowerCase() : null;
const file = args.find((a, i) => !a.startsWith('--') && (ci < 0 || i !== ci + 1));
if (!file) { console.error('usage: check-location-keys.mjs <export-file> [--column <name>] [--list]'); process.exit(2); }
const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const COLUMNS = ['location_raw', 'location', 'drawer_code_entered', 'drawer_code', 'drawer', 'remarks'];

function csvRows(s) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || (ch === '\r' && s[i + 1] === '\n')) { if (ch === '\r') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const unxml = (s) => s.replace(/&#10;/g, '\n').replace(/&#13;/g, '\r').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function codesOf() {
  const ext = extname(file).toLowerCase();
  if (ext === '.bsx' || ext === '.xml') return [...text.matchAll(/<Remarks>([\s\S]*?)<\/Remarks>/g)].map((m) => unxml(m[1]));
  if (ext === '.json') {
    const j = JSON.parse(text); const arr = Array.isArray(j) ? j : j.lots ?? j.data ?? [];
    return arr.map((x) => (typeof x === 'string' ? x : x?.[column ?? COLUMNS.find((c) => c in (x ?? {}))])).filter((x) => typeof x === 'string');
  }
  if (ext === '.csv') {
    const [head, ...rows] = csvRows(text);
    const names = head.map((h) => h.trim().toLowerCase());
    const at = column ? names.indexOf(column) : names.findIndex((h) => COLUMNS.includes(h));
    if (at < 0) { console.error('no location column found; pass --column <name>'); process.exit(2); }
    return rows.filter((r) => r.length > at).map((r) => r[at]);
  }
  return text.split(/\r?\n/).filter((l) => l.length);
}

const codes = [...new Set(codesOf().filter((c) => c !== ''))];
const byKey = new Map();
let maxLen = 0; let control = 0; let edgeSpace = 0; let noKey = 0;
for (const c of codes) {
  const len = [...c].length; if (len > maxLen) maxLen = len;
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(c.replace(/\r\n/g, '\n'))) control++;
  if (c !== c.trim()) edgeSpace++;
  const k = drawerKey(c);
  if (k === null) { noKey++; continue; }
  const g = byKey.get(k); if (g) g.push(c); else byKey.set(k, [c]);
}
const groups = [...byKey.values()].filter((g) => g.length > 1);
console.log(JSON.stringify({
  key: 'A', checked_at: new Date().toISOString(), distinct_codes: codes.length, max_length: maxLen,
  collision_groups: groups.length, codes_in_collisions: groups.reduce((n, g) => n + g.length, 0),
  control_character_codes: control, leading_or_trailing_space_codes: edgeSpace, codes_refused_by_validation: noKey,
}, null, 2));
if (list) for (const g of groups) console.error(JSON.stringify(g));
