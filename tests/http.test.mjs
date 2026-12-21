import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { createRecallApi } from '../lib/http.js'
import { apply, inject } from '../index.js'

function request(method, url, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body, 'utf8')])
  req.method = method
  req.url = url
  return req
}

function response() {
  let status = 0
  let headers = {}
  const chunks = []
  return {
    writeHead(value, values) { status = value; headers = values },
    end(chunk) { if (chunk !== undefined) chunks.push(Buffer.from(chunk)) },
    get status() { return status },
    get headers() { return headers },
    get text() { return Buffer.concat(chunks).toString('utf8') },
    get json() { return JSON.parse(this.text) },
  }
}

function harness(overrides = {}) {
  const { intentExpander, corpus, ...managerOverrides } = overrides
  const calls = { ensureStarted: 0, search: [], kickRefresh: [], status: 0, unarchive: [] }
  const manager = {
    ensureStarted() { calls.ensureStarted += 1 },
    getStatus() { calls.status += 1; return { phase: 'ready', done: 2, total: 2, indexedSessions: 2, archivedSessions: 1, activeSessions: 1, generation: 1 } },
    async search(query, options) { calls.search.push({ query, options }); return { indexing: false, phase: 'ready', query, counts: { all: 1, active: 1, archived: 0 }, results: [] } },
    kickRefresh(options) { calls.kickRefresh.push(options) },
    getCorpusForSearch() { return corpus ?? null },
    ...managerOverrides,
  }
  const workspaceRegistry = {
    async unarchiveSession(id) { calls.unarchive.push(id) },
    ...overrides.workspaceRegistry,
  }
  return { manager, workspaceRegistry, calls, handler: createRecallApi({ manager, workspaceRegistry, intentExpander }) }
}

test('GET status is JSON, no-store and starts the local index', async () => {
  const h = harness()
  const res = response()
  await h.handler(request('GET', '/conversation-recall/api/status'), res)
  assert.equal(res.status, 200)
  assert.match(res.headers['content-type'], /application\/json/)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(res.json.ok, true)
  assert.equal(res.json.indexedSessions, 2)
  assert.equal(h.calls.ensureStarted, 1)
})

test('GET search validates parameters and forwards scope/limit', async () => {
  const h = harness()
  const res = response()
  await h.handler(request('GET', '/conversation-recall/api/search?q=%E5%81%9A%E9%AB%98%E8%B4%A8%E9%87%8F%E8%A7%86%E9%A2%91&scope=archived&limit=12'), res)
  assert.equal(res.status, 200)
  assert.deepEqual(h.calls.search, [{ query: '做高质量视频', options: { limit: 12, scope: 'archived' } }])

  for (const suffix of ['scope=everything', 'limit=0', 'limit=51', 'limit=abc']) {
    const bad = response()
    await h.handler(request('GET', `/conversation-recall/api/search?q=x&${suffix}`), bad)
    assert.equal(bad.status, 400, suffix)
    assert.equal(bad.json.error.code, 'INVALID_REQUEST')
  }
})

test('empty queries short-circuit with empty counts and no search call', async () => {
  const h = harness()
  const res = response()
  await h.handler(request('GET', '/conversation-recall/api/search?q=%20%20'), res)
  assert.equal(res.status, 200)
  assert.deepEqual(res.json.results, [])
  assert.deepEqual(res.json.counts, { all: 0, active: 0, archived: 0 })
  assert.equal(h.calls.search.length, 0)
})

test('search maps indexing to 202 and errors to 503', async () => {
  let outcome = { indexing: true, phase: 'loading', query: 'x', scope: 'all', limit: 30, tookMs: 0, counts: { all: 0, active: 0, archived: 0 }, results: [] }
  const h = harness({ async search() { return outcome } })
  const loading = response()
  await h.handler(request('GET', '/conversation-recall/api/search?q=x'), loading)
  assert.equal(loading.status, 202)
  assert.equal(loading.json.indexing, true)
  outcome = { indexing: false, phase: 'error', query: 'x', scope: 'all', limit: 30, tookMs: 0, counts: { all: 0, active: 0, archived: 0 }, results: [], error: { code: 'INDEX_FAILED', message: 'failed' } }
  const failed = response()
  await h.handler(request('GET', '/conversation-recall/api/search?q=x'), failed)
  assert.equal(failed.status, 503)
  assert.equal(failed.json.error.code, 'INDEX_FAILED')
})

test('wrong methods and unknown routes are rejected without running operations', async () => {
  const h = harness()
  const wrong = response()
  await h.handler(request('POST', '/conversation-recall/api/search?q=x'), wrong)
  assert.equal(wrong.status, 405)
  assert.equal(wrong.headers.allow, 'GET')
  assert.equal(h.calls.search.length, 0)
  const wrongStatus = response()
  await h.handler(request('POST', '/conversation-recall/api/status'), wrongStatus)
  assert.equal(wrongStatus.status, 405)
  const missing = response()
  await h.handler(request('GET', '/conversation-recall/api/nope'), missing)
  assert.equal(missing.status, 404)
  assert.equal(missing.json.error.code, 'NOT_FOUND')
})

