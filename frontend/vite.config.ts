import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Sau khi build: liệt kê tệp cho service worker (public/sw.js) lưu để dùng không cần mạng. */
function precache(): Plugin {
  let outDir = 'dist'
  return {
    name: 'precache-list',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir },
    closeBundle() {
      const files: string[] = []
      const walk = (d: string) => {
        for (const n of readdirSync(d)) {
          const p = join(d, n)
          if (statSync(p).isDirectory()) walk(p)
          else files.push('/' + relative(outDir, p).split('\\').join('/'))
        }
      }
      walk(outDir)
      const skip = new Set(['/sw.js', '/precache.json'])
      const heavy = (f: string) => f.startsWith('/mediapipe/') || f.startsWith('/models/')
      const shell = ['/', ...files.filter((f) => !heavy(f) && !skip.has(f))]
      const models = files.filter(heavy)
      const hash = createHash('sha256')
      for (const f of shell) if (f !== '/') hash.update(f).update(readFileSync(join(outDir, f)))
      writeFileSync(join(outDir, 'precache.json'), JSON.stringify({ version: hash.digest('hex').slice(0, 12), shell, models }))
    },
  }
}

export default defineConfig({
  plugins: [react(), precache()],
  server: { proxy: { '/api': 'http://localhost:8000' } },
  test: { environment: 'node' },
} as never)
