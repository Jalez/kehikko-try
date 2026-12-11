import { quoted } from '../server/quote.ts'

/**
 * The environment a try's lines run in, beyond the scratch (Jalez/kehikko#773, part 3). Pure.
 *
 * - **Version managers.** A repository that pins its tools (`mise.toml`, `.mise.toml`, `.tool-versions`) has each line
 *   run through the manager the person has (mise, else asdf for `.tool-versions`), so a recipe never hard-codes this
 *   computer's Node or Bun. Their installs are the person's, like the package cache: the manager's data folder is the
 *   person's own even on scratch; the repository's config is trusted for this checkout only.
 * - **Shared build caches.** A recipe's `cache` variables point at a folder per repository and variable in Try it's own
 *   store, shared by every try of that repository, so a second try does not rebuild the first's work.
 */

export const TOOL_FILES = ['mise.toml', '.mise.toml', '.tool-versions'] as const

export interface Managers {
  /** The `mise` program, when the person has it. */
  mise: string | null
  /** The `asdf` program, when the person has it. */
  asdf: string | null
}

export interface ToolEnv {
  /** Which manager runs the lines, or null: none pinned, or none installed. */
  manager: 'mise' | 'asdf' | null
  /** A line as it is run: through the manager. */
  wrap(line: string): string
  /** What the manager needs beside the scratch: its own data folder (the person's), trust for this checkout, its shims. */
  env: Record<string, string>
  /** What a person is told, when a manager runs the lines or the repository pins tools nobody here can provide. */
  said: string | null
}

/** How a checkout's lines run, from which tool files it has, which managers the person has, and their home. */
export function toolEnvOf(files: readonly string[], managers: Managers, root: string, home: string, env: Readonly<Record<string, string | undefined>> = {}): ToolEnv {
  const none: ToolEnv = { manager: null, wrap: (line) => line, env: {}, said: null }
  const pinned = TOOL_FILES.filter((name) => files.includes(name))
  if (pinned.length === 0) return none
  if (managers.mise) {
    const mise = managers.mise
    return {
      manager: 'mise',
      wrap: (line) => `${quoted(mise)} exec -- sh -c ${quoted(line)}`,
      env: {
        MISE_DATA_DIR: env.MISE_DATA_DIR || `${home}/.local/share/mise`,
        MISE_TRUSTED_CONFIG_PATHS: root,
        MISE_YES: '1',
      },
      said: `Lines run through mise, with the tools ${pinned.join(' and ')} pins.`,
    }
  }
  if (managers.asdf && pinned.includes('.tool-versions')) {
    const data = env.ASDF_DATA_DIR || `${home}/.asdf`
    const bin = managers.asdf.replace(/\/[^/]+$/, '')
    return {
      manager: 'asdf',
      wrap: (line) => `PATH=${quoted(`${data}/shims:${bin}`)}:"$PATH" sh -c ${quoted(line)}`,
      env: { ASDF_DATA_DIR: data },
      said: 'Lines run with asdf’s shims, with the tools .tool-versions pins.',
    }
  }
  return { ...none, said: `The repository pins its tools (${pinned.join(', ')}), and neither mise nor asdf is installed here: lines run with the tools on your PATH.` }
}

/** Where a build cache variable points for a repository: `<store>/cache/<repo>/<variable, lower case>`. */
export function cacheEnvOf(variables: readonly string[], store: string, repo: string): Record<string, string> {
  return Object.fromEntries(variables.map((name) => [name, `${store}/cache/${repo}/${name.toLowerCase()}`]))
}
