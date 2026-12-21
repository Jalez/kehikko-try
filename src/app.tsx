import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { trackerReadingResult, type TrackerRow } from 'kehikot-module-protocol'
import { ask, follow } from 'kehikot-module-protocol/client'
import { Cover, coverFor, useServerStanding } from 'kehikot-module-protocol/client/react'

import { changeOf, hereTarget, keyOf, moved, pickOf, type Change, type Choice } from '../engine/refs.ts'
import { TOP_LEVEL, aboutOf, foldBody, foldCommits, type About, type AboutCommit } from '../engine/about.ts'
import { evidenceOf, lookSaid } from '../engine/evidence.ts'
import { fileLocation, hunkLocation, hunkSaid, locateSaid, type Hunk, type LocateAnswer } from '../engine/locations.ts'
import { recipeText, type Draft } from '../engine/recipe.ts'
import { concernSaid, viewsConcerned } from '../engine/concerned.ts'
import type { TryRecipe } from 'kehikot-module-protocol'
import { BUSY, IDLE, changeSaid, lineSaid, stateSaid, type TryState } from '../engine/state.ts'
import { HeaderFallback, headerFallbackShows } from 'kehikot-module-protocol/client/header-fallback'
import { Button } from '@/components/ui/button'
import { headerItems, pressed } from '@/header'
import { useKehikot, type Host } from '@/wire/use-kehikot'
import { Starting } from '@/starting'
import { LookPanel } from '@/look'
import { ChecklistPanel, type ChecklistServer } from '@/checklist'
import type { ChecklistSaid } from '../engine/checklist.ts'

/**
 * The page. It follows the change picked on the kehikko (`context.selection`, read through `tracker.get`), declares
 * the header (Try, Stop, Refresh, Open views), and hears its server's state for this kehikko on `/api/events`. Every
 * act is the person's press, posted to the server with the page's ticket; a view opens through the host
 * (`address.open`), in whichever module shows pages.
 */

/** What the page asks its own server, as a plain object, so a test draws the screen with a made-up one. */
export interface Server extends ChecklistServer<Place> {
  follow(place: Place, heard: (state: TryState) => void): () => void
  post(path: string, body: Record<string, unknown>): Promise<string | null>
  /** A file the recipe names, on the person's press: its text and where it is, or why not. */
  file(place: Place, name: string): Promise<{ text: string; path: string } | string>
  /** The change's hunks per file, from its warm worktree when that is at its head; null when they are not known. */
  hunks(place: Place, change: Record<string, unknown>): Promise<Record<string, Hunk[]> | null>
}

type Place = { project: string; kehikko: string | null }

/** The checklist out of this server's answer, or why not. */
async function checklistOf(path: string, body: Record<string, unknown>): Promise<ChecklistSaid | string> {
  const asked = await ask<{ checklist?: ChecklistSaid }>(path, { body })
  if (!asked.ok) return asked.error
  return asked.body?.checklist ?? 'It answered nothing that reads.'
}

export const realServer: Server = {
  checklist: (place, ref, type) => checklistOf('api/checklist', { ...place, ref, type }),
  answerLine: (place, answer) => checklistOf('api/checklist/answer', { ...place, ...answer }),
  follow(place, heard) {
    return follow<{ phase?: unknown }>('api/events', (event) => {
      if (event && typeof event === 'object' && typeof event.phase === 'string') heard(event as unknown as TryState)
    }, { query: { project: place.project, ...(place.kehikko ? { kehikko: place.kehikko } : {}) }, probe: true })
  },
  async post(path, body) {
    const asked = await ask(path, { body })
    return asked.ok ? null : asked.error
  },
  async file(place, name) {
    const asked = await ask<{ text?: unknown; path?: unknown }>('api/file', { body: { ...place, name } })
    if (!asked.ok) return asked.error
    return { text: String(asked.body?.text ?? ''), path: String(asked.body?.path ?? '') }
  },
  async hunks(place, change) {
    const asked = await ask<{ hunks?: unknown }>('api/hunks', { body: { ...place, change } })
    const hunks = asked.ok ? asked.body?.hunks : null
    return hunks && typeof hunks === 'object' ? (hunks as Record<string, Hunk[]>) : null
  },
}

