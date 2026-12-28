/**
 * Incremental, local index manager for all top-level DSH conversations.
 *
 * Session logs remain the source of truth. This manager keeps only a
 * disposable in-memory index and an optional best-effort JSON cache under
 * DSH_HOME/storages/conversation-recall/.
 */

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { extractSession } from './extract.js'
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  SEARCH_VERSION,
  prepareDocument,
  searchConversations,
} from './search.js'

// v2: cache documents now contain only append-origin human user messages and
// assistant messages. Earlier indices included injected user-role context.
export const CACHE_VERSION = 2
export const DEFAULT_CONCURRENCY = 3

/**
 * Resolve the default local cache file. This is derived data, not a session
 * store; deleting the conversation-recall directory loses nothing original.
 * @param {Record<string, string | undefined>} [env]
 */
export function defaultCacheFile(env = process.env) {
  const home = env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'storages', 'conversation-recall', 'index.v1.json')
}

function publicError(code, message) {
  return { code, message }
}

function fallbackWorkspace(cwd) {
  const value = String(cwd ?? '').replace(/[\\/]+$/, '')
  if (value === '') return '未归属工作区'
  const parts = value.split(/[\\/]/)
  return parts.at(-1) || '未归属工作区'
}

function normalizePath(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
}

/**
 * Main directory of a registered workspace.
 *
 * DSH 0.3 exposed `Workspace.path`. DSH 0.4 stores directories in an
 * environment owned by the workspace: read the default environment's main
 * directory through `workspaceRegistry.environments.mainDirectory(id)`.
 * Keep the old field as a fallback so the plugin also runs on 0.3.
 * @param {any} registry
 * @param {any} workspace
 * @returns {string}
 */
export function workspaceMainDirectory(registry, workspace) {
  if (!workspace || typeof workspace !== 'object') return ''
  if (typeof workspace.path === 'string' && workspace.path !== '') return workspace.path
  const environments = registry && registry.environments
  if (environments && typeof environments.mainDirectory === 'function' && workspace.defaultEnvironmentId !== undefined) {
    try {
      const directory = environments.mainDirectory(workspace.defaultEnvironmentId)
      if (typeof directory === 'string') return directory
    } catch {
      // A workspace whose environment disappeared is still a valid label for
      // the sessions it accounts; only its directory-based matching is lost.
    }
  }
  return ''
}

/**
 * DSH sessionQuery observations implement the explicit resource management
 * protocol (`[Symbol.dispose]`), not a `.dispose()` method. Missing this
 * releases no lease and leaves every cold observation pinned in its LRU.
 * The legacy fallback only serves our own simple test doubles.
 * @param {any} observation
 */
export function disposeObservation(observation) {
  if (observation === null || observation === undefined) return
  const explicit = typeof Symbol.dispose === 'symbol' ? Symbol.dispose : undefined
  if (explicit !== undefined && typeof observation[explicit] === 'function') {
    observation[explicit]()
    return
  }
  if (typeof observation.dispose === 'function') observation.dispose()
}

function validateCachedSession(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || raw.id === '') throw new Error('bad session id')
  if (typeof raw.title !== 'string') throw new Error('bad session title')
  if (!Array.isArray(raw.messages)) throw new Error('bad message list')
  const messages = raw.messages.map((message) => {
    if (!message || typeof message !== 'object') throw new Error('bad message')
    if (message.role !== 'user' && message.role !== 'assistant') throw new Error('bad message role')
    if (typeof message.text !== 'string') throw new Error('bad message text')
    return {
      role: message.role,
      seq: Number.isFinite(Number(message.seq)) ? Number(message.seq) : 0,
      time: Number.isFinite(Number(message.time)) ? Number(message.time) : 0,
      text: message.text,
    }
  })
  return {
    id: raw.id,
    title: raw.title || '未命名对话',
    cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
    messages,
    revision: typeof raw.revision === 'string' ? raw.revision : '',
    sourceEventCount: Number.isFinite(Number(raw.sourceEventCount)) ? Number(raw.sourceEventCount) : 0,
  }
}

