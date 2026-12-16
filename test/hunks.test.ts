import { describe, expect, test } from 'bun:test'

import { readHunks } from '../server/hunks.ts'
import type { Ran, System } from '../server/system.ts'

const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const DIFF = ['diff --git a/src/app.ts b/src/app.ts', '--- a/src/app.ts', '+++ b/src/app.ts', '@@ -10,3 +12,5 @@', ''].join('\n')
const change = { tracker: 'github' as const, host: 'github.com', repo: 'Jalez/app', number: 7, headSha: HEAD, baseBranch: 'main' }

function fake(options: { warm?: boolean; at?: string; baseKnown?: boolean } = {}) {
  const ran: string[][] = []
  const system = {
    exists: (path: string) => (options.warm ?? true) && path === '/p/app-worktrees.noindex/try-gh-7/.git',
    async run(argv: readonly string[]): Promise<Ran> {
      ran.push([...argv])
      const yes = (out = ''): Ran => ({ code: 0, out, err: '' })
      const args = argv.slice(1).join(' ')
      if (args === 'rev-parse --show-toplevel') return yes('/p/app\n')
      if (args === 'remote -v') return yes('origin\tgit@github.com:Jalez/app.git (fetch)\n')
      if (args === 'rev-parse HEAD') return yes(`${options.at ?? HEAD}\n`)
      if (args === 'rev-parse --verify --quiet refs/remotes/origin/main^{commit}') return options.baseKnown === false ? { code: 1, out: '', err: '' } : yes(`${BASE}\n`)
      if (args.startsWith('merge-base')) return yes(`${BASE}\n`)
      if (args.startsWith('diff')) return yes(DIFF)
      return { code: 1, out: '', err: 'unexpected' }
    },
  } as unknown as System
  return { system, ran }
}

describe('the hunks of a change, from Try it\'s warm worktree', () => {
  test('read with git diff --unified=0 against the merge base, when the worktree is at the change\'s head', async () => {
    const { system, ran } = fake()
    expect(await readHunks(system, '/p/app', change)).toEqual({ hunks: { 'src/app.ts': [{ oldStart: 10, oldLines: 3, newStart: 12, newLines: 5 }] } })
    const diff = ran.find((argv) => argv[1] === 'diff')!
    expect(diff).toContain('--unified=0')
    expect(diff).toContain(`${BASE}..${HEAD}`)
    expect(ran.every((argv) => argv[0] === 'git' && !['fetch', 'checkout', 'worktree', 'install'].includes(argv[1]!))).toBe(true)
  })

  test('no worktree warm for it: nothing is read, and nothing is fetched or made', async () => {
    const { system, ran } = fake({ warm: false })
    expect(await readHunks(system, '/p/app', change)).toEqual({ hunks: null })
    expect(ran.some((argv) => argv[1] === 'diff' || argv[1] === 'fetch')).toBe(false)
  })

  test('the worktree is at another commit: nothing is read', async () => {
    const { system, ran } = fake({ at: 'c'.repeat(40) })
    expect(await readHunks(system, '/p/app', change)).toEqual({ hunks: null })
    expect(ran.some((argv) => argv[1] === 'diff')).toBe(false)
  })

  test('the head or the base is not known, or the base branch is not here: nothing is read', async () => {
    expect(await readHunks(fake().system, '/p/app', { ...change, headSha: undefined })).toEqual({ hunks: null })
    expect(await readHunks(fake().system, '/p/app', { ...change, baseBranch: undefined })).toEqual({ hunks: null })
    expect(await readHunks(fake({ baseKnown: false }).system, '/p/app', change)).toEqual({ hunks: null })
  })
})
