import { execFileSync } from 'node:child_process'
import { get } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { act, cleanup, render, type RenderResult } from '@testing-library/react'
import { HOST_ENV } from 'kehikot-module-protocol/serve'

import { TICKET, answer, checkoutsOf, stream, tell, tellProject, useTries } from '../doors.ts'
import { IDLE, type TryState } from '../engine/state.ts'
import { Screen, type Server } from '../src/app.tsx'
import type { Host } from '../src/wire/use-kehikot.ts'
import { realSystem } from '../server/system.ts'
import { Tries } from '../server/tries.ts'
import { and, feature, given, scenario, then, when, type World } from './dsl.ts'

/**
 * Try it with nothing picked: the space's own worktree, run where it is. End to end: the real page and the real doors,
 * a real git repository with a worktree made for a space the way the host makes one, a real app process on a free port,
 * and a stand-in host that answers what the host answers (`checkouts.list`). Only the person's screen is a test DOM.
 */

/** The app under test: it answers with `page.txt` as it is in the folder it runs in, read at every request, as a dev server does. */
const APP = `Bun.serve({ hostname: '127.0.0.1', port: Number(process.env.PORT), fetch: () => new Response(require('node:fs').readFileSync('page.txt', 'utf8')) })\n`

/** What answers at an address, read with node's own http: the test DOM's `fetch` keeps a page's rules. Null: nothing. */
const read = (url: string) =>
  new Promise<string | null>((done) => {
    get(url, (response) => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => (text += chunk))
      response.on('end', () => done(text))
    }).on('error', () => done(null))
  })

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const SPACES: Record<string, { ids: string[]; name: string; branch: string | null }> = {
  Auth: { ids: ['auth'], name: 'Auth', branch: 'space/auth' },
  Billing: { ids: ['billing'], name: 'Billing', branch: null },
  Root: { ids: [], name: '', branch: null },
}

const row = (number: number) => ({
  ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo: 'owner/app', number, kind: 'change', state: 'open', title: `Change ${number}`, url: '', labels: [], assignees: [], links: [], readAt: '2026-12-18T00:00:00Z',
})

