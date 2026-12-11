import {
  TRY_RECIPE_FILE,
  TRY_RECIPE_FILES,
  TRY_RECIPE_VERSION,
  TRY_WITHIN_PREFIX,
  fillPlaceholders,
  tryRecipeSchema,
  viewsOf,
  type TryProcess,
  type TryRecipe,
  type TryView,
} from 'kehikot-module-protocol'

/**
 * The recipe: how an app's own repository says it is installed and started (`.kehikot/try/recipe.json`, the
 * protocol's `tryRecipeSchema`), and the draft offered when a repository says nothing. Pure.
 *
 * A guessed command never runs: a draft is shown, and runs only after the person accepts it.
 */

export { TRY_RECIPE_FILE, TRY_RECIPE_FILES }

export type Read = { ok: true; recipe: TryRecipe } | { ok: false; why: string }

/** A recipe file's text, read. `null` text: there is none. */
export function readRecipe(text: string | null): Read | null {
  if (text === null) return null
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, why: `${TRY_RECIPE_FILE} is not JSON.` }
  }
  const version = (json as { version?: unknown } | null)?.version
  if (typeof version === 'number' && version !== TRY_RECIPE_VERSION) {
    return { ok: false, why: `${TRY_RECIPE_FILE} is version ${version}; this Try it reads version ${TRY_RECIPE_VERSION}. Update Try it.` }
  }
  const parsed = tryRecipeSchema.safeParse(json)
  if (parsed.success) return { ok: true, recipe: parsed.data }
  const issue = parsed.error.issues[0]
  const where = issue?.path.length ? ` (${issue.path.join('.')})` : ''
  return { ok: false, why: `${TRY_RECIPE_FILE} does not read${where}: ${issue?.message ?? 'it is not a recipe'}.` }
}

/** What a repository already says about starting it, as files at its root. */
export interface Said {
  packageJson?: string | null
  procfile?: string | null
  /** Which lockfile is there, which says the package manager. */
  lockfiles?: readonly string[]
  /** What the repository tells a person (Jalez/kehikko#773): its README and CONTRIBUTING, its turbo.json, its compose file. */
  readme?: string | null
  contributing?: string | null
  turbo?: string | null
  compose?: string | null
}

export interface Draft {
  recipe: TryRecipe
  /** Where each line came from, in plain words, for the person to judge before accepting. */
  from: string
  /** It is a guess: always, said in so many words, since nothing in the repository said how to try it. */
  guess: true
  /** What else the repository says that the draft could not place, for the person to add (a service, a server). */
  notes: string[]
}

/** A command a README or CONTRIBUTING runs to start something: a package manager's run, compose, make, turbo. */
const RUN_LINE = /^(?:\$\s+)?((?:bun|bunx|npm|npx|pnpm|yarn|turbo|make|docker\s+compose|docker-compose)\b[^\n`]{0,160})$/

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

/** The services a compose file names (`services:` and its keys two spaces in). */
export function composeServices(text: string | null | undefined): string[] {
  if (!text) return []
  const out: string[] = []
  let inServices = false
  for (const line of text.split('\n')) {
    if (/^services:\s*$/.test(line)) inServices = true
    else if (/^\S/.test(line)) inServices = false
    else if (inServices) {
      const match = /^ {2}([A-Za-z0-9_.-]+):\s*$/.exec(line)
      if (match) out.push(match[1]!)
    }
  }
  return out.slice(0, 12)
}

/** Whether turbo.json has a persistent `dev` task: `turbo dev` starts every package's dev server. */
function turboDev(text: string | null | undefined): boolean {
  if (!text) return false
  try {
    const json = JSON.parse(text) as { tasks?: Record<string, { persistent?: boolean }>; pipeline?: Record<string, { persistent?: boolean }> }
    const tasks = json.tasks ?? json.pipeline ?? {}
    return Object.entries(tasks).some(([name, task]) => /(^|#)dev$/.test(name) && task?.persistent === true)
  } catch {
    return false
  }
}

const MANAGERS = [
  { lock: 'bun.lock', install: 'bun install --frozen-lockfile', run: 'bun run' },
  { lock: 'bun.lockb', install: 'bun install --frozen-lockfile', run: 'bun run' },
  { lock: 'pnpm-lock.yaml', install: 'pnpm install --frozen-lockfile', run: 'pnpm run' },
  { lock: 'yarn.lock', install: 'yarn install --frozen-lockfile', run: 'yarn run' },
  { lock: 'package-lock.json', install: 'npm ci', run: 'npm run' },
] as const

/**
 * A draft recipe from what the repository already says: a Procfile's processes, else package.json's `dev` (or
 * `start`) script. A Vite script is told the port on its command line, since Vite does not read `PORT`. Null when
 * neither says how to start anything.
 */
export function draftRecipe(said: Said): Draft | null {
  const procs = procfileOf(said.procfile ?? null)
  const manager = MANAGERS.find((one) => (said.lockfiles ?? []).includes(one.lock)) ?? null
  const scripts = scriptsOf(said.packageJson ?? null)
  const install = scripts !== null && manager ? [manager.install] : scripts !== null ? ['npm install'] : []
  const notes = notesOf(said)
  if (procs.length > 0) {
    const recipe = tryRecipeSchema.parse({ version: TRY_RECIPE_VERSION, install, processes: procs.map(({ name, start }) => ({ name, start })) })
    return { recipe, guess: true, notes, from: `A guess from the Procfile's ${procs.map((one) => one.name).join(', ')}${install.length ? `, installed with ${install[0]}` : ''}.` }
  }
  if (scripts === null) return null
  const script = scripts.dev !== undefined ? 'dev' : scripts.start !== undefined ? 'start' : null
  if (script === null) return null
  const run = manager?.run ?? 'npm run'
  const startOf = (name: string) => {
    const vite = /\bvite\b(?!\s+(build|preview))/.test(scripts[name] ?? '')
    return vite ? `${run} ${name} -- --host 127.0.0.1 --port "$PORT" --strictPort` : `${run} ${name}`
  }
  /* Root scripts a README or CONTRIBUTING runs beside the main one (a dashboard server the backend needs): each a process. */
  const named = [...runLinesIn(said.readme), ...runLinesIn(said.contributing)]
    .map((line) => new RegExp(`^${run.replace(' ', '\\s+')}\\s+([A-Za-z0-9:_-]+)\\s*$`).exec(line)?.[1])
    .filter((name): name is string => name !== undefined && name !== script && scripts[name] !== undefined && /^[a-z][a-z0-9-]{0,29}$/.test(name))
  const extra = [...new Set(named)].slice(0, 4)
  const processes = [{ name: 'app', start: startOf(script) }, ...extra.map((name) => ({ name, start: startOf(name) }))]
  const recipe = tryRecipeSchema.parse({ version: TRY_RECIPE_VERSION, install, processes })
  const also = extra.length ? `, and ${extra.map((name) => `"${name}"`).join(', ')}, which the README runs too` : ''
  return { recipe, guess: true, notes, from: `A guess from package.json's "${script}" script${also}, installed with ${install[0]}.` }
}

