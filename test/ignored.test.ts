import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { lineSaid } from '../engine/state.ts'
import type { Child } from '../server/system.ts'
import { change, cleared, computer, git } from './computer.ts'

/**
 * Files git ignores in a tried worktree: those Try it's own steps wrote go with it, the person's keep it, and a new head
 * never overwrites the person's. Against a real git, in scratch repositories only.
 */

afterEach(cleared)

type Here = ReturnType<typeof computer>

const put = (here: Here, path: string, text = 'mine\n') => {
  mkdirSync(dirname(join(here.tree(7), path)), { recursive: true })
  writeFileSync(join(here.tree(7), path), text)
}
const got = (here: Here, path: string) => readFileSync(join(here.tree(7), path), 'utf8')
const recipe = (...install: string[]) => ({ '.kehikot/try/recipe.json': JSON.stringify({ version: 1, install, processes: [{ name: 'app', start: 'serve' }], views: [{ name: 'App', process: 'app' }] }) })

/** Press Try on change 7; it runs unless `phase` says otherwise. */
async function press(here: Here, phase: 'running' | 'failed' = 'running') {
  await here.tries.try(here.top, 'main', change(7))
  const now = here.tries.state(here.key)
  expect(`${now.phase} ${phase === 'running' ? (now.why ?? '') : ''}`.trim()).toBe(phase)
}
/** Press Stop, and let its last process end. */
async function stop(here: Here) {
  here.tries.stop(here.key)
  await Bun.sleep(1)
  await here.tries.settled()
}
/** Change 7 tried once, its app run and stopped. */
async function ran(files: Record<string, string> = {}, during?: (here: Here) => void) {
  const here = computer()
  here.push(7, 'first', files)
  await press(here)
  during?.(here)
  await stop(here)
  return here
}
/** Change 7 is merged: whether its worktree went, and the line the page shows. */
async function merged(here: Here) {
  const source = { tracker: 'github', host: 'github.com', repo: 'Jalez/app' }
  here.tracker.answer = async () => ({
    at: '2026-12-17T00:00:00Z',
    rows: [{ ...source, ref: 'gh#7', number: 7, kind: 'change', state: 'merged', title: 'Change 7', url: '', readAt: '2026-12-17T00:00:00Z' }],
    sources: [{ ...source, at: '2026-12-17T00:00:00Z', error: null }],
  })
  here.tries.reread(here.top)
  await here.tries.settled()
  return { gone: !existsSync(here.tree(7)), line: lineSaid(here.tries.state(here.key)) }
}
const kept = (here: Here, ...paths: string[]) => ({
  gone: false,
  line: `#7 Change 7 was merged. Its worktree is kept: git ignores files there that may be yours (${paths.join(', ')}); it is at ${here.tree(7)}, to remove by hand if you do not need them.`,
})
/** Where Try it keeps what it knows of the ignored files: in the worktree's own git folder. */
const record = (here: Here) => join(here.top, '.git/worktrees/try-gh-7/kehikot-try-files.json')

describe('what Try it’s own steps wrote goes with the worktree', () => {
  test('packages and caches, whenever they change', async () => {
    const here = await ran()
    for (const path of ['node_modules/.vite/deps.js', '.next/dev/trace', 'app.tsbuildinfo', '.DS_Store']) put(here, path)
    expect((await merged(here)).gone).toBe(true)
  })

  test('files an install line or the starting app wrote before it answered', async () => {
    const here = computer()
    here.app.starts = (dir) => (writeFileSync(join(dir, 'next-env.d.ts'), ''), mkdirSync(join(dir, 'data'), { recursive: true }), writeFileSync(join(dir, 'data/seed.json'), '{}'))
    here.push(7, 'first', { ...recipe('[ -f .env ] || cp .env.example .env'), '.env.example': 'A=1\n' })
    await press(here)
    expect(got(here, '.env')).toBe('A=1\n')
    await stop(here)
    expect((await merged(here)).gone).toBe(true)
  })

  test('a build folder an install made, with what is built into it later', async () => {
    const here = await ran(recipe('mkdir -p dist && echo one > dist/app.js'), (one) => put(one, 'dist/more.js'))
    expect((await merged(here)).gone).toBe(true)
  })

  test.each(['dev.log', 'logs/dev.log.1', 'app.sqlite', 'app.sqlite-wal', 'data/app.db', 'app.pid'])('%s, written while the app ran', async (path) => {
    /* Every one of them is ignored. */
    const here = await ran({ '.gitignore': '*.log\n*.log.*\n*.sqlite*\ndata\n*.pid\nnode_modules\n' }, (one) => put(one, path))
    expect((await merged(here)).gone).toBe(true)
  })
})

