import { afterEach, describe, expect, test } from 'bun:test'

import { countSaid, refTypeOf } from '../engine/checklist.ts'
import { TICKET, answer, useChecklistWire } from '../doors.ts'
import { NO_HOLDER, WIRE, type ChecklistWire } from '../server/checklist.ts'

/** The checklist through this server: whichever module keeps it is found by its service, and only the page's press answers. */

afterEach(() => useChecklistWire(WIRE))

const LIST = { ref: 'gh#7', standing: { id: 'prs', name: 'PRs', items: [{ id: 'a', text: 'Tests', state: 'working', byPerson: false }] }, why: '' }
const tools = { list: 'l', create: 'c', add: 'a', hold: 'h', check: 'k' }

function keeper(reply: () => Response = () => Response.json(LIST), descriptor: Record<string, unknown> = { forRef: { read: '/api/r', answer: '/api/w' } }) {
  const asked: { module: string; path: string; init: RequestInit; from: string }[] = []
  useChecklistWire({
    ask: async () => ({ ok: true, data: { providers: [{ module: 'kehikot.lists', name: 'Lists', placed: false, descriptor: { name: 'Lists', tools, ...descriptor } }] } }),
    fetch: async (module: string, path: string, init: RequestInit, options: { from: string }) => (asked.push({ module, path, init, from: options.from }), { ok: true, response: reply() }),
  } as unknown as ChecklistWire)
  return asked
}
const none = new URLSearchParams()
const place = { project: '/p/app', kehikko: 'main' }
const post = (path: string, body: Record<string, unknown>, ticket: string | null = TICKET) => answer('POST', path, none, { ...place, ...body }, ticket)
const press = { ref: 'gh#7', type: 'pr', checklist: 'prs', item: 'a', state: 'passed', note: 'looked' }

describe('reading', () => {
  test('from the module the host names, on the route it gives, with this module’s proof', async () => {
    const asked = keeper()
    expect((await post('/api/checklist', { ref: 'gh#7', type: 'pr' }))!.body).toEqual({ ok: true, checklist: { source: 'kehikot.lists', standing: LIST.standing, why: '' } })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ module: 'kehikot.lists', from: 'kehikot.try', init: { method: 'GET' } })
    expect(asked[0]!.path).toBe('/api/r?project=%2Fp%2Fapp&ref=gh%237&type=pr')
  })

  test('nothing keeps checklists, or it is too old to: one line, and no list of our own', async () => {
    useChecklistWire({ ...WIRE, ask: async () => ({ ok: true, data: { providers: [] } }) } as unknown as ChecklistWire)
    expect((await post('/api/checklist', { ref: 'gh#7', type: 'pr' }))!.body).toEqual({ ok: true, checklist: { source: null, standing: null, why: NO_HOLDER } })
    keeper(undefined, {})
    expect(JSON.stringify((await post('/api/checklist', { ref: 'gh#7', type: 'pr' }))!.body)).toContain('Lists cannot show its checklist here yet. Update it.')
  })

  test('a host that did not answer is said as that, never as nothing keeping checklists', async () => {
    useChecklistWire({ ...WIRE, ask: async () => ({ ok: false, why: 'No Kehikot host answered.' }) } as unknown as ChecklistWire)
    expect(await post('/api/checklist', { ref: 'gh#7', type: 'pr' })).toMatchObject({ status: 502, body: { error: 'No Kehikot host answered.' } })
  })

  test('a refusal and nonsense are said, never drawn as a list', async () => {
    keeper(() => Response.json({ ok: false, error: 'That is not a ref.' }, { status: 400 }))
    expect(await post('/api/checklist', { ref: 'x', type: 'pr' })).toMatchObject({ status: 502, body: { error: 'That is not a ref.' } })
    keeper(() => Response.json({ hello: 1 }))
    expect((await post('/api/checklist', { ref: 'x', type: 'pr' }))!.status).toBe(502)
  })
})

describe('answering', () => {
  test('the page’s press goes to the keeper, with nothing in it that says who answers', async () => {
    const asked = keeper()
    expect((await post('/api/checklist/answer', { ...press, byPerson: true, by: 'me' }))!.status).toBe(200)
    expect(asked[0]).toMatchObject({ path: '/api/w', from: 'kehikot.try', init: { method: 'POST' } })
    expect(JSON.parse(String(asked[0]!.init.body))).toEqual({ project: '/p/app', ...press })
  })

  test('an agent-style call is refused before the keeper is asked: no ticket, a made-up one, or through the MCP door', async () => {
    const asked = keeper()
    expect((await post('/api/checklist/answer', press, null))!.status).toBe(403)
    expect((await post('/api/checklist/answer', { ...press, byPerson: true }, 'x'.repeat(TICKET.length)))!.status).toBe(403)
    expect((await answer('GET', '/api/checklist/answer', none, null, TICKET))!.status).toBe(404)
    for (const name of ['answer_line', 'check_item', 'checklist']) {
      const said = (await answer('POST', '/mcp', none, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { ...place, ...press } } }, null))!.body as { result: { isError?: boolean } }
      expect(said.result.isError).toBe(true)
    }
    expect(asked).toEqual([])
  })

  test('a state that is not one is refused here', async () => {
    const asked = keeper()
    expect((await post('/api/checklist/answer', { ...press, state: 'done' }))!.status).toBe(400)
    expect(asked).toEqual([])
  })
})

test('the words: the count, and the type each tracker’s change is', () => {
  const at = (state: string | null) => ({ id: 'x', text: 'x', state, byPerson: false }) as never
  expect(countSaid([at('passed'), at('na'), at('working'), at('blocked'), at(null)])).toBe('2 of 5 answered')
  expect(refTypeOf({ tracker: 'gitlab' })).toBe('mr')
})
