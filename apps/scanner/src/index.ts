// Worker entry (local wrangler dev only in this WIP; deploys go through Web Boss).
// The public scanner API (0.2.0-draft1): the edge over the internal app (src/platform/edge.ts).
import { createPublicApp, type Env } from './app';
const app = createPublicApp();
export default { fetch: (req: Request, env: Env, ctx: ExecutionContext) => app.fetch(req, env, ctx) };
