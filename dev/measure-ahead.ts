/**
 * What fetching a picked change ahead of a Try is worth, and what one pick costs: from the press to the running app,
 * with and without it, through the engine itself (`Tries`) on a clone of its own. Not a test: run it by hand, through
 * the work queue. It needs the network, and starts only what the recipe given says, on scratch.
 *
 *   bun run dev/measure-ahead.ts <scratch folder> <owner/repo> <open pull request> <commit before its head> <start line> [rounds]
 *
 * `again`: the change was tried before, at the older commit, and has new commits. `new`: another change was tried in
 * the repository, and this one never. Every round begins at the same state, copied back: the head's objects are not
 * in the clone, and the package cache is warm.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import type { Change } from '../engine/refs.ts'
import { SETTLE_MS } from '../server/ahead.ts'
import { readHunks } from '../server/hunks.ts'
import { folderKey, realSystem } from '../server/system.ts'
import { Tries } from '../server/tries.ts'

const [folder, repo, pull, before, start, count] = process.argv.slice(2)
if (!folder || !repo || !pull || !before || !start) throw new Error('bun run dev/measure-ahead.ts <folder> <owner/repo> <pull request> <commit before its head> <start line> [rounds]')
const rounds = Number(count ?? 5)
const number = Number(pull)

const work = join(resolve(folder), 'work')
const kept = join(resolve(folder), 'kept')
const top = join(work, 'app')
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20 }).trim()

/** What a fetch of `to` brings a clone that has `from`: the pack of the commits, trees and files between them. Read so, since a measured change merged later is in main already. */
const packed = (from: string, to: string) => execFileSync('git', ['pack-objects', '--revs', '--thin', '--stdout', '-q'], { cwd: top, input: `${to}\n^${from}\n`, maxBuffer: 1 << 30 }).length
const median = (all: number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0
const shown = (all: number[]) => `${(median(all) / 1000).toFixed(2)} s (${(Math.min(...all) / 1000).toFixed(2)}–${(Math.max(...all) / 1000).toFixed(2)})`

const real = realSystem()
const system = { ...real, scratchBase: join(work, 'scratch'), env: { ...real.env, KEHIKOT_TRY_DIR: join(work, 'machine') } }
const recipe = { version: 1, install: ['bun install --frozen-lockfile'], processes: [{ name: 'app', start }], views: [{ name: 'App', process: 'app' }] }

/** The state every round of a kind begins at. */
function prepare(kind: 'again' | 'new'): void {
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  /* Only main: a clone of every branch would hold an open change's commits already. */
  git(work, 'clone', '--quiet', '--single-branch', `https://github.com/${repo}.git`, top)
  const slug = kind === 'again' ? `try-gh-${number}` : 'try-gh-1'
  const tree = join(`${top}-worktrees.noindex`, slug)
  git(top, 'fetch', '--quiet', '--no-tags', 'origin', `+${before}:refs/kehikot-try/${slug.slice(4)}`)
  git(top, 'worktree', 'add', '--quiet', '--detach', tree, before!)
  execFileSync('bun', ['install', '--frozen-lockfile'], { cwd: tree, stdio: 'ignore' })
  const home = join(system.scratchBase, folderKey(top), slug)
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'installed'), `${before}\n`)
  mkdirSync(join(system.env.KEHIKOT_TRY_DIR, 'recipes'), { recursive: true })
  writeFileSync(join(system.env.KEHIKOT_TRY_DIR, 'recipes', `${folderKey(top)}.json`), JSON.stringify(recipe))
  rmSync(kept, { recursive: true, force: true })
  execFileSync('cp', ['-R', work, kept])
}

function restore(): void {
  rmSync(work, { recursive: true, force: true })
  execFileSync('cp', ['-R', kept, work])
  for (const one of readdirSync(`${top}-worktrees.noindex`)) git(join(`${top}-worktrees.noindex`, one), 'status', '--short')
}

const head = git('/', 'ls-remote', `https://github.com/${repo}.git`, `refs/pull/${number}/head`).split('\t')[0]!
const change: Change = { ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo, number, title: 'Measured', url: '', state: 'open' }
const lines: string[] = [`${repo}#${number}, ${before!.slice(0, 7)} → ${head.slice(0, 7)}, ${git('/', '--version')}, ${rounds} rounds of each, median (least–most)`, '']

for (const kind of ['again', 'new'] as const) {
  prepare(kind)
  const took: Record<'without' | 'with', { total: number[]; steps: Record<string, number[]> }> = { without: { total: [], steps: {} }, with: { total: [], steps: {} } }
  const cost = { time: [] as number[], bytes: 0, hunks: [] as boolean[] }
  for (let round = 0; round < rounds; round++) {
    for (const way of ['without', 'with'] as const) {
      restore()
      const tries = new Tries({ system, queue: async () => null, said: (line) => console.log(line) })
      if (way === 'with') {
        const picked = performance.now()
        tries.pick(top, 'measure', { ...change, headSha: head })
        await tries.picked()
        cost.time.push(performance.now() - picked - SETTLE_MS)
        cost.bytes = packed(before!, head)
        cost.hunks.push((await readHunks(system, top, { ...change, headSha: head, baseBranch: 'main' })).hunks !== null)
      }
      const pressed = performance.now()
      await tries.try(top, 'measure', change)
      const total = performance.now() - pressed
      const state = tries.state(Tries.key(top, 'measure'))
      tries.stopAll()
      if (state.phase !== 'running' || state.sha !== head) throw new Error(`${state.phase} at ${state.sha}: ${state.why}\n${state.log.join('\n')}`)
      took[way].total.push(total)
      for (const step of state.steps) (took[way].steps[step.key.replace(/:\d+:/, ' ')] ??= []).push((step.endedAt ?? step.startedAt) - step.startedAt)
      await Bun.sleep(700)
    }
  }
  const steps = Object.keys(took.without.steps)
  lines.push(`| ${kind} | Press to running | ${steps.join(' | ')} |`, `|${'---|'.repeat(steps.length + 2)}`)
  for (const way of ['without', 'with'] as const) lines.push(`| ${way} | ${shown(took[way].total)} | ${steps.map((step) => shown(took[way].steps[step] ?? [])).join(' | ')} |`)
  lines.push('', `One pick: ${shown(cost.time)} of git, ${(cost.bytes / 1024).toFixed(1)} KiB fetched; hunks read after it: ${cost.hunks.every(Boolean) ? 'yes' : 'no'}.`, '')
}
if (existsSync(work)) rmSync(work, { recursive: true, force: true })
rmSync(kept, { recursive: true, force: true })
console.log(lines.join('\n'))
