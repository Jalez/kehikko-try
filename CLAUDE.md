# Try it — notes for agents

A Kehikot module: a server, a page and an MCP door that a host frames in a container. The whole guide is
[Building a module](https://github.com/Jalez/kehikko-protocol/blob/main/docs/building-a-module.md); what follows
is how THIS repository is built, and the rules a change here keeps.

## Where things are

| | |
|---|---|
| `manifest.ts` | Who the module is. `DECLARED`; the version is package.json's. |
| `doors.ts` | Every door but the page: `/healthz`, `/mcp`, `/api/*`, and the `/api/events` stream. The stream's close is "the last page of this kehikko went", which stops its run. |
| `engine/refs.ts` | Which change to try from the pick (`pickOf`: one, several, none), its worktree name, the ref its head is fetched from, which remote is its repository, and whether it moved. Pure. |
| `engine/recipe.ts` | Reading `.kehikot/try/recipe.json` (the protocol's `tryRecipeSchema`), the draft from a Procfile or package.json, the order processes start in (`planOf`, `within.*` first) and each one's env, and the views' addresses. Pure. |
| `engine/state.ts` | `TryState`, `WARM_MOST` (2), `warmAfter`, and every word said about a try. Pure. |
| `server/tries.ts` | The engine: one try per kehikko, warm worktrees per repository, installs, leases, readiness. |
| `server/system.ts` | The one file that touches the computer. Tests replace it. |
| `server/door.ts` | `read_try`, the one tool. It reads. |
| `src/header.ts`, `src/app.tsx` | The header (Try, Stop, Refresh, Open views) and the page. `Screen` renders from a plain `Host` and `Server`. |
| `visual/` | CI shots at 380, 280 and 200 px, light and dark. |

## The rules

- **A try is the person's press.** Try, Stop and Refresh carry no `agents: true` and the MCP door has no tool that
  starts, stops or refreshes. Never add one. Open views is the only item an agent may press.
- **The app says how it starts.** Never hard-code a command, an app or a module: the recipe is the app's, read with
  the protocol's schema. A draft runs only after the person accepts it.
- **Read-only checkouts.** A try's worktree is detached; nothing here commits, pushes or moves a branch. Fetches go
  into `refs/kehikot-try/*` with `--no-write-fetch-head`.
- **Scratch for every process.** `scratchEnv` from the protocol, never a list of our own. Installs run with the
  person's environment (the package cache), never on scratch.
- **The queue by service.** Lease and install lines come from `services.find` → `work.queue`. Never name the Queue,
  its CLI or its flags.
- **Nothing on a timer.** A run stops on Stop, a switch, or its kehikko closing. The only waits are bounded ones while
  a process starts. The page's seconds counter is for the eye only.
- **Strings are text.** Every label, line and log line is drawn as text, never markup or a link.

## Working on it

```
bun test && bun run typecheck
```

Tests and builds through the Queue. Write the test first.

## Merge requests and releasing

As in every module: one change per branch, the PR shape with `## Release note` / `Kind:`, a version bump with
`notes/<version>.md` for anything a person sees; merging the bump is the release (`.github/workflows/release.yml`).
