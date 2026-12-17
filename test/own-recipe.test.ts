import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { viewsConcerned } from '../engine/concerned.ts'
import { TRY_RECIPE_FILE, readRecipe } from '../engine/recipe.ts'

const text = readFileSync(join(import.meta.dir, '..', TRY_RECIPE_FILE), 'utf8')

describe('Try it’s own recipe', () => {
  test('reads, inside Kehikot, with the page alone as a second view', () => {
    const read = readRecipe(text)
    expect(read?.ok).toBe(true)
    if (!read?.ok) return
    expect(read.recipe.within).toEqual({ repo: 'Jalez/kehikko', ref: 'main' })
    expect(read.recipe.views.map((view) => [view.name, view.process, view.path])).toEqual([
      ['In Kehikot', 'within.web', '/'],
      ['Page alone', 'module', '/app'],
    ])
  })

  test('a change to the page opens both views; a change to the server only, Kehikot', () => {
    const read = readRecipe(text)
    if (!read?.ok) throw new Error('the recipe does not read')
    expect(viewsConcerned(read.recipe.views, ['src/app.tsx']).open.map((one) => one.at)).toEqual([0, 1])
    expect(viewsConcerned(read.recipe.views, ['engine/about.ts']).open.map((one) => one.at)).toEqual([0, 1])
    expect(viewsConcerned(read.recipe.views, ['server/tries.ts']).open.map((one) => one.at)).toEqual([0])
  })
})
