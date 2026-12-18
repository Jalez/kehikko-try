import { isWebAddress, type TrackerCheck, type TrackerComment, type TrackerRow } from 'kehikot-module-protocol'

/**
 * What there is to look at before anything runs, from the same tracker reading as About (`detail`: the description, the
 * comments and the checks): pictures somebody put in the change, a deployed preview, and the CI runs that took
 * pictures. Pure, and it reads nothing more: a picture is fetched by the host (`tracker.image`) and an address opened
 * by it (`address.open`), each on the person's press. CI's pictures are in archives the reading does not list, so they
 * are not counted here: only the jobs are. The host lists the archives on a press (`shots.ts`).
 */

export interface Picture {
  url: string
  /** Its words as written, text; may be empty. */
  alt: string
  from: 'description' | 'comment'
}

export interface Preview {
  url: string
  /** The host it is on, shown beside the press: where the person is about to go. */
  host: string
}

/** One CI run (or a job on its own page) whose jobs take pictures, by their names. */
export interface ShotRun {
  url: string
  /** A check's own address in it, which the host takes to read what the run kept; null where the host cannot. */
  check: string | null
  jobs: string[]
  failed: number
  running: number
}

export interface Evidence {
  pictures: Picture[]
  /** The description, or a comment, was cut: there may be more pictures than these. */
  picturesClipped: boolean
  previews: Preview[]
  shots: ShotRun[]
}

export const PICTURES_MOST = 48
export const PREVIEWS_MOST = 3
export const RUNS_MOST = 3

/** Where github.com keeps what is put in a description, beside github.com itself. The host judges every address again. */
const GITHUB_UPLOADS: readonly string[] = [
  'user-images.githubusercontent.com',
  'private-user-images.githubusercontent.com',
  'objects.githubusercontent.com',
  'raw.githubusercontent.com',
]

/** Hosts that serve one deployment per change. A name under one of these is a deployment, never the service's own page. */
const PREVIEW_HOSTS: readonly string[] = [
  '.vercel.app',
  '.netlify.app',
  '.pages.dev',
  '.workers.dev',
  '.onrender.com',
  '.fly.dev',
  '.up.railway.app',
  '.amplifyapp.com',
  '.azurestaticapps.net',
  '.web.app',
  '.surge.sh',
]
/** Hosts that mostly serve documentation: a preview only at this change's own number (`/pr-7/`). */
const PAGES_HOSTS: readonly string[] = ['.github.io', '.gitlab.io']

/** An icon or an avatar, not a picture of the change. */
const ICON_MOST = 48

/**
 * Markdown without its code and its HTML comments, where an address is an example. One pass, left to right, so a mark
 * inside another is not read; a comment or a fence that never closes runs to the end.
 */
export function withoutCode(body: string): string {
  let out = ''
  let at = 0
  while (at < body.length) {
    const rest = /<!--|`+|~~~/g
    rest.lastIndex = at
    const mark = rest.exec(body)
    if (!mark) return out + body.slice(at)
    out += body.slice(at, mark.index)
    const after = mark.index + mark[0].length
    if (mark[0] === '<!--') {
      const end = body.indexOf('-->', after)
      if (end < 0) return out
      at = end + 3
      continue
    }
    const lineStart = body.lastIndexOf('\n', mark.index - 1) + 1
    if (mark[0].length >= 3 && body.slice(lineStart, mark.index).trim() === '') {
      const end = body.indexOf(`\n${mark[0]}`, after)
      if (end < 0) return out
      const line = body.indexOf('\n', end + 1)
      at = line < 0 ? body.length : line
      continue
    }
    const paragraph = body.indexOf('\n\n', after)
    const close = mark[0][0] === '`' ? closing(body, mark[0].length, after, paragraph < 0 ? body.length : paragraph) : -1
    if (close < 0) out += mark[0]
    at = close < 0 ? after : close
  }
  return out
}

