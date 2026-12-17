import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, watch as fsWatch, writeFileSync, writeSync, type FSWatcher } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

import { free } from 'kehikot-module-protocol/serve'

/**
 * Everything Try it does to this computer, behind one interface, so the rules (`tries.ts`) are tested with none of
 * it. Commands are argv arrays or a recipe's own lines; nothing here builds a shell line out of a request.
 */

export interface Ran {
  code: number
  out: string
  err: string
}

export interface Child {
  pid: number
  /** Resolves with the exit code (null when it was signalled) once it has ended. */
  exited: Promise<number | null>
  /** Stop it and everything it started: SIGTERM to its process group. */
  stop(): void
}

export interface System {
  /** Run to the end, or until `signal` stops it. `env` replaces the environment when given; `line` hears each line it prints as it prints it. */
  run(argv: readonly string[], options: { cwd: string; env?: Record<string, string>; line?(text: string): void; signal?: AbortSignal }): Promise<Ran>
  /** Start a shell line that runs until stopped, in a process group of its own; each line it prints goes to `line`. */
  start(line: string, options: { cwd: string; env: Record<string, string>; line(text: string): void }): Child
  /** Whether something answers HTTP at this address. Any status is an answer. */
  answers(url: string): Promise<boolean>
  /** A port nothing listens on, from 5300 up, for a run when no work queue leases one. */
  freePort(): Promise<number>
  /** Wait this long, once: while a process is starting, to look again whether it answers, and for a pick to settle. */
  pause(ms: number): Promise<void>
  read(path: string): string | null
  write(path: string, text: string): void
  exists(path: string): boolean
  /** Where the link at `path` leads when that is outside the folder `root`, there or not. Null when it stays inside, or is no link. */
  leadsOut(path: string, root: string): string | null
  /** The path with every link on the way to it followed; null when nothing is there. */
  real(path: string): string | null
  /** What is at `path` itself, a link not followed, its size and when it was last written (ms); null when nothing is. */
  look(path: string): { kind: 'file' | 'folder' | 'other'; size: number; at: number } | null
  /** The names in a folder; null when it cannot be read. */
  names(path: string): string[] | null
  folder(path: string): void
  remove(path: string): void
  /**
   * Hear a change at any of these files (one appearing too): the folders they are in are watched, those that exist.
   * Returns the stop. For noticing a recipe written after a press; nothing is run on what is heard.
   */
  watch(files: readonly string[], heard: () => void): () => void
  /**
   * Write one line to a named pipe without waiting for a reader: false when nobody reads it now (the script holding
   * a try's lease is between two reads, or gone). Never blocks.
   */
  signal(pipe: string, text: string): boolean
  /** The folders directly in `path`, with when each was last changed (ms). */
  folders(path: string): { name: string; at: number }[]
  /** Where runs keep their scratch: under the temporary folder. */
  scratchBase: string
  now(): number
  /** The environment this module was started with: an install and a lease line run in it. */
  env: Record<string, string>
}

