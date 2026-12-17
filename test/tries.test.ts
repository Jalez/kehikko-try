import { describe, expect, test } from 'bun:test'

import type { Change } from '../engine/refs.ts'
import type { Child, Ran, System } from '../server/system.ts'
import { Tries, type QueueLines } from '../server/tries.ts'
import { quoted } from '../server/quote.ts'

/**
 * The engine against a computer in memory: a git that answers what the engine asks, files in a map, and processes
 * that say their port and answer at once (or exit when told to).
 */

const TOP = '/p/app'
const change: Change = { ref: 'gh#7', tracker: 'github', host: 'github.com', repo: 'Jalez/app', number: 7, title: 'Seven', url: '', state: 'open' }

const RECIPE = JSON.stringify({
  version: 1,
  install: ['bun install --frozen-lockfile'],
  processes: [
    { name: 'api', start: 'bun run api.ts' },
    { name: 'web', start: 'bunx vite --port "$PORT"', env: { HOST_PORT: '{port:api}' } },
  ],
  views: [{ name: 'App', process: 'web' }],
})

function fake(options: { recipe?: string | null; packageJson?: string; exitOn?: string; heads?: Record<string, string>; ignored?: boolean; managers?: Record<string, string>; tools?: string[]; installExit?: number; refuseLease?: string; extra?: Record<string, string> } = {}) {
  const managers: Record<string, string> = options.managers ?? {}
  const installExit = options.installExit ?? 0
  const files = new Map<string, string>()
  const folders = new Map<string, number>()
  const ran: { argv: string[]; cwd: string; env?: Record<string, string> }[] = []
  const started: { line: string; env: Record<string, string>; child: Child & { end(code: number): void } }[] = []
  let clock = 1_000
  const watchers: (() => void)[] = []
  const signals: { pipe: string; text: string }[] = []
  const refuseLease = options.refuseLease ?? null
  let stopped = 0
  const ignored = options.ignored ?? false
  let port = 5280
  const heads = options.heads ?? { 7: 'a'.repeat(40), 8: 'b'.repeat(40), 9: 'c'.repeat(40) }
  const addTree = (dir: string, sha: string) => {
    folders.set(dir, clock++)
    files.set(`${dir}/.git`, 'gitdir: x')
    files.set(`${dir}/HEAD`, sha)
    if (options.recipe !== null) files.set(`${dir}/.kehikot/try/recipe.json`, options.recipe ?? RECIPE)
    if (options.packageJson) files.set(`${dir}/package.json`, options.packageJson)
    for (const name of options.tools ?? []) files.set(`${dir}/${name}`, '[tools]')
    for (const [name, text] of Object.entries(options.extra ?? {})) {
      files.set(`${dir}/${name}`, text)
      const parts = name.split('/')
      for (let at = 1; at < parts.length; at++) folders.set(`${dir}/${parts.slice(0, at).join('/')}`, clock)
    }
  }
  const system: System = {
    async run(argv, options): Promise<Ran> {
      const { cwd, env } = options
      ran.push({ argv: [...argv], cwd, ...(env ? { env } : {}) })
      const [cmd, ...args] = argv
      const yes = (out = ''): Ran => ({ code: 0, out, err: '' })
      if (cmd === 'touch') return (folders.set(args[0]!, clock++), yes())
      if (cmd === 'sh' && /^command -v /.test(args[1] ?? '')) {
        const name = args[1]!.slice('command -v '.length)
        return managers?.[name] ? yes(`${managers[name]}\n`) : { code: 1, out: '', err: '' }
      }
      if (cmd === 'sh') {
        options.line?.('Resolving dependencies')
        options.line?.(installExit ? 'error: lockfile had changes, but lockfile is frozen' : 'installed 3 packages')
        return installExit ? { code: installExit, out: '', err: 'frozen' } : yes('installed')
      }
      if (cmd !== 'git') return yes()
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return yes(TOP)
      if (args[0] === 'check-ignore') return { code: ignored ? 0 : 1, out: '', err: '' }
      if (args[0] === 'remote') return yes('origin\tgit@github.com:Jalez/app.git (fetch)\norigin\tgit@github.com:Jalez/app.git (push)')
      if (args[0] === 'fetch') return yes()
      if (args[0] === 'rev-parse' && args[1] === '--verify') return args[3] === 'refs/heads/space/auth^{commit}' ? yes('d'.repeat(40)) : { code: 1, out: '', err: '' }
      if (args[0] === 'rev-parse') return yes(heads[/(\d+)$/.exec(args[1]!)![1]!] ?? 'f'.repeat(40))
      if (args[0] === 'worktree' && args[1] === 'add') return (addTree(args[4]!, args[5]!), yes())
      if (args[0] === 'worktree' && args[1] === 'remove') {
        folders.delete(args[3]!)
        for (const key of [...files.keys()]) if (key.startsWith(`${args[3]}/`)) files.delete(key)
        return yes()
      }
      if (args[0] === 'checkout') return (files.set(`${cwd}/HEAD`, args[3]!), yes())
      return yes()
    },
    start(line, { env, line: say }) {
      let end: (code: number | null) => void = () => {}
      const exited = new Promise<number | null>((done) => (end = done))
      const script = /sh '?([^' ]+\.sh)'?/.exec(line)![1]!
      const portFile = script.replace(/\.sh$/, '.port')
      /* One lease for every process (2.170.0): the supervisor says its ports, unless the queue refuses. */
      const many = /--ports (\d+)/.exec(line)
      if (many) {
        const child = { pid: 1, exited, stop: () => end(null), end: (code: number) => end(code) }
        started.push({ line, env, child })
        if (refuseLease) {
          say(refuseLease)
          void Promise.resolve().then(() => end(75))
        } else files.set(script.replace(/try\.sh$/, 'ports'), Array.from({ length: Number(many[1]) }, (_, at) => port + at).join(' '))
        return child
      }
      const child = {
        pid: 1,
        exited,
        stop: () => end(null),
        end: (code: number) => end(code),
      }
      started.push({ line, env, child })
      files.set(portFile, String(port++))
      return child
    },
    answers: async () => true,
    freePort: async () => 6000,
    pause: async () => {
      clock += 500
    },
    signal: (pipe, text) => (signals.push({ pipe, text }), true),
    watch: (_paths, heard) => {
      watchers.push(heard)
      return () => void (stopped += 1)
    },
    read: (path) => files.get(path) ?? null,
    write: (path, text) => void files.set(path, text),
    exists: (path) => files.has(path) || folders.has(path),
    leadsOut: () => null,
    real: (path) => path,
    folder: (path) => void (folders.has(path) || folders.set(path, clock)),
    remove: (path) => {
      files.delete(path)
      folders.delete(path)
    },
    folders: (path) => [...folders.entries()].filter(([dir]) => dir.startsWith(`${path}/`) && !dir.slice(path.length + 1).includes('/')).map(([dir, at]) => ({ name: dir.slice(path.length + 1), at })),
    scratchBase: '/tmp/kehikot-try',
    now: () => clock,
    env: { PATH: '/usr/bin', HOME: '/Users/real', KEHIKOT_ORIGINS: 'http://127.0.0.1:4181', GH_TOKEN: 'secret' },
  }
  return { system, files, folders, ran, started, watchers, signals, stopped: () => stopped }
}