/** Just past the next run of exactly `length` backticks before `end`, or -1. */
function closing(body: string, length: number, from: number, end: number): number {
  const runs = /`+/g
  runs.lastIndex = from
  for (let run = runs.exec(body); run && run.index < end; run = runs.exec(body)) {
    if (run[0].length === length) return run.index + length
  }
  return -1
}

const attribute = (tag: string, name: string): string | undefined => {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
  return found ? (found[1] ?? found[2] ?? found[3]) : undefined
}

/** Every image a Markdown text draws, in order: `![words](address)` and `<img>`, with an icon's left out. */
export function imagesIn(body: string): { url: string; alt: string }[] {
  const out: { url: string; alt: string }[] = []
  for (const found of withoutCode(body).matchAll(/!\[([^\]\n]{0,300})\]\(\s{0,8}<?([^\s)>]{1,2048})|<img\b([^>]{0,4096})>/gi)) {
    if (found[2] !== undefined) {
      out.push({ url: found[2], alt: found[1]!.trim() })
      continue
    }
    const tag = found[3]!
    const src = attribute(tag, 'src')
    const small = ['width', 'height'].some((side) => {
      const size = /^(\d+)(?:px)?$/.exec(attribute(tag, side) ?? '')
      return size !== null && Number(size[1]) <= ICON_MOST
    })
    if (src && !small) out.push({ url: src.replaceAll('&amp;', '&'), alt: (attribute(tag, 'alt') ?? '').trim().slice(0, 300) })
  }
  return out
}

type Where = Pick<TrackerRow, 'tracker' | 'host' | 'repo' | 'number'>

/** An image's address as the host is asked for it, or null when the tracker does not keep it: the host would decline it. */
function kept(row: Where, written: string): string | null {
  /* GitLab writes an upload relative to its project. */
  const address = row.tracker === 'gitlab' && written.startsWith('/uploads/') ? `https://${row.host}/${row.repo}${written}` : written
  if (!isWebAddress(address)) return null
  const url = new URL(address)
  const own = row.host.toLowerCase()
  const hosts = own === 'github.com' ? [own, ...GITHUB_UPLOADS] : [own]
  return url.protocol === 'https:' && hosts.includes(url.hostname.toLowerCase()) && !/\.svg$/i.test(url.pathname) ? address : null
}

