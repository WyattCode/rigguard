import { build } from 'esbuild'
import { copyFileSync, readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url))
rmSync(at('dist'), { recursive: true, force: true })
await build({
  entryPoints: [at('app/main.ts'), at('app/preload.ts'), at('app/worker.ts')],
  outdir: at('dist'),
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  define: { __VERSION__: JSON.stringify(JSON.parse(readFileSync(at('package.json'), 'utf8')).version) },
  logLevel: 'warning',
})
// The same picture the app bundle gets; the access guide shows it and lets it be dragged.
copyFileSync(at('../build/icon.png'), at('dist/icon.png'))
await viteBuild({ configFile: at('vite.config.ts'), logLevel: 'warn' })
