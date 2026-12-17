import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { TRACKER_SHOTS_WITHIN_MS } from 'kehikot-module-protocol'

import { SHOTS_REFUSED } from '../engine/shots.ts'
import { IDLE, type TryState } from '../engine/state.ts'
import type { ChecklistSaid } from '../engine/checklist.ts'
import { Screen, type Server } from '../src/app.tsx'
import type { Host } from '../src/wire/use-kehikot.ts'

afterEach(cleanup)

const row = (ref: string, number: number, kind = 'change') => ({
  ref, tracker: 'github', host: 'github.com', repo: 'Jalez/app', number, kind, state: 'open', title: `Change ${number}`, url: '', labels: [], assignees: [], links: [], readAt: '2026-12-10T00:00:00Z',
})

function makeHost(selection: string[], rows: unknown[], held: unknown[] = [], spaceBranch: string | null = null, locateAnswer: unknown = { outcome: 'taken', why: '' }) {
  const located: unknown[] = []
  const headers: unknown[][] = []
  const opened: string[] = []
  const calls: { method: string; params: unknown }[] = []
  const host: Host = {
    where: 'hosted',
    projectPath: '/p/app',
    theme: 'light',
    selection,
    space: [],
    kehikko: 'main',
    trackerAt: null,
    content: [],
    spaceBranch,
    spaceName: 'Auth',
    header: (items: unknown[]) => void headers.push(items),
    request: async (method: string, params: unknown) => (calls.push({ method, params }), { rows: (params as { refs?: unknown }).refs ? rows : held, sources: [], at: '2026-12-10T00:00:00Z' }),
    locate: async (location: unknown) => (located.push(location), locateAnswer),
    openAddress: async (url: string, options?: { slot?: string }) => (opened.push(options?.slot ? `${options.slot} ${url}` : url), { outcome: 'shown', why: '' }),
  } as unknown as Host
  return { host, headers, opened, calls, located }
}

const NO_LIST: ChecklistSaid = { source: 'kehikot.lists', standing: null, why: 'None is chosen.' }

function makeServer(hunks: Record<string, unknown[]> | null = null) {
  const asked: Record<string, unknown>[] = []
  let heard: (state: TryState) => void = () => {}
  const posted: { path: string; body: Record<string, unknown> }[] = []
  const server: Server = {
    follow: (_place, listener) => ((heard = listener), () => {}),
    post: async (path, body) => (posted.push({ path, body }), null),
    checklist: async () => NO_LIST,
    answerLine: async () => NO_LIST,
    hunks: async (_place, change) => (asked.push(change), hunks as never),
    file: async (_place, name) => (posted.push({ path: 'api/file', body: { name } }), { text: 'admin / s3cret', path: '/s/home/.app/admin.txt' }),
  }
  return { server, posted, asked, say: (state: TryState) => act(() => heard(state)) }
}

const settle = () => act(async () => { await Bun.sleep(5) })