class TryWorld implements World {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'try-here-')))
  project = join(this.root, 'app')
  worktree = join(this.root, 'app-space-auth')
  state: TryState = IDLE
  headers: { id: string; disabled?: string | null }[][] = []
  #host: ReturnType<typeof Bun.serve> | null = null
  #hostBefore: string | undefined
  /** The test DOM's globals this world put the runtime's own in place of, to put back. */
  #before: Record<string, unknown> = {}
  #page: RenderResult | null = null
  #closes: (() => void)[] = []
  said: string[] = []
  /** What the page asked the server to start, in order. */
  started: Record<string, unknown>[] = []
  /** The host's pass for the showing, as the page holds it (`kehikot.visible`, protocol 2.199.0). */
  shownPass = { current: null as string | null }
  space = SPACES.Root!
  selection: string[] = []
  visible = false
  /* The real computer, with Try it's machine-level store and scratch inside this world's folder. */
  press = { current: (_item: string, _value: unknown): string | void => 'The header is not ready.' }
  remote = join(this.root, 'upstream')
  system = realSystem()
  tries = new Tries({
    system: {
      ...this.system,
      // Only the address is a stand-in. Git fetches the actual pull ref from the local upstream.
      run: async (argv, options) => {
        if (argv[0] === 'git' && argv.includes('remote') && options.cwd === this.project) {
          const result = await this.system.run(argv, options)
          return { ...result, out: result.out.replaceAll(this.remote, 'git@github.com:owner/app.git') }
        }
        return this.system.run(argv, options)
      },
      answers: async (url: string) => (await read(url)) !== null,
      scratchBase: join(this.root, 'scratch'),
      env: { ...this.system.env, KEHIKOT_TRY_DIR: join(this.root, 'machine') },
    },
    queue: async () => null,
    checkouts: checkoutsOf,
    changed: tell,
    said: (line: string) => void this.said.push(line),
    told: tellProject,
    readyWithinMs: 20_000,
  })

  async make(): Promise<void> {
    mkdirSync(join(this.project, '.kehikot/try'), { recursive: true })
    writeFileSync(join(this.root, 'app.js'), APP)
    writeFileSync(
      join(this.project, '.kehikot/try/recipe.json'),
      JSON.stringify({ version: 1, install: [], processes: [{ name: 'app', start: `${process.execPath} ${join(this.root, 'app.js')}`, ready: '/' }], views: [{ name: 'App', process: 'app' }] }),
    )
    writeFileSync(join(this.project, 'page.txt'), 'main\n')
    git(this.root, 'init', '-q', '-b', 'main', this.project)
    git(this.project, 'add', '-A')
    git(this.project, 'commit', '-qm', 'main')
    /* The space's worktree, as the host makes one: beside the project, on its own branch. */
    git(this.project, 'worktree', 'add', '-q', '-b', 'space/auth', this.worktree)
    writeFileSync(join(this.worktree, 'page.txt'), 'auth\n')
    git(this.worktree, 'commit', '-qam', 'auth')
    /* The host, answering a server's questions: the worktrees it made for the project's spaces. */
    const made = [{ space: ['auth'], spaceName: 'Auth', repository: '.', folder: this.worktree, branch: 'space/auth', main: this.project, head: null, merged: null, base: null, change: null, madeAt: 0, finished: false }]
    this.#host = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (request) => {
        const asked = (await request.json()) as { method?: string }
        if (asked.method === 'checkouts.list') return Response.json({ ok: true, data: { checkouts: made } })
        if (asked.method === 'services.find') return Response.json({ ok: true, data: { providers: [] } })
        return Response.json({ ok: false, reason: 'failed', error: 'Not in this test.' })
      },
    })
    /* The module's server asks the host with the runtime's own fetch and abort signals (`test/native.ts`), not the test
       DOM's, which keep a page's rules. */
    const native = (globalThis as unknown as { __kehikotNative: Record<string, unknown> }).__kehikotNative
    for (const name of ['fetch', 'AbortController', 'AbortSignal', 'Response', 'Request', 'Headers'] as const) {
      this.#before[name] = (globalThis as Record<string, unknown>)[name]
      Object.defineProperty(globalThis, name, { value: native[name], writable: true, configurable: true })
    }
    this.#hostBefore = process.env[HOST_ENV]
    process.env[HOST_ENV] = `http://127.0.0.1:${this.#host.port}`
    useTries(this.tries)
  }

  /** The doors, as the page reaches them, with its ticket. */
  server(): Server {
    const reply = async (path: string, body: Record<string, unknown>) => (await answer('POST', `/${path}`, new URLSearchParams(), body, TICKET))!
    return {
      follow: (place, heard) => {
        const opened = stream('GET', '/api/events', new URLSearchParams({ project: place.project, ...(place.kehikko ? { kehikko: place.kehikko } : {}) }), (event) => heard(event as TryState), TICKET)
        const close = opened && 'close' in opened ? opened.close : () => {}
        this.#closes.push(close)
        return close
      },
      post: async (path, body) => {
        if (path === 'api/try') this.started.push(body)
        const got = await reply(path, body)
        return got.status === 200 ? null : String((got.body as { error?: string }).error)
      },
      checklist: async () => ({ source: '', standing: null, why: 'None here.' }),
      answerLine: async () => ({ source: '', standing: null, why: 'None here.' }),
      hunks: async () => null,
      file: async () => 'Not in this test.',
    }
  }

  host(): Host {
    return {
      where: 'hosted',
      projectPath: this.project,
      theme: 'light',
      selection: this.selection,
      space: this.space.ids,
      kehikko: 'main',
      trackerAt: null,
      content: [],
      spaceBranch: this.space.branch,
      spaceName: this.space.name,
      visible: this.visible,
      header: (items: unknown[]) => void this.headers.push(items as never),
      request: async (_method: string, params: unknown) => ({ rows: (params as { refs?: string[] }).refs?.map((ref) => row(Number(ref.slice(3)))) ?? [], sources: [], at: '2026-12-18T00:00:00Z' }),
      locate: async () => ({ outcome: 'taken', why: '' }),
      openAddress: async () => ({ outcome: 'shown', why: '' }),
    } as unknown as Host
  }

  #server: Server | null = null
  async draw(): Promise<void> {
    this.#server ??= this.server()
    const screen = <Screen pressRef={this.press} host={this.host()} server={this.#server} shownPass={this.shownPass} />
    await act(async () => {
      if (this.#page) this.#page.rerender(screen)
      else this.#page = render(screen)
      await Bun.sleep(5)
    })
  }

  get text(): string {
    return this.#page?.container.textContent ?? ''
  }

  /** Until the try for this kehikko is in this phase (bounded); its state then. */
  async until(phase: TryState['phase']): Promise<TryState> {
    const key = Tries.key(this.project, 'main')
    for (let at = 0; at < 400; at++) {
      const state = this.tries.state(key)
      if (state.phase === phase) {
        await act(async () => void (await Bun.sleep(5)))
        return state
      }
      if (state.phase === 'failed' && phase !== 'failed') throw new Error(`It failed: ${state.why}`)
      await Bun.sleep(50)
    }
    throw new Error(`It is ${this.tries.state(key).phase}, not ${phase}.`)
  }

  async page(): Promise<string> {
    const state = await this.until('running')
    const view = state.views[0]
    if (!view) throw new Error('No view is up.')
    return ((await read(view.url)) ?? '').trim()
  }

  async end(): Promise<void> {
    for (const close of this.#closes.splice(0)) close()
    this.tries.stopAll()
    await act(async () => cleanup())
    this.#host?.stop(true)
    for (const [name, value] of Object.entries(this.#before)) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
    if (this.#hostBefore === undefined) delete process.env[HOST_ENV]
    else process.env[HOST_ENV] = this.#hostBefore
    /* The app's process goes with the stop; give it a moment before its folder does. */
    await Bun.sleep(100)
    rmSync(this.root, { recursive: true, force: true })
  }
}

const world = async (): Promise<TryWorld> => {
  const made = new TryWorld()
  await made.make()
  return made
}

const show = async (w: TryWorld, space: string) => {
  w.space = SPACES[space]!
  w.visible = true
  await w.draw()
}

const runningAuth = given<TryWorld>('Try it runs the app from the Auth space’s worktree', async (w) => {
  await show(w, 'Auth')
  const said = await w.page()
  if (said !== 'auth') throw new Error(`It answered "${said}". It said:\n${w.tries.state(Tries.key(w.project, 'main')).log.join('\n')}\n${w.said.join('\n')}`)
})

const changes = (w: TryWorld) => git(w.project, 'status', '--porcelain', '--untracked-files=all')

feature<TryWorld>({
  title: 'Trying a picked change or the space’s own worktree',
  about: [
    'With no pull or merge request picked, Try it shows the app as the space’s own worktree has it, run where it is, on scratch data and a port of its own.',
    'At Root, and in a space that has no worktree, that is the project folder. One plain line says which.',
  ],
  file: 'space-worktree',
  world,
  scenarios: [
    scenario('Trying a picked pull request leaves both local copies alone', { covers: ['UC-TRY-1'] }, [
      given('pull request #7 changes the app to say “preview”', w => {
        git(w.root, 'clone', '-q', w.project, w.remote)
        writeFileSync(join(w.remote, 'page.txt'), 'preview\n')
        git(w.remote, 'commit', '-qam', 'preview')
        git(w.remote, 'update-ref', 'refs/pull/7/head', 'HEAD')
        git(w.project, 'remote', 'add', 'origin', w.remote)
      }),
      when('I show Try it in Auth with #7 picked and press Try', async w => {
        w.selection = ['gh#7']
        await show(w, 'Auth')
        await w.draw()
        if (w.started.length) throw new Error('Try started before my press.')
        await act(async () => {
          const why = w.press.current('try', null)
          if (why) throw new Error(why)
        })
      }),
      then('the running app answers “preview” from #7', async w => {
        const said = await w.page()
        if (said !== 'preview' || w.started.length !== 1 || (await w.until('running')).change?.ref !== 'gh#7') {
          throw new Error(`The app answered "${said}" after ${JSON.stringify(w.started)}.`)
        }
      }),
      and('the project still says “main” and the space’s worktree still says “auth”', w => {
        for (const [dir, expected] of [[w.project, 'main'], [w.worktree, 'auth']] as const) {
          const actual = readFileSync(join(dir, 'page.txt'), 'utf8').trim()
          if (actual !== expected) throw new Error(`${dir} says "${actual}".`)
        }
      }),
    ]),
    scenario(
      'Showing Try it with nothing picked starts the app from <where>',
      {
        covers: ['UC-TRY-2'],
        examples: [
          { space: 'Auth', where: 'the space’s worktree', line: 'This space’s worktree, branch space/auth', answers: 'auth' },
          { space: 'Billing', where: 'the project folder', line: 'The project folder, branch main (this space has no worktree)', answers: 'main' },
          { space: 'Root', where: 'the project folder', line: 'The project folder, branch main', answers: 'main' },
        ],
      },
      [
        given('a project whose space Auth has its own worktree on branch space/auth, and whose space Billing has none', () => undefined),
        when('I show Try it in <space> with nothing picked', (w, ex) => show(w, ex.space!)),
        then('the app runs, and answers as <where> has it', async (w, ex) => {
          const said = await w.page()
          if (said !== ex.answers) throw new Error(`It answered "${said}", not "${ex.answers}".`)
        }),
        and('Try it says “<line>”', async (w, ex) => {
          await w.draw()
          const line = ex.line!.replace(/’/g, "'")
          if (!w.text.includes(line)) throw new Error(`The page says: ${w.text.slice(0, 400)}`)
        }),
        and('nothing was written in the project folder', (w) => {
          const left = changes(w)
          if (left) throw new Error(`The project folder changed:\n${left}`)
        }),
      ],
    ),
    scenario('A change in the worktree reaches the running app', { covers: ['UC-TRY-2'] }, [
      runningAuth,
      when('I change a file in the worktree without committing it', (w) => writeFileSync(join(w.worktree, 'page.txt'), 'auth, changed\n')),
      then('the running app answers with the change, without a restart', async (w) => {
        const said = await w.page()
        if (said !== 'auth, changed') throw new Error(`It answered "${said}".`)
        if (readFileSync(join(w.project, 'page.txt'), 'utf8') !== 'main\n') throw new Error('The project folder changed.')
      }),
    ]),
    scenario('Picking a pull request offers it, and clearing the pick goes back to the space’s worktree', { covers: ['UC-TRY-2'] }, [
      runningAuth,
      when('I pick pull request #7', async (w) => {
        w.selection = ['gh#7']
        await w.draw()
        await w.draw()
      }),
      then('Try would try #7, and nothing starts until I press it', async (w) => {
        const tryItem = w.headers.at(-1)?.find((one) => one.id === 'try')
        if (!w.text.includes('#7 Change 7') || tryItem?.disabled !== null) throw new Error(`The page says: ${w.text.slice(0, 300)}`)
        const state = await w.until('running')
        if (!state.change?.local) throw new Error('Something else started.')
      }),
      when('I stop it, then clear the pick', async (w) => {
        await w.server().post('api/stop', { project: w.project, kehikko: 'main' })
        await w.until('stopped')
        w.selection = []
        await w.draw()
      }),
      then('the app runs from the space’s worktree again', async (w) => {
        if ((await w.page()) !== 'auth') throw new Error('It is not the worktree’s app.')
      }),
    ]),
    scenario('The start my showing makes is mine', { covers: ['UC-TRY-2'] }, [
      given('Kehikot hands Try it a pass for my showing of it', (w) => void (w.shownPass.current = 'P'.repeat(32))),
      when('I show Try it in Auth with nothing picked', (w) => show(w, 'Auth')),
      then('it starts with that pass, so its lease is counted as mine', async (w) => {
        await w.until('running')
        const first = w.started[0]
        if (first?.personPass !== 'P'.repeat(32)) throw new Error(`It started with ${JSON.stringify(first?.personPass)}.`)
      }),
      and('the pass is spent: a start after it carries none', async (w) => {
        await w.server().post('api/stop', { project: w.project, kehikko: 'main' })
        await w.until('stopped')
        w.visible = false
        await w.draw()
        w.visible = true
        await w.draw()
        await w.until('running')
        if (w.started.length !== 2 || 'personPass' in w.started[1]!) throw new Error(`The second start carried ${JSON.stringify(w.started[1])}.`)
      }),
    ]),
    scenario('A Stop holds until I show Try it again', { covers: ['UC-TRY-2'] }, [
      runningAuth,
      when('I press Stop', async (w) => {
        await w.server().post('api/stop', { project: w.project, kehikko: 'main' })
        await w.until('stopped')
        await w.draw()
      }),
      then('it stays stopped while Try it is shown', async (w) => {
        await w.draw()
        await Bun.sleep(300)
        await w.until('stopped')
      }),
      when('I leave Try it and show it again', async (w) => {
        w.visible = false
        await w.draw()
        w.visible = true
        await w.draw()
      }),
      then('the app runs from the space’s worktree again', async (w) => {
        if ((await w.page()) !== 'auth') throw new Error('It is not the worktree’s app.')
      }),
    ]),
  ],
})
