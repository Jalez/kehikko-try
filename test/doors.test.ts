import { describe, expect, test } from 'bun:test'

import { DECLARED, ID } from '../manifest.ts'
import { TICKET, answer, useTries } from '../doors.ts'
import { Tries } from '../server/tries.ts'
import type { System } from '../server/system.ts'

const quiet = { run: async () => ({ code: 0, out: '', err: '' }), now: () => 0, env: {} } as unknown as System

describe('the manifest', () => {
  test('asks only for what it calls; follows the selection and the tracker', () => {
    expect(DECLARED.id).toBe(ID)
    expect(DECLARED.declares?.uses).toEqual(['trackers:read', 'address:open', 'services:read', 'agents:message', 'location:set', 'checkouts:read'])
    expect(DECLARED.reacts).toEqual(['selection', 'tracker', 'content'])
  })
})

describe('the doors', () => {
  useTries(new Tries({ system: quiet, queue: async () => null }))
  const mcp = (body: Record<string, unknown>) => answer('POST', '/mcp', new URLSearchParams(), { jsonrpc: '2.0', id: 1, ...body }, null)

  test('the MCP door reads and proposes; nothing in it starts, stops or refreshes', async () => {
    const listed = (await mcp({ method: 'tools/list' }))!.body as { result: { tools: { name: string }[] } }
    expect(listed.result.tools.map((one) => one.name)).toEqual(['read_try', 'propose_recipe'])
    const bad = (await mcp({ method: 'tools/call', params: { name: 'propose_recipe', arguments: { project: '/p/app', recipe: { version: 1, processes: [] }, why: 'x' } } }))!.body as { result: { isError: boolean; content: { text: string }[] } }
    expect(bad.result.isError).toBe(true)
    expect(bad.result.content[0]!.text).toContain('processes')
    const read = (await mcp({ method: 'tools/call', params: { name: 'read_try', arguments: { project: '/p/app' } } }))!.body as { result: { content: { text: string }[] } }
    expect(read.result.content[0]!.text).toContain('Nothing has been tried')
    const start = (await mcp({ method: 'tools/call', params: { name: 'start_try', arguments: {} } }))!.body as { result: { isError: boolean; content: { text: string }[] } }
    expect(start.result.isError).toBe(true)
    expect(start.result.content[0]!.text).toContain('the person starts and stops a try')
  })

  test('every write needs the page’s ticket', async () => {
    for (const path of ['/api/try', '/api/stop', '/api/accept', '/api/fix', '/api/seen', '/api/checklist', '/api/checklist/answer', '/api/file', '/api/folder', '/api/report', '/api/hunks', '/api/pick', '/api/reread']) {
      const reply = await answer('POST', path, new URLSearchParams(), { project: '/p/app' }, null)
      expect(reply!.status).toBe(403)
    }
  })

  test('the page asks a change\'s hunks with its ticket; a change it cannot name is refused', async () => {
    const asked = (change: unknown) => answer('POST', '/api/hunks', new URLSearchParams(), { project: '/p/app', kehikko: 'main', change }, TICKET)
    expect((await asked({ tracker: 'github', number: 'x' }))!.status).toBe(400)
    const reply = await asked({ tracker: 'github', host: 'github.com', repo: 'Jalez/app', number: 7, headSha: 'a'.repeat(40), baseBranch: 'main' })
    expect(reply).toEqual({ status: 200, body: { ok: true, hunks: null } })
  })

  test('the page says what is picked; nothing is fetched for a pick whose head is not a commit', async () => {
    const said: unknown[] = []
    const tries = new Tries({ system: quiet, queue: async () => null })
    tries.pick = (_project, _kehikko, change) => void said.push(change?.headSha ?? null)
    useTries(tries)
    const pick = (change: unknown) => answer('POST', '/api/pick', new URLSearchParams(), { project: '/p/app', kehikko: 'main', change }, TICKET)
    const seven = { ref: 'gh#7', tracker: 'github', host: 'github.com', repo: 'Jalez/app', number: 7, title: 'Seven', url: '', state: 'open' }
    expect((await pick({ ...seven, headSha: 'a'.repeat(40) }))!.status).toBe(200)
    expect((await pick(null))!.status).toBe(200)
    expect((await pick({ ...seven, headSha: '--upload-pack=x' }))!.status).toBe(400)
    expect((await pick(seven))!.status).toBe(400)
    expect(said).toEqual(['a'.repeat(40), null])
    useTries(new Tries({ system: quiet, queue: async () => null }))
  })

  test('the page says the tracker reading moved, and nothing of what it says: the server asks the host', async () => {
    const said: unknown[][] = []
    const tries = new Tries({ system: quiet, queue: async () => null })
    tries.reread = (...args: unknown[]) => void said.push(args)
    useTries(tries)
    const reply = await answer('POST', '/api/reread', new URLSearchParams(), { project: '/p/app', kehikko: 'main', rows: [{ ref: 'gh#7', state: 'merged' }] }, TICKET)
    expect(reply!.status).toBe(200)
    expect(said).toEqual([['/p/app']])
    useTries(new Tries({ system: quiet, queue: async () => null }))
  })

  test('state needs an absolute project', async () => {
    expect((await answer('GET', '/api/state', new URLSearchParams({ project: 'rel' }), null, null))!.status).toBe(400)
    const ok = await answer('GET', '/api/state', new URLSearchParams({ project: '/p/app', kehikko: 'main' }), null, null)
    expect((ok!.body as { state: { phase: string } }).state.phase).toBe('idle')
  })
})
