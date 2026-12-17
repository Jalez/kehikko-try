import { detect, type Draft } from './detect.ts'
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
export { composeServicesOf, detect, gather, runLinesIn, type Choice, type Draft, type Looked, type Tree } from './detect.ts'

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

/** What a repository already says about starting it, as files at its root (the older shape; `detect` reads a `Tree`). */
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

/** A draft from the older `Said` shape: the same detection over the files it names. */
export function draftRecipe(said: Said): Draft | null {
  const files: Record<string, string> = {}
  const put = (path: string, text: string | null | undefined) => {
    if (typeof text === 'string') files[path] = text
  }
  put('package.json', said.packageJson)
  put('Procfile', said.procfile)
  put('README.md', said.readme)
  put('CONTRIBUTING.md', said.contributing)
  put('turbo.json', said.turbo)
  put('compose.yaml', said.compose)
  for (const lock of said.lockfiles ?? []) files[lock] = ''
  return detect({ files })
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
  /** The files it shows the work of (protocol 2.189.0); absent: every change. */
  paths?: string[]
}

/** The views of a run: the change's own, else the app's it is seen inside, at the ports given. */
export function viewsAt(recipe: TryRecipe, within: TryRecipe | null, ports: Readonly<Record<string, number>>): OpenView[] {
  const views: TryView[] = recipe.views.length > 0 || !within ? viewsOf(recipe) : viewsOf(within).map((view) => ({ ...view, process: `${TRY_WITHIN_PREFIX}${view.process}` }))
  return views.flatMap((view) => {
    const port = Object.hasOwn(ports, view.process) ? ports[view.process] : undefined
    if (port === undefined) return []
    return [{ name: view.name, url: `http://127.0.0.1:${port}${view.path}`, ...(view.paths?.length ? { paths: view.paths } : {}) }]
  })
}
