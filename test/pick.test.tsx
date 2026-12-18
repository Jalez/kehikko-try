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

function page(selection: string[], rows: unknown[], at: string | null = null) {
  const posted: { path: string; body: Record<string, unknown> }[] = []
  const hunksAsked: unknown[] = []
  let heard: (state: TryState) => void = () => {}
  const host = (picked: string[], trackerAt = at) => ({
    where: 'hosted', projectPath: '/p/app', theme: 'light', selection: picked, space: SPACE, kehikko: 'main', trackerAt, content: [], spaceBranch: null, spaceName: 'Auth',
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
    reread: () => posted.filter((one) => one.path === 'api/reread').map((one) => one.body),
    moved: (trackerAt: string) => drawn.rerender(<Screen host={host(selection, trackerAt)} server={server} />),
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

describe('tried changes that are merged or closed', () => {
  const PLACE = { project: '/p/app', kehikko: 'main' }

  test('the server is told when the host’s tracker reading moves, picked or not, and at no other time', async () => {
    const one = page([], [])
    await settle()
    expect(one.reread()).toEqual([])
    one.moved('2026-12-17T01:00:00Z')
    await settle()
    expect(one.reread()).toEqual([PLACE])
    one.say({ ...IDLE, fetched: 'x' })
    one.moved('2026-12-17T01:00:00Z')
    await settle()
    expect(one.reread()).toHaveLength(1)
    one.moved('2026-12-17T02:00:00Z')
    await settle()
    expect(one.reread()).toHaveLength(2)
  })

  test('the page says what became of the shown change’s worktree, once, and nothing of another’s', async () => {
    const one = page(['gh#7'], [row(7, HEAD)])
    await settle()
    const seven = { ref: 'gh#7', tracker: 'github' as const, host: 'github.com', repo: 'Jalez/app', number: 7, title: 'Change 7', url: '', state: 'open' as const }
    const line = '#7 Change 7 was merged, so its worktree was removed. Try makes it again.'
    const gone = { 'github.com/Jalez/app#7': line, 'github.com/Jalez/app#8': 'of eight' }
    const times = () => one.text().split(line).length - 1
    one.say({ ...IDLE, gone })
    expect(times()).toBe(1)
    one.say({ ...IDLE, phase: 'stopped', change: seven, why: 'Stopped. Its worktree is kept warm, so Try again is quick.', gone })
    expect(times()).toBe(1)
    expect(one.text()).not.toContain('kept warm')
    one.say({ ...IDLE, phase: 'failed', change: seven, why: 'web stopped.', gone })
    expect(times()).toBe(1)
    expect(one.text()).toContain('web stopped.')
    expect(one.text()).not.toContain('of eight')
  })
})