test('POST refresh parses force and is accepted asynchronously', async () => {
  const h = harness()
  const res = response()
  await h.handler(request('POST', '/conversation-recall/api/refresh', JSON.stringify({ force: true })), res)
  assert.equal(res.status, 202)
  assert.equal(res.json.accepted, true)
  assert.deepEqual(h.calls.kickRefresh, [{ force: true, maxAgeMs: 0 }])
  assert.equal(h.calls.ensureStarted, 1)
  const bad = response()
  await h.handler(request('POST', '/conversation-recall/api/refresh', '{nope'), bad)
  assert.equal(bad.status, 400)
})

test('POST refresh rejects oversized JSON bodies', async () => {
  const h = harness()
  const res = response()
  await h.handler(request('POST', '/conversation-recall/api/refresh', JSON.stringify({ force: true, pad: 'x'.repeat(5000) })), res)
  assert.equal(res.status, 413)
  assert.equal(res.json.error.code, 'PAYLOAD_TOO_LARGE')
})

test('POST unarchive validates input and reports DSH operation failures', async () => {
  const h = harness()
  const ok = response()
  await h.handler(request('POST', '/conversation-recall/api/unarchive', JSON.stringify({ sessionId: 'session-abc' })), ok)
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.json, { ok: true, sessionId: 'session-abc', archived: false })
  assert.deepEqual(h.calls.unarchive, ['session-abc'])

  const invalid = response()
  await h.handler(request('POST', '/conversation-recall/api/unarchive', JSON.stringify({ sessionId: 42 })), invalid)
  assert.equal(invalid.status, 400)
  assert.equal(h.calls.unarchive.length, 1)

  const failing = harness({ workspaceRegistry: { async unarchiveSession() { throw Object.assign(new Error('no'), { code: 'workspace/denied' }) } } })
  const failed = response()
  await failing.handler(request('POST', '/conversation-recall/api/unarchive', JSON.stringify({ sessionId: 'session-abc' })), failed)
  assert.equal(failed.status, 409)
  assert.equal(failed.json.error.code, 'UNARCHIVE_FAILED')
})

test('Host entry registers a protected prefix route and leaves no anonymous auth', () => {
  let route
  const cleanups = []
  const ctx = {
    sessionQuery: {}, sessionPersistence: {}, workspaceRegistry: {},
    inject(names, callback) {
      assert.deepEqual(names, ['webServer'])
      callback({
        effect(fn) { cleanups.push(fn()) },
        webServer: { register(value) { route = value; return () => {} } },
      })
    },
    effect(fn) { cleanups.push(fn()) },
  }
  apply(ctx)
  assert.ok(inject.includes('sessionQuery') && inject.includes('sessionPersistence') && inject.includes('workspaceRegistry'))
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, '/conversation-recall/api')
  assert.equal(typeof route.handler, 'function')
  assert.equal('auth' in route, false, 'the handler must inherit DSH Web authentication')
  for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup()
})

function intentCorpus() {
  return [
    {
      id: 'session-target', title: '高质量视频的旧研究', workspace: '自媒体工作流', archived: false,
      createdAt: 1_760_000_000_000, updatedAt: 1_760_000_000_100,
      messages: [{ role: 'user', seq: 1, time: 1, text: '我们拆解了视频工作流，目标是稳定自动地做高质量视频。' }],
    },
    {
      id: 'session-generic', title: '普通视频随记', workspace: '研究库', archived: false,
      createdAt: 1_760_000_000_000, updatedAt: 1_760_000_100_000,
      messages: [{ role: 'user', seq: 1, time: 1, text: '做视频的零散笔记，今天看了看剪辑。' }],
    },
  ]
}

test('POST intent-search merges expanded keywords, forwards sanitized history and reports intent metadata', async () => {
  const calls = []
  const intentExpander = {
    async expand(request) {
      calls.push(request)
      return {
        status: 'ready', summary: '找高质量视频或视频工作流', keywords: ['高质量视频', '视频工作流'],
        model: { provider: 'deepseek-account', model: 'deepseek-flash' }, cached: false, elapsedMs: 12,
        historyUsed: { queries: 1, opened: 1 },
      }
    },
  }
  const h = harness({ intentExpander, corpus: intentCorpus() })
  const res = response()
  await h.handler(request('POST', '/conversation-recall/api/intent-search', JSON.stringify({
    q: '做视频', scope: 'all', limit: 10,
    history: { queries: ['做高质量视频', '做视频'], opened: [{ title: 'GROK BOT与Remotion自动化视频全流程', workspace: '自媒体工作流' }] },
  })), res)
  assert.equal(res.status, 200)
  assert.equal(res.json.intent.status, 'ready')
  assert.equal(res.json.intent.summary, '找高质量视频或视频工作流')
  assert.equal(res.json.results[0].id, 'session-target')
  assert.ok(res.json.results[0].via.includes('intent'))
  assert.ok(res.json.results[0].intentKeywords.includes('高质量视频'))
  assert.deepEqual(res.json.counts, { all: 2, active: 2, archived: 0 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].query, '做视频')
  assert.ok(calls[0].signal instanceof AbortSignal, 'HTTP close cancellation must be forwarded to the expander')
  assert.deepEqual(calls[0].history.queries, ['做高质量视频', '做视频'])
  assert.equal(calls[0].history.opened[0].title, 'GROK BOT与Remotion自动化视频全流程')
})

