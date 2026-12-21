/**
 * Same-origin JSON API for the local recall manager. Authentication is owned
 * by DSH's Web server: this handler never sets `auth: 'anonymous'`.
 */

import { mergeIntentSearch, normalizeIntentHistory } from './intent.js'
import { searchConversations } from './search.js'

export const API_PREFIX = '/conversation-recall/api'
const MAX_BODY_BYTES = 4096
const MAX_INTENT_BODY_BYTES = 24_096

class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

function sendJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': String(Buffer.byteLength(text)),
    ...extraHeaders,
  })
  res.end(text)
}

function sendError(res, status, code, message, extraHeaders) {
  sendJson(res, status, { ok: false, error: { code, message } }, extraHeaders)
}

function readJson(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > maxBytes) {
        fail(new HttpError(413, 'PAYLOAD_TOO_LARGE', '请求内容过大'))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(text)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, 'INVALID_REQUEST', '请求 JSON 必须是对象'))
          return
        }
        resolve(parsed)
      } catch {
        reject(new HttpError(400, 'INVALID_REQUEST', '请求 JSON 无法解析'))
      }
    })
    req.on('error', () => fail(new HttpError(400, 'INVALID_REQUEST', '请求读取失败')))
  })
}

function methodNotAllowed(res, allowed) {
  sendError(res, 405, 'METHOD_NOT_ALLOWED', '不支持该请求方法', { allow: allowed.join(', ') })
}

function parseScope(value) {
  if (value === null || value === undefined || value === '') return 'all'
  if (value === 'all' || value === 'active' || value === 'archived') return value
  throw new HttpError(400, 'INVALID_REQUEST', 'scope 只能是 all、active 或 archived')
}

function parseBodyScope(value) {
  if (value === null || value === undefined) return 'all'
  if (typeof value !== 'string') throw new HttpError(400, 'INVALID_REQUEST', 'scope 只能是字符串 all、active 或 archived')
  return parseScope(value)
}

function parseLimit(value) {
  if (value === null || value === undefined || value === '') return undefined
  let limit
  if (typeof value === 'number') limit = value
  else if (typeof value === 'string' && /^\d+$/.test(value)) limit = Number(value)
  else throw new HttpError(400, 'INVALID_REQUEST', 'limit 必须是 1–50 的整数')
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new HttpError(400, 'INVALID_REQUEST', 'limit 必须是 1–50 的整数')
  }
  return limit
}

const EMPTY_COUNTS = Object.freeze({ all: 0, active: 0, archived: 0 })
const INTENT_ERROR_CODES = new Set(['INTENT_TIMEOUT', 'INTENT_UNAVAILABLE', 'INTENT_BAD_RESPONSE', 'INTENT_BAD_QUERY', 'INTENT_ABORTED', 'INTENT_FAILED'])

function safeIntentErrorCode(error) {
  return typeof error?.code === 'string' && INTENT_ERROR_CODES.has(error.code) ? error.code : 'INTENT_FAILED'
}

function friendlyIntentMessage(error) {
  switch (error?.code) {
    case 'INTENT_TIMEOUT': return '模型响应超时，已显示按原词匹配的结果。'
    case 'INTENT_UNAVAILABLE': return '当前没有可用的 DSH 模型，已显示按原词匹配的结果。'
    case 'INTENT_BAD_RESPONSE': return '模型没有给出可用的关键词，已显示按原词匹配的结果。'
    case 'INTENT_BAD_QUERY': return '意图增强需要一个非空搜索词。'
    default: return '意图增强暂时不可用，已显示按原词匹配的结果。'
  }
}

/**
 * Build the Node HTTP handler. The handler is intentionally stateless apart
 * from the shared `manager`; the route registration owns its lifetime.
 * @param {{manager: any, workspaceRegistry: any}} deps
 */
