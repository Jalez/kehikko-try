import { useMemo } from 'react'

import { useHost, type Host as ProtocolHost } from 'kehikot-module-protocol/client/react'
import type { HostEvents } from 'kehikot-module-protocol/client'

import type { ContentChange } from 'kehikot-module-protocol'

import { ID } from '../../manifest.ts'

/**
 * What the screen needs from the host, as a plain object so a screen renders in a test without one: where the page
 * stands, the picks, the space, the kehikko's key, when the tracker reading moved, and the host's acts Try it uses.
 */
export interface Host extends Partial<Pick<ProtocolHost, 'drawsHeader' | 'headerPressed'>>,
    Pick<ProtocolHost, 'where' | 'projectPath' | 'theme' | 'header' | 'request' | 'openAddress' | 'locate'> {
  selection: readonly string[]
  /** The space the canvas stands in, by its path of ids; `[]` at Root. */
  space: string[]
  /** The kehikko's key: a try is kept per kehikko. Null on a host that sends none. */
  kehikko: string | null
  /** When the host's tracker reading last moved: the picked changes are read again then. */
  trackerAt: string | null
  /** Whose material last changed, and when (`context.content`): the checklist is read again when its keeper's moved. */
  content: readonly ContentChange[]
  /** The branch the space works on (protocol 2.166.0, `context.space.branch`); null for none and from an older host. */
  spaceBranch: string | null
  /** The space's name, for a person; '' at Root. */
  spaceName: string
  /** Whether the host has this page on screen (protocol 2.45.0, `kehikot.visible`); true from a host that never says. */
  visible: boolean
}

export function useKehikot(events: HostEvents = {}): Host {
  const host = useHost(ID, events)
  const path = host.context?.space?.path
  const spaceKey = path ? path.map((step) => step.id).join('/') : ''
  const space = useMemo(() => (spaceKey ? spaceKey.split('/') : []), [spaceKey])
  const trackerAt = host.context?.tracker?.at ?? null
  /* By value: a context that says the same again hands back the same list. */
  const contentKey = JSON.stringify(host.context?.content ?? [])
  const content = useMemo(() => JSON.parse(contentKey) as ContentChange[], [contentKey])
  const kehikko = host.kehikko?.key ?? null
  const spaceBranch = host.context?.space?.branch ?? null
  const spaceName = path?.at(-1)?.name ?? ''
  const { where, projectPath, theme, header, request, openAddress, locate, selection } = host
  const visible = host.visible !== false
  return useMemo(
    () => ({ where, projectPath, theme, header, request, openAddress, locate, selection, space, kehikko, trackerAt, content, spaceBranch, spaceName, visible }),
    [where, projectPath, theme, header, request, openAddress, locate, selection, space, kehikko, trackerAt, content, spaceBranch, spaceName, visible],
  )
}
