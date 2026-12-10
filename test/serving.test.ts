import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * How this module runs once installed: its built page over serve.ts, never a dev server.
 * A release's bundle starts serve.ts and nothing else (the protocol's docs/bundles.md), and a
 * module whose `start` is Vite has no bundle: it is installed from git, with every dev
 * dependency, and runs Node plus esbuild for as long as it is open.
 */
const ROOT = join(import.meta.dirname, '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }

describe('serving', () => {
  test('start serves the built page, and build makes it', () => {
    expect(pkg.scripts.start).toBe('bun run serve.ts')
    expect(pkg.scripts.build).toBe('bun run build.ts')
    expect(existsSync(join(ROOT, 'serve.ts'))).toBe(true)
    expect(existsSync(join(ROOT, 'build.ts'))).toBe(true)
  })

  test('run.sh starts serve.ts when the build is this checkout’s', () => {
    const run = readFileSync(join(ROOT, 'run.sh'), 'utf8')
    expect(run).toContain('dist/.kehikot-built')
    expect(run).toContain('exec bun run serve.ts')
  })

  test('the protocol’s serving check passes', () => {
    const check = join(ROOT, 'node_modules', 'kehikot-module-protocol', 'bin', 'check-serving.ts')
    const ran = Bun.spawnSync([process.execPath, check, ROOT], { stdout: 'pipe', stderr: 'pipe' })
    expect(ran.stdout.toString() + ran.stderr.toString()).not.toContain('FAILS')
    expect(ran.exitCode).toBe(0)
  })
})
