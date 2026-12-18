import { afterEach, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { hereTarget } from '../engine/refs.ts'
import { realSystem, type Child, type System } from '../server/system.ts'
import { Tries } from '../server/tries.ts'

/**
 * A try installs into the checkout it runs in and nowhere else. A branch can carry `node_modules` as a link to another checkout
 * (an ignore line `node_modules/` does not match a link, so `git add -A` takes it). Bun and pnpm install through such a
 * link, and `npm ci` empties what it points at. Against a real git and real links; only the processes are made up.
 */

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A repository whose branch `b` has `node_modules` at `at` as a link to `to` (given the scratch root), tried. */
async function tried(at: string, to: (root: string) => string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'try-links-')))
  made.push(root)
  const top = join(root, 'app')
  const theirs = join(root, 'other/node_modules')
  mkdirSync(theirs, { recursive: true })
  writeFileSync(join(theirs, 'mine'), 'kept')
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  mkdirSync(join(top, '.kehikot/try'), { recursive: true })
  mkdirSync(join(top, 'packages/ui'), { recursive: true })
  mkdirSync(join(top, 'kept/inside'), { recursive: true })
  writeFileSync(join(top, 'kept/inside/file'), '')
  writeFileSync(join(top, 'packages/ui/package.json'), '{}')
  writeFileSync(join(top, '.gitignore'), 'node_modules/\n')
  /* Writes through a link and empties what is there, as `npm ci` does. */
  const install = `mkdir -p ${at}; rm -f ${at}/mine; echo new > ${at}/installed`
  writeFileSync(join(top, '.kehikot/try/recipe.json'), JSON.stringify({ version: 1, install: [install], processes: [{ name: 'app', start: 'serve' }], views: [{ name: 'App', process: 'app' }] }))
  symlinkSync(to(root), join(top, at))
  git('init', '-q', '-b', 'b')
  git('add', '-A')
  git('commit', '-qm', 'b')
  /* The space's own worktree, as the host makes one: the try runs and installs there, in place. */
  const tree = join(root, 'space-wt')
  git('worktree', 'add', '-q', '-b', 'space/s', tree)

  const real = realSystem()
  const system: System = {
    ...real,
    start(line): Child {
      writeFileSync(/sh '?([^' ]+\.sh)'?/.exec(line)![1]!.replace(/\.sh$/, '.port'), '6000')
      let end: (code: number | null) => void = () => {}
      const exited = new Promise<number | null>((done) => (end = done))
      return { pid: 1, exited, stop: () => end(null) }
    },
    answers: async () => true,
    freePort: async () => 6000,
    pause: () => Bun.sleep(1),
    scratchBase: join(root, 'scratch'),
    env: { ...real.env, KEHIKOT_TRY_DIR: join(root, 'machine') },
  }
  const checkout = { space: ['s'], spaceName: 'S', repository: '.', folder: tree, branch: 'space/s', main: top, head: null, merged: null, base: null, change: null, madeAt: 0, finished: false }
  const tries = new Tries({ system, queue: async () => null, checkouts: async () => [checkout] })
  await tries.try(top, 'k', hereTarget(['s'], 'S', 'space/s'))
  const state = tries.state(Tries.key(top, 'k'))
  tries.stopAll()
  return { root, theirs, state, tree }
}

test.each([
  ['node_modules'],
  ['packages/ui/node_modules'],
])('a branch whose %s is a link to another checkout is not installed', async (at) => {
  const { theirs, state } = await tried(at, (root) => join(root, 'other/node_modules'))
  expect(readFileSync(join(theirs, 'mine'), 'utf8')).toBe('kept')
  expect(existsSync(join(theirs, 'installed'))).toBe(false)
  expect(state.phase).toBe('failed')
  expect(state.why).toContain(`${at} is a link to ${theirs}`)
})

test('a link to a folder that is not there yet is refused too: an install could make it', async () => {
  const { root, state } = await tried('node_modules', (at) => join(at, 'gone/node_modules'))
  expect(state.why).toContain(`node_modules is a link to ${join(root, 'gone/node_modules')}`)
  expect(existsSync(join(root, 'gone'))).toBe(false)
})

test('a link to a folder whose path only begins as the worktree path does is refused', async () => {
  /* `<tree>-other` starts with the worktree's own path and is not in it. */
  const { root, state } = await tried('node_modules', () => '../space-wt-other')
  expect(state.why).toContain('node_modules is a link to ')
  expect(existsSync(join(root, 'space-wt-other'))).toBe(false)
})

test('a link to a folder of the same worktree is the app\'s own, and installs', async () => {
  const { state, tree } = await tried('node_modules', () => 'kept/inside')
  expect(state.why).toBe(null)
  expect(state.phase).toBe('running')
  expect(existsSync(join(tree, 'kept/inside/installed'))).toBe(true)
})
