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
  says (`engine/detect.ts`): a Procfile; package.json, its workspaces (bun, pnpm, yarn, npm, turbo, nx) and Vite,
  Next, Remix, Astro, SvelteKit or Tauri; Rails or Rack; Python with uv, poetry or pip and Django, Flask or FastAPI;
  Go; Rust; Docker Compose; a Makefile or justfile target; `.env.example`. Each server is told the port it was leased.
  Several apps in one repository: one question, a choice per app. The draft shows what it will run (each install line
  and each process) and runs only once you press **Use this recipe** (kept for you) or **Write it to the repository**.
- **A failure proposes its fix.** When a try fails and its lines show why (a variable `.env.example` names, a server
  on a port of its own or a busy one, nothing installed, a frozen lockfile out of date), the fix is one press: the
  recipe changed where it was read, then Try again. The branch's own recipe is never rewritten.
- **Isolation.** Each change gets its own worktree, `<repo>-worktrees.noindex/try-<gh|gl>-<n>`, detached at the
  head the tracker keeps for it (forks too), fetched into `refs/kehikot-try/*` so no branch moves. It never commits or
  pushes, and is apart from any agent's worktree of the same branch. Every process runs on scratch: the protocol's
  `scratchEnv` points `HOME`, the XDG folders, Claude Code's config and every `KEHIKOT_*` location under a temporary
  folder, and leaves the host's wiring and tracker tokens behind.
- **Ports from the Queue.** Each process runs inside the work queue's `lease` line, found through `services.find`
  (`work.queue`), never by name. Installs go through its install line, with your own environment, so the package
  cache is used. With no queue that leases, a free port, said in the log.
- **Views through the host.** `address.open`, in whichever module shows pages; Open views in the header for the rest.
- **Cheap.** Two tried changes are kept warm per repository; the oldest is removed (worktree, packages, scratch, ref)
  when a third is tried. One with something of yours in it, or in use, stays and the next oldest goes; when none may
  go, more than two are kept and the log says so. Nothing runs on a timer: a run stops on Stop, on a switch, and
  when the last page of its kehikko goes.
- **Fetched when you pick.** In a repository you have tried before, picking a change fetches its head, and moves the
  worktree it already has to it when nothing uses it and nothing in it changed. Its hunks show without a Try. Git only:
  nothing is installed or started, no git hook runs, and no worktree is made or removed until you press Try.
- **Merged or closed.** When Kehikot's tracker reading says a change you tried is merged or closed, its worktree,
  scratch and fetched ref are removed, once nothing uses them. Kept, with why in one line: a worktree with changed or
  added files, commits of your own, a branch or a lock, or files git ignores that may be yours. Only worktrees Try it recorded making are looked at, so those
  made before 0.9.0 (a branch's: 0.9.1) stay, and the log names them for you to remove by
  hand.
- **Files git ignores.** An `.env` you typed into a tried copy is yours: it keeps the copy, and a new commit that brings a file
  over it stops Refresh before anything changes, naming the file. Try it lists such files at your press, when the app answers,
  and when it has ended. What appears between press and answer is Try it's (installs, generated files, an `.env` copied from
  `.env.example`), as are packages and caches always, and logs, databases, process and lock files written while the app runs.
  Everything else, whatever changes while nothing runs, and whatever it cannot explain is yours until the file is gone. So an
  `.env` typed while a try is still installing or starting counts as Try it's: type it before the press or after the try ended.
  An app that writes its own data into its folder keeps each copy, and the line names the files and where the copy is, for you to remove by hand.
  Name that folder's variable in the recipe's `data` (`"data": ["DATA_DIR"]`): the app then writes it on scratch, and the
  copy can go.
- **New commits** say so beside Refresh; nothing restarts on its own.
- **Look first.** Pictures in the change's description and comments, a preview a service deployed for it (Vercel, Netlify,
  Cloudflare and the like) and the CI runs that took pictures are offered before Try. They come from the tracker reading the
  host already has. A picture is fetched by the host only when you press Show, six at a time; a preview or a CI run opens
  through the host. CI's pictures are counted by job, since the reading does not list them.
- **Your checklist beside the change.** The standing checklist you chose for pull or merge requests, from the module that keeps
  your checklists. Press working, passed, failed or not applicable on a line, with a short note if you like; press again to take
  it back. The answers are kept by that module, as yours. Try it keeps nothing of it. With none chosen, one line says how.
- **Agents read and propose, never start.** `read_try` on the MCP door says what is tried, its views and a draft
  recipe (before anything is tried too). `propose_recipe` keeps an agent's recipe as a proposal, shown in place of the
  draft or as a fix, for the person to take with one press. Try, Stop and Refresh are the person's presses; only Open
  views may be pressed by an agent.

## Measured (this Mac, warm package cache)

| | first press to running | disk |
|---|---|---|
| Kehikot itself (#749) | 3.4 s (fetch 0.5, checkout 0.2, install 1.1, two processes 1.6) | worktree 16.5 MB; node_modules 247 MB by `du` but APFS clones, ~0–20 MB on disk; scratch 6 MB |
| Map inside Kehikot@main (#25) | 8.5 s, of which 4.1 s the first blobless clone of Kehikot | Map worktree 0.9 MB, Kehikot clone 29 MB (9.8 MB of it `.git`), each node_modules ~16–18 MB on disk; scratch 6 MB |

Fetching a picked change ahead (`dev/measure-ahead.ts`, through the engine, medians of 5 rounds on clones, 17 December 2026):

| | change tried before, new commits: without → with | change never tried: without → with | one pick |
|---|---|---|---|
| Kehikot itself (#517, 30 files) | 2.43 → 1.71 s | 2.53 → 1.98 s | 0.6 s of git, 46 KiB |
| Try it (#18, 11 files) | 1.83 → 1.09 s | 1.98 → 1.31 s | 0.8 s of git, 17 KiB |

All of the gain is the fetch, 0.5–0.7 s here: moving the worktree takes 0.02 s at the press, and the install and the
start are still the press's. A slower network or a bigger change gains more.

## Working on it

```
bun test && bun run typecheck   # before every commit
bun run check:door              # what the MCP door says about its tools
```
