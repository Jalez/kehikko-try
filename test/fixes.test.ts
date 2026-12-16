import { describe, expect, test } from 'bun:test'

import { tryRecipeSchema, type TryRecipe } from 'kehikot-module-protocol'

import { fixesFor } from '../engine/fixes.ts'

const vite = tryRecipeSchema.parse({ version: 1, install: ['bun install --frozen-lockfile'], processes: [{ name: 'app', start: 'bun run dev' }] })
const failure = (key: string, lines: string[]) => ({ key, label: key, exit: 1, lines })

describe('a failed run proposes the fix as a change to the recipe', () => {
  test('a variable .env.example names, missing: set it from there', () => {
    const fixes = fixesFor({
      recipe: vite,
      failure: failure('process:app', ['Error: Missing required environment variable DATABASE_URL']),
      envExample: 'DATABASE_URL=file:./dev.db\nOTHER=x\n',
      install: ['bun install --frozen-lockfile'],
    })
    expect(fixes).toHaveLength(1)
    expect(fixes[0]!.label).toContain('DATABASE_URL')
    expect(fixes[0]!.recipe.processes[0]!.env).toEqual({ DATABASE_URL: 'file:./dev.db' })
  })

  test('KeyError and "is not set" are read too; a variable .env.example does not name is not guessed', () => {
    const one = fixesFor({ recipe: vite, failure: failure('process:app', ["KeyError: 'SECRET_KEY'"]), envExample: 'SECRET_KEY=dev\n', install: [] })
    expect(one[0]!.recipe.processes[0]!.env).toEqual({ SECRET_KEY: 'dev' })
    expect(fixesFor({ recipe: vite, failure: failure('process:app', ['API_TOKEN is not set']), envExample: 'OTHER=1\n', install: [] })).toEqual([])
  })

  test('a server that ignores $PORT is told it', () => {
    const fixes = fixesFor({
      recipe: vite,
      failure: failure('process:app', ['  VITE v7.0.0  ready in 300 ms', '  ➜  Local:   http://localhost:5173/', 'app never answered']),
      envExample: null,
      install: [],
    })
    expect(fixes[0]!.recipe.processes[0]!.start).toBe('bun run dev -- --host 127.0.0.1 --port "$PORT" --strictPort')
    expect(fixes[0]!.label).toContain('port')
  })

  test('a busy port, for a Django server that has no port', () => {
    const django = tryRecipeSchema.parse({ version: 1, processes: [{ name: 'web', start: 'uv run python manage.py runserver' }] })
    const fixes = fixesFor({ recipe: django, failure: failure('process:web', ['Error: That port is already in use.']), envExample: null, install: [] })
    expect(fixes[0]!.recipe.processes[0]!.start).toBe('uv run python manage.py runserver 127.0.0.1:"$PORT"')
  })

  test('nothing installed: install first', () => {
    const bare: TryRecipe = tryRecipeSchema.parse({ version: 1, processes: [{ name: 'app', start: 'npm run dev' }] })
    const fixes = fixesFor({ recipe: bare, failure: failure('process:app', ['sh: vite: command not found']), envExample: null, install: ['npm ci'] })
    expect(fixes[0]!.recipe.install).toEqual(['npm ci'])
  })

  test('a frozen lockfile that is out of date: install without freezing it', () => {
    const fixes = fixesFor({ recipe: vite, failure: failure('install:0:cold', ['error: lockfile had changes, but lockfile is frozen']), envExample: null, install: [] })
    expect(fixes[0]!.recipe.install).toEqual(['bun install'])
  })

  test('pnpm refusing build scripts nobody approved: install without failing on them', () => {
    const pnpm = tryRecipeSchema.parse({ version: 1, install: ['pnpm install --frozen-lockfile'], processes: [{ name: 'app', start: 'pnpm run dev' }] })
    const fixes = fixesFor({ recipe: pnpm, failure: failure('install:0:cold', ['ERR_PNPM_IGNORED_BUILDS  Ignored build scripts: esbuild.', 'Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.']), envExample: null, install: [] })
    expect(fixes[0]!.recipe.install).toEqual(['pnpm install --frozen-lockfile --config.strict-dep-builds=false'])
    expect(fixes[0]!.recipe.processes[0]!.start).toBe('pnpm --config.verify-deps-before-run=false run dev')
  })

  test('nothing it knows: no fix, never a guess', () => {
    expect(fixesFor({ recipe: vite, failure: failure('process:app', ['TypeError: x is undefined']), envExample: null, install: [] })).toEqual([])
    expect(fixesFor({ recipe: vite, failure: null, envExample: null, install: [] })).toEqual([])
  })
})
