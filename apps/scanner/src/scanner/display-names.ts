// Card-data v2 step 1 (API-RULES §18, BRIEF-card-data-v2 §6): every catalog name a person can see leaves the API as a cleaned
// `display_name`. The term list below is v1 (BRIEF-card-data-v2 §6), pending approval by Web Boss or Chris. Only the API
// Manager changes it: each change bumps NAME_RULES_VERSION and gets a CHANGELOG entry. Clients show only display names and never clean names themselves.
// Exports (BSX, CSV) are files built on the server and keep the raw catalog names for the import format.

export const NAME_RULES_VERSION = 'names-2026-11-30.1';

export type NameKind = 'part' | 'fig' | 'set' | 'color' | 'category';

/** Brand and product lines, licensed themes and third-party marks, vendors and data sources: removed everywhere. */
const BRAND = ['LEGO', 'LEGOLAND', 'Technic', 'Bionicle', 'Fabuland', 'Mindstorms', 'Modulex', 'Scala', 'Clikits', 'Belville', 'Galidor', 'Znap', 'Primo',
  'Quatro', 'Hero Factory', 'Ninjago', 'Chima', 'Nexo Knights', 'Exo-Force', 'BrickHeadz', 'Bricktober', 'Mixels', 'Vidiyo', 'Power Functions', 'Powered Up', 'Dacta'];
const LICENSED = ['Star Wars', 'Harry Potter', 'Marvel', 'Avengers', 'Spider-Man', 'Batman', 'DC Super Hero Girls', 'DC Comics', 'DC Super Heroes', 'Disney',
  'Indiana Jones', 'Lord of the Rings', 'Jurassic World', 'Jurassic Park', 'Minecraft', 'Super Mario', 'Toy Story', 'SpongeBob SquarePants', 'SpongeBob',
  'Ghostbusters', 'Pirates of the Caribbean', 'Overwatch', 'Sonic the Hedgehog', 'Ferrari', 'Porsche', 'Lamborghini', 'Mercedes-Benz', 'Mobil 1'];
export const VENDORS = ['BrickLink', 'BrickStore', 'Bricqer', 'Brickognize', 'Rebrickable'];
/** Ordinary English words that are also theme names: removed only in theme and category names. */
const THEME_ONLY = ['Friends', 'Dots', 'City', 'Creator', 'Elves', 'Avatar', 'Sonic'];
/** Replaced instead of removed, where removal would leave nonsense. */
const REPLACE: [string, string][] = [['Minifigures', 'Figures'], ['Minifigs', 'Figures'], ['Minifigure', 'Figure'], ['Minifig', 'Figure'], ['Duplo', 'Large-scale']];
/** Colors whose cleaned name collides with another color's name: the year range keeps them apart (rule 8). From the catalog color table. */
const COLOR_YEARS: Record<string, [number, number]> = {
  'Fabuland Brown': [1979, 1991], 'Fabuland Orange': [1983, 1987], 'Fabuland Lime': [1982, 1986], 'Bionicle Copper': [2001, 2001], 'Clikits Lavender': [2005, 2005],
};

export const REMOVED_TERMS = [...BRAND, ...LICENSED, ...VENDORS];
export const THEME_TERMS = THEME_ONLY;
export const REPLACED_TERMS = REPLACE.map(([from]) => from);

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const word = (t: string, possessive: boolean) => new RegExp(`(?<![A-Za-z0-9])${esc(t)}${possessive ? "(?:['’]s)?" : ''}(?![A-Za-z0-9])`, 'gi');
const longestFirst = (a: string[]) => [...a].sort((x, y) => y.length - x.length);
const ALWAYS = longestFirst(REMOVED_TERMS).map((t) => word(t, true));
const THEMES = longestFirst(THEME_ONLY).map((t) => word(t, true));
const REPLACERS = REPLACE.map(([from, to]) => [word(from, false), to] as const);
const SYMBOLS = /[®™©℠]/g;