describe('the page', () => {
  test('one change picked: Try is pressable, and a press posts it', async () => {
    const { host, headers } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, posted } = makeServer()
    const press = { current: (_item: string, _value: unknown, _pass?: string): string | void => undefined }
    render(<Screen host={host} server={server} pressRef={press} />)
    await settle()
    const last = headers.at(-1) as { id: string; disabled?: string | null }[]
    expect(last.find((one) => one.id === 'try')!.disabled).toBeNull()
    act(() => void press.current('try', undefined, 'P'.repeat(32)))
    await settle()
    expect(posted[0]).toMatchObject({ path: 'api/try', body: { project: '/p/app', kehikko: 'main', change: { number: 7 }, personPass: 'P'.repeat(32) } })
  })

  test('several picked: says so and offers them; nothing is guessed', async () => {
    const { host, headers } = makeHost(['gh#7', 'gh#8'], [row('gh#7', 7), row('gh#8', 8)])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(page.getByText(/Several pull or merge requests are picked/)).toBeTruthy()
    const last = headers.at(-1) as { id: string; disabled?: string | null }[]
    expect(last.find((one) => one.id === 'try')!.disabled).toContain('Several')
    fireEvent.click(page.getByText('#8 Change 8'))
    await settle()
    const after = headers.at(-1) as { id: string; disabled?: string | null }[]
    expect(after.find((one) => one.id === 'try')!.disabled).toBeNull()
  })

  test('nothing picked: offers the open changes the space holds', async () => {
    const { host } = makeHost([], [], [row('gh#3', 3)])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(page.getByText(/Nothing is picked/)).toBeTruthy()
    expect(page.getByText('#3 Change 3')).toBeTruthy()
  })

  test('nothing picked and the space works on a branch: Try tries that branch', async () => {
    const { host, headers } = makeHost([], [], [row('gh#3', 3)], 'space/auth')
    const { server, posted } = makeServer()
    const press = { current: (_item: string, _value: unknown): string | void => undefined }
    const page = render(<Screen host={host} server={server} pressRef={press} />)
    await settle()
    expect(page.getByText(/Try tries this space.s branch, space\/auth/)).toBeTruthy()
    const last = headers.at(-1) as { id: string; disabled?: string | null }[]
    expect(last.find((one) => one.id === 'try')!.disabled).toBeNull()
    act(() => void press.current('try', undefined))
    await settle()
    expect(posted[0]).toMatchObject({ path: 'api/try', body: { change: { local: { branch: 'space/auth' } } } })
  })

  test('a long change title is cut with an ellipsis and whole in its tooltip', async () => {
    const long = { ...row('gh#4', 4), title: 'A title long enough that it never fits in a narrow container at all, however it is drawn' }
    const { host } = makeHost(['gh#4', 'gh#7'], [long, row('gh#7', 7)])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    const button = page.container.querySelector('[data-choose][title^="#4 A title long"]')!
    expect(button.getAttribute('title')).toBe(`#4 ${long.title}`)
    expect(button.querySelector('span')!.className).toContain('truncate')
  })

  test('running: every view opens through the host, each in its own slot, once; each has its button', async () => {
    const { host, opened } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    say({ ...IDLE, phase: 'running', since: 5, change: row('gh#7', 7) as never, sha: 'a'.repeat(40), views: [{ name: 'App', url: 'http://127.0.0.1:5281/' }, { name: 'Alone', url: 'http://127.0.0.1:5282/app' }] })
    await settle()
    expect(opened).toEqual(['view-0 http://127.0.0.1:5281/', 'view-1 http://127.0.0.1:5282/app'])
    fireEvent.click(page.getByText('Open Alone'))
    await settle()
    expect(opened.at(-1)).toBe('view-1 http://127.0.0.1:5282/app')
    expect(opened.length).toBe(3)
  })

  test('starting: the bottle, a bar from the steps, the guess or the step count, and the log with its current line', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    const now = Date.now()
    say({
      ...IDLE,
      phase: 'installing',
      since: now - 5_000,
      change: row('gh#7', 7) as never,
      steps: [
        { key: 'fetch', label: 'Fetching #7', startedAt: now - 5_000, endedAt: now - 4_000 },
        { key: 'install:0:cold', label: 'Installing: bun install', startedAt: now - 4_000, endedAt: null },
      ],
      plan: [
        { key: 'fetch', label: 'Fetching #7' },
        { key: 'install:0:cold', label: 'Installing: bun install' },
        { key: 'process:web', label: 'Starting web' },
      ],
      expected: { fetch: 1_000, 'install:0:cold': 64_000, 'process:web': 60_000 },
      log: ['→ Fetching #7', '→ Installing: bun install', 'bun install v1.4.4'],
      takes: '3 ports in one Queue lease, as yours (not counted against agents)',
    })
    await settle()
    expect(page.container.querySelector('[data-starting] .try-bottle')).not.toBeNull()
    expect(page.getByRole('progressbar').getAttribute('aria-valuenow')).not.toBe('0')
    expect(page.container.querySelector('[data-progress-said]')!.getAttribute('data-progress-said')).toBe('Step 2 of 3: Installing: bun install · about 2 min left')
    expect(page.container.querySelector('[data-progress-left]')!.textContent).toBe('about 2 min left')
    expect(page.container.querySelector('[data-starting-log] summary')!.textContent).toContain('bun install v1.4.4')
    expect(page.container.querySelector('[data-takes]')!.textContent).toBe('Takes 3 ports in one Queue lease, as yours (not counted against agents).')
  })

  test('running: Open data folder and Show <file> act only on the person’s press, and the file is shown as text', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, posted, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    say({ ...IDLE, phase: 'running', since: 5, change: row('gh#7', 7) as never, sha: 'a'.repeat(40), views: [], data: '/s/scratch', files: [{ name: 'Admin credentials', path: '/s/home/.app/admin.txt' }] })
    await settle()
    expect(posted.some((one) => one.path === 'api/file' || one.path === 'api/folder')).toBe(false)
    fireEvent.click(page.getByText('Show Admin credentials'))
    await settle()
    expect(page.container.querySelector('[data-shown-file] pre')!.textContent).toBe('admin / s3cret')
    fireEvent.click(page.getByText('Open data folder'))
    await settle()
    expect(posted.some((one) => one.path === 'api/folder')).toBe(true)
  })

  test('failed: the step, exit code and lines, whether the agent was told, and Fix with agent on the person’s press', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, posted, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    say({
      ...IDLE,
      phase: 'failed',
      change: row('gh#7', 7) as never,
      why: 'bun install --frozen-lockfile failed (exit 1) in try-gh-7.',
      failure: { key: 'install:0:cold', label: 'Installing: bun install --frozen-lockfile', exit: 1, lines: ['error: lockfile had changes'] },
      reported: { by: 'auto', outcome: 'sent', why: '' },
    })
    await settle()
    expect(page.container.querySelector('[data-failed]')!.textContent).toContain('Installing: bun install --frozen-lockfile (exit 1)')
    expect(page.container.querySelector('[data-reported="sent"]')!.textContent).toContain('Told the kehikko’s agent')
    expect(posted.some((one) => one.path === 'api/report')).toBe(false)
    fireEvent.click(page.getByText('Fix with agent'))
    await settle()
    expect(posted.some((one) => one.path === 'api/report')).toBe(true)
  })

  test('a draft is shown as text, a guess with its notes, kept for the person or written', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, posted, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    say({ ...IDLE, phase: 'needs-recipe', change: row('gh#7', 7) as never, draft: { from: 'A guess from package.json\'s "dev" script.', guess: true, notes: ['A compose file names services (db).'], recipe: { version: 1, install: [], processes: [{ name: 'app', start: '<b>x</b>', port: 'PORT', env: {}, ready: '/' }], views: [], data: [], cache: [], files: [] } } })
    await settle()
    expect(page.container.querySelector('b')).toBeNull()
    expect(page.getAllByText(/<b>x<\/b>/).length).toBeGreaterThan(0)
    expect(page.queryByLabelText(/Notes while you test/)).toBeNull()
    expect(page.getByText('A compose file names services (db).')).toBeTruthy()
    expect(page.getByText('app: <b>x</b>')).toBeTruthy()
    fireEvent.click(page.getByText('Use this recipe'))
    await settle()
    expect(posted.find((one) => one.path === 'api/accept')!.body.where).toBe('mine')
  })

  test('several apps: one question, a choice per app; what the chosen one runs is shown before one press uses it', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, posted, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    const recipeOf = (start: string) => ({ version: 1 as const, install: ['pnpm install --frozen-lockfile'], processes: [{ name: 'app', start, port: 'PORT', env: {}, ready: '/' }], views: [], data: [], cache: [], files: [] })
    const docs = recipeOf('cd apps/docs && pnpm run dev')
    const web = recipeOf('cd apps/web && pnpm run dev')
    say({ ...IDLE, phase: 'needs-recipe', change: row('gh#7', 7) as never, draft: { from: 'A guess.', guess: true, notes: [], recipe: docs, question: { text: 'Which app do you want to try?', choices: [{ label: 'docs (apps/docs)', recipe: docs, from: 'docs' }, { label: 'web (apps/web)', recipe: web, from: 'web' }] } } })
    await settle()
    expect(page.getByText('Which app do you want to try?')).toBeTruthy()
    expect(page.queryByText('Use this recipe')).toBeNull()
    expect(page.container.querySelector('input, textarea[name=recipe]')).toBeNull()
    fireEvent.click(page.getByText('web (apps/web)'))
    await settle()
    expect(page.getByText('Install: pnpm install --frozen-lockfile')).toBeTruthy()
    expect(page.getByText('app: cd apps/web && pnpm run dev')).toBeTruthy()
    fireEvent.click(page.getByText('Use this recipe'))
    await settle()
    expect(posted.find((one) => one.path === 'api/accept')!.body).toMatchObject({ where: 'mine', choice: 1 })
  })

  test('a failed run offers each fix as one press', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, posted, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    const recipe = { version: 1 as const, install: [], processes: [{ name: 'app', start: 'npm run dev', port: 'PORT', env: { DATABASE_URL: 'file:./dev.db' }, ready: '/' }], views: [], data: [], cache: [], files: [] }
    say({ ...IDLE, phase: 'failed', change: row('gh#7', 7) as never, failure: { key: 'process:app', label: 'Starting app', exit: 1, lines: ['Missing DATABASE_URL'] }, fixes: [{ label: 'Set DATABASE_URL from .env.example', why: 'The run said: Missing DATABASE_URL', recipe }] })
    await settle()
    fireEvent.click(page.getByText('Set DATABASE_URL from .env.example'))
    await settle()
    expect(posted.find((one) => one.path === 'api/fix')!.body.at).toBe(0)
  })
})

