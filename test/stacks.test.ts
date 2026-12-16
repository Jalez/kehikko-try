import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { detect, gather, type Looked } from '../engine/detect.ts'

/**
 * Every stack under `test/fixtures/stacks/<stack>/` (just the root files that matter) drafts a recipe that works with
 * no edit, or asks exactly one question. What is read is what the server reads: `gather` over the same few files.
 */

const STACKS = join(import.meta.dir, 'fixtures', 'stacks')

/** The computer as `gather` sees it, rooted at one fixture. */
function looked(root: string): Looked {
  return {
    read: (path) => {
      try {
        return readFileSync(join(root, path), 'utf8')
      } catch {
        return null
      }
    },
    exists: (path) => existsSync(join(root, path)),
    folders: (path) => {
      try {
        return readdirSync(join(root, path)).filter((name) => statSync(join(root, path, name)).isDirectory())
      } catch {
        return []
      }
    },
  }
}

type Want = { install: string[]; start: string[]; note?: RegExp } | { ask: RegExp; choices: string[]; then: { install: string[]; start: string[] } }

const TABLE: Record<string, Want> = {
  'bun-vite': { install: ['bun install --frozen-lockfile'], start: ['bun run dev -- --host 127.0.0.1 --port "$PORT" --strictPort'] },
  'npm-next': { install: ['npm ci', '[ -f .env ] || cp .env.example .env'], start: ['npm run dev -- --port "$PORT"'] },
  'pnpm-sveltekit': { install: ['pnpm install --frozen-lockfile'], start: ['pnpm run dev --host 127.0.0.1 --port "$PORT" --strictPort'] },
  'yarn-remix': { install: ['yarn install --frozen-lockfile'], start: ['yarn run dev --host 127.0.0.1 --port "$PORT" --strictPort'] },
  'npm-astro': { install: ['npm ci'], start: ['npm run dev -- --host 127.0.0.1 --port "$PORT"'] },
  'pnpm-turbo': {
    ask: /Which app/,
    choices: ['docs (apps/docs)', 'web (apps/web)'],
    then: { install: ['pnpm install --frozen-lockfile'], start: ['cd apps/docs && pnpm run dev --host 127.0.0.1 --port "$PORT" --strictPort'] },
  },
  'bun-workspaces': { install: ['bun install --frozen-lockfile'], start: ['cd apps/site && bun run dev -- --host 127.0.0.1 --port "$PORT" --strictPort'] },
  nx: { install: ['npm ci'], start: ['npx nx run shop:serve --port "$PORT"'] },
  compose: { install: [], start: ['docker compose run --rm --build -p 127.0.0.1:"$PORT":8000 web'] },
  makefile: { install: [], start: ['make dev'], note: /\$PORT/ },
  justfile: { install: [], start: ['just serve'], note: /\$PORT/ },
  'uv-fastapi': { install: ['uv sync --frozen'], start: ['uv run uvicorn main:api --host 127.0.0.1 --port "$PORT"'] },
  'poetry-django': {
    install: ['poetry install --no-root'],
    start: ['poetry run python manage.py migrate --noinput && poetry run python manage.py runserver 127.0.0.1:"$PORT"'],
  },
  'pip-flask': { install: ['python3 -m venv .venv', '.venv/bin/pip install -r requirements.txt'], start: ['.venv/bin/flask --app app run --host 127.0.0.1 --port "$PORT"'] },
  rails: { install: ['bundle install'], start: ['bin/rails db:prepare && bin/rails server -b 127.0.0.1 -p "$PORT"'] },
  go: { install: ['go mod download'], start: ['go run .'], note: /PORT/ },
  rust: { install: ['cargo build'], start: ['cargo run'], note: /PORT/ },
  tauri: { install: ['npm ci'], start: ['npm run dev -- --host 127.0.0.1 --port "$PORT" --strictPort'], note: /Tauri/ },
  procfile: { install: ['bundle install'], start: ['bundle exec puma -p $PORT', 'bundle exec sidekiq'] },
}

describe('a recipe for any stack', () => {
  test('every fixture is in the table', () => {
    expect(readdirSync(STACKS).sort()).toEqual(Object.keys(TABLE).sort())
  })

  for (const [stack, want] of Object.entries(TABLE)) {
    test(stack, () => {
      const draft = detect(gather(looked(join(STACKS, stack))))
      expect(draft).not.toBeNull()
      if ('ask' in want) {
        expect(draft!.question?.text).toMatch(want.ask)
        expect(draft!.question!.choices.map((one) => one.label)).toEqual(want.choices)
        const first = draft!.question!.choices[0]!
        expect(first.recipe.install).toEqual(want.then.install)
        expect(first.recipe.processes.map((one) => one.start)).toEqual(want.then.start)
        return
      }
      expect(draft!.question).toBeUndefined()
      expect(draft!.recipe.install).toEqual(want.install)
      expect(draft!.recipe.processes.map((one) => one.start)).toEqual(want.start)
      if (want.note) expect(draft!.notes.some((note) => want.note!.test(note))).toBe(true)
    })
  }
})
