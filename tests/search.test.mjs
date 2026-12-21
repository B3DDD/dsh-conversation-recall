import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildQuery,
  makeSnippet,
  normalizeText,
  prepareCorpus,
  SEARCH_VERSION,
  searchConversations,
  SNIPPET_LENGTH,
} from '../lib/search.js'

function doc(id, title, text, extra = {}) {
  return {
    id: `session-${id}`,
    title,
    workspace: 'default-workspace',
    archived: false,
    createdAt: 1_760_000_000_000,
    updatedAt: 1_760_000_000_000 + Number(id.replace(/\D/g, '')) * 1000,
    messages: [{ role: 'user', seq: 1, time: 1_760_000_000_000, text }],
    ...extra,
  }
}

function corpus() {
  return prepareCorpus([
    doc('1', '海外项目随记', '最近我们在看视频工作流如何稳定输出，团队最关心的还是高质量内容的自动化生产。'),
    doc('2', '杂项', '做高质量视频这件事，我们之前拆成了选题、脚本和画面三个环节。'),
    doc('3', '读书笔记', '很多平台都鼓励上传视频，界面也做得很好看，但内容质量参差不齐。'),
    doc('4', '周末计划', '今天天气不错，出去散步，顺便买点水果。'),
    doc('5', '市场记录', '关于高质量交付的讨论记录，和影像素材没有关系。'),
    doc('6', '视频入门', '关于视频拍摄的入门笔记，记录曝光与构图。'),
  ])
}

test('search engine exposes a version and sane defaults', () => {
  assert.equal(SEARCH_VERSION, 1)
  assert.equal(normalizeText('  ＡＢＣ  高质量\u200b视频  '), 'abc 高质量视频')
})

test('query produces content bigrams after dropping whole filler words', () => {
  const q = buildQuery('做高质量视频')
  const bigrams = q.features.filter(f => f.kind === 'bigram').map(f => f.text)
  for (const expected of ['高质', '质量', '量视', '视频']) {
    assert.ok(bigrams.includes(expected), `missing bigram ${expected}`)
  }
  assert.equal(q.normalized, '高质量视频')
  assert.equal(buildQuery('这种做法').normalized, '这种做法', 'does not cut inside a real word')
})

test('做高质量视频 recalls 高质量视频工作流 without needing a contiguous query phrase', () => {
  const docs = corpus()
  assert.equal(docs[0]._haystack.includes('做高质量视频'), false)
  const result = searchConversations(docs, '做高质量视频', { scope: 'all' })
  const ids = result.results.map(r => r.id)
  assert.ok(ids.includes('session-1'), 'fuzzy document should be recalled')
  assert.ok(ids.includes('session-2'), 'exact-phrase document should be recalled')
  assert.equal(result.results[0].id, 'session-2', 'exact phrase should outrank fuzzy match')
  assert.ok(result.counts.all >= 2)
  assert.ok(result.results.length <= 30)
})

test('an unrelated document and a document containing only 视频 do not flood the results', () => {
  const result = searchConversations(corpus(), '做高质量视频', { scope: 'all' })
  const ids = result.results.map(r => r.id)
  assert.equal(ids.includes('session-4'), false, 'unrelated document')
  assert.equal(ids.includes('session-6'), false, 'document containing only 视频')
  assert.equal(ids.includes('session-5'), false, 'document containing only 高质量')
})

test('topic-anchor path recalls a video note that says 质量 and 视频 without the exact bigram', () => {
  const result = searchConversations(corpus(), '做高质量视频', { scope: 'all' })
  const ids = result.results.map(r => r.id)
  assert.ok(ids.includes('session-1'), 'fuzzy document')
  assert.ok(ids.includes('session-2'), 'exact phrase')
  assert.ok(ids.includes('session-3'), 'topic anchor')
  assert.ok(result.results.find(r => r.id === 'session-2').score > result.results.find(r => r.id === 'session-3').score)
})

test('title is a ranking hint, not a requirement for matching body content', () => {
  const docs = prepareCorpus([
    doc('10', '完全无关的标题', '聊聊那个高质量视频工作流和自动化脚本的细节。'),
    doc('11', '做高质量视频', '今天中午吃什么。'),
  ])
  const result = searchConversations(docs, '做高质量视频', { scope: 'all' })
  const bodyMatch = result.results.find(r => r.id === 'session-10')
  const titleMatch = result.results.find(r => r.id === 'session-11')
  assert.ok(bodyMatch)
  assert.ok(titleMatch)
  assert.ok(bodyMatch.snippets.length >= 1)
})

test('scope filters results but counts describe all matching conversations', () => {
  const docs = corpus()
  docs[0].archived = true
  const all = searchConversations(docs, '做高质量视频', { scope: 'all' })
  const archived = searchConversations(docs, '做高质量视频', { scope: 'archived' })
  const active = searchConversations(docs, '做高质量视频', { scope: 'active' })
  assert.ok(archived.results.length >= 1)
  assert.ok(archived.results.every(r => r.archived === true))
  assert.ok(active.results.every(r => r.archived === false))
  assert.deepEqual(archived.counts, all.counts)
  assert.deepEqual(active.counts, all.counts)
  assert.equal(all.counts.all, all.counts.active + all.counts.archived)
})

