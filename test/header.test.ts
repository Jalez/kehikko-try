import { describe, expect, test } from 'bun:test'

import { IDLE } from '../engine/state.ts'
import { LABEL_FIT, headerItems, pressed } from '../src/header.ts'

const change = { ref: 'gh#9', tracker: 'github' as const, host: 'github.com', repo: 'a/b', number: 9, title: 'Fix it', url: '', state: 'open' as const }
const views = [
  { name: 'App', url: 'http://127.0.0.1:5281/' },
  { name: 'Page alone', url: 'http://127.0.0.1:5282/app' },
]

describe('the header', () => {
  test('nothing picked: Try says why it cannot, Stop and Refresh are off, no views', () => {
    const items = headerItems({ state: IDLE, target: null, noTarget: 'Pick one pull or merge request on the kehikko first.' })
    expect(items.map((one) => one.id)).toEqual(['try', 'stop', 'refresh'])
    expect(items[0]).toMatchObject({ kind: 'run', disabled: 'Pick one pull or merge request on the kehikko first.', result: null })
    expect(items[1]).toMatchObject({ disabled: 'Nothing is running.' })
  })

  test('no agent presses Try, Stop or Refresh; nothing is confirmed', () => {
    const items = headerItems({ state: { ...IDLE, change, phase: 'running', views }, target: change, noTarget: '' })
    for (const id of ['try', 'stop', 'refresh']) {
      const item = items.find((one) => one.id === id)!
      expect('agents' in item && item.agents).toBeFalsy()
      expect(item.kind === 'run' && item.confirm).toBe(false)
    }
    expect(items.find((one) => one.id === 'views')).toMatchObject({ kind: 'go', agents: true })
  })

  test('busy and running say so beside Try; new commits pin Refresh', () => {
    const busy = headerItems({ state: { ...IDLE, change, phase: 'installing', since: 1 }, target: change, noTarget: '' })
    expect(busy[0]).toMatchObject({ state: 'busy', result: 'Installing…' })
    const running = headerItems({ state: { ...IDLE, change, phase: 'running', views, moved: true }, target: change, noTarget: '' })
    expect(running[0]).toMatchObject({ result: 'New commits' })
    expect(running[2]).toMatchObject({ pinned: true, result: 'New commits', disabled: null })
    expect(running[3]).toMatchObject({ options: [{ id: 'view-0', label: 'App' }, { id: 'view-1', label: 'Page alone' }] })
  })

  test('labels fit a 200 pixel menu', () => {
    const long = headerItems({ state: { ...IDLE, change, phase: 'running', views: [{ name: 'A very long view name indeed', url: 'http://127.0.0.1:1/' }] }, target: change, noTarget: '' })
    const options = long.find((one) => one.id === 'views')
    expect(options && 'options' in options ? options.options[0]!.label.length : 0).toBeLessThanOrEqual(LABEL_FIT)
  })

  test('a failure offers Fix with agent, the person’s alone', () => {
    const items = headerItems({ state: { ...IDLE, change, phase: 'failed' }, target: change, noTarget: '' })
    const fix = items.find((one) => one.id === 'fix')!
    expect(fix).toMatchObject({ kind: 'run', label: 'Fix with agent' })
    expect('agents' in fix && fix.agents).toBeFalsy()
    expect(pressed('fix', undefined, { ...IDLE, phase: 'failed' })).toEqual({ act: 'fix' })
    expect(typeof pressed('fix', undefined, IDLE)).toBe('string')
  })

  test('presses', () => {
    const state = { ...IDLE, change, phase: 'running' as const, views }
    expect(pressed('try', undefined, state)).toEqual({ act: 'try' })
    expect(pressed('views', 'view-1', state)).toEqual({ act: 'view', at: 1 })
    expect(typeof pressed('views', 'view-5', state)).toBe('string')
    expect(typeof pressed('nope', undefined, state)).toBe('string')
  })

  test('Open views lists only the views the change concerns, and a press of another is refused', () => {
    const state = { ...IDLE, change, phase: 'running' as const, views }
    const items = headerItems({ state, target: change, noTarget: '', concerned: [1] })
    expect(items.find((one) => one.id === 'views')).toMatchObject({ options: [{ id: 'view-1', label: 'Page alone' }] })
    expect(pressed('views', 'view-1', state, [1])).toEqual({ act: 'view', at: 1 })
    expect(typeof pressed('views', 'view-0', state, [1])).toBe('string')
  })
})