describe('the person’s keep it, and the line says which and where', () => {
  test.each(['.env.local', 'data/db.json', 'logs/notes.txt', 'dist/report.html'])('%s, written while the app ran', async (path) => {
    const here = await ran({}, (one) => put(one, path))
    expect(await merged(here)).toEqual(kept(here, path))
    expect(got(here, path)).toBe('mine\n')
  })

  test.each(['.env', 'app.sqlite', 'dist/report.html'])('%s, written while nothing ran', async (path) => {
    const here = await ran()
    put(here, path)
    expect(await merged(here)).toEqual(kept(here, path))
  })

  test('a file of Try it’s that they changed', async () => {
    const here = await ran({ ...recipe('[ -f .env ] || cp .env.example .env'), '.env.example': 'A=1\n' })
    appendFileSync(join(here.tree(7), '.env'), 'SECRET=mine\n')
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('an .env typed after a failed try stays theirs when the next one runs', async () => {
    const here = computer()
    here.push(7, 'first', recipe('[ -f .env ]'))
    await press(here, 'failed')
    put(here, '.env')
    await press(here)
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('an .env typed after the app itself failed, while a process of it is still ending', async () => {
    const here = computer()
    here.push(7, 'first')
    const { start } = here.system
    let end = () => {}
    here.system.start = (line, options): Child => {
      const child = start(line, options)
      end = child.stop
      return { ...child, stop: () => {} }
    }
    here.system.answers = async () => false
    await press(here, 'failed')
    put(here, '.env')
    end()
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('an .env typed after Stop, while the install still ends', async () => {
    const here = computer()
    here.push(7, 'first')
    const install = here.hold((line) => line.includes('cp lock'))
    const pressed = here.tries.try(here.top, 'main', change(7))
    await install.reached
    here.tries.stop(here.key)
    await Bun.sleep(100)
    put(here, '.env')
    install.open()
    await pressed
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('an .env typed while it runs here stays theirs when it is tried on another kehikko too', async () => {
    const here = computer()
    here.push(7, 'first')
    await press(here)
    put(here, '.env')
    await here.tries.try(here.top, 'other', change(7))
    here.tries.stop(`${here.top}\u0000other`)
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('a build folder they made, when an install builds into it', async () => {
    const here = computer()
    here.push(7, 'first', recipe('[ -d dist ] && echo one > dist/app.js'))
    await press(here, 'failed')
    put(here, 'dist/report.html')
    await press(here)
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, 'dist/report.html'))
  })

  test('a file beside those an install made, in any folder that is not built', async () => {
    const here = await ran(recipe('mkdir -p data && echo one > data/seed.json'), (one) => put(one, 'data/mine.json'))
    expect(await merged(here)).toEqual(kept(here, 'data/mine.json'))
  })

  test('through every later run, until the file is gone', async () => {
    const here = await ran()
    put(here, 'app.sqlite')
    for (let n = 0; n < 2; n++) {
      await press(here)
      await stop(here)
    }
    expect(await merged(here)).toEqual(kept(here, 'app.sqlite'))
    rmSync(join(here.tree(7), 'app.sqlite'))
    expect((await merged(here)).gone).toBe(true)
  })

  test('an .env replaced by one as long and as old', async () => {
    const at = new Date(1_700_000_000_000)
    const here = computer()
    here.app.starts = (dir) => (writeFileSync(join(dir, '.env'), 'A=1\n'), utimesSync(join(dir, '.env'), at, at))
    here.push(7, 'first')
    await press(here)
    await stop(here)
    put(here, '.env', 'A=2\n')
    utimesSync(join(here.tree(7), '.env'), at, at)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('a file of theirs that a later commit has git ignore', async () => {
    const here = await ran()
    put(here, 'notes.txt')
    here.push(7, 'second', { '.gitignore': 'node_modules\nnotes.txt\n' })
    await press(here)
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, 'notes.txt'))
  })

  test('a link they made, which is not followed', async () => {
    const here = await ran()
    const mine = join(here.root, 'mine')
    mkdirSync(mine)
    writeFileSync(join(mine, 'deep.txt'), 'mine\n')
    symlinkSync(mine, join(here.tree(7), 'data'))
    expect(await merged(here)).toEqual(kept(here, 'data'))
  })

  test('more than three: the first three are named', async () => {
    const here = await ran()
    for (const name of ['a', 'b', 'c', 'd', 'e']) put(here, `data/${name}.json`)
    expect(await merged(here)).toEqual(kept(here, 'data/a.json, data/b.json, data/c.json and 2 more'))
  })

  test('the oldest of three tries: the next oldest goes, and the log says where it is when none may', async () => {
    const here = await ran()
    put(here, '.env')
    await here.system.run(['touch', '-t', '202001010000', here.tree(7)], { cwd: here.top })
    for (const n of [8, 9]) {
      here.push(n, `first-${n}`)
      await here.tries.try(here.top, 'main', change(n))
      await stop(here)
    }
    expect([7, 8, 9].filter((n) => existsSync(here.tree(n)))).toEqual([7, 9])
    writeFileSync(join(here.tree(9), '.env'), 'mine\n')
    here.push(10, 'first-10')
    await here.tries.try(here.top, 'main', change(10))
    await here.tries.settled()
    expect(here.said.at(-1)).toContain(`try-gh-7 (git ignores files there that may be yours (.env); it is at ${here.tree(7)}, to remove by hand if you do not need them)`)
  })
})

describe('what cannot be explained is kept', () => {
  const env = { ...recipe('cp .env.example .env'), '.env.example': 'A=1\n' }

  test.each<[string, (here: Here) => void]>([
    ['no record', (here) => rmSync(record(here))],
    ['an unreadable record', (here) => writeFileSync(record(here), '{')],
    ['a record of another shape', (here) => writeFileSync(record(here), '{"files":[],"theirs":{},"made":0}')],
  ])('%s', async (_what, spoil) => {
    const here = await ran(env)
    expect(existsSync(record(here))).toBe(true)
    spoil(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
    /* A later run does not take them over. */
    await press(here)
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test.each<[string, (here: Here) => void]>([
    ['lost', (here) => rmSync(record(here))],
    ['spoiled', (here) => writeFileSync(record(here), '{')],
  ])('a record %s while it installs', async (_what, spoil) => {
    const here = computer()
    here.push(7, 'first', env)
    const install = here.hold((line) => line.includes('cp .env.example'))
    const pressed = here.tries.try(here.top, 'main', change(7))
    await install.reached
    spoil(here)
    install.open()
    await pressed
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('git does not list them', async () => {
    const here = await ran()
    put(here, '.env')
    const { run } = here.system
    here.system.run = async (argv, options) => (argv.includes('--others') ? { code: 128, out: '', err: 'fatal' } : run(argv, options))
    expect((await merged(here)).line).toContain('files git ignores there could not be read')
    expect(got(here, '.env')).toBe('mine\n')
  })

  test('git does not say what a new head brings: the worktree is not moved', async () => {
    const here = await ran()
    const { run } = here.system
    here.system.run = async (argv, options) => (argv.includes('--diff-filter=A') ? { code: 128, out: '', err: 'fatal: bad object' } : run(argv, options))
    here.push(7, 'second')
    await press(here, 'failed')
    expect(here.tries.state(here.key).why).toBe('Git could not say what the new commit brings, so nothing was changed: fatal: bad object')
    expect(got(here, 'lock')).toBe('first\n')
  })

  test('no record, and nothing there that git ignores but packages: it goes', async () => {
    const here = await ran()
    rmSync(record(here))
    expect((await merged(here)).gone).toBe(true)
  })

  test('a record that could not be brought up to date takes nothing over later', async () => {
    const here = await ran()
    put(here, '.env')
    const { write } = here.system
    let refuse = true
    here.system.write = (path, text) => {
      if (refuse && path === record(here)) throw new Error('the disk is full')
      write(path, text)
    }
    const install = here.hold((line) => line.includes('cp lock'))
    here.push(7, 'second')
    const pressed = here.tries.try(here.top, 'main', change(7))
    await install.reached
    refuse = false
    install.open()
    await pressed
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('more files than are looked at', async () => {
    const here = await ran()
    for (let n = 0; n <= 2000; n++) put(here, `data/${n}.json`)
    const { gone, line } = await merged(here)
    expect(gone).toBe(false)
    expect(line).toBe(`#7 Change 7 was merged. Its worktree is kept: git ignores more than 2000 files there, too many to tell whose they are; it is at ${here.tree(7)}, to remove by hand if you do not need them.`)
  })

  test('more files than are looked at when it is pressed, and fewer once it is up', async () => {
    const here = await ran()
    for (let n = 0; n <= 2000; n++) put(here, `data/${n}.json`)
    put(here, '.env')
    const install = here.hold((line) => line.includes('cp lock'))
    here.push(7, 'second')
    const pressed = here.tries.try(here.top, 'main', change(7))
    await install.reached
    rmSync(join(here.tree(7), 'data'), { recursive: true })
    install.open()
    await pressed
    await stop(here)
    expect(await merged(here)).toEqual(kept(here, '.env'))
  })

  test('a folder that cannot be read', async () => {
    const here = await ran()
    put(here, 'data/db.json')
    chmodSync(join(here.tree(7), 'data'), 0)
    try {
      const { gone, line } = await merged(here)
      expect(gone).toBe(false)
      expect(line).toContain('files git ignores there could not be read; it is at')
    } finally {
      chmodSync(join(here.tree(7), 'data'), 0o755)
    }
  })
})

describe('a new head never overwrites the person’s', () => {
  test.each<[string, string, string]>([
    ['the same file', '.env', '.env'],
    ['the same file spelled in capitals', '.env', '.ENV'],
    ['a file where they have a folder', 'data/db.json', 'data'],
    ['a folder where they have a file', 'data', 'data/db.json'],
  ])('%s: stopped before the checkout, nothing changed, the file named', async (_what, mine, theirs) => {
    const here = await ran()
    put(here, mine)
    const head = here.head(7)
    here.push(7, 'second', { [theirs]: 'new\n' })
    here.clear()
    await press(here, 'failed')
    expect(here.tries.state(here.key).why).toBe(`The new commit brings ${theirs}, and ${mine} in ${here.tree(7)} may be yours, so nothing was changed. Move or delete it, then press Try again.`)
    expect(got(here, mine)).toBe('mine\n')
    expect(here.head(7)).toBe(head)
    expect(got(here, 'lock')).toBe('first\n')
    expect(here.started).toEqual([])
    /* Out of the way: the next press takes the new head. */
    renameSync(join(here.tree(7), mine.split('/')[0]!), join(here.root, 'moved'))
    await press(here)
    expect(got(here, theirs)).toBe('new\n')
  })

  test('one typed while the app runs, before the next head', async () => {
    const here = computer()
    here.push(7, 'first')
    await press(here)
    put(here, '.env')
    here.push(7, 'second', { '.env': 'new\n' })
    await press(here, 'failed')
    expect(got(here, '.env')).toBe('mine\n')
  })

  test('a file only Try it’s steps wrote gives way', async () => {
    const here = await ran({ ...recipe('cp .env.example .env'), '.env.example': 'A=1\n' })
    here.push(7, 'second', { '.env': 'new\n' })
    await press(here)
    expect(got(here, '.env')).toBe('new\n')
  })

  test('theirs elsewhere is no hindrance', async () => {
    const here = await ran()
    put(here, 'data/db.json')
    put(here, '.env.local')
    here.push(7, 'second', { 'data/other.json': 'new\n', 'data/db.json5': 'new\n', '.env': 'new\n' })
    await press(here)
    expect(['data/db.json', '.env.local', 'data/other.json', '.env'].map((path) => got(here, path))).toEqual(['mine\n', 'mine\n', 'new\n', 'new\n'])
  })

  test('too many files to tell whose: stopped when one is in the way, and only then', async () => {
    const here = await ran()
    for (let n = 0; n <= 2000; n++) put(here, `data/${n}.json`)
    here.push(7, 'second', { 'more.txt': 'new\n' })
    await press(here)
    expect(got(here, 'more.txt')).toBe('new\n')
    await stop(here)
    here.push(7, 'third', { 'data/7.json': 'new\n' })
    await press(here, 'failed')
    expect(got(here, 'data/7.json')).toBe('mine\n')
    here.push(7, 'fourth', { data: 'new\n' })
    await press(here, 'failed')
    expect(got(here, 'data/7.json')).toBe('mine\n')
    here.push(7, 'fifth', { 'data/7.json/deep': 'new\n' })
    await press(here, 'failed')
    expect(got(here, 'data/7.json')).toBe('mine\n')
  })

  test('a pick leaves the worktree where it is', async () => {
    const here = await ran()
    put(here, '.env')
    const head = here.head(7)
    here.tries.pick(here.top, 'main', change(7, here.push(7, 'second', { '.env': 'new\n' })))
    await here.tries.picked()
    expect([here.head(7), got(here, '.env')]).toEqual([head, 'mine\n'])
    here.tries.pick(here.top, 'main', change(7, here.push(7, 'third')))
    await here.tries.picked()
    expect(got(here, 'lock')).toBe('third\n')
  })

  test('nor in the app a change is tried inside', async () => {
    const here = computer()
    const inside = JSON.stringify({ version: 1, processes: [{ name: 'app', start: 'serve' }], within: { repo: 'Jalez/app', ref: 'main', processes: ['app'] } })
    here.push(7, 'first', { '.kehikot/try/recipe.json': inside })
    await press(here)
    await stop(here)
    const dir = join(`${here.top}-worktrees.noindex`, 'try-within-jalez-app-main')
    writeFileSync(join(dir, '.env'), 'mine\n')
    const author = join(here.root, 'author')
    git(author, 'checkout', '-q', 'main')
    writeFileSync(join(author, '.env'), 'new\n')
    git(author, 'add', '-Af', '.env')
    git(author, 'commit', '-qm', 'env')
    git(author, 'push', '-q', join(here.root, 'bare.git'), 'main')
    await press(here, 'failed')
    expect(here.tries.state(here.key).why).toContain('.env')
    expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('mine\n')
  })
})
