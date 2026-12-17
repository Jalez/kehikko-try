import { describe, expect, test } from 'bun:test'

import { archiveSaid, picturesFirst, SHOTS_REFUSED, tooLarge } from '../engine/shots.ts'

const archive = (name: string, bytes = 1, held = false) => ({ id: name, name, bytes, held })

describe('a run’s archives', () => {
  test('those named for pictures first, each group in the order CI gave', () => {
    expect(picturesFirst([archive('build'), archive('ui-shots'), archive('logs'), archive('visual')]).map((one) => one.name)).toEqual(['ui-shots', 'visual', 'build', 'logs'])
  })

  test('its size in words before it is downloaded, and that one already here costs nothing', () => {
    const said = (bytes: number, held = false) => archiveSaid(archive('ui-shots', bytes, held))
    expect(said(3_244_609)).toBe('ui-shots · 3.2 MB')
    expect(said(26_214_400)).toBe('ui-shots · 26 MB')
    expect(said(518_183)).toBe('ui-shots · 518 kB')
    expect(said(999_999)).toBe('ui-shots · 1.0 MB')
    expect(said(12)).toBe('ui-shots · 1 kB')
    expect(said(3_244_609, true)).toBe('ui-shots · already here')
  })

  test('one larger than Kehikot opens is not offered, unless it is here', () => {
    expect(tooLarge(archive('a', 25 * 1024 * 1024))).toBe(false)
    expect(tooLarge(archive('a', 25 * 1024 * 1024 + 1))).toBe(true)
    expect(tooLarge(archive('a', 25 * 1024 * 1024 + 1, true))).toBe(false)
  })

  test('every refusal is a plain sentence', () => {
    for (const said of Object.values(SHOTS_REFUSED)) expect(said).toMatch(/^[A-Z][^\n]+\.$/)
  })
})