function previewAt(address: string, number: number): Preview | null {
  if (!isWebAddress(address)) return null
  const url = new URL(address)
  if (url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  const under = (suffixes: readonly string[]) => suffixes.some((suffix) => host.endsWith(suffix))
  const own = new RegExp(`(?:^|[/_-])(?:pr|pull|mr|preview)[-_/]?${number}(?:[^0-9]|$)`, 'i')
  return under(PREVIEW_HOSTS) || (under(PAGES_HOSTS) && own.test(url.pathname)) ? { url: address, host } : null
}

/** The previews: in automated accounts' comments, the newest first, then the checks' own addresses. A person's link is not one. */
function previewsOf(row: Where, comments: readonly TrackerComment[], checks: readonly TrackerCheck[]): Preview[] {
  const written = [...comments]
    .reverse()
    .filter((one) => one.bot === true)
    .flatMap((one) => [...withoutCode(one.body).matchAll(/https:\/\/[^\s<>()[\]"'`|\\]{1,2000}/g)].map((found) => found[0].replace(/[.,;:!?*_]+$/, '')))
  const out = new Map<string, Preview>()
  for (const address of [...written, ...checks.flatMap((one) => (one.url ? [one.url] : []))]) {
    const preview = previewAt(address, row.number)
    if (!preview) continue
    const url = new URL(preview.url)
    const key = `${url.host}${url.pathname.replace(/\/+$/, '')}${url.search}`
    if (!out.has(key)) out.set(key, preview)
  }
  return [...out.values()].slice(0, PREVIEWS_MOST)
}

/** A job that takes pictures, by the words in its name. */
export const TAKES_PICTURES = /(?:^|[^a-z])(?:(?:screen[-_ ]?)?shots?|visual(?! studio)|storybook|chromatic|percy)(?:[^a-z]|$)/i

/** Where a job's pictures are: its run's artifacts on GitHub Actions, else the job's own page. */
const picturesAt = (url: string) => {
  const run = /^(https:\/\/[^/]+\/[^/]+\/[^/]+\/actions\/runs\/\d+)(?:[/?#]|$)/.exec(url)
  return run ? `${run[1]}#artifacts` : url
}

function shotsOf(checks: readonly TrackerCheck[]): ShotRun[] {
  const runs = new Map<string, ShotRun>()
  for (const check of checks) {
    if (!check.url || !isWebAddress(check.url) || !TAKES_PICTURES.test(check.name)) continue
    if (!['success', 'failed', 'running', 'pending'].includes(check.state)) continue
    const url = picturesAt(check.url)
    const run = runs.get(url) ?? { url, check: url === check.url ? null : check.url, jobs: [], failed: 0, running: 0 }
    run.jobs.push(check.name)
    if (check.state === 'failed') run.failed += 1
    if (check.state === 'running' || check.state === 'pending') run.running += 1
    runs.set(url, run)
  }
  return [...runs.values()].slice(0, RUNS_MOST)
}

/** What a change has to look at; null when there is nothing, or its detail is not read yet. */
export function evidenceOf(row: TrackerRow | null | undefined): Evidence | null {
  if (!row || row.kind !== 'change' || !row.detail) return null
  const { body, bodyClipped, comments = [], checks = [] } = row.detail
  const pictures = new Map<string, Picture>()
  const add = (text: string, from: Picture['from']) => {
    for (const image of imagesIn(text)) {
      const url = kept(row, image.url)
      if (url && !pictures.has(url)) pictures.set(url, { url, alt: image.alt, from })
    }
  }
  add(body, 'description')
  for (const one of comments) add(one.body, 'comment')
  const found: Evidence = {
    pictures: [...pictures.values()].slice(0, PICTURES_MOST),
    picturesClipped: bodyClipped || comments.some((one) => one.bodyClipped) || pictures.size > PICTURES_MOST,
    previews: previewsOf(row, comments, checks),
    shots: shotsOf(checks),
  }
  return found.pictures.length + found.previews.length + found.shots.length > 0 ? found : null
}

export const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/** "4 pictures in the description and comments". */
export function picturesSaid({ pictures, picturesClipped }: Pick<Evidence, 'pictures' | 'picturesClipped'>): string {
  const from = (['description', 'comment'] as const).filter((one) => pictures.some((picture) => picture.from === one))
  return `${plural(pictures.length, 'picture')}${picturesClipped ? ' or more' : ''} in the ${from.map((one) => (one === 'comment' ? 'comments' : one)).join(' and ')}`
}

/** "CI took pictures in 13 jobs, 1 failed". The jobs are counted, never the pictures: the reading does not say how many. */
export function shotsSaid({ jobs, failed, running }: ShotRun): string {
  const words = `CI ${running === jobs.length ? 'is taking' : 'took'} pictures in ${plural(jobs.length, 'job')}`
  if (jobs.length === 1) return `${words}: ${jobs[0]}${failed ? ', which failed' : ''}`
  return [words, ...(failed ? [`${failed} failed`] : []), ...(running && running < jobs.length ? [`${running} not finished`] : [])].join(', ')
}

/** The offer's first line, before anything is tried: what there is to look at, and that Try is still one press. */
export function lookSaid({ pictures, previews, shots }: Evidence): string {
  const there = [
    ...(pictures.length ? [plural(pictures.length, 'picture')] : []),
    ...(previews.length ? [previews.length === 1 ? 'a preview' : `${previews.length} previews`] : []),
    ...(shots.some((run) => run.running < run.jobs.length) ? ['pictures from CI'] : []),
  ]
  const first = there.length === 0 ? 'CI is still taking pictures.' : `Look first: ${there.length > 1 ? `${there.slice(0, -1).join(', ')} and ${there.at(-1)}` : there[0]}.`
  return `${first} Or press Try to run it.`
}
