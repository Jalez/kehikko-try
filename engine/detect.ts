import { TRY_RECIPE_VERSION, tryRecipeSchema, type TryRecipe } from 'kehikot-module-protocol'

/**
 * What a repository says about starting it, read from a few files at its root and one level into its workspaces, and
 * the draft recipe it makes: JS (bun, pnpm, yarn, npm; workspaces, turbo, nx; Vite, Next, Remix, Astro, SvelteKit,
 * Nuxt, Tauri), Docker Compose, a Procfile, Make and just, Python (uv, poetry, pip with Django, Flask or FastAPI),
 * Ruby and Rails, Go, Rust. Pure: `gather` reads through what it is handed, `detect` reads nothing.
 *
 * A draft is a guess and never runs until the person accepts it. When the repository holds several apps and nothing
 * says which one, the draft asks ONE question with a choice per app.
 */

/* ---------------------------------------------------------------- what is read */

/** How the computer is seen: a file's text (null when there is none), whether a path is there, the folders in one. All relative to the repository's root. */
export interface Looked {
  read(path: string): string | null
  exists(path: string): boolean
  folders(path: string): string[]
}

/** The files read, by path from the root. A file only checked for (a lockfile) is there as ''. */
export interface Tree {
  files: Record<string, string>
}

/** Root files whose words matter. */
export const READ_AT_ROOT = [
  'package.json',
  'pnpm-workspace.yaml',
  'turbo.json',
  'nx.json',
  'Procfile',
  'README.md',
  'CONTRIBUTING.md',
  'compose.yaml',
  'compose.yml',
  'docker-compose.yml',
  'docker-compose.yaml',
  'Makefile',
  'justfile',
  'Justfile',
  'pyproject.toml',
  'requirements.txt',
  'manage.py',
  'main.py',
  'app.py',
  'app/main.py',
  'Gemfile',
  'go.mod',
  'Cargo.toml',
  'src-tauri/tauri.conf.json',
  '.env.example',
  '.env.sample',
] as const

/** Root files only checked for: their being there says enough (a lockfile is big). */
export const SEEN_AT_ROOT = [
  'bun.lock',
  'bun.lockb',
  'pnpm-lock.yaml',
  'yarn.lock',
  'package-lock.json',
  'uv.lock',
  'poetry.lock',
  'Pipfile',
  'Gemfile.lock',
  'config.ru',
  'bin/rails',
  'main.go',
  'src/main.rs',
] as const

/** Per workspace package: its manifest and nx project. */
const READ_IN_PACKAGE = ['package.json', 'project.json'] as const

/** At most this many characters of one file, and this many workspace packages. */
const MOST_TEXT = 64 * 1024
const MOST_PACKAGES = 24

/**
 * Read what detection needs: the root files above, and each workspace package one level under a workspace glob
 * (`apps/*`), from package.json's `workspaces`, pnpm-workspace.yaml, or nx's `apps/` and `libs/`. No deeper walk.
 */
export function gather(look: Looked): Tree {
  const files: Record<string, string> = {}
  const take = (path: string) => {
    const text = look.read(path)
    if (text !== null) files[path] = text.slice(0, MOST_TEXT)
  }
  for (const path of READ_AT_ROOT) take(path)
  for (const path of SEEN_AT_ROOT) if (look.exists(path)) files[path] = ''
  const globs = workspaceGlobs(files)
  let count = 0
  for (const glob of globs) {
    for (const dir of expand(glob, look)) {
      if (count >= MOST_PACKAGES) break
      const before = Object.keys(files).length
      for (const name of READ_IN_PACKAGE) take(`${dir}/${name}`)
      if (Object.keys(files).length > before) count++
    }
  }
  return { files }
}

