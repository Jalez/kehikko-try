import { LIMITS, type TrackerShotArchive, type TrackerShotsRefusal } from 'kehikot-module-protocol'

import { TAKES_PICTURES } from './evidence.ts'

/**
 * The archives a CI run kept (`tracker.shots`, protocol 2.191.0), as a person is told of them before one is downloaded:
 * those named for pictures first, each with its size. Pure. The host judges the run, downloads and unpacks.
 */

/** Why the host gave no list, or opened no archive. */
export const SHOTS_REFUSED: Record<TrackerShotsRefusal, string> = {
  host: 'Kehikot could not match this run to the change. Open the CI run to see them.',
  size: 'It is too large to show here. Open the CI run to get it.',
  unreadable: 'The tracker would not give it. Open the CI run to see it there.',
  expired: 'CI no longer keeps these pictures. Run its jobs again to make new ones.',
  none: 'There are no pictures in it.',
  unsupported: 'Kehikot cannot read what this service keeps. Open the CI run to see it.',
}

/** Those named for pictures, then the rest, each in the order the run gave. */
export function picturesFirst(archives: readonly TrackerShotArchive[]): TrackerShotArchive[] {
  const named = archives.filter((one) => TAKES_PICTURES.test(one.name))
  return [...named, ...archives.filter((one) => !named.includes(one))]
}

/** Larger than the host opens. One already here was opened before. */
export const tooLarge = ({ bytes, held }: Pick<TrackerShotArchive, 'bytes' | 'held'>) => !held && bytes > LIMITS.TRACKER_SHOTS_BYTES

/** "518 kB", "3.2 MB", "26 MB". */
function sizeSaid(bytes: number): string {
  const kilo = Math.max(1, Math.round(bytes / 1000))
  if (kilo < 1000) return `${kilo} kB`
  const mega = bytes / 1_000_000
  return `${mega < 9.95 ? mega.toFixed(1) : Math.round(mega)} MB`
}

/** "ui-shots · 3.2 MB": its name, and what a press downloads. */
export function archiveSaid(archive: TrackerShotArchive): string {
  if (archive.held) return `${archive.name} · already here`
  return `${archive.name} · ${sizeSaid(archive.bytes)}${tooLarge(archive) ? ', too large to show here' : ''}`
}