test('intent-search falls back to ordinary lexical results when the model expansion fails', async () => {
  const intentExpander = { async expand() { throw Object.assign(new Error('timeout'), { code: 'INTENT_TIMEOUT' }) } }
  const h = harness({ intentExpander, corpus: intentCorpus() })
  const res = response()
  await h.handler(request('POST', '/conversation-recall/api/intent-search', JSON.stringify({ q: '做视频', limit: 10 })), res)
  assert.equal(res.status, 200)
  assert.equal(res.json.intent.status, 'error')
  assert.equal(res.json.intent.code, 'INTENT_TIMEOUT')
  assert.match(res.json.intent.message, /模型响应超时/)
  assert.ok(res.json.results.length > 0)
  assert.ok(res.json.results.every(item => Array.isArray(item.via) && item.via.includes('lexical')))
  assert.equal(res.json.results.some(item => item.via.includes('intent')), false)
})

test('intent-search validates JSON, query, scope, limit and payload size', async () => {
  const h = harness({ intentExpander: { async expand() { throw new Error('must not be called') } }, corpus: intentCorpus() })
  for (const payload of [
    { q: '' }, { q: 42 }, { q: 'x'.repeat(201) },
    { q: 'x', scope: 'everything' }, { q: 'x', scope: 123 }, { q: 'x', scope: true }, { q: 'x', scope: ['archived'] },
    { q: 'x', limit: 51 }, { q: 'x', limit: 'abc' }, { q: 'x', limit: [5] }, { q: 'x', limit: true }, { q: 'x', limit: 5.5 },
  ]) {
    const res = response()
    await h.handler(request('POST', '/conversation-recall/api/intent-search', JSON.stringify(payload)), res)
    assert.equal(res.status, 400, JSON.stringify(payload))
    assert.equal(res.json.error.code, 'INVALID_REQUEST')
  }
  const wrong = response()
  await h.handler(request('GET', '/conversation-recall/api/intent-search'), wrong)
  assert.equal(wrong.status, 405)
  const tooLarge = response()
  await h.handler(request('POST', '/conversation-recall/api/intent-search', JSON.stringify({ q: 'x', pad: 'x'.repeat(30_000) })), tooLarge)
  assert.equal(tooLarge.status, 413)
})

test('intent-search only echoes whitelisted error codes and never raw provider codes', async () => {
  const intentExpander = { async expand() { throw Object.assign(new Error('provider failed'), { code: 'provider/SECRET_CODE_sk-test' }) } }
  const h = harness({ intentExpander, corpus: intentCorpus() })
  const res = response()
  await h.handler(request('POST', '/conversation-recall/api/intent-search', JSON.stringify({ q: '做视频' })), res)
  assert.equal(res.status, 200)
  assert.equal(res.json.intent.code, 'INTENT_FAILED')
  assert.equal(res.text.includes('SECRET_CODE'), false)
  assert.match(res.json.intent.message, /^意图增强暂时不可用/)
})

test('intent-search reports an error-shaped intent while keeping lexical results if no expander exists', async () => {
  const h = harness({ corpus: intentCorpus() })
  const res = response()
  await h.handler(request('POST', '/conversation-recall/api/intent-search', JSON.stringify({ q: '做视频' })), res)
  assert.equal(res.status, 200)
  assert.equal(res.json.intent.status, 'error')
  assert.equal(res.json.intent.code, 'INTENT_UNAVAILABLE')
  assert.ok(res.json.results.length > 0)
})

test('intent-search aborts expansion when the response closes before completion', async () => {
  let captured
  const intentExpander = {
    expand(request) {
      captured = request
      return new Promise((_, reject) => {
        const onAbort = () => reject(Object.assign(new Error('aborted'), { code: 'INTENT_ABORTED' }))
        if (request.signal.aborted) onAbort()
        else request.signal.addEventListener('abort', onAbort, { once: true })
      })
    },
  }
  const h = harness({ intentExpander, corpus: intentCorpus() })
  const res = response()
  res.writableEnded = false
  const emitter = new EventEmitter()
  res.once = emitter.once.bind(emitter)
  res.removeListener = emitter.removeListener.bind(emitter)
  const pending = h.handler(request('POST', '/conversation-recall/api/intent-search', JSON.stringify({ q: '做视频' })), res)
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(captured.signal.aborted, false)
  emitter.emit('close')
  await pending
  assert.equal(captured.signal.aborted, true)
  assert.equal(res.status, 0, 'an aborted request must not try to write a fallback response')
})
