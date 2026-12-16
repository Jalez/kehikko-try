import { describe, expect, test } from 'bun:test'

import { codeLocationSchema } from 'kehikot-module-protocol'

import { fileLocation, hunkLocation, hunkOf, hunkSaid, hunksOf, locateSaid } from '../engine/locations.ts'

const SHA = 'a'.repeat(40)

describe('a hunk header', () => {
  test('read from @@ -a,b +c,d @@, a missing count being one', () => {
    expect(hunkOf('@@ -10,3 +12,5 @@ function x() {')).toEqual({ oldStart: 10, oldLines: 3, newStart: 12, newLines: 5 })
    expect(hunkOf('@@ -4 +4 @@')).toEqual({ oldStart: 4, oldLines: 1, newStart: 4, newLines: 1 })
    expect(hunkOf('@@ -7,2 +6,0 @@')).toEqual({ oldStart: 7, oldLines: 2, newStart: 6, newLines: 0 })
    expect(hunkOf('not a header')).toBeNull()
  })

  test('said as the lines it covers on the new side, or the old lines it removed', () => {
    expect(hunkSaid({ oldStart: 10, oldLines: 3, newStart: 12, newLines: 5 })).toBe('lines 12–16')
    expect(hunkSaid({ oldStart: 4, oldLines: 1, newStart: 4, newLines: 1 })).toBe('line 4')
    expect(hunkSaid({ oldStart: 7, oldLines: 2, newStart: 6, newLines: 0 })).toBe('removed 7–8')
    expect(hunkSaid({ oldStart: 7, oldLines: 1, newStart: 6, newLines: 0 })).toBe('removed 7')
  })
})

describe('a code location', () => {
  test('a hunk with new lines points at them on the new side, at the head', () => {
    const at = hunkLocation('gh#7', 'src/app.ts', { oldStart: 10, oldLines: 3, newStart: 12, newLines: 5 }, SHA)
    expect(at).toEqual({ change: 'gh#7', path: 'src/app.ts', line: 12, endLine: 16, side: 'new', commit: SHA })
    expect(codeLocationSchema.safeParse(at).success).toBe(true)
  })

  test('a one-line hunk has no end line', () => {
    expect(hunkLocation('gh#7', 'a.ts', { oldStart: 4, oldLines: 1, newStart: 4, newLines: 1 }, SHA)).toEqual({ change: 'gh#7', path: 'a.ts', line: 4, side: 'new', commit: SHA })
  })

  test('a removal points at the old side, with no commit: the base commit is not known', () => {
    const at = hunkLocation('gh#7', 'a.ts', { oldStart: 7, oldLines: 2, newStart: 6, newLines: 0 }, SHA)
    expect(at).toEqual({ change: 'gh#7', path: 'a.ts', line: 7, endLine: 8, side: 'old' })
    expect(codeLocationSchema.safeParse(at).success).toBe(true)
  })

  test('a file goes to its first hunk, or to line 1 when no hunks are known', () => {
    expect(fileLocation('gh#7', 'a.ts', [{ oldStart: 0, oldLines: 0, newStart: 3, newLines: 2 }], SHA)).toEqual({ change: 'gh#7', path: 'a.ts', line: 3, side: 'new', commit: SHA })
    expect(fileLocation('gh#7', 'a.ts', [], SHA)).toEqual({ change: 'gh#7', path: 'a.ts', line: 1, side: 'new', commit: SHA })
    expect(fileLocation('gh#7', 'a.ts', [], undefined)).toEqual({ change: 'gh#7', path: 'a.ts', line: 1, side: 'new' })
  })

  test('a deleted file goes to line 1 of its old side', () => {
    expect(fileLocation('gh#7', 'gone.ts', [{ oldStart: 1, oldLines: 9, newStart: 0, newLines: 0 }], SHA)).toEqual({ change: 'gh#7', path: 'gone.ts', line: 1, side: 'old' })
  })

  test('a path the protocol refuses gives no location', () => {
    expect(fileLocation('gh#7', '../etc/passwd', [], SHA)).toBeNull()
    expect(fileLocation('gh#7', '/abs.ts', [], SHA)).toBeNull()
  })
})

describe('git diff --unified=0', () => {
  const DIFF = [
    'diff --git a/src/app.ts b/src/app.ts',
    'index 1..2 100644',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -10,3 +12,5 @@ x',
    '-a',
    '+@@ -1 +1 @@ not a header: a line of the file',
    '@@ -40 +44 @@',
    '-b',
    '+c',
    'diff --git a/gone.ts b/gone.ts',
    'deleted file mode 100644',
    '--- a/gone.ts',
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '-x',
    '-y',
    'diff --git a/new.ts b/new.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/new.ts',
    '@@ -0,0 +1 @@',
    '+z',
    'diff --git a/bin.png b/bin.png',
    'Binary files a/bin.png and b/bin.png differ',
    '',
  ].join('\n')

  test('read into each file\'s hunks, by its name on the side it still has', () => {
    const hunks = hunksOf(DIFF)
    expect(Object.keys(hunks).sort()).toEqual(['gone.ts', 'new.ts', 'src/app.ts'])
    expect(hunks['src/app.ts']).toEqual([
      { oldStart: 10, oldLines: 3, newStart: 12, newLines: 5 },
      { oldStart: 40, oldLines: 1, newStart: 44, newLines: 1 },
    ])
    expect(hunks['gone.ts']).toEqual([{ oldStart: 1, oldLines: 2, newStart: 0, newLines: 0 }])
    expect(hunks['new.ts']).toEqual([{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1 }])
  })

  test('at most a bounded number of hunks per file', () => {
    const many = ['+++ b/a.ts', ...Array.from({ length: 80 }, (_, i) => `@@ -${i + 1} +${i + 1} @@`)].join('\n')
    expect(hunksOf(many)['a.ts']!.length).toBe(40)
  })
})

describe('what the person is told after a press', () => {
  test('one line per outcome, plain text', () => {
    expect(locateSaid({ outcome: 'taken', why: '' }, 'src/app.ts', 'lines 12–16')).toBe('Showing src/app.ts, lines 12–16.')
    expect(locateSaid({ outcome: 'taken', why: '' }, 'src/app.ts', null)).toBe('Showing src/app.ts.')
    expect(locateSaid({ outcome: 'not-selected', why: 'x' }, 'a.ts', null)).toBe('Pick this pull or merge request on the kehikko first, then press again.')
    expect(locateSaid({ outcome: 'declined', why: 'No module here reads code.' }, 'a.ts', null)).toBe('Not shown: No module here reads code.')
    expect(locateSaid({ outcome: 'declined', why: '' }, 'a.ts', null)).toBe('Not shown: the kehikko declined.')
    expect(locateSaid(null, 'a.ts', null)).toBe('Not shown: this host cannot go to a line of a change.')
  })
})