describe('the About panel', () => {
  const detailed = (body: string, files: unknown[]) => ({
    ...row('gh#7', 7),
    title: 'Add the About panel',
    detail: { body, bodyClipped: false, files, filesClipped: false, readAt: '2026-12-10T00:00:00Z' },
  })

  test('the picked change: asks its detail by ref, shows its body as text, folded, and its diffstat by area', async () => {
    const body = ['<b>Why</b> [link](https://x.test)', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].join('\n')
    const { host, calls } = makeHost(['gh#7'], [detailed(body, [{ path: 'src/a.ts', additions: 3, deletions: 1 }, { path: 'packages/ui/b.tsx', additions: 10, deletions: 0 }])])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(calls).toContainEqual({ method: 'tracker.get', params: { refs: ['gh#7'], detail: 'detail' } })
    const about = page.container.querySelector('[data-about]')!
    expect(about).toBeTruthy()
    expect(about.textContent).toContain('#7 Add the About panel')
    const text = about.querySelector('[data-about-body]')!
    expect(text.querySelector('b, a')).toBeNull()
    expect(text.textContent).toContain('<b>Why</b> [link](https://x.test)\ntwo')
    expect(text.textContent).not.toContain('eight')
    fireEvent.click(page.getByText('Show 2 more lines'))
    expect(about.querySelector('[data-about-body]')!.textContent).toContain('eight')
    const areas = [...about.querySelectorAll('[data-area]')].map((one) => one.textContent)
    expect(areas[0]).toContain('packages/ui')
    expect(areas[0]).toContain('+10')
    expect(areas[1]).toContain('src')
    expect(about.textContent).toContain('2 files')
  })

  test('its commits, as text: short sha and title, newest last, folded after a few, and how many more the tracker has', async () => {
    const sha = (n: number) => n.toString(16).padStart(40, '0')
    const commits = Array.from({ length: 7 }, (_, i) => ({ sha: sha(i + 1), title: i === 6 ? '<b>fix</b>: the last' : `step ${i + 1}`, author: 'ann' }))
    const change = { ...detailed('Why.', []), detail: { ...detailed('Why.', []).detail, commits, commitsClipped: true, commitCount: 19 } }
    const { host } = makeHost(['gh#7'], [change])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    const list = page.container.querySelector('[data-commits]')!
    expect(list.textContent).toContain('19 commits')
    const shown = () => [...list.querySelectorAll('[data-commit]')]
    expect(shown().map((one) => one.textContent)).toEqual([
      `${sha(4).slice(0, 7)}step 4`,
      `${sha(5).slice(0, 7)}step 5`,
      `${sha(6).slice(0, 7)}step 6`,
      `${sha(7).slice(0, 7)}<b>fix</b>: the last`,
    ])
    expect(list.querySelector('b, a')).toBeNull()
    expect(shown()[3]!.getAttribute('title')).toContain(sha(7))
    fireEvent.click(page.getByText('Show 3 earlier'))
    expect(shown()).toHaveLength(7)
    expect(list.querySelector('[data-commits-beyond]')!.textContent).toBe('12 more on the tracker')
    fireEvent.click(page.getByText('Show fewer'))
    expect(shown()).toHaveLength(4)
  })

  test('no commits read (an older host): no commits line at all', async () => {
    const { host } = makeHost(['gh#7'], [detailed('Why.', [])])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(page.container.querySelector('[data-about]')).toBeTruthy()
    expect(page.container.querySelector('[data-commits]')).toBeNull()
  })

  test('detail not read yet: says so, and asks again when the tracker reading moves', async () => {
    const { host, calls } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(page.container.querySelector('[data-about]')!.textContent).toContain('Reading the description')
    const before = calls.filter((one) => (one.params as { detail?: string }).detail === 'detail').length
    page.rerender(<Screen host={{ ...host, trackerAt: '2026-12-10T00:01:00Z' }} server={server} />)
    await settle()
    expect(calls.filter((one) => (one.params as { detail?: string }).detail === 'detail').length).toBe(before + 1)
  })

  const HEAD = 'a'.repeat(40)
  const withHead = (files: unknown[]) => ({ ...detailed('Why.', files), baseBranch: 'main', detail: { ...detailed('Why.', files).detail, headSha: HEAD } })

  test('each file is a press to its line 1 at the head, when no hunks are known', async () => {
    const { host, located } = makeHost(['gh#7'], [withHead([{ path: 'src/a.ts', additions: 3, deletions: 1 }, { path: 'README.md' }])])
    const { server, asked } = makeServer(null)
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(asked).toContainEqual({ tracker: 'github', host: 'github.com', repo: 'Jalez/app', number: 7, headSha: HEAD, baseBranch: 'main' })
    const about = page.container.querySelector('[data-about]')!
    expect([...about.querySelectorAll('[data-file]')].map((one) => one.getAttribute('data-file'))).toEqual(['src/a.ts', 'README.md'])
    expect(about.querySelector('[data-hunk]')).toBeNull()
    fireEvent.click(page.getByText('a.ts'))
    await settle()
    expect(located).toEqual([{ change: 'gh#7', path: 'src/a.ts', line: 1, side: 'new', commit: HEAD }])
    expect(about.querySelector('[data-located]')!.textContent).toBe('Showing src/a.ts.')
  })

  test('with hunks from the warm worktree: each is a press to its lines, and the file goes to its first', async () => {
    const { host, located } = makeHost(['gh#7'], [withHead([{ path: 'src/a.ts', additions: 6, deletions: 3 }])])
    const { server } = makeServer({ 'src/a.ts': [{ oldStart: 10, oldLines: 3, newStart: 12, newLines: 5 }, { oldStart: 40, oldLines: 1, newStart: 44, newLines: 0 }] })
    const page = render(<Screen host={host} server={server} />)
    await settle()
    const about = page.container.querySelector('[data-about]')!
    expect([...about.querySelectorAll('[data-hunk]')].map((one) => one.textContent)).toEqual(['lines 12–16', 'removed 40'])
    fireEvent.click(page.getByText('lines 12–16'))
    await settle()
    fireEvent.click(page.getByText('removed 40'))
    await settle()
    fireEvent.click(page.getByText('a.ts'))
    await settle()
    expect(located).toEqual([
      { change: 'gh#7', path: 'src/a.ts', line: 12, endLine: 16, side: 'new', commit: HEAD },
      { change: 'gh#7', path: 'src/a.ts', line: 40, side: 'old' },
      { change: 'gh#7', path: 'src/a.ts', line: 12, side: 'new', commit: HEAD },
    ])
  })

  test('the host\'s answer is said in one line, as text', async () => {
    for (const [answer, said] of [
      [{ outcome: 'not-selected', why: '' }, 'Pick this pull or merge request on the kehikko first, then press again.'],
      [{ outcome: 'declined', why: '<b>No</b> module reads code here.' }, 'Not shown: <b>No</b> module reads code here.'],
      [null, 'Not shown: this host cannot go to a line of a change.'],
    ] as const) {
      const { host } = makeHost(['gh#7'], [withHead([{ path: 'src/a.ts' }])], [], null, answer)
      const page = render(<Screen host={host} server={makeServer().server} />)
      await settle()
      fireEvent.click(page.getByText('a.ts'))
      await settle()
      const line = page.container.querySelector('[data-located]')!
      expect(line.textContent).toBe(said)
      expect(line.querySelector('b')).toBeNull()
      cleanup()
    }
  })

  test('nothing picked: no About panel', async () => {
    const { host } = makeHost([], [], [row('gh#3', 3)])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(page.container.querySelector('[data-about]')).toBeNull()
  })
})

