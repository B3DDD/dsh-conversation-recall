import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

function loadPlugin() {
  let definition
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { definition = value } } },
    navigator: { platform: 'Win32', userAgent: 'test' },
    Intl, URLSearchParams, AbortController, fetch: async () => { throw new Error('not called during wiring test') },
    setTimeout, clearTimeout, console,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  return definition
}

test('client factory loads and its apply wires the two additive slots without rendering a page', () => {
  const definition = loadPlugin()
  assert.equal(definition.id, 'dsh-conversation-recall')
  const ReactStub = {
    createElement: () => ({}),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
    useCallback: (fn) => fn,
  }
  let reactRequest = null
  const plugin = definition.factory((name) => { reactRequest = name; return ReactStub })
  assert.equal(reactRequest, 'react')
  assert.deepEqual([...plugin.inject], ['slots'])
  assert.equal(typeof plugin.apply, 'function')

  const registrations = []
  const opened = []
  let injected = []
  const ctx = {
    get(name) { return name === 'uiWorkspace' ? { openSession(id) { opened.push(id) } } : undefined },
    slots: {
      inject(name, callback) { injected.push(name); callback() },
      register(details, component) {
        registrations.push({ details, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  assert.deepEqual([...injected], ['sidebar.footer.action', 'shell.overlay'])
  assert.deepEqual(registrations.map(entry => ({ ...entry.details })), [
    { name: 'sidebar.footer.action', id: 'conversation-recall-launcher', order: 20 },
    { name: 'shell.overlay', id: 'conversation-recall-overlay', order: 50 },
  ])
  assert.equal(typeof registrations[0].component, 'function')
  assert.equal(typeof registrations[1].component, 'function')
})

test('hot-word helpers rank repeated search terms, keep counts and fill missing slots with quoted examples', () => {
  const definition = loadPlugin()
  const plugin = definition.factory(() => ({
    createElement: () => ({}),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
    useEffect: () => {},
    useRef: value => ({ current: value }),
    useCallback: fn => fn,
  }))
  const { addHistoryQuery, deriveHotTerms, quoteHotTerm, HOT_DEFAULT_TERMS, HOT_ROTATE_MS } = plugin.__test__
  const plain = value => JSON.parse(JSON.stringify(value))
  assert.equal(HOT_ROTATE_MS, 4500)
  assert.equal(quoteHotTerm('做视频'), '“做视频”')
  assert.equal(HOT_DEFAULT_TERMS.includes('做高质量视频'), true)

  let history = { queries: [], opened: [], heat: {} }
  history = addHistoryQuery(history, '做视频')
  history = addHistoryQuery(history, '做高质量视频')
  history = addHistoryQuery(history, '做视频')
  assert.deepEqual(plain(history.queries), ['做视频', '做高质量视频'])
  assert.equal(history.heat['做视频'], 2)
  assert.equal(history.heat['做高质量视频'], 1)

  const hot = deriveHotTerms(history)
  assert.equal(hot.historyCount, 2)
  assert.equal(hot.totalCount, 3)
  assert.deepEqual(plain(hot.terms[0]), { text: '做视频', source: 'history', count: 2 })
  assert.deepEqual(plain(hot.terms[1]), { text: '做高质量视频', source: 'history', count: 1 })
  assert.equal(hot.terms[2].source, 'example')

  const legacy = deriveHotTerms({ queries: ['CAD', '涨星'], opened: [] })
  assert.deepEqual(plain(legacy.terms.slice(0, 2).map(term => term.text)), ['CAD', '涨星'])
  assert.equal(legacy.terms.slice(0, 2).every(term => term.source === 'history'), true)
  assert.equal(legacy.terms.length, 3)

  const defaults = deriveHotTerms({ queries: [], opened: [], heat: {} })
  assert.equal(defaults.historyCount, 0)
  assert.equal(defaults.totalCount, HOT_DEFAULT_TERMS.length)
  assert.equal(defaults.terms.every(term => term.source === 'example'), true)
  assert.deepEqual(plain(defaults.terms.slice(0, 3).map(term => term.text)), ['做高质量视频', '做视频', '自动化工作流'])

  const long = deriveHotTerms({ queries: ['一'.repeat(40), '涨星'], opened: [] })
  assert.deepEqual(plain(long.terms.filter(term => term.source === 'history').map(term => term.text)), ['涨星'])
})

test('jump helpers derive exact DSH chat-node anchors and forgiving text needles', () => {
  const definition = loadPlugin()
  const plugin = definition.factory(() => ({
    createElement: () => ({}),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
    useEffect: () => {},
    useRef: value => ({ current: value }),
    useCallback: fn => fn,
  }))
  const { anchorKeyFromEvent, compactForJump, jumpTextCandidates } = plugin.__test__

  assert.equal(anchorKeyFromEvent({ type: 'user/message', data: { id: 'abc-123' } }), '13:input-messageabc-123')
  assert.equal(anchorKeyFromEvent({ type: 'assistant/message', data: { turn: 2, step: 1 } }), '14:assistant-step2:1')
  assert.equal(anchorKeyFromEvent({ type: 'assistant/message', data: { turn: 2 } }), '', 'missing step is not guessed')
  assert.equal(anchorKeyFromEvent({ type: 'user/message', data: {} }), '', 'missing durable id is not guessed')
  assert.equal(anchorKeyFromEvent(null), '')

  assert.equal(compactForJump('… **做高质量视频**！'), '做高质量视频')
  const text = '我们聊了“做高质量视频”，还聊了视频工作流。'
  const candidates = jumpTextCandidates({ text, highlights: [[5, 11]] })
  assert.equal(candidates[0], compactForJump(text), 'full excerpt is attempted first')
  assert.ok(candidates.some(candidate => candidate.includes('高质量视频')), 'a nearby context window is also attempted')
  assert.equal(new Set(candidates).size, candidates.length)
  assert.ok(candidates.every(candidate => candidate.length >= 2))
})
