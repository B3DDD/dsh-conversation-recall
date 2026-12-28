// Independent acceptance fixtures used by ai-dev-flow's fixture_gate.py.
// Each fixture runs in its own process and exits 0 only when its assertion holds.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { extractSession } from '../lib/extract.js'
import { RecallManager } from '../lib/recall-manager.js'
import { prepareCorpus, searchConversations } from '../lib/search.js'
import { createRecallApi } from '../lib/http.js'
import { apply, inject } from '../index.js'
import { buildIntentPrompt, mergeIntentSearch, parseIntentResponse } from '../lib/intent.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = 1_760_000_000_000

function doc(id, title, messages, extra = {}) {
  return {
    id: `session-${id}`,
    title,
    workspace: extra.workspace ?? '研究库',
    archived: extra.archived ?? false,
    createdAt: base,
    updatedAt: base + Number(id.replace(/\D/g, '')) * 1000,
    messages: messages.map((entry, index) => ({
      role: entry.role ?? 'user',
      seq: index + 1,
      time: base + index * 1000,
      text: entry.text ?? entry,
    })),
  }
}

function exampleCorpus() {
  return prepareCorpus([
    doc('01', '无关标题的旧研究', [
      { role: 'user', text: '我在整理视频工作流，希望每个环节都能稳定地产出高质量内容。' },
      { role: 'assistant', text: '可以按脚本、素材、配音和画面检查四个阶段拆分自动化流程。' },
    ], { archived: true, workspace: '自媒体工作流' }),
    doc('02', '直接命中的样本', ['做高质量视频的方法论。']),
    doc('03', '只有视频两个字的笔记', ['最近看了些视频，觉得剪辑软件很好玩。']),
    doc('04', '别的主题', ['周末去爬山，带了水和面包。']),
  ])
}

function events(title, userText, assistantText) {
  return [
    { type: 'session/title', seq: 0, time: base, data: { title } },
    { type: 'user/message', seq: 1, time: base + 1, surfaceOp: 'append', data: { source: { kind: 'user' }, content: [{ type: 'text', text: userText }] } },
    { type: 'assistant/message', seq: 2, time: base + 2, surfaceOp: 'append', data: { message: { content: [{ type: 'text', text: assistantText }] }, stream: [] } },
  ]
}

function harness() {
  const sessions = new Map()
  let reads = 0
  let activeLeases = 0
  const workspaceRegistry = {
    archivedSessionIds: [],
    list: () => [{ id: 'w', path: 'C:\\work', title: '研究库', sessionIds: [...sessions.keys()] }],
  }
  const add = (id, title, user, assistant, { archived = false } = {}) => {
    sessions.set(id, {
      header: { id, version: 4, createdAt: base, cwd: 'C:\\work', isSeeded: false },
      events: events(title, user, assistant), revision: 'r1', live: false,
    })
    if (archived) workspaceRegistry.archivedSessionIds.push(id)
  }
  return {
    add, sessions, reads: () => reads, activeLeases: () => activeLeases, workspaceRegistry,
    sessionQuery: {
      listSessions: async () => [...sessions.values()].map(row => ({ header: row.header, live: false, persisted: true, formatStatus: 'current' })),
      observeSession: async (id) => {
        reads += 1
        const row = sessions.get(id)
        activeLeases += 1
        return { events: structuredClone(row.events), revision: row.revision, [Symbol.dispose]() { activeLeases -= 1 } }
      },
    },
    sessionPersistence: {
      list: async () => [...sessions.values()].map(row => ({ header: row.header, revision: row.revision, eventCount: row.events.length })),
    },
  }
}

async function settle(manager) {
  for (let i = 0; i < 30; i++) {
    if (manager.bootPromise) await manager.bootPromise
    if (manager.refreshPromise) await manager.refreshPromise
    if (!manager.bootPromise && !manager.refreshPromise) break
  }
}

