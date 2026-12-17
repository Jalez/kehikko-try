import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, render } from '@testing-library/react'

import { IDLE, type TryState } from '../engine/state.ts'
import { Screen, type Server } from '../src/app.tsx'
import type { Host } from '../src/wire/use-kehikot.ts'

/** What the page tells its server of the pick: the change and its head once the tracker said it, and when it is none. */

afterEach(cleanup)

const HEAD = 'a'.repeat(40)
const row = (number: number, headSha: string | null) => ({
  ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo: 'Jalez/app', number, kind: 'change', state: 'open', title: `Change ${number}`, url: '', labels: [], assignees: [], links: [], readAt: '2026-12-10T00:00:00Z',
  baseBranch: 'main',
  ...(headSha ? { detail: { body: '', bodyClipped: false, files: [], filesClipped: false, readAt: '2026-12-10T00:00:00Z', headSha } } : {}),
})

function page(selection: string[], rows: unknown[]) {
  const posted: { path: string; body: Record<string, unknown> }[] = []
  const hunksAsked: unknown[] = []
  let heard: (state: TryState) => void = () => {}
  const host = (picked: string[]) => ({
    where: 'hosted', projectPath: '/p/app', theme: 'light', selection: picked, space: SPACE, kehikko: 'main', trackerAt: null, content: [], spaceBranch: null, spaceName: 'Auth',
    header: () => {}, request, openAddress: async () => null, locate: async () => null,
  }) as unknown as Host
  const SPACE: string[] = []
  const request = async (_method: string, params: unknown) => ({ rows: (rows as { ref: string }[]).filter((one) => (params as { refs?: string[] }).refs?.includes(one.ref)), sources: [], at: '2026-12-10T00:00:00Z' })
  const server = {
    follow: (_place: unknown, listener: (state: TryState) => void) => ((heard = listener), () => {}),
    post: async (path: string, body: Record<string, unknown>) => (posted.push({ path, body }), 'not said on the page'),
    checklist: async () => ({ source: 'x', standing: null, why: 'None.' }),
    answerLine: async () => ({ source: 'x', standing: null, why: 'None.' }),
    hunks: async (_place: unknown, change: unknown) => (hunksAsked.push(change), null),
    file: async () => '',
  } as unknown as Server
  const drawn = render(<Screen host={host(selection)} server={server} />)
  return {
    posted: () => posted.filter((one) => one.path === 'api/pick'),
    hunksAsked,
    say: (state: TryState) => act(() => heard(state)),
    pick: (picked: string[]) => drawn.rerender(<Screen host={host(picked)} server={server} />),
    text: () => drawn.container.textContent ?? '',
  }
}

const settle = () => act(async () => { await Bun.sleep(10) })

describe('the pick, told to the server', () => {
  test('with the head the tracker says, once; and when nothing is picked any more', async () => {
    const one = page(['gh#7'], [row(7, HEAD)])
    await settle()
    expect(one.posted()).toHaveLength(1)
    expect(one.posted()[0]!.body).toMatchObject({ project: '/p/app', kehikko: 'main', change: { number: 7, headSha: HEAD } })
    expect(one.text()).not.toContain('not said on the page')
    one.pick([])
    await settle()
    expect(one.posted()).toHaveLength(2)
    expect(one.posted()[1]!.body.change).toBeNull()
  })

  test('a change whose head is not known yet, and no pick at all, are not told', async () => {
    const unread = page(['gh#7'], [row(7, null)])
    const none = page([], [])
    await settle()
    expect(unread.posted()).toEqual([])
    expect(none.posted()).toEqual([])
  })

  test('its hunks are asked again once it is fetched', async () => {
    const one = page(['gh#7'], [row(7, HEAD)])
    await settle()
    const before = one.hunksAsked.length
    one.say({ ...IDLE, fetched: `gh-7 ${HEAD}` })
    await settle()
    expect(one.hunksAsked.length).toBe(before + 1)
  })
})
