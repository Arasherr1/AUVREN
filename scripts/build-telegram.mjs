import { build } from 'esbuild'
import { rm } from 'node:fs/promises'

// tgcloud loads plain ESM from its own folder, with no npm install at runtime.
const result = await build({
  entryPoints: ['serverless/dispatch.ts'],
  bundle: true,
  platform: 'neutral',
  format: 'esm',
  target: 'es2022',
  minify: true,
  outfile: 'tgcloud/lib/auvren.js',
  metafile: true,
  logLevel: 'info',
})
if (Object.values(result.metafile.outputs).some((file) => file.imports.length))
  throw Error('Telegram backend must be self-contained.')
// Fail the release if the production bundle starts importing a simulator.
const inputs = Object.values(result.metafile.outputs).flatMap((file) => Object.keys(file.inputs))
if (inputs.some((path) => /^(?:worker\/(?:market|trading)|serverless\/engine|tests\/)/.test(path)))
  throw Error('Simulation modules cannot ship in the native endpoint.')
// Telegram reads its static policies from tgcloud.jsonc.
await rm('dist-telegram/_headers', { force: true })