const QUEUE: QueueLines = { name: 'Queue', lease: "q lease dev --label {label} -- sh -c {command}", install: 'q run --kind task -- {command}' }

function engine(computer: ReturnType<typeof fake>, queue: QueueLines | null = QUEUE) {
  const told: string[] = []
  const reports: { project: string; kehikko: string; text: string }[] = []
  const tries = new Tries({
    system: computer.system,
    queue: async () => queue,
    changed: (key) => told.push(key),
    readyWithinMs: 5_000,
    report: async (project, kehikko, text) => (reports.push({ project, kehikko, text }), { sent: true, why: '' }),
  })
  return { tries, told, reports }
}

const KEY = Tries.key(TOP, 'main')

describe('a try', () => {
  test('fetches the head into a ref of its own, checks it out detached, installs, starts each process on its lease, and runs', async () => {
    const computer = fake()
    const { tries, told } = engine(computer)
    await tries.try(TOP, 'main', change)
    const state = tries.state(KEY)
    expect(state.phase).toBe('running')
    expect(state.sha).toBe('a'.repeat(40))
    expect(state.views).toEqual([{ name: 'App', url: 'http://127.0.0.1:5281/' }])
    const git = computer.ran.filter((one) => one.argv[0] === 'git').map((one) => one.argv.slice(1).join(' '))
    expect(git).toContain('fetch --quiet --no-tags --no-write-fetch-head origin +refs/pull/7/head:refs/kehikot-try/gh-7')
    expect(git).toContain(`worktree add --quiet --detach ${TOP}-worktrees.noindex/try-gh-7 ${'a'.repeat(40)}`)
    /* Nothing commits or pushes. */
    expect(git.some((line) => /^(commit|push)\b/.test(line))).toBe(false)
    /* The install goes through the queue's install line, in the person's own environment. */
    const install = computer.ran.find((one) => one.argv[0] === 'sh' && String(one.argv[2]).includes('bun install'))!
    expect(install.argv[2]).toBe("q run --kind task -- sh -c 'bun install --frozen-lockfile'")
    expect(install.env?.HOME).toBe('/Users/real')
    /* Each process in the lease line, the line in this module's own environment (where it finds the queue). */
    expect(computer.started.map((one) => one.line)).toEqual([
      expect.stringMatching(/^q lease dev --label 'Try #7 Seven · api' -- sh -c 'sh .*api\.sh'$/),
      expect.stringMatching(/^q lease dev --label 'Try #7 Seven · web' -- sh -c 'sh .*web\.sh'$/),
    ])
    expect(told.length).toBeGreaterThan(3)
  })

  test('each process runs on scratch: its script holds the scratch home, no host wiring, no token, and the ports of those before it', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const web = [...computer.files.entries()].find(([path]) => path.endsWith('/run/web.sh'))![1]
    expect(web).toContain("HOME=/tmp/kehikot-try/")
    expect(web).toContain('KEHIKOT_MODULES_DIR=/tmp/kehikot-try/')
    expect(web).toContain('HOST_PORT=5280')
    expect(web).toContain('PORT="$PORT"')
    expect(web).not.toContain('GH_TOKEN')
    expect(web).not.toContain('KEHIKOT_ORIGINS')
    expect(web).toContain('exec env -i ')
  })

  test('installs once per commit: a second Try at the same head does not install again', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const installs = () => computer.ran.filter((one) => one.argv[0] === 'sh' && String(one.argv[2]).includes('bun install')).length
    expect(installs()).toBe(1)
    await tries.try(TOP, 'main', change)
    expect(installs()).toBe(1)
    /* The second moved the warm worktree rather than adding one. */
    expect(computer.ran.filter((one) => one.argv.join(' ').includes('worktree add')).length).toBe(1)
  })

  test('a switch stops what ran; two are kept warm and the oldest is removed', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const first = computer.started.slice()
    await tries.try(TOP, 'main', { ...change, ref: 'gh#8', number: 8 })
    expect(await Promise.race([first[0]!.child.exited, Promise.resolve('running')])).toBeNull()
    await tries.try(TOP, 'main', { ...change, ref: 'gh#9', number: 9 })
    const removed = computer.ran.filter((one) => one.argv.join(' ').includes('worktree remove')).map((one) => one.argv.at(-1))
    expect(removed).toEqual([`${TOP}-worktrees.noindex/try-gh-7`])
    expect(tries.state(KEY).warm).toEqual(['try-gh-9', 'try-gh-8'])
  })

  test('Stop stops every process and keeps the worktree', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    tries.stop(KEY, 'Stopped.')
    expect(tries.state(KEY).phase).toBe('stopped')
    for (const one of computer.started) expect(await one.child.exited).toBeNull()
    expect(computer.ran.some((one) => one.argv.join(' ').includes('worktree remove'))).toBe(false)
  })

  test('a process that exits on its own fails the run and stops the others', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    computer.started[0]!.child.end(1)
    await Bun.sleep(0)
    const state = tries.state(KEY)
    expect(state.phase).toBe('failed')
    expect(state.why).toContain('api stopped (exit 1)')
    expect(await computer.started[1]!.child.exited).toBeNull()
  })

  test('without a queue that leases, a free port, said in the log', async () => {
    const computer = fake()
    const { tries } = engine(computer, null)
    await tries.try(TOP, 'main', change)
    expect(computer.started[0]!.line).toMatch(/^PORT=6000 sh /)
    expect(tries.state(KEY).log.join('\n')).toContain('No work queue here leases ports')
    /* And the install runs directly. */
    expect(computer.ran.find((one) => one.argv[0] === 'sh' && String(one.argv[2]).includes('bun install'))!.argv[2]).toBe('bun install --frozen-lockfile')
  })

  test('a change from another repository is refused before anything is fetched', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', { ...change, repo: 'Someone/else' })
    expect(tries.state(KEY).phase).toBe('failed')
    expect(tries.state(KEY).why).toContain('not a clone of it')
    expect(computer.ran.some((one) => one.argv[1] === 'fetch')).toBe(false)
  })
})