/** The picked changes and, when none is, the open changes the space holds, read from the host's tracker reading. */
function useChoice(host: Host): { pendingPick: boolean; choice: Choice; rows: readonly TrackerRow[] } {
  const [rows, setRows] = useState<readonly TrackerRow[]>([])
  const [held, setHeld] = useState<readonly TrackerRow[]>([])
  const { request, selection, space, trackerAt, projectPath } = host
  const refs = selection.join('\n')
  // An empty row list can also mean the tracker has not answered the current pick yet.
  const [resolved, setResolved] = useState<{ projectPath: string; refs: string } | null>(null)
  const pendingPick = !!refs && (resolved?.projectPath !== projectPath || resolved?.refs !== refs)
  useEffect(() => {
    if (!projectPath) return
    let current = true
    const read = async (params: Record<string, unknown>) => {
      try {
        const answer = trackerReadingResult.safeParse(await request('tracker.get', params))
        return answer.success ? answer.data.rows : []
      } catch {
        return []
      }
    }
    void (async () => {
      const picked = refs ? await read({ refs: refs.split('\n').slice(0, 50) }) : []
      if (!current) return
      setRows(picked)
      setResolved({ projectPath, refs })
      const changes = picked.filter((row) => row.kind === 'change')
      setHeld(changes.length === 0 ? await read({ space }) : [])
    })()
    return () => {
      current = false
    }
  }, [request, refs, space, trackerAt, projectPath])
  const choice = useMemo(() => pickOf(selection, rows, held), [selection, rows, held])
  return { pendingPick, choice, rows: [...rows, ...held] }
}

/**
 * The change shown, with its detail (`detail: 'detail'`, one ref), for About and for what there is to look at: read
 * when the change or the tracker reading moves (`trackerAt`), never on a timer. A detail the host has not read yet comes back without it and a read
 * is started; `trackerAt` moves when it lands.
 */
function useDetail(host: Host, change: Change | null): TrackerRow | null {
  const [row, setRow] = useState<TrackerRow | null>(null)
  const { request, trackerAt, projectPath } = host
  const ref = change && !change.local ? change.ref : null
  useEffect(() => {
    if (!projectPath || !ref) return setRow(null)
    let current = true
    void (async () => {
      try {
        const answer = trackerReadingResult.safeParse(await request('tracker.get', { refs: [ref], detail: 'detail' }))
        if (current) setRow(answer.success ? (answer.data.rows.find((one) => one.ref === ref) ?? null) : null)
      } catch {
        if (current) setRow(null)
      }
    })()
    return () => {
      current = false
    }
  }, [request, ref, trackerAt, projectPath])
  return row && ref && row.ref === ref ? row : null
}

/**
 * Tell the server what is picked once the tracker said its head, and when it is none again: it may fetch that head
 * ahead of a Try (`server/ahead.ts`), and starts nothing. What becomes of it is not said on the page.
 */
function usePick(server: Server, place: Place | null, target: Change | null, head: string | undefined): void {
  const told = useRef<string | null>(null)
  const change = target && !target.local && head ? { ...target, headSha: head } : null
  const key = place && change ? JSON.stringify([place, change]) : null
  useEffect(() => {
    if (!place || told.current === key) return
    told.current = key
    void server.post('api/pick', { ...place, change }).catch(() => undefined)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the place, the change and its head
  }, [server, key])
}

/**
 * Tell the server when the host's tracker reading moved: it asks that reading about the changes it keeps a worktree
 * of, picked or not, and cleans up the merged and closed ones (`server/settled.ts`).
 */
function useReread(server: Server, place: Place | null, trackerAt: string | null): void {
  useEffect(() => {
    if (place && trackerAt) void server.post('api/reread', { ...place }).catch(() => undefined)
  }, [server, place, trackerAt])
}

export function App() {
  const pressRef = useRef<(item: string, value: unknown, pass?: string) => string | void>(() => undefined)
  /* The host's pass for the person showing this container, when it sends one with `kehikot.visible`: a run that
     starts because they showed it leases as theirs. Spent by the first start; gone when the page is hidden. */
  const shownPass = useRef<string | null>(null)
  /* `pass`: the host's proof that the person pressed with their own click (protocol 2.170.0); handed on with a Try. */
  const host = useKehikot({
    onPress: ({ item, value, pass }) => pressRef.current(item, value, pass),
    onVisible: (visible: boolean, pass?: unknown) => void (shownPass.current = visible && typeof pass === 'string' ? pass : null),
  })
  return <Screen host={host} server={realServer} pressRef={pressRef} shownPass={shownPass} />
}

