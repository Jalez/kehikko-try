import { describe, expect, test } from 'bun:test'

import type { TrackerRow } from 'kehikot-module-protocol'

import { TRIED_FOLDER, branchTarget, changeOf, headRefOf, keptRefOf, moved, pickOf, remoteFor, remoteForRepo, remoteIs, slugOf } from '../engine/refs.ts'

const row = (over: Partial<TrackerRow>): TrackerRow =>
  ({
    ref: 'gh#1',
    tracker: 'github',
    host: 'github.com',
    repo: 'Jalez/app',
    number: 1,
    kind: 'change',
    state: 'open',
    title: 'One',
    url: 'https://github.com/Jalez/app/pull/1',
    labels: [],
    assignees: [],
    links: [],
    readAt: '2026-12-10T00:00:00Z',
    ...over,
  }) as TrackerRow

describe('which change to try', () => {
  test('one change picked: that one', () => {
    const choice = pickOf(['gh#1'], [row({})])
    expect(choice.kind).toBe('one')
    if (choice.kind === 'one') expect(choice.change.number).toBe(1)
  })

  test('two spellings of one change are one change', () => {
    expect(pickOf(['gh#1', 'gh:Jalez/app#1'], [row({}), row({ ref: 'gh:Jalez/app#1' })]).kind).toBe('one')
  })

  test('several: offered, never guessed', () => {
    const choice = pickOf(['gh#1', 'gh#2'], [row({}), row({ ref: 'gh#2', number: 2 })])
    expect(choice.kind).toBe('several')
    if (choice.kind === 'several') expect(choice.offer.map((one) => one.number)).toEqual([1, 2])
  })

  test('none, or only an issue: the open changes the space holds are offered', () => {
    const held = [row({ ref: 'gh#3', number: 3 }), row({ ref: 'gh#4', number: 4, state: 'merged' }), row({ ref: 'gh#5', number: 5, kind: 'issue' })]
    const none = pickOf([], [], held)
    expect(none.kind).toBe('none')
    if (none.kind === 'none') expect(none.offer.map((one) => one.number)).toEqual([3])
    const issue = pickOf(['gh#9'], [row({ ref: 'gh#9', number: 9, kind: 'issue' })], held)
    expect(issue.kind === 'none' && issue.issues).toBe(1)
  })

  test('a picked ref the reading has no row for is not a pick', () => {
    expect(pickOf(['gh#1'], []).kind).toBe('none')
  })

  test('changeOf keeps what a try needs', () => {
    const change = changeOf(row({ headBranch: 'feat/x', lastPushAt: '2026-12-10T01:00:00Z', detail: { headSha: 'abcdef1', body: '', bodyClipped: false, files: [], filesClipped: false } as never }))
    expect(change).toMatchObject({ headBranch: 'feat/x', lastPushAt: '2026-12-10T01:00:00Z', headSha: 'abcdef1' })
    expect(changeOf(row({ kind: 'issue' }))).toBeNull()
  })
})

describe('where its head is', () => {
  test('slugs and refs', () => {
    expect(slugOf({ tracker: 'github', number: 91 })).toBe('try-gh-91')
    expect(slugOf({ tracker: 'gitlab', number: 340 })).toBe('try-gl-340')
    expect(headRefOf({ tracker: 'github', number: 91 })).toBe('refs/pull/91/head')
    expect(headRefOf({ tracker: 'gitlab', number: 340 })).toBe('refs/merge-requests/340/head')
    expect(keptRefOf({ tracker: 'github', number: 91 })).toBe('refs/kehikot-try/gh-91')
  })

  test('the space’s branch as a target: its own folder, key and words', async () => {
    const { changeSaid } = await import('../engine/state.ts')
    const { keyOf } = await import('../engine/refs.ts')
    const branch = branchTarget('space/Auth_flow', 'Auth')
    expect(slugOf(branch)).toBe('try-br-space-auth-flow')
    expect(keyOf(branch)).toBe('branch:space/Auth_flow')
    expect(changeSaid(branch)).toBe('Auth: branch space/Auth_flow')
    expect(TRIED_FOLDER.test('try-br-space-auth-flow')).toBe(true)
    expect(TRIED_FOLDER.test('try-gh-12')).toBe(true)
    expect(TRIED_FOLDER.test('agent-12')).toBe(false)
  })

  test('a remote is the repository whatever way it is spelled', () => {
    expect(remoteIs('git@github.com:Jalez/app.git', 'github.com', 'Jalez/app')).toBe(true)
    expect(remoteIs('https://github.com/jalez/APP', 'github.com', 'Jalez/app')).toBe(true)
    expect(remoteIs('ssh://git@gitlab.example.org:2222/group/sub/app.git', 'gitlab.example.org', 'group/sub/app')).toBe(true)
    expect(remoteIs('git@github.com:Jalez/other.git', 'github.com', 'Jalez/app')).toBe(false)
    expect(remoteIs('not a url', 'github.com', 'Jalez/app')).toBe(false)
  })

  test('origin first', () => {
    const remotes = { fork: 'git@github.com:Jalez/app.git', origin: 'https://github.com/Jalez/app.git', other: 'git@github.com:x/y.git' }
    expect(remoteFor(remotes, 'github.com', 'Jalez/app')).toBe('origin')
    expect(remoteFor({ fork: remotes.fork }, 'github.com', 'Jalez/app')).toBe('fork')
    expect(remoteFor({ other: remotes.other }, 'github.com', 'Jalez/app')).toBeNull()
    expect(remoteForRepo(remotes, 'Jalez/app')).toBe('origin')
    expect(remoteForRepo({ other: remotes.other }, 'Jalez/app')).toBeNull()
  })

  test('moved: by the head commit when known, else by the push time', () => {
    expect(moved({ sha: 'aaa', lastPushAt: 't1' }, { headSha: 'bbb' })).toBe(true)
    expect(moved({ sha: 'aaa', lastPushAt: 't1' }, { headSha: 'aaa', lastPushAt: 't2' })).toBe(false)
    expect(moved({ sha: 'aaa', lastPushAt: 't1' }, { lastPushAt: 't2' })).toBe(true)
    expect(moved({ sha: 'aaa' }, { lastPushAt: 't2' })).toBe(false)
  })
})
