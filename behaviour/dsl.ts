import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from 'bun:test'

/**
 * The words the behaviour suite is written in: a feature, its scenarios and their `Given / When / Then` steps, as the
 * host's suite has them. A scenario is DATA — a name, the use cases it covers and a list of steps, each a sentence in
 * the person's words with the code that makes it true or checks it — so the same declaration is both the test and its
 * Gherkin in `behaviour/features/` (`bun run behaviour:doc` writes it; every other run fails when it differs).
 *
 * Under `bun test` each scenario (each example of an outline) is one test in a world of its own, its steps in order;
 * a failure says which step failed, in its words. No retries.
 */

export type Keyword = 'Given' | 'When' | 'Then' | 'And' | 'But'

export interface Step<W> {
  keyword: Keyword
  text: string
  run: (world: W, example: Example) => unknown | Promise<unknown>
}

const step =
  (keyword: Keyword) =>
  <W>(text: string, run: (world: W, example: Example) => unknown | Promise<unknown>): Step<W> => ({ keyword, text, run })
export const given = step('Given')
export const when = step('When')
export const then = step('Then')
export const and = step('And')

/** One row of an outline: the words put in for `<name>` in a step, and anything else its steps need. */
export type Example = Readonly<Record<string, string>>

export interface Scenario<W> {
  name: string
  covers: readonly string[]
  steps: readonly Step<W>[]
  /** An outline's rows; absent: a plain scenario. */
  examples?: readonly Example[]
}

export interface World {
  end(): Promise<void>
}

export interface Feature<W extends World> {
  title: string
  about: readonly string[]
  /** The file under `behaviour/features/` it is written to, without `.feature`. */
  file: string
  world: () => Promise<W>
  scenarios: readonly Scenario<W>[]
}

export function scenario<W>(name: string, meta: { covers: readonly string[]; examples?: readonly Example[] }, steps: readonly Step<W>[]): Scenario<W> {
  return { name, covers: meta.covers, steps, ...(meta.examples ? { examples: meta.examples } : {}) }
}

const filled = (text: string, example: Example): string => text.replace(/<([a-z][a-z0-9 ]*)>/gi, (whole, name: string) => example[name] ?? whole)

/** Every feature declared, for the document. */
export const declared: Feature<World>[] = []

const SCENARIO_MS = 60_000

export function feature<W extends World>(made: Feature<W>): void {
  declared.push(made as unknown as Feature<World>)
  /* Its Gherkin, beside it: `bun run behaviour:doc` (BEHAVIOUR_COLLECT=1) writes it and runs nothing else; every other
     run fails when the file is not what the scenarios say. */
  const write = process.env.BEHAVIOUR_COLLECT === '1'
  test(`${made.title}: its Gherkin is up to date`, () => {
    const file = join(import.meta.dir, 'features', `${made.file}.feature`)
    const text = gherkin(made as unknown as Feature<World>)
    if (write) return void writeFileSync(file, text)
    let was = ''
    try {
      was = readFileSync(file, 'utf8')
    } catch {}
    expect(was, `${file} is not what its scenarios say: run bun run behaviour:doc`).toBe(text)
  })
  if (write) return
  describe(made.title, () => {
    for (const one of made.scenarios) {
      for (const example of one.examples ?? [{}]) {
        const name = one.examples ? `${one.name} (${Object.values(example)[0]})` : one.name
        test(name, () => play(made.world, one.steps, example), SCENARIO_MS)
      }
    }
  })
}

async function play<W extends World>(make: () => Promise<W>, steps: readonly Step<W>[], example: Example): Promise<void> {
  const world = await make()
  try {
    for (const one of steps) {
      try {
        await one.run(world, example)
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error)
        throw new Error(`${one.keyword} ${filled(one.text, example)}\n    ${why.split('\n').join('\n    ')}`)
      }
    }
  } finally {
    await world.end()
  }
}

/** A feature as Gherkin. */
export function gherkin(made: Feature<World>): string {
  const lines = [`# Written by \`bun run behaviour:doc\` from behaviour/${made.file}.behaviour.test.tsx. Do not edit: change a scenario and write it again.`, '', `Feature: ${made.title}`]
  for (const line of made.about) lines.push(`  ${line}`)
  for (const one of made.scenarios) {
    lines.push('', `  ${one.covers.map((id) => `@${id}`).join(' ')}`, `  Scenario${one.examples ? ' Outline' : ''}: ${one.name}`)
    for (const s of one.steps) lines.push(`    ${s.keyword} ${s.text}`)
    if (one.examples && one.examples.length > 0) {
      const names = Object.keys(one.examples[0]!)
      const widths = names.map((name) => Math.max(name.length, ...one.examples!.map((row) => (row[name] ?? '').length)))
      const row = (cells: string[]) => `      | ${cells.map((cell, at) => cell.padEnd(widths[at]!)).join(' | ')} |`
      lines.push('', '    Examples:', row(names), ...one.examples.map((example) => row(names.map((name) => example[name] ?? ''))))
    }
  }
  return `${lines.join('\n')}\n`
}
