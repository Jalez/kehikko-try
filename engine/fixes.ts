import { TRY_WITHIN_PREFIX, tryRecipeSchema, type TryRecipe } from 'kehikot-module-protocol'

import { envExampleOf } from './detect.ts'
import type { Failure } from './report.ts'

/**
 * What would fix a failed run, read from its failure (the step and its last lines, `engine/report.ts`), each as the
 * whole recipe with the one change made, for the person to take with one press. Pure. It proposes only what the
 * lines show and the repository backs: a variable `.env.example` names, the port the run leased, an install the stack
 * needs, a lockfile not frozen. Nothing it does not know.
 */

export interface Fix {
  /** The press, in a few words: "Set DATABASE_URL from .env.example". */
  label: string
  /** Why, in a sentence: what the run printed. */
  why: string
  recipe: TryRecipe
}

export interface FixFacts {
  recipe: TryRecipe
  failure: Pick<Failure, 'key' | 'lines'> | null
  /** Why the run said it failed, when it said. */
  why?: string | null
  /** The `.env.example` (or `.env.sample`) of the checkout tried, null when there is none. */
  envExample: string | null
  /** The install lines detection would draft for this repository. */
  install: readonly string[]
}

/** At most this many fixes are offered. */
const MOST = 3

const MISSING_ENV = [
  /\b(?:missing|required|undefined|not set|unset)\b[^A-Z\n]{0,40}\b([A-Z][A-Z0-9_]{2,63})\b/,
  /\b([A-Z][A-Z0-9_]{2,63})\b['"]?\s*(?:is|was)?\s*(?:not set|not defined|undefined|required|missing|must be (?:set|defined|provided))/,
  /KeyError:\s*['"]([A-Z][A-Z0-9_]{2,63})['"]/,
  /environment variable\s*['"`]?([A-Z][A-Z0-9_]{2,63})/i,
]

const PORT_TROUBLE = /EADDRINUSE|address already in use|port \d+ is (?:already )?in use|port is already in use|already running on port|did not answer|never answered/i

const NOT_INSTALLED = /command not found|not found: |Cannot find module|ERR_MODULE_NOT_FOUND|ModuleNotFoundError|No module named|Could not find gem|in locally installed gems|bundle install|node_modules.*missing|missing go\.sum entry/i

const FROZEN = /lockfile had changes, but lockfile is frozen|frozen-lockfile|npm ci can only install|package-lock\.json.*(?:not in sync|out of sync)|Your lockfile needs to be updated|ERR_PNPM_OUTDATED_LOCKFILE|--immutable/i

const UNFROZEN: [RegExp, string][] = [
  [/^bun install --frozen-lockfile$/, 'bun install'],
  [/^pnpm install --frozen-lockfile$/, 'pnpm install'],
  [/^yarn install --(?:frozen-lockfile|immutable)$/, 'yarn install'],
  [/^npm ci$/, 'npm install'],
  [/^uv sync --frozen$/, 'uv sync'],
]

const parse = (recipe: unknown): TryRecipe | null => {
  const read = tryRecipeSchema.safeParse(recipe)
  return read.success ? read.data : null
}

/** The process a failure is of (`process:web`), when it is one of the recipe's own. */
function processOf(recipe: TryRecipe, key: string): number {
  const name = /^process:(.+)$/.exec(key)?.[1]
  if (!name || name.startsWith(TRY_WITHIN_PREFIX)) return -1
  return recipe.processes.findIndex((one) => one.name === name)
}

/** The start line told the leased port, by what it starts; null when the line already reads it or the server is not one it knows. */
export function withPort(start: string, variable = 'PORT'): string | null {
  if (start.includes(`$${variable}`) || start.includes(`\${${variable}}`)) return null
  const dash = /^(?:cd \S+ && )?(npm|bun) run\s/.test(start) ? ' --' : ''
  const at = `"$${variable}"`
  if (/\bmanage\.py runserver\s*$/.test(start)) return `${start} 127.0.0.1:${at}`
  if (/\bflask\b.*\brun\b/.test(start) || /\buvicorn\b/.test(start)) return `${start} --host 127.0.0.1 --port ${at}`
  if (/\brails (?:server|s)\b/.test(start)) return `${start} -b 127.0.0.1 -p ${at}`
  if (/\bnext dev\b/.test(start)) return `${start} --port ${at}`
  if (/\bastro dev\b/.test(start)) return `${start} --host 127.0.0.1 --port ${at}`
  if (/\b(vite|remix vite:dev)\b/.test(start) || /^(?:cd \S+ && )?(npm|bun|pnpm|yarn) run (dev|start)$/.test(start)) return `${start}${dash} --host 127.0.0.1 --port ${at} --strictPort`
  return null
}

export function fixesFor(facts: FixFacts): Fix[] {
  const { recipe, failure } = facts
  if (!failure) return []
  const lines = [...failure.lines, ...(facts.why ? [facts.why] : [])]
  const text = lines.join('\n')
  const fixes: Fix[] = []
  const add = (label: string, why: string, next: unknown) => {
    const parsed = parse(next)
    if (parsed && !fixes.some((one) => one.label === label) && JSON.stringify(parsed) !== JSON.stringify(recipe)) fixes.push({ label, why, recipe: parsed })
  }
  const at = processOf(recipe, failure.key)
  const which = at >= 0 ? [at] : recipe.processes.map((_, index) => index)

  /* A variable the app wants, which .env.example names. */
  const example = envExampleOf(facts.envExample)
  for (const line of lines) {
    for (const pattern of MISSING_ENV) {
      const name = pattern.exec(line)?.[1]
      if (!name || !Object.hasOwn(example, name) || name === 'PORT') continue
      const value = example[name]!
      const processes = recipe.processes.map((process, index) => (which.includes(index) && process.env[name] === undefined ? { ...process, env: { ...process.env, [name]: value } } : process))
      add(`Set ${name} from .env.example`, `The run said: ${line.trim().slice(0, 160)}`, { ...recipe, processes })
    }
  }

  /* A server on a port of its own, or a busy one: tell it the port the run leased. */
  if (PORT_TROUBLE.test(text)) {
    for (const index of which) {
      const process = recipe.processes[index]!
      const start = withPort(process.start, process.port)
      if (!start) continue
      const processes = recipe.processes.map((one, i) => (i === index ? { ...one, start } : one))
      add(`Give ${process.name} the leased port`, `${process.name} did not listen on the port the run leased for it. The line now passes it.`, { ...recipe, processes })
    }
  }

  /* A frozen lockfile that is out of date: install without freezing it, in the try's own worktree. */
  if (failure.key.includes('install:') && FROZEN.test(text)) {
    const install = recipe.install.map((line) => UNFROZEN.find(([pattern]) => pattern.test(line))?.[1] ?? line)
    add('Install without a frozen lockfile', 'The lockfile is out of date with the manifest in this change.', { ...recipe, install })
  }

  /* pnpm refusing build scripts nobody approved (`onlyBuiltDependencies`): warn, as pnpm 9 did, rather than fail. */
  if (failure.key.includes('install:') && /pnpm approve-builds|ERR_PNPM_IGNORED_BUILDS/.test(text)) {
    const install = recipe.install.map((line) => (/^pnpm install\b/.test(line) && !line.includes('strict-dep-builds') ? `${line} --config.strict-dep-builds=false` : line))
    /* pnpm checks the install again before `pnpm run`, and would refuse the same way: the recipe's install already ran. */
    const processes = recipe.processes.map((one) => ({ ...one, start: one.start.replace(/(^|&& )pnpm run /, '$1pnpm --config.verify-deps-before-run=false run ') }))
    add('Install without approving build scripts', 'pnpm refused to install because no one approved some packages\' build scripts. They are skipped, as older pnpm did.', { ...recipe, install, processes })
  }

  /* Nothing installed: the stack's install first. */
  if (NOT_INSTALLED.test(text)) {
    const missing = facts.install.filter((line) => !recipe.install.includes(line))
    if (missing.length && recipe.install.length + missing.length <= 4) {
      add(`Install first: ${missing.join(' and ')}`, 'The run could not find what an install puts in place.', { ...recipe, install: [...missing, ...recipe.install] })
    }
  }
  return fixes.slice(0, MOST)
}