export class RecallManager {
  /**
   * @param {{
   *   sessionQuery: {listSessions: Function, observeSession: Function},
   *   sessionPersistence?: {list: Function},
   *   workspaceRegistry: {list: Function, archivedSessionIds: readonly string[]},
   * }} deps
   * @param {{cacheFile?: string, concurrency?: number, freshTtlMs?: number, now?: () => number, cacheEnabled?: boolean}} [options]
   */
  constructor(deps, options = {}) {
    this.sessionQuery = deps.sessionQuery
    this.sessionPersistence = deps.sessionPersistence
    this.workspaceRegistry = deps.workspaceRegistry
    this.cacheFile = options.cacheFile ?? defaultCacheFile()
    this.cacheEnabled = options.cacheEnabled !== false
    this.concurrency = Math.max(1, Math.min(8, Math.trunc(options.concurrency ?? DEFAULT_CONCURRENCY)))
    this.freshTtlMs = Math.max(0, Number.isFinite(options.freshTtlMs) ? options.freshTtlMs : 10_000)
    this.now = options.now ?? (() => Date.now())
    /** @type {Map<string, any>} */
    this.docs = new Map()
    this.state = {
      phase: 'idle',
      done: 0,
      total: 0,
      skipped: 0,
      lastUpdated: null,
      generation: 0,
      lastAttempt: 0,
      lastError: null,
    }
    this.cacheLoaded = false
    this.cacheWriteFailed = false
    /** @type {Promise<void> | null} */
    this.bootPromise = null
    /** @type {Promise<void> | null} */
    this.refreshPromise = null
    this.pendingForce = false
    this.started = false
  }

  /** Start cache loading and (when needed) a first background refresh. Never throws. */
  ensureStarted() {
    if (this.started) {
      if (this.bootPromise === null) this.kickRefresh()
      return
    }
    this.started = true
    if (this.docs.size === 0 && this.state.phase === 'idle') this.state.phase = 'loading'
    this.bootPromise = (async () => {
      try {
        await this.loadCache()
      } catch {
        // loadCache is defensive already; a read failure must never stop live indexing.
      }
      this.bootPromise = null
      this.kickRefresh({ maxAgeMs: 0 })
    })()
  }

  /**
   * Schedule a refresh unless one is running or the last attempt is fresh.
   * @param {{force?: boolean, maxAgeMs?: number}} [options]
   */
  kickRefresh(options = {}) {
    const force = options.force === true
    const maxAgeMs = options.maxAgeMs ?? this.freshTtlMs
    if (this.refreshPromise !== null) {
      if (force) this.pendingForce = true
      return this.refreshPromise
    }
    if (this.bootPromise !== null) return null
    if (!force && this.state.lastAttempt > 0 && this.now() - this.state.lastAttempt < maxAgeMs) return null

    this.state.phase = this.docs.size > 0 ? 'refreshing' : 'loading'
    this.state.done = 0
    this.refreshPromise = this.doRefresh(force)
      .catch(() => {
        this.state.lastAttempt = this.now()
        this.state.lastError = publicError('INDEX_FAILED', '无法读取对话历史，请稍后重试')
        this.state.phase = this.docs.size > 0 ? 'ready' : 'error'
      })
      .finally(() => {
        this.refreshPromise = null
        if (this.pendingForce) {
          this.pendingForce = false
          this.kickRefresh({ force: true, maxAgeMs: 0 })
        }
      })
    return this.refreshPromise
  }

  async loadCache() {
    if (!this.cacheEnabled) return false
    let parsed
    try {
      parsed = JSON.parse(await readFile(this.cacheFile, 'utf8'))
    } catch {
      return false
    }
    try {
      if (!parsed || parsed.version !== CACHE_VERSION || parsed.searchVersion !== SEARCH_VERSION) return false
      if (!Array.isArray(parsed.sessions)) return false
      const loaded = new Map()
      for (const raw of parsed.sessions) {
        const doc = validateCachedSession(raw)
        loaded.set(doc.id, prepareDocument(doc))
      }
      if (loaded.size === 0) return false
      this.docs = loaded
      this.cacheLoaded = true
      this.state.phase = 'ready'
      this.state.total = loaded.size
      this.state.done = loaded.size
      this.state.lastUpdated = Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : this.now()
      this.state.generation += 1
      this.state.lastAttempt = 0
      this.state.lastError = null
      return true
    } catch {
      return false
    }
  }

