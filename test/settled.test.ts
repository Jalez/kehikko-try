import { afterEach, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { lineSaid } from '../engine/state.ts'
import type { Child } from '../server/system.ts'
import { change, cleared, computer, git, tried } from './computer.ts'

/**
 * A tried change the tracker says is merged or closed: its worktree, scratch and ref go, and only what Try it made and
 * recorded. Against a real git, in scratch repositories only.
 */

afterEach(cleared)

type Here = ReturnType<typeof computer>
type State = 'open' | 'closed' | 'merged'

const row = (number: number, state: State, more: Record<string, unknown> = {}) => ({
  ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo: 'Jalez/app', number, kind: 'change', state, title: `Change ${number}`, url: '', readAt: '2026-12-17T00:00:00Z', ...more,
})
const source = (more: Record<string, unknown> = {}) => ({ tracker: 'github', host: 'github.com', repo: 'Jalez/app', at: '2026-12-17T00:00:00Z', error: null, ...more })

/** What the host's reading says from now on. */
const says = (here: Here, rows: unknown[], sources: unknown[] = [source()]) => void (here.tracker.answer = async () => ({ at: '2026-12-17T00:00:00Z', rows, sources }))

/** The host's tracker reading moved, and all that follows from it is done. */
async function reread(here: Here) {
  await here.tries.reread(here.top)
  await here.tries.settled()
}

const scratch = (here: Here, n: number) => {
  const base = join(here.root, 'scratch')
  return readdirSync(base).map((one) => join(base, one, `try-gh-${n}`)).find((one) => existsSync(one)) ?? null
}
const refOf = (here: Here, n: number) => git(here.top, 'for-each-ref', '--format=%(objectname)', `refs/kehikot-try/gh-${n}`)

/** Nothing of change `n` was taken away. */
function untouched(here: Here, n: number) {
  expect(existsSync(join(here.tree(n), 'lock'))).toBe(true)
  expect(scratch(here, n)).not.toBeNull()
  expect(refOf(here, n)).not.toBe('')
}
function removed(here: Here, n: number) {
  expect(existsSync(here.tree(n))).toBe(false)
  expect(git(here.top, 'worktree', 'list')).not.toContain(`try-gh-${n}`)
  expect(scratch(here, n)).toBeNull()
  expect(refOf(here, n)).toBe('')
}

describe('a tried change that is merged or closed', () => {
  test.each([['merged'], ['closed']] as const)('%s: its worktree, its scratch and its ref go; another one’s stay; the page says it in one line', async (state) => {
    const here = computer()
    await tried(here, 7, 8)
    says(here, [row(7, 'open'), row(8, state)])
    await reread(here)
    removed(here, 8)
    untouched(here, 7)
    const now = here.tries.state(here.key)
    expect(lineSaid(now)).toBe(`#8 Change 8 was ${state}, so its worktree was removed. Try makes it again.`)
    expect(now.warm).toEqual(['try-gh-7'])
    expect(here.said).toEqual([`#8 Change 8 was ${state}, so its worktree was removed. Try makes it again.`])
  })

  test('asks the tracker of every warm change Try made, picked or not, and of nothing else', async () => {
    const here = computer()
    await tried(here, 7, 8)
    const asked: string[][] = []
    here.tracker.answer = async (refs) => (asked.push([...refs].sort()), null)
    await reread(here)
    expect(asked).toEqual([['gh#7', 'gh#8']])
  })

  test('nothing was tried here: the tracker is not asked', async () => {
    const here = computer()
    let asked = 0
    here.tracker.answer = async () => (asked++, null)
    await reread(here)
    expect(asked).toBe(0)
  })

  test('tried again when it is reopened: made again, and the line is gone', async () => {
    const here = computer()
    await tried(here, 7)
    says(here, [row(7, 'closed')])
    await reread(here)
    removed(here, 7)
    await here.tries.try(here.top, 'main', change(7))
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', gone: {} })
    untouched(here, 7)
  })

  test('its head moved by a pick, and by Refresh, after a force push: still Try’s own, so removed', async () => {
    const here = computer()
    await tried(here, 7)
    const second = here.push(7, 'second')
    here.tries.pick(here.top, 'main', change(7, second))
    await here.tries.picked()
    expect(here.head(7)).toBe(second)
    here.push(7, 'third')
    await here.tries.try(here.top, 'main', change(7, undefined, '2026-12-17T02:00:00Z'))
    here.tries.stop(here.key)
    /* And the ref moves on without the worktree. */
    git(here.top, 'fetch', '-q', 'origin', `+${here.push(7, 'fourth')}:refs/kehikot-try/gh-7`)
    says(here, [row(7, 'merged')])
    await reread(here)
    removed(here, 7)
  })

  test('no git hook of the person runs for it', async () => {
    const here = computer()
    await tried(here, 7)
    mkdirSync(join(here.top, '.git/hooks'), { recursive: true })
    writeFileSync(join(here.top, '.git/hooks/reference-transaction'), `#!/bin/sh\necho ran >> '${here.root}/hooks'\n`, { mode: 0o755 })
    says(here, [row(7, 'merged')])
    await reread(here)
    removed(here, 7)
    expect(existsSync(`${here.root}/hooks`)).toBe(false)
  })
})

describe('anything but a definite merged or closed keeps it', () => {
  test.each([
    ['the host answers nothing', null],
    ['the change is still open', { rows: [row(7, 'open')], sources: [source()] }],
    ['the change is not in the answer', { rows: [], sources: [source()], missing: [{ ref: 'gh#7', reason: 'not-found' }] }],
    ['the repository was renamed', { rows: [row(7, 'merged', { repo: 'Jalez/renamed' })], sources: [source()] }],
    ['the same number on another tracker host', { rows: [row(7, 'merged', { host: 'example.org' })], sources: [source()] }],
    ['it is an issue of that number', { rows: [row(7, 'closed', { kind: 'issue' })], sources: [source()] }],
    ['the tracker could not be read this time', { rows: [row(7, 'closed')], sources: [source({ error: 'HTTP 502' })] }],
  ])('%s', async (_what, answer) => {
    const here = computer()
    await tried(here, 7)
    here.tracker.answer = async () => answer
    await reread(here)
    untouched(here, 7)
    expect(here.said).toEqual([])
    expect(here.tries.state(here.key).gone).toEqual({})
  })

  test('asking the host throws', async () => {
    const here = computer()
    await tried(here, 7)
    here.tracker.answer = async () => {
      throw new Error('offline')
    }
    await reread(here)
    untouched(here, 7)
  })
})

describe('what the person did there is kept, and said in one line', () => {
  const FILES = 'files there were changed or added'
  const COMMITS = 'it has commits that are not the change’s'
  test.each<[string, string, (dir: string, here: Here) => void]>([
    ['a changed file', FILES, (dir) => writeFileSync(join(dir, 'lock'), 'mine\n')],
    ['a new file', FILES, (dir) => writeFileSync(join(dir, 'mine.txt'), 'mine\n')],
    ['a new file, where git is told not to show those', FILES, (dir, here) => {
      writeFileSync(join(dir, 'mine.txt'), 'mine\n')
      git(here.top, 'config', 'status.showUntrackedFiles', 'no')
    }],
    ['a changed file git is told to overlook', FILES, (dir) => {
      git(dir, 'update-index', '--skip-worktree', 'lock')
      writeFileSync(join(dir, 'lock'), 'mine\n')
    }],
    ['a commit', COMMITS, (dir) => void git(dir, 'commit', '-q', '--allow-empty', '-m', 'mine')],
    ['a commit they moved off again', COMMITS, (dir) => {
      const at = git(dir, 'rev-parse', 'HEAD')
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'mine')
      git(dir, 'checkout', '-q', '--detach', at)
    }],
    ['a commit git keeps no log of', COMMITS, (dir) => {
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'mine')
      git(dir, 'reflog', 'expire', '--expire=all', 'HEAD')
    }],
    ['a branch checked out there', 'a branch is checked out there', (dir) => void git(dir, 'checkout', '-q', '-b', 'mine')],
    ['a worktree they locked', 'it is locked', (dir, here) => void git(here.top, 'worktree', 'lock', dir)],
  ])('%s', async (_what, why, touch) => {
    const here = computer()
    await tried(here, 7)
    touch(here.tree(7), here)
    says(here, [row(7, 'merged')])
    await reread(here)
    untouched(here, 7)
    const line = `#7 Change 7 was merged. Its worktree is kept: ${why}.`
    expect(lineSaid(here.tries.state(here.key))).toBe(line)
    /* Said once, however often the tracker is read. */
    await reread(here)
    expect(here.said).toEqual([line])
  })

  test('git refuses the removal: nothing is forced, and scratch and ref stay', async () => {
    const here = computer()
    await tried(here, 7)
    const real = here.system.run
    here.system.run = async (argv, options) => {
      /* A file the person saves between the look and the removal. */
      if (argv.includes('remove')) writeFileSync(join(here.tree(7), 'late.txt'), 'mine\n')
      return real(argv, options)
    }
    says(here, [row(7, 'merged')])
    await reread(here)
    untouched(here, 7)
    expect(readFileSync(join(here.tree(7), 'late.txt'), 'utf8')).toBe('mine\n')
    expect(here.ran.some((argv) => argv.includes('remove') && (argv.includes('--force') || argv.includes('-f')))).toBe(false)
    expect(here.said).toHaveLength(1)
    expect(here.said[0]).toStartWith('#7 Change 7 was merged. Its worktree is kept: git did not remove it')
  })
})

