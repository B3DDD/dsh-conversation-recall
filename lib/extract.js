/**
 * Extract only the user-visible conversation text from first-party DSH
 * session events. This is intentionally narrow: system prompts, reasoning,
 * tool calls/results, developer messages and subagent internals never enter
 * the searchable index.
 */

const FALLBACK_TITLE_LIMIT = 44

/**
 * @param {unknown} value
 * @returns {string}
 */
function inline(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Extract text blocks from a session message content array. A plain string is
 * accepted for robustness against older fixture shapes, but objects without
 * `type: 'text'` are ignored.
 * @param {unknown} content
 * @returns {string}
 */
export function contentToText(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      const text = block.text.trim()
      if (text !== '') parts.push(text)
    }
  }
  return parts.join('\n').trim()
}

/**
 * Derive a short, readable title from the first message when a conversation
 * has no explicit session/title event. This is a display label only; it is
 * never required for matching.
 * @param {Array<{role: string, text: string}>} messages
 * @returns {string}
 */
export function deriveTitle(messages) {
  const first = messages.find(message => message.role === 'user') ?? messages[0]
  if (!first) return '未命名对话'
  const line = String(first.text ?? '')
    .split(/\r?\n/)
    .map(part => part.replace(/^[\s#>*`\-]+/, '').replace(/\s+/g, ' ').trim())
    .find(Boolean)
  if (!line) return '未命名对话'
  const points = Array.from(line)
  return points.length > FALLBACK_TITLE_LIMIT
    ? points.slice(0, FALLBACK_TITLE_LIMIT).join('') + '…'
    : line
}

/**
 * @param {readonly any[]} events
 * @returns {{ title: string, messages: Array<{role: 'user'|'assistant', seq: number, time: number, text: string}>, updatedAt: number }}
 */
export function extractSession(events) {
  let title = ''
  let latestTime = 0
  const messages = []
  if (!Array.isArray(events)) return { title: '未命名对话', messages, updatedAt: 0 }

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    if (!event || typeof event !== 'object') continue
    const time = Number(event.time)
    if (Number.isFinite(time) && time > latestTime) latestTime = time
    if (event.type === 'session/title') {
      const candidate = inline(event.data?.title)
      if (candidate !== '') title = candidate
      continue
    }
    if (event.type !== 'user/message' && event.type !== 'assistant/message') continue
    // Only append-origin surface events are part of the visible human
    // transcript. Replacements (for example compaction copies) are model-only.
    if (event.surfaceOp !== 'append') continue
    const role = event.type === 'user/message' ? 'user' : 'assistant'
    // DSH also stores injected context, relayed agent messages and tool output
    // in user-role events. Only source.kind === 'user' is a human message that
    // Chat renders as the user's bubble; the other kinds render as compact
    // context rows and must not masquerade as searchable conversation snippets.
    if (role === 'user' && event.data?.source?.kind !== 'user') continue
    const content = role === 'user' ? event.data?.content : event.data?.message?.content
    const text = contentToText(content)
    if (text === '') continue
    messages.push({
      role,
      seq: Number.isFinite(Number(event.seq)) ? Number(event.seq) : index,
      time: Number.isFinite(time) ? time : 0,
      text,
    })
  }

  return {
    title: title || deriveTitle(messages),
    messages,
    updatedAt: latestTime,
  }
}