  async saveCache() {
    if (!this.cacheEnabled) return
    const sessions = [...this.docs.values()].map(doc => ({
      id: doc.id,
      title: doc.title,
      cwd: doc.cwd,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      messages: doc.messages,
      revision: doc.revision,
      sourceEventCount: doc.sourceEventCount,
    }))
    const payload = JSON.stringify({
      version: CACHE_VERSION,
      searchVersion: SEARCH_VERSION,
      updatedAt: this.state.lastUpdated ?? this.now(),
      sessions,
    })
    const directory = path.dirname(this.cacheFile)
    const temporary = `${this.cacheFile}.${process.pid}.${this.now()}.tmp`
    try {
      await mkdir(directory, { recursive: true })
      await writeFile(temporary, payload, 'utf8')
      await rename(temporary, this.cacheFile)
      this.cacheWriteFailed = false
    } catch {
      this.cacheWriteFailed = true
      try { await unlink(temporary) } catch { /* best-effort cleanup only */ }
    }
  }

  async doRefresh(force) {
    this.state.phase = this.docs.size > 0 ? 'refreshing' : 'loading'
    this.state.done = 0
    this.state.skipped = 0
    this.state.lastError = null

    const records = (await this.sessionQuery.listSessions()).filter(record =>
      record?.header && typeof record.header.id === 'string'
      && record.header.origin !== 'subagent'
      && record.formatStatus !== 'migration-required')
    this.state.total = records.length

    const snapshots = new Map()
    if (this.sessionPersistence && typeof this.sessionPersistence.list === 'function') {
      try {
        for (const snapshot of await this.sessionPersistence.list()) {
          if (snapshot?.header?.id !== undefined) snapshots.set(String(snapshot.header.id), snapshot)
        }
      } catch {
        // Persistence revisions are only an optimization. Without them every
        // session is re-read, which is slower but still correct.
      }
    }

    const recordById = new Map(records.map(record => [String(record.header.id), record]))
    const next = new Map(force ? [] : this.docs)
    let changed = false
    for (const id of [...next.keys()]) {
      if (!recordById.has(id)) {
        next.delete(id)
        changed = true
      }
    }

    let cursor = 0
    let failed = 0
    const worker = async () => {
      while (true) {
        const index = cursor
        cursor += 1
        if (index >= records.length) return
        const record = records[index]
        const id = String(record.header.id)
        const cached = this.docs.get(id)
        try {
          const snapshot = snapshots.get(id)
          const unchanged = !force && cached !== undefined && snapshot !== undefined && record.live !== true
            && cached.revision !== ''
            && cached.revision === String(snapshot.revision)
            && cached.sourceEventCount === Number(snapshot.eventCount)
          if (!unchanged) {
            const observation = await this.sessionQuery.observeSession(id, { projectionMode: 'none' })
            try {
              const extracted = extractSession(observation.events)
              if (extracted.messages.length > 0 || cached !== undefined) {
                const candidate = prepareDocument({
                  id,
                  title: extracted.title || cached?.title || '未命名对话',
                  cwd: String(record.header.cwd ?? cached?.cwd ?? ''),
                  createdAt: Number(record.header.createdAt) || cached?.createdAt || 0,
                  updatedAt: Math.max(Number(extracted.updatedAt) || 0, cached?.updatedAt ?? 0),
                  messages: extracted.messages,
                  revision: observation.revision !== undefined
                    ? String(observation.revision)
                    : (snapshot?.revision !== undefined ? String(snapshot.revision) : ''),
                  sourceEventCount: Array.isArray(observation.events)
                    ? observation.events.length
                    : Number(snapshot?.eventCount) || 0,
                })
                next.set(id, candidate)
                const sameAsCached = cached !== undefined
                  && cached.title === candidate.title
                  && cached.sourceEventCount === candidate.sourceEventCount
                  && cached.updatedAt === candidate.updatedAt
                  && cached.revision === candidate.revision
                  && cached.messages.length === candidate.messages.length
                if (!sameAsCached) changed = true
              }
            } finally {
              try { disposeObservation(observation) } catch { /* lease cleanup is best effort */ }
            }
          }
        } catch {
          failed += 1
          this.state.skipped = failed
          if (cached !== undefined) next.set(id, cached)
        } finally {
          this.state.done += 1
        }
      }
    }

    const workers = []
    for (let i = 0; i < Math.min(this.concurrency, Math.max(1, records.length)); i++) workers.push(worker())
    await Promise.all(workers)

    this.docs = new Map([...next].map(([id, doc]) => [id, prepareDocument(doc)]))
    this.state.lastAttempt = this.now()
    this.state.skipped = failed
    if (changed || force) this.state.lastUpdated = this.now()
    if (changed && this.docs.size > 0) this.state.generation += 1

    if (this.docs.size === 0 && failed > 0) {
      this.state.phase = 'error'
      this.state.lastError = publicError('INDEX_FAILED', '无法读取对话历史，请稍后重试')
    } else {
      this.state.phase = 'ready'
      this.state.lastError = null
    }
    if (changed) await this.saveCache()
  }

