import { describe, expect, test } from 'bun:test'

import { tryRecipeSchema } from 'kehikot-module-protocol'

import { draftRecipe, envOf, planOf, readRecipe, recipeText, viewsAt } from '../engine/recipe.ts'

const host = tryRecipeSchema.parse({
  version: 1,
  install: ['bun install --frozen-lockfile'],
  processes: [
    { name: 'api', start: 'bun run server/server.ts' },
    { name: 'web', start: 'bunx vite --port "$PORT"', env: { HOST_PORT: '{port:api}' } },
  ],
  views: [{ name: 'App', process: 'web' }],
})
const module = tryRecipeSchema.parse({
  version: 1,
  install: ['bun install --frozen-lockfile'],
  within: { repo: 'Jalez/kehikko' },
  processes: [{ name: 'module', start: 'bunx vite --port "$PORT"', env: { KEHIKOT_ORIGINS: '{origin:within.web}' } }],
  views: [
    { name: 'In Kehikot', process: 'within.web' },
    { name: 'Page alone', process: 'module', path: '/app' },
  ],
  data: ['MY_DATA'],
})

describe('reading a recipe', () => {
  test('none, good, bad JSON, wrong version, wrong shape', () => {
    expect(readRecipe(null)).toBeNull()
    expect(readRecipe(recipeText(host))).toEqual({ ok: true, recipe: host })
    expect(readRecipe('{')).toEqual({ ok: false, why: '.kehikot/try/recipe.json is not JSON.' })
    expect((readRecipe('{"version":2}') as { why: string }).why).toContain('version 2')
    expect((readRecipe('{"version":1,"processes":[]}') as { why: string }).why).toContain('processes')
  })
})

describe('a draft from what the repository says', () => {
  test('a Vite dev script is told its port, and installed with the lockfile’s manager', () => {
    const draft = draftRecipe({ packageJson: JSON.stringify({ scripts: { dev: 'vite', build: 'vite build' } }), lockfiles: ['bun.lock'] })!
    expect(draft.recipe.install).toEqual(['bun install --frozen-lockfile'])
    expect(draft.recipe.processes[0]!.start).toBe('bun run dev -- --host 127.0.0.1 --port "$PORT" --strictPort')
    expect(draft.from).toContain('"dev"')
  })

  test('start when there is no dev; npm without a lockfile', () => {
    const draft = draftRecipe({ packageJson: JSON.stringify({ scripts: { start: 'node server.js' } }) })!
    expect(draft.recipe.processes[0]!.start).toBe('npm run start')
    expect(draft.recipe.install).toEqual(['npm install'])
  })

  test('a Procfile, web first', () => {
    const draft = draftRecipe({ procfile: 'worker: node worker.js\nweb: node web.js\n' })!
    expect(draft.recipe.processes.map((one) => one.name)).toEqual(['web', 'worker'])
  })

  test('a guess, said so; the README’s other root scripts become processes; compose, turbo and run lines become notes', () => {
    const draft = draftRecipe({
      packageJson: JSON.stringify({ scripts: { dev: 'turbo dev', dashboard: 'bun run apps/dashboard/server.ts', build: 'turbo build' } }),
      lockfiles: ['bun.lock'],
      readme: '## Run it\n\n```sh\nbun install\nbun run dev\nbun run dashboard\ndocker compose up -d db\n```\n',
      turbo: JSON.stringify({ tasks: { dev: { persistent: true, cache: false } } }),
      compose: 'services:\n  db:\n    image: postgres\n  redis:\n    image: redis\nvolumes:\n  data:\n',
    })!
    expect(draft.guess).toBe(true)
    expect(draft.from).toStartWith('A guess from')
    expect(draft.recipe.processes.map((one) => one.name)).toEqual(['app', 'dashboard'])
    expect(draft.notes.some((note) => note.includes('db, redis'))).toBe(true)
    expect(draft.notes.some((note) => note.includes('turbo dev'))).toBe(true)
    expect(draft.notes).toContain('The README or CONTRIBUTING runs: docker compose up -d db')
  })

  test('nothing to say: no draft', () => {
    expect(draftRecipe({})).toBeNull()
    expect(draftRecipe({ packageJson: JSON.stringify({ scripts: { build: 'tsc' } }) })).toBeNull()
    expect(draftRecipe({ packageJson: 'not json' })).toBeNull()
  })
})

describe('planning a run', () => {
  test('the app it is seen inside starts first, under within.', () => {
    expect(planOf(module, host).map((one) => one.name)).toEqual(['within.api', 'within.web', 'module'])
    expect(planOf(host, null).map((one) => one.name)).toEqual(['api', 'web'])
  })

  test('a within process reads its own recipe’s names', () => {
    const [, web] = planOf(module, host)
    expect(envOf(web!, host, { ports: { 'within.api': 5281 }, scratch: '/s', root: '/r' })).toEqual({ HOST_PORT: '5281' })
  })

  test('the app’s own data folders go under the scratch', () => {
    const own = planOf(module, host)[2]!
    expect(envOf(own, module, { ports: { 'within.api': 1, 'within.web': 5282 }, scratch: '/s', root: '/r' })).toEqual({
      MY_DATA: '/s/data/my_data',
      KEHIKOT_ORIGINS: 'http://127.0.0.1:5282',
    })
  })

  test('views at their ports; the host’s when the module lists none', () => {
    expect(viewsAt(module, host, { 'within.web': 5282, module: 5283 })).toEqual([
      { name: 'In Kehikot', url: 'http://127.0.0.1:5282/' },
      { name: 'Page alone', url: 'http://127.0.0.1:5283/app' },
    ])
    const bare = tryRecipeSchema.parse({ ...module, views: [] })
    expect(viewsAt(bare, host, { 'within.web': 5282 })).toEqual([{ name: 'App', url: 'http://127.0.0.1:5282/' }])
    expect(viewsAt(host, null, { web: 5300 })).toEqual([{ name: 'App', url: 'http://127.0.0.1:5300/' }])
  })

  test('viewsAt keeps the files a view concerns (protocol 2.189.0)', () => {
    const named = tryRecipeSchema.parse({ ...host, views: [{ name: 'App', process: 'web' }, { name: 'Inbox', process: 'web', path: '/?inbox', paths: ['server/inbox/**'] }] })
    expect(viewsAt(named, null, { web: 5300 })).toEqual([
      { name: 'App', url: 'http://127.0.0.1:5300/' },
      { name: 'Inbox', url: 'http://127.0.0.1:5300/?inbox', paths: ['server/inbox/**'] },
    ])
  })
})
