import { join } from 'node:path'

import { hunksOf, type Hunk } from '../engine/locations.ts'
import { BRANCH, keptRefOf, remoteFor, remotesIn, slugOf, type Change } from '../engine/refs.ts'
import type { System } from './system.ts'

/**
 * The hunks of a change, and ONLY when its head is already here: in the worktree Try it keeps warm for it, or as the
 * commit it last fetched for it (`refs/kehikot-try/*`, by a Try or a pick: `ahead.ts`), which needs no worktree.
 * `git diff --unified=0` from its merge base with the base branch as this clone last fetched it.
 * Nothing is fetched, checked out, installed or started for it, and nothing reads it on a timer: the page asks when
 * the About panel shows a change, or when the warm worktrees or its fetched head move. Otherwise `null`, and a file press goes to the
 * file's line 1.
 */

export type HunkChange = Pick<Change, 'tracker' | 'host' | 'repo' | 'number' | 'headSha'> & { baseBranch?: string }

const SHA = /^[0-9a-f]{40,64}$/

export async function readHunks(system: Pick<System, 'run' | 'exists'>, project: string, change: HunkChange): Promise<{ hunks: Record<string, Hunk[]> | null }> {
  const none = { hunks: null }
  if (!change.headSha || !SHA.test(change.headSha) || !change.baseBranch || !BRANCH.test(change.baseBranch)) return none
  const git = async (args: string[], cwd: string): Promise<string | null> => {
    const ran = await system.run(['git', ...args], { cwd })
    return ran.code === 0 ? ran.out.trim() : null
  }
  const top = await git(['rev-parse', '--show-toplevel'], project)
  if (!top) return none
  const warm = join(`${top}-worktrees.noindex`, slugOf(change))
  const inWorktree = system.exists(join(warm, '.git')) && (await git(['rev-parse', 'HEAD'], warm)) === change.headSha
  if (!inWorktree && (await git(['for-each-ref', '--format=%(objectname)', keptRefOf(change)], top)) !== change.headSha) return none
  const dir = inWorktree ? warm : top
  const remote = remoteFor(remotesIn((await git(['remote', '-v'], top)) ?? ''), change.host, change.repo)
  if (!remote) return none
  const base = await git(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${change.baseBranch}^{commit}`], dir)
  if (!base) return none
  const from = await git(['merge-base', base, change.headSha], dir)
  if (!from) return none
  const ran = await system.run(['git', 'diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-renames', `${from}..${change.headSha}`], { cwd: dir })
  return ran.code === 0 ? { hunks: hunksOf(ran.out) } : none
}
