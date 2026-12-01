// npm run spec → contract/openapi.json + contract/openapi.yaml (the public contract) and contract/internal.json (the views'
// own names, which the edge maps from; the rename map and the internal-layer tests read it). All generated from the zod schemas.
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { generateInternalSpec, generateSpec } from '../src/app';
const doc = generateSpec();
writeFileSync(new URL('../contract/openapi.json', import.meta.url), JSON.stringify(doc, null, 2) + '\n');
writeFileSync(new URL('../contract/openapi.yaml', import.meta.url), '# GENERATED from src/scanner/schemas.ts + routes.ts through src/platform/shape.ts by `npm run spec`. Do not edit by hand. DRAFT.\n' + stringify(doc, { lineWidth: 0 }));
writeFileSync(new URL('../contract/internal.json', import.meta.url), JSON.stringify(generateInternalSpec(), null, 2) + '\n');
console.log(`spec: ${Object.keys(doc.paths ?? {}).length} public paths`);
