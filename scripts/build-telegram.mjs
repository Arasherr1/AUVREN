import { build } from 'esbuild'
import { rm } from 'node:fs/promises'

// tgcloud loads plain ESM from its own folder, with no npm install at runtime.
const result = await build({
  entryPoints: ['serverless/dispatch.ts'],
  bundle: true,
  platform: 'neutral',
  format: 'esm',
  target: 'es2022',
  outfile: 'tgcloud/lib/auvren.js',
  metafile: true,
  logLevel: 'info',
})
if (Object.values(result.metafile.outputs).some((file) => file.imports.length))
  throw Error('Telegram backend must be self-contained.')
// Telegram reads its static policies from tgcloud.jsonc.
await rm('dist-telegram/_headers', { force: true })