describe('the space’s own branch (protocol 2.166.0)', () => {
  test('tried as it is in the repository: nothing fetched, its own worktree, kept warm like a change', async () => {
    const { branchTarget } = await import('../engine/refs.ts')
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', branchTarget('space/auth', 'Auth'))
    const state = tries.state(KEY)
    expect(state.phase).toBe('running')
    expect(state.sha).toBe('d'.repeat(40))
    const git = computer.ran.filter((one) => one.argv[0] === 'git').map((one) => one.argv.slice(1).join(' '))
    expect(git.some((line) => line.startsWith('fetch'))).toBe(false)
    expect(git).toContain(`worktree add --quiet --detach ${TOP}-worktrees.noindex/try-br-space-auth ${'d'.repeat(40)}`)
    expect(state.warm).toEqual(['try-br-space-auth'])
  })

  test('a branch that is not there fails with why', async () => {
    const { branchTarget } = await import('../engine/refs.ts')
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', branchTarget('space/gone', 'Gone'))
    expect(tries.state(KEY).phase).toBe('failed')
    expect(tries.state(KEY).why).toContain('There is no branch space/gone')
  })
})

describe('the starting phase, live (Jalez/kehikko#773)', () => {
  test('every step is in the steps and the log as it happens, install output line by line, and the plan is known once the recipe is', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const state = tries.state(KEY)
    expect(state.steps.map((one) => one.key)).toEqual(['fetch', 'checkout:new', 'install:0:cold', 'process:api', 'process:web'])
    expect(state.steps.every((one) => one.endedAt !== null)).toBe(true)
    expect(state.plan.map((one) => one.key)).toEqual(['fetch', 'checkout:new', 'install:0:cold', 'process:api', 'process:web'])
    expect(state.log).toContain('→ Installing: bun install --frozen-lockfile')
    expect(state.log).toContain('installed 3 packages')
    expect(state.log.some((one) => one.includes('waiting for http://127.0.0.1:5280/ to answer'))).toBe(true)
  })

  test('each step’s time is kept for the repository; the next try starts with the plan and the usual times', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const stored = [...computer.files.entries()].find(([path]) => path.endsWith('/timings.json'))
    expect(stored).toBeDefined()
    const read = JSON.parse(stored![1]) as { repos: Record<string, { steps: Record<string, number[]>; plan: unknown[] }> }
    const repo = Object.values(read.repos)[0]!
    expect(Object.keys(repo.steps).sort()).toEqual(['checkout:new', 'fetch', 'install:0:cold', 'process:api', 'process:web'])
    expect(repo.plan.length).toBe(5)
    await tries.try(TOP, 'main', { ...change, ref: 'gh#8', number: 8 })
    const second = tries.state(KEY)
    expect(Object.keys(second.expected).length).toBeGreaterThan(0)
  })
})

