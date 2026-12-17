import { headerItemsSchema, type HeaderItem } from 'kehikot-module-protocol'

import type { Change } from '../engine/refs.ts'
import { BUSY, stateSaid, type TryState } from '../engine/state.ts'

/**
 * What Try it puts in its container's header: Try, Stop, Refresh and Open views, with the state in plain words
 * beside Try. The host draws them and relays a press; the page owns the state and declares the whole list again
 * whenever it changes. Pure.
 *
 * - Try, Stop and Refresh are the person's: no `agents: true`. An agent never starts, stops or refreshes a try.
 * - Try needs no confirm: the person's own press is the yes (their pick).
 * - Open views is a jump to a page of the running app: harmless, so an agent may press it.
 */

/** How long a label may be and still read in a menu 200 pixels wide. */
export const LABEL_FIT = 24

const fit = (text: string) => (text.length > LABEL_FIT ? `${text.slice(0, LABEL_FIT - 1)}…` : text)

export interface HeaderFacts {
  state: TryState
  /** The change Try would try: the one picked, or the one chosen from an offer; null when there is none. */
  target: Change | null
  /** Why there is no target, as a sentence, when there is none. */
  noTarget: string
  /** The views the change concerns, by index (`viewsConcerned`); absent: every view. */
  concerned?: readonly number[]
}

export function headerItems({ state, target, noTarget, concerned }: HeaderFacts): HeaderItem[] {
  const busy = BUSY.includes(state.phase)
  const live = busy || state.phase === 'running'
  const said = stateSaid(state, null)
  const items: unknown[] = [
    {
      kind: 'run',
      id: 'try',
      label: 'Try',
      icon: 'play',
      pinned: true,
      state: busy ? 'busy' : state.phase === 'failed' ? 'failed' : 'idle',
      result: said ? fit(said) : null,
      disabled: target ? null : noTarget,
    },
    {
      kind: 'run',
      id: 'stop',
      label: 'Stop',
      icon: 'stop',
      pinned: live,
      disabled: live ? null : 'Nothing is running.',
    },
    {
      kind: 'run',
      id: 'refresh',
      label: 'Refresh',
      icon: 'refresh',
      pinned: state.moved,
      result: state.moved ? 'New commits' : null,
      disabled: state.change && !busy ? null : state.change ? 'Wait until it has started.' : 'Nothing has been tried yet.',
    },
  ]
  /* A failure, told to the kehikko's agent on the person's press (Jalez/kehikko#777): never an agent's. */
  if (state.phase === 'failed') {
    items.push({
      kind: 'run',
      id: 'fix',
      label: 'Fix with agent',
      result: state.reported?.outcome === 'sent' ? 'Sent' : null,
    })
  }
  const shown = state.views.flatMap((view, at) => (at < 8 && (!concerned || concerned.includes(at)) ? [{ id: `view-${at}`, label: fit(view.name) }] : []))
  if (state.phase === 'running' && shown.length > 0) {
    items.push({ kind: 'go', id: 'views', label: 'Open views', agents: true, options: shown })
  }
  return headerItemsSchema.parse(items)
}

export type Press = { act: 'try' } | { act: 'stop' } | { act: 'refresh' } | { act: 'fix' } | { act: 'view'; at: number }

/** What a press asks for, or a sentence saying why it was not taken. */
export function pressed(item: string, value: unknown, state: TryState, concerned?: readonly number[]): Press | string {
  if (item === 'try') return { act: 'try' }
  if (item === 'stop') return { act: 'stop' }
  if (item === 'refresh') return { act: 'refresh' }
  if (item === 'fix') return state.phase === 'failed' ? { act: 'fix' } : 'Nothing has failed, so there is nothing to send.'
  if (item === 'views') {
    const at = typeof value === 'string' && /^view-\d$/.test(value) ? Number(value.slice(5)) : -1
    if (at >= 0 && at < state.views.length && concerned && !concerned.includes(at)) return 'This change does not touch that view.'
    return at >= 0 && at < state.views.length ? { act: 'view', at } : 'That view is not open any more.'
  }
  return `Try it has nothing called "${item.slice(0, 40)}" to press.`
}
