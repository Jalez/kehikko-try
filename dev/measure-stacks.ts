/**
 * How long from "first time in this project" to a running app, per stack fixture that runs on this computer: the
 * draft (detect), then the person's one press (two when it asks which app), then the draft's install lines and its
 * process, until it answers HTTP on the port it was given. Not a test: run it by hand, through the work queue.
 *
 *   bun run dev/measure-stacks.ts <scratch folder> [stack ...]
 *
 * Each fixture is copied under the scratch folder with the few source files it needs to serve a page (the fixtures
 * hold only the files detection reads), its lockfile made first (untimed: a real project has one). Every server is
 * stopped by its process group when it answers, or after three minutes.
 */
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'

import { detect, gather } from '../engine/detect.ts'
import { fixesFor } from '../engine/fixes.ts'

const FIXTURES = join(import.meta.dir, '..', 'test', 'fixtures', 'stacks')
const VITE_PAGE = { 'index.html': '<!doctype html><title>ok</title><p>ok</p>\n' }

/** What each runnable fixture needs beside its own files, the lockfile line made first, and the answer to its question. */
const RUNNABLE: Record<string, { files?: Record<string, string>; lock?: string[]; choice?: number }> = {
  'bun-vite': { files: VITE_PAGE, lock: ['bun install --lockfile-only'] },
  tauri: { files: VITE_PAGE, lock: ['npm install --package-lock-only'] },
  'bun-workspaces': { files: { 'apps/site/index.html': VITE_PAGE['index.html'] }, lock: ['bun install --lockfile-only'] },
  'pnpm-turbo': { files: { 'apps/docs/index.html': VITE_PAGE['index.html'] }, lock: ['pnpm install --lockfile-only'], choice: 0 },
  'npm-next': {
    files: {
      'app/layout.js': 'export default function Layout({ children }) { return <html><body>{children}</body></html> }\n',
      'app/page.js': 'export default function Page() { return <p>ok</p> }\n',
    },
    lock: ['npm install --package-lock-only'],
  },
  'npm-astro': { files: { 'src/pages/index.astro': '<p>ok</p>\n' }, lock: ['npm install --package-lock-only'] },
  'pnpm-sveltekit': {
    files: {
      'package.json': JSON.stringify({ name: 'pnpm-sveltekit', private: true, type: 'module', scripts: { dev: 'vite dev', build: 'vite build' }, devDependencies: { '@sveltejs/kit': '^2.0.0', '@sveltejs/adapter-auto': '^6.0.0', '@sveltejs/vite-plugin-svelte': '^5.0.0', svelte: '^5.0.0', vite: '^6.0.0' } }),
      'svelte.config.js': "import adapter from '@sveltejs/adapter-auto'\nexport default { kit: { adapter: adapter() } }\n",
      'vite.config.js': "import { sveltekit } from '@sveltejs/kit/vite'\nexport default { plugins: [sveltekit()] }\n",
      'src/app.html': '<!doctype html><html><head>%sveltekit.head%</head><body>%sveltekit.body%</body></html>\n',
      'src/routes/+page.svelte': '<p>ok</p>\n',
    },
    lock: ['pnpm install --lockfile-only'],
  },
  'uv-fastapi': { lock: ['uv lock'] },
  'pip-flask': {},
  rust: {
    files: {
      'src/main.rs':
        'use axum::{routing::get, Router};\n#[tokio::main]\nasync fn main() {\n    let port = std::env::var("PORT").unwrap_or("3000".into());\n    let app = Router::new().route("/", get(|| async { "ok" }));\n    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}")).await.unwrap();\n    axum::serve(listener, app).await.unwrap();\n}\n',
    },
    lock: ['cargo generate-lockfile'],
  },
}

const scratch = process.argv[2]
if (!scratch) throw new Error('Say the scratch folder: bun run dev/measure-stacks.ts <folder> [stack ...]')
const only = process.argv.slice(3)

function freePort(): Promise<number> {
  return new Promise((done) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port
      server.close(() => done(port))
    })
  })
}

async function answers(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1000) })
    return true
  } catch {
    return false
  }
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