export function Screen({
  host,
  server,
  pressRef,
  shownPass,
}: {
  host: Host
  server: Server
  pressRef?: { current: (item: string, value: unknown, pass?: string) => string | void }
  shownPass?: { current: string | null }
}) {
  const standing = useServerStanding()
  const cover = coverFor({ ...host, server: standing }, { project: true })
  const { pendingPick, choice, rows } = useChoice(host)
  const [state, setState] = useState<TryState>(IDLE)
  const [chosen, setChosen] = useState<Change | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const place = useMemo<Place | null>(() => (host.projectPath ? { project: host.projectPath, kehikko: host.kehikko } : null), [host.projectPath, host.kehikko])

  /* The server's state for this kehikko, as it changes. Leaving closes the stream, and the server stops the run. */
  useEffect(() => {
    if (!place) return
    setState(IDLE)
    return server.follow(place, setState)
  }, [server, place])

  /* A pick from the offer holds while the selection stays as it is. */
  const selectionKey = host.selection.join('\n')
  useEffect(() => setChosen(null), [selectionKey])

  /* Nothing picked: the space's own checkout, run in place (its worktree, else the project folder), unless the person
     chose a change it holds. The server says which once it has looked; until then, the guess from the space's branch. */
  const guess = useMemo(() => (!pendingPick && choice.kind === 'none' && host.projectPath ? hereTarget(host.space, host.spaceName, host.spaceBranch) : null), [pendingPick, choice.kind, host.projectPath, host.space, host.spaceName, host.spaceBranch])
  const here = guess && state.change?.local && keyOf(state.change) === keyOf(guess) ? state.change : guess
  const target: Change | null = choice.kind === 'one' ? choice.change : (chosen ?? here)
  const showing = target ?? state.change ?? null
  const detailed = useDetail(host, showing)
  const about = useMemo(() => aboutOf(detailed), [detailed])
  const evidence = useMemo(() => evidenceOf(detailed), [detailed])
  usePick(server, place, target, target && about?.ref === target.ref ? about.head : undefined)
  useReread(server, place, host.trackerAt)
  /* What became of the shown change's worktree, when the line about the tried one does not already say it. */
  const gone = showing && !(state.phase === 'stopped' && state.change && keyOf(state.change) === keyOf(showing)) ? state.gone[keyOf(showing)] : undefined
  const noTarget =
    choice.kind === 'several' ? 'Several pull or merge requests are picked: choose one below.' : 'Pick one pull or merge request on the kehikko first.'

  /* The tracker read the tried change again: say "New commits" when its head moved. Never restarts. */
  const tried = state.change
  const latest = useMemo(() => {
    if (!tried) return null
    const row = rows.find((one) => one.kind === 'change' && one.repo === tried.repo && one.number === tried.number && one.host === tried.host)
    return row ? changeOf(row) : null
  }, [rows, tried])
  const hasMoved = Boolean(tried && state.sha && latest && moved({ ...tried, sha: state.sha }, latest))
  useEffect(() => {
    if (place && tried && hasMoved !== state.moved) void server.post('api/seen', { ...place, moved: hasMoved })
  }, [place, tried, hasMoved, state.moved, server])

  /* Seconds in the body while something is busy: a clock for the eye only; the server does nothing on it. */
  const busy = BUSY.includes(state.phase)
  useEffect(() => {
    if (!busy) return
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [busy])

  /* The views the tried change concerns, from the files the tracker reading lists for it: unknown until its detail is read whole. */
  const changedFiles = useMemo(() => {
    if (!about || !about.read || about.filesClipped || !tried) return null
    if (about.change.repo !== tried.repo || about.change.number !== tried.number) return null
    return Object.values(about.filesIn).flat()
  }, [about, tried])
  const concern = useMemo(() => viewsConcerned(state.views, changedFiles), [state.views, changedFiles])
  const concerned = useMemo(() => concern.open.map((one) => one.at), [concern])
  const concernWords = useMemo(() => concernSaid(state.views, concern), [state.views, concern])

  const open = useCallback(
    async (at: number) => {
      const view = state.views[at]
      if (!view) return
      /* Each view in a slot of its own (protocol 2.166.0): a module that shows pages keeps them side by side. */
      const answer = await host.openAddress(view.url, { title: `${view.name} · ${tried ? changeSaid(tried) : 'Try it'}`.slice(0, 120), slot: `view-${at}` })
      setSaid(answer?.outcome === 'declined' ? (answer.why || 'Kehikot did not open it.') : null)
    },
    [host, state.views, tried],
  )

  /* The views the change concerns open once a run is up, each in its own slot: the person pressed Try to see them, all at once. */
  const openedFor = useRef<number | null>(null)
  useEffect(() => {
    if (state.phase === 'running' && concerned.length > 0 && openedFor.current !== state.since) {
      openedFor.current = state.since
      void (async () => {
        for (const at of concerned) await open(at)
      })()
    }
  }, [state.phase, state.since, concerned, open])

  const act = useCallback(
    async (path: string, extra: Record<string, unknown> = {}) => {
      if (!place) return
      setSaid(await server.post(path, { ...place, ...extra }))
    },
    [place, server],
  )

  const press = useCallback(
    (item: string, value: unknown, pass?: string): string | void => {
      const asked = pressed(item, value, state, concerned)
      /* The host's pass for the person's own press, handed to the server with the Try it starts: its lease is theirs. */
      const proof = pass ? { personPass: pass } : {}
      if (typeof asked === 'string') return asked
      if (asked.act === 'try') {
        if (!target) return noTarget
        void act('api/try', { change: target, ...proof })
      } else if (asked.act === 'stop') void act('api/stop')
      else if (asked.act === 'fix') void act('api/report')
      else if (asked.act === 'refresh') {
        if (!tried) return 'Nothing has been tried yet.'
        void act('api/try', { change: latest ?? tried, ...proof })
      } else void open(asked.at)
    },
    [state, target, noTarget, act, tried, latest, open, concerned],
  )
  if (pressRef) pressRef.current = press

  /* With no change picked, the space's own checkout starts by itself when the person shows the container: once per
     showing, and again when a pick is cleared back to it. Never on a timer, and never over what already runs it: a
     Stop holds until the container is shown again. A picked change still starts only on Try. */
  const showings = useRef(0)
  const wasVisible = useRef(false)
  if (host.visible && !wasVisible.current) showings.current += 1
  wasVisible.current = host.visible
  const startedFor = useRef<string | null>(null)
  const hereKey = target?.local ? `${showings.current}|${keyOf(target)}` : null
  useEffect(() => {
    /* A change picked: the space's checkout starts again once the pick is cleared back to it. */
    if (hereKey === null) startedFor.current = null
    if (!host.visible || !place || !target?.local || hereKey === null || startedFor.current === hereKey) return
    startedFor.current = hereKey
    const same = state.change?.local && keyOf(state.change) === keyOf(target)
    if (same && (BUSY.includes(state.phase) || state.phase === 'running' || state.phase === 'needs-recipe')) return
    const pass = shownPass?.current ?? null
    if (shownPass) shownPass.current = null
    void act('api/try', { change: target, ...(pass ? { personPass: pass } : {}) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a showing or a target, never on the state
  }, [hereKey, host.visible, place])

  const items = useMemo(() => headerItems({ state, target, noTarget, concerned }), [state, target, noTarget, concerned])
  const { header } = host
  useEffect(() => header(items), [header, items])

  return (
    <div className="flex h-full min-w-0 flex-col text-sm" data-try-page>
      {headerFallbackShows(host, { whileListening: false }) ? (
        <header className="flex min-h-9 shrink-0 items-center gap-2 border-b px-2">
          <span className="text-xs font-medium">Try it</span>
          <HeaderFallback host={host} items={items} onPress={({ item, value }) => void press(item, value)} align="left" className="relative shrink-0" />
        </header>
      ) : null}
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
        {cover ? (
          <Cover state={cover} name="Try it" />
        ) : (
          <>
            <section aria-live="polite" className="flex flex-col gap-1">
              {state.change ? <p className="font-medium break-words">{changeSaid(state.change)}</p> : null}
              <p className="text-muted-foreground break-words">
                {stateSaid(state, now) ? `${stateSaid(state, now)}. ` : ''}
                {state.phase === 'idle' && evidence ? lookSaid(evidence) : lineSaid(state)}
              </p>
              {gone ? (
                <p className="text-muted-foreground break-words" data-gone>
                  {gone}
                </p>
              ) : null}
              {said ? (
                <p role="alert" className="text-destructive break-words">
                  {said}
                </p>
              ) : null}
            </section>

            <Starting state={state} now={now} />

            <Offer choice={choice} chosen={chosen} here={here} onChoose={setChosen} />

            {about && evidence ? <LookPanel key={about.ref} evidence={evidence} changeRef={about.ref} title={about.title} host={host} /> : null}

            {about ? <AboutPanel about={about} host={host} server={server} place={place} warm={`${state.sha ?? ''} ${state.warm.join(' ')} ${state.fetched ?? ''}`} /> : null}

            {place && showing && !showing.local ? <ChecklistPanel key={keyOf(showing)} change={showing} place={place} server={server} content={host.content} /> : null}

            {state.phase === 'failed' ? <Failed state={state} onFix={() => void act('api/report')} onTake={(at) => void act('api/fix', { at })} /> : null}

            {state.phase === 'running' && state.views.length > 0 ? (
              <section className="flex flex-col gap-1" aria-label="Views">
                {concern.open.map(({ at }) => {
                  const view = state.views[at]!
                  const why = concernWords.because[at]
                  return (
                    <div key={view.url} className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <Button size="sm" variant="outline" onClick={() => void open(at)}>
                          Open {view.name}
                        </Button>
                        <span className="truncate text-xs text-muted-foreground">{view.url}</span>
                      </div>
                      {why ? (
                        <p className="text-xs text-muted-foreground break-all" data-view-why>
                          {why}
                        </p>
                      ) : null}
                    </div>
                  )
                })}
                {concernWords.line ? <p className="text-xs text-muted-foreground break-words">{concernWords.line}</p> : null}
              </section>
            ) : null}

            {state.phase === 'needs-recipe' && state.draft && !state.found ? <DraftOffer draft={state.draft} onUse={(where, choice) => void act('api/accept', { where, ...(choice === null ? {} : { choice }) })} /> : null}

            {state.data && state.phase === 'running' ? <DataFiles state={state} place={place} server={server} onSaid={setSaid} /> : null}

            {state.log.length > 0 && !BUSY.includes(state.phase) ? (
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">What it printed</summary>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words">{state.log.join('\n')}</pre>
              </details>
            ) : null}
          </>
        )}
      </main>
    </div>
  )
}

/** How many lines of a description show before "Show more". */
const BODY_LINES = 6

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/**
 * What the change is about: its title, its description as text (line breaks kept, folded after a few lines; never
 * markup or a link) and the files it touches by area. All from the tracker reading; nothing runs.
 */
/**
 * The change's hunks, when its warm worktree is at its head: asked when the change or its head shows, and again when
 * the warm worktrees move (`warm`), never on a timer. Null until then, and a file press goes to its line 1.
 */
function useHunks(server: Server, place: Place | null, about: About, warm: string): Record<string, Hunk[]> | null {
  const [hunks, setHunks] = useState<{ key: string; hunks: Record<string, Hunk[]> | null } | null>(null)
  const { ref, head, base, change } = about
  const key = `${ref} ${head ?? ''} ${base ?? ''}`
  useEffect(() => {
    if (!place || !head || !base) return setHunks(null)
    let current = true
    void server.hunks(place, { ...change, headSha: head, baseBranch: base }).then(
      (found) => current && setHunks({ key, hunks: found }),
      () => current && setHunks({ key, hunks: null }),
    )
    return () => {
      current = false
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the change, its head and base
  }, [server, place, key, warm])
  return hunks && hunks.key === key ? hunks.hunks : null
}

function AboutPanel({ about, host, server, place, warm }: { about: About; host: Host; server: Server; place: Place | null; warm: string }) {
  const [whole, setWhole] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => setWhole(false), [about.title])
  useEffect(() => setSaid(null), [about.ref])
  const hunks = useHunks(server, place, about, warm)
  const go = async (path: string, hunk: Hunk | null) => {
    const location = hunk ? hunkLocation(about.ref, path, hunk, about.head) : fileLocation(about.ref, path, hunks?.[path] ?? [], about.head)
    if (!location) return setSaid(`${path} cannot be pointed at.`)
    let answer: LocateAnswer = null
    try {
      answer = ((await host.locate?.(location)) ?? null) as LocateAnswer
    } catch {
      answer = null
    }
    setSaid(locateSaid(answer, path, hunk ? hunkSaid(hunk) : null))
  }
  const fold = foldBody(about.body, whole ? Number.MAX_SAFE_INTEGER : BODY_LINES)
  const more = foldBody(about.body, BODY_LINES).more
  const { stat } = about
  const lines = (area: { additions: number; deletions: number; counted: boolean }) => `+${area.additions}${area.counted ? '' : '?'} −${area.deletions}${area.counted ? '' : '?'}`
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded border p-2" aria-label="About" data-about>
      <h2 className="font-medium break-words">{about.title}</h2>
      {!about.read ? (
        <p className="text-xs text-muted-foreground">Reading the description and files…</p>
      ) : (
        <>
          {fold.shown ? (
            <div className="flex flex-col gap-1">
              <p className="whitespace-pre-wrap break-words text-xs" data-about-body>
                {fold.shown}
                {about.bodyClipped && (whole || more === 0) ? '\n…' : ''}
              </p>
              {more > 0 ? (
                <div>
                  <Button size="sm" variant="ghost" className="h-6 px-1 text-xs" onClick={() => setWhole(!whole)}>
                    {whole ? 'Show less' : `Show ${plural(more, 'more line')}`}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No description.</p>
          )}
          {about.commits && about.commits.length > 0 ? <Commits key={about.ref} commits={about.commits} total={about.commitTotal} beyond={about.commitsBeyond} /> : null}
          {stat.files > 0 ? (
            <div className="flex flex-col gap-0.5 text-xs" aria-label="Files by area">
              <p className="text-muted-foreground">
                {plural(stat.files, 'file')}
                {about.filesClipped ? ' or more' : ''}, {lines(stat)}
              </p>
              <ul className="flex flex-col gap-0.5">
                {stat.areas.map((area) => (
                  <li key={area.name} className="flex min-w-0 flex-col">
                    <div className="flex min-w-0 items-baseline gap-2" data-area title={`${area.name}: ${plural(area.files, 'file')}, ${lines(area)}`}>
                      <span className="min-w-0 flex-1 truncate font-mono">{area.name}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{area.files}</span>
                      <span className="shrink-0 tabular-nums text-green-700 dark:text-green-400">+{area.additions}</span>
                      <span className="shrink-0 tabular-nums text-red-700 dark:text-red-400">−{area.deletions}</span>
                    </div>
                    <ul className="flex min-w-0 flex-col pl-2">
                      {(about.filesIn[area.name] ?? []).map((path) => (
                        <li key={path} className="flex min-w-0 flex-wrap items-baseline gap-x-2.5" data-file={path}>
                          <button type="button" className="min-w-0 max-w-full truncate text-left font-mono underline-offset-2 hover:underline" title={`Go to ${path}`} onClick={() => void go(path, null)}>
                            {area.name === TOP_LEVEL ? path : path.slice(area.name.length + 1)}
                          </button>
                          {(hunks?.[path] ?? []).map((hunk) => (
                            <button key={`${hunk.oldStart} ${hunk.newStart}`} type="button" className="shrink-0 tabular-nums text-muted-foreground underline-offset-2 hover:underline" title={`Go to ${path}, ${hunkSaid(hunk)}`} data-hunk onClick={() => void go(path, hunk)}>
                              {hunkSaid(hunk)}
                            </button>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
              {said ? (
                <p className="break-words text-muted-foreground" role="status" data-located>
                  {said}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}

/**
 * A change's commits, newest last: each its short sha and title, as text, cut where it does not fit and whole in its
 * tooltip. The newest few are shown; the earlier ones fold away, and what the tracker has beyond the reading is said.
 */
function Commits({ commits, total, beyond }: { commits: AboutCommit[]; total: number; beyond: number | 'some' }) {
  const [whole, setWhole] = useState(false)
  const { shown, earlier } = foldCommits(commits, whole)
  const toggle = (label: string) => (
    <div>
      <Button size="sm" variant="ghost" className="h-6 px-1 text-xs" onClick={() => setWhole(!whole)}>
        {label}
      </Button>
    </div>
  )
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-xs" aria-label="Commits" data-commits>
      <p className="text-muted-foreground">{plural(total, 'commit')}</p>
      {earlier > 0 ? toggle(`Show ${earlier} earlier`) : null}
      {earlier === 0 && beyond !== 0 ? (
        <p className="text-muted-foreground" data-commits-beyond>
          {beyond === 'some' ? 'More on the tracker' : `${beyond} more on the tracker`}
        </p>
      ) : null}
      <ol className="flex min-w-0 flex-col gap-0.5">
        {shown.map((commit) => (
          <li
            key={commit.sha}
            className="flex min-w-0 items-baseline gap-2"
            title={[commit.title, [commit.sha, commit.author].filter(Boolean).join(' · ')].filter(Boolean).join('\n')}
            data-commit={commit.sha}
          >
            <span className="shrink-0 font-mono text-muted-foreground">{commit.short}</span>
            <span className={`min-w-0 flex-1 truncate${commit.title ? '' : ' text-muted-foreground'}`}>{commit.title || 'No message'}</span>
          </li>
        ))}
      </ol>
      {whole && foldCommits(commits, false).earlier > 0 ? toggle('Show fewer') : null}
    </div>
  )
}

/** Several picked, or none: say so and offer them, never guess one. */
function Offer({ choice, chosen, here, onChoose }: { choice: Choice; chosen: Change | null; here: Change | null; onChoose(change: Change | null): void }) {
  if (choice.kind === 'one') return null
  const nothing = choice.kind === 'none' && choice.issues > 0 ? 'What is picked is not a pull or merge request. ' : 'Nothing is picked. '
  const said =
    choice.kind === 'several'
      ? 'Several pull or merge requests are picked. Choose the one to try:'
      : here
        ? `${nothing}${choice.offer.length > 0 ? 'Try it runs this, or choose a change the space holds:' : 'Try it runs this:'}`
        : choice.offer.length > 0
          ? `${nothing}Choose one this space holds:`
          : 'Pick one pull or merge request on the kehikko, in any module that lists them.'
  return (
    <section className="flex flex-col gap-1" aria-label="Choose a change">
      <p className="text-muted-foreground">{said}</p>
      {here && choice.offer.length === 0 ? (
        <p className="break-words" data-here>
          {changeSaid(here)}.
        </p>
      ) : null}
      {here && choice.offer.length > 0 ? <Choose change={here} on={chosen === null} onChoose={() => onChoose(null)} /> : null}
      {choice.offer.slice(0, 12).map((change) => (
        <Choose key={keyOf(change)} change={change} on={chosen !== null && keyOf(chosen) === keyOf(change)} onChoose={() => onChoose(change)} />
      ))}
    </section>
  )
}

/** One change (or the space's branch) to choose: its words cut with an ellipsis where they do not fit, whole in the tooltip. */
function Choose({ change, on, onChoose }: { change: Change; on: boolean; onChoose(): void }) {
  const said = changeSaid(change)
  return (
    <Button size="sm" variant={on ? 'secondary' : 'ghost'} aria-pressed={on} title={said} className="w-full min-w-0 justify-start" onClick={onChoose} data-choose>
      <span className="min-w-0 truncate">{said}</span>
    </Button>
  )
}

/**
 * The run's data (Jalez/kehikko#773): its scratch folder opened in the person's file manager, and each file the recipe
 * names (first-run credentials) shown as text, both only on their press.
 */
function DataFiles({ state, place, server, onSaid }: { state: TryState; place: Place | null; server: Server; onSaid(said: string | null): void }) {
  const [shown, setShown] = useState<{ name: string; text: string; path: string } | null>(null)
  return (
    <section className="flex flex-col gap-1" aria-label="Data">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void (place ? server.post('api/folder', { ...place }).then(onSaid) : undefined)}>
          Open data folder
        </Button>
        {state.files.map((file) => (
          <Button
            key={file.name}
            size="sm"
            variant="outline"
            title={file.path}
            onClick={() =>
              void (async () => {
                if (!place) return
                const got = await server.file(place, file.name)
                if (typeof got === 'string') onSaid(got)
                else setShown({ name: file.name, ...got })
              })()
            }
          >
            Show {file.name}
          </Button>
        ))}
      </div>
      {shown ? (
        <div className="flex flex-col gap-1" data-shown-file>
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate" title={shown.path}>
              {shown.name}: {shown.path}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setShown(null)}>
              Hide
            </Button>
          </div>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border p-2 text-xs">{shown.text}</pre>
        </div>
      ) : null}
    </section>
  )
}

/**
 * A failed try (Jalez/kehikko#777): the step, its exit code and last lines, and what became of telling the kehikko's
 * agent, which Try it does by itself once per failure. "Fix with agent" tells it again, on the person's press.
 */
function Failed({ state, onFix, onTake }: { state: TryState; onFix(): void; onTake(at: number): void }) {
  const failure = state.failure
  const reported = state.reported
  const said =
    reported === null
      ? null
      : reported.outcome === 'sent'
        ? reported.by === 'auto'
          ? 'Told the kehikko’s agent; it will tell you when Try can be pressed again.'
          : 'Sent to the kehikko’s agent.'
        : `Not sent to the agent: ${reported.why}`
  return (
    <section className="flex flex-col gap-1" aria-label="What failed" data-failed>
      {failure ? (
        <p className="text-xs break-words">
          {failure.label}
          {failure.exit !== null ? ` (exit ${failure.exit})` : ''}
        </p>
      ) : null}
      {failure && failure.lines.length > 0 ? <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border p-2 text-xs">{failure.lines.join('\n')}</pre> : null}
      {said ? (
        <p className="text-xs text-muted-foreground break-words" data-reported={reported?.outcome}>
          {said}
        </p>
      ) : null}
      {state.fixes.length > 0 ? (
        <div className="flex flex-col gap-1" aria-label="Fixes">
          <p className="text-xs text-muted-foreground">A fix the run points to. A press changes the recipe and tries again:</p>
          {state.fixes.map((fix, at) => (
            <div key={fix.label} className="flex min-w-0 flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => onTake(at)} title={fix.why}>
                {fix.label}
              </Button>
              <span className="text-xs text-muted-foreground break-words">{fix.why}</span>
            </div>
          ))}
        </div>
      ) : null}
      <div>
        <Button size="sm" variant="outline" onClick={onFix}>
          Fix with agent
        </Button>
      </div>
    </section>
  )
}

/**
 * A draft recipe: one plain question when the repository holds several apps, then what the recipe will run (install,
 * then each process), then one press to use it. Nothing runs before that press.
 */
function DraftOffer({ draft, onUse }: { draft: Draft; onUse(where: 'mine' | 'repository', choice: number | null): void }) {
  const [picked, setPicked] = useState<number | null>(null)
  const question = draft.question
  const key = question ? question.choices.map((one) => one.label).join('\u0000') : ''
  useEffect(() => setPicked(null), [key])
  const chosen = question ? (picked === null ? null : (question.choices[picked] ?? null)) : { recipe: draft.recipe, from: draft.from }
  return (
    <section className="flex flex-col gap-2" aria-label="Draft recipe">
      {question ? (
        <div className="flex flex-col gap-1" role="group" aria-label={question.text}>
          <p className="break-words">{question.text}</p>
          <div className="flex flex-wrap gap-2">
            {question.choices.map((choice, at) => (
              <Button key={choice.label} size="sm" variant={picked === at ? 'default' : 'outline'} aria-pressed={picked === at} onClick={() => setPicked(at)}>
                {choice.label}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {chosen ? (
        <>
          <p className="text-muted-foreground break-words">{chosen.from} Nothing runs until you use it.</p>
          <Runs recipe={chosen.recipe} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => onUse('mine', question ? picked : null)} title="Try it keeps this recipe for you, for this repository, and starts it. Nothing is written to the repository.">
              Use this recipe
            </Button>
            <Button size="sm" variant="outline" onClick={() => onUse('repository', question ? picked : null)} title="Written to your checkout to commit: .kehikot/try/recipe.json, or kehikot.try.json where the repository ignores .kehikot/. Then it starts.">
              Write it to the repository
            </Button>
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">The recipe as a file</summary>
            <pre className="max-h-48 overflow-auto rounded border p-2">{recipeText(chosen.recipe)}</pre>
          </details>
        </>
      ) : null}
      {draft.notes.length > 0 ? (
        <ul className="list-disc pl-4 text-xs text-muted-foreground" aria-label="What else the repository says">
          {draft.notes.map((note) => (
            <li key={note} className="break-words">
              {note}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

/** What a recipe will run, in order: each install line, then each process and its start line. */
function Runs({ recipe }: { recipe: TryRecipe }) {
  return (
    <ol className="flex flex-col gap-0.5 rounded border p-2 font-mono text-xs" aria-label="What it will run">
      {recipe.install.map((line) => (
        <li key={`install ${line}`} className="break-words">{`Install: ${line}`}</li>
      ))}
      {recipe.processes.map((process) => (
        <li key={`process ${process.name}`} className="break-words">{`${process.name}: ${process.start}`}</li>
      ))}
    </ol>
  )
}
