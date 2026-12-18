import { isAbsolute } from 'node:path'

import { askHost, establishBuild, mintTicket, refuseTicket, type Reply, type Stream } from 'kehikot-module-protocol/serve'
import { checklistAnswerParams, checkoutsListResult, KEHIKKO_KEY, type MadeCheckout, PRESS_PASS, manifestSchema, serviceDescriptor, type Manifest } from 'kehikot-module-protocol'

import { DECLARED, ID, VERSION } from './manifest.ts'
import { changeSchema, proposalSchema, readTry, TRY_TOOLS, type Tool } from './server/door.ts'
import { WIRE, answerLine, readChecklist, type ChecklistWire } from './server/checklist.ts'
import { readHunks, type HunkChange } from './server/hunks.ts'
import { realSystem, type System } from './server/system.ts'
import { Tries, type QueueLines } from './server/tries.ts'

/**
 * Every door but the page, as one function (`answer`) and one stream (`stream`). `doors()` in vite.config.ts and
 * `run()` in serve.ts are the only things that touch a socket, which is what lets the tests call these directly.
 *
 * - `GET /api/state` and the stream `/api/events`: one kehikko's try, as `TryState`.
 * - `POST /api/try`, `/api/stop`, `/api/accept`, `/api/seen`, `/api/checklist/answer`: the person's presses, each with
 *   the page's ticket. No agent reaches them: the MCP door only reads.
 * - `POST /api/pick`: what is picked, which only gets its head fetched (`server/ahead.ts`).
 * - `POST /api/reread`: the host's tracker reading moved. What it says is asked of the host here, never taken from the page.
 * - When the last page of a kehikko goes (its stream closes), what runs for it is stopped.
 */

/** A change as the page names it for its hunks: only what finds its worktree and its base. */
function hunkChangeOf(value: unknown): HunkChange | null {
  if (!value || typeof value !== 'object') return null
  const one = value as Record<string, unknown>
  const text = (key: string) => (typeof one[key] === 'string' && (one[key] as string).length <= 255 ? (one[key] as string) : undefined)
  if (one.tracker !== 'github' && one.tracker !== 'gitlab') return null
  const number = one.number
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) return null
  const host = text('host')
  const repo = text('repo')
  if (!host || !repo) return null
  return { tracker: one.tracker, host, repo, number, headSha: text('headSha'), baseBranch: text('baseBranch') }
}

export const TICKET = mintTicket()
export const BUILD = establishBuild({ version: VERSION, dir: import.meta.dirname })
export const MANIFEST: Manifest = manifestSchema.parse(DECLARED)

export const ours = (path: string): boolean => path === '/healthz' || path === '/mcp' || path.startsWith('/api/')

const ok = (body: unknown): Reply => ({ status: 200, body })
const bad = (why: string, status = 400): Reply => ({ status, body: { ok: false, error: why } })

/** The work queue here, from its descriptor as the host holds it: its lease and install lines. Never by name. */
export async function queueFor(project: string): Promise<QueueLines | null> {
  const found = await askHost('services.find', { service: 'work.queue' }, { module: ID, project })
  if (!found.ok) return null
  for (const provider of found.data.providers ?? []) {
    const queue = serviceDescriptor('work.queue', provider.descriptor)
    if (queue) return { name: queue.name, ...(queue.lease ? { lease: queue.lease } : {}), ...(queue.run.install ? { install: queue.run.install } : {}), ...(queue.personFlag ? { personFlag: queue.personFlag } : {}) }
  }
  return null
}

/* ------------------------------------------------------------------ the engine and who watches it */

const watchers = new Map<string, Set<(event: unknown) => void>>()

/**
 * A failed try told to the kehikko's agent (Jalez/kehikko#777): news to the kehikko's place (`messages.tell`), which
 * the host hands only to that kehikko's agent module's sessions (its primary, `takesPlaceNews`). Plain text.
 */
