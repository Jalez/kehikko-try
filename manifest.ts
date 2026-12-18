import { MANIFEST_KIND, PROTOCOL, manifestSchema, type Manifest } from 'kehikot-module-protocol'

import pkg from './package.json'

/*
 * Who this module is. The id never changes: a host files the module and its door under it.
 */
export const ID = 'kehikot.try'
/** The module's version: package.json's, the one place it is written. A release is tagged with it. */
export const VERSION: string = pkg.version

/** Where this module would like to answer while you run it yourself; a host that installs it hands it `$PORT`. */
export const PREFERRED_PORT = 8180

/** What this module says about itself, parsed when imported: a manifest no host would accept fails in a test. */
export const DECLARED: Manifest = manifestSchema.parse({
  kind: MANIFEST_KIND,
  protocol: PROTOCOL,
  id: ID,
  name: 'Try it',
  icon: 'lucide:flask-conical',
  version: VERSION,
  /* Try it keeps nothing under `.kehikot/try/` but the recipe a person accepted, which is the app's own file. */
  dataVersion: 1,
  summary: 'See the app as the picked pull or merge request has it, or as this space\'s worktree has it when none is picked: scratch data, a port from the Queue, its views in the module that shows pages.',
  tags: ['review', 'code'],
  guidance:
    'This canvas has Try it on it: the person presses Try to see the app as the picked pull or merge request has it. '
    + 'With none picked, it runs the space\'s own worktree in place when the person shows it (the project folder at Root). '
    + 'Read what is being tried with `read_try` (its state, its views and their addresses, and a draft recipe when the branch has none). '
    + 'You never start, stop or refresh a try: those are the person\'s presses. When `read_try` offers a draft recipe, you may test its lines '
    + 'in your own shell and propose a better one with `propose_recipe` (the person takes it with one press), or commit it as '
    + '`.kehikot/try/recipe.json` in a pull request of its own. When Try it tells you a try failed, read `read_try`, fix the recipe or '
    + 'the environment where you can, and tell the person when Try can be pressed again; never press Try for them.',
  entry: '/app',
  modes: [{ id: 'try', label: 'Try it', scope: 'project', scopeSays: 'the pull or merge request picked on this kehikko, else the space\'s own worktree' }],
  mcp: {
    url: '/mcp',
    transport: 'http',
    about: 'What Try it runs in a project, its views and a draft recipe (read_try); a recipe you propose for the person to take with one press (propose_recipe). The person starts and stops a try.',
  },
  extensions: { emits: [], consumes: [] },
  partless: 'Try it follows the pull or merge request picked on the kehikko, whatever part of the epic it is in.',
  /*
   * selection: what to try is the change picked on the kehikko. tracker: the change is read again when the host's
   * reading moves, to say "New commits" (never to restart). content: the person's checklist beside the change is read
   * again when the module that keeps it says its data moved.
   */
  reacts: ['selection', 'tracker', 'content'],
  declares: {
    protocol: `>=${PROTOCOL} <${PROTOCOL + 1}`,
    /*
     * Only what is called:
     * - trackers:read — `tracker.get` for the picked refs (and the space's changes, to offer when nothing is picked), and
     *   `tracker.image` for a picture in the change's own text, on the person's press.
     * - address:open — `address.open` for a view of the running app, a deployed preview or the CI run that took
     *   pictures, on the person's press: whichever module shows pages opens it. Try it never names one.
     * - services:read — `services.find` from the server: `work.queue`, the queue's lease and install lines; and
     *   `checklist.holder`, the module that keeps the person's checklists, whose standing list for the change shown is
     *   drawn here and takes the person's answers. Try it keeps nothing of it and never names the module.
     * - agents:message — `messages.tell` to the kehikko's place from the server, once per failed try, and on the person's
     *   "Fix with agent": the failure told to the kehikko's agent (Jalez/kehikko#777). It only tells.
     * - location:set — `location.set` on the person's press of a file or hunk in About: the modules that read code
     *   (Source, Review) go to that line of the change. Try it draws no file or diff of its own.
     * - checkouts:read — `checkouts.list` from the server, when no change is picked: which worktree Kehikot made for
     *   the space, so the app runs there in place. Read only; Try it never removes one.
     */
    uses: ['trackers:read', 'address:open', 'services:read', 'agents:message', 'location:set', 'checkouts:read'],
    storage: true,
    prompt: false,
  },
  health: '/healthz',
})
