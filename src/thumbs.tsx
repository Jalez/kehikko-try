import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { TrackerImage, TrackerImageRefusal } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button'

/** How many pictures one press fetches. */
export const PICTURES_A_PRESS = 6

/** What it is, in words, and its presses. The words wrap whole; the presses go under them where both do not fit. */
export function Row({ said, tip, children }: { said: string; tip?: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1" data-look-row>
      <p className="min-w-0 break-words text-xs" title={tip}>
        {said}
      </p>
      {children ? <div className="flex flex-wrap gap-1">{children}</div> : null}
    </div>
  )
}

/** One press of a row; `of` is the row's words, so the press is told apart from the same press of another row. */
export function Press({ label, of, disabled, onPress }: { label: string; of: string; disabled?: boolean; onPress(): void }) {
  return (
    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" aria-label={`${label}: ${of}`} disabled={disabled} onClick={onPress}>
      {label}
    </Button>
  )
}

export interface Thumb {
  key: string
  name: string
}

/** A picture asked for: on its way, its bytes as a `blob:` address of this page, or why there is none. */
type Got = { at: 'reading' } | { at: 'shown'; src: string } | { at: 'refused'; why: string }

/**
 * Pictures the host gives one after the other on a press, a few at a time, small until pressed. What was shown stays
 * when the list is read again; a new one waits for a press. `opened`: the press that made this list is the first one.
 */
export function Thumbs({ said, pictures, refused, opened = false, read }: {
  said: string
  pictures: readonly Thumb[]
  refused: Record<TrackerImageRefusal, string>
  opened?: boolean
  read(key: string): Promise<TrackerImage>
}) {
  const [got, setGot] = useState<Record<string, Got>>({})
  const [large, setLarge] = useState<string | null>(null)
  const alive = useRef(true)
  const made = useRef<string[]>([])

  const asked = pictures.filter((one) => got[one.key])
  const waiting = pictures.filter((one) => !got[one.key])
  const next = waiting.slice(0, PICTURES_A_PRESS)
  const reading = asked.some((one) => got[one.key]!.at === 'reading')

  const readOne = async (key: string): Promise<Got> => {
    try {
      const answer = await read(key)
      if (answer.outcome === 'declined') return { at: 'refused', why: refused[answer.why] }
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
    setGot((was) => ({ ...was, ...Object.fromEntries(next.map((one) => [one.key, { at: 'reading' } as Got])) }))
    for (const { key } of next) {
      if (!alive.current) return
      const one = await readOne(key)
      if (alive.current) setGot((was) => ({ ...was, [key]: one }))
    }
  }
  useEffect(() => {
    alive.current = true
    if (opened) void show()
    return () => {
      alive.current = false
      for (const src of made.current.splice(0)) URL.revokeObjectURL(src)
    }
  }, [])

  const label = waiting.length === 0 ? null : asked.length > 0 ? `Show ${next.length} more` : next.length < waiting.length ? `Show ${next.length} of ${waiting.length}` : 'Show'
  const declined = asked.flatMap((one) => {
    const state = got[one.key]!
    return state.at === 'refused' ? [{ key: one.key, said: `${one.name}: ${state.why}` }] : []
  })
  return (
    <div className="flex min-w-0 flex-col gap-1" aria-busy={reading}>
      <Row said={said}>{label ? <Press label={label} of={said} disabled={reading} onPress={() => void show()} /> : null}</Row>
      {asked.length > declined.length ? (
        <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
          {asked.map(({ key, name }) => {
            const state = got[key]!
            if (state.at === 'refused') return null
            if (state.at === 'reading') return <div key={key} className="h-24 rounded border bg-muted" role="img" aria-label={`Reading ${name}`} />
            const on = large === key
            return (
              <button
                key={key}
                type="button"
                className={`min-w-0 overflow-hidden rounded border bg-muted ${on ? 'col-span-full' : 'h-24'}`}
                aria-pressed={on}
                title={`${name}\n${on ? 'Press to make it small' : 'Press to make it large'}`}
                onClick={() => setLarge(on ? null : key)}
                data-picture
              >
                <img src={state.src} alt={name} className={on ? 'h-auto w-full' : 'size-full object-contain'} />
              </button>
            )
          })}
        </div>
      ) : null}
      {declined.map((one) => (
        <p key={one.key} className="break-words text-xs text-muted-foreground">
          {one.said}
        </p>
      ))}
    </div>
  )
}
