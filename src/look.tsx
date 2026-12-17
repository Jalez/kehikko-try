import { useState } from 'react'

import { trackerImageResult, type TrackerImageRefusal } from 'kehikot-module-protocol'

import { picturesSaid, type Evidence } from '../engine/evidence.ts'
import { ShotsRow } from '@/shots'
import { Press, Row, Thumbs } from '@/thumbs'
import type { Host } from '@/wire/use-kehikot'

const REFUSED: Record<TrackerImageRefusal, string> = {
  host: 'the tracker does not keep it.',
  type: 'it is not a picture that can be shown.',
  size: 'it is too large to show.',
  unreadable: 'the tracker would not give it.',
}

/**
 * What there is to look at before a try: the change's own pictures, a deployed preview, and CI's pictures. Nothing is
 * fetched or opened before a press. An address goes to the host (`address.open`), never into the page as a link.
 */
export function LookPanel({ evidence, changeRef, title, host }: { evidence: Evidence; changeRef: string; title: string; host: Host }) {
  const [said, setSaid] = useState<string | null>(null)
  const open = async (url: string, slot: string, what: string) => {
    const answer = await host.openAddress(url, { title: `${what} · ${title}`.slice(0, 120), slot }).catch(() => ({ outcome: 'declined' as const, why: '' }))
    setSaid(answer?.outcome === 'declined' ? answer.why || 'Kehikot did not open it.' : null)
  }
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded border p-2" aria-label="Look first" data-look>
      {evidence.pictures.length > 0 ? (
        <Thumbs
          said={picturesSaid(evidence)}
          pictures={evidence.pictures.map((one, at) => ({ key: one.url, name: one.alt || `Picture ${at + 1}` }))}
          refused={REFUSED}
          read={async (url) => trackerImageResult.parse(await host.request('tracker.image', { ref: changeRef, url }))}
        />
      ) : null}
      {evidence.previews.map((preview, at) => (
        <Row key={preview.url} said={preview.host} tip={preview.url}>
          <Press label="Open preview" of={preview.host} onPress={() => void open(preview.url, `preview-${at}`, 'Preview')} />
        </Row>
      ))}
      {evidence.shots.map((run, at) => (
        <ShotsRow key={run.url} run={run} changeRef={changeRef} host={host} onOpen={() => void open(run.url, `ci-${at}`, 'CI pictures')} />
      ))}
      {said ? (
        <p role="alert" className="text-xs text-destructive break-words">
          {said}
        </p>
      ) : null}
    </section>
  )
}
