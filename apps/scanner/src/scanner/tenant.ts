// Tenant-scoped store lookup (card-data v2 step 4, API-RULES §5). The store always comes from the signed-in principal,
// never from a query, header or body value. Phase 1 (A&S's session contract, pending) adds `store_id` to the principal;
// until then a principal without one belongs to the single store. A store_id the registry does not know fails closed.
import type { Principal } from '../platform/auth';
import { problem } from '../platform/problem';

export interface StoreSettings { id: string; name: string; time_zone: string; currency: string; locale: string }
export type StoreRegistry = ReadonlyMap<string, StoreSettings>;

/** The one store today. Time zone LOCKED L-02 (America/Chicago) until Chris changes it in his own words. */
export const DEFAULT_STORE_ID = 'sto_greatbricklab';
export const DEFAULT_STORES: StoreRegistry = new Map([
  [DEFAULT_STORE_ID, { id: DEFAULT_STORE_ID, name: 'Great Brick Lab', time_zone: 'America/Chicago', currency: 'USD', locale: 'en-US' }],
]);

/** What phase 1 adds to the principal. Read here only, so the A&S auth seam (platform/auth.ts) stays unchanged. */
type TenantPrincipal = Principal & { store_id?: unknown };

export function storeOf(p: Principal, stores: StoreRegistry = DEFAULT_STORES): StoreSettings {
  const sid = (p as TenantPrincipal).store_id;
  const id = sid === undefined || sid === null ? DEFAULT_STORE_ID : sid;
  const s = typeof id === 'string' ? stores.get(id) : undefined;
  if (!s) throw problem(403, 'forbidden', { need: 'store', detail: 'This account is not linked to a store yet. Ask an admin.' });
  return s;
}