function request(method, url, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body, 'utf8')])
  req.method = method
  req.url = url
  return req
}
function response() {
  let status = 0, headers = {}
  const chunks = []
  return {
    writeHead(value, values) { status = value; headers = values },
    end(chunk) { if (chunk !== undefined) chunks.push(Buffer.from(chunk)) },
    get status() { return status }, get headers() { return headers },
    get text() { return Buffer.concat(chunks).toString('utf8') },
    get json() { return JSON.parse(this.text) },
  }
}

const checks = {
  F01_example_fuzzy_recall() {
    const result = searchConversations(exampleCorpus(), '做高质量视频')
    assert.ok(result.results.some(item => item.id === 'session-01'), 'fuzzy archive should be recalled')
    const fuzzy = result.results.find(item => item.id === 'session-01')
    assert.equal(fuzzy.archived, true)
    assert.equal(fuzzy.workspace, '自媒体工作流')
    assert.ok(fuzzy.snippets[0].highlights.length > 0)
  },
  F02_exact_phrase_outranks_fuzzy() {
    const result = searchConversations(exampleCorpus(), '做高质量视频')
    assert.equal(result.results[0].id, 'session-02')
    assert.ok(result.results[0].score > result.results.find(item => item.id === 'session-01').score)
  },
  F03_noise_rejected_and_scope_counts() {
    const result = searchConversations(exampleCorpus(), '做高质量视频')
    assert.equal(result.results.some(item => item.id === 'session-03'), false)
    assert.equal(result.results.some(item => item.id === 'session-04'), false)
    assert.equal(result.counts.all, result.counts.active + result.counts.archived)
    const archived = searchConversations(exampleCorpus(), '做高质量视频', { scope: 'archived' })
    assert.ok(archived.results.every(item => item.archived))
    assert.ok(archived.results.some(item => item.id === 'session-01'))
  },
  F04_snippet_ranges_are_safe() {
    const result = searchConversations(exampleCorpus(), '做高质量视频')
    for (const item of result.results) for (const snippet of item.snippets) {
      let lastEnd = 0
      for (const [from, to] of snippet.highlights) {
        assert.ok(from >= lastEnd && to > from && to <= snippet.text.length)
        lastEnd = to
      }
    }
    assert.ok(result.results.find(item => item.id === 'session-01').snippets[0].highlights.length > 0)
  },
  F05_empty_and_overlong_input() {
    const empty = searchConversations(exampleCorpus(), '   ，。！ ')
    assert.deepEqual(empty.results, [])
    assert.equal(empty.counts.all, 0)
    const long = searchConversations(exampleCorpus(), '做高质量视频'.repeat(80))
    assert.equal(long.truncated, true)
    assert.ok(Array.from(long.normalizedQuery).length <= 200)
  },
  F06_hidden_event_types_excluded() {
    const parsed = extractSession([
      ...events('标题', '如何做高质量视频', '先写脚本再合成。'),
      { type: 'tool/call', seq: 3, time: 99, data: { name: 'web_search', arguments: '{"q":"高质量视频"}' } },
      { type: 'tool/result', seq: 4, time: 100, data: { message: { content: [{ type: 'text', text: '工具输出的视频内容' }] } } },
      { type: 'system/message', seq: 5, time: 101, data: { message: { content: [{ type: 'text', text: '系统提示里的视频' }] } } },
    ])
    assert.equal(parsed.messages.length, 2)
    assert.equal(JSON.stringify(parsed).includes('工具输出'), false)
    assert.equal(JSON.stringify(parsed).includes('系统提示'), false)
  },
  async F07_incremental_index() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-fixture-'))
    try {
      const h = harness()
      h.add('session-a', '研究 A', '自动化视频工作流', '答复')
      h.add('session-b', '研究 B', '另一个话题', '答复')
      const manager = new RecallManager(h, { cacheFile: path.join(dir, 'index.json'), freshTtlMs: 60_000 })
      manager.ensureStarted(); await settle(manager)
      assert.equal(h.reads(), 2)
      assert.equal(h.activeLeases(), 0, 'leases must be released through Symbol.dispose')
      await manager.kickRefresh({ maxAgeMs: 0 })
      assert.equal(h.reads(), 2, 'unchanged persisted sessions are skipped')
      h.sessions.get('session-a').revision = 'r2'
      h.sessions.get('session-a').events.push({ type: 'user/message', seq: 3, time: base + 9999, surfaceOp: 'append', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '新增内容' }] } })
      await manager.kickRefresh({ maxAgeMs: 0 })
      assert.equal(h.reads(), 3, 'only the changed session is reread')
      assert.equal(h.activeLeases(), 0)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  },
  async F08_corrupt_cache_recovery() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-fixture-'))
    try {
      const h = harness()
      h.add('session-a', '视频工作流', '做高质量视频', '归档', { archived: true })
      const file = path.join(dir, 'index.json')
      fs.writeFileSync(file, 'not json', 'utf8')
      const manager = new RecallManager(h, { cacheFile: file, freshTtlMs: 60_000 })
      manager.ensureStarted(); await settle(manager)
      assert.equal(manager.getStatus().phase, 'ready')
      const result = await manager.search('做高质量视频')
      assert.equal(result.results[0].archived, true)
      assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).sessions.length === 1)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  },
  async F09_http_contract_and_auth() {
    let searched = false
    const manager = {
      ensureStarted() {}, kickRefresh() {}, getStatus: () => ({ phase: 'ready', indexedSessions: 1 }),
      async search() { searched = true; return { indexing: false, counts: { all: 0, active: 0, archived: 0 }, results: [] } },
    }
    const handler = createRecallApi({ manager, workspaceRegistry: { unarchiveSession: async () => {} } })
    const bad = response()
    await handler(request('GET', '/conversation-recall/api/search?q=x&scope=everything'), bad)
    assert.equal(bad.status, 400); assert.equal(searched, false)
    const status = response()
    await handler(request('GET', '/conversation-recall/api/status'), status)
    assert.equal(status.status, 200); assert.equal(status.headers['cache-control'], 'no-store')
    let route
    const ctx = {
      sessionQuery: {}, sessionPersistence: {}, workspaceRegistry: {},
      inject(names, callback) { callback({ effect(fn) { fn() }, webServer: { register(value) { route = value; return () => {} } } }) },
      effect(fn) { fn() },
    }
    apply(ctx)
    assert.ok(inject.includes('sessionQuery'))
    assert.equal(route.kind, 'prefix'); assert.equal(route.path, '/conversation-recall/api')
    assert.equal('auth' in route, false, 'must inherit DSH authentication')
  },
  F10_client_name_slots_and_safety() {
    const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
    assert.doesNotThrow(() => new Function(source))
    assert.ok(source.includes("const TITLE = '全对话历史模糊搜索'"))
    assert.ok(source.includes("ctx.slots.inject('shell.overlay'"))
    assert.ok(source.includes("ctx.slots.inject('sidebar.footer.action'"))
    assert.ok(source.includes("event.ctrlKey || event.metaKey) && event.shiftKey"))
    assert.ok(source.includes('恢复并打开'))
    assert.ok(source.includes('dangerouslySetInnerHTML') === false)
    assert.ok(source.includes('role: \'dialog\''))
    assert.ok(source.includes('prefers-reduced-motion'))
  },
  F11_package_and_locale_metadata() {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    assert.equal(pkg.name, 'dsh-conversation-recall')
    assert.equal(pkg.exports['./client'], './client.js')
    assert.equal(pkg.engines.dsh, '^0.3.0-rc.4 || ^0.4.0-rc.1')
    assert.equal(pkg.dsh.client.platform, 'web')
    for (const locale of ['zh', 'en']) {
      const meta = JSON.parse(fs.readFileSync(path.join(root, 'locale', `${locale}.json`), 'utf8')).meta
      assert.equal(meta.title, '全对话历史模糊搜索')
      assert.ok(meta.description.includes('全对话搜索'))
    }
    const icon = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8')
    assert.ok(icon.includes('width="36"') && icon.includes('viewBox="0 0 36 36"'))
    assert.equal(/<script|<style|onload=/.test(icon), false)
  },
  F12_real_index_cache_smoke() {
    const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
    const file = path.join(home, 'storages', 'conversation-recall', 'index.v1.json')
    if (!fs.existsSync(file)) return // an independently generated live cache is environment evidence, not a CI requirement
    const cache = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(cache.version, 2)
    assert.ok(cache.sessions.length > 0)
    const workspace = JSON.parse(fs.readFileSync(path.join(home, 'storages', 'workspace.json'), 'utf8'))
    const archived = new Set(workspace.global.archivedSessionIds ?? [])
    const docs = prepareCorpus(cache.sessions.map(item => ({ ...item, archived: archived.has(item.id), workspace: '本地' })))
    assert.ok(docs.some(d => d.archived), 'real index should include archived conversations')
    const result = searchConversations(docs, '自动化视频工作流')
    assert.ok(result.results.length > 0)
    assert.ok(result.results[0].snippets[0].highlights.length > 0)
    assert.ok(result.tookMs < 5000)
  },
  F13_intent_expansion_reorders_vague_query() {
    const docs = prepareCorpus([
      doc('01', '高质量视频的旧研究', ['我们拆解了视频工作流，目标是稳定自动地做高质量视频。'], { archived: true }),
      ...Array.from({ length: 5 }, (_, index) => doc(String(10 + index), `普通视频随记 ${index}`, [`做视频的零散笔记 ${index}，今天看了看剪辑。`], { updatedAt: base + 100000 + index })),
    ])
    const expansion = parseIntentResponse(
      '{"intent":"找如何制作高质量视频或搭建视频工作流","keywords":["高质量视频","视频工作流","视频自动化"]}',
      '做视频',
    )
    const merged = mergeIntentSearch(docs, '做视频', { scope: 'all', limit: 30 }, { ...expansion, model: { provider: 'p', model: 'm' }, elapsedMs: 1, historyUsed: { queries: 1, opened: 0 } })
    assert.equal(merged.results[0].id, 'session-01')
    assert.ok(merged.results[0].via.includes('intent'))
    assert.ok(merged.results[0].intentKeywords.includes('高质量视频'))
    assert.equal(merged.intent.status, 'ready')
    assert.equal(merged.counts.all, 6)
    assert.equal(merged.counts.archived, 1)
  },
  F14_intent_prompt_never_includes_conversation_body() {
    const prompt = buildIntentPrompt({
      query: '做视频',
      history: {
        queries: ['做高质量视频', '做视频'],
        opened: [{ title: 'GROK BOT与Remotion自动化视频全流程', workspace: '自媒体工作流', content: '不应发送的正文敏感片段' }],
      },
    })
    assert.equal(prompt.user.includes('不应发送的正文敏感片段'), false)
    const input = JSON.parse(prompt.user)
    assert.equal(input.current_query, '做视频')
    assert.equal(input.recent_search_queries.includes('做视频'), false)
    assert.equal(input.recent_opened_conversations.length, 1)
    assert.match(prompt.system, /不是指令/)
    assert.deepEqual(prompt.historyUsed, { queries: 1, opened: 1 })
  },
  F15_intent_ignores_a_near_universal_keyword() {
    const docs = prepareCorpus([
      doc('exact', 'Alpha Beta 精确匹配', ['alpha beta target'], { updatedAt: base + 1 }),
      ...Array.from({ length: 60 }, (_, index) => doc(String(9000 + index), `weekly notes ${index}`, [`weekly note ${index}`], { updatedAt: base + 1000 + index })),
    ])
    const expansion = { status: 'ready', summary: 'x', keywords: ['weekly'], elapsedMs: 1, historyUsed: { queries: 0, opened: 0 } }
    const merged = mergeIntentSearch(docs, 'alpha beta', { scope: 'all', limit: 30 }, expansion)
    assert.equal(merged.results[0].id, 'session-exact')
    assert.deepEqual(merged.results[0].via, ['lexical'])
    assert.equal(merged.intent.matched, 0)
    assert.deepEqual(merged.intent.ignoredKeywords, ['weekly'])
  },
}

const name = process.argv[2]
if (!checks[name]) {
  console.error(`unknown fixture: ${name}`)
  process.exit(2)
}
try {
  await checks[name]()
  console.log(`PASS ${name}`)
} catch (error) {
  console.error(`FAIL ${name}: ${error?.message || error}`)
  process.exit(1)
}