export async function reportTo(project: string, kehikko: string, text: string): Promise<{ sent: boolean; why: string }> {
  const told = await askHost('messages.tell', { to: { place: { kehikko } }, body: text, kind: 'report', thread: 'try-it' }, { module: ID, project })
  if (!told.ok) return { sent: false, why: told.why }
  const said = told.data as { outcome?: string; why?: string }
  return said.outcome === 'sent' ? { sent: true, why: '' } : { sent: false, why: said.why || 'Kehikot did not send it.' }
}

/** What the host's one tracker reading says of these refs now; null when the host does not answer. Nothing is fetched for it. */
async function readingOf(project: string, refs: readonly string[]): Promise<unknown> {
  const read = await askHost('tracker.get', { refs: [...refs] }, { module: ID, project })
  return read.ok ? read.data : null
}

/** The worktrees the host made for the project's spaces (`checkouts.list`); null when it does not answer. */
export async function checkoutsOf(project: string): Promise<readonly MadeCheckout[] | null> {
  const read = await askHost('checkouts.list', {}, { module: ID, project })
  if (!read.ok) return null
  const parsed = checkoutsListResult.safeParse(read.data)
  return parsed.success ? parsed.data.checkouts : null
}

let tries = new Tries({ system: realSystem(), queue: queueFor, changed: tell, told: tellProject, reading: readingOf, checkouts: checkoutsOf, report: reportTo, said: (line) => console.log(`${new Date().toISOString()} ${line}`) })
let system: System = tries.options.system
let wire: ChecklistWire = WIRE

/** Every open page of a project. */
export function tellProject(project: string): void {
  for (const key of watchers.keys()) if (key.startsWith(Tries.key(project, null))) tell(key)
}

/** Every open page of a kehikko: its try's state. */
export function tell(key: string): void {
  const state = tries.state(key)
  for (const emit of watchers.get(key) ?? []) emit(state)
}

/** For tests: an engine of their own. */
export function useTries(made: Tries): void {
  tries = made
  system = made.options.system
  watchers.clear()
}

/** For tests: a checklist keeper of their own. */
export function useChecklistWire(made: ChecklistWire): void {
  wire = made
}

export function stopEverything(): void {
  tries.stopAll()
}

/* ------------------------------------------------------------------ reading a request */

function placeOf(source: { project?: unknown; kehikko?: unknown }): { project: string; kehikko: string | null } | string {
  const project = typeof source.project === 'string' ? source.project : ''
  if (!project || !isAbsolute(project) || project.length > 4096) return 'Say which project, by its folder.'
  const kehikko = typeof source.kehikko === 'string' && KEHIKKO_KEY.test(source.kehikko) ? source.kehikko : null
  return { project, kehikko }
}

/* ------------------------------------------------------------------ the MCP door */

interface Rpc {
  id?: number | string
  method?: string
  params?: { name?: string; arguments?: Record<string, unknown> }
}

async function mcp(rpc: Rpc): Promise<Reply> {
  const reply = (result: unknown) => ok({ jsonrpc: '2.0', id: rpc.id ?? null, result })
  const text = (said: string, isError = false) => reply({ content: [{ type: 'text', text: said }], ...(isError ? { isError } : {}) })
  if (rpc.method === 'initialize') {
    return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: ID, version: VERSION }, instructions: MANIFEST.mcp?.about ?? '' })
  }
  if (typeof rpc.method === 'string' && rpc.method.startsWith('notifications/')) return { status: 202, body: null }
  if (rpc.method === 'tools/list') return reply({ tools: TRY_TOOLS as readonly Tool[] })
  if (rpc.method === 'tools/call') {
    const name = String(rpc.params?.name ?? '')
    if (name !== 'read_try' && name !== 'propose_recipe') return text(`There is no tool "${name.slice(0, 60)}" here. This door has read_try and propose_recipe: the person starts and stops a try.`, true)
    const project = rpc.params?.arguments?.project
    if (typeof project !== 'string' || !isAbsolute(project)) return text(`Say which project, by its absolute folder: ${name} { project }.`, true)
    if (name === 'propose_recipe') {
      const read = proposalSchema.safeParse(rpc.params?.arguments)
      if (!read.success) {
        const issue = read.error.issues[0]
        return text(`That recipe does not read${issue?.path.length ? ` (${issue.path.join('.')})` : ''}: ${issue?.message ?? 'it is not a recipe'}.`, true)
      }
      return tries.propose(project, read.data.recipe, read.data.why).then(
        (said) => text(said),
        (error: unknown) => text(error instanceof Error ? error.message : String(error), true),
      )
    }
    const now = tries.inProject(project)
    if (now.length > 0) return text(readTry(project, now, system.now()))
    return tries.draftFor(project).then(
      (draft) => text(readTry(project, now, system.now(), draft)),
      () => text(readTry(project, now, system.now())),
    )
  }
  return { status: 404, body: { jsonrpc: '2.0', id: rpc.id ?? null, error: { code: -32601, message: String(rpc.method) } } }
}

