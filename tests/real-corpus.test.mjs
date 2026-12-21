import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { extractSession } from '../lib/extract.js'
import { prepareCorpus, searchConversations } from '../lib/search.js'

const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
const sessionsRoot = path.join(home, 'sessions')
const workspaceFile = path.join(home, 'storages', 'workspace.json')
const available = fs.existsSync(sessionsRoot) && fs.existsSync(workspaceFile)

function loadRealCorpus() {
  const workspace = JSON.parse(fs.readFileSync(workspaceFile, 'utf8'))
  const archived = new Set(workspace.global?.archivedSessionIds ?? [])
  const workspaceTitles = new Map()
  for (const row of Object.values(workspace.tables?.workspaces ?? {})) {
    for (const id of row.sessionIds ?? []) workspaceTitles.set(id, row.title)
  }
  const docs = []
  for (const directory of fs.readdirSync(sessionsRoot)) {
    for (const sessionId of fs.readdirSync(path.join(sessionsRoot, directory))) {
      const file = path.join(sessionsRoot, directory, sessionId, 'session.v4.jsonl.zstd')
      if (!fs.existsSync(file)) continue
      let text
      try { text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8') } catch { continue }
      const lines = text.split('\n').filter(Boolean)
      let header
      try { header = JSON.parse(lines[0]) } catch { continue }
      if (header.origin === 'subagent') continue
      const events = []
      for (const line of lines.slice(1)) {
        try { events.push(JSON.parse(line)) } catch { /* tolerate an incomplete tail */ }
      }
      const extracted = extractSession(events)
      if (extracted.messages.length === 0) continue
      docs.push({
        id: sessionId,
        title: extracted.title,
        workspace: workspaceTitles.get(sessionId) ?? '未归属工作区',
        archived: archived.has(sessionId),
        createdAt: header.createdAt,
        updatedAt: extracted.updatedAt || header.createdAt,
        messages: extracted.messages,
      })
    }
  }
  return prepareCorpus(docs)
}

test('real local corpus: archive-aware fuzzy search is fast and returns grounded evidence', { skip: !available, timeout: 120_000 }, () => {
  const docs = loadRealCorpus()
  if (docs.length === 0) return
  assert.ok(docs.some(d => d.archived), 'the real corpus should contain archived sessions')
  const started = Date.now()
  const result = searchConversations(docs, '自动化视频工作流')
  const elapsed = Date.now() - started
  assert.ok(result.results.length > 0, 'a topic present in the real corpus should be recalled')
  assert.ok(elapsed < 5000, `search should stay interactive (took ${elapsed} ms)`)
  assert.ok(result.results.some(item => item.snippets.some(snippet => snippet.highlights.length > 0)))
  assert.ok(result.counts.all === result.counts.active + result.counts.archived)
  for (const item of result.results) {
    assert.equal(docs.find(doc => doc.id === item.id).archived, item.archived)
    for (const snippet of item.snippets) {
      for (const [start, end] of snippet.highlights) {
        assert.ok(start >= 0 && end <= snippet.text.length && end > start)
      }
    }
  }
})

test('real local corpus: the user example has a strong local hit when present', { skip: !available, timeout: 120_000 }, () => {
  const docs = loadRealCorpus()
  if (docs.length === 0) return
  const result = searchConversations(docs, '做高质量视频')
  if (result.results.length === 0) return
  const top = result.results[0]
  assert.ok(top.score >= 0.5)
  assert.ok(top.snippets[0].text.includes('高质量视频'))
  assert.ok(top.snippets[0].highlights.length > 0)
})
