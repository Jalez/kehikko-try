import { describe, expect, test } from 'bun:test'

import { IDLE, WARM_MOST, changeSaid, lineSaid, stateSaid, warmAfter } from '../engine/state.ts'

const change = { ref: 'gh#9', tracker: 'github' as const, host: 'github.com', repo: 'a/b', number: 9, title: 'Fix it', url: '', state: 'open' as const }

describe('kept warm', () => {
  test('two, newest first; the oldest falls off', () => {
    expect(WARM_MOST).toBe(2)
    expect(warmAfter([], 'try-gh-1')).toEqual({ list: ['try-gh-1'], dropped: [] })
    expect(warmAfter(['try-gh-1'], 'try-gh-2')).toEqual({ list: ['try-gh-2', 'try-gh-1'], dropped: [] })
    expect(warmAfter(['try-gh-2', 'try-gh-1'], 'try-gh-3')).toEqual({ list: ['try-gh-3', 'try-gh-2'], dropped: ['try-gh-1'] })
    expect(warmAfter(['try-gh-2', 'try-gh-1'], 'try-gh-1')).toEqual({ list: ['try-gh-1', 'try-gh-2'], dropped: [] })
  })
})

describe('what is said', () => {
  test('busy phases with seconds in the body, none in the header', () => {
    const installing = { ...IDLE, change, phase: 'installing' as const, since: 1_000 }
    expect(stateSaid(installing, 41_000)).toBe('Installing… 40 s')
    expect(stateSaid(installing, null)).toBe('Installing…')
  })

  test('running says its views, and new commits when the head moved', () => {
    const running = { ...IDLE, change, phase: 'running' as const, views: [{ name: 'A', url: 'http://127.0.0.1:1/' }, { name: 'B', url: 'http://127.0.0.1:2/' }, { name: 'C', url: 'http://127.0.0.1:3/' }] }
    expect(stateSaid(running, 0)).toBe('Running on 3 views')
    expect(stateSaid({ ...running, views: running.views.slice(0, 1) }, 0)).toBe('Running on 1 view')
    expect(stateSaid({ ...running, moved: true }, 0)).toBe('New commits')
    expect(lineSaid({ ...running, moved: true })).toContain('Refresh')
  })

  test('idle says nothing beside Try, and how to start in the body', () => {
    expect(stateSaid(IDLE, 0)).toBeNull()
    expect(lineSaid(IDLE)).toContain('press Try')
  })

  test('a change on each tracker', () => {
    expect(changeSaid(change)).toBe('#9 Fix it')
    expect(changeSaid({ ...change, tracker: 'gitlab' })).toBe('!9 Fix it')
  })

  test('no markup in anything said', () => {
    for (const phase of ['idle', 'fetching', 'checking-out', 'installing', 'starting', 'running', 'stopped', 'failed', 'needs-recipe'] as const) {
      expect(lineSaid({ ...IDLE, change, phase })).not.toMatch(/[<>]/)
    }
  })
})