describe('recipes, more (Jalez/kehikko#773)', () => {
  test('kehikot.try.json at the root is a recipe too', async () => {
    const computer = fake({ recipe: null })
    computer.files.set(`${TOP}-worktrees.noindex/try-gh-7/kehikot.try.json`, RECIPE)
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    expect(tries.state(KEY).phase).toBe('running')
  })

  test('kept for the person: written to Try it’s own store, never the repository, and read on the next try', async () => {
    const computer = fake({ recipe: null, packageJson: JSON.stringify({ scripts: { dev: 'vite' } }) })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    expect(await tries.accept(TOP, 'main', 'mine')).toBeNull()
    const kept = [...computer.files.keys()].find((path) => path.includes('/try/recipes/'))
    expect(kept).toBeDefined()
    expect(computer.files.has(`${TOP}/.kehikot/try/recipe.json`)).toBe(false)
    expect(tries.state(KEY).phase).toBe('running')
  })

  test('written to the repository: kehikot.try.json where it ignores .kehikot/', async () => {
    const computer = fake({ recipe: null, packageJson: JSON.stringify({ scripts: { dev: 'vite' } }), ignored: true })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    expect(await tries.accept(TOP, 'main', 'repository')).toBeNull()
    expect(computer.files.get(`${TOP}/kehikot.try.json`)).toContain('"version": 1')
    expect(computer.files.has(`${TOP}/.kehikot/try/recipe.json`)).toBe(false)
  })

  test('a recipe written after the press is noticed and said, never run on its own; the watch stops with the next try', async () => {
    const computer = fake({ recipe: null })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    expect(tries.state(KEY).found).toBe(false)
    computer.files.set(`${TOP}/kehikot.try.json`, RECIPE)
    for (const heard of computer.watchers) heard()
    expect(tries.state(KEY).found).toBe(true)
    expect(tries.state(KEY).phase).toBe('needs-recipe')
    expect(computer.started).toEqual([])
    await tries.try(TOP, 'main', change)
    expect(computer.stopped()).toBe(1)
    expect(tries.state(KEY).phase).toBe('running')
  })
})

