import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { Change } from '../engine/refs.ts'
import { realSystem, type Child, type Ran, type System } from '../server/system.ts'
import { Tries } from '../server/tries.ts'

/**
 * A real git for the tests that need one: a scratch clone of a scratch repository whose changes are `refs/pull/<n>/head`,
 * as GitHub keeps them. Only the processes are made up. Nothing here reaches a folder outside its own temporary one.
 */

const RECIPE = JSON.stringify({
  version: 1,
  install: ['mkdir -p node_modules && cp lock node_modules/lock'],
  processes: [{ name: 'app', start: 'serve' }],
  views: [{ name: 'App', process: 'app' }],
})

/** What the app's repository has git ignore. */
const IGNORED = ['node_modules', '.next', 'dist', 'data', 'logs', '.env*', '!.env.example', '*.local', '*.log', '*.sqlite*', '*.pid', '*.tsbuildinfo', 'next-env.d.ts', '.DS_Store']

const made: string[] = []
/** Remove every computer made so far: for a file's `afterEach`. */
export function cleared(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
}

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** One gate: what is asked to pass waits until it is opened; `reached` resolves when something does. */
export function gate() {
  let open: () => void = () => {}
  let arrived: () => void = () => {}
  const opened = new Promise<void>((done) => (open = done))
  const reached = new Promise<void>((done) => (arrived = done))
  return { open, reached, pass: () => (arrived(), opened) }
}

export function computer() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'try-ahead-')))
  made.push(root)
  const author = join(root, 'author')
  const bare = join(root, 'bare.git')
  const top = join(root, 'app')
  mkdirSync(join(author, '.kehikot/try'), { recursive: true })
  git(root, 'init', '-q', '-b', 'main', author)
  writeFileSync(join(author, '.kehikot/try/recipe.json'), RECIPE)
  writeFileSync(join(author, '.gitignore'), `${IGNORED.join('\n')}\n`)
  writeFileSync(join(author, 'lock'), 'main\n')
  git(author, 'add', '-A')
  git(author, 'commit', '-qm', 'main')
  git(root, 'init', '-q', '--bare', '-b', 'main', bare)
  git(author, 'push', '-q', bare, 'main')
  git(root, 'clone', '-q', bare, top)

  /** Push a commit to change `n` whose lockfile says `lock`, with these files too, as its author does. Answers its head. */
  const push = (n: number, lock: string, files: Record<string, string> = {}): string => {
    git(author, 'checkout', '-q', '-B', `c${n}`, 'main')
    writeFileSync(join(author, 'lock'), `${lock}\n`)
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(author, path)), { recursive: true })
      writeFileSync(join(author, path), text)
    }
    git(author, 'add', '-Af', '.')
    git(author, 'commit', '-qm', lock)
    git(author, 'push', '-qf', bare, `HEAD:refs/pull/${n}/head`)
    return git(author, 'rev-parse', 'HEAD')
  }

  const ran: string[][] = []
  const started: string[] = []
  const gates: { when(line: string): boolean; pass(): Promise<void> }[] = []
  /** Each worktree's git operations that change it, to see that no two overlap. */
  const busy = new Map<string, number>()
  let overlapped = false
  const real = realSystem()
  /** What the app does in its folder as it starts, before it answers. */
  const app: { starts(dir: string): void } = { starts: () => {} }
  const system: System = {
    ...real,
    async run(argv, options): Promise<Ran> {
      ran.push([...argv])
      if (argv[0] === 'git' && argv.includes('remote')) return { code: 0, out: 'origin\tgit@github.com:Jalez/app.git (fetch)\n', err: '' }
      const line = argv.join(' ')
      const changes = argv[0] === 'git' && (argv.includes('checkout') || argv.includes('fetch'))
      const at = `${options.cwd} ${argv.includes('fetch') ? 'fetch' : 'checkout'}`
      if (changes) {
        if ((busy.get(at) ?? 0) > 0) overlapped = true
        busy.set(at, (busy.get(at) ?? 0) + 1)
      }
      try {
        for (const one of gates) {
          if (!one.when(line)) continue
          const gone = new Promise<'gone'>((done) => options.signal?.addEventListener('abort', () => done('gone')))
          if ((await Promise.race([one.pass(), gone])) === 'gone') return { code: 1, out: '', err: 'stopped' }
        }
        return await real.run(argv, options)
      } finally {
        if (changes) busy.set(at, busy.get(at)! - 1)
      }
    },
    start(line, { cwd }): Child {
      started.push(line)
      app.starts(cwd)
      const script = /sh '?([^' ]+\.sh)'?/.exec(line)![1]!
      writeFileSync(script.replace(/\.sh$/, '.port'), '6000')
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
  const said: string[] = []
  /** What the host's tracker reading answers for some refs: nothing, until a test says otherwise. */
  const tracker: { answer(refs: readonly string[]): Promise<unknown> } = { answer: async () => null }
  const tries = new Tries({ system, queue: async () => null, readyWithinMs: 2_000, said: (line) => void said.push(line), reading: (_project, refs) => tracker.answer(refs) })
  const tree = (n: number) => join(`${top}-worktrees.noindex`, `try-gh-${n}`)
  return {
    root, top, push, ran, started, system, tries, said, tracker, tree, app,
    key: Tries.key(top, 'main'),
    head: (n: number) => git(tree(n), 'rev-parse', 'HEAD'),
    marker: (n: number) => execFileSync('sh', ['-c', `cat ${join(root, 'scratch')}/*/try-gh-${n}/installed`], { encoding: 'utf8' }).trim(),
    gitRan: (word: string) => ran.filter((argv) => argv[0] === 'git' && argv.includes(word)).length,
    hold: (when: (line: string) => boolean) => {
      const one = gate()
      gates.push({ when, pass: one.pass })
      return one
    },
    overlapped: () => overlapped,
    /** Wait until something is so, at most two seconds. */
    until: async (so: () => boolean) => {
      for (let tries = 0; tries < 200 && !so(); tries++) await Bun.sleep(10)
      if (!so()) throw new Error('it never came')
    },
    /** Forget what ran so far. */
    clear: () => (ran.splice(0), started.splice(0), void 0),
  }
}

export const change = (number: number, headSha?: string, lastPushAt?: string): Change => ({
  ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo: 'Jalez/app', number, title: `Change ${number}`, url: '', state: 'open',
  ...(headSha ? { headSha } : {}),
  ...(lastPushAt ? { lastPushAt } : {}),
})

/** Tried once and stopped: its worktree is warm at its first head. */
export async function tried(here: ReturnType<typeof computer>, ...numbers: number[]) {
  for (const n of numbers) {
    here.push(n, `first-${n}`)
    await here.tries.try(here.top, 'main', change(n))
    const { phase, why } = here.tries.state(here.key)
    if (phase !== 'running') throw new Error(`not running: ${phase} ${why}`)
  }
  here.tries.stop(here.key)
  /* Its process ends, and what it left is looked at. */
  await Bun.sleep(1)
  await here.tries.settled()
  here.clear()
}
