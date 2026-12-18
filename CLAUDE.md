# Try it — notes for agents

A Kehikot module: a server, a page and an MCP door that a host frames in a container. The whole guide is
[Building a module](https://github.com/Jalez/kehikko-protocol/blob/main/docs/building-a-module.md); what follows
is how THIS repository is built, and the rules a change here keeps.

## Where things are

| | |
|---|---|
| `manifest.ts` | Who the module is. `DECLARED`; the version is package.json's. |
| `doors.ts` | Every door but the page: `/healthz`, `/mcp`, `/api/*`, and the `/api/events` stream. The stream's close is "the last page of this kehikko went", which stops its run. |
| `engine/refs.ts` | Which change to try from the pick (`pickOf`: one, several, none), its worktree name, the ref its head is fetched from, which remote is its repository, and whether it moved; with none picked, the space's own checkout (`hereTarget`, `hereSaid`). Pure. |
| `engine/about.ts` | What the picked change is about, from the tracker reading's `detail` only: title, description folded (`foldBody`), commits newest last with the newest few shown (`foldCommits`, protocol 2.187.0), files grouped by area (`areaOf`, `diffstatOf`). Pure; nothing runs for it. |
| `engine/locations.ts` | Where a press in About goes: a file or a hunk as a code location (`location.set`), a hunk header said as "lines c–d", `git diff --unified=0` read into hunks, and the line said after the host answers. Pure. |
| `engine/concerned.ts` | Which views a change concerns (`viewsConcerned`, protocol 2.189.0 `paths`), from the files the tracker reading lists; every view when none match or the files are not all read. Pure. |
| `engine/recipe.ts` | Reading `.kehikot/try/recipe.json` (the protocol's `tryRecipeSchema`), the order processes start in (`planOf`, `within.*` first) and each one's env, and the views' addresses. Pure. |
| `engine/detect.ts` | The draft for any stack: `gather` reads a bounded list of root files and each workspace package one level deep (through what it is handed), `detect` makes the draft, or one question with a choice per app. Pure. Fixtures per stack in `test/fixtures/stacks/`, one row each in `test/stacks.test.ts`. |
| `engine/fixes.ts` | A failed run's fixes, each the recipe with one change, read from its failure lines. Pure. |
| `engine/state.ts` | `TryState`, `WARM_MOST` (2), and every word said about a try. Pure. |
| `server/tries.ts` | The engine: one try per kehikko, warm worktrees per repository, installs, leases, readiness. |
| `server/system.ts` | The one file that touches the computer. Tests replace it. |
| `server/ahead.ts` | A pick's head, here before Try is pressed (`/api/pick`): git only, hooks off, in a repository tried before. One at a time, once the pick settles; a Try joins it. |
| `server/settled.ts`, `engine/settled.ts` | The one place a tried worktree is removed, with its scratch and ref, or said to be kept: when its change is merged or closed, and when a newer try makes more than `WARM_MOST`. The first is asked when the page says the host's reading moved (`/api/reread`), with one `tracker.get` for the changes Try it has a recorded worktree of. |
| `server/ignored.ts`, `engine/ignored.ts` | Whose the files git does not keep are: listed at a press, when the try is up or failed, at Stop, when its last process ended, and before a removal or a checkout over them. The rule is the engine's (`knownAfter`), pure; the record is `kehikot-try-files.json` beside Try it's record of the worktree. |
| `server/hunks.ts` | A change's hunks, read ONLY when its head is here: in its warm worktree, or the commit last fetched for it (`/api/hunks`). Never fetches, checks out or installs for it. |
| `engine/evidence.ts`, `src/look.tsx` | What there is to look at before Try, from the same `detail` as About: pictures in its text, a deployed preview (known hosts, from checks and automated accounts' comments only), CI runs whose jobs take pictures. Pure, and its panel. A picture is fetched (`tracker.image`) and an address opened (`address.open`) only on the person's press. |
| `engine/shots.ts`, `src/shots.tsx`, `src/thumbs.tsx` | CI's pictures (protocol 2.191.0): the first press lists what a run kept, with sizes (`tracker.shots`); the second downloads one, at most the size shown (`tracker.shotsOpen`); its pictures come six at a time (`tracker.shot`). Always two presses, whatever the size. The host judges the run, downloads and unpacks; `thumbs.tsx` draws every picture here. |
| `server/checklist.ts`, `engine/checklist.ts`, `src/checklist.tsx` | The person's standing checklist for the change shown, through `checklist.holder`'s `forRef` (protocol 2.190.0): read, answered, its words, and its panel. Nothing of it is kept here. |
| `server/door.ts` | `read_try`, which reads, and `propose_recipe`, which keeps an agent's recipe as a proposal the person takes. |
| `src/header.ts`, `src/app.tsx` | The header (Try, Stop, Refresh, Open views) and the page. `Screen` renders from a plain `Host` and `Server`. |
| `test/computer.ts` | A real git in scratch repositories, for the tests that need one. |
| `visual/` | CI shots at 380, 280 and 200 px, light and dark. |

## The rules

- **A try is the person's press.** Try, Stop and Refresh carry no `agents: true` and the MCP door has no tool that
  starts, stops or refreshes. Never add one. Open views is the only item an agent may press. The one start that is not
  a press: with nothing picked, the space's own checkout starts when the person SHOWS the container (`kehikot.visible`),
  once per showing and again when a pick is cleared back to it, never over what already runs it, and with the host's
  pass for the showing (protocol 2.198.0) so its lease is theirs. A picked change starts only on Try.
- **The space's own checkout runs in place.** Which folder it is, the server asks the host (`checkouts.list`): the
  worktree Kehikot made for the space in the project's own repository, else the project folder (Root, or a space with
  none). Never a folder the page names. Nothing there is fetched, checked out, recorded or removed (`inPlace`); a
  worktree gets only the recipe's install, and the project folder, the person's main checkout, gets none.
- **The app says how it starts.** Never hard-code a command, an app or a module: the recipe is the app's, read with
  the protocol's schema. A draft, an agent's proposal and a fix run only after the person's press. Detection runs once
  when a change without a recipe is tried (or `read_try` asks), never on a timer, and never walks the tree beyond
  workspace globs one level deep. When it is not sure, one plain question with choices — never a form.
- **Read-only checkouts.** A try's worktree is detached; nothing here commits, pushes or moves a branch. Fetches go
  into `refs/kehikot-try/*` with `--no-write-fetch-head`.
- **Scratch for every process.** `scratchEnv` from the protocol, never a list of our own. Installs run with the
  person's environment (the package cache), never on scratch.
- **The checklist is another module's record.** Found by `services.find` → `checklist.holder`, never by name; never a list
  of our own. Its keeper records an answer as the person's on this server's word, so `/api/checklist/answer`, behind the
  page's ticket, is the only way to it: never an MCP tool. Read when the change is shown and when `context.content` says
  its keeper moved.
- **An install is the worktree's own.** Never taken from another worktree, Try's own included: measured on 2026-12-17,
  a `cp -c` of a finished `node_modules` plus the frozen install is slower than the frozen install alone (Kehikot 1.96 s
  against 0.15 s; a 62,000-file pnpm app 11.7 s against 3.7 s). Never put through a `node_modules` link out of the
  worktree either: a change that brings one is refused (`#ownPackages`).
- **The queue by service.** Lease and install lines come from `services.find` → `work.queue`. Never name the Queue,
  its CLI or its flags.
- **A pick fetches, never starts.** For a pick alone: no install, process, lease, recipe or git hook, no worktree made
  or removed, and no worktree moved that a run uses, that is dirty, or that Try it did not put where it is. Git operations
  that change a worktree or fetch a change go through `Turns`, so a Try and a pick never race. `installed` stays the
  commit that was installed: Try decides from it whether to install.
- **Remove only what is Try it's own.** Everything `server/settled.ts` removes is judged at that moment by Try it's record
  (written into the worktree's own git folder when Try it made it) AND by git, never by a name or a path alone, and
  never with `--force`. A change, a file, a commit, a branch or a lock of the person's keeps it. Only a definite merged
  or closed counts. Whatever uses a worktree holds it (`#hold` in `tries.ts`); a new use needs the same.
- **What cannot be explained is the person's.** A file git ignores is Try it's only when it appeared between a press and the
  try being up, or is a package, a cache, or a log or database of a run. Never widen that because a copy is kept: a leftover copy is
  better than a lost file. Every checkout over a worktree asks `blocked`/`pressed` first, since git writes over ignored
  files without a word (`--no-overwrite-ignore` where there is no record, as in `#within`). Packages are never walked.
- **Nothing on a timer.** A run stops on Stop, a switch, or its kehikko closing. The only waits are bounded ones while
  a process starts, and one short one for a pick to settle. The page's seconds counter is for the eye only.
- **This repository is public.** No path of a person's home, no name or folder of their other projects, in a pull
  request, a commit or a file: say "an npm app". CI finds the paths only
  (`.github/workflows/public-text.yml`, Jalez/kehikko-desktop's shared check), and only once they are public.
- **Strings are text.** Every label, line and log line is drawn as text, never markup or a link.

## Working on it

```
bun test && bun run typecheck
```

Tests and builds through the Queue. New behaviour comes with an end-to-end scenario in `behaviour/` that names the use
case it covers (`docs/use-cases.md`): the real page and doors, a real git and processes, a stand-in host. No new unit
tests. `bun run behaviour:doc` writes its Gherkin to `behaviour/features/`.

## Merge requests and releasing

As in every module: one change per branch, the PR shape with `## Release note` / `Kind:`, a version bump with
`notes/<version>.md` for anything a person sees; merging the bump is the release (`.github/workflows/release.yml`).
