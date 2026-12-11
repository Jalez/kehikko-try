import { describe, expect, test } from 'bun:test'

import { cacheEnvOf, toolEnvOf } from '../engine/environment.ts'

describe('version managers (Jalez/kehikko#773)', () => {
  test('nothing pinned: lines run as written', () => {
    const tools = toolEnvOf([], { mise: '/opt/mise', asdf: null }, '/w', '/Users/p')
    expect(tools.manager).toBeNull()
    expect(tools.wrap('bun run dev')).toBe('bun run dev')
  })

  test('mise for a pinned repository: through mise exec, its data the person’s own, this checkout trusted', () => {
    const tools = toolEnvOf(['mise.toml'], { mise: '/opt/mise bin/mise', asdf: '/usr/bin/asdf' }, '/w/try-gh-1', '/Users/p')
    expect(tools.manager).toBe('mise')
    expect(tools.wrap('bun run dev')).toBe("'/opt/mise bin/mise' exec -- sh -c 'bun run dev'")
    expect(tools.env).toEqual({ MISE_DATA_DIR: '/Users/p/.local/share/mise', MISE_TRUSTED_CONFIG_PATHS: '/w/try-gh-1', MISE_YES: '1' })
    expect(toolEnvOf(['.tool-versions'], { mise: '/m', asdf: null }, '/w', '/Users/p', { MISE_DATA_DIR: '/data/mise' }).env.MISE_DATA_DIR).toBe('/data/mise')
  })

  test('asdf for .tool-versions when there is no mise: its shims first on PATH', () => {
    const tools = toolEnvOf(['.tool-versions'], { mise: null, asdf: '/opt/homebrew/bin/asdf' }, '/w', '/Users/p')
    expect(tools.manager).toBe('asdf')
    expect(tools.wrap('bun run dev')).toBe("PATH=/Users/p/.asdf/shims:/opt/homebrew/bin:\"$PATH\" sh -c 'bun run dev'")
    expect(tools.env).toEqual({ ASDF_DATA_DIR: '/Users/p/.asdf' })
  })

  test('pinned with no manager here: said, and run with the PATH there is', () => {
    const tools = toolEnvOf(['mise.toml'], { mise: null, asdf: null }, '/w', '/Users/p')
    expect(tools.manager).toBeNull()
    expect(tools.said).toContain('neither mise nor asdf')
  })
})

describe('shared build caches', () => {
  test('a folder per repository and variable in Try it’s store', () => {
    expect(cacheEnvOf(['TURBO_CACHE_DIR'], '/s/try', 'abc')).toEqual({ TURBO_CACHE_DIR: '/s/try/cache/abc/turbo_cache_dir' })
  })
})
