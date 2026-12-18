import { createRoot } from 'react-dom/client'

import '../src/index.css'

import { IDLE, type TryState } from '../engine/state.ts'
import type { ChecklistSaid } from '../engine/checklist.ts'
import { Screen, type Server } from '../src/app.tsx'
import type { Host } from '../src/wire/use-kehikot.ts'

/*
 * The page `shoot.mjs` photographs: Try it's own `Screen`, as wide as the window, from a made-up host and server —
 * no Kehikot, no network. Query:
 *   ?case=idle        one change picked, nothing tried yet: About shows its description, folded, its commits, and files by area.
 *   ?case=several     two picked, one with a long title: says so and offers both, the long one cut with an ellipsis.
 *   ?case=branch      nothing picked, and the space works on a branch: Try tries it.
 *   ?case=none        nothing picked: offers the open changes the space holds.
 *   ?case=installing  installing, with the bottle, a bar and a guess from this repository's history, and the log.
 *   ?case=first       the first try of a repository: no history, so the step count.
 *   ?case=running     running on three views, with what it printed.
 *   ?case=moved       running, and the head moved: New commits.
 *   ?case=concerned   running, with only the views the change touches open, each with the file that touches it.
 *   ?case=draft       no recipe: the guess to accept, with what else the repository says.
 *   ?case=question    no recipe, several apps: the one question, a choice per app.
 *   ?case=found       a recipe written after the press: press Try again.
 *   ?case=failed      a process stopped on its own, with the fix its lines point to.
 *   ?case=checklist   the person's standing checklist beside the change: every state, a long line, a note being written.
 *   ?case=no-list     no standing checklist chosen: one line with how to make one.
 *   ?case=look        what to look at before Try: pictures shown, one refused, a preview and two CI runs.
 *   ?case=shots       CI's pictures: a run's archives listed, one opened, one refused, one too large.
 *   ?theme=dark       the `dark` class on <html>.
 */
const params = new URLSearchParams(location.search)
const which = params.get('case') ?? 'idle'
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark')

