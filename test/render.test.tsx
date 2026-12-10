import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { IDLE, type TryState } from '../engine/state.ts'
import { Screen, type Server } from '../src/app.tsx'
import type { Host } from '../src/wire/use-kehikot.ts'

afterEach(cleanup)

const row = (ref: string, number: number, kind = 'change') => ({
  ref, tracker: 'github', host: 'github.com', repo: 'Jalez/app', number, kind, state: 'open', title: `Change ${number}`, url: '', labels: [], assignees: [], links: [], readAt: '2026-12-10T00:00:00Z',
})

function makeHost(selection: string[], rows: unknown[], held: unknown[] = []) {
  const headers: unknown[][] = []
  const opened: string[] = []
  const host: Host = {
    where: 'hosted',
    projectPath: '/p/app',
    theme: 'light',
    selection,
    space: [],
    kehikko: 'main',
    trackerAt: null,
    header: (items: unknown[]) => void headers.push(items),
    request: async (_method: string, params: unknown) => ({ rows: (params as { refs?: unknown }).refs ? rows : held, sources: [], at: '2026-12-10T00:00:00Z' }),
    openAddress: async (url: string) => (opened.push(url), { outcome: 'shown', why: '' }),
  } as unknown as Host
  return { host, headers, opened }
}

function makeServer() {
  let heard: (state: TryState) => void = () => {}
  const posted: { path: string; body: Record<string, unknown> }[] = []
  const server: Server = {
    follow: (_place, listener) => ((heard = listener), () => {}),
    post: async (path, body) => (posted.push({ path, body }), null),
  }
  return { server, posted, say: (state: TryState) => act(() => heard(state)) }
}

const settle = () => act(async () => { await Bun.sleep(5) })

describe('the page', () => {
  test('one change picked: Try is pressable, and a press posts it', async () => {
    const { host, headers } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, posted } = makeServer()
    const press = { current: (_item: string, _value: unknown): string | void => undefined }
    render(<Screen host={host} server={server} pressRef={press} />)
    await settle()
    const last = headers.at(-1) as { id: string; disabled?: string | null }[]
    expect(last.find((one) => one.id === 'try')!.disabled).toBeNull()
    act(() => void press.current('try', undefined))
    await settle()
    expect(posted[0]).toMatchObject({ path: 'api/try', body: { project: '/p/app', kehikko: 'main', change: { number: 7 } } })
  })

  test('several picked: says so and offers them; nothing is guessed', async () => {
    const { host, headers } = makeHost(['gh#7', 'gh#8'], [row('gh#7', 7), row('gh#8', 8)])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(page.getByText(/Several pull or merge requests are picked/)).toBeTruthy()
    const last = headers.at(-1) as { id: string; disabled?: string | null }[]
    expect(last.find((one) => one.id === 'try')!.disabled).toContain('Several')
    fireEvent.click(page.getByText('#8 Change 8'))
    await settle()
    const after = headers.at(-1) as { id: string; disabled?: string | null }[]
    expect(after.find((one) => one.id === 'try')!.disabled).toBeNull()
  })

  test('nothing picked: offers the open changes the space holds', async () => {
    const { host } = makeHost([], [], [row('gh#3', 3)])
    const { server } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    expect(page.getByText(/Nothing is picked/)).toBeTruthy()
    expect(page.getByText('#3 Change 3')).toBeTruthy()
  })

  test('running: the first view opens through the host once, and each view has its button', async () => {
    const { host, opened } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    say({ ...IDLE, phase: 'running', since: 5, change: row('gh#7', 7) as never, sha: 'a'.repeat(40), views: [{ name: 'App', url: 'http://127.0.0.1:5281/' }, { name: 'Alone', url: 'http://127.0.0.1:5282/app' }] })
    await settle()
    expect(opened).toEqual(['http://127.0.0.1:5281/'])
    fireEvent.click(page.getByText('Open Alone'))
    await settle()
    expect(opened).toEqual(['http://127.0.0.1:5281/', 'http://127.0.0.1:5282/app'])
  })

  test('a draft is shown as text with Use this recipe; notes go only on Send', async () => {
    const { host } = makeHost(['gh#7'], [row('gh#7', 7)])
    const { server, posted, say } = makeServer()
    const page = render(<Screen host={host} server={server} />)
    await settle()
    say({ ...IDLE, phase: 'needs-recipe', change: row('gh#7', 7) as never, draft: { from: 'package.json\'s "dev" script.', recipe: { version: 1, install: [], processes: [{ name: 'app', start: '<b>x</b>', port: 'PORT', env: {}, ready: '/' }], views: [], data: [] } } })
    await settle()
    expect(page.container.querySelector('b')).toBeNull()
    expect(page.getByText(/<b>x<\/b>/)).toBeTruthy()
    fireEvent.change(page.getByLabelText(/Notes while you test/), { target: { value: 'Looks good' } })
    expect(posted.some((one) => one.path === 'api/notes')).toBe(false)
    fireEvent.click(page.getByText('Send'))
    await settle()
    expect(posted.find((one) => one.path === 'api/notes')!.body.text).toBe('Looks good')
    fireEvent.click(page.getByText('Use this recipe'))
    await settle()
    expect(posted.some((one) => one.path === 'api/accept')).toBe(true)
  })
})