describe('the views a change concerns', () => {
  const withFiles = (paths: string[], filesClipped = false) => ({
    ...row('gh#7', 7),
    detail: { body: '', bodyClipped: false, files: paths.map((path) => ({ path })), filesClipped, readAt: '2026-12-10T00:00:00Z' },
  })
  const views = [
    { name: 'App', url: 'http://127.0.0.1:5281/' },
    { name: 'Inbox', url: 'http://127.0.0.1:5281/?inbox', paths: ['server/inbox/**'] },
    { name: 'Settings', url: 'http://127.0.0.1:5281/?settings', paths: ['src/settings/**'] },
  ]
  const running = { ...IDLE, phase: 'running' as const, since: 5, change: row('gh#7', 7) as never, sha: 'a'.repeat(40), views }

  test('only the views the change touches open, each says why, and the rest are named as text', async () => {
    const { host, opened, headers } = makeHost(['gh#7'], [withFiles(['<b>x</b>.md', 'server/inbox/a.ts'])])
    const { server, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    say(running)
    await settle()
    expect(opened).toEqual(['view-0 http://127.0.0.1:5281/', 'view-1 http://127.0.0.1:5281/?inbox'])
    const list = page.container.querySelector('[aria-label="Views"]')!
    expect(list.textContent).toContain('server/inbox/a.ts changes it')
    expect(list.textContent).toContain('Not opened: Settings. This change touches none of its files.')
    expect(page.queryByText('Open Settings')).toBeNull()
    const menu = (headers.at(-1) as { id: string; options?: { id: string }[] }[]).find((one) => one.id === 'views')!
    expect(menu.options!.map((one) => one.id)).toEqual(['view-0', 'view-1'])
  })

  test('no view matches: every view opens, and the page says why', async () => {
    const { host, opened } = makeHost(['gh#7'], [withFiles(['README.md'])])
    const { server, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    say({ ...running, views: views.slice(1) })
    await settle()
    expect(opened.length).toBe(2)
    expect(page.getByText('No view names a file this change touches, so every view opens.')).toBeTruthy()
  })

  test('files clipped: every view opens', async () => {
    const { host, opened } = makeHost(['gh#7'], [withFiles(['server/inbox/a.ts'], true)])
    const { server, say } = makeServer()
    render(<Screen host={host} server={server} />)
    await settle()
    say(running)
    await settle()
    expect(opened.length).toBe(3)
  })
})

describe('the person’s checklist beside the change', () => {
  type Line = NonNullable<ChecklistSaid['standing']>['items'][number]
  const line = (id: string, text: string, more: Partial<Line> = {}): Line => ({ id, text, state: null, byPerson: false, ...more })
  const said = (...items: Line[]): ChecklistSaid => ({ source: 'kehikot.lists', standing: { id: 'prs', name: 'What a pull request owes', items }, why: '' })
  const moved = (source: string, at: string) => ({ source, epic: null, at: `2026-12-17T00:00:${at}.000Z` })

  /** A keeper of one list: what it was asked and what was answered to it. */
  function keeper(first: ChecklistSaid | string, after: ChecklistSaid | string = first) {
    const reads: unknown[] = []
    const answers: unknown[] = []
    const server: Server = { ...makeServer().server, checklist: async (_place, ref, type) => (reads.push([ref, type]), first), answerLine: async (_place, answer) => (answers.push(answer), after) }
    return { server, reads, answers }
  }
  const panel = (page: ReturnType<typeof render>) => page.container.querySelector('[data-checklist]')!

  test('each line with its state in words, who said it and the note, all as text', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, reads } = keeper(said(line('a', '<b>Tests</b> cover it', { state: 'failed', by: 'Ann’s agent', note: '[log](https://x.test)' }), line('b', 'Docs', { state: 'blocked' }), line('c', 'Small')))
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(reads).toEqual([['gh#7', 'pr']])
    expect(panel(page).querySelector('b, a')).toBeNull()
    expect([...panel(page).querySelectorAll('[data-line]')].map((one) => [one.querySelector('p')!.textContent, one.querySelector('[data-line-state]')!.textContent])).toEqual([
      ['<b>Tests</b> cover it', 'Failed · Ann’s agent: [log](https://x.test)'],
      ['Docs', 'Blocked'],
      ['Small', 'Not answered'],
    ])
    expect(panel(page).querySelector('[data-checklist-count]')!.textContent).toBe('1 of 3 answered, 1 failed')
  })

  test('a press answers the line, with the note when one was written, and draws what came back', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, answers } = keeper(said(line('a', 'Tests')), said(line('a', 'Tests', { state: 'failed', byPerson: true, by: 'pressed in Try it', note: 'blank page' })))
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(answers).toEqual([])
    fireEvent.click(page.getByLabelText('Note'))
    fireEvent.change(page.getByLabelText('Note: Tests'), { target: { value: ' blank page ' } })
    expect(answers).toEqual([])
    fireEvent.click(page.getByLabelText('Failed'))
    await settle()
    expect(answers).toEqual([{ ref: 'gh#7', type: 'pr', checklist: 'prs', item: 'a', state: 'failed', note: 'blank page' }])
    expect(panel(page).querySelector('[data-line-state]')!.textContent).toBe('Failed · pressed in Try it: blank page')
    expect(page.getByLabelText('Failed').getAttribute('aria-pressed')).toBe('true')
    expect(page.queryByLabelText('Note: Tests')).toBeNull()
    fireEvent.click(page.getByLabelText('Failed'))
    await settle()
    expect(answers.at(-1)).toEqual({ ref: 'gh#7', type: 'pr', checklist: 'prs', item: 'a', state: null })
  })

  test('a refused answer says why, keeps the list and keeps the note that was written', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server } = keeper(said(line('a', 'Tests')), 'That is no longer the checklist.')
    const page = render(<Screen host={host} server={server} />)
    await settle()
    fireEvent.click(page.getByLabelText('Note'))
    fireEvent.change(page.getByLabelText('Note: Tests'), { target: { value: 'mine' } })
    fireEvent.click(page.getByLabelText('Passed'))
    await settle()
    expect(panel(page).querySelector('[role=alert]')!.textContent).toBe('Not answered: That is no longer the checklist.')
    expect(panel(page).querySelector('[data-line-state]')!.textContent).toBe('Not answered')
    expect((page.getByLabelText('Note: Tests') as HTMLInputElement).value).toBe('mine')
  })

  test('none chosen: the keeper’s one line, and no list of our own', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const page = render(<Screen host={host} server={keeper({ source: 'kehikot.lists', standing: null, why: 'None is chosen. Make one in Lists.' }).server} />)
    await settle()
    expect(panel(page).textContent).toBe('None is chosen. Make one in Lists.')
    expect(panel(page).querySelector('button')).toBeNull()
  })

  test('read again when its keeper says it moved, once, and not when another module does', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, reads } = keeper(said(line('a', 'Tests')))
    const page = render(<Screen host={{ ...host, content: [moved('kehikot.lists', '01')] }} server={server} />)
    await settle()
    expect(reads.length).toBe(1)
    page.rerender(<Screen host={{ ...host, content: [moved('kehikot.lists', '01'), moved('kehikot.notes', '02')] }} server={server} />)
    await settle()
    expect(reads.length).toBe(1)
    page.rerender(<Screen host={{ ...host, content: [moved('kehikot.lists', '03'), moved('kehikot.notes', '02')] }} server={server} />)
    await settle()
    await settle()
    expect(reads.length).toBe(2)
  })

  test('a branch with no pull request has no checklist', async () => {
    const { host } = makeHost([], [], [], 'space/auth')
    const { server, reads } = keeper(said(line('a', 'Tests')))
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(panel(page)).toBeNull()
    expect(reads).toEqual([])
  })
})

