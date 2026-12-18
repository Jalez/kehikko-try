import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { readHunks } from '../server/hunks.ts'
import { change, cleared, computer, gate, git, tried } from './computer.ts'

/**
 * A pick gets the change's head here before Try is pressed, and nothing else. Against a real git, in a scratch clone
 * of a scratch repository whose changes are `refs/pull/<n>/head`, as GitHub keeps them; only the processes are made up.
 */

afterEach(cleared)

describe('a pick of a change tried before', () => {
  test('gets its new head and moves its own worktree to it; no install, process, recipe run or lease', async () => {
    const here = computer()
    await tried(here, 7)
    const head = here.push(7, 'second')
    here.tries.pick(here.top, 'main', change(7, head))
    await here.tries.picked()
    expect(here.head(7)).toBe(head)
    expect(here.ran.every((argv) => argv[0] === 'git')).toBe(true)
    expect(here.started).toEqual([])
    expect(here.tries.state(here.key).phase).toBe('stopped')
    expect(here.tries.state(here.key).fetched).toBe(`gh-7 ${head}`)
    expect(here.said).toEqual([])
  })

  test('Try then installs again, since the packages are another commit’s, and does not fetch a second time', async () => {
    const here = computer()
    await tried(here, 7)
    const first = here.marker(7)
    const head = here.push(7, 'second')
    here.tries.pick(here.top, 'main', change(7, head))
    await here.tries.picked()
    /* Moved, but what is installed is still the first commit's, and is still said to be. */
    expect(here.marker(7)).toBe(first)
    expect(readFileSync(join(here.tree(7), 'node_modules/lock'), 'utf8')).toBe('first-7\n')
    here.clear()
    await here.tries.try(here.top, 'main', change(7))
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', sha: head })
    expect(readFileSync(join(here.tree(7), 'node_modules/lock'), 'utf8')).toBe('second\n')
    expect(here.marker(7)).toBe(head)
    expect(here.gitRan('fetch')).toBe(0)
    /* Once: the next press asks the tracker's repository again. */
    await here.tries.try(here.top, 'main', change(7))
    expect(here.gitRan('fetch')).toBe(1)
  })

  test('a Try that knows of a newer push than the pick did fetches it', async () => {
    const here = computer()
    await tried(here, 7)
    here.tries.pick(here.top, 'main', change(7, here.push(7, 'second'), '2026-12-17T01:00:00Z'))
    await here.tries.picked()
    const newer = here.push(7, 'third')
    await here.tries.try(here.top, 'main', change(7, undefined, '2026-12-17T02:00:00Z'))
    expect(here.tries.state(here.key).sha).toBe(newer)
  })

  test('its head is already there: nothing is fetched or moved', async () => {
    const here = computer()
    await tried(here, 7)
    here.tries.pick(here.top, 'main', change(7, here.head(7)))
    await here.tries.picked()
    expect(here.gitRan('fetch') + here.gitRan('checkout')).toBe(0)
  })

  test('no git hook runs on a pick; the person’s Try runs them as before', async () => {
    const here = computer()
    await tried(here, 7)
    for (const name of ['post-checkout', 'reference-transaction', 'post-index-change']) {
      const hook = join(here.top, '.git/hooks', name)
      mkdirSync(join(here.top, '.git/hooks'), { recursive: true })
      writeFileSync(hook, `#!/bin/sh\necho ${name} >> '${here.root}/hooks'\n`)
      chmodSync(hook, 0o755)
    }
    const head = here.push(7, 'second')
    here.tries.pick(here.top, 'main', change(7, head))
    await here.tries.picked()
    expect(here.head(7)).toBe(head)
    expect(existsSync(`${here.root}/hooks`)).toBe(false)
    await here.tries.try(here.top, 'main', change(7))
    expect(readFileSync(`${here.root}/hooks`, 'utf8')).toContain('post-checkout')
  })
})