describe('the environment (Jalez/kehikko#773, part 3)', () => {
  const CACHED = JSON.stringify({ ...JSON.parse(RECIPE), cache: ['TURBO_CACHE_DIR'], files: [{ name: 'Admin credentials', path: '{scratch}/home/.app/admin.txt' }] })

  test('a pinned repository runs its installs and processes through mise, with its data the person’s and the checkout trusted', async () => {
    const computer = fake({ managers: { mise: '/opt/mise/bin/mise' }, tools: ['mise.toml'] })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    expect(tries.state(KEY).phase).toBe('running')
    const install = computer.ran.find((one) => one.argv[0] === 'sh' && String(one.argv[2]).includes('bun install'))!
    expect(install.argv[2]).toContain("/opt/mise/bin/mise exec -- sh -c '\\''bun install --frozen-lockfile'\\''")
    expect(install.env?.MISE_TRUSTED_CONFIG_PATHS).toBe(`${TOP}-worktrees.noindex/try-gh-7`)
    const web = [...computer.files.entries()].find(([path]) => path.endsWith('/run/web.sh'))![1]
    expect(web).toContain('/opt/mise/bin/mise exec -- sh -c')
    expect(web).toContain('MISE_DATA_DIR=/Users/real/.local/share/mise')
    expect(tries.state(KEY).log.some((one) => one.startsWith('Lines run through mise'))).toBe(true)
  })

  test('a build cache is a shared folder per repository, in the installs and the processes; named files and the data folder are said', async () => {
    const computer = fake({ recipe: CACHED })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const state = tries.state(KEY)
    const install = computer.ran.find((one) => one.argv[0] === 'sh' && String(one.argv[2]).includes('bun install'))!
    expect(install.env?.TURBO_CACHE_DIR).toMatch(/\/try\/cache\/[0-9a-f]{12}\/turbo_cache_dir$/)
    const web = [...computer.files.entries()].find(([path]) => path.endsWith('/run/web.sh'))![1]
    expect(web).toContain(`TURBO_CACHE_DIR=${quoted(install.env!.TURBO_CACHE_DIR!)}`)
    expect(state.files).toEqual([{ name: 'Admin credentials', path: `${state.data}/home/.app/admin.txt` }])
    expect(state.data).toMatch(/\/scratch$/)
  })
})

