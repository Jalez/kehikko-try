import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { branchTarget } from '../engine/refs.ts'
import { change, cleared, computer, git, tried } from './computer.ts'

/**
 * Two tried changes are kept warm; what a third pushes out is judged as a merged one is (`settled.test.ts`): Try it's own
 * by its record and git, with nothing of the person's in it and nothing using it. Against a real git, in scratch
 * repositories only.
 */

afterEach(cleared)

type Here = ReturnType<typeof computer>

/** Try change `n` as the person does, and let all that follows from it end. */
async function tries(here: Here, n: number, kehikko = 'main') {
  here.push(n, `first-${n}`)
  await here.tries.try(here.top, kehikko, change(n))
  expect(here.tries.state(`${here.top}\u0000${kehikko}`)).toMatchObject({ phase: 'running', why: null })
  await here.tries.settled()
}
const there = (here: Here, ...numbers: number[]) => numbers.filter((n) => existsSync(join(here.tree(n), 'lock')))
/** Make it the one tried longest ago, whatever was written in it since. */
const aged = (here: Here, n: number, year = 2020) => here.system.run(['touch', '-t', `${year}01010000`, here.tree(n)], { cwd: here.top })
const refs = (here: Here) => git(here.top, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/kehikot-try').split('\n')
const forced = (here: Here) => here.ran.filter((argv) => argv.includes('remove') && argv.some((one) => one === '--force' || one === '-f'))

describe('a third try', () => {
  test('pushes out the oldest, with its scratch and its ref, and says so in the log; nothing is forced', async () => {
    const here = computer()
    await tried(here, 7, 8)
    await tries(here, 9)
    expect(there(here, 7, 8, 9)).toEqual([8, 9])
    expect(() => here.marker(7)).toThrow()
    expect(refs(here)).toEqual(['gh-8', 'gh-9'])
    expect(here.tries.state(here.key).warm).toEqual(['try-gh-9', 'try-gh-8'])
    expect(here.said).toEqual(['#7 Change 7 was tried longest ago, so its worktree was removed to make room. Try makes it again.'])
    expect(forced(here)).toEqual([])
  })

  test.each<[string, (dir: string) => void]>([
    ['a file they changed', (dir) => writeFileSync(join(dir, 'lock'), 'mine\n')],
    ['a file they added', (dir) => writeFileSync(join(dir, 'mine.txt'), 'mine\n')],
    ['a commit of theirs', (dir) => void git(dir, 'commit', '-q', '--allow-empty', '-m', 'mine')],
  ])('the oldest has %s: it stays, and the next oldest goes', async (_what, touch) => {
    const here = computer()
    await tried(here, 7, 8)
    touch(here.tree(7))
    await aged(here, 7)
    const [head, text] = [here.head(7), readFileSync(join(here.tree(7), 'lock'), 'utf8')]
    await tries(here, 9)
    expect(there(here, 7, 8, 9)).toEqual([7, 9])
    expect(here.head(7)).toBe(head)
    expect(readFileSync(join(here.tree(7), 'lock'), 'utf8')).toBe(text)
    expect(here.tries.state(here.key).warm).toEqual(['try-gh-9', 'try-gh-7'])
    expect(forced(here)).toEqual([])
  })

  test('all of them have something of the person’s: more than two are kept, said in one line', async () => {
    const here = computer()
    await tried(here, 7, 8)
    writeFileSync(join(here.tree(7), 'mine.txt'), 'mine\n')
    git(here.tree(8), 'checkout', '-q', '-b', 'mine')
    await aged(here, 7, 2020)
    await aged(here, 8, 2021)
    await tries(here, 9)
    expect(there(here, 7, 8, 9)).toEqual([7, 8, 9])
    const line = '3 tried worktrees are kept, more than the usual 2: try-gh-7 (files there were changed or added), try-gh-8 (a branch is checked out there).'
    expect(here.said).toEqual([line])
    expect(here.tries.state(here.key).log).toContain(line)
    expect(here.tries.state(here.key).warm).toEqual(['try-gh-9', 'try-gh-8', 'try-gh-7'])
  })
})

describe('one that something uses stays', () => {
  test('a try still installing on another kehikko', async () => {
    const here = computer()
    await tried(here, 7, 8)
    here.push(7, 'second')
    const install = here.hold((line) => line.includes('cp lock'))
    const other = here.tries.try(here.top, 'other', change(7))
    await install.reached
    /* Older than the rest again, as a long install is. */
    await aged(here, 7)
    here.push(9, 'nine')
    const third = here.tries.try(here.top, 'main', change(9))
    await here.until(() => here.said.length > 0)
    expect(there(here, 7, 8)).toEqual([7])
    install.open()
    await Promise.all([other, third])
    await here.tries.settled()
    expect(here.tries.state(`${here.top}\u0000other`)).toMatchObject({ phase: 'running', why: null })
    expect(there(here, 7, 8, 9)).toEqual([7, 9])
  })

  test('a head being fetched for a pick on another kehikko: the limit waits for it, and the Try does not', async () => {
    const here = computer()
    await tried(here, 7, 8)
    const fetching = here.hold((line) => line.includes('/pull/7/'))
    here.tries.pick(here.top, 'other', change(7, here.push(7, 'second')))
    await fetching.reached
    here.push(9, 'nine')
    await here.tries.try(here.top, 'main', change(9))
    expect(here.tries.state(here.key).phase).toBe('running')
    expect(there(here, 7, 8, 9)).toEqual([7, 8, 9])
    fetching.open()
    await here.tries.picked()
    await here.tries.settled()
    expect(there(here, 7, 8, 9)).toEqual([8, 9])
  })
})

describe('one Try it has no record of', () => {
  test('is kept, does not count, and is named in the log once, to be removed by hand', async () => {
    const here = computer()
    here.push(5, 'five')
    git(here.top, 'fetch', '-q', 'origin', '+refs/pull/5/head:refs/kehikot-try/gh-5')
    git(here.top, 'worktree', 'add', '-q', '--detach', here.tree(5), 'refs/kehikot-try/gh-5')
    await aged(here, 5)
    await tries(here, 7)
    await tries(here, 8)
    expect(there(here, 5, 7, 8)).toEqual([5, 7, 8])
    expect(here.said).toEqual([`Try it has no record of making ${here.tree(5)}, so it never removes it. Remove it by hand if you do not need it.`])
    await tries(here, 9)
    expect(there(here, 5, 7, 8, 9)).toEqual([5, 8, 9])
    expect(here.said).toHaveLength(2)
  })
})

describe('a space’s own branch', () => {
  const mine = branchTarget('space/auth', 'Auth')
  async function branch(here: Here) {
    git(here.top, 'branch', 'space/auth')
    await here.tries.try(here.top, 'main', mine)
    expect(here.tries.state(here.key)).toMatchObject({ phase: 'running', why: null })
    await here.tries.settled()
    return join(`${here.top}-worktrees.noindex`, 'try-br-space-auth')
  }

  test('its worktree is recorded too: pushed out like another, the branch stays, and the tracker is never asked of it', async () => {
    const here = computer()
    const dir = await branch(here)
    const asked: unknown[] = []
    here.tracker.answer = async (some) => (asked.push(some), null)
    here.tries.reread(here.top)
    await tries(here, 7)
    await tries(here, 8)
    expect(existsSync(dir)).toBe(false)
    expect(git(here.top, 'rev-parse', '--verify', 'refs/heads/space/auth')).not.toBe('')
    expect(asked).toEqual([])
    expect(here.said).toEqual(['Auth: branch space/auth was tried longest ago, so its worktree was removed to make room. Try makes it again.'])
  })

  test('a Try of it pressed while it is being removed waits, and makes it again', async () => {
    const here = computer()
    const dir = await branch(here)
    await tries(here, 7)
    here.push(8, 'eight')
    const removing = here.hold((line) => line.includes('worktree remove'))
    const third = here.tries.try(here.top, 'main', change(8))
    await removing.reached
    const again = here.tries.try(here.top, 'other', mine)
    await Bun.sleep(30)
    removing.open()
    await Promise.all([third, again])
    await here.tries.settled()
    expect(here.tries.state(`${here.top}\u0000other`)).toMatchObject({ phase: 'running', why: null })
    expect(existsSync(dir)).toBe(true)
  })
})