export function realSystem(): System {
  return {
    run(argv, options) {
      return new Promise((done) => {
        const child = spawn(argv[0]!, argv.slice(1), { cwd: options.cwd, env: options.env ?? (process.env as Record<string, string>), stdio: ['ignore', 'pipe', 'pipe'], ...(options.signal ? { signal: options.signal } : {}) })
        let out = ''
        let err = ''
        const heard = (chunk: Buffer) => {
          if (!options.line) return
          for (const text of chunk.toString().split(/\r?\n|\r/)) if (text.trim()) options.line(text.slice(0, 400))
        }
        child.stdout.on('data', (chunk: Buffer) => ((out += chunk.toString()), heard(chunk)))
        child.stderr.on('data', (chunk: Buffer) => ((err += chunk.toString()), heard(chunk)))
        child.on('error', (error) => done({ code: 127, out, err: err + error.message }))
        child.on('close', (code) => done({ code: code ?? 1, out, err }))
      })
    },
    start(line, options) {
      const child = spawn('sh', ['-c', line], { cwd: options.cwd, env: options.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const lines = (chunk: Buffer) => {
        for (const text of chunk.toString().split('\n')) if (text.trim()) options.line(text.slice(0, 400))
      }
      child.stdout.on('data', lines)
      child.stderr.on('data', lines)
      const exited = new Promise<number | null>((done) => {
        child.on('error', () => done(127))
        child.on('close', (code) => done(code))
      })
      return {
        pid: child.pid ?? -1,
        exited,
        stop() {
          if (!child.pid) return
          try {
            process.kill(-child.pid, 'SIGTERM')
          } catch {
            /* already gone */
          }
        },
      }
    },
    async answers(url) {
      try {
        await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) })
        return true
      } catch {
        return false
      }
    },
    async freePort() {
      /* The range the Queue leases from first, then above it: a port nothing holds on any address (the protocol's `free`). */
      for (let port = 5300; port < 5400; port++) if (await free(port)) return port
      throw new Error('No port from 5300 to 5399 is free on this computer.')
    },
    pause: (ms) => new Promise((done) => setTimeout(done, ms)),
    read(path) {
      try {
        return readFileSync(path, 'utf8')
      } catch {
        return null
      }
    },
    write(path, text) {
      writeFileSync(path, text)
    },
    exists: (path) => existsSync(path),
    leadsOut(path, root) {
      let to: string
      try {
        to = resolve(realpathSync(dirname(path)), readlinkSync(path))
      } catch {
        return null
      }
      try {
        to = realpathSync(to)
      } catch {
        /* nothing is there: where it says */
      }
      return to.startsWith(realpathSync(root) + sep) ? null : to
    },
    real(path) {
      try {
        return realpathSync(path)
      } catch {
        return null
      }
    },
    look(path) {
      try {
        const is = lstatSync(path)
        return { kind: is.isDirectory() ? 'folder' : is.isFile() ? 'file' : 'other', size: is.size, at: is.mtimeMs }
      } catch {
        return null
      }
    },
    names(path) {
      try {
        return readdirSync(path)
      } catch {
        return null
      }
    },
    folder(path) {
      mkdirSync(path, { recursive: true })
    },
    remove(path) {
      rmSync(path, { recursive: true, force: true })
    },
    watch(files, heard) {
      /* Each file's nearest folder that is there: a folder made later (`.kehikot/try/`) is watched once it is. */
      let watchers: FSWatcher[] = []
      let stopped = false
      const nearest = (file: string): string | null => {
        let folder = dirname(file)
        for (let up = 0; up < 4; up++) {
          if (existsSync(folder)) return folder
          const above = dirname(folder)
          if (above === folder) return null
          folder = above
        }
        return null
      }
      const arm = () => {
        for (const one of watchers) one.close()
        watchers = []
        if (stopped) return
        for (const folder of new Set(files.map(nearest).filter((one): one is string => one !== null))) {
          try {
            watchers.push(
              fsWatch(folder, () => {
                arm()
                heard()
              }),
            )
          } catch {
            /* unreadable: a recipe there is found on the next press */
          }
        }
      }
      arm()
      return () => {
        stopped = true
        for (const one of watchers) one.close()
      }
    },
    signal(pipe, text) {
      let fd: number | null = null
      try {
        fd = openSync(pipe, constants.O_WRONLY | constants.O_NONBLOCK)
        writeSync(fd, text)
        return true
      } catch {
        return false
      } finally {
        if (fd !== null) closeSync(fd)
      }
    },
    folders(path) {
      try {
        return readdirSync(path, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => ({ name: entry.name, at: statSync(join(path, entry.name)).mtimeMs }))
      } catch {
        return []
      }
    },
    // kehikot-storage: allow a run's scratch HOME and data are temporary, under the temporary folder, and go with the run
    scratchBase: join(tmpdir(), 'kehikot-try'),
    now: () => Date.now(),
    env: process.env as Record<string, string>,
  }
}

/** A short, stable name for a folder: the scratch of one repository's tries lives under it. */
export function folderKey(path: string): string {
  return createHash('sha256').update(path).digest('hex').slice(0, 12)
}

export { quoted } from './quote.ts'
