// Card-data v2 step 5 (BRIEF-card-data-v2 §5): server-made display text in the store's time zone and locale, so no client
// hard-codes a zone. Raw values (UTC `created_at`, `drawer_code`, `photo_number`, `box`) stay on the objects unchanged.
import type { StoreSettings } from './tenant';

export interface DisplayZone { time_zone: string; locale: string }
/** The caller's store zone and locale plus the request clock (`deps.now`), which decides when a year is shown. Always passed: no default zone. */
export interface DisplayCtx extends DisplayZone { now: Date }
export function zoneOf(s: Pick<StoreSettings, 'time_zone' | 'locale'>): DisplayZone { return { time_zone: s.time_zone, locale: s.locale }; }

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };
const numFmt = new Map<string, Intl.DateTimeFormat>();
const textFmt = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock fields of `ms` in `tz` (24-hour, numeric). */
function wallParts(ms: number, tz: string): Parts {
  let f = numFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); numFmt.set(tz, f); }
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { year: o.year, month: o.month, day: o.day, hour: o.hour === 24 ? 0 : o.hour, minute: o.minute, second: o.second };
}

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');

/** RFC 3339 with the zone's UTC offset at that instant, e.g. 2026-11-30T06:41:00-06:00 (whole seconds). */
export function localTimestamp(iso: string, tz: string): string {
  const ms = Math.floor(Date.parse(iso) / 1000) * 1000;
  const w = wallParts(ms, tz);
  const off = Math.round((Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - ms) / 60000);
  const sign = off < 0 ? '-' : '+';
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}${sign}${pad(Math.trunc(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Short date and time text. en-US (the only store locale today) is built by hand so it never depends on the runtime's ICU spacing:
 * "Nov 30, 6:41 AM", or with the weekday "Mon Nov 30, 6:12 AM". When `now` is given and the time's local year differs from
 * `now`'s local year in the same zone, the year is added: "Nov 30, 2025, 6:41 AM", "Mon Nov 30, 2025, 6:12 AM" (display addendum).
 * Any other locale uses Intl (with `year` in the same case), with plain spaces.
 */
export function timeText(iso: string, z: DisplayZone, weekday = false, now?: Date): string {
  const ms = Date.parse(iso);
  const w = wallParts(ms, z.time_zone);
  const withYear = now !== undefined && wallParts(now.getTime(), z.time_zone).year !== w.year;
  if (z.locale === 'en-US') {
    const h12 = w.hour % 12 === 0 ? 12 : w.hour % 12;
    const dow = WEEKDAYS[new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay()];
    return `${weekday ? `${dow} ` : ''}${MONTHS[w.month - 1]} ${w.day}, ${withYear ? `${w.year}, ` : ''}${h12}:${pad(w.minute)} ${w.hour < 12 ? 'AM' : 'PM'}`;
  }
  const key = `${z.locale}|${z.time_zone}|${weekday}|${withYear}`;
  let f = textFmt.get(key);
  if (!f) { f = new Intl.DateTimeFormat(z.locale, { timeZone: z.time_zone, ...(weekday ? { weekday: 'short' as const } : {}), ...(withYear ? { year: 'numeric' as const } : {}), month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); textFmt.set(key, f); }
  return f.format(new Date(ms)).replace(/[\u202f\u00a0]/g, ' ');
}

/** "Drawer <first typed spelling>", trimmed with spaces collapsed, as the screens show it (QA e69e8c50 #2, same rule as the
 *  browser's drawerLabel). Falls back to the matching key when there is no stored spelling. null when the card has no drawer. */
export const drawerLabel = (code: string | null | undefined, entered?: string | null) => {
  if (!code) return null;
  const shown = String(entered ?? '').trim().replace(/\s+/g, ' ') || code;
  return `Drawer ${shown}`;
};
export const photoLabel = (number: number | null | undefined, box: number | null | undefined) =>
  (number == null ? null : box == null ? `Photo ${number}` : `Photo ${number} · Box ${box}`);

export function cardDisplay(c: { created_at: string; drawer_code: string | null; drawer_entered?: string | null; photo_number: number | null; box: number | null }, z: DisplayCtx) {
  return { drawer_label: drawerLabel(c.drawer_code, c.drawer_entered), photo_label: photoLabel(c.photo_number, c.box), created_at_text: timeText(c.created_at, z, false, z.now),
    created_at_local: localTimestamp(c.created_at, z.time_zone), time_zone: z.time_zone };
}

export function batchDisplay(b: { name: string; created_at: string; finished_at: string | null; processed_at: string | null }, z: DisplayCtx) {
  const t = (iso: string) => timeText(iso, z, true, z.now);
  return { name: b.name, created_at_text: t(b.created_at), finished_at_text: b.finished_at ? t(b.finished_at) : null,
    processed_at_text: b.processed_at ? t(b.processed_at) : null, time_zone: z.time_zone };
}
