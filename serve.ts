#!/usr/bin/env bun
import { run } from 'kehikot-module-protocol/run'

import { BUILD, MANIFEST, TICKET, answer, ours, stopEverything, stream } from './doors.ts'
import { ID, PREFERRED_PORT } from './manifest.ts'

/**
 * This module over its BUILT page (`bun run build`), on the same doors and the same port rules as the dev server.
 * `run.sh` starts this when `dist/` carries a stamp of the commit checked out, and Vite otherwise.
 */
await run({ id: ID, prefer: PREFERRED_PORT, dir: import.meta.dirname, manifest: MANIFEST, answer, stream, build: BUILD, ticket: TICKET, ours })

/* What a try started goes with this process: nothing is left holding a leased port. */
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.once(signal, () => {
    stopEverything()
    process.exit(0)
  })
}
