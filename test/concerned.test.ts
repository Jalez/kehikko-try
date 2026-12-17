import { describe, expect, test } from 'bun:test'

import { concernSaid, viewsConcerned } from '../engine/concerned.ts'

const app = { name: 'App' }
const inbox = { name: 'Inbox', paths: ['src/canvas/Inbox*.tsx', 'server/inbox/**'] }
const settings = { name: 'Settings', paths: ['src/settings/**'] }

describe('viewsConcerned: the views a change touches', () => {
  test('a view is concerned when a changed file matches one of its globs, and says which file', () => {
    expect(viewsConcerned([inbox, settings], ['README.md', 'server/inbox/store.ts'])).toEqual({
      open: [{ at: 0, because: 'server/inbox/store.ts' }],
      skipped: [1],
      all: null,
    })
  })

  test('a view without globs always counts', () => {
    expect(viewsConcerned([app, inbox, settings], ['src/settings/Theme.tsx'])).toEqual({
      open: [{ at: 0, because: null }, { at: 2, because: 'src/settings/Theme.tsx' }],
      skipped: [1],
      all: null,
    })
  })

  test('nothing matches: every view, never none', () => {
    expect(viewsConcerned([inbox, settings], ['README.md'])).toEqual({
      open: [{ at: 0, because: null }, { at: 1, because: null }],
      skipped: [],
      all: 'no-match',
    })
  })

  test('files unknown (not read, clipped): every view', () => {
    expect(viewsConcerned([inbox, settings], null)).toEqual({
      open: [{ at: 0, because: null }, { at: 1, because: null }],
      skipped: [],
      all: 'unknown',
    })
  })

  test('no view has globs: every view, with nothing to say', () => {
    expect(viewsConcerned([app, { name: 'Alone', paths: [] }], ['a.ts'])).toEqual({
      open: [{ at: 0, because: null }, { at: 1, because: null }],
      skipped: [],
      all: null,
    })
    expect(viewsConcerned([], ['a.ts'])).toEqual({ open: [], skipped: [], all: null })
  })

  test('the first changed file that matches is the reason', () => {
    expect(viewsConcerned([inbox], ['src/canvas/InboxRow.tsx', 'server/inbox/a.ts']).open).toEqual([{ at: 0, because: 'src/canvas/InboxRow.tsx' }])
  })
})

describe('concernSaid: the reason in words', () => {
  const views = [app, inbox, settings]
  test('why each opens, and which did not', () => {
    const said = concernSaid(views, viewsConcerned(views, ['server/inbox/a.ts']))
    expect(said.because).toEqual({ 1: 'server/inbox/a.ts changes it' })
    expect(said.line).toBe('Not opened: Settings. This change touches none of its files.')
  })
  test('several skipped', () => {
    const said = concernSaid([inbox, settings, app], viewsConcerned([inbox, settings, app], ['x.ts']))
    expect(said.line).toBe('Not opened: Inbox, Settings. This change touches none of their files.')
  })
  test('every view, and why', () => {
    expect(concernSaid([inbox, settings], viewsConcerned([inbox, settings], ['x.ts'])).line).toBe('No view names a file this change touches, so every view opens.')
    expect(concernSaid([inbox, settings], viewsConcerned([inbox, settings], null)).line).toBe('The change’s files are not all read, so every view opens.')
    expect(concernSaid([app], viewsConcerned([app], ['x.ts'])).line).toBeNull()
  })
})
