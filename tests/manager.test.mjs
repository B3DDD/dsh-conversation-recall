import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RecallManager } from '../lib/recall-manager.js'

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'conversation-recall-test-'))
}

function makeEvents(title, userText, assistantText, startSeq = 0, startTime = 1_760_000_000_000) {
  return [
    { type: 'session/title', seq: startSeq, time: startTime, data: { title, source: { kind: 'user' } } },
    { type: 'user/message', seq: startSeq + 1, time: startTime + 1, surfaceOp: 'append', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: userText }] } },
    { type: 'assistant/message', seq: startSeq + 2, time: startTime + 2, surfaceOp: 'append', data: { message: { role: 'assistant', content: [{ type: 'text', text: assistantText }] }, stream: [] } },
  ]
}

function makeHarness() {
  const sessions = new Map()
  const workspaceRegistry = {
    archivedSessionIds: [],
    list: () => [{ id: 'w-default', path: 'C:\\work', title: '默认研究库', sessionIds: [...sessions.keys()] }],
  }
  let reads = 0
  let activeLeases = 0
  let disposedLeases = 0
  let failures = new Set()
  const add = (id, { title, user, assistant, origin, archived = false, live = false, revision = 'r1' }) => {
    sessions.set(id, {
      header: { id, version: 4, createdAt: 1_760_000_000_000, cwd: 'C:\\work', origin, isSeeded: false },
      events: makeEvents(title, user, assistant),
      live,
      revision,
    })
    if (archived) workspaceRegistry.archivedSessionIds.push(id)
  }
  const sessionQuery = {
    listSessions: async () => [...sessions.values()].map(row => ({
      header: row.header,
      live: row.live,
      persisted: true,
      formatStatus: 'current',
    })),
    observeSession: async (id) => {
      reads += 1
      if (failures.has(id)) throw new Error('simulated corrupt session')
      const row = sessions.get(id)
      if (!row) throw new Error('missing session')
      activeLeases += 1
      return {
        events: structuredClone(row.events),
        revision: row.revision,
        [Symbol.dispose]() { activeLeases -= 1; disposedLeases += 1 },
      }
    },
  }
  const sessionPersistence = {
    list: async () => [...sessions.values()].map(row => ({
      header: row.header,
      revision: row.revision,
      eventCount: row.events.length,
    })),
  }
  return {
    sessions,
    workspaceRegistry,
    sessionQuery,
    sessionPersistence,
    add,
    get reads() { return reads },
    set reads(value) { reads = value },
    get activeLeases() { return activeLeases },
    get disposedLeases() { return disposedLeases },
    fail(ids) { failures = new Set(ids) },
  }
}

async function settle(manager) {
  for (let i = 0; i < 30; i++) {
    if (manager.bootPromise) await manager.bootPromise
    if (manager.refreshPromise) await manager.refreshPromise
    if (!manager.bootPromise && !manager.refreshPromise) break
  }
}