describe('what a pick never touches', () => {
  test('a repository never tried: no fetch, no worktree', async () => {
    const here = computer()
    here.tries.pick(here.top, 'main', change(7, here.push(7, 'first')))
    await here.tries.picked()
    expect(here.gitRan('fetch')).toBe(0)
    expect(existsSync(`${here.top}-worktrees.noindex`)).toBe(false)
  })

  test('a change with no worktree of its own: only fetched, the two warm ones stay, and its hunks are read', async () => {
    const here = computer()
    await tried(here, 7, 8)
    const head = here.push(9, 'nine')
    here.tries.pick(here.top, 'main', change(9, head))
    await here.tries.picked()
    expect(here.gitRan('fetch')).toBe(1)
    expect(here.gitRan('worktree')).toBe(0)
    expect([7, 8, 9].map((n) => existsSync(here.tree(n)))).toEqual([true, true, false])
    const { hunks } = await readHunks(here.system, here.top, { ...change(9, head), baseBranch: 'main' })
    expect(hunks).toEqual({ lock: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1 }] })
  })

  test('the worktree of a running try: fetched, not moved', async () => {
    const here = computer()
    here.push(7, 'first')
    await here.tries.try(here.top, 'main', change(7))
    const at = here.head(7)
    const head = here.push(7, 'second')
    here.tries.pick(here.top, 'main', change(7, head))
    await here.tries.picked()
    expect(here.head(7)).toBe(at)
    expect(git(here.top, 'rev-parse', 'refs/kehikot-try/gh-7')).toBe(head)
    /* Another kehikko's pick of it neither. */
    here.tries.pick(here.top, 'other', change(7, head))
    await here.tries.picked()
    expect(here.head(7)).toBe(at)
  })

  test('the worktree of a try that is starting: not moved', async () => {
    const here = computer()
    await tried(here, 7)
    const at = here.push(7, 'second')
    const install = here.hold((line) => line.includes('cp lock'))
    const running = here.tries.try(here.top, 'main', change(7))
    await install.reached
    here.tries.pick(here.top, 'main', change(7, here.push(7, 'third')))
    await here.tries.picked()
    expect(here.head(7)).toBe(at)
    install.open()
    await running
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', sha: at })
    expect(readFileSync(join(here.tree(7), 'node_modules/lock'), 'utf8')).toBe('second\n')
  })

  test.each([
    ['changed files', (dir: string) => writeFileSync(join(dir, 'lock'), 'mine\n')],
    ['a new file', (dir: string) => writeFileSync(join(dir, 'mine.txt'), 'mine\n')],
    ['a commit made there', (dir: string) => void git(dir, 'commit', '-q', '--allow-empty', '-m', 'mine')],
    ['a branch checked out there', (dir: string) => void git(dir, 'checkout', '-q', '-b', 'mine')],
  ])('a worktree with %s: fetched, not moved', async (_what, touch) => {
    const here = computer()
    await tried(here, 7)
    touch(here.tree(7))
    const at = here.head(7)
    here.tries.pick(here.top, 'main', change(7, here.push(7, 'second')))
    await here.tries.picked()
    expect(here.head(7)).toBe(at)
    expect(here.gitRan('fetch')).toBe(1)
  })

  test('a folder of that name that is another repository’s: not moved', async () => {
    const here = computer()
    await tried(here, 8)
    git(here.root, 'clone', '-q', join(here.root, 'bare.git'), here.tree(7))
    git(here.tree(7), 'checkout', '-q', '--detach')
    const at = here.head(7)
    const head = here.push(7, 'second')
    /* It has the commit, so only whose it is keeps it where it is. */
    git(here.tree(7), 'fetch', '-q', 'origin', 'refs/pull/7/head')
    here.tries.pick(here.top, 'main', change(7, head))
    await here.tries.picked()
    expect(here.head(7)).toBe(at)
  })
})

