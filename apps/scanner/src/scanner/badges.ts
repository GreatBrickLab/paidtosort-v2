// Card-data v2 step 3 (BRIEF-card-data-v2 §4, API-RULES §18): badge display text comes from the API, so no client hard-codes it.
// This copy is server-authored. tests/badges.test.ts fails the build if any text has a listed name-rules term, a vendor name, an
// amount or urgency wording. Badge text never carries money: rare_* say a tier word only (values only in the fig value area).
// Text is en-US (the store locale). Changing any copy here changes the ETag.
import { NAME_RULES_VERSION } from './display-names';

export const BADGE_IDS = ['new_lot', 'check_color', 'check_mold', 'rare_1', 'rare_5', 'rare_20', 'parts_we_need', 'order_needs', 'wanted', 'held_fig'] as const;
export type BadgeId = (typeof BADGE_IDS)[number];
export const BADGE_TONES = ['info', 'attention', 'success', 'rare', 'wanted'] as const;
export interface BadgeInfo { id: BadgeId; title: string; short_text: string; description: string | null; tone: (typeof BADGE_TONES)[number]; icon: string }

/** Display order: the badge that changes what the sorter does first comes first (the same order the batch screen uses for a row's one badge). */
export const BADGE_INFO: readonly BadgeInfo[] = [
  { id: 'wanted', title: 'Wanted part', short_text: 'Wanted', description: 'This part is wanted. Set it aside and keep it out of the drawer.', tone: 'wanted', icon: 'flag' },
  { id: 'parts_we_need', title: 'Parts We Need', short_text: 'Parts We Need', description: 'This part is on the Parts We Need list. Set it aside and keep it out of the drawer.', tone: 'wanted', icon: 'flag' },
  { id: 'order_needs', title: 'Open order', short_text: 'Open order', description: 'An open order needs this part. Set it aside and keep it out of the drawer.', tone: 'wanted', icon: 'cart' },
  { id: 'held_fig', title: 'Finishes a held fig', short_text: 'Finishes a held fig', description: 'This part finishes a held figure in this batch. Set it aside for that figure.', tone: 'success', icon: 'puzzle' },
  { id: 'check_color', title: 'Check color', short_text: 'Check color', description: 'The color guess was close between two colors. Tap the right one.', tone: 'attention', icon: 'palette' },
  { id: 'check_mold', title: 'Check mold', short_text: 'Check mold', description: 'This part comes in more than one mold. Check which one you have.', tone: 'attention', icon: 'shapes' },
  { id: 'rare_20', title: 'Rarest', short_text: 'Rarest', description: 'One of the rarest parts.', tone: 'rare', icon: 'gem' },
  { id: 'rare_5', title: 'Very rare', short_text: 'Very rare', description: 'A very rare part.', tone: 'rare', icon: 'gem' },
  { id: 'rare_1', title: 'Rare', short_text: 'Rare', description: 'A rare part.', tone: 'rare', icon: 'gem' },
  { id: 'new_lot', title: 'New lot', short_text: 'New lot', description: 'Not in stock in this color yet, so approving it starts a new lot.', tone: 'info', icon: 'plus' },
];
const BY_ID = new Map(BADGE_INFO.map((b) => [b.id, b]));

/** Never sent to a role that may not see values (fails closed, the same gate as the cards: A&S #43 I1, L-55). */
export const TEAM_ONLY_BADGES: ReadonlySet<BadgeId> = new Set(['rare_1', 'rare_5', 'rare_20', 'parts_we_need', 'order_needs']);

/** The badge catalog a caller may see. */
export const badgeCatalog = (seesValue: boolean) => BADGE_INFO.filter((b) => seesValue || !TEAM_ONLY_BADGES.has(b.id));

/** A card's badges with their text, in display order. Unknown ids are skipped (the card's ids are already role-filtered). */
export const badgeDetails = (ids: readonly string[]) => BADGE_INFO.filter((b) => ids.includes(b.id)).map((b) => BY_ID.get(b.id)!);

/** Strong ETag for one catalog body: the name rules version plus a hash of the exact copy, so either change gives a new tag. */
export async function badgeEtag(data: readonly BadgeInfo[], version = NAME_RULES_VERSION): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify({ version, data }));
  const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `"${version}.${hex}"`;
}

/** RFC 9110 §13.1.2 weak comparison for If-None-Match: `*` or any listed tag (W/ ignored) equal to ours. */
export function etagMatches(header: string | undefined | null, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === '*') return true;
  const bare = (t: string) => t.trim().replace(/^W\//, '');
  return header.split(',').some((t) => bare(t) === bare(etag));
}
