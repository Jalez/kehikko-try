import { CHECKLIST_HOLDER, checklistForRef, providerOf, type ChecklistAnswerParams } from 'kehikot-module-protocol'
import { askHost, fetchService } from 'kehikot-module-protocol/serve'

import type { ChecklistSaid } from '../engine/checklist.ts'
import { ID } from '../manifest.ts'

/**
 * The person's standing checklist, from whichever module provides `checklist.holder` (protocol 2.190.0 `forRef`):
 * read, and answered. Never by name, and nothing of it is kept here. Both calls carry this server's proof of which
 * module asks; that a person pressed is `doors.ts`'s to hold: it reaches `answerLine` only with the page's ticket.
 */

export interface ChecklistWire {
  ask: typeof askHost
  fetch: typeof fetchService
}
export const WIRE: ChecklistWire = { ask: askHost, fetch: fetchService }

export const NO_HOLDER = 'No module here keeps your checklists. Add one from Kehikot’s list of modules, and yours shows here.'

type Where = { project: string; kehikko: string | null }
type Got = { ok: true; said: ChecklistSaid } | { ok: false; why: string }

async function ask(where: Where, wire: ChecklistWire, call: (routes: { read: string; answer: string }) => { path: string; init: RequestInit }): Promise<Got> {
  const found = await wire.ask('services.find', { service: CHECKLIST_HOLDER, ...(where.kehikko ? { kehikko: where.kehikko } : {}) }, { module: ID, project: where.project })
  /* Not asked is not "none": only a host that answered can say that nothing keeps checklists. */
  if (!found.ok) return { ok: false, why: found.why }
  const provider = providerOf(CHECKLIST_HOLDER, found.data.providers)
  if (!provider) return { ok: true, said: { source: null, standing: null, why: NO_HOLDER } }
  const { module, name, descriptor } = provider
  if (!descriptor.forRef) return { ok: true, said: { source: module, standing: null, why: `${name} cannot show its checklist here yet. Update it.` } }
  const { path, init } = call(descriptor.forRef)
  const asked = await wire.fetch(module, path, init, { from: ID, callTimeoutMs: 10_000 })
  if (!asked.ok) return { ok: false, why: asked.why }
  const body: unknown = await asked.response.json().catch(() => null)
  if (!asked.response.ok) {
    const error = (body as { error?: unknown } | null)?.error
    return { ok: false, why: typeof error === 'string' && error ? error : `${name} answered ${asked.response.status}.` }
  }
  const read = checklistForRef.safeParse(body)
  return read.success ? { ok: true, said: { source: module, standing: read.data.standing, why: read.data.why } } : { ok: false, why: `${name} answered something that is not a checklist.` }
}

export const readChecklist = (where: Where, ref: string, type: 'pr' | 'mr', wire: ChecklistWire = WIRE): Promise<Got> =>
  ask(where, wire, ({ read }) => ({ path: `${read}?${new URLSearchParams({ project: where.project, ref, type })}`, init: { method: 'GET' } }))

export const answerLine = (where: Where, answer: Omit<ChecklistAnswerParams, 'project'>, wire: ChecklistWire = WIRE): Promise<Got> =>
  ask(where, wire, (routes) => ({
    path: routes.answer,
    init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: where.project, ...answer }) },
  }))