/** What the repository says that a draft cannot place: compose services, a turbo dev task, the README's start lines. */
function notesOf(said: Said): string[] {
  const notes: string[] = []
  const services = composeServices(said.compose)
  if (services.length) notes.push(`A compose file names services (${services.join(', ')}). Start the ones the app needs, or add them as processes.`)
  if (turboDev(said.turbo)) notes.push('turbo.json has a persistent dev task: "turbo dev" starts every package\'s dev server, each on its own port.')
  for (const line of [...runLinesIn(said.readme), ...runLinesIn(said.contributing)].slice(0, 6)) notes.push(`The README or CONTRIBUTING runs: ${line}`)
  return notes.slice(0, 10)
}

function scriptsOf(text: string | null): Record<string, string> | null {
  if (text === null) return null
  try {
    const scripts = (JSON.parse(text) as { scripts?: unknown }).scripts
    if (!scripts || typeof scripts !== 'object') return {}
    return Object.fromEntries(Object.entries(scripts).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch {
    return null
  }
}

function procfileOf(text: string | null): { name: string; start: string }[] {
  if (text === null) return []
  const out: { name: string; start: string }[] = []
  for (const line of text.split('\n')) {
    const match = /^([a-z][a-z0-9-]{0,29}):\s*(\S.*)$/.exec(line.trim())
    if (match && !out.some((one) => one.name === match[1])) out.push({ name: match[1]!, start: match[2]!.trim() })
  }
  /* `web` is what a Procfile is seen at: first. */
  return out.sort((a, b) => (a.name === 'web' ? -1 : b.name === 'web' ? 1 : 0)).slice(0, 6)
}

/** The JSON a person accepts and an agent commits: the draft as the file would hold it. */
export function recipeText(recipe: TryRecipe): string {
  return `${JSON.stringify(recipe, null, 2)}\n`
}

/* ---------------------------------------------------------------- planning a run */

/** One process as it is started: the app it belongs to (`within` or the change's own), its name and its recipe line. */
export interface Planned {
  /** As views and placeholders name it: `api`, or `within.web`. */
  name: string
  /** Which checkout it starts in. */
  root: 'within' | 'own'
  process: TryProcess
}

/** Every process of a run in the order they start: the app it is seen inside first. */
export function planOf(recipe: TryRecipe, within: TryRecipe | null): Planned[] {
  const outer = within ? within.processes.map((process) => ({ name: `${TRY_WITHIN_PREFIX}${process.name}`, root: 'within' as const, process })) : []
  return [...outer, ...recipe.processes.map((process) => ({ name: process.name, root: 'own' as const, process }))]
}

/**
 * The environment one process is started with, beyond the scratch: its own `env` with placeholders filled, and
 * the app's `data` folders under the scratch. A `within` process reads its OWN recipe's names, so its `{port:web}`
 * is `within.web` here.
 */
export function envOf(
  planned: Planned,
  recipe: TryRecipe,
  facts: { ports: Readonly<Record<string, number>>; scratch: string; root: string },
): Record<string, string> {
  const ports =
    planned.root === 'within'
      ? Object.fromEntries(
          Object.entries(facts.ports)
            .filter(([name]) => name.startsWith(TRY_WITHIN_PREFIX))
            .map(([name, port]) => [name.slice(TRY_WITHIN_PREFIX.length), port]),
        )
      : facts.ports
  const env: Record<string, string> = {}
  for (const name of recipe.data) env[name] = `${facts.scratch}/data/${name.toLowerCase()}`
  for (const [name, value] of Object.entries(planned.process.env)) env[name] = fillPlaceholders(value, { ...facts, ports })
  return env
}

/** A view to open: its name and address, once its process has a port. */
export interface OpenView {
  name: string
  url: string
}

/** The views of a run: the change's own, else the app's it is seen inside, at the ports given. */
export function viewsAt(recipe: TryRecipe, within: TryRecipe | null, ports: Readonly<Record<string, number>>): OpenView[] {
  const views: TryView[] = recipe.views.length > 0 || !within ? viewsOf(recipe) : viewsOf(within).map((view) => ({ ...view, process: `${TRY_WITHIN_PREFIX}${view.process}` }))
  return views.flatMap((view) => {
    const port = Object.hasOwn(ports, view.process) ? ports[view.process] : undefined
    return port === undefined ? [] : [{ name: view.name, url: `http://127.0.0.1:${port}${view.path}` }]
  })
}