  /**
   * Decorate stored documents with the authoritative, live archive and
   * workspace projections. Cache records do not carry either boolean.
   */
  decorateDocs(docs) {
    let archivedIds = new Set()
    let workspaces = []
    try { archivedIds = new Set((this.workspaceRegistry.archivedSessionIds ?? []).map(String)) } catch { /* registry unavailable */ }
    try { workspaces = this.workspaceRegistry.list() } catch { /* registry unavailable */ }
    const bySession = new Map()
    const byPath = new Map()
    for (const workspace of workspaces) {
      for (const id of workspace.sessionIds ?? []) bySession.set(String(id), workspace)
      const directory = workspaceMainDirectory(this.workspaceRegistry, workspace)
      if (directory) byPath.set(normalizePath(directory), workspace)
    }
    return docs.map((doc) => {
      const workspace = bySession.get(doc.id) ?? byPath.get(normalizePath(doc.cwd))
      return {
        ...doc,
        workspace: workspace?.title?.trim() || fallbackWorkspace(doc.cwd),
        archived: archivedIds.has(doc.id),
      }
    })
  }

  getStatus() {
    let archivedSessions = 0
    try {
      const archivedIds = new Set((this.workspaceRegistry.archivedSessionIds ?? []).map(String))
      for (const id of this.docs.keys()) if (archivedIds.has(id)) archivedSessions += 1
    } catch { /* best-effort display count */ }
    let messageCount = 0
    for (const doc of this.docs.values()) messageCount += doc.messages.length
    return {
      phase: this.state.phase,
      done: this.state.done,
      total: this.state.total,
      indexedSessions: this.docs.size,
      archivedSessions,
      activeSessions: this.docs.size - archivedSessions,
      messageCount,
      updatedAt: this.state.lastUpdated,
      generation: this.state.generation,
      skipped: this.state.skipped,
      cacheLoaded: this.cacheLoaded,
      cacheWriteFailed: this.cacheWriteFailed,
      error: this.state.lastError ? { ...this.state.lastError } : null,
    }
  }

  /**
   * Return the live-decorated corpus for auxiliary searches (intent merge),
   * or null while the first index is still unavailable. Schedules the normal
   * stale refresh in the background, just like search().
   */
  getCorpusForSearch() {
    this.ensureStarted()
    if (this.docs.size === 0) return null
    this.kickRefresh()
    return this.decorateDocs([...this.docs.values()])
  }

  /**
   * Search or report that the first index is still being built. Returns a
   * compact outcome for the HTTP route.
   * @param {string} query
   * @param {{scope?: string, limit?: number}} [options]
   */
  async search(query, options = {}) {
    this.ensureStarted()
    const scope = options.scope === 'active' || options.scope === 'archived' ? options.scope : 'all'
    const limit = Math.max(1, Math.min(MAX_LIMIT, Number.isFinite(options.limit) ? Math.trunc(options.limit) : DEFAULT_LIMIT))
    if (this.docs.size === 0) {
      if (this.state.phase === 'error') {
        return {
          indexing: false,
          phase: this.state.phase,
          query: String(query ?? '').trim(),
          scope,
          limit,
          tookMs: 0,
          counts: { all: 0, active: 0, archived: 0 },
          results: [],
          error: { ...(this.state.lastError ?? publicError('INDEX_FAILED', '索引暂时不可用，请重试')) },
        }
      }
      if (this.state.phase !== 'ready') return {
        indexing: true,
        phase: this.state.phase,
        query: String(query ?? '').trim(),
        scope,
        limit,
        tookMs: 0,
        counts: { all: 0, active: 0, archived: 0 },
        results: [],
      }
    }
    this.kickRefresh()
    const decorated = this.decorateDocs([...this.docs.values()])
    const result = searchConversations(decorated, query, { scope, limit })
    return { indexing: false, phase: this.state.phase, ...result }
  }
}

export default RecallManager
