#!/usr/bin/env bun
import { buildModule } from 'kehikot-module-protocol/build'

/**
 * The page, compiled ahead of time for `serve.ts`, and stamped with the commit (`dist/.kehikot-built`).
 *
 *   bun run build
 *
 * The document is the protocol's `pageDocument`, the one the dev server generates, written to
 * `index.html` for the build and taken away after. An edited checkout's build is not stamped, and
 * `run.sh` keeps Vite for it.
 */
const built = await buildModule({ dir: import.meta.dirname, page: { title: 'Try it' } })
if (!built.stamped) process.exitCode = 2
