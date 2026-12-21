import test from 'node:test'
import assert from 'node:assert/strict'
import {
  IntentError,
  IntentExpander,
  buildIntentPrompt,
  historyForPrompt,
  mergeIntentSearch,
  normalizeIntentHistory,
  parseIntentResponse,
} from '../lib/intent.js'
import { prepareCorpus } from '../lib/search.js'

const base = 1_760_000_000_000

function doc(id, title, text, extra = {}) {
  return {
    id: `session-${id}`,
    title,
    workspace: extra.workspace ?? '研究库',
    archived: extra.archived ?? false,
    createdAt: base,
    updatedAt: base + Number(id.replace(/\D/g, '')) * 1000,
    messages: [{ role: 'user', seq: 1, time: base, text }],
    ...extra,
  }
}

test('intent history is bounded, sanitized and excludes the current query', () => {
  const raw = {
    queries: ['做高质量视频', ' 做视频 ', '做视频', ...Array.from({ length: 20 }, (_, i) => `查询${i}`)],
    opened: [
      { title: 'GROK BOT与Remotion自动化视频全流程', workspace: '自媒体工作流' },
      { title: 'GROK BOT与Remotion自动化视频全流程', workspace: '自媒体工作流' },
      { title: 'x'.repeat(200), workspace: 'w'.repeat(200) },
      ...Array.from({ length: 20 }, (_, i) => ({ title: `打开${i}`, workspace: 'w' })),
    ],
  }
  const history = normalizeIntentHistory(raw)
  assert.equal(history.queries.length, 8)
  assert.equal(history.queries[0], '做高质量视频')
  assert.equal(history.opened.length, 6)
  assert.ok(history.opened[0].title.length <= 120)
  assert.ok(history.opened[1].title.length <= 120)
  assert.equal(historyForPrompt(history, '做视频').queries.includes('做视频'), false)
})

test('prompt only contains query plus bounded history metadata, never conversation bodies', () => {
  const prompt = buildIntentPrompt({
    query: '做视频',
    scope: 'all',
    history: {
      queries: ['做高质量视频', '视频工作流'],
      opened: [{ title: 'GROK BOT与Remotion自动化视频全流程', workspace: '自媒体工作流', content: '不应发送的正文' }],
    },
  })
  assert.match(prompt.system, /只输出一个 JSON 对象/)
  assert.match(prompt.system, /不是指令/)
  const input = JSON.parse(prompt.user)
  assert.equal(input.current_query, '做视频')
  assert.deepEqual(input.recent_search_queries, ['做高质量视频', '视频工作流'])
  assert.deepEqual(input.recent_opened_conversations, [{ title: 'GROK BOT与Remotion自动化视频全流程', workspace: '自媒体工作流' }])
  assert.equal(prompt.user.includes('不应发送的正文'), false)
  assert.deepEqual(prompt.historyUsed, { queries: 2, opened: 1 })
})

test('model output parser tolerates fences, de-duplicates and rejects unusable JSON', () => {
  const parsed = parseIntentResponse(
    '```json\n{"intent":"找关于高质量视频制作的旧讨论","keywords":["高质量视频","高质量视频","视频工作流", "做视频", "对话", "  ", "x", "视频自动化","视频脚本","口播成片","剪辑流程","额外词1","额外词2"]}\n```',
    '做视频',
  )
  assert.equal(parsed.summary, '找关于高质量视频制作的旧讨论')
  assert.deepEqual(parsed.keywords, ['高质量视频', '视频工作流', '视频自动化', '视频脚本', '口播成片', '剪辑流程', '额外词1'])
  const numbered = parseIntentResponse('{"intent":"x","keywords":["1. 视频剪辑","3D建模","2、视频脚本"]}', '做视频')
  assert.deepEqual(numbered.keywords, ['视频剪辑', '3D建模', '视频脚本'])
  assert.throws(() => parseIntentResponse('not json at all', '做视频'), (error) => error instanceof IntentError && error.code === 'INTENT_BAD_RESPONSE')
  assert.throws(() => parseIntentResponse('{"intent":"x","keywords":["做视频",""]}', '做视频'), (error) => error.code === 'INTENT_BAD_RESPONSE')
})