describe('only what Try made and recorded', () => {
  /** The person's own worktree at the path Try would use. */
  const own = (here: Here, n: number) => {
    here.push(n, `own-${n}`)
    git(here.top, 'fetch', '-q', 'origin', `+refs/pull/${n}/head:refs/kehikot-try/gh-${n}`)
    git(here.top, 'worktree', 'add', '-q', '--detach', here.tree(n), `refs/kehikot-try/gh-${n}`)
  }

  test('a worktree of that name and place the person made: never asked about, never removed, even once Try has run in it', async () => {
    const here = computer()
    await tried(here, 8)
    own(here, 7)
    says(here, [row(7, 'merged')])
    await reread(here)
    expect(existsSync(here.tree(7))).toBe(true)
    await here.tries.try(here.top, 'main', change(7))
    here.tries.stop(here.key)
    await reread(here)
    untouched(here, 7)
  })

  test('Try’s was removed by hand and the person made their own in its place: kept', async () => {
    const here = computer()
    await tried(here, 7)
    git(here.top, 'worktree', 'remove', here.tree(7))
    own(here, 7)
    says(here, [row(7, 'merged')])
    await reread(here)
    expect(existsSync(here.tree(7))).toBe(true)
  })

  test('another repository’s worktree in its place, while git still lists Try’s there, with Try’s record copied into it: not Try’s', async () => {
    const here = computer()
    await tried(here, 7)
    const record = readFileSync(join(here.top, '.git/worktrees/try-gh-7/kehikot-try.json'), 'utf8')
    rmSync(here.tree(7), { recursive: true })
    const other = join(here.root, 'other')
    git(here.root, 'clone', '-q', join(here.root, 'bare.git'), other)
    git(other, 'worktree', 'add', '-q', '--detach', here.tree(7))
    writeFileSync(join(other, '.git/worktrees/try-gh-7/kehikot-try.json'), record)
    says(here, [row(7, 'merged')])
    await reread(here)
    untouched(here, 7)
    expect(here.said).toEqual([])
  })

  test('Try’s was moved elsewhere and a plain copy put in its place: not Try’s', async () => {
    const here = computer()
    await tried(here, 7)
    const elsewhere = join(here.root, 'elsewhere')
    git(here.top, 'worktree', 'move', here.tree(7), elsewhere)
    cpSync(elsewhere, here.tree(7), { recursive: true })
    says(here, [row(7, 'merged')])
    await reread(here)
    untouched(here, 7)
    expect(existsSync(join(elsewhere, 'lock'))).toBe(true)
    expect(here.said).toEqual([])
  })

  test('Try’s was moved beside another checkout of the repository: not where Try put it, so kept', async () => {
    const here = computer()
    await tried(here, 7)
    const second = join(here.root, 'second')
    git(here.top, 'worktree', 'add', '-q', '--detach', second)
    mkdirSync(`${second}-worktrees.noindex`)
    const there = join(`${second}-worktrees.noindex`, 'try-gh-7')
    git(here.top, 'worktree', 'move', here.tree(7), there)
    says(here, [row(7, 'merged')])
    here.tries.reread(second)
    await here.tries.settled()
    expect(existsSync(join(there, 'lock'))).toBe(true)
  })

  test('a worktree moved elsewhere, with a link left in its place: neither is touched', async () => {
    const here = computer()
    await tried(here, 7)
    const elsewhere = join(here.root, 'elsewhere')
    git(here.top, 'worktree', 'move', here.tree(7), elsewhere)
    symlinkSync(elsewhere, here.tree(7))
    says(here, [row(7, 'merged')])
    await reread(here)
    expect(existsSync(join(elsewhere, 'lock'))).toBe(true)
    expect(refOf(here, 7)).not.toBe('')
  })

  test('the folder of tries is itself a link to another place: kept', async () => {
    const here = computer()
    await tried(here, 7)
    const shelf = `${here.top}-worktrees.noindex`
    renameSync(shelf, join(here.root, 'disk'))
    symlinkSync(join(here.root, 'disk'), shelf)
    says(here, [row(7, 'merged')])
    await reread(here)
    expect(existsSync(join(here.root, 'disk/try-gh-7/lock'))).toBe(true)
  })

  test('links inside the worktree and the scratch go; what they lead to stays', async () => {
    const here = computer()
    await tried(here, 7)
    const mine = join(here.root, 'mine')
    mkdirSync(mine)
    writeFileSync(join(mine, 'keep.txt'), 'mine\n')
    symlinkSync(mine, join(here.tree(7), 'node_modules/linked'))
    symlinkSync(mine, join(scratch(here, 7)!, 'linked'))
    says(here, [row(7, 'merged')])
    await reread(here)
    removed(here, 7)
    expect(readFileSync(join(mine, 'keep.txt'), 'utf8')).toBe('mine\n')
  })

  test('a scratch folder that is a link out of Try’s own: left, with what it leads to', async () => {
    const here = computer()
    await tried(here, 7)
    const at = scratch(here, 7)!
    const mine = join(here.root, 'mine')
    renameSync(at, mine)
    symlinkSync(mine, at)
    says(here, [row(7, 'merged')])
    await reread(here)
    expect(existsSync(here.tree(7))).toBe(false)
    expect(existsSync(at)).toBe(true)
    expect(existsSync(join(mine, 'installed'))).toBe(true)
  })

  test('its ref made into a name for a branch: the branch stays', async () => {
    const here = computer()
    await tried(here, 7)
    git(here.top, 'branch', 'mine', 'refs/kehikot-try/gh-7')
    git(here.top, 'symbolic-ref', 'refs/kehikot-try/gh-7', 'refs/heads/mine')
    says(here, [row(7, 'merged')])
    await reread(here)
    expect(git(here.top, 'rev-parse', '--verify', 'refs/heads/mine')).not.toBe('')
  })
})