describe('a failure told to the kehikko’s agent (Jalez/kehikko#777)', () => {
  test('an install that fails: its step, exit code and lines are kept, and the agent at that kehikko is told once', async () => {
    const computer = fake({ installExit: 1 })
    const { tries, reports } = engine(computer)
    await tries.try(TOP, 'main', change)
    await Bun.sleep(0)
    const state = tries.state(KEY)
    expect(state.phase).toBe('failed')
    expect(state.failure).toMatchObject({ key: 'install:0:cold', label: 'Installing: bun install --frozen-lockfile', exit: 1 })
    expect(state.failure!.lines).toContain('error: lockfile had changes, but lockfile is frozen')
    expect(state.recipe?.from).toBe('branch')
    expect(reports.length).toBe(1)
    expect(reports[0]).toMatchObject({ project: TOP, kehikko: 'main' })
    expect(reports[0]!.text).toContain('(exit 1)')
    expect(state.reported).toEqual({ by: 'auto', outcome: 'sent', why: '' })
  })

  test('never twice for one failure; the person’s Fix with agent sends it again', async () => {
    const computer = fake({ installExit: 1 })
    const { tries, reports } = engine(computer)
    await tries.try(TOP, 'main', change)
    await Bun.sleep(0)
    tries.seen(KEY, true)
    await Bun.sleep(0)
    expect(reports.length).toBe(1)
    expect(await tries.reportNow(KEY)).toBeNull()
    expect(reports.length).toBe(2)
    expect(tries.state(KEY).reported?.by).toBe('person')
  })

  test('a process that exits on its own is reported once, with its own lines', async () => {
    const computer = fake()
    const { tries, reports } = engine(computer)
    await tries.try(TOP, 'main', change)
    computer.started[0]!.child.end(1)
    await Bun.sleep(0)
    await Bun.sleep(0)
    expect(tries.state(KEY).failure).toMatchObject({ key: 'process:api', exit: 1 })
    expect(reports.length).toBe(1)
  })

  test('no kehikko: nobody to tell, said; nothing is started on a report', async () => {
    const computer = fake({ installExit: 2 })
    const { tries, reports } = engine(computer)
    await tries.try(TOP, null, change)
    await Bun.sleep(0)
    expect(reports.length).toBe(0)
    expect(tries.state(Tries.key(TOP, null)).reported?.outcome).toBe('declined')
    expect(computer.started).toEqual([])
  })
})

