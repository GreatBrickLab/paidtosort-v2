// Shared paging (#13): `limit` + opaque `cursor` in, {object:"list", data, has_more, next_cursor} out.
import { z } from '@hono/zod-openapi';
import { problem } from './problem';

/** The API edge's `?page=N` (platform job P): pages of PAGE_SIZE with one COUNT per call. Internal lists also keep `cursor`. */
export const PAGE_SIZE = 100;
export const PageParam = z.coerce.number().int().min(1).max(100000).optional().openapi({ param: { name: 'page', in: 'query' }, description: 'Page number (pages of 100, with `count`), instead of `cursor`.' });
export const pageWindow = (page: number) => ({ offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE });
export const LimitParam = z.coerce.number().int().min(1).max(100).default(50).openapi({ param: { name: 'limit', in: 'query' }, example: 50 });
export const CursorParam = z.string().max(200).optional().openapi({ param: { name: 'cursor', in: 'query' }, description: 'Opaque cursor from `next_cursor`' });

const b64u = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
export const encodeCursor = (v: Record<string, string | number>) => b64u(JSON.stringify(v));
export function decodeCursor(c: string | undefined): Record<string, string | number> | null {
  if (!c) return null;
  try { const v = JSON.parse(unb64u(c)); if (v && typeof v === 'object') return v; } catch { /* fallthrough */ }
  throw problem(400, 'invalid_request', { errors: [{ field: 'cursor', message: 'Not a cursor from this API' }] });
}

export const listOf = <T extends z.ZodTypeAny, X extends z.ZodRawShape = {}>(item: T, name: string, extra?: X) => z.object({
  object: z.literal('list'), ...(extra ?? ({} as X)), data: z.array(item), has_more: z.boolean(), next_cursor: z.string().nullable(),
  count: z.number().int().min(0).optional(), number: z.number().int().min(1).optional(),
}).openapi(name);
