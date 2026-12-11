import { describe, expect, test } from 'bun:test'

import { leftSaid, median, progressOf, progressSaid, withSample, type PlannedStep, type Step } from '../engine/progress.ts'
import { Timings, tryDir } from '../server/timings.ts'
import type { System } from '../server/system.ts'

const plan: PlannedStep[] = [
  { key: 'fetch', label: 'Fetching #9' },
  { key: 'checkout:new', label: 'Making the worktree' },
  { key: 'install:0:cold', label: 'Installing: bun install' },
  { key: 'process:web', label: 'Starting web' },
]
const step = (at: number, startedAt: number, endedAt: number | null): Step => ({ ...plan[at]!, startedAt, endedAt })

describe('the guess of what is left', () => {
  test('with a history for every step: the usual time of what is left, less what the running step has had', () => {
    const expected = { fetch: 1_000, 'checkout:new': 1_000, 'install:0:cold': 60_000, 'process:web': 30_000 }
    const p = progressOf([step(0, 0, 1_000), step(1, 1_000, 2_000), step(2, 2_000, null)], plan, expected, 22_000)
    expect(p.leftMs).toBe(40_000 + 30_000)
    expect(p.current).toEqual({ at: 3, label: 'Installing: bun install' })
    expect(p.done).toBe(2)
    expect(p.fraction).toBeCloseTo(22_000 / (22_000 + 70_000), 3)
    expect(progressSaid(p)).toBe('Step 3 of 4: Installing: bun install · about 70 s left')
  })

  test('a step slower than usual counts nothing left of itself, never less', () => {
    const p = progressOf([step(0, 0, null)], plan.slice(0, 1), { fetch: 1_000 }, 5_000)
    expect(p.leftMs).toBe(0)
  })

  test('no history for a step still to come: no guess, the step count', () => {
    const p = progressOf([step(0, 0, 500), step(1, 500, null)], plan, { fetch: 500, 'checkout:new': 400 }, 700)
    expect(p.leftMs).toBeNull()
    expect(p.fraction).toBeCloseTo(1.5 / 4, 3)
    expect(progressSaid(p)).toBe('Step 2 of 4: Making the worktree')
  })

  test('words for the time left', () => {
    expect(leftSaid(null)).toBeNull()
    expect(leftSaid(4_000)).toBe('less than 10 s left')
    expect(leftSaid(42_000)).toBe('about 40 s left')
    expect(leftSaid(200_000)).toBe('about 3 min left')
  })

  test('samples: the latest five; the middle one', () => {
    expect(withSample([1, 2, 3, 4, 5], 6)).toEqual([2, 3, 4, 5, 6])
    expect(median([30, 10, 20])).toBe(20)
    expect(median([10, 20])).toBe(15)
    expect(median([])).toBeNull()
  })
})

describe('the timings store', () => {
  function memory(env: Record<string, string>) {
    const files = new Map<string, string>()
    const system = { env, read: (p: string) => files.get(p) ?? null, write: (p: string, t: string) => void files.set(p, t), folder: () => {} } as unknown as System
    return { system, files }
  }

  test('in KEHIKOT_TRY_DIR when set, else Kehikot/try in the machine directory', () => {
    expect(tryDir({ KEHIKOT_TRY_DIR: '/s/kehikot/try' })).toBe('/s/kehikot/try')
    expect(tryDir({ HOME: '/Users/p' }, 'darwin')).toBe('/Users/p/Library/Application Support/Kehikot/try')
    expect(tryDir({ HOME: '/home/p' }, 'linux')).toBe('/home/p/.local/share/kehikot/try')
  })

  test('keeps each step’s samples and the last plan per repository, and reads them back', () => {
    const { system, files } = memory({ KEHIKOT_TRY_DIR: '/s/try' })
    const timings = new Timings(system)
    timings.took('repo', 'fetch', 1200)
    timings.took('repo', 'fetch', 800)
    timings.planned('repo', plan)
    const again = new Timings(system)
    expect(again.expected('repo')).toEqual({ fetch: 1000 })
    expect(again.plan('repo')).toEqual(plan)
    expect(again.expected('other')).toEqual({})
    expect([...files.keys()]).toEqual(['/s/try/timings.json'])
  })
})