describe('one lease for the whole try (Jalez/kehikko#779)', () => {
  const ONE: QueueLines = { name: 'Queue', lease: 'q lease dev --label {label} --ports {ports} {person} -- sh -c {command}', personFlag: '--person', install: 'q run --kind task -- {command}' }

  test('every process in ONE lease with as many ports as they need, the person’s with the host’s pass; started in order, each after the one before answers', async () => {
    const computer = fake()
    const { tries } = engine(computer, ONE)
    const pass = 'P'.repeat(32)
    await tries.try(TOP, 'main', change, pass)
    const state = tries.state(KEY)
    expect(state.phase).toBe('running')
    expect(computer.started.length).toBe(1)
    expect(computer.started[0]!.line).toMatch(new RegExp(`^q lease dev --label 'Try #7 Seven' --ports 2 --person ${pass} -- sh -c 'sh .*try\\.sh'$`))
    expect(computer.signals.map((one) => one.text.split(' ')[0])).toEqual(['api', 'web', 'end'])
    expect(state.views).toEqual([{ name: 'App', url: 'http://127.0.0.1:5281/' }])
    const web = [...computer.files.entries()].find(([path]) => path.endsWith('/run/web.sh'))![1]
    expect(web).toContain('HOST_PORT=5280')
    expect(web).toContain('PORT=5281 sh -c')
    expect(state.takes).toBe('2 ports in one Queue lease, as yours (not counted against agents)')
    expect(state.log).toContain('Takes 2 ports in one Queue lease, as yours (not counted against agents).')
  })

  test('without the host’s pass the lease is not claimed as the person’s, and Try it says so', async () => {
    const computer = fake()
    const { tries } = engine(computer, ONE)
    await tries.try(TOP, 'main', change)
    expect(computer.started[0]!.line).not.toContain('--person')
    expect(tries.state(KEY).takes).toBe('2 ports in one Queue lease')
  })

  test('a lease the queue refuses fails the try with the queue’s own words, told once', async () => {
    const computer = fake({ refuseLease: 'kehikot-queue: All 1 dev-server slots are taken (agent dev on port 5280).' })
    const { tries, reports } = engine(computer, ONE)
    await tries.try(TOP, 'main', change)
    await Bun.sleep(0)
    const state = tries.state(KEY)
    expect(state.phase).toBe('failed')
    expect(state.failure).toMatchObject({ key: 'lease', exit: 75 })
    expect(state.why).toContain('All 1 dev-server slots are taken')
    expect(reports.length).toBe(1)
  })

  test('a process that ends ends the try, named with its exit code', async () => {
    const computer = fake()
    const { tries } = engine(computer, ONE)
    await tries.try(TOP, 'main', change)
    const web = [...computer.files.keys()].find((path) => path.endsWith('/run/web.sh'))!
    computer.files.set(`${web}.exit`, '1')
    computer.started[0]!.child.end(143)
    await Bun.sleep(0)
    expect(tries.state(KEY).failure).toMatchObject({ key: 'process:web', exit: 1 })
  })

  test('what it takes, in words, for each kind of queue', async () => {
    const { takesSaid } = await import('../server/tries.ts')
    expect(takesSaid(3, ONE)).toBe('3 ports in one Queue lease, as yours (not counted against agents)')
    expect(takesSaid(3, QUEUE)).toBe('3 ports, one Queue lease each (this Queue leases one port per lease)')
    expect(takesSaid(1, null)).toBe('1 port, free ones (no work queue leases ports here)')
  })
})