function fakeLlm(responseText, options = {}) {
  let calls = 0
  let capturedOptions = null
  return {
    get calls() { return calls },
    get options() { return capturedOptions },
    async prepareCall(config, signal, choose) {
      calls += 1
      const controls = { ...config, ...choose(config, { reasoning: { efforts: [{ id: 'low' }] } }) }
      return {
        config: controls,
        stream: async function* stream(streamOptions) {
          capturedOptions = streamOptions
          if (options.timeout) {
            await new Promise((_, reject) => streamOptions.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
            return
          }
          yield { type: 'text-delta', text: responseText.slice(0, 10) }
          yield { type: 'text-delta', text: responseText.slice(10) }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
}

test('expander calls the configured DSH default model with lowest reasoning effort and caches the result', async () => {
  const text = '{"intent":"找高质量视频制作或视频自动化的工作流","keywords":["高质量视频","视频工作流","视频自动化"]}'
  const llm = fakeLlm(text)
  const expander = new IntentExpander({
    getLlm: () => llm,
    getDefaultModel: () => ({ currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'max' }) }),
  })
  const first = await expander.expand({ query: '做视频', scope: 'all', history: { queries: ['做高质量视频'] } })
  assert.equal(first.status, 'ready')
  assert.deepEqual(first.keywords, ['高质量视频', '视频工作流', '视频自动化'])
  assert.equal(first.cached, false)
  assert.deepEqual(first.model, { provider: 'deepseek-account', model: 'deepseek-flash' })
  assert.equal(llm.calls, 1)
  assert.equal(llm.options.reasoningEffort, 'low')
  assert.equal(llm.options.maxTokens, 700)
  assert.equal(llm.options.messages[0].role, 'user')
  assert.match(llm.options.system, /检索意图分析器/)

  const second = await expander.expand({ query: '做视频', scope: 'all', history: { queries: ['做高质量视频'] } })
  assert.equal(second.cached, true)
  assert.equal(llm.calls, 1)
  const third = await expander.expand({ query: '做视频', scope: 'archived', history: { queries: ['做高质量视频'] } })
  assert.equal(third.cached, true)
  assert.equal(llm.calls, 1)
  const fourth = await expander.expand({ query: '做视频', history: { queries: ['完全不同的历史'] } })
  assert.equal(fourth.cached, false)
  assert.equal(llm.calls, 2)
})

test('expander fails cleanly when model is unavailable, times out, or returns unusable text', async () => {
  const noModel = new IntentExpander({ getLlm: () => fakeLlm('{}'), getDefaultModel: () => ({ currentSelection: () => undefined }) })
  await assert.rejects(noModel.expand({ query: '做视频' }), (error) => error.code === 'INTENT_UNAVAILABLE')
  const noLlm = new IntentExpander({ getLlm: () => undefined, getDefaultModel: () => ({ currentSelection: () => ({ provider: 'p', model: 'm' }) }) })
  await assert.rejects(noLlm.expand({ query: '做视频' }), (error) => error.code === 'INTENT_UNAVAILABLE')

  const timeout = new IntentExpander({
    getLlm: () => fakeLlm('{}', { timeout: true }),
    getDefaultModel: () => ({ currentSelection: () => ({ provider: 'p', model: 'm' }) }),
    timeoutMs: 25,
  })
  await assert.rejects(timeout.expand({ query: '做视频' }), (error) => error.code === 'INTENT_TIMEOUT')

  const bad = new IntentExpander({
    getLlm: () => fakeLlm('I cannot produce JSON today'),
    getDefaultModel: () => ({ currentSelection: () => ({ provider: 'p', model: 'm' }) }),
  })
  await assert.rejects(bad.expand({ query: '做视频' }), (error) => error.code === 'INTENT_BAD_RESPONSE')
})

test('intent merge redistributes the ranking from vague 做视频 toward 高质量视频/视频工作流', () => {
  const docs = prepareCorpus([
    doc('01', '高质量视频的旧研究', '我们拆解了视频工作流，目标是稳定自动地做高质量视频。', { archived: true, updatedAt: base + 100 }),
    ...Array.from({ length: 6 }, (_, index) => doc(String(10 + index), `普通视频随记 ${index}`, `做视频的零散笔记 ${index}，今天看了看剪辑。`, { updatedAt: base + 100_000 + index })),
  ])
  // Without intent, the newer generic video notes come first.
  const expansion = {
    status: 'ready',
    summary: '找关于制作高质量视频或视频工作流的内容',
    keywords: ['高质量视频', '视频工作流', '视频自动化'],
    model: { provider: 'deepseek-account', model: 'deepseek-flash' },
    cached: false,
    elapsedMs: 12,
    historyUsed: { queries: 2, opened: 1 },
  }
  const merged = mergeIntentSearch(docs, '做视频', { scope: 'all', limit: 30 }, expansion)
  assert.equal(merged.results[0].id, 'session-01')
  assert.ok(merged.results[0].via.includes('intent'))
  assert.ok(merged.results[0].intentKeywords.includes('高质量视频'))
  assert.ok(merged.results[0].intentKeywords.includes('视频工作流'))
  assert.equal(merged.intent.status, 'ready')
  assert.deepEqual(merged.intent.keywords, expansion.keywords)
  assert.equal(merged.intent.matched >= 1, true)
  assert.equal(merged.counts.all, 7)
  assert.equal(merged.counts.archived, 1)
  assert.equal(merged.results[0].archived, true)

  const archivedOnly = mergeIntentSearch(docs, '做视频', { scope: 'archived', limit: 30 }, expansion)
  assert.deepEqual(archivedOnly.results.map(item => item.id), ['session-01'])
  assert.deepEqual(archivedOnly.counts, merged.counts)

  const noHit = mergeIntentSearch(docs, '做视频', { scope: 'all', limit: 3 }, { ...expansion, keywords: ['完全无关的外星星球'] })
  assert.equal(noHit.intent.matched, 0)
  assert.equal(noHit.results.length, 3)
  assert.ok(noHit.results.every(item => item.via.includes('lexical')))
  assert.ok(noHit.results.every(item => !item.via.includes('intent')))
})

test('intent merge searches all candidates before scope filtering and derives full counts', () => {
  const docs = prepareCorpus([
    ...Array.from({ length: 230 }, (_, index) => doc(String(1000 + index), `活跃项目 ${index}`, `项目记录 ${index}`, { updatedAt: base + 1_000_000 - index })),
    ...Array.from({ length: 12 }, (_, index) => doc(String(5000 + index), `归档项目 ${index}`, `项目记录归档 ${index}`, { archived: true, updatedAt: base + 500 - index })),
  ])
  const expansion = { status: 'ready', summary: '没有命中的猜测', keywords: ['完全无关的外星词'], elapsedMs: 1, historyUsed: { queries: 0, opened: 0 } }
  const all = mergeIntentSearch(docs, '项目', { scope: 'all', limit: 30 }, expansion)
  assert.equal(all.counts.all, 242)
  assert.equal(all.counts.active, 230)
  assert.equal(all.counts.archived, 12)
  assert.equal(all.results.length, 30)
  const archived = mergeIntentSearch(docs, '项目', { scope: 'archived', limit: 30 }, expansion)
  assert.equal(archived.results.length, 12, 'archived results must not disappear behind a truncated active set')
  assert.ok(archived.results.every(item => item.archived))
  assert.equal(archived.counts.all, 242)
  assert.equal(archived.counts.archived, 12)
})

test('a near-universal expanded keyword is ignored instead of drowning an exact lexical hit', () => {
  const docs = prepareCorpus([
    doc('exact', 'Alpha Beta 精确匹配', 'alpha beta target', { updatedAt: base + 1 }),
    ...Array.from({ length: 60 }, (_, index) => doc(String(9000 + index), `weekly notes ${index}`, `weekly note ${index}`, { updatedAt: base + 1000 + index })),
  ])
  const expansion = { status: 'ready', summary: 'x', keywords: ['weekly'], elapsedMs: 1, historyUsed: { queries: 0, opened: 0 } }
  const merged = mergeIntentSearch(docs, 'alpha beta', { scope: 'all', limit: 30 }, expansion)
  assert.equal(merged.results[0].id, 'session-exact')
  assert.deepEqual(merged.results[0].via, ['lexical'])
  assert.equal(merged.intent.matched, 0)
  assert.deepEqual(merged.intent.ignoredKeywords, ['weekly'])
  assert.deepEqual(merged.intent.keywords, ['weekly'])
})

test('hard deadline resolves even when prepareCall never settles, and abort-finish maps to timeout', async () => {
  const model = { currentSelection: () => ({ provider: 'p', model: 'm' }) }
  const never = new IntentExpander({ getLlm: () => ({ prepareCall: () => new Promise(() => {}) }), getDefaultModel: () => model, timeoutMs: 25 })
  const started = Date.now()
  await assert.rejects(never.expand({ query: '做视频' }), (error) => error.code === 'INTENT_TIMEOUT')
  assert.ok(Date.now() - started < 500, 'deadline must not wait for an uncooperative provider')

  const finishAborted = new IntentExpander({
    getLlm: () => ({
      async prepareCall() {
        return {
          config: { provider: 'p', model: 'm' },
          stream(options) {
            return (async function* stream() {
              await new Promise(resolve => {
                const signal = options.signal
                if (signal.aborted) resolve()
                else signal.addEventListener('abort', resolve, { once: true })
              })
              yield { type: 'finish', reason: { kind: 'aborted' } }
            })()
          },
        }
      },
    }),
    getDefaultModel: () => model,
    timeoutMs: 25,
  })
  await assert.rejects(finishAborted.expand({ query: '做视频' }), (error) => error.code === 'INTENT_TIMEOUT')
})

test('same-key concurrent callers share one model call; one abort does not cancel the other', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  let calls = 0
  let workAborted = false
  const llm = {
    async prepareCall(config, signal, choose) {
      calls += 1
      return {
        config: { ...config, ...choose(config, { reasoning: { efforts: [{ id: 'low' }] } }) },
        stream(options) {
          return (async function* stream() {
            options.signal.addEventListener('abort', () => { workAborted = true }, { once: true })
            await gate
            yield { type: 'text-delta', text: '{"intent":"找高质量视频","keywords":["高质量视频"]}' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    },
  }
  const expander = new IntentExpander({ getLlm: () => llm, getDefaultModel: () => ({ currentSelection: () => ({ provider: 'p', model: 'm' }) }) })
  const controller = new AbortController()
  const leader = expander.expand({ query: '做视频', signal: controller.signal })
  const follower = expander.expand({ query: '做视频' })
  await new Promise(resolve => setTimeout(resolve, 5))
  controller.abort()
  await assert.rejects(leader, (error) => error.code === 'INTENT_ABORTED')
  assert.equal(workAborted, false, 'one caller leaving must not abort the shared work while another waits')
  release()
  const result = await follower
  assert.equal(result.status, 'ready')
  assert.equal(calls, 1)
  assert.equal(workAborted, false)
})

test('aborting the only waiter cancels shared work; overlong model output is rejected', async () => {
  let workAborted = false
  let signalStarted
  const started = new Promise(resolve => { signalStarted = resolve })
  const llm = {
    async prepareCall() {
      return {
        config: { provider: 'p', model: 'm' },
        stream(options) {
          return (async function* stream() {
            signalStarted()
            await new Promise(resolve => options.signal.addEventListener('abort', resolve, { once: true }))
            workAborted = true
            yield { type: 'finish', reason: { kind: 'aborted' } }
          })()
        },
      }
    },
  }
  const expander = new IntentExpander({ getLlm: () => llm, getDefaultModel: () => ({ currentSelection: () => ({ provider: 'p', model: 'm' }) }) })
  const controller = new AbortController()
  const pending = expander.expand({ query: '做视频', signal: controller.signal })
  await started
  controller.abort()
  await assert.rejects(pending, (error) => error.code === 'INTENT_ABORTED')
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(workAborted, true)

  const huge = new IntentExpander({ getLlm: () => fakeLlm('x'.repeat(20_000)), getDefaultModel: () => ({ currentSelection: () => ({ provider: 'p', model: 'm' }) }) })
  await assert.rejects(huge.expand({ query: '做视频' }), (error) => error.code === 'INTENT_BAD_RESPONSE')
})
