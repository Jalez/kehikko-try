import { describe, expect, test } from 'bun:test'

import { evidenceOf, imagesIn, lookSaid, picturesSaid, shotsSaid, withoutCode } from '../engine/evidence.ts'

const A = 'https://github.com/user-attachments/assets/11111111-1111-1111-1111-111111111111'
const B = 'https://github.com/user-attachments/assets/22222222-2222-2222-2222-222222222222'
const RUN = 'https://github.com/Jalez/app/actions/runs/500'

const change = (detail: Record<string, unknown> | undefined, more: Record<string, unknown> = {}) =>
  ({ ref: 'gh#7', tracker: 'github', host: 'github.com', repo: 'Jalez/app', number: 7, kind: 'change', title: 'x', ...(detail ? { detail: { body: '', bodyClipped: false, files: [], ...detail } } : {}), ...more }) as never
const said = (body: string, bot?: boolean) => ({ id: 'c', kind: 'comment', at: '2026-12-10T00:00:00Z', body, bodyClipped: false, ...(bot === undefined ? {} : { bot }) })
const check = (name: string, url?: string, state = 'success') => ({ name, state, ...(url ? { url } : {}) })

describe('pictures', () => {
  test('in the description and then the comments, in order, each once, with its words', () => {
    const found = evidenceOf(change({ body: `Before ![the old header](${A})`, comments: [said(`<img width="600" alt="after" src="${B}">`), said(`![](${A})`)] }))!
    expect(found.pictures).toEqual([
      { url: A, alt: 'the old header', from: 'description' },
      { url: B, alt: 'after', from: 'comment' },
    ])
  })

  test('only what the tracker keeps: no badge, no vector, no icon, no other host, no other scheme', () => {
    const body = [
      '![build](https://img.shields.io/badge/x.png)',
      '![ci](https://github.com/Jalez/app/actions/workflows/ci.yml/badge.svg)',
      '![who](https://avatars.githubusercontent.com/u/1)',
      `<img width="16" src="${A}">`,
      '![x](javascript:alert(1))',
      '![x](http://github.com/a.png)',
      '![x](https://user:secret@github.com/a.png)',
    ].join('\n')
    expect(evidenceOf(change({ body }))).toBeNull()
  })

  test('an example in code or a template comment is not a picture', () => {
    expect(withoutCode('a <!-- ![x](y) --> b')).toBe('a  b')
    expect(imagesIn(['```md', `![x](${A})`, '```', `\`![x](${A})\``, `<!-- ![x](${A}) -->`].join('\n'))).toEqual([])
    expect(imagesIn(`<!-- never closed ![x](${A})`)).toEqual([])
  })

  test('a GitLab upload, written relative to its project, is spelled whole', () => {
    const upload = `/uploads/${'a'.repeat(32)}/shot.png`
    const row = change({ body: `![s](${upload})` }, { tracker: 'gitlab', host: 'git.example.org', repo: 'group/app' })
    expect(evidenceOf(row)!.pictures[0]!.url).toBe(`https://git.example.org/group/app${upload}`)
  })

  test('a hostile body of unclosed marks is read in little time', () => {
    const start = performance.now()
    for (const mark of ['<!--', '![', '<img ', '`', '```\n']) imagesIn(mark.repeat(20_000 / mark.length))
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('previews', () => {
  test('from a check, and from an automated account’s comment, the newest first', () => {
    const found = evidenceOf(change({
      checks: [check('netlify/app/deploy-preview', 'https://deploy-preview-7--app.netlify.app')],
      comments: [said('[Preview](https://app-git-old.vercel.app)', true), said('Deployed: [Visit](https://app-git-new.vercel.app/).', true)],
    }))!
    expect(found.previews).toEqual([
      { url: 'https://app-git-new.vercel.app/', host: 'app-git-new.vercel.app' },
      { url: 'https://app-git-old.vercel.app', host: 'app-git-old.vercel.app' },
      { url: 'https://deploy-preview-7--app.netlify.app', host: 'deploy-preview-7--app.netlify.app' },
    ])
  })

  test('a person’s link, a dashboard, and a name that only ends alike are not previews', () => {
    expect(evidenceOf(change({
      body: 'See https://app.vercel.app',
      checks: [check('Vercel', 'https://vercel.com/team/app/abc'), check('x', 'https://evilvercel.app/')],
      comments: [said('https://app.vercel.app'), said('https://app.vercel.app', false)],
    }))).toBeNull()
  })

  test('GitHub Pages only at this change’s own number: the rest is documentation', () => {
    const at = (url: string) => evidenceOf(change({ comments: [said(url, true)] }))
    expect(at('https://jalez.github.io/app/guide/')).toBeNull()
    expect(at('https://jalez.github.io/app/pr-77/')).toBeNull()
    expect(at('https://jalez.github.io/app/pr-7/')!.previews[0]!.url).toBe('https://jalez.github.io/app/pr-7/')
  })

  test('each address once, and at most three', () => {
    const many = [1, 2, 3, 4, 5].map((n) => `https://p${n}.pages.dev https://p${n}.pages.dev/`).join(' ')
    expect(evidenceOf(change({ comments: [said(many, true)] }))!.previews.map((one) => one.host)).toEqual(['p1.pages.dev', 'p2.pages.dev', 'p3.pages.dev'])
  })
})

describe('CI pictures', () => {
  test('one line per run, opening the run’s artifacts; other jobs are left out', () => {
    const found = evidenceOf(change({ checks: [check('visual / header-shots', `${RUN}/job/1`), check('visual / ui-states', `${RUN}/job/2`, 'failed'), check('unit', `${RUN}/job/3`)] }))!
    expect(found.shots).toEqual([{ url: `${RUN}#artifacts`, check: `${RUN}/job/1`, jobs: ['visual / header-shots', 'visual / ui-states'], failed: 1, running: 0 }])
    expect(shotsSaid(found.shots[0]!)).toBe('CI took pictures in 2 jobs, 1 failed')
  })

  test('the words: one job by its name, and jobs not finished', () => {
    const one = { url: RUN, check: null, jobs: ['shots'], failed: 0, running: 0 }
    expect(shotsSaid(one)).toBe('CI took pictures in 1 job: shots')
    expect(shotsSaid({ ...one, running: 1 })).toBe('CI is taking pictures in 1 job: shots')
    expect(shotsSaid({ ...one, jobs: ['a', 'b', 'c'], running: 1 })).toBe('CI took pictures in 3 jobs, 1 not finished')
  })

  test('a job that was skipped or has no address is nothing to look at, nor is a name that only contains the word', () => {
    expect(evidenceOf(change({ checks: [check('shots', `${RUN}/job/1`, 'skipped'), check('shots'), check('snapshots', `${RUN}/job/2`), check('Visual Studio build', `${RUN}/job/3`)] }))).toBeNull()
  })

  test('a GitLab job and another service open at their own address', () => {
    const urls = ['https://git.example.org/g/a/-/jobs/9', 'https://www.chromatic.com/build?appId=1&number=2']
    expect(evidenceOf(change({ checks: [check('screenshots', urls[0]), check('Chromatic / UI tests', urls[1])] }))!.shots.map((one) => [one.url, one.check])).toEqual(urls.map((url) => [url, null]))
  })
})

describe('what there is to look at', () => {
  test('nothing for an issue, a change not read yet, or one with nothing', () => {
    expect(evidenceOf(null)).toBeNull()
    expect(evidenceOf(change(undefined))).toBeNull()
    expect(evidenceOf(change({ body: 'words' }))).toBeNull()
    expect(evidenceOf(change({ body: `![x](${A})` }, { kind: 'issue' }))).toBeNull()
  })

  test('said before Try, with only what is there', () => {
    const all = evidenceOf(change({ body: `![x](${A}) ![y](${B})`, checks: [check('shots', `${RUN}/job/1`), check('deploy', 'https://a.pages.dev')] }))!
    expect(lookSaid(all)).toBe('Look first: 2 pictures, a preview and pictures from CI. Or press Try to run it.')
    expect(lookSaid({ ...all, previews: [], shots: [] })).toBe('Look first: 2 pictures. Or press Try to run it.')
    expect(lookSaid({ ...all, pictures: [], previews: [], shots: [{ ...all.shots[0]!, running: 1 }] })).toBe('CI is still taking pictures. Or press Try to run it.')
  })

  test('where the pictures are, and that a cut description may hold more', () => {
    const inBody = evidenceOf(change({ body: `![x](${A})`, bodyClipped: true }))!
    expect(picturesSaid(inBody)).toBe('1 picture or more in the description')
    expect(picturesSaid(evidenceOf(change({ body: `![x](${A})`, comments: [said(`![y](${B})`)] }))!)).toBe('2 pictures in the description and comments')
    expect(picturesSaid(evidenceOf(change({ comments: [said(`![y](${B})`)] }))!)).toBe('1 picture in the comments')
  })
})