/** The workspace globs a repository names, each `dir` or `dir/*`, at most eight. */
function workspaceGlobs(files: Record<string, string>): string[] {
  const out: string[] = []
  const pkg = jsonOf(files['package.json']) as { workspaces?: unknown } | null
  const ws = pkg?.workspaces
  const list = Array.isArray(ws) ? ws : ws && typeof ws === 'object' && Array.isArray((ws as { packages?: unknown }).packages) ? (ws as { packages: unknown[] }).packages : []
  for (const one of list) if (typeof one === 'string') out.push(one)
  const pnpm = files['pnpm-workspace.yaml']
  if (pnpm) for (const match of pnpm.matchAll(/^\s*-\s*["']?([^"'\n#]+?)["']?\s*$/gm)) out.push(match[1]!)
  if (files['nx.json'] !== undefined) out.push('apps/*', 'libs/*')
  return [...new Set(out.map((glob) => glob.replace(/^\.\//, '').replace(/\/+$/, '')))]
    .filter((glob) => !glob.startsWith('!') && /^[A-Za-z0-9._@-]+(\/(\*|[A-Za-z0-9._@-]+))?$/.test(glob))
    .slice(0, 8)
}

/** One glob's folders: `apps/*` is every folder in apps, `tools/cli` is itself. One level only. */
function expand(glob: string, look: Looked): string[] {
  if (!glob.endsWith('/*')) return [glob]
  const base = glob.slice(0, -2)
  return look
    .folders(base)
    .filter((name) => !name.startsWith('.') && name !== 'node_modules')
    .sort()
    .map((name) => `${base}/${name}`)
}

/* ---------------------------------------------------------------- the draft */

/** One answer to the draft's question: what the person reads, and the recipe it means. */
export interface Choice {
  label: string
  recipe: TryRecipe
  from: string
}

export interface Draft {
  recipe: TryRecipe
  /** Where each line came from, in plain words, for the person to judge before accepting. */
  from: string
  /** It is a guess: always, said in so many words, since nothing in the repository said how to try it. */
  guess: true
  /** What else the repository says that the draft could not place, for the person to add (a service, a server). */
  notes: string[]
  /** When the repository holds several apps: one question, a choice per app. `recipe` is the first choice's until one is picked. */
  question?: { text: string; choices: Choice[] }
}

const MANAGERS = [
  { lock: 'bun.lock', name: 'bun', install: 'bun install --frozen-lockfile', run: 'bun run', dash: true, exec: 'bunx' },
  { lock: 'bun.lockb', name: 'bun', install: 'bun install --frozen-lockfile', run: 'bun run', dash: true, exec: 'bunx' },
  { lock: 'pnpm-lock.yaml', name: 'pnpm', install: 'pnpm install --frozen-lockfile', run: 'pnpm run', dash: false, exec: 'pnpm exec' },
  { lock: 'yarn.lock', name: 'yarn', install: 'yarn install --frozen-lockfile', run: 'yarn run', dash: false, exec: 'yarn' },
  { lock: 'package-lock.json', name: 'npm', install: 'npm ci', run: 'npm run', dash: true, exec: 'npx' },
] as const
type Manager = { name: string; install: string; run: string; dash: boolean; exec: string }
const NPM_BARE: Manager = { name: 'npm', install: 'npm install', run: 'npm run', dash: true, exec: 'npx' }

/** The package manager a repository uses, by its lockfile; npm without one. */
export function managerOf(files: Record<string, string>): Manager {
  return MANAGERS.find((one) => files[one.lock] !== undefined) ?? NPM_BARE
}

function jsonOf(text: string | undefined | null): unknown {
  if (text === undefined || text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function scriptsOf(text: string | undefined | null): Record<string, string> | null {
  const json = jsonOf(text) as { scripts?: unknown } | null
  if (json === null || typeof json !== 'object') return null
  const scripts = json.scripts
  if (!scripts || typeof scripts !== 'object') return {}
  return Object.fromEntries(Object.entries(scripts).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

/** How a dev server is told its port, from the script that starts it. */
type PortWay = 'vite' | 'astro' | 'next' | 'env'

/** What a script starts, as far as its port goes. A script that only rebuilds (`tsc --watch`) starts no server: null. */
export function portWayOf(script: string): PortWay | null {
  if (/\b(tsc|tsup|rollup|esbuild|babel|swc)\b[^&|;]*--watch\b|\bvite\s+build\b|\bwebpack\b[^&|;]*--watch\b/.test(script) && !/\b(serve|server|dev)\b.*&&/.test(script)) return null
  if (/\bastro\s+(dev|start)\b/.test(script)) return 'astro'
  if (/\bnext\s+dev\b/.test(script)) return 'next'
  if (/\bremix\s+vite:dev\b|\bvite\b(?!\s+(build|preview))|\breact-router\s+dev\b|\bvinxi\s+dev\b/.test(script)) return 'vite'
  return 'env'
}

/** The words that tell a dev server its port, after the script's name, for this manager. */
function portArgs(way: PortWay, manager: Manager): string {
  const args = way === 'vite' ? '--host 127.0.0.1 --port "$PORT" --strictPort' : way === 'astro' ? '--host 127.0.0.1 --port "$PORT"' : way === 'next' ? '--port "$PORT"' : ''
  if (!args) return ''
  return manager.dash ? ` -- ${args}` : ` ${args}`
}

/** The start line of one package script, in a folder (`''` the root). */
function scriptLine(manager: Manager, name: string, script: string, dir: string): string {
  const line = `${manager.run} ${name}${portArgs(portWayOf(script) ?? 'env', manager)}`
  return dir ? `cd ${dir} && ${line}` : line
}

/** An app of a JS repository: a package with a dev (or start) script that starts a server. */
interface JsApp {
  dir: string
  name: string
  script: string
  line: string
}

/** Lines run before anything starts that copy `.env.example` to `.env` when there is none. */
function envCopy(files: Record<string, string>): string[] {
  if (files['.env.example'] !== undefined) return ['[ -f .env ] || cp .env.example .env']
  if (files['.env.sample'] !== undefined) return ['[ -f .env ] || cp .env.sample .env']
  return []
}

/** The variables an `.env.example` names, with the value it gives each (often a placeholder). */
export function envExampleOf(text: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of (text ?? '').split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,63})\s*=\s*(.*)$/.exec(line)
    if (match) out[match[1]!] = match[2]!.trim().replace(/^(["'])(.*)\1$/, '$2')
  }
  return out
}

function recipe(install: string[], processes: { name: string; start: string; port?: string }[]): TryRecipe {
  return tryRecipeSchema.parse({ version: TRY_RECIPE_VERSION, install: install.slice(0, 4), processes })
}

const draftOf = (r: TryRecipe, from: string, notes: string[]): Draft => ({ recipe: r, from, guess: true, notes: notes.slice(0, 10) })

/**
 * The draft for a repository, from what `gather` read: the first stack that says how it starts, in the order a
 * repository is most explicit (a Procfile), then the commonest. Null when nothing says how to start anything.
 */
export function detect(tree: Tree): Draft | null {
  const files = tree.files
  const notes = notesOf(files)
  return procfile(files, notes) ?? javascript(files, notes) ?? rails(files, notes) ?? python(files, notes) ?? golang(files, notes) ?? rust(files, notes) ?? compose(files, notes) ?? task(files, notes)
}

/* ---------------------------------------------------------------- each stack */

function installOf(files: Record<string, string>): string[] {
  if (files['package.json'] !== undefined) return [managerOf(files).install]
  if (files.Gemfile !== undefined) return ['bundle install']
  if (files['pyproject.toml'] !== undefined || files['requirements.txt'] !== undefined) return pythonOf(files).install
  if (files['go.mod'] !== undefined) return ['go mod download']
  if (files['Cargo.toml'] !== undefined) return ['cargo build']
  return []
}

function procfile(files: Record<string, string>, notes: string[]): Draft | null {
  const procs = procfileOf(files.Procfile)
  if (procs.length === 0) return null
  const install = [...installOf(files), ...envCopy(files)]
  return draftOf(recipe(install, procs), `A guess from the Procfile's ${procs.map((one) => one.name).join(', ')}${install.length ? `, installed with ${install[0]}` : ''}.`, notes)
}

function procfileOf(text: string | undefined): { name: string; start: string }[] {
  if (!text) return []
  const out: { name: string; start: string }[] = []
  for (const line of text.split('\n')) {
    const match = /^([a-z][a-z0-9-]{0,29}):\s*(\S.*)$/.exec(line.trim())
    if (match && !out.some((one) => one.name === match[1])) out.push({ name: match[1]!, start: match[2]!.trim() })
  }
  /* `web` is what a Procfile is seen at: first. */
  return out.sort((a, b) => (a.name === 'web' ? -1 : b.name === 'web' ? 1 : 0)).slice(0, 6)
}

/** A root script that only runs other packages' scripts: `turbo dev`, `nx run-many`, `pnpm -r dev`, `concurrently`. */
const ORCHESTRATES = /\b(turbo|nx|lerna|concurrently|npm-run-all|run-p)\b|\bpnpm\b.*\s(-r|--recursive|--filter)\b|\b(bun|yarn)\b.*\s(--filter|workspaces)\b/

function javascript(files: Record<string, string>, notes: string[]): Draft | null {
  const root = scriptsOf(files['package.json'])
  if (root === null) return null
  const manager = managerOf(files)
  const install = [manager.install, ...envCopy(files)]
  if (files['src-tauri/tauri.conf.json'] !== undefined) notes = ['Tauri: the desktop window is not opened. This tries its web front end in the browser.', ...notes]

  const rootName = root.dev !== undefined ? 'dev' : root.start !== undefined ? 'start' : null
  const rootScript = rootName ? root[rootName]! : null
  /* The root starts a server itself: that is the app. */
  const fromRoot = (name: string, script: string) => {
    const extra = extraScripts(files, root, name, manager)
    const processes = [{ name: 'app', start: scriptLine(manager, name, script, '') }, ...extra.map((one) => ({ name: one, start: scriptLine(manager, one, root[one]!, '') }))]
    const also = extra.length ? `, and ${extra.map((one) => `"${one}"`).join(', ')}, which the README runs too` : ''
    return draftOf(recipe(install, processes), `A guess from package.json's "${name}" script${also}, installed with ${install[0]}.`, notes)
  }
  if (rootName && rootScript && !ORCHESTRATES.test(rootScript) && portWayOf(rootScript) !== null) return fromRoot(rootName, rootScript)

  /* A workspace: each package with a server is an app; one is tried, several ask which. */
  const apps = jsApps(files, manager)
  const nx = nxApps(files, manager)
  const all = [...apps, ...nx.filter((one) => !apps.some((app) => app.dir === one.dir))]
  if (all.length === 1) {
    const app = all[0]!
    return draftOf(recipe(install, [{ name: 'app', start: app.line }]), `A guess from ${app.dir}'s "${app.script}", installed at the root with ${install[0]}.`, notes)
  }
  if (all.length > 1) {
    const choices = all.slice(0, 8).map((app) => ({
      label: `${app.name} (${app.dir})`,
      recipe: recipe(install, [{ name: 'app', start: app.line }]),
      from: `A guess from ${app.dir}'s "${app.script}", installed at the root with ${install[0]}.`,
    }))
    const whole = rootScript && ORCHESTRATES.test(rootScript) ? [`The root's "${rootName}" (${rootScript}) starts every app at once, each on its own port; Try it starts the one you choose.`] : []
    return {
      ...draftOf(choices[0]!.recipe, choices[0]!.from, [...whole, ...notes]),
      question: { text: `This repository has ${all.length} apps. Which app do you want to try?`, choices },
    }
  }
  return rootName && rootScript ? fromRoot(rootName, rootScript) : null
}

/** The workspace packages whose dev (or start) script starts a server, by folder. */
function jsApps(files: Record<string, string>, manager: Manager): JsApp[] {
  const out: JsApp[] = []
  for (const path of Object.keys(files).sort()) {
    const match = /^(.+)\/package\.json$/.exec(path)
    if (!match) continue
    const dir = match[1]!
    const scripts = scriptsOf(files[path])
    if (!scripts) continue
    const script = scripts.dev !== undefined && portWayOf(scripts.dev) !== null ? 'dev' : scripts.start !== undefined && portWayOf(scripts.start) !== null ? 'start' : null
    if (!script) continue
    const name = (jsonOf(files[path]) as { name?: unknown } | null)?.name
    out.push({ dir, name: typeof name === 'string' && name ? name : dir.split('/').pop()!, script, line: scriptLine(manager, script, scripts[script]!, dir) })
  }
  return out
}

/** nx projects with a serve (or dev) target, run through nx. */
function nxApps(files: Record<string, string>, manager: Manager): JsApp[] {
  if (files['nx.json'] === undefined) return []
  const out: JsApp[] = []
  for (const path of Object.keys(files).sort()) {
    const match = /^(.+)\/project\.json$/.exec(path)
    if (!match) continue
    const project = jsonOf(files[path]) as { name?: unknown; targets?: Record<string, unknown> } | null
    const target = project?.targets?.serve !== undefined ? 'serve' : project?.targets?.dev !== undefined ? 'dev' : null
    const name = typeof project?.name === 'string' && /^[A-Za-z0-9@/._-]+$/.test(project.name) ? project.name : null
    if (!target || !name) continue
    out.push({ dir: match[1]!, name, script: target, line: `${manager.exec} nx run ${name}:${target} --port "$PORT"` })
  }
  return out
}

/** Root scripts a README or CONTRIBUTING runs beside the main one (a dashboard server the backend needs). */
function extraScripts(files: Record<string, string>, scripts: Record<string, string>, main: string, manager: Manager): string[] {
  const named = [...runLinesIn(files['README.md']), ...runLinesIn(files['CONTRIBUTING.md'])]
    .map((line) => new RegExp(`^${manager.run.replace(' ', '\\s+')}\\s+([A-Za-z0-9:_-]+)\\s*$`).exec(line)?.[1])
    .filter((name): name is string => name !== undefined && name !== main && scripts[name] !== undefined && /^[a-z][a-z0-9-]{0,29}$/.test(name))
  return [...new Set(named)].slice(0, 4)
}

function rails(files: Record<string, string>, notes: string[]): Draft | null {
  const gemfile = files.Gemfile
  if (gemfile === undefined) return null
  const install = ['bundle install', ...envCopy(files)]
  if (/^\s*gem\s+["']rails["']/m.test(gemfile)) {
    return draftOf(recipe(install, [{ name: 'app', start: 'bin/rails db:prepare && bin/rails server -b 127.0.0.1 -p "$PORT"' }]), 'A guess from the Gemfile, which has Rails: its database prepared, then its server.', notes)
  }
  if (files['config.ru'] !== undefined) {
    return draftOf(recipe(install, [{ name: 'app', start: 'bundle exec rackup -o 127.0.0.1 -p "$PORT"' }]), 'A guess from config.ru, a Rack app, started with rackup.', notes)
  }
  return null
}

/** How a Python project installs and runs a command: uv, poetry, pipenv, or a virtualenv with pip. */
function pythonOf(files: Record<string, string>): { install: string[]; run: string; tool: string } {
  const pyproject = files['pyproject.toml'] ?? ''
  if (files['uv.lock'] !== undefined || /^\[tool\.uv\]/m.test(pyproject)) return { install: [files['uv.lock'] !== undefined ? 'uv sync --frozen' : 'uv sync'], run: 'uv run ', tool: 'uv' }
  if (files['poetry.lock'] !== undefined || /^\[tool\.poetry\]/m.test(pyproject)) return { install: ['poetry install --no-root'], run: 'poetry run ', tool: 'poetry' }
  if (files.Pipfile !== undefined) return { install: ['pipenv install'], run: 'pipenv run ', tool: 'pipenv' }
  const deps = files['requirements.txt'] !== undefined ? '.venv/bin/pip install -r requirements.txt' : '.venv/bin/pip install -e .'
  return { install: ['python3 -m venv .venv', deps], run: '.venv/bin/', tool: 'pip' }
}

function python(files: Record<string, string>, notes: string[]): Draft | null {
  if (files['pyproject.toml'] === undefined && files['requirements.txt'] === undefined && files.Pipfile === undefined && files['manage.py'] === undefined) return null
  const deps = `${files['pyproject.toml'] ?? ''}\n${files['requirements.txt'] ?? ''}`.toLowerCase()
  const py = pythonOf(files)
  const install = [...py.install, ...envCopy(files)]
  const runPython = py.run === '.venv/bin/' ? '.venv/bin/python' : `${py.run}python`
  if (files['manage.py'] !== undefined || /\bdjango\b/.test(deps)) {
    const start = `${runPython} manage.py migrate --noinput && ${runPython} manage.py runserver 127.0.0.1:"$PORT"`
    return draftOf(recipe(install, [{ name: 'app', start }]), `A guess from manage.py, a Django project, installed with ${py.tool}: migrated on scratch, then its server.`, notes)
  }
  for (const file of ['main.py', 'app.py', 'app/main.py']) {
    const text = files[file]
    if (!text) continue
    const module = file.replace(/\.py$/, '').replace(/\//g, '.')
    const fast = /^(\w+)\s*=\s*FastAPI\(/m.exec(text)
    if (fast) return draftOf(recipe(install, [{ name: 'app', start: `${py.run}uvicorn ${module}:${fast[1]} --host 127.0.0.1 --port "$PORT"` }]), `A guess from ${file}, a FastAPI app, served with uvicorn, installed with ${py.tool}.`, notes)
    const flask = /^(\w+)\s*=\s*Flask\(/m.exec(text)
    if (flask) {
      const app = flask[1] === 'app' ? module : `${module}:${flask[1]}`
      return draftOf(recipe(install, [{ name: 'app', start: `${py.run}flask --app ${app} run --host 127.0.0.1 --port "$PORT"` }]), `A guess from ${file}, a Flask app, installed with ${py.tool}.`, notes)
    }
  }
  return null
}

function golang(files: Record<string, string>, notes: string[]): Draft | null {
  if (files['go.mod'] === undefined || files['main.go'] === undefined) return null
  return draftOf(recipe(['go mod download', ...envCopy(files)], [{ name: 'app', start: 'go run .' }]), 'A guess from go.mod and main.go, run with go run.', [
    'Go: the app must listen on the port in $PORT; if it has a port of its own, change it or the try waits for nothing.',
    ...notes,
  ])
}

function rust(files: Record<string, string>, notes: string[]): Draft | null {
  const cargo = files['Cargo.toml']
  if (cargo === undefined || files['src/main.rs'] === undefined) return null
  const rocket = /^\s*rocket\s*=/m.test(cargo)
  const process = rocket ? { name: 'app', start: 'cargo run', port: 'ROCKET_PORT' } : { name: 'app', start: 'cargo run' }
  const note = rocket ? 'Rocket reads its port from ROCKET_PORT, which Try it sets.' : 'Rust: the app must listen on the port in $PORT; if it has a port of its own, change it or the try waits for nothing.'
  return draftOf(recipe(['cargo build', ...envCopy(files)], [process]), 'A guess from Cargo.toml, built, then run with cargo run.', [note, ...notes])
}

/** The services a compose file names (`services:` and its keys two spaces in), with the container port each publishes first. */
export function composeServicesOf(text: string | null | undefined): { name: string; port: number | null }[] {
  if (!text) return []
  const out: { name: string; port: number | null }[] = []
  let inServices = false
  let inPorts = false
  for (const line of text.split('\n')) {
    if (/^services:\s*$/.test(line)) inServices = true
    else if (/^\S/.test(line)) inServices = false
    else if (inServices) {
      const service = /^ {2}([A-Za-z0-9_.-]+):\s*$/.exec(line)
      if (service) {
        out.push({ name: service[1]!, port: null })
        inPorts = false
        continue
      }
      if (/^ {4}ports:\s*$/.test(line)) inPorts = true
      else if (/^ {4}\S/.test(line)) inPorts = false
      else if (inPorts) {
        /* `- "8080:80"`, `- 127.0.0.1:8080:80`, `- "${WEB_PORT:-8080}:80/tcp"`, `- 80`: the container's port is the last. */
        const port = /^\s+-\s*["']?[^"'\s]*?(\d+)(?:\/tcp)?["']?\s*$/.exec(line)
        const last = out[out.length - 1]
        if (port && last && last.port === null) last.port = Number(port[1])
      }
    }
  }
  return out.slice(0, 12)
}

function compose(files: Record<string, string>, notes: string[]): Draft | null {
  const name = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'].find((one) => files[one] !== undefined)
  if (!name) return null
  const served = composeServicesOf(files[name]).filter((one) => one.port !== null)
  if (served.length === 0) return null
  const file = name === 'compose.yaml' ? '' : ` -f ${name}`
  const choiceOf = (one: { name: string; port: number | null }): Choice => ({
    label: `${one.name} (port ${one.port})`,
    recipe: recipe(envCopy(files), [{ name: 'app', start: `docker compose${file} run --rm --build -p 127.0.0.1:"$PORT":${one.port} ${one.name}` }]),
    from: `A guess from ${name}: its ${one.name} service, with the services it depends on, its port ${one.port} published on the try's.`,
  })
  const choices = served.map(choiceOf)
  if (choices.length === 1) return draftOf(choices[0]!.recipe, choices[0]!.from, notes)
  return { ...draftOf(choices[0]!.recipe, choices[0]!.from, notes), question: { text: `${name} has ${choices.length} services with a port. Which one do you want to see?`, choices } }
}

/** A Makefile's or justfile's targets, in order. */
export function targetsOf(text: string | null | undefined): string[] {
  const out: string[] = []
  for (const line of (text ?? '').split('\n')) {
    const match = /^([A-Za-z][A-Za-z0-9_-]*)(?:\s+[^:=]*)?:(?!=)/.exec(line)
    if (match && !out.includes(match[1]!)) out.push(match[1]!)
  }
  return out
}

function task(files: Record<string, string>, notes: string[]): Draft | null {
  const runners = [
    { file: 'Makefile', run: 'make' },
    { file: 'justfile', run: 'just' },
    { file: 'Justfile', run: 'just' },
  ]
  for (const { file, run } of runners) {
    const targets = targetsOf(files[file])
    const target = ['dev', 'serve', 'start', 'run', 'up'].find((one) => targets.includes(one))
    if (!target) continue
    return draftOf(recipe([...installOf(files), ...envCopy(files)], [{ name: 'app', start: `${run} ${target}` }]), `A guess from the ${file}'s "${target}" target.`, [
      `The ${file} target must start a server on the port in $PORT; if it has a port of its own, change it or the try waits for nothing.`,
      ...notes,
    ])
  }
  return null
}

/* ---------------------------------------------------------------- notes */

/** A command a README or CONTRIBUTING runs to start something: a package manager's run, compose, make, turbo. */
const RUN_LINE = /^(?:\$\s+)?((?:bun|bunx|npm|npx|pnpm|yarn|turbo|make|just|uv|poetry|cargo|go|docker\s+compose|docker-compose)\b[^\n`]{0,160})$/

/** The start commands a document gives, each once, at most eight. */
export function runLinesIn(text: string | null | undefined): string[] {
  if (!text) return []
  const out: string[] = []
  for (const raw of text.split('\n')) {
    const match = RUN_LINE.exec(raw.trim())
    const line = match?.[1]?.trim()
    if (line && /\b(dev|start|serve|up|run)\b/.test(line) && !/\b(install|build|test|lint)\b/.test(line) && !out.includes(line)) out.push(line)
  }
  return out.slice(0, 8)
}

/** Whether turbo.json has a persistent `dev` task: `turbo dev` starts every package's dev server. */
function turboDev(text: string | undefined): boolean {
  const json = jsonOf(text) as { tasks?: Record<string, { persistent?: boolean }>; pipeline?: Record<string, { persistent?: boolean }> } | null
  const tasks = json?.tasks ?? json?.pipeline ?? {}
  return Object.entries(tasks).some(([name, one]) => /(^|#)dev$/.test(name) && one?.persistent === true)
}

/** What the repository says that a draft cannot place: compose services, a turbo dev task, the README's start lines. */
function notesOf(files: Record<string, string>): string[] {
  const notes: string[] = []
  const composeFile = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'].find((one) => files[one] !== undefined)
  const services = composeServicesOf(composeFile ? files[composeFile] : null).map((one) => one.name)
  if (services.length) notes.push(`A compose file names services (${services.join(', ')}). Start the ones the app needs, or add them as processes.`)
  if (turboDev(files['turbo.json'])) notes.push('turbo.json has a persistent dev task: "turbo dev" starts every package\'s dev server, each on its own port.')
  for (const line of [...runLinesIn(files['README.md']), ...runLinesIn(files['CONTRIBUTING.md'])].slice(0, 6)) notes.push(`The README or CONTRIBUTING runs: ${line}`)
  return notes.slice(0, 10)
}