/* ------------------------------------------------------------------ the doors */

export const stream: Stream = (method, path, query, emit) => {
  if (path !== '/api/events') return null
  if (method !== 'GET') return { reply: bad('The events door answers GET.', 405) }
  const place = placeOf({ project: query.get('project'), kehikko: query.get('kehikko') })
  if (typeof place === 'string') return { reply: bad(place) }
  const key = Tries.key(place.project, place.kehikko)
  const set = watchers.get(key) ?? new Set()
  watchers.set(key, set)
  set.add(emit)
  emit(tries.state(key))
  return {
    close() {
      set.delete(emit)
      if (set.size === 0) {
        watchers.delete(key)
        tries.pick(place.project, place.kehikko, null)
        tries.stop(key, 'Stopped when the kehikko closed. Its worktree is kept warm, so Try again is quick.')
      }
    },
  }
}

export async function answer(
  method: string,
  path: string,
  query: URLSearchParams,
  body: Record<string, unknown> | null,
  ticket: string | null,
): Promise<Reply | null> {
  if (path === '/healthz') return ok({ ok: true, id: ID, version: VERSION })

  if (path === '/mcp') {
    if (method !== 'POST') return bad('The MCP door takes POST.', 405)
    if (!body || typeof body.method !== 'string') return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'not a request' } } }
    return mcp(body as Rpc)
  }

  if (path === '/api/state' && method === 'GET') {
    const place = placeOf({ project: query.get('project'), kehikko: query.get('kehikko') })
    if (typeof place === 'string') return bad(place)
    return ok({ ok: true, state: tries.state(Tries.key(place.project, place.kehikko)) })
  }

  if (method === 'POST' && ['/api/try', '/api/stop', '/api/accept', '/api/fix', '/api/seen', '/api/file', '/api/folder', '/api/report', '/api/hunks', '/api/pick', '/api/reread', '/api/checklist', '/api/checklist/answer'].includes(path)) {
    const refused = refuseTicket(ticket, TICKET)
    if (refused) return refused
    if (!body) return bad('That was not a request.')
    const place = placeOf(body)
    if (typeof place === 'string') return bad(place)
    const key = Tries.key(place.project, place.kehikko)

    if (path === '/api/try') {
      const change = changeSchema.safeParse(body.change)
      if (!change.success) return bad('Say which pull or merge request, or which space, to try.')
      /* The host's pass for the person's own press (protocol 2.170.0), kept for the lease: Queue asks the host about it. */
      const personPass = typeof body.personPass === 'string' && PRESS_PASS.test(body.personPass) ? body.personPass : null
      void tries.try(place.project, place.kehikko, change.data, personPass)
      return ok({ ok: true })
    }
    /* Where the change's hunks are, from its warm worktree when it is at the change's head; never fetched for this. */
    if (path === '/api/hunks') {
      const change = hunkChangeOf(body.change)
      if (!change) return bad('Say which pull or merge request.')
      return ok({ ok: true, ...(await readHunks(system, place.project, change)) })
    }
    /* What is picked now, or nothing: its head is fetched ahead of a Try, in a repository tried before. Nothing is started. */
    if (path === '/api/pick') {
      const change = body.change === null ? null : changeSchema.safeParse(body.change)
      if (change && (!change.success || !/^[0-9a-f]{40,64}$/.test(change.data.headSha ?? ''))) return bad('Say which pull or merge request is picked, and its head commit.')
      tries.pick(place.project, place.kehikko, change?.data ?? null)
      return ok({ ok: true })
    }
    /* The host's tracker reading moved: tried changes that are merged or closed by it are cleaned up (`server/settled.ts`). */
    if (path === '/api/reread') {
      tries.reread(place.project)
      return ok({ ok: true })
    }
    if (path === '/api/stop') {
      tries.stop(key, 'Stopped. Its worktree is kept warm, so Try again is quick.')
      return ok({ ok: true })
    }
    if (path === '/api/accept') {
      const choice = typeof body.choice === 'number' && Number.isInteger(body.choice) && body.choice >= 0 && body.choice < 16 ? body.choice : null
      const why = await tries.accept(place.project, place.kehikko, body.where === 'mine' ? 'mine' : 'repository', choice)
      return why ? bad(why) : ok({ ok: true })
    }
    /* The person's press on one fix of a failed try: the recipe changed where it was read, then Try again. */
    if (path === '/api/fix') {
      const at = typeof body.at === 'number' && Number.isInteger(body.at) && body.at >= 0 && body.at < 8 ? body.at : -1
      const why = await tries.fix(place.project, place.kehikko, at)
      return why ? bad(why, 409) : ok({ ok: true })
    }
    /* A file the recipe names, shown on the person's press only (first-run credentials): text, at most 64 KiB. */
    if (path === '/api/file') {
      const file = tries.state(key).files.find((one) => one.name === body.name)
      if (!file) return bad('The recipe names no such file for this try.')
      const text = system.read(file.path)
      if (text === null) return bad(`${file.name} is not there yet: the app may write it when it first runs.`)
      return ok({ ok: true, name: file.name, path: file.path, text: text.slice(0, 64 * 1024), clipped: text.length > 64 * 1024 })
    }
    /* The run's scratch folder, opened in the person's file manager on their press. */
    if (path === '/api/folder') {
      const data = tries.state(key).data
      if (!data) return bad('Nothing has run yet, so there is no data folder.')
      const opened = await system.run([process.platform === 'darwin' ? 'open' : 'xdg-open', data], { cwd: '/', env: system.env })
      return opened.code === 0 ? ok({ ok: true, path: data }) : bad(`The folder could not be opened: ${data}`, 502)
    }
    /* The person's "Fix with agent": the failure, told to the kehikko's agent again. */
    if (path === '/api/report') {
      const why = await tries.reportNow(key)
      return why ? bad(why, 409) : ok({ ok: true })
    }
        if (path === '/api/seen') {
      tries.seen(key, body.moved === true)
      return ok({ ok: true })
    }
    /*
     * The person's standing checklist for the change shown (server/checklist.ts), and their answer to one line. The keeper
     * records the answer as the person's on this server's word, so this is the one way to it: the page's ticket was
     * checked above, and the MCP door has no tool that answers.
     */
    if (path === '/api/checklist') {
      const { ref, type } = body
      if (typeof ref !== 'string' || !ref || ref.length > 200 || (type !== 'pr' && type !== 'mr')) return bad('Say which pull or merge request.')
      const got = await readChecklist(place, ref, type, wire)
      return got.ok ? ok({ ok: true, checklist: got.said }) : bad(got.why, 502)
    }
    const answered = checklistAnswerParams.safeParse(body)
    if (!answered.success) return bad('Say which line, and the answer: working, passed, failed, na, or null to take it back.')
    const { project: _project, ...line } = answered.data
    const got = await answerLine(place, line, wire)
    return got.ok ? ok({ ok: true, checklist: got.said }) : bad(got.why, 409)
  }

  if (path.startsWith('/api/')) return bad('Not here.', 404)
  return null
}