test('indexes top-level conversations, annotates workspace and excludes subagents', async () => {
  const dir = tempDir()
  try {
    const h = makeHarness()
    h.add('session-main', { title: '视频工作流', user: '如何做高质量视频', assistant: '先拆分脚本、画面与配音。' })
    h.add('session-old', { title: '旧视频项目', user: '自动化视频工作流', assistant: '已经归档的方案。', archived: true })
    h.add('session-sub', { title: '子代理', user: '做高质量视频', assistant: '内部讨论', origin: 'subagent' })
    const manager = new RecallManager(h, { cacheFile: path.join(dir, 'index.v1.json'), freshTtlMs: 60_000 })
    manager.ensureStarted()
    await settle(manager)

    const status = manager.getStatus()
    assert.equal(status.indexedSessions, 2)
    assert.equal(status.archivedSessions, 1)
    assert.equal(status.activeSessions, 1)
    assert.equal(status.phase, 'ready')
    assert.equal(status.skipped, 0)
    assert.equal(h.reads, 2, 'subagent logs must not be read into the index')
    const corpus = manager.getCorpusForSearch()
    assert.equal(corpus.length, 2)
    assert.equal(corpus.find(doc => doc.id === 'session-old').archived, true)
    assert.equal(corpus.find(doc => doc.id === 'session-old').workspace, '默认研究库')

    const result = await manager.search('做高质量视频')
    assert.equal(result.indexing, false)
    assert.ok(result.results.length >= 1)
    const old = result.results.find(item => item.id === 'session-old')
    if (old) {
      assert.equal(old.archived, true)
      assert.equal(old.workspace, '默认研究库')
    }
    assert.equal(result.results.some(item => item.id === 'session-sub'), false)

    // DSH 0.4.0: Workspace.path is gone. A workspace owns its default
    // environment; its mainDirectory supplies the directory used to label
    // sessions that are not explicitly accounted in workspace.sessionIds.
    h.workspaceRegistry.list = () => [{
      id: 'w-default', title: '默认研究库', defaultEnvironmentId: 'env-default', sessionIds: [],
    }]
    h.workspaceRegistry.environments = {
      mainDirectory: (id) => {
        if (id !== 'env-default') throw new Error('unknown environment')
        return 'C:\\work'
      },
    }
    const zeroFourCorpus = manager.getCorpusForSearch()
    assert.equal(zeroFourCorpus.find(doc => doc.id === 'session-old').workspace, '默认研究库')
    assert.equal(zeroFourCorpus.find(doc => doc.id === 'session-main').workspace, '默认研究库')
    assert.equal(manager.getStatus().archivedSessions, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('incremental refresh re-reads changed sessions only and preserves live archive state', async () => {
  const dir = tempDir()
  try {
    let now = 1_000
    const h = makeHarness()
    h.add('session-a', { title: 'A 研究', user: '自动化视频工作流', assistant: '回答 A' })
    h.add('session-b', { title: 'B 研究', user: '另一个主题', assistant: '回答 B' })
    const manager = new RecallManager(h, { cacheFile: path.join(dir, 'index.json'), freshTtlMs: 60_000, now: () => now })
    manager.ensureStarted()
    await settle(manager)
    assert.equal(h.reads, 2)
    assert.equal(manager.getStatus().generation, 1)

    await manager.kickRefresh({ maxAgeMs: 0 })
    assert.equal(h.reads, 2, 'unchanged persisted sessions should be skipped by revision + event count')
    assert.equal(manager.getStatus().generation, 1)

    // Only session-a changes revision/event count.
    const row = h.sessions.get('session-a')
    row.revision = 'r2'
    row.events.push({ type: 'user/message', seq: 3, time: 1_760_000_100_000, surfaceOp: 'append', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '后来补充的新内容' }] } })
    await manager.kickRefresh({ maxAgeMs: 0 })
    assert.equal(h.reads, 3)
    assert.equal(manager.getStatus().generation, 2)

    // Archive state is read live rather than persisted in the cache.
    h.workspaceRegistry.archivedSessionIds.push('session-b')
    now = 2_000
    const result = await manager.search('另一个主题')
    const archivedResult = await manager.search('另一个主题', { scope: 'archived' })
    assert.ok(archivedResult.results.some(item => item.id === 'session-b'))
    assert.equal(result.counts.archived, 1)
    assert.equal(result.results.find(item => item.id === 'session-b').archived, true)

    const before = h.reads
    await manager.kickRefresh({ force: true, maxAgeMs: 0 })
    assert.equal(h.reads, before + 2, 'force re-reads every top-level session')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('cache survives a clean manager restart and never stores derived underscore fields', async () => {
  const dir = tempDir()
  try {
    const h = makeHarness()
    h.add('session-a', { title: '视频工作流', user: '做高质量视频', assistant: '归档的方案' , archived: true })
    const cacheFile = path.join(dir, 'nested', 'index.v1.json')
    const first = new RecallManager(h, { cacheFile, freshTtlMs: 60_000 })
    await first.loadCache()
    await first.kickRefresh({ maxAgeMs: 0 })
    assert.equal(fs.existsSync(cacheFile), true)
    const saved = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    assert.equal(saved.version, 2)
    assert.equal('_haystack' in saved.sessions[0], false)
    assert.equal('archived' in saved.sessions[0], false)

    const second = new RecallManager(h, { cacheFile, freshTtlMs: 10_000 })
    const loaded = await second.loadCache()
    assert.equal(loaded, true)
    assert.equal(second.getStatus().indexedSessions, 1)
    assert.equal(second.cacheLoaded, true)
    second.ensureStarted()
    await settle(second)
    const result = await second.search('做高质量视频')
    assert.equal(result.results[0].archived, true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a corrupt or stale cache is ignored and rebuilt from session logs', async () => {
  const dir = tempDir()
  try {
    const h = makeHarness()
    h.add('session-a', { title: '可恢复', user: '做高质量视频', assistant: '从日志重建' })
    const cacheFile = path.join(dir, 'index.json')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(cacheFile, '{ this is not json', 'utf8')
    const manager = new RecallManager(h, { cacheFile, freshTtlMs: 60_000 })
    manager.ensureStarted()
    await settle(manager)
    assert.equal(manager.getStatus().indexedSessions, 1)
    assert.ok((await manager.search('做高质量视频')).results.length === 1)

    fs.writeFileSync(cacheFile, JSON.stringify({ version: 999, searchVersion: 1, sessions: [] }), 'utf8')
    assert.equal(await manager.loadCache(), false)
    await manager.kickRefresh({ maxAgeMs: 0 })
    assert.equal(manager.getStatus().indexedSessions, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('cache write failure is non-fatal and partial session read failures are isolated', async () => {
  const dir = tempDir()
  try {
    const h = makeHarness()
    h.add('session-a', { title: '可搜索', user: '做高质量视频', assistant: '仍然返回' })
    h.add('session-bad', { title: '损坏', user: '不能用', assistant: '读取失败' })
    h.fail(['session-bad'])
    const parentIsFile = path.join(dir, 'not-a-directory')
    fs.writeFileSync(parentIsFile, 'x', 'utf8')
    const manager = new RecallManager(h, { cacheFile: path.join(parentIsFile, 'index.json'), freshTtlMs: 60_000 })
    manager.ensureStarted()
    await settle(manager)
    const status = manager.getStatus()
    assert.equal(status.phase, 'ready')
    assert.equal(status.indexedSessions, 1)
    assert.equal(status.skipped, 1)
    assert.equal(status.cacheWriteFailed, true)
    const result = await manager.search('做高质量视频')
    assert.equal(result.indexing, false)
    assert.equal(result.results[0].id, 'session-a')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('all failed sessions produce an explicit error instead of endless indexing', async () => {
  const dir = tempDir()
  try {
    const h = makeHarness()
    h.add('session-bad', { title: '损坏', user: 'x', assistant: 'y' })
    h.fail(['session-bad'])
    const manager = new RecallManager(h, { cacheFile: path.join(dir, 'index.json'), freshTtlMs: 60_000 })
    manager.ensureStarted()
    await settle(manager)
    assert.equal(manager.getStatus().phase, 'error')
    const result = await manager.search('x')
    assert.equal(result.indexing, false)
    assert.equal(result.error.code, 'INDEX_FAILED')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('search reports indexing while booting, then returns results; live session is re-read', async () => {
  const dir = tempDir()
  try {
    let now = 1_000
    const h = makeHarness()
    h.add('session-live', { title: '直播对话', user: '做高质量视频', assistant: '实时回答', live: true })
    const manager = new RecallManager(h, { cacheFile: path.join(dir, 'index.json'), freshTtlMs: 60_000, now: () => now })
    const early = await manager.search('做高质量视频')
    assert.equal(early.indexing, true)
    await settle(manager)
    const ready = await manager.search('做高质量视频')
    assert.equal(ready.indexing, false)
    assert.ok(ready.results.length >= 1)
    const liveReads = h.reads
    now = 2_000
    await manager.kickRefresh({ maxAgeMs: 0 })
    assert.equal(h.reads, liveReads + 1, 'a live session is re-read even if its revision is unchanged')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('every observation lease is disposed through the real Symbol.dispose protocol', async () => {
  const dir = tempDir()
  try {
    const h = makeHarness()
    h.add('session-a', { title: 'A', user: '做高质量视频', assistant: '答复 A' })
    h.add('session-b', { title: 'B', user: '另一个问题', assistant: '答复 B' })
    h.add('session-c', { title: 'C', user: '第三个问题', assistant: '答复 C' })
    const manager = new RecallManager(h, { cacheFile: path.join(dir, 'index.json'), freshTtlMs: 60_000 })
    manager.ensureStarted()
    await settle(manager)
    assert.equal(h.activeLeases, 0, 'no lease may remain pinned after the first index')
    assert.equal(h.disposedLeases, 3)
    await manager.kickRefresh({ maxAgeMs: 0 })
    assert.equal(h.activeLeases, 0)
    await manager.kickRefresh({ force: true, maxAgeMs: 0 })
    assert.equal(h.activeLeases, 0)
    assert.equal(h.disposedLeases, 6)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
