// Tenant-scoped store lookup (card-data v2 step 4, API-RULES §5). The store always comes from the signed-in principal,
// never from a query, header or body value. Phase 1 (A&S's session contract, pending) adds `store_id` to the principal;
// until then a principal without one belongs to the single store. A store_id the registry does not know fails closed.
import type { Context } from 'hono';
import { type Principal, principalOf } from '../platform/auth';
import { ApiError, problem } from '../platform/problem';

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

const checked = new WeakSet<object>();
/**
 * Checks each store's time zone and locale once per registry (A&S PR57 L1), so a bad value is a clear config error at the
 * store step instead of an Intl RangeError on every card and batch reply. Throws a plain Error (500); no store data in it.
 */
export function checkStores(stores: StoreRegistry): StoreRegistry {
  if (checked.has(stores)) return stores;
  for (const s of stores.values()) {
    try { Intl.getCanonicalLocales(s.locale); new Intl.DateTimeFormat(s.locale, { timeZone: s.time_zone }); } catch { throw new Error('store registry: a store has an invalid time_zone or locale'); }
  }
  checked.add(stores);
  return stores;
}

const CTX_KEY = 'scanner_store';
/**
 * Scanner middleware (A&S PR57 M1): resolve the caller's store ONCE, after auth and the role step and before any handler
 * reads or writes. An unknown store_id is 403 `need: store` here, so nothing is written. Handlers read it with storeFromCtx.
 */
export const bindStore = (stores: () => StoreRegistry, lenient: (c: Context) => boolean = () => false) => async (c: Context, next: () => Promise<void>) => {
  const reg = checkStores(stores());
  if (lenient(c)) {
    // GET /scanner/me only (A&S API-O5-O6 C1): a caller with no known store still learns who they are; nothing is bound, so any
    // store read in that handler would still fail closed. It reports the state with storeKnown(c).
    try { c.set(CTX_KEY as never, storeOf(principalOf(c), reg) as never); } catch (e) { if (!(e instanceof ApiError)) throw e; }
  } else c.set(CTX_KEY as never, storeOf(principalOf(c), reg) as never);
  await next();
};
/** True when bindStore found the caller's store (always true past bindStore except on the lenient GET /scanner/me). */
export const storeKnown = (c: Context): boolean => c.get(CTX_KEY as never) !== undefined;
/** The store bound by bindStore. Missing (a route mounted without the middleware) fails closed the same way; never a default. */
export function storeFromCtx(c: Context): StoreSettings {
  const s = c.get(CTX_KEY as never) as StoreSettings | undefined;
  if (!s) throw problem(403, 'forbidden', { need: 'store', detail: 'This account is not linked to a store yet. Ask an admin.' });
  return s;
}