export function createRecallApi(deps) {
  const { manager, workspaceRegistry, intentExpander } = deps

  return async function handler(req, res) {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const pathname = url.pathname.replace(/\/+$/, '')
      const method = String(req.method ?? 'GET').toUpperCase()

      if (pathname === `${API_PREFIX}/status`) {
        if (method !== 'GET') return methodNotAllowed(res, ['GET'])
        manager.ensureStarted()
        return sendJson(res, 200, { ok: true, ...manager.getStatus() })
      }

      if (pathname === `${API_PREFIX}/search`) {
        if (method !== 'GET') return methodNotAllowed(res, ['GET'])
        const scope = parseScope(url.searchParams.get('scope'))
        const limit = parseLimit(url.searchParams.get('limit'))
        const query = url.searchParams.get('q') ?? ''
        if (query.trim() === '') {
          manager.ensureStarted()
          return sendJson(res, 200, {
            indexing: false,
            phase: manager.getStatus().phase,
            query: '',
            normalizedQuery: '',
            scope,
            limit: limit ?? 30,
            truncated: false,
            tookMs: 0,
            counts: { ...EMPTY_COUNTS },
            results: [],
          })
        }
        const result = await manager.search(query, { ...(limit === undefined ? {} : { limit }), scope })
        if (result.error) return sendJson(res, 503, result)
        return sendJson(res, result.indexing ? 202 : 200, result)
      }

      if (pathname === `${API_PREFIX}/intent-search`) {
        if (method !== 'POST') return methodNotAllowed(res, ['POST'])
        const body = await readJson(req, MAX_INTENT_BODY_BYTES)
        const query = typeof body.q === 'string' ? body.q.trim() : ''
        const scope = parseBodyScope(body.scope)
        const limit = parseLimit(body.limit)
        if (query === '') throw new HttpError(400, 'INVALID_REQUEST', 'q 必须是非空字符串')
        if (Array.from(query).length > 200) throw new HttpError(400, 'INVALID_REQUEST', 'q 长度必须不超过 200 个字符')
        const effectiveLimit = limit ?? 30
        const history = normalizeIntentHistory(body.history)
        const corpus = typeof manager.getCorpusForSearch === 'function' ? manager.getCorpusForSearch() : null
        if (corpus === null) {
          const pending = await manager.search(query, { scope, limit: effectiveLimit })
          return sendJson(res, pending.indexing ? 202 : pending.error ? 503 : 200, pending)
        }
        const lexicalFallback = () => {
          const result = searchConversations(corpus, query, { scope, limit: effectiveLimit })
          return {
            indexing: false,
            phase: 'ready',
            ...result,
            results: result.results.map(item => ({ ...item, via: ['lexical'], intentKeywords: [] })),
          }
        }
        if (!intentExpander || typeof intentExpander.expand !== 'function') {
          const fallback = lexicalFallback()
          return sendJson(res, 200, {
            ...fallback,
            intent: { enabled: true, status: 'error', code: 'INTENT_UNAVAILABLE', message: friendlyIntentMessage({ code: 'INTENT_UNAVAILABLE' }) },
          })
        }
        let expansion
        const clientAbort = new AbortController()
        const abortOnClose = () => { if (!res.writableEnded) clientAbort.abort() }
        if (typeof res.once === 'function') res.once('close', abortOnClose)
        try {
          expansion = await intentExpander.expand({ query, scope, history, signal: clientAbort.signal })
        } catch (error) {
          if (clientAbort.signal.aborted) return
          const fallback = lexicalFallback()
          return sendJson(res, 200, {
            ...fallback,
            intent: {
              enabled: true,
              status: 'error',
              code: safeIntentErrorCode(error),
              message: friendlyIntentMessage(error),
            },
          })
        } finally {
          if (typeof res.removeListener === 'function') res.removeListener('close', abortOnClose)
        }
        if (clientAbort.signal.aborted) return
        return sendJson(res, 200, mergeIntentSearch(corpus, query, { scope, limit: effectiveLimit }, expansion))
      }

      if (pathname === `${API_PREFIX}/refresh`) {
        if (method !== 'POST') return methodNotAllowed(res, ['POST'])
        const body = await readJson(req)
        manager.ensureStarted()
        manager.kickRefresh({ force: body.force === true, maxAgeMs: 0 })
        return sendJson(res, 202, { ok: true, accepted: true, ...manager.getStatus() })
      }

      if (pathname === `${API_PREFIX}/unarchive`) {
        if (method !== 'POST') return methodNotAllowed(res, ['POST'])
        const body = await readJson(req)
        const sessionId = body.sessionId
        if (typeof sessionId !== 'string' || sessionId.length < 1 || sessionId.length > 200) {
          throw new HttpError(400, 'INVALID_REQUEST', 'sessionId 必须是非空字符串')
        }
        await workspaceRegistry.unarchiveSession(sessionId)
        return sendJson(res, 200, { ok: true, sessionId, archived: false })
      }

      return sendError(res, 404, 'NOT_FOUND', '接口不存在')
    } catch (error) {
      if (error instanceof HttpError) {
        return sendError(res, error.status, error.code, error.message)
      }
      if (error && typeof error.code === 'string' && error.code.startsWith('workspace/')) {
        return sendError(res, 409, 'UNARCHIVE_FAILED', '无法恢复该对话，请稍后重试')
      }
      return sendError(res, 500, 'INTERNAL_ERROR', '操作失败，请稍后重试')
    }
  }
}

export const __test__ = { readJson, sendJson, HttpError }
