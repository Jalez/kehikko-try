import { describe, expect, test } from 'bun:test'

import { failureKey, reportOf } from '../engine/report.ts'

const change = { ref: 'gh#91', tracker: 'github' as const, host: 'github.com', repo: 'Jalez/app', number: 91, title: 'Lockfile', url: '', state: 'open' as const }
const failure = { key: 'install:0:cold', label: 'Installing: bun install --frozen-lockfile', exit: 1, lines: ['bun install v1.4.4', 'error: lockfile had changes, but lockfile is frozen'] }
const recipe = { text: '{\n  "version": 1,\n  "processes": [{ "name": "app", "start": "bun run dev" }]\n}\n', from: 'branch' as const }

describe('the report to the kehikko’s agent (Jalez/kehikko#777)', () => {
  test('says the change and commit, the step and exit code, its last lines, the recipe and where it came from, and what to do', () => {
    const text = reportOf({ change, sha: 'a'.repeat(40), why: 'bun install --frozen-lockfile failed (exit 1) in try-gh-91.', failure, recipe }, '/p/app')
    expect(text).toContain('Try it could not start #91 Lockfile at commit aaaaaaaaaaaa in /p/app.')
    expect(text).toContain('Failed step: Installing: bun install --frozen-lockfile (exit 1).')
    expect(text).toContain('  error: lockfile had changes, but lockfile is frozen')
    expect(text).toContain('Recipe in use, from the branch being tried: {"version":1,"processes":[{"name":"app","start":"bun run dev"}]}')
    expect(text).toContain('read_try { project: "/p/app" }')
    expect(text).toContain('Do not start the try yourself')
  })

  test('fits a message body, keeping what failed whole and cutting the oldest lines first', () => {
    const lines = Array.from({ length: 200 }, (_, at) => `line ${at} ${'x'.repeat(60)}`)
    const text = reportOf({ change, sha: 'b'.repeat(40), why: null, failure: { ...failure, lines }, recipe }, '/p/app', 2000)
    expect(text.length).toBeLessThanOrEqual(2000)
    expect(text).toContain('Failed step: Installing')
    expect(text).toContain('line 199')
    expect(text).not.toContain('line 0 ')
  })

  test('a failure before any step says why; no recipe yet says so', () => {
    const text = reportOf({ change, sha: null, why: 'Jalez/app is not a clone here.', failure: null, recipe: null }, '/p')
    expect(text).toContain('It failed before any step: Jalez/app is not a clone here.')
    expect(text).toContain('No recipe was read yet.')
  })

  test('one failure, one key: the change, the commit, the step and when', () => {
    const a = failureKey({ change, sha: 'a', since: 1 }, failure)
    expect(failureKey({ change, sha: 'a', since: 1 }, failure)).toBe(a)
    expect(failureKey({ change, sha: 'a', since: 2 }, failure)).not.toBe(a)
  })
})
