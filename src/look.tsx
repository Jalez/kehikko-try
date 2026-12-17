import { useEffect, useRef, useState } from 'react'

import { trackerImageResult, type TrackerImageRefusal } from 'kehikot-module-protocol'

import { picturesSaid, shotsSaid, type Evidence, type Picture } from '../engine/evidence.ts'
import { Button } from '@/components/ui/button'
import type { Host } from '@/wire/use-kehikot'

/** How many pictures one press fetches. */
export const PICTURES_A_PRESS = 6

const REFUSED: Record<TrackerImageRefusal, string> = {
  host: 'the tracker does not keep it.',
  type: 'it is not a picture that can be shown.',
  size: 'it is too large to show.',
  unreadable: 'the tracker would not give it.',
}

/** A picture asked for: on its way, its bytes as a `blob:` address of this page, or why there is none. */
type Got = { at: 'reading' } | { at: 'shown'; src: string } | { at: 'refused'; why: string }

/**
 * What there is to look at before a try: the change's own pictures, a deployed preview, and CI's pictures. Nothing is
 * fetched or opened before a press. An address goes to the host (`address.open`), never into the page as a link.
 */
export function LookPanel({ evidence, changeRef, title, host }: { evidence: Evidence; changeRef: string; title: string; host: Host }) {
  const [said, setSaid] = useState<string | null>(null)
  const open = async (url: string, slot: string, what: string) => {
    const answer = await host.openAddress(url, { title: `${what} · ${title}`.slice(0, 120), slot }).catch(() => ({ outcome: 'declined' as const, why: '' }))
    setSaid(answer?.outcome === 'declined' ? answer.why || 'Kehikot did not open it.' : null)
  }
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded border p-2" aria-label="Look first" data-look>
      {evidence.pictures.length > 0 ? <Pictures evidence={evidence} changeRef={changeRef} host={host} /> : null}
      {evidence.previews.map((preview, at) => (
        <Row key={preview.url} said={preview.host} tip={preview.url} label="Open preview" onPress={() => void open(preview.url, `preview-${at}`, 'Preview')} />
      ))}
      {evidence.shots.map((run, at) => (
        <Row key={run.url} said={shotsSaid(run)} tip={run.jobs.join('\n')} label="Open CI run" onPress={() => void open(run.url, `ci-${at}`, 'CI pictures')} />
      ))}
      {said ? (
        <p role="alert" className="text-xs text-destructive break-words">
          {said}
        </p>
      ) : null}
    </section>
  )
}

/** What it is, in words, and its press. The words wrap whole; the press goes under them where both do not fit. */
function Row({ said, tip, label, disabled, onPress }: { said: string; tip?: string; label: string | null; disabled?: boolean; onPress(): void }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1" data-look-row>
      <p className="min-w-0 break-words text-xs" title={tip}>
        {said}
      </p>
      {label ? (
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" aria-label={`${label}: ${said}`} disabled={disabled} onClick={onPress}>
          {label}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * The change's own pictures, fetched by the host one after the other on a press (`tracker.image`, with the person's own
 * sign-in), a few at a time. What was shown stays when the tracker is read again; a new one waits for a press.
 */
function Pictures({ evidence, changeRef, host }: { evidence: Evidence; changeRef: string; host: Host }) {
  const [got, setGot] = useState<Record<string, Got>>({})
  const [large, setLarge] = useState<string | null>(null)
  const alive = useRef(true)
  const made = useRef<string[]>([])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      for (const src of made.current.splice(0)) URL.revokeObjectURL(src)
    }
  }, [])

  const asked = evidence.pictures.filter((one) => got[one.url])
  const waiting = evidence.pictures.filter((one) => !got[one.url])
  const next = waiting.slice(0, PICTURES_A_PRESS)
  const reading = asked.some((one) => got[one.url]!.at === 'reading')

  const fetchOne = async (url: string): Promise<Got> => {
    try {
      const answer = trackerImageResult.parse(await host.request('tracker.image', { ref: changeRef, url }))
      if (answer.outcome === 'declined') return { at: 'refused', why: REFUSED[answer.why] }
      const bytes = Uint8Array.from(atob(answer.base64), (one) => one.charCodeAt(0))
      if (!alive.current) return { at: 'reading' }
      const src = URL.createObjectURL(new Blob([bytes], { type: answer.mime }))
      made.current.push(src)
      return { at: 'shown', src }
    } catch {
      return { at: 'refused', why: 'Kehikot did not fetch it.' }
    }
  }
  const show = async () => {
    setGot((was) => ({ ...was, ...Object.fromEntries(next.map((one) => [one.url, { at: 'reading' } as Got])) }))
    for (const { url } of next) {
      if (!alive.current) return
      const one = await fetchOne(url)
      if (alive.current) setGot((was) => ({ ...was, [url]: one }))
    }
  }

  const label = waiting.length === 0 ? null : asked.length > 0 ? `Show ${next.length} more` : next.length < waiting.length ? `Show ${next.length} of ${waiting.length}` : 'Show'
  const named = (picture: Picture) => picture.alt || `Picture ${evidence.pictures.indexOf(picture) + 1}`
  const refused = asked.flatMap((one) => {
    const state = got[one.url]!
    return state.at === 'refused' ? [{ url: one.url, said: `${named(one)}: ${state.why}` }] : []
  })
  return (
    <div className="flex min-w-0 flex-col gap-1" aria-busy={reading}>
      <Row said={picturesSaid(evidence)} label={label} disabled={reading} onPress={() => void show()} />
      {asked.length > refused.length ? (
        <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
          {asked.map((picture) => {
            const state = got[picture.url]!
            if (state.at === 'refused') return null
            if (state.at === 'reading') return <div key={picture.url} className="h-24 rounded border bg-muted" role="img" aria-label={`Reading ${named(picture)}`} />
            const on = large === picture.url
            return (
              <button
                key={picture.url}
                type="button"
                className={`min-w-0 overflow-hidden rounded border bg-muted ${on ? 'col-span-full' : 'h-24'}`}
                aria-pressed={on}
                title={`${named(picture)}\n${on ? 'Press to make it small' : 'Press to make it large'}`}
                onClick={() => setLarge(on ? null : picture.url)}
                data-picture
              >
                <img src={state.src} alt={named(picture)} className={on ? 'h-auto w-full' : 'size-full object-contain'} />
              </button>
            )
          })}
        </div>
      ) : null}
      {refused.map((one) => (
        <p key={one.url} className="break-words text-xs text-muted-foreground">
          {one.said}
        </p>
      ))}
    </div>
  )
}
