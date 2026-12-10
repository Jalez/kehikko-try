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
  summary: 'See the app as the picked pull or merge request has it: its own worktree, scratch data, a port from the Queue, its views in the module that shows pages.',
  tags: ['review', 'code'],
  guidance:
    'This canvas has Try it on it: the person presses Try to see the app as the picked pull or merge request has it. '
    + 'Read what is being tried with `read_try` (its state, its views and their addresses, and a draft recipe when the branch has none). '
    + 'You never start, stop or refresh a try: those are the person\'s presses. When `read_try` offers a draft recipe, you may commit it as '
    + '`.kehikot/try/recipe.json` in a pull request of its own.',
  entry: '/app',
  modes: [{ id: 'try', label: 'Try it', scope: 'project', scopeSays: 'the pull or merge request picked on this kehikko' }],
  mcp: {
    url: '/mcp',
    transport: 'http',
    about: 'What Try it is running in a project: the change tried, its state, its views, and a draft recipe when the branch has none. Read-only: the person starts and stops a try.',
  },
  extensions: { emits: [], consumes: [] },
  partless: 'Try it follows the pull or merge request picked on the kehikko, whatever part of the epic it is in.',
  /*
   * selection: what to try is the change picked on the kehikko. tracker: the change is read again when the host's
   * reading moves, to say "New commits" (never to restart).
   */
  reacts: ['selection', 'tracker'],
  declares: {
    protocol: `>=${PROTOCOL} <${PROTOCOL + 1}`,
    /*
     * Only what is called:
     * - trackers:read — `tracker.get` for the picked refs (and the space's changes, to offer when nothing is picked).
     * - address:open — `address.open` for a view of the running app, on the person's press: whichever module
     *   shows pages opens it. Try it never names one.
     * - services:read — `services.find` → `work.queue` from the server: the queue's lease and install lines.
     */
    uses: ['trackers:read', 'address:open', 'services:read'],
    storage: true,
    prompt: false,
  },
  health: '/healthz',
})