describe('what to look at before Try', () => {
  const SHOT = (n: number) => `https://github.com/user-attachments/assets/${String(n).repeat(8)}-1111-1111-1111-111111111111`
  const RUN = 'https://github.com/Jalez/app/actions/runs/500'
  const shown = (detail: Record<string, unknown>) => ({ ...row('gh#7', 7), detail: { body: '', bodyClipped: false, files: [], readAt: '2026-12-10T00:00:00Z', ...detail } })
  const withImages = (rows: unknown[], image: (url: string) => unknown) => {
    const made = makeHost(['gh#7'], rows)
    const asked: unknown[] = []
    const { request } = made.host
    const host = { ...made.host, request: (async (method: string, params: { url: string }) => {
      if (method !== 'tracker.image') return request(method as never, params as never)
      asked.push(params)
      return image(params.url)
    }) as never } as Host
    return { ...made, host, asked }
  }
  const PNG = { outcome: 'image', mime: 'image/png', base64: 'iVBORw0KGgo=' }

  test('the offer says it first; the preview and CI’s pictures open through the host, only on a press', async () => {
    const { host, opened } = makeHost(['gh#7'], [shown({ checks: [{ name: 'shots', state: 'success', url: `${RUN}/job/1` }, { name: 'deploy', state: 'success', url: 'https://app-pr-7.pages.dev' }] })])
    const page = render(<Screen host={host} server={makeServer().server} />)
    await settle()
    expect(page.getByText('Look first: a preview and pictures from CI. Or press Try to run it.')).toBeTruthy()
    const look = page.container.querySelector('[data-look]')!
    expect(look.compareDocumentPosition(page.container.querySelector('[data-about]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(look.querySelector('a, img')).toBeNull()
    expect(look.textContent).toContain('app-pr-7.pages.dev')
    expect(opened).toEqual([])
    expect(page.getByRole('button', { name: 'Open CI run: CI took pictures in 1 job: shots' })).toBeTruthy()
    fireEvent.click(page.getByText('Open preview'))
    fireEvent.click(page.getByText('Open CI run'))
    await settle()
    expect(opened).toEqual(['preview-0 https://app-pr-7.pages.dev', `ci-0 ${RUN}#artifacts`])
  })

  test('pictures are fetched by the host, only when pressed, six at a time, and one press makes one large', async () => {
    const body = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `![shot ${n}](${SHOT(n)})`).join('\n')
    const { host, asked } = withImages([shown({ body })], () => PNG)
    const page = render(<Screen host={host} server={makeServer().server} />)
    await settle()
    expect(asked).toEqual([])
    expect(page.container.querySelector('img')).toBeNull()
    fireEvent.click(page.getByText('Show 6 of 8'))
    await settle()
    expect(asked).toEqual([1, 2, 3, 4, 5, 6].map((n) => ({ ref: 'gh#7', url: SHOT(n) })))
    const images = [...page.container.querySelectorAll('img')]
    expect(images.map((one) => one.alt)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `shot ${n}`))
    expect(images.every((one) => one.src.startsWith('blob:'))).toBe(true)
    fireEvent.click(page.getByText('Show 2 more'))
    await settle()
    expect(asked.length).toBe(8)
    const first = page.container.querySelector('[data-picture]')!
    expect(first.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(first)
    expect(page.container.querySelector('[data-picture]')!.getAttribute('aria-pressed')).toBe('true')
  })

  test('the tracker read again: pictures shown stay, none is fetched again, and a new one waits for a press', async () => {
    const rows = [shown({ body: `![one](${SHOT(1)})` })]
    const { host, asked } = withImages(rows, () => PNG)
    const server = makeServer().server
    const page = render(<Screen host={host} server={server} />)
    await settle()
    fireEvent.click(page.getByText('Show'))
    await settle()
    rows[0] = shown({ body: `![two](${SHOT(2)}) ![one](${SHOT(1)})` })
    page.rerender(<Screen host={{ ...host, trackerAt: '2026-12-11T00:00:00Z' }} server={server} />)
    await settle()
    expect(asked.length).toBe(1)
    expect([...page.container.querySelectorAll('img')].map((one) => one.alt)).toEqual(['one'])
    expect(page.getByText('Show 1 more')).toBeTruthy()
  })

  test('a picture that cannot be shown says why, and the others still show', async () => {
    const body = [1, 2, 3].map((n) => `![shot ${n}](${SHOT(n)})`).join('\n')
    const { host } = withImages([shown({ body })], (url) => {
      if (url === SHOT(1)) return { outcome: 'declined', why: 'size' }
      if (url === SHOT(2)) throw new Error('unknown method')
      return PNG
    })
    const page = render(<Screen host={host} server={makeServer().server} />)
    await settle()
    fireEvent.click(page.getByText('Show'))
    await settle()
    expect(page.getByText('shot 1: it is too large to show.')).toBeTruthy()
    expect(page.getByText('shot 2: Kehikot did not fetch it.')).toBeTruthy()
    expect(page.container.querySelectorAll('img').length).toBe(1)
  })

  test('another change picked while pictures are on their way: the rest is not fetched', async () => {
    let free: (value: unknown) => void = () => {}
    const body = [1, 2, 3].map((n) => `![shot ${n}](${SHOT(n)})`).join('\n')
    const { host, asked } = withImages([shown({ body })], () => new Promise((done) => (free = done)))
    const page = render(<Screen host={host} server={makeServer().server} />)
    await settle()
    fireEvent.click(page.getByText('Show'))
    await settle()
    page.unmount()
    free(PNG)
    await settle()
    expect(asked.length).toBe(1)
  })

  describe('CI’s pictures', () => {
    const CHECK = `${RUN}/job/1`
    const checks = [{ name: 'ui-shots', state: 'success', url: CHECK }]
    const archive = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, bytes: 3_244_609, held: false, ...more })
    const listed = (...archives: unknown[]) => ({ outcome: 'listed', archives, clipped: false })
    const pictures = (count: number) => ({ outcome: 'opened', pictures: Array.from({ length: count }, (_, n) => ({ n, label: `shot-${n}.png`, mime: 'image/png', bytes: 8 })), clipped: false })
    const withShots = (answers: Partial<Record<string, (params: never) => unknown>>) => {
      const made = makeHost(['gh#7'], [shown({ checks })])
      const asked: { method: string; params: unknown; options: unknown }[] = []
      const { request } = made.host
      const host = { ...made.host, request: (async (method: string, params: never, options: unknown) => {
        if (!method.startsWith('tracker.shot')) return request(method as never, params)
        asked.push({ method, params, options })
        return answers[method]!(params)
      }) as never } as Host
      return { ...made, host, asked, methods: () => asked.map((one) => one.method) }
    }

    test('nothing is read before a press; the first lists them with sizes, the second downloads one and shows six', async () => {
      const { host, asked, methods } = withShots({ 'tracker.shots': () => listed(archive('1', 'logs'), archive('2', 'ui-shots')), 'tracker.shotsOpen': () => pictures(8), 'tracker.shot': () => PNG })
      const page = render(<Screen host={host} server={makeServer().server} />)
      await settle()
      expect(asked).toEqual([])
      fireEvent.click(page.getByText('See pictures'))
      await settle()
      expect(asked).toEqual([{ method: 'tracker.shots', params: { ref: 'gh#7', run: CHECK }, options: undefined }])
      expect([...page.container.querySelectorAll('[data-archive]')].map((one) => one.querySelector('p')!.textContent)).toEqual(['ui-shots · 3.2 MB', 'logs · 3.2 MB'])
      expect(page.container.querySelector('img')).toBeNull()
      fireEvent.click(page.getByRole('button', { name: 'Download: ui-shots · 3.2 MB' }))
      await settle()
      expect(asked[1]).toEqual({ method: 'tracker.shotsOpen', params: { ref: 'gh#7', run: CHECK, archive: '2', most: 3_244_609 }, options: { within: TRACKER_SHOTS_WITHIN_MS } })
      expect(asked.slice(2).map((one) => one.params)).toEqual([0, 1, 2, 3, 4, 5].map((n) => ({ ref: 'gh#7', run: CHECK, archive: '2', n })))
      expect(page.getByText('ui-shots · 8 pictures')).toBeTruthy()
      expect([...page.container.querySelectorAll('img')].map((one) => one.alt)).toEqual([0, 1, 2, 3, 4, 5].map((n) => `shot-${n}.png`))
      fireEvent.click(page.getByText('Show 2 more'))
      await settle()
      expect(methods().filter((one) => one === 'tracker.shot').length).toBe(8)
      expect(methods().filter((one) => one === 'tracker.shotsOpen').length).toBe(1)
    })

    test('one already here says so, and one too large has no press', async () => {
      const { host } = withShots({ 'tracker.shots': () => listed(archive('1', 'ui-shots', { held: true }), archive('2', 'all-shots', { bytes: 60_000_000 })) })
      const page = render(<Screen host={host} server={makeServer().server} />)
      await settle()
      fireEvent.click(page.getByText('See pictures'))
      await settle()
      expect(page.getByRole('button', { name: 'Show: ui-shots · already here' })).toBeTruthy()
      expect(page.getByText('all-shots · 60 MB, too large to show here')).toBeTruthy()
      expect(page.queryByText('Download')).toBeNull()
    })

    test('a refusal is a sentence, and the press stays to try again', async () => {
      let first = true
      const { host } = withShots({ 'tracker.shots': () => listed(archive('1', 'ui-shots')), 'tracker.shotsOpen': () => {
        if (first) {
          first = false
          throw new Error('the host timed out')
        }
        return { outcome: 'declined', why: 'expired' }
      } })
      const page = render(<Screen host={host} server={makeServer().server} />)
      await settle()
      fireEvent.click(page.getByText('See pictures'))
      await settle()
      fireEvent.click(page.getByText('Download'))
      await settle()
      expect(page.getByText('Kehikot did not answer. Try again.')).toBeTruthy()
      fireEvent.click(page.getByText('Download'))
      await settle()
      expect(page.getByText(SHOTS_REFUSED.expired)).toBeTruthy()
    })

    test('a run that kept nothing, and one whose archives are gone', async () => {
      for (const [answer, words] of [[listed(), 'This run kept no archive.'], [{ outcome: 'declined', why: 'expired' }, SHOTS_REFUSED.expired]] as const) {
        const { host } = withShots({ 'tracker.shots': () => answer })
        const page = render(<Screen host={host} server={makeServer().server} />)
        await settle()
        fireEvent.click(page.getByText('See pictures'))
        await settle()
        expect(page.getByText(words)).toBeTruthy()
        expect(page.getByText('Open CI run')).toBeTruthy()
        page.unmount()
      }
    })

    test('a run Kehikot cannot read offers only its page', async () => {
      const { host } = makeHost(['gh#7'], [shown({ checks: [{ name: 'Chromatic', state: 'success', url: 'https://www.chromatic.com/build?number=2' }] })])
      const page = render(<Screen host={host} server={makeServer().server} />)
      await settle()
      expect(page.getByText('Open CI run')).toBeTruthy()
      expect(page.queryByText('See pictures')).toBeNull()
    })
  })

  test('nothing to look at: no panel, and the line is as it was', async () => {
    const { host } = makeHost(['gh#7'], [shown({ body: 'words' })])
    const page = render(<Screen host={host} server={makeServer().server} />)
    await settle()
    expect(page.container.querySelector('[data-look]')).toBeNull()
    expect(page.getByText(/then press Try/)).toBeTruthy()
  })
})
