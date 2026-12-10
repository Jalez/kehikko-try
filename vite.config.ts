import { resolve } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { doors, serves } from 'kehikot-module-protocol/serve'
import { defineConfig } from 'vite'

import { BUILD, MANIFEST, TICKET, answer, ours, stopEverything, stream } from './doors.ts'
import { ID, PREFERRED_PORT } from './manifest.ts'

/* What a try started goes with the dev server too. */
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.once(signal, () => (stopEverything(), process.exit(0)))

/**
 * - `serves()` first: it claims the port from PREFERRED_PORT (or $PORT from a host) and keeps the registration true.
 * - `doors()` serves everything that is not a source file from this one process: the manifest, the page at `/app`
 *   with the write ticket printed into it, `/healthz`, `/mcp`, `/api/*` and the events stream. A module is ONE ORIGIN.
 * - `host: '127.0.0.1'` and `cors: false`: nothing off this machine reaches it.
 */
export default defineConfig({
  base: './',
  plugins: [
    serves({ id: ID, prefer: PREFERRED_PORT }),
    doors({ manifest: MANIFEST, answer, stream, build: BUILD, page: { title: 'Try it', ticket: TICKET }, ours }),
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
  server: { host: '127.0.0.1', cors: false },
})