describe('a press while a pick is being fetched', () => {
  test('joins it: one fetch, and it runs at that head', async () => {
    const here = computer()
    await tried(here, 7)
    const head = here.push(7, 'second')
    const fetching = here.hold((line) => line.includes(' fetch '))
    here.tries.pick(here.top, 'main', change(7, head))
    await fetching.reached
    const running = here.tries.try(here.top, 'main', change(7))
    await Bun.sleep(30)
    /* The pick moving on does not take it from the press that waits for it. */
    here.tries.pick(here.top, 'main', null)
    fetching.open()
    await running
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', sha: head })
    expect(here.gitRan('fetch')).toBe(1)
    expect(here.overlapped()).toBe(false)
  })

  test('waits for its checkout: one git operation in a worktree at a time', async () => {
    const here = computer()
    await tried(here, 7)
    const head = here.push(7, 'second')
    const moving = here.hold((line) => line.includes(' checkout '))
    here.tries.pick(here.top, 'main', change(7, head))
    await moving.reached
    const running = here.tries.try(here.top, 'main', change(7))
    await Bun.sleep(30)
    moving.open()
    await running
    await here.tries.picked()
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', sha: head })
    expect(here.overlapped()).toBe(false)
  })

  test('a pre-fetch that fails says so in the log only; the Try that waited fetches for itself', async () => {
    const here = computer()
    await tried(here, 7)
    const head = here.push(7, 'second')
    const real = here.system.run
    let failing = true
    here.system.run = async (argv, options) => {
      if (!failing || !argv.includes('fetch')) return real(argv, options)
      failing = false
      await Bun.sleep(30)
      return { code: 128, out: '', err: 'fatal: no network' }
    }
    here.tries.pick(here.top, 'main', change(7, head))
    await Bun.sleep(15)
    await here.tries.try(here.top, 'main', change(7))
    await here.tries.picked()
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', sha: head })
    expect(here.tries.state(here.key).log.join('\n')).not.toContain('no network')
    expect(here.said.join('\n')).toContain('no network')
  })
})

describe('picks that change', () => {
  test('nothing is done for a pick until it has rested', async () => {
    const here = computer()
    await tried(here, 7)
    const rest = gate()
    here.system.pause = () => rest.pass()
    here.tries.pick(here.top, 'main', change(8, here.push(8, 'c8')))
    await Bun.sleep(30)
    expect(here.ran).toEqual([])
    rest.open()
    await here.tries.picked()
    expect(here.gitRan('fetch')).toBe(1)
  })

  test('only the pick it settles on is fetched', async () => {
    const here = computer()
    await tried(here, 7)
    const heads = [8, 9, 10].map((n) => here.push(n, `c${n}`))
    here.tries.pick(here.top, 'main', change(8, heads[0]))
    here.tries.pick(here.top, 'main', change(9, heads[1]))
    here.tries.pick(here.top, 'main', change(10, heads[2]))
    await here.tries.picked()
    const fetched = here.ran.filter((argv) => argv.includes('fetch')).map((argv) => argv.at(-1))
    expect(fetched).toEqual(['+refs/pull/10/head:refs/kehikot-try/gh-10'])
  })

  test('a fetch that is no longer the pick is dropped, and the next one starts after it', async () => {
    const here = computer()
    await tried(here, 7)
    const [eight, nine] = [here.push(8, 'c8'), here.push(9, 'c9')]
    const fetching = here.hold((line) => line.includes('/pull/8/'))
    here.tries.pick(here.top, 'main', change(8, eight))
    await fetching.reached
    here.tries.pick(here.top, 'main', change(9, nine))
    await here.tries.picked()
    expect(here.tries.state(here.key).fetched).toBe(`gh-9 ${nine}`)
    expect(here.said).toEqual([])
    expect(here.overlapped()).toBe(false)
  })

  test('two kehikkos: at most one at a time', async () => {
    const here = computer()
    await tried(here, 7)
    const [eight, nine] = [here.push(8, 'c8'), here.push(9, 'c9')]
    const fetching = here.hold((line) => line.includes('/pull/8/'))
    here.tries.pick(here.top, 'main', change(8, eight))
    await fetching.reached
    here.tries.pick(here.top, 'other', change(9, nine))
    await Bun.sleep(30)
    expect(here.gitRan('fetch')).toBe(1)
    fetching.open()
    await here.tries.picked()
    expect(here.gitRan('fetch')).toBe(2)
    expect(here.overlapped()).toBe(false)
  })

  test('the same pick said again is not fetched again; the kehikko closing drops it', async () => {
    const here = computer()
    await tried(here, 7)
    const head = here.push(8, 'c8')
    here.tries.pick(here.top, 'main', change(8, head))
    here.tries.pick(here.top, 'main', null)
    await here.tries.picked()
    expect(here.gitRan('fetch')).toBe(0)
    here.tries.pick(here.top, 'main', change(8, head))
    await here.tries.picked()
    here.tries.pick(here.top, 'main', change(8, head))
    await here.tries.picked()
    expect(here.gitRan('fetch')).toBe(1)
  })
})
