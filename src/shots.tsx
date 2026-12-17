import { useEffect, useRef, useState } from 'react'

import { TRACKER_SHOTS_WITHIN_MS, trackerImageResult, trackerShotsOpenResult, trackerShotsResult, type TrackerImageRefusal, type TrackerShotArchive, type TrackerShotsOpen } from 'kehikot-module-protocol'

import { plural, shotsSaid, type ShotRun } from '../engine/evidence.ts'
import { archiveSaid, picturesFirst, SHOTS_REFUSED, tooLarge } from '../engine/shots.ts'
import { Press, Row, Thumbs } from '@/thumbs'
import type { Host } from '@/wire/use-kehikot'

/** How many archives are listed before a press for the rest. */
const ARCHIVES_SHOWN = 6
const NO_ANSWER = 'Kehikot did not answer. Try again.'
const GONE = 'Kehikot no longer keeps it. Pick the change again to open its archive.'
const REFUSED: Record<TrackerImageRefusal, string> = { host: GONE, type: GONE, size: GONE, unreadable: GONE }

/** The run a press reads: one of the change's own checks, which the host judges again. */
interface Run {
  ref: string
  run: string
}

const Said = ({ children }: { children: string }) => (
  <p role="status" className="break-words text-xs text-muted-foreground">
    {children}
  </p>
)

/** Whether it is still drawn: an answer that lands after the person moved on is dropped. */
function useAlive() {
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  return alive
}

/**
 * A CI run that took pictures. Nothing of it is read until See pictures, which lists the archives it kept with their
 * sizes; pressing one downloads it and shows its pictures. A run the host cannot read offers only its own page.
 */
export function ShotsRow({ run, changeRef, host, onOpen }: { run: ShotRun; changeRef: string; host: Host; onOpen(): void }) {
  const [archives, setArchives] = useState<{ list: TrackerShotArchive[]; clipped: boolean } | null>(null)
  const [all, setAll] = useState(false)
  const [asking, setAsking] = useState(false)
  const [why, setWhy] = useState<string | null>(null)
  const alive = useAlive()
  const { check } = run
  const said = shotsSaid(run)

  const list = async (at: Run) => {
    setAsking(true)
    setWhy(null)
    const answer = await host.request('tracker.shots', { ...at }).then((one) => trackerShotsResult.parse(one)).catch(() => null)
    if (!alive.current) return
    setAsking(false)
    if (answer?.outcome === 'listed') {
      setArchives({ list: picturesFirst(answer.archives), clipped: answer.clipped })
      if (!answer.archives.length) setWhy('This run kept no archive.')
    } else setWhy(answer ? SHOTS_REFUSED[answer.why] : NO_ANSWER)
  }

  const shown = archives ? (all ? archives.list : archives.list.slice(0, ARCHIVES_SHOWN)) : []
  const rest = archives ? archives.list.length - shown.length : 0
  return (
    <div className="flex min-w-0 flex-col gap-1" aria-busy={asking}>
      <Row said={said} tip={run.jobs.join('\n')}>
        {check && !archives?.list.length ? <Press label="See pictures" of={said} disabled={asking} onPress={() => void list({ ref: changeRef, run: check })} /> : null}
        <Press label="Open CI run" of={said} onPress={onOpen} />
      </Row>
      {why ? <Said>{why}</Said> : null}
      {check && shown.length ? (
        <div className="flex min-w-0 flex-col gap-1 border-l pl-2" role="group" aria-label="Archives of the run">
          {shown.map((archive) => (
            <Archive key={archive.id} archive={archive} at={{ ref: changeRef, run: check }} host={host} />
          ))}
          {rest > 0 ? (
            <Row said={`${plural(rest, 'more archive')}`}>
              <Press label="List all" of={plural(rest, 'more archive')} onPress={() => setAll(true)} />
            </Row>
          ) : archives?.clipped ? (
            <Said>The run kept more archives than these. Open the CI run to see them all.</Said>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function Archive({ archive, at, host }: { archive: TrackerShotArchive; at: Run; host: Host }) {
  const [opened, setOpened] = useState<Extract<TrackerShotsOpen, { outcome: 'opened' }> | null>(null)
  const [asking, setAsking] = useState(false)
  const [why, setWhy] = useState<string | null>(null)
  const alive = useAlive()
  const said = archiveSaid(archive)

  const open = async () => {
    setAsking(true)
    setWhy(null)
    /* What was shown as its size is all that is agreed to: the host stops a download past it. */
    const answer = await host
      .request('tracker.shotsOpen', { ...at, archive: archive.id, most: Math.max(1, archive.bytes) }, { within: TRACKER_SHOTS_WITHIN_MS })
      .then((one) => trackerShotsOpenResult.parse(one))
      .catch(() => null)
    if (!alive.current) return
    setAsking(false)
    if (answer?.outcome === 'opened') setOpened(answer)
    else setWhy(answer ? SHOTS_REFUSED[answer.why] : NO_ANSWER)
  }

  const label = asking ? 'Downloading…' : archive.held ? 'Show' : 'Download'
  return (
    <div className="flex min-w-0 flex-col gap-1" aria-busy={asking} data-archive>
      {opened ? (
        <Thumbs
          said={`${archive.name} · ${plural(opened.pictures.length, 'picture')}${opened.clipped ? ' or more' : ''}`}
          pictures={opened.pictures.map((one) => ({ key: String(one.n), name: one.label || `Picture ${one.n + 1}` }))}
          refused={REFUSED}
          opened
          read={async (n) => trackerImageResult.parse(await host.request('tracker.shot', { ...at, archive: archive.id, n: Number(n) }))}
        />
      ) : (
        <Row said={said}>{tooLarge(archive) ? null : <Press label={label} of={said} disabled={asking} onPress={() => void open()} />}</Row>
      )}
      {why ? <Said>{why}</Said> : null}
    </div>
  )
}
