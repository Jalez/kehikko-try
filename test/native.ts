/*
 * Before the test DOM takes them over (`setup.ts`): the runtime's own fetch and what it speaks in, for a scenario whose
 * module server asks a stand-in host, as it does outside a page. The DOM's versions keep a page's rules.
 */
export const NATIVE = {
  fetch: globalThis.fetch,
  AbortController: globalThis.AbortController,
  AbortSignal: globalThis.AbortSignal,
  Response: globalThis.Response,
  Request: globalThis.Request,
  Headers: globalThis.Headers,
}
;(globalThis as Record<string, unknown>).__kehikotNative = NATIVE
