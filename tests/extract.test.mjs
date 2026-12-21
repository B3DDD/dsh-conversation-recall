import test from 'node:test'
import assert from 'node:assert/strict'
import { contentToText, deriveTitle, extractSession } from '../lib/extract.js'

test('contentToText keeps only text blocks', () => {
  assert.equal(contentToText([
    { type: 'text', text: ' 第一段 ' },
    { type: 'reasoning', text: '不应进入索引的推理' },
    { type: 'tool-call', name: 'search', arguments: '{"q":"视频"}' },
    { type: 'text', text: '第二段' },
  ]), '第一段\n第二段')
  assert.equal(contentToText('plain'), 'plain')
  assert.equal(contentToText(null), '')
})

test('extractSession collects user and assistant text, not hidden events', () => {
  const events = [
    { type: 'session/title', seq: 0, time: 10, data: { title: '早期标题' } },
    {
      type: 'user/message', seq: 1, time: 20,
      data: { content: [{ type: 'text', text: '如何做高质量视频' }, { type: 'reasoning', text: '隐藏' }] },
    },
    { type: 'system/message', seq: 2, time: 21, data: { message: { content: [{ type: 'text', text: '系统提示里的视频关键词' }] } } },
    { type: 'tool/call', seq: 3, time: 22, data: { name: 'web_search', arguments: '{"query":"高质量视频"}' } },
    {
      type: 'assistant/message', seq: 4, time: 23,
      data: { message: { content: [{ type: 'text', text: '可以按工作流拆分。' }, { type: 'reasoning', text: '推理' }] }, stream: [] },
    },
    { type: 'tool/result', seq: 5, time: 24, data: { message: { content: [{ type: 'text', text: '工具输出里的视频' }] } } },
    { type: 'session/title', seq: 6, time: 25, data: { title: '最终标题' } },
  ]
  const out = extractSession(events)
  assert.equal(out.title, '最终标题')
  assert.equal(out.updatedAt, 25)
  assert.deepEqual(out.messages, [
    { role: 'user', seq: 1, time: 20, text: '如何做高质量视频' },
    { role: 'assistant', seq: 4, time: 23, text: '可以按工作流拆分。' },
  ])
  const all = JSON.stringify(out)
  assert.equal(all.includes('隐藏'), false)
  assert.equal(all.includes('系统提示'), false)
  assert.equal(all.includes('工具输出'), false)
})

test('missing or empty titles fall back to a compact first-user-message label', () => {
  const out = extractSession([
    { type: 'user/message', seq: 1, time: 1, data: { content: [{ type: 'text', text: '# 帮我找找\n\n之前做过的高质量视频工作流，以及自动化脚本。' }] } },
    { type: 'assistant/message', seq: 2, time: 2, data: { message: { content: [{ type: 'text', text: '好的。' }] } } },
  ])
  assert.equal(out.title, '帮我找找')
  assert.equal(out.messages.length, 2)
  assert.equal(out.messages[0].role, 'user')
  assert.equal(out.messages[0].seq, 1)
  assert.equal(deriveTitle([{ role: 'user', text: 'x'.repeat(80) }]), 'x'.repeat(44) + '…')
  assert.equal(deriveTitle([]), '未命名对话')
})

test('empty sessions are safe and carry no synthetic conversation text', () => {
  const out = extractSession([])
  assert.equal(out.title, '未命名对话')
  assert.deepEqual(out.messages, [])
  assert.equal(out.updatedAt, 0)
})
