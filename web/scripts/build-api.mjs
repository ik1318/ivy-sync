// Bundles server/*.ts into self-contained Vercel functions in api/ (one file each, no runtime imports
// to resolve). Run after changing anything under server/ or src/ai, src/store, src/planned:
//   npm run build:api
import { build } from 'esbuild'

const entries = { mcp: 'server/mcp.ts', 'oauth-protected-resource': 'server/protected-resource.ts', ingest: 'server/ingest.ts' }
for (const [name, entry] of Object.entries(entries)) {
  await build({
    entryPoints: [entry],
    outfile: `api/${name}.js`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    minify: true,
    legalComments: 'none',
    banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
    logLevel: 'warning',
  })
  console.log(`built api/${name}.js`)
}
