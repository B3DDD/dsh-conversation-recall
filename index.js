/**
 * dsh-conversation-recall — Host entry.
 *
 * Registers the local index API and starts a low-priority background refresh.
 * The Client half (client.js) owns every visible surface.
 */

import { RecallManager } from './lib/recall-manager.js'
import { API_PREFIX, createRecallApi } from './lib/http.js'
import { IntentExpander } from './lib/intent.js'

export const name = 'conversation-recall'
export const inject = ['sessionQuery', 'sessionPersistence', 'workspaceRegistry']

/**
 * @param {any} ctx
 */
export function apply(ctx) {
  const manager = new RecallManager({
    sessionQuery: ctx.sessionQuery,
    sessionPersistence: ctx.sessionPersistence,
    workspaceRegistry: ctx.workspaceRegistry,
  })
  const intentExpander = new IntentExpander({
    getLlm: () => ctx.get('llm'),
    getDefaultModel: () => ctx.get('agentDefaultModel'),
  })
  const handler = createRecallApi({ manager, workspaceRegistry: ctx.workspaceRegistry, intentExpander })

  // webServer is optional outside Web compositions. The inner context keeps
  // this plugin usable in profiles that only compose other Host services.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler }),
      'conversation-recall: same-origin JSON API',
    )
  })

  let stopped = false
  const timer = setTimeout(() => {
    if (!stopped) manager.ensureStarted()
  }, 1200)
  if (typeof timer.unref === 'function') timer.unref()
  ctx.effect(() => () => {
    stopped = true
    clearTimeout(timer)
  }, 'conversation-recall: startup timer')

}