describe('never while something uses it', () => {
  test('a run: not stopped; removed once the person stops it, with no other reading', async () => {
    const here = computer()
    here.push(7, 'first')
    await here.tries.try(here.top, 'main', change(7))
    says(here, [row(7, 'merged')])
    await reread(here)
    expect(here.tries.state(here.key).phase).toBe('running')
    untouched(here, 7)
    here.tries.stop(here.key)
    await here.tries.settled()
    removed(here, 7)
  })

  test('a run on another kehikko', async () => {
    const here = computer()
    await tried(here, 7)
    await here.tries.try(here.top, 'other', change(7))
    says(here, [row(7, 'merged')])
    await reread(here)
    untouched(here, 7)
  })

  test('a process that has not ended yet after Stop', async () => {
    const here = computer()
    here.push(7, 'first')
    let end: () => void = () => {}
    const start = here.system.start
    here.system.start = (line, options): Child => ({ ...start(line, options), exited: new Promise((done) => (end = () => done(null))), stop: () => {} })
    await here.tries.try(here.top, 'main', change(7))
    here.tries.stop(here.key)
    says(here, [row(7, 'merged')])
    await reread(here)
    untouched(here, 7)
    end()
    await Bun.sleep(1)
    await here.tries.settled()
    removed(here, 7)
  })

  test('an install still going after Stop', async () => {
    const here = computer()
    await tried(here, 7)
    here.push(7, 'second')
    const install = here.hold((line) => line.includes('cp lock'))
    const going = here.tries.try(here.top, 'main', change(7))
    await install.reached
    here.tries.stop(here.key)
    says(here, [row(7, 'merged')])
    await reread(here)
    untouched(here, 7)
    install.open()
    await going
    await here.tries.settled()
    removed(here, 7)
  })

  test('a fetch ahead of a Try: it ends first, and no two git operations overlap', async () => {
    const here = computer()
    await tried(here, 7)
    const fetching = here.hold((line) => line.includes(' fetch '))
    here.tries.pick(here.top, 'main', change(7, here.push(7, 'second')))
    await fetching.reached
    says(here, [row(7, 'merged')])
    await here.tries.reread(here.top)
    await Bun.sleep(30)
    untouched(here, 7)
    fetching.open()
    await here.tries.picked()
    await here.tries.settled()
    expect(existsSync(here.tree(7))).toBe(false)
    expect(here.overlapped()).toBe(false)
  })

  test('a Try pressed while it is being looked at: the Try has it', async () => {
    const here = computer()
    await tried(here, 7)
    says(here, [row(7, 'merged')])
    const looking = here.hold((line) => line.includes(' status '))
    await here.tries.reread(here.top)
    await looking.reached
    const going = here.tries.try(here.top, 'main', change(7))
    looking.open()
    await going
    await here.tries.settled()
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', why: null })
    expect(here.gitRan('remove')).toBe(0)
    untouched(here, 7)
  })

  test('a Try pressed while it is being removed: waits for it, and makes it again', async () => {
    const here = computer()
    await tried(here, 7)
    says(here, [row(7, 'merged')])
    const removing = here.hold((line) => line.includes('worktree remove'))
    await here.tries.reread(here.top)
    await removing.reached
    const going = here.tries.try(here.top, 'main', change(7))
    await Bun.sleep(30)
    removing.open()
    await going
    await here.tries.settled()
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', why: null })
    untouched(here, 7)
  })

  test('merged while it ran, then said open again before it stopped: kept', async () => {
    const here = computer()
    here.push(7, 'first')
    await here.tries.try(here.top, 'main', change(7))
    says(here, [row(7, 'closed')])
    await reread(here)
    says(here, [row(7, 'open')])
    await reread(here)
    here.tries.stop(here.key)
    await here.tries.settled()
    untouched(here, 7)
  })

  test('the module going stops its runs and removes nothing', async () => {
    const here = computer()
    here.push(7, 'first')
    await here.tries.try(here.top, 'main', change(7))
    says(here, [row(7, 'merged')])
    await reread(here)
    here.tries.stopAll()
    await here.tries.settled()
    untouched(here, 7)
  })
})

