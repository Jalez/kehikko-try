import { describe, expect, test } from 'bun:test'

import { aboutOf, areaOf, COMMITS_FEW, diffstatOf, foldBody, foldCommits } from '../engine/about.ts'

const row = (detail?: Record<string, unknown>) =>
  ({
    ref: 'gh#7', tracker: 'github', host: 'github.com', repo: 'Jalez/app', number: 7, kind: 'change', state: 'open', title: 'Add the About panel', url: '',
    labels: [], assignees: [], links: [], readAt: '2026-12-10T00:00:00Z',
    ...(detail ? { detail: { body: '', bodyClipped: false, files: [], filesClipped: false, readAt: '2026-12-10T00:00:00Z', ...detail } } : {}),
  }) as never

describe('areaOf', () => {
  test('a file at the top is the top level', () => {
    expect(areaOf('package.json')).toBe('top level')
    expect(areaOf('./README.md')).toBe('top level')
  })
  test('a file in a folder is that top-level folder', () => {
    expect(areaOf('src/app.tsx')).toBe('src')
    expect(areaOf('engine/deep/x.ts')).toBe('engine')
  })
  test('a workspace package is its own area', () => {
    expect(areaOf('packages/ui/src/button.tsx')).toBe('packages/ui')
    expect(areaOf('apps/web/index.html')).toBe('apps/web')
    expect(areaOf('packages/README.md')).toBe('packages')
  })
})

describe('diffstatOf', () => {
  test('groups by area, counts files and lines, biggest first', () => {
    const stat = diffstatOf([
      { path: 'src/a.ts', additions: 3, deletions: 1 },
      { path: 'src/b.ts', additions: 2, deletions: 0 },
      { path: 'test/a.test.ts', additions: 40, deletions: 2 },
      { path: 'package.json', additions: 1, deletions: 1 },
    ])
    expect(stat.areas).toEqual([
      { name: 'test', files: 1, additions: 40, deletions: 2, counted: true },
      { name: 'src', files: 2, additions: 5, deletions: 1, counted: true },
      { name: 'top level', files: 1, additions: 1, deletions: 1, counted: true },
    ])
    expect(stat).toMatchObject({ files: 4, additions: 46, deletions: 4, counted: true })
  })
  test('a file with no line counts still counts as a file, and says the lines are not all known', () => {
    const stat = diffstatOf([{ path: 'src/a.ts' }, { path: 'src/b.ts', additions: 2, deletions: 1 }])
    expect(stat.areas).toEqual([{ name: 'src', files: 2, additions: 2, deletions: 1, counted: false }])
    expect(stat.counted).toBe(false)
  })
  test('nothing touched is nothing', () => {
    expect(diffstatOf([])).toEqual({ areas: [], files: 0, additions: 0, deletions: 0, counted: true })
  })
})

describe('foldBody', () => {
  test('keeps line breaks and folds after a few lines', () => {
    const body = ['one', 'two', '', 'four', 'five', 'six', 'seven', 'eight'].join('\n')
    expect(foldBody(body, 6)).toEqual({ shown: 'one\ntwo\n\nfour\nfive\nsix', more: 2 })
  })
  test('a short body is shown whole; blank edges and CRLF are trimmed', () => {
    expect(foldBody('\r\n  hello\r\nworld\n\n', 6)).toEqual({ shown: '  hello\nworld', more: 0 })
  })
})

describe('aboutOf', () => {
  test('not a change is nothing', () => {
    expect(aboutOf(null)).toBeNull()
    expect(aboutOf({ ...(row() as object), kind: 'issue' } as never)).toBeNull()
  })
  test('a summary row says its detail is not read yet', () => {
    expect(aboutOf(row())).toMatchObject({ title: '#7 Add the About panel', read: false, body: '', stat: { files: 0 } })
  })
  test('a detail row carries its body, clips and diffstat', () => {
    const about = aboutOf(row({ body: 'Why.\nHow.', bodyClipped: true, filesClipped: true, files: [{ path: 'src/a.ts', additions: 1, deletions: 0 }] }))!
    expect(about).toMatchObject({ read: true, body: 'Why.\nHow.', bodyClipped: true, filesClipped: true })
    expect(about.stat.areas.map((area) => area.name)).toEqual(['src'])
  })
  test('what a press needs: the ref, the head and base it was read at, and each area\'s files in order', () => {
    const about = aboutOf({ ...(row({ headSha: 'a'.repeat(40), files: [{ path: 'src/b.ts' }, { path: 'README.md' }, { path: 'src/a.ts' }] }) as object), baseBranch: 'main' } as never)!
    expect(about).toMatchObject({ ref: 'gh#7', change: { tracker: 'github', host: 'github.com', repo: 'Jalez/app', number: 7 }, head: 'a'.repeat(40), base: 'main' })
    expect(about.filesIn).toEqual({ src: ['src/b.ts', 'src/a.ts'], 'top level': ['README.md'] })
  })
})

describe('commits', () => {
  const sha = (n: number) => n.toString(16).padStart(40, '0')
  const commits = (n: number) => Array.from({ length: n }, (_, i) => ({ sha: sha(i + 1), title: `c${i + 1}`, author: 'ann', at: '2026-12-10T00:00:00.000Z' }))

  test('a detail with commits carries them oldest first, each with its short sha', () => {
    const about = aboutOf(row({ commits: [{ sha: sha(1), title: 'feat: first' }, { sha: sha(2), title: '' }], commitCount: 2 }))!
    expect(about.commits).toEqual([
      { sha: sha(1), short: sha(1).slice(0, 7), title: 'feat: first' },
      { sha: sha(2), short: sha(2).slice(0, 7), title: '' },
    ])
    expect(about.commitsBeyond).toBe(0)
  })

  test('a detail from a host that does not read commits has none to show, which is not "no commits"', () => {
    expect(aboutOf(row({ body: 'Why.' }))!.commits).toBeNull()
    expect(aboutOf(row())!.commits).toBeNull()
  })

  test('clipped: how many more the tracker counted, or "some" when it did not say', () => {
    expect(aboutOf(row({ commits: commits(50), commitsClipped: true, commitCount: 62 }))!.commitsBeyond).toBe(12)
    expect(aboutOf(row({ commits: commits(50), commitsClipped: true }))!.commitsBeyond).toBe('some')
  })

  test('folded: the newest few, newest last, and how many earlier ones are folded away', () => {
    const all = aboutOf(row({ commits: commits(9) }))!.commits!
    const folded = foldCommits(all, false)
    expect(folded.shown.map((c) => c.title)).toEqual(all.slice(-COMMITS_FEW).map((c) => c.title))
    expect(folded.shown.at(-1)!.title).toBe('c9')
    expect(folded.earlier).toBe(9 - COMMITS_FEW)
    expect(foldCommits(all, true)).toEqual({ shown: all, earlier: 0 })
    expect(foldCommits(all.slice(0, 2), false)).toEqual({ shown: all.slice(0, 2), earlier: 0 })
  })
})
