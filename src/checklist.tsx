import { useCallback, useEffect, useRef, useState } from 'react'
import { Ban, Check, LoaderCircle, MessageSquare, X } from 'lucide-react'

import { contentStamp, type ContentChange } from 'kehikot-module-protocol'

import { ANSWERS, NOTE_MOST, STATE_WORDS, countSaid, lineStateSaid, refTypeOf, type Answer, type ChecklistLine, type ChecklistSaid } from '../engine/checklist.ts'
import type { Change } from '../engine/refs.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/** One answer as the page posts it: `state` null takes it back. */
export interface LineAnswer {
  ref: string
  type: 'pr' | 'mr'
  checklist: string
  item: string
  state: Answer | null
  note?: string
}
export interface ChecklistServer<Place> {
  checklist(place: Place, ref: string, type: 'pr' | 'mr'): Promise<ChecklistSaid | string>
  answerLine(place: Place, answer: LineAnswer): Promise<ChecklistSaid | string>
}

const ICONS = { working: LoaderCircle, passed: Check, failed: X, na: Ban } as const

/**
 * The person's standing checklist beside the change shown. Read when the change is shown, and again when the module
 * that keeps it says its data moved (`context.content`, by its id as `services.find` answered it); never on a timer.
 */
export function ChecklistPanel<Place>({ change, place, server, content }: { change: Change; place: Place; server: ChecklistServer<Place>; content: readonly ContentChange[] }) {
  const { ref } = change
  const type = refTypeOf(change)
  const [got, setGot] = useState<{ ref: string; said: ChecklistSaid | string; stamp: string } | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const latest = useRef(content)
  latest.current = content
  /* Only the newest question's answer is drawn: a slow earlier one never paints over it. */
  const turn = useRef(0)

  const take = useCallback(
    async (asking: Promise<ChecklistSaid | string>): Promise<ChecklistSaid | string | null> => {
      const mine = ++turn.current
      const before = latest.current
      const said = await asking.catch(() => 'Try it’s own server did not answer.')
      if (mine !== turn.current) return null
      if (typeof said !== 'string') setGot({ ref, said, stamp: said.source ? contentStamp(before, { sources: [said.source] }) : '' })
      return said
    },
    [ref],
  )
  const read = useCallback(async () => {
    const said = await take(server.checklist(place, ref, type))
    if (typeof said === 'string') setGot((was) => (was?.ref === ref && typeof was.said !== 'string' ? was : { ref, said, stamp: '' }))
  }, [take, server, place, ref, type])

  useEffect(() => {
    setRefused(null)
    void read()
    return () => void turn.current++
  }, [read])

  const shown = got?.ref === ref ? got : null
  const source = shown && typeof shown.said !== 'string' ? shown.said.source : null
  const stamp = source ? contentStamp(content, { sources: [source] }) : ''
  const moved = source !== null && stamp !== shown!.stamp
  useEffect(() => {
    if (moved) void read()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one read per move: `stamp` names it
  }, [stamp, moved])

  if (!shown) return null
  if (typeof shown.said === 'string' || !shown.said.standing) {
    return (
      <section aria-label="Checklist" className="text-xs text-muted-foreground" data-checklist="none">
        <p className="break-words">{typeof shown.said === 'string' ? `The checklist was not read: ${shown.said}` : shown.said.why}</p>
      </section>
    )
  }
  const { standing } = shown.said
  const answer = async (item: string, state: Answer | null, note: string): Promise<boolean> => {
    setSending(true)
    const said = await take(server.answerLine(place, { ref, type, checklist: standing.id, item, state, ...(state && note.trim() ? { note: note.trim() } : {}) }))
    setSending(false)
    if (said !== null) setRefused(typeof said === 'string' ? said : null)
    return said !== null && typeof said !== 'string'
  }
  return (
    <section aria-label="Checklist" className="flex min-w-0 flex-col gap-2 rounded border p-2" data-checklist={standing.id}>
      <div className="flex min-w-0 flex-col">
        <h2 className="font-medium break-words">{standing.name}</h2>
        <p className="text-xs text-muted-foreground" data-checklist-count>
          {standing.items.length ? countSaid(standing.items) : 'This checklist has no lines yet.'}
        </p>
      </div>
      {refused ? (
        <p role="alert" className="text-xs text-destructive break-words">
          Not answered: {refused}
        </p>
      ) : null}
      <ul className="flex min-w-0 flex-col gap-2">
        {standing.items.map((line) => (
          <Line key={`${ref} ${line.id}`} line={line} sending={sending} onAnswer={(state, note) => answer(line.id, state, note)} />
        ))}
      </ul>
    </section>
  )
}

/** One line: its words, its state in words, the four answers, and a note that goes with an answer. */
function Line({ line, sending, onAnswer }: { line: ChecklistLine; sending: boolean; onAnswer(state: Answer | null, note: string): Promise<boolean> }) {
  /* Null: closed. The note is sent with an answer, never on its own, and closes once that answer is taken. */
  const [note, setNote] = useState<string | null>(null)
  const offered = ANSWERS.find((one) => one === line.state) ?? null
  const press = async (state: Answer | null) => {
    if (await onAnswer(state, note ?? '')) setNote(null)
  }
  return (
    <li className="flex min-w-0 flex-col gap-1 border-t pt-2 first:border-t-0 first:pt-0" data-line={line.id} data-state={line.state ?? 'none'}>
      <p className="break-words">{line.text}</p>
      <p className="text-xs text-muted-foreground break-words" data-line-state>
        {lineStateSaid(line)}
      </p>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label={`Answer: ${line.text}`}>
        {ANSWERS.map((state) => {
          const Icon = ICONS[state]
          const on = line.state === state
          return (
            <Button key={state} size="sm" variant={on ? 'secondary' : 'ghost'} className="h-7 w-7 p-0" aria-pressed={on} aria-label={STATE_WORDS[state]} title={on ? `${STATE_WORDS[state]} (press to take back)` : STATE_WORDS[state]} disabled={sending} onClick={() => void press(on ? null : state)}>
              <Icon className="size-4" aria-hidden />
            </Button>
          )
        })}
        <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-expanded={note !== null} aria-label="Note" title="Note" onClick={() => setNote(note === null ? (line.byPerson ? (line.note ?? '') : '') : null)}>
          <MessageSquare className="size-4" aria-hidden />
        </Button>
      </div>
      {note !== null ? (
        <form
          className="flex min-w-0 flex-wrap items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault()
            if (offered) void press(offered)
          }}
        >
          <Input value={note} maxLength={NOTE_MOST} onChange={(event) => setNote(event.target.value)} aria-label={`Note: ${line.text}`} placeholder={offered ? 'A short note' : 'Sent with your answer'} className="h-7 min-w-0 flex-1 basis-32 px-2 text-xs md:text-xs" />
          {offered ? (
            <Button type="submit" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={sending}>
              Save
            </Button>
          ) : null}
        </form>
      ) : null}
    </li>
  )
}