const M = '\u0001'; // where a term was removed: tidying happens only next to one of these
const JOINER = '(?:with|and|of|for|from|the)';
const TIDY: [RegExp, string][] = [
  [new RegExp(`${M}(?:\\s*${M})+`, 'g'), M],
  [new RegExp(`\\s+${JOINER}\\s+${M}(?=\\s*(?:$|[,)\\]'"]))`, 'gi'), ` ${M}`], // "Tile with M" at an edge
  [new RegExp(`(^|[(\\[,'"]\\s*)${M}\\s+${JOINER}\\b`, 'gi'), `$1${M}`], // "(M of the ..." at an edge
  [new RegExp(`\\(\\s*${M}\\s*\\)|\\[\\s*${M}\\s*\\]|'\\s*${M}\\s*'|"\\s*${M}\\s*"`, 'g'), M], // brackets or quotes left empty
  [new RegExp(`\\(\\s*${M}\\s*(\\([^()]*\\))\\s*\\)`, 'g'), '$1'], // "(M (1989))" → "(1989)"
  [new RegExp(`(^|[\\s(\\[])(['"])\\s*${M}\\s*`, 'g'), '$1$2'], // an opening quote keeps its text close
  [new RegExp(`\\s*${M}\\s*(['"])(?=$|[\\s,.;:)\\]])`, 'g'), '$1'], // and a closing one
  [new RegExp(`([(\\[])\\s*${M}\\s*`, 'g'), '$1'],
  [new RegExp(`\\s*${M}\\s*([)\\]])`, 'g'), '$1'],
  [new RegExp(`,\\s*${M}\\s*(?=,)`, 'g'), ''], // ", M," → ","
  [new RegExp(`^\\s*${M}\\s*[,/:–-]\\s*`, 'g'), ''], // a dangling comma, slash or dash at the start
  [new RegExp(`\\s*[,/:–-]\\s*${M}\\s*$`, 'g'), ''], // ... or at the end
  [new RegExp(`\\s+${M}(?=\\s*[,;:])`, 'g'), ''],
  [new RegExp(`\\s*${M}\\s*`, 'g'), ' '],
];

const years = ([from, to]: [number, number]) => (from === to ? `${from}` : `${from}–${String(to).slice(-2)}`);

function fallback(kind: NameKind, no: string | undefined): string {
  if (kind === 'color') return 'Color';
  if (kind === 'category') return 'Other';
  const label = kind === 'fig' ? 'Figure' : kind === 'set' ? 'Set' : 'Part';
  return no ? `${label} ${no}` : label;
}

/**
 * The display-safe twin of one catalog name. A name with no listed term or symbol comes back byte-for-byte unchanged; it is
 * never empty (fewer than 2 letters or digits left gives the fallback: `Part {no}`, `Figure {no}`, `Set {no}`, `Color`, `Other`).
 */
export function displayName(raw: string | null | undefined, kind: NameKind, no?: string): string {
  const name = String(raw ?? '');
  let s = name.replace(SYMBOLS, M);
  for (const re of ALWAYS) s = s.replace(re, M);
  if (kind === 'category') for (const re of THEMES) s = s.replace(re, M);
  let replaced = false;
  for (const [re, to] of REPLACERS) s = s.replace(re, () => { replaced = true; return to; });
  if (!s.includes(M) && !replaced) return (name.match(/[A-Za-z0-9]/g)?.length ?? 0) >= 2 ? name : fallback(kind, no);
  for (let prev = ''; prev !== s;) { prev = s; for (const [re, to] of TIDY) s = s.replace(re, to); }
  s = s.trim();
  if ((s.match(/[A-Za-z0-9]/g)?.length ?? 0) < 2) return fallback(kind, no);
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (kind === 'color' && COLOR_YEARS[name]) s = `${s} (${years(COLOR_YEARS[name])})`;
  return s;
}

/** Fields added next to a raw catalog name. */
export const partNames = (x: { part_no: string; name: string; item_type?: 'P' | 'M' }) =>
  ({ display_name: displayName(x.name, x.item_type === 'M' ? 'fig' : 'part', x.part_no) });
export const pieceNames = (x: { part_no: string; name: string; color_name: string }) =>
  ({ display_name: displayName(x.name, 'part', x.part_no), color_display_name: displayName(x.color_name, 'color') });
export const colorNames = (x: { name: string }) => ({ display_name: displayName(x.name, 'color') });
export const figNames = (x: { fig_name: string | null }) => ({ fig_display_name: x.fig_name === null ? null : displayName(x.fig_name, 'fig') });