test('empty, whitespace and punctuation-only queries return no results', () => {
  for (const query of ['', '   ', '，。！？', '\u200b']) {
    const result = searchConversations(corpus(), query)
    assert.deepEqual(result.results, [])
    assert.deepEqual(result.counts, { all: 0, active: 0, archived: 0 })
  }
})

test('sentence-shaped Chinese queries are cleaned of common filler', () => {
  const result = searchConversations(corpus(), '我想找之前那个做高质量视频的对话')
  assert.equal(result.results[0].id, 'session-2')
  assert.equal(result.normalizedQuery, '高质量视频')
  assert.deepEqual(buildQuery('那次的报错').normalized, '报错')
})

test('an anchor-only match must keep its topic words nearby, not across a long transcript', () => {
  const docs = prepareCorpus([
    doc('30', '会议纪要', '视频会议稳定性记录。' + '其他议题记录。'.repeat(80) + '测试覆盖质量另见附件。'),
  ])
  const result = searchConversations(docs, '做高质量视频')
  assert.equal(result.results.length, 0)
})

test('overlong queries are bounded and flagged', () => {
  const long = '高质量视频'.repeat(80)
  const result = searchConversations(corpus(), long)
  assert.equal(result.truncated, true)
  assert.ok(Array.from(result.normalizedQuery).length <= 200)
})

test('results are deterministic and sorted by score then recency', () => {
  const docs = corpus()
  const first = searchConversations(docs, '做高质量视频')
  const second = searchConversations(docs, '做高质量视频')
  assert.deepEqual(first.results, second.results)
  for (let i = 1; i < first.results.length; i++) {
    assert.ok(first.results[i - 1].score >= first.results[i].score)
  }
})

test('result evidence carries title, workspace, archive state and valid ranges', () => {
  const docs = corpus()
  docs[0].archived = true
  const result = searchConversations(docs, '做高质量视频')
  assert.ok(result.results.length > 0)
  for (const item of result.results) {
    assert.equal(typeof item.title, 'string')
    assert.equal(typeof item.workspace, 'string')
    assert.equal(typeof item.archived, 'boolean')
    assert.ok(item.createdAt > 0 && item.updatedAt >= item.createdAt)
    assert.ok(item.score >= 0 && item.score <= 1)
    assert.ok(item.snippets.length >= 1 && item.snippets.length <= 3)
    for (const snippet of item.snippets) {
      assert.ok(['user', 'assistant'].includes(snippet.role))
      assert.equal(typeof snippet.text, 'string')
      let lastEnd = 0
      for (const [from, to] of snippet.highlights) {
        assert.ok(from >= lastEnd, 'highlights must be sorted and non-overlapping')
        assert.ok(from >= 0 && to > from && to <= snippet.text.length, 'highlights must stay in bounds')
        lastEnd = to
      }
    }
  }
})

test('makeSnippet highlights overlapping Chinese bigrams as one merged run', () => {
  const q = buildQuery('做高质量视频')
  for (const f of q.features) f.weight = 1
  const snippet = makeSnippet({
    role: 'assistant',
    seq: 4,
    time: 1,
    text: '这一节主要讨论高质量视频工作流的自动化方案。',
  }, q.features)
  assert.ok(snippet)
  assert.ok(snippet.text.includes('高质量视频'))
  const at = snippet.text.indexOf('高质量视频')
  assert.deepEqual(snippet.highlights, [[at, at + '高质量视频'.length]])
})

test('makeSnippet bounds long text and keeps ranges aligned after ellipses', () => {
  const q = buildQuery('做高质量视频')
  for (const f of q.features) f.weight = 1
  const text = '前文。'.repeat(120) + '这里开始讨论高质量视频工作流。' + '后文。'.repeat(120)
  const snippet = makeSnippet({ role: 'user', seq: 1, time: 1, text }, q.features)
  assert.ok(snippet.text.length <= SNIPPET_LENGTH + 4)
  assert.ok(snippet.text.startsWith('…') && snippet.text.endsWith('…'))
  for (const [from, to] of snippet.highlights) {
    const hit = snippet.text.slice(from, to)
    assert.ok(hit.length > 0)
    assert.ok(/高质|质量|量视|视频/.test(hit))
  }
})

test('English words and character trigrams get a useful fuzzy match', () => {
  const docs = prepareCorpus([
    doc('20', 'workflow notes', 'This video workflow automation pipeline keeps quality high.'),
    doc('21', 'cooking', 'A recipe for tomato soup and bread.'),
  ])
  const result = searchConversations(docs, 'video workflow automation')
  assert.equal(result.results[0].id, 'session-20')
  assert.equal(result.results.some(r => r.id === 'session-21'), false)
})