const row = (number: number, title: string) => ({
  ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo: 'Jalez/kehikko', number, kind: 'change', state: 'open', title, url: '', labels: [], assignees: [], links: [], readAt: '2026-12-10T00:00:00Z',
})
const ONE = {
  ...row(91, 'Remove the retired ~/.roadmap home and the ROADMAP_* names'),
  baseBranch: 'main',
  /* The detail About shows: a description that folds after six lines, and files in several areas. */
  detail: {
    body: [
      '## What',
      'The host no longer reads or writes ~/.roadmap, and every ROADMAP_* variable is now spelled KEHIKOT_*.',
      '',
      '## Why',
      'The rename finished in 0.40; the old home only confused people who looked for their data.',
      '',
      '## How to check',
      '- Start Kehikot with an old ~/.roadmap folder: it is left alone.',
      '- grep -r ROADMAP_ server/ finds nothing.',
    ].join('\n'),
    bodyClipped: false,
    files: [
      { path: 'server/machineDirs.ts', additions: 12, deletions: 48 },
      { path: 'server/hostData.ts', additions: 4, deletions: 19 },
      { path: 'packages/kehikot-module-protocol-compat/src/environment-names.ts', additions: 30, deletions: 2 },
      { path: 'test/setup.ts', additions: 3, deletions: 9 },
      { path: 'CLAUDE.md', additions: 2, deletions: 6 },
    ],
    filesClipped: false,
    headSha: 'a'.repeat(40),
    /* Its commits, newest last: the newest four shown, the rest folded, and more than were read. */
    commits: [
      'chore: move the machine directory into machineDirs.ts',
      'refactor: spell KEHIKOT_* everywhere the host reads its environment',
      'fix: leave an old ~/.roadmap folder alone on start',
      'test: setup.ts points every location at a scratch directory',
      'docs: CLAUDE.md says where data lives, with the old names gone and the compat package named once',
      'chore: remove the retired ~/.roadmap home and the ROADMAP_* names',
    ].map((title, i) => ({ sha: (i + 1).toString(16).repeat(40).slice(0, 40), title, author: 'Jalez', at: '2026-12-10T00:00:00Z' })),
    commitsClipped: false,
    commitCount: 6,
    readAt: '2026-12-10T00:00:00Z',
  },
}
/* The hunks a warm worktree at the head gives: each a press, beside its file. */
const HUNKS = {
  'server/machineDirs.ts': [
    { oldStart: 12, oldLines: 30, newStart: 12, newLines: 4 },
    { oldStart: 88, oldLines: 18, newStart: 60, newLines: 8 },
    { oldStart: 140, oldLines: 1, newStart: 0, newLines: 0 },
  ],
  'packages/kehikot-module-protocol-compat/src/environment-names.ts': [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 30 }],
}
/* What to look at first: pictures in the description and a comment, a deployed preview, and the runs that took pictures. */
const SHOT = (n: number) => `https://github.com/user-attachments/assets/${String(n).repeat(8)}-1111-1111-1111-111111111111`
const RUN = 'https://github.com/Jalez/kehikko/actions/runs'
const LOOK = {
  ...ONE,
  detail: {
    ...ONE.detail,
    body: [ONE.detail.body, ...[1, 2, 3, 4, 5, 6, 7].map((n) => `![The header at ${n}00 pixels, with every menu folded](${SHOT(n)})`)].join('\n'),
    comments: [
      { id: '1', kind: 'comment', at: '2026-12-10T00:00:00Z', login: 'deploys', bot: true, body: 'Ready: https://kehikko-git-remove-the-retired-roadmap-home-jalez.vercel.app', bodyClipped: false },
      { id: '2', kind: 'comment', at: '2026-12-10T00:00:00Z', login: 'Jalez', bot: false, body: `![After](${SHOT(8)})`, bodyClipped: false },
    ],
    checks: [
      ...['header-shots', 'waiting-shots', 'ui-states'].map((name, i) => ({ name: `visual / ${name}`, state: i === 2 ? 'failed' : 'success', url: `${RUN}/500/job/${i}` })),
      { name: 'primary-agent-in-every-container-shots', state: 'running', url: `${RUN}/501/job/1` },
    ],
  },
}
/* A picture as the host answers one, drawn here: a page with a header, as wide as a phone or a window. The second is refused. */
const picture = (url: string) => {
  const n = Number(url.match(/assets\/(\d)/)![1])
  if (n === 2) return { outcome: 'declined', why: 'size' }
  const canvas = Object.assign(document.createElement('canvas'), { width: n % 2 ? 900 : 380, height: 560 })
  const draw = canvas.getContext('2d')!
  for (const [fill, ...at] of [['#f4f4f5', 0, 0, canvas.width, 560], ['#334155', 0, 0, canvas.width, 60], [`hsl(${n * 45} 60% 55%)`, 30, 100, canvas.width - 60, 200], ['#cbd5e1', 30, 330, canvas.width - 160, 30]] as const) {
    draw.fillStyle = fill
    draw.fillRect(...(at as [number, number, number, number]))
  }
  return { outcome: 'image', mime: 'image/png', base64: canvas.toDataURL('image/png').split(',')[1] }
}
/* What a run kept, as the host lists it, and one archive opened. */
const ARCHIVES = [
  { id: '1', name: 'build-logs', bytes: 41_000, held: false },
  { id: '2', name: 'header-shots', bytes: 3_244_609, held: false },
  { id: '3', name: 'every-primary-agent-in-every-container-visual-shots', bytes: 10_314_631, held: false },
  { id: '4', name: 'ui-states-shots', bytes: 518_183, held: true },
  { id: '5', name: 'whole-app-shots', bytes: 61_000_000, held: false },
]
const shots = (method: string, params: { archive?: string; n?: number }) => {
  if (method === 'tracker.shots') return { outcome: 'listed', archives: ARCHIVES, clipped: false }
  if (method === 'tracker.shot') return picture(SHOT(params.n === 1 ? 3 : 4 + (params.n! % 5)))
  if (params.archive !== '2') return { outcome: 'declined', why: 'expired' }
  return { outcome: 'opened', pictures: Array.from({ length: 20 }, (_, n) => ({ n, label: `header-${n}-380-dark.png`, mime: 'image/png', bytes: 9000 })), clipped: false }
}
const TWO = row(90, 'Switching project no longer silences the other projects, and the Inbox keeps every project’s dots while you are away')
const change = ONE as unknown as NonNullable<TryState['change']>
const views = [
  { name: 'App', url: 'http://127.0.0.1:5281/' },
  { name: 'Settings', url: 'http://127.0.0.1:5281/#settings' },
  { name: 'Page alone', url: 'http://127.0.0.1:5282/app' },
]
const log = ['web: VITE v7.2.4 ready in 812 ms', 'web: ➜ Local: http://127.0.0.1:5281/', 'api: kehikko: projects are folders; none yet']
const now = Date.now()
const STATES: Record<string, TryState> = {
  idle: IDLE,
  several: IDLE,
  branch: IDLE,
  none: IDLE,
  installing: {
    ...IDLE,
    change,
    phase: 'installing',
    since: now - 40_000,
    sha: 'a'.repeat(40),
    warm: ['try-gh-91'],
    steps: [
      { key: 'fetch', label: 'Fetching #91', startedAt: now - 48_000, endedAt: now - 46_000 },
      { key: 'checkout:new', label: 'Making the worktree try-gh-91', startedAt: now - 46_000, endedAt: now - 41_000 },
      { key: 'install:0:cold', label: 'Installing: bun install --frozen-lockfile', startedAt: now - 41_000, endedAt: null },
    ],
    plan: [
      { key: 'fetch', label: 'Fetching #91' },
      { key: 'checkout:new', label: 'Making the worktree try-gh-91' },
      { key: 'install:0:cold', label: 'Installing: bun install --frozen-lockfile' },
      { key: 'process:api', label: 'Starting api' },
      { key: 'process:web', label: 'Starting web' },
    ],
    expected: { fetch: 2_000, 'checkout:new': 5_000, 'install:0:cold': 95_000, 'process:api': 20_000, 'process:web': 12_000 },
    takes: '3 ports in one Queue lease, as yours (not counted against agents)',
    log: ['→ Fetching #91', '→ Making the worktree try-gh-91', '→ Installing: bun install --frozen-lockfile', 'bun install v1.4.4 (38afee6c8)', 'Resolving dependencies', 'Resolved, downloaded and extracted [1204]'],
  },
  first: {
    ...IDLE,
    change,
    phase: 'starting',
    since: now - 3_000,
    steps: [
      { key: 'fetch', label: 'Fetching #91', startedAt: now - 60_000, endedAt: now - 58_000 },
      { key: 'checkout:new', label: 'Making the worktree try-gh-91', startedAt: now - 58_000, endedAt: now - 52_000 },
      { key: 'install:0:cold', label: 'Installing: bun install --frozen-lockfile', startedAt: now - 52_000, endedAt: now - 3_000 },
      { key: 'process:api', label: 'Starting api', startedAt: now - 3_000, endedAt: null },
    ],
    plan: [],
    expected: {},
    log: ['→ Starting api', 'api: kehikot step: Opening the database.', 'api: waiting for http://127.0.0.1:5280/ to answer'],
  },
  running: { ...IDLE, change, phase: 'running', since: now, sha: 'a'.repeat(40), views, log, warm: ['try-gh-91', 'try-gh-90'], data: '/tmp/kehikot-try/…/scratch', files: [{ name: 'Admin credentials', path: '/tmp/kehikot-try/…/scratch/home/.app/admin.txt' }] },
  moved: { ...IDLE, change, phase: 'running', since: now, sha: 'a'.repeat(40), views, moved: true, log },
  concerned: {
    ...IDLE,
    change,
    phase: 'running',
    since: now,
    sha: 'a'.repeat(40),
    log,
    views: [
      { name: 'App', url: 'http://127.0.0.1:5281/' },
      { name: 'Compat names', url: 'http://127.0.0.1:5281/#compat', paths: ['packages/**'] },
      { name: 'Settings', url: 'http://127.0.0.1:5281/#settings', paths: ['src/settings/**'] },
      { name: 'Billing and invoices', url: 'http://127.0.0.1:5281/#billing', paths: ['src/billing/**'] },
    ],
  },
  draft: {
    ...IDLE,
    change,
    phase: 'needs-recipe',
    draft: { from: 'A guess from package.json\'s "dev" script, and "dashboard", which the README runs too, installed with bun install --frozen-lockfile.', guess: true, notes: ['A compose file names services (db, redis). Start the ones the app needs, or add them as processes.', 'turbo.json has a persistent dev task: "turbo dev" starts every package\'s dev server, each on its own port.'], recipe: { version: 1, install: ['bun install --frozen-lockfile'], processes: [{ name: 'app', start: 'bun run dev -- --host 127.0.0.1 --port "$PORT" --strictPort', port: 'PORT', env: {}, ready: '/' }], views: [], data: [], cache: [], files: [] } },
  },
  question: {
    ...IDLE,
    change,
    phase: 'needs-recipe',
    draft: (() => {
      const app = (dir: string, start: string) => ({ version: 1 as const, install: ['pnpm install --frozen-lockfile'], processes: [{ name: 'app', start: `cd ${dir} && ${start}`, port: 'PORT', env: {}, ready: '/' }], views: [], data: [], cache: [], files: [] })
      const docs = app('apps/docs', 'pnpm run dev --host 127.0.0.1 --port "$PORT" --strictPort')
      const web = app('apps/web', 'pnpm run dev --port "$PORT"')
      return {
        from: 'A guess.',
        guess: true as const,
        notes: ['The root\'s "dev" (turbo dev) starts every app at once, each on its own port; Try it starts the one you choose.'],
        recipe: docs,
        question: { text: 'This repository has 2 apps. Which app do you want to try?', choices: [{ label: 'docs (apps/docs)', recipe: docs, from: 'A guess from apps/docs\'s "dev", installed at the root with pnpm install --frozen-lockfile.' }, { label: 'web (apps/web)', recipe: web, from: 'A guess from apps/web\'s "dev", installed at the root with pnpm install --frozen-lockfile.' }] },
      }
    })(),
  },
  found: { ...IDLE, change, phase: 'needs-recipe', found: true },
  failed: { ...IDLE, change, phase: 'failed', failure: { key: 'install:0:cold', label: 'Installing: bun install --frozen-lockfile', exit: 1, lines: ['bun install v1.4.4 (38afee6c8)', 'error: lockfile had changes, but lockfile is frozen', 'note: try re-running without --frozen-lockfile and commit the updated lockfile'] }, reported: { by: 'auto', outcome: 'sent', why: '' }, fixes: [{ label: 'Install without a frozen lockfile', why: 'The lockfile is out of date with the manifest in this change.', recipe: { version: 1, install: ['bun install'], processes: [{ name: 'web', start: 'bun run dev', port: 'PORT', env: {}, ready: '/' }], views: [], data: [], cache: [], files: [] } }], why: 'web stopped (exit 1). Last said: web: error: Cannot find module \'@/canvas\'', log },
}
const selection = which === 'several' ? ['gh#91', 'gh#90'] : which === 'none' || which === 'branch' ? [] : ['gh#91']
const host = {
  where: 'hosted',
  /* A host that draws the header, as Kehikot does: the page draws no control of its own. */
  drawsHeader: true,
  projectPath: '/Users/someone/Projects/kehikko',
  theme: params.get('theme') === 'dark' ? 'dark' : 'light',
  selection,
  space: [],
  kehikko: 'main',
  trackerAt: null,
  content: [],
  spaceBranch: which === 'branch' ? 'space/try-it-slots' : null,
  spaceName: 'Try it',
  header: () => {},
  request: async (method: string, params: { refs?: string[]; url?: string; archive?: string; n?: number }) => method === 'tracker.image' ? picture(params.url!) : method.startsWith('tracker.shot') ? shots(method, params) : ({ rows: params.refs ? [which === 'look' || which === 'shots' ? LOOK : ONE, TWO].filter((one) => params.refs!.includes(one.ref)) : [ONE, TWO], sources: [], at: '2026-12-10T00:00:00Z' }),
  openAddress: async () => ({ outcome: 'shown', why: '' }),
  locate: async () => ({ outcome: 'taken', why: '' }),
} as unknown as Host
/* The person's standing checklist, as the module that keeps it answers: every state, who said it, and notes. */
const LIST: ChecklistSaid = {
  source: 'kehikot.checklist',
  standing: {
    id: 'prs',
    name: 'What every pull request owes',
    items: [
      { id: 'a', text: 'Tests cover the change, and one of them failed before it', state: 'passed', byPerson: false, by: 'Claude', note: 'test/setup.ts, red first' },
      { id: 'b', text: 'It looks right at every width', state: 'failed', byPerson: true, by: 'pressed in Try it', note: 'the header wraps at 280 px' },
      { id: 'c', text: 'Data written by an older version still opens', state: 'working', byPerson: false, by: 'Claude' },
      { id: 'd', text: 'Documentation says what changed', state: 'na', byPerson: true, by: 'pressed in Try it' },
      { id: 'e', text: 'Screenshots attached', state: 'blocked', byPerson: false, by: 'Claude', note: 'no browser on this machine' },
      { id: 'f', text: 'packages/kehikot-module-protocol-compat/src/environment-names.ts is the only place an old name is spelled', state: null, byPerson: false },
    ],
  },
  why: '',
}
const NO_LIST: ChecklistSaid = { source: 'kehikot.checklist', standing: null, why: 'No checklist is chosen for pull requests. Pick a checklist for pull requests in the header’s Checklist menu. You can write one there too.' }
const said = which === 'checklist' ? LIST : NO_LIST
const server: Server = {
  checklist: async () => said,
  answerLine: async () => said,
  follow: (_place, heard) => (heard(STATES[which] ?? IDLE), () => {}),
  post: async () => null,
  hunks: async () => HUNKS,
  file: async () => ({ text: 'admin@example.test / first-run-password', path: '/tmp/kehikot-try/…/scratch/home/.app/admin.txt' }),
}

createRoot(document.getElementById('root')!).render(
  <div style={{ height: '100vh' }} data-shot-ready>
    <Screen host={host} server={server} />
  </div>,
)
