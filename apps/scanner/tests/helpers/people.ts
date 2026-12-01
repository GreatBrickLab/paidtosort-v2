// TEST ONLY. Test principals and the proposed schema loader, shared by the vitest harness and the local e2e server.
import { readFileSync } from 'node:fs';
import type { Principal } from '../../src/platform/auth';
import { rand } from '../../src/platform/ids';

const P = (o: Partial<Principal> & Pick<Principal, 'user_id' | 'name' | 'role' | 'scopes'>): Principal => ({ key_id: `key_${rand(12)}`, mode: 'test', ...o });
// Stand-ins for what A&S's auth would return. Role → scopes here is a TEST FIXTURE, not a design for A&S.
export const PEOPLE = {
  sorterA: P({ user_id: 'usr_sam_test', name: 'Sam Sorter', role: 'sorter', scopes: ['scan:write', 'batches:read'] }),
  sorterB: P({ user_id: 'usr_pat_test', name: 'Pat Sorter', role: 'sorter', scopes: ['scan:write', 'batches:read'] }),
  team: P({ user_id: 'usr_terry_test', name: 'Terry Team', role: 'team', scopes: ['scan:write', 'batches:read', 'batches:read_all'] }),
  admin: P({ user_id: 'usr_alex_test', name: 'Alex Admin', role: 'admin', scopes: ['scan:write', 'batches:read', 'batches:read_all', 'exports:create', 'batches:process'] }),
  pending: P({ user_id: 'usr_pending_test', name: 'Penny Pending', role: 'pending', scopes: [] }), // pending/declined: no role, no scanner access
  // A sorter whose store the registry doesn't know (fake id): every scanner route but GET /me is 403 (QA 7dec9a6f F1 gate).
  nostore: P({ user_id: 'usr_nostore_test', name: 'Nora Nostore', role: 'sorter', scopes: ['scan:write', 'batches:read'], store_id: 'sto_unknownstore01' } as Partial<Principal> & Pick<Principal, 'user_id' | 'name' | 'role' | 'scopes'>),
};
export type Who = keyof typeof PEOPLE;

const SCHEMA_SQL = readFileSync(new URL('../../proposed-schema/0001_scan_tables.sql', import.meta.url), 'utf8');
export const SCHEMA_TABLES = [...SCHEMA_SQL.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);

/** Loads the PROPOSED schema into a local in-memory D1 (tests only; never a real database). */
export async function loadSchema(db: D1Database) {
  const stmts = SCHEMA_SQL.replace(/--[^\n]*/g, '').split(/;\s*\n/).map((x) => x.trim()).filter(Boolean);
  for (const s of stmts) await db.prepare(s).run();
}