describe('no recipe', () => {
  test('a draft is offered, nothing runs; accepting writes it to the person’s checkout and tries', async () => {
    const computer = fake({ recipe: null, packageJson: JSON.stringify({ scripts: { dev: 'vite' } }) })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const state = tries.state(KEY)
    expect(state.phase).toBe('needs-recipe')
    expect(state.draft?.recipe.processes[0]!.start).toContain('--port "$PORT"')
    expect(computer.started).toEqual([])
    expect(computer.ran.some((one) => one.argv[0] === 'sh' && String(one.argv[2]).includes('bun install'))).toBe(false)
    expect(await tries.accept(TOP, 'main')).toBeNull()
    expect(computer.files.get(`${TOP}/.kehikot/try/recipe.json`)).toContain('"version": 1')
    expect(tries.state(KEY).phase).toBe('running')
  })

  test('several apps: the draft asks which, and accepting needs the answer', async () => {
    const computer = fake({
      recipe: null,
      packageJson: JSON.stringify({ workspaces: ['apps/*'], scripts: { dev: 'turbo dev' } }),
      extra: { 'bun.lock': '', 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { dev: 'vite' } }), 'apps/api/package.json': JSON.stringify({ name: 'api', scripts: { dev: 'bun run --watch server.ts' } }) },
    })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const draft = tries.state(KEY).draft!
    expect(draft.question?.choices.map((one) => one.label)).toEqual(['api (apps/api)', 'web (apps/web)'])
    expect(await tries.accept(TOP, 'main', 'mine')).toStartWith('Answer first:')
    expect(computer.started).toEqual([])
    expect(await tries.accept(TOP, 'main', 'mine', 1)).toBeNull()
    const kept = [...computer.files.entries()].find(([path]) => path.endsWith('.json') && path.includes('/recipes/'))!
    expect(kept[1]).toContain('cd apps/web && bun run dev -- --host 127.0.0.1 --port \\"$PORT\\" --strictPort')
    expect(tries.state(KEY).phase).toBe('running')
  })

  test('an agent’s proposal is shown in place of the draft; it never runs on its own', async () => {
    const computer = fake({ recipe: null, packageJson: JSON.stringify({ scripts: { dev: 'vite' } }) })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const recipe = { version: 1 as const, install: ['bun install'], processes: [{ name: 'app', start: 'bun run dev -- --port "$PORT"', port: 'PORT', env: {}, ready: '/' }], views: [], data: [], cache: [], files: [] }
    expect(await tries.propose(TOP, recipe, 'The draft froze a stale lockfile')).toContain('in place of the draft')
    expect(tries.state(KEY).draft?.from).toBe('An agent proposed this: The draft froze a stale lockfile.')
    expect(tries.state(KEY).phase).toBe('needs-recipe')
    expect(computer.started).toEqual([])
    /* Kept: the next try of this repository offers it too. */
    await tries.try(TOP, 'main', change)
    expect(tries.state(KEY).draft?.recipe.install).toEqual(['bun install'])
  })

  test('a failure the lines explain offers its fix; one press writes it where the recipe was read and tries again', async () => {
    const computer = fake({ recipe: null, installExit: 1 })
    computer.files.set(`${TOP}/.kehikot/try/recipe.json`, RECIPE)
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    await Bun.sleep(0)
    const state = tries.state(KEY)
    expect(state.phase).toBe('failed')
    expect(state.fixes.map((one) => one.label)).toEqual(['Install without a frozen lockfile'])
    expect(await tries.fix(TOP, 'main', 0)).toBeNull()
    expect(JSON.parse(computer.files.get(`${TOP}/.kehikot/try/recipe.json`)!).install).toEqual(['bun install'])
  })

  test('the branch’s own recipe is not rewritten: no fix offered for it', async () => {
    const computer = fake({ installExit: 1 })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    await Bun.sleep(0)
    expect(tries.state(KEY).fixes).toEqual([])
    expect(await tries.fix(TOP, 'main', 0)).toBe('There is no such fix to take.')
  })

  test('nothing to draft from: says so', async () => {
    const computer = fake({ recipe: null })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    expect(tries.state(KEY).phase).toBe('needs-recipe')
    expect(tries.state(KEY).draft).toBeNull()
    expect(await tries.accept(TOP, 'main')).toBe('There is no draft to accept.')
  })

  test('a recipe that does not read fails with why', async () => {
    const computer = fake({ recipe: '{"version":1}' })
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    expect(tries.state(KEY).phase).toBe('failed')
    expect(tries.state(KEY).why).toContain('does not read')
  })
})

describe('new commits', () => {
  test('seen marks them, and restarts nothing', async () => {
    const computer = fake()
    const { tries } = engine(computer)
    await tries.try(TOP, 'main', change)
    const before = computer.started.length
    tries.seen(KEY, true)
    expect(tries.state(KEY).moved).toBe(true)
    expect(tries.state(KEY).phase).toBe('running')
    expect(computer.started.length).toBe(before)
  })
})
