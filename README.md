# Try it — a Kehikot module

See the app as a picked pull or merge request has it. Pick one change on the kehikko (in any module that lists
them), press **Try**, and the app at that branch starts beside your own, with its first view opened in whichever
module shows pages.

- **Follows the pick, from the protocol only.** One change picked: that one. Several, or none: it says so and offers
  them (none picked: the open changes the space holds); it never guesses. It names no tracker module.
- **How to start an app is the app's.** `.kehikot/try/recipe.json`, committed in the app's repository
  (`tryRecipeSchema`, protocol 2.165.0): install lines, processes with the variable each takes its port from, named
  views, the app's own data folders, and `within` for a module seen inside a host. It travels with the branch.
  A branch without one uses the recipe in your own checkout; with neither, Try it drafts one from what the repository
  says (a Procfile, package.json's `dev` or `start`) and runs it only once you press **Use this recipe**, which writes
  it to `.kehikot/try/recipe.json` in your checkout for you (or an agent) to commit.
- **Isolation.** Each change gets its own worktree, `<repo>-worktrees.noindex/try-<gh|gl>-<n>`, detached at the
  head the tracker keeps for it (forks too), fetched into `refs/kehikot-try/*` so no branch moves. It never commits or
  pushes, and is apart from any agent's worktree of the same branch. Every process runs on scratch: the protocol's
  `scratchEnv` points `HOME`, the XDG folders, Claude Code's config and every `KEHIKOT_*` location under a temporary
  folder, and leaves the host's wiring and tracker tokens behind.
- **Ports from the Queue.** Each process runs inside the work queue's `lease` line, found through `services.find`
  (`work.queue`), never by name. Installs go through its install line, with your own environment, so the package
  cache is used. With no queue that leases, a free port, said in the log.
- **Views through the host.** `address.open`, in whichever module shows pages; Open views in the header for the rest.
- **Cheap.** At most two tried changes are kept warm per repository; the oldest is removed (worktree, packages,
  scratch) when a third is tried. Nothing runs on a timer: a run stops on Stop, on a switch, and when the last page of
  its kehikko goes.
- **New commits** say so beside Refresh; nothing restarts on its own.
- **Notes while testing** go to the change as one comment only when you press Send (your own `gh` or `glab`).
- **Agents read, never start.** `read_try` on the MCP door says what is tried, its views and a draft recipe. Try, Stop
  and Refresh are the person's presses; only Open views may be pressed by an agent.

## Measured (this Mac, warm package cache)

| | first press to running | disk |
|---|---|---|
| Kehikot itself (#749) | 3.4 s (fetch 0.5, checkout 0.2, install 1.1, two processes 1.6) | worktree 16.5 MB; node_modules 247 MB by `du` but APFS clones, ~0–20 MB on disk; scratch 6 MB |
| Map inside Kehikot@main (#25) | 8.5 s, of which 4.1 s the first blobless clone of Kehikot | Map worktree 0.9 MB, Kehikot clone 29 MB (9.8 MB of it `.git`), each node_modules ~16–18 MB on disk; scratch 6 MB |

## Working on it

```
bun test && bun run typecheck   # before every commit
bun run check:door              # what the MCP door says about its tools
```