const rows: string[] = []
for (const [stack, how] of Object.entries(RUNNABLE)) {
  if (only.length && !only.includes(stack)) continue
  const dir = join(scratch, stack)
  rmSync(dir, { recursive: true, force: true })
  cpSync(join(FIXTURES, stack), dir, { recursive: true })
  for (const [path, text] of Object.entries(how.files ?? {})) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  for (const lock of ['bun.lock', 'package-lock.json', 'pnpm-lock.yaml', 'uv.lock', 'Cargo.lock']) {
    if (existsSync(join(dir, lock)) && statSync(join(dir, lock)).size === 0) rmSync(join(dir, lock))
  }
  for (const line of how.lock ?? []) spawnSync('sh', ['-c', line], { cwd: dir, stdio: 'ignore' })
  /* Only the lockfile: what making it installed is removed, so the timed install is the try's own (the package cache stays warm). */
  for (const made of ['node_modules', '.venv', 'target']) rmSync(join(dir, made), { recursive: true, force: true })

  /* First time in this project: the draft. */
  const began = performance.now()
  const draft = detect(gather({
    read: (path) => (existsSync(join(dir, path)) && statSync(join(dir, path)).isFile() ? readFileSync(join(dir, path), 'utf8') : null),
    exists: (path) => existsSync(join(dir, path)),
    folders: (path) => {
      try {
        return readdirSync(join(dir, path), { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name)
      } catch {
        return []
      }
    },
  }))
  const drafted = performance.now() - began
  if (!draft) {
    rows.push(`| ${stack} | no draft | | | |`)
    continue
  }
  let recipe = draft.question ? draft.question.choices[how.choice ?? 0]!.recipe : draft.recipe
  let presses = draft.question ? 2 : 1

  /* The press: install, then the process on a port of its own, until it answers. A failed install offers its fix, taken as the person would: one more press. */
  const installBegan = performance.now()
  let failed: string | null = null
  const fixed: string[] = []
  for (let at = 0; at < recipe.install.length; at++) {
    const line = recipe.install[at]!
    const ran = spawnSync('sh', ['-c', line], { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20 })
    if (ran.status === 0) continue
    const lines = `${ran.stdout}\n${ran.stderr}`.trim().split('\n').slice(-30)
    const fix = fixed.length === 0 ? fixesFor({ recipe, failure: { key: `install:${at}:cold`, lines }, envExample: null, install: [] })[0] : undefined
    if (fix) {
      fixed.push(fix.label)
      recipe = fix.recipe
      presses++
      at = -1
      continue
    }
    failed = `install failed: ${line}: ${lines.slice(-2).join(' ')}`
    break
  }
  const installed = performance.now() - installBegan
  let started = 0
  if (!failed) {
    const process0 = recipe.processes[0]!
    const port = await freePort()
    const child = spawn('sh', ['-c', process0.start], { cwd: dir, env: { ...process.env, [process0.port]: String(port), BROWSER: 'none', CI: '1' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    const hear = (chunk: Buffer) => void (said = `${said}${chunk}`.slice(-2000))
    child.stdout!.on('data', hear)
    child.stderr!.on('data', hear)
    const startBegan = performance.now()
    let up = false
    while (performance.now() - startBegan < 180_000) {
      if (await answers(`http://127.0.0.1:${port}${process0.ready}`)) {
        up = true
        break
      }
      if (child.exitCode !== null) break
      await Bun.sleep(200)
    }
    started = performance.now() - startBegan
    try {
      process.kill(-child.pid!, 'SIGTERM')
    } catch {}
    if (!up) {
      failed = child.exitCode !== null ? `exited ${child.exitCode} before answering` : 'did not answer in 180 s'
      console.log(`${stack}: ${process0.start}\n${said.trim().split('\n').slice(-12).join('\n')}`)
    }
  }
  const total = performance.now() - began
  rows.push(`| ${stack} | ${drafted.toFixed(1)} ms, ${presses} press${presses > 1 ? 'es' : ''}${fixed.length ? ` (fix: ${fixed.join(', ')})` : ''} | ${seconds(installed)} | ${failed ? failed : seconds(started)} | ${failed ? '—' : seconds(total)} |`)
  console.log(rows.at(-1))
}

console.log(['', '| Stack | Draft | Install | Start to first answer | First time → running |', '|---|---|---|---|---|', ...rows].join('\n'))
