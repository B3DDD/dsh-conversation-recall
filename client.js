/* global window, document, navigator, fetch, AbortController, URLSearchParams */
/**
 * dsh-conversation-recall — Web client entry.
 *
 * This file is a self-contained browser module for DSH's module loader. It
 * intentionally imports nothing except the host-provided React module: no
 * Harness client package, no CDN, no external font or image.
 */
window.__ModuleLoader__.load({
  id: 'dsh-conversation-recall',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const API = '/conversation-recall/api'
    const TITLE = '全对话历史模糊搜索'
    const EMPTY_COUNTS = { all: 0, active: 0, archived: 0 }
    const INTENT_STORAGE_KEY = 'dsh.conversationRecall.intent.v1'
    const HISTORY_STORAGE_KEY = 'dsh.conversationRecall.history.v1'
    const HISTORY_MAX_QUERIES = 12
    const HISTORY_MAX_OPENED = 8
    const HOT_ROTATE_MS = 4500
    const HOT_PAGE_SIZE = 3
    const HOT_DEFAULT_TERMS = Object.freeze(['做高质量视频', '做视频', '自动化工作流', '那次的报错', '视频脚本', '总结提纲'])
    const JUMP_TIMEOUT_MS = 22000
    const JUMP_POLL_MS = 60
    const JUMP_SETTLE_MS = 650
    const JUMP_HIGHLIGHT_MS = 2800
    const JUMP_IGNORED_TEXT = /[\s\p{P}\p{S}]/u
    const CHAT_VIEW_LABELS = Object.freeze(['对话', 'Chat', '聊天', 'チャット', '대화', 'Conversación', 'Conversa', 'Чат'])
    const IDLE_SEARCH = {
      phase: 'idle',
      query: '',
      scope: 'all',
      results: [],
      counts: EMPTY_COUNTS,
      tookMs: 0,
      indexing: false,
      truncated: false,
      intent: null,
      error: null,
    }
    const IS_MAC = (() => {
      try { return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '') } catch { return false }
    })()
    const SHORTCUT = IS_MAC ? '⌘ ⇧ K' : 'Ctrl ⇧ K'
    const DATE_FORMATTER = (() => {
      try { return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }) } catch { return null }
    })()

    // One tiny shared store connects the sidebar launcher and the overlay host
    // without adding a state library or owning another application root.
    const openStore = { open: false, listeners: new Set() }
    function setOpen(next) {
      if (openStore.open === next) return
      openStore.open = next
      for (const listener of [...openStore.listeners]) listener()
    }
    function useOpen() {
      const [open, setLocalOpen] = useState(openStore.open)
      useEffect(() => {
        const listener = () => setLocalOpen(openStore.open)
        openStore.listeners.add(listener)
        setLocalOpen(openStore.open)
        return () => { openStore.listeners.delete(listener) }
      }, [])
      return open
    }

    const ICON_PATHS = {
      search: ['M10.8 17.8a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z', 'm15.9 15.9 4.4 4.4'],
      close: ['m6 6 12 12', 'M18 6 6 18'],
      refresh: ['M20 11a8 8 0 0 0-14.9-3', 'M4.2 4.2v4.1h4.1', 'M4 13a8 8 0 0 0 14.9 3', 'M19.8 19.8v-4.1h-4.1'],
      arrowRight: ['M4.5 12h15', 'm13.5 6 6 6-6 6'],
      arrowUpRight: ['M7 17 17 7', 'M8.2 7H17v8.8'],
      folder: ['M3.5 7.5A2.5 2.5 0 0 1 6 5h3l2 2h7a2.5 2.5 0 0 1 2.5 2.5v6A2.5 2.5 0 0 1 18 18H6a2.5 2.5 0 0 1-2.5-2.5Z'],
      archive: ['M4 7.5h16v12H4z', 'M3 4h18v3.5H3z', 'M9.5 11.5h5'],
      shield: ['M12 3 5 6v5c0 4.3 2.8 7.6 7 10 4.2-2.4 7-5.7 7-10V6Z', 'm9 12 2.1 2.1L15.2 10'],
      info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 11v5.2', 'M12 7.5h.01'],
      chevronDown: ['m6 9 6 6 6-6'],
      archiveSearch: [
        'M4 6.7A2.7 2.7 0 0 1 6.7 4h8.1a2.7 2.7 0 0 1 2.7 2.7v6.8',
        'M4 6.7v8.6A2.7 2.7 0 0 0 6.7 18h4.8',
        'M7.6 8.6h7.6', 'M7.6 12h4.3',
        'M20.6 17a3.9 3.9 0 1 0-7.8 0 3.9 3.9 0 0 0 7.8 0Z',
        'm19.4 19.3 2.1 2.1',
      ],
    }

    function Icon({ name, size = 18, className = '' }) {
      const paths = ICON_PATHS[name] || []
      return h('svg', {
        className: `cr-icon${className ? ' ' + className : ''}`,
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, paths.map((d, index) => h('path', { key: index, d })))
    }

    function HeaderMark() {
      return h('svg', {
        className: 'cr-mark',
        width: 36, height: 36, viewBox: '0 0 36 36', fill: 'none',
        'aria-hidden': 'true', focusable: 'false',
      },
      h('rect', { x: 4.5, y: 5, width: 22.5, height: 25.5, rx: 5.5, fill: 'var(--cr-primary-soft)', stroke: 'currentColor', strokeWidth: 1.4 }),
      h('path', { d: 'M10.5 12.4h10.5M10.5 16.8h7.2M10.5 21.2h4.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
      h('circle', { cx: 24.3, cy: 23.4, r: 5.7, fill: 'var(--cr-bg)', stroke: 'currentColor', strokeWidth: 1.6 }),
      h('path', { d: 'm28.4 27.6 3 3', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' }),
      h('circle', { cx: 24.3, cy: 23.4, r: 1.65, fill: 'var(--cr-warm)' }))
    }

    function readJson(response) {
      return response.json().then((data) => {
        if (!response.ok) {
          const message = data && data.error && data.error.message ? data.error.message : '请求没有成功，请稍后重试'
          const error = new Error(message)
          error.code = data && data.error && data.error.code
          throw error
        }
        return data
      }).catch((error) => {
        if (error && typeof error.message === 'string' && error.code) throw error
        if (error && error.name === 'SyntaxError') throw new Error('服务返回了无法读取的内容')
        throw error
      })
    }

    function formatCount(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return '0'
      try { return number.toLocaleString('zh-CN') } catch { return String(number) }
    }

    function formatDate(milliseconds) {
      const value = Number(milliseconds)
      if (!Number.isFinite(value) || value <= 0) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      try {
        if (DATE_FORMATTER) return DATE_FORMATTER.format(date)
        return date.toLocaleDateString()
      } catch { return '' }
    }

    function hasSearchableText(value) {
      try { return String(value).replace(/[\s\p{P}\p{S}]+/gu, '') !== '' } catch { return String(value).trim() !== '' }
    }

    function abortReason(signal, fallback = '定位已取消') {
      return signal && signal.reason instanceof Error ? signal.reason : Object.assign(new Error(fallback), { name: 'AbortError' })
    }

    function throwIfAborted(signal) {
      if (signal && signal.aborted) throw abortReason(signal)
    }

    function waitForJump(milliseconds, signal) {
      return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
          reject(abortReason(signal))
          return
        }
        let timer = null
        const onAbort = () => {
          clearTimeout(timer)
          if (signal) signal.removeEventListener('abort', onAbort)
          reject(abortReason(signal))
        }
        timer = setTimeout(() => {
          if (signal) signal.removeEventListener('abort', onAbort)
          resolve()
        }, Math.max(0, milliseconds))
        if (signal) signal.addEventListener('abort', onAbort, { once: true })
      })
    }

    // Chat nodes use the Conversation engine's stable Context key:
    // `${kind.length}:${kind}${definitionLocalId}`. A user message's local id
    // is its durable message id; an assistant step's local id is turn:step.
    // These keys are read from a conversation node's data-chat-node-key.
    function anchorKeyFromEvent(event) {
      if (!event || typeof event !== 'object') return ''
      const data = event.data && typeof event.data === 'object' ? event.data : {}
      if (event.type === 'user/message') {
        const id = data.id
        if ((typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id))) {
          return `${'input-message'.length}:input-message${String(id)}`
        }
      }
      if (event.type === 'assistant/message') {
        const turn = data.turn
        const step = data.step
        if (Number.isSafeInteger(turn) && turn >= 0 && Number.isSafeInteger(step) && step >= 0) {
          return `${'assistant-step'.length}:assistant-step${turn}:${step}`
        }
      }
      return ''
    }

    function compactForJump(value) {
      let compact = ''
      for (const character of String(value ?? '')) {
        if (!JUMP_IGNORED_TEXT.test(character)) compact += character
      }
      return compact
    }

    // Try the whole visible excerpt first. Markdown syntax, links and code
    // render differently from their stored source, so also try compact
    // windows around the highlighted query terms as progressively weaker
    // text anchors. The message node itself remains the final fallback.
    function jumpTextCandidates(snippet) {
      const text = String(snippet && snippet.text ? snippet.text : '')
      const candidates = []
      const add = (value) => {
        const compact = compactForJump(value)
        if (compact.length >= 2 && !candidates.includes(compact)) candidates.push(compact)
      }
      add(text)
      const highlights = (Array.isArray(snippet && snippet.highlights) ? snippet.highlights : [])
        .filter(range => Array.isArray(range) && Number.isFinite(Number(range[0])) && Number.isFinite(Number(range[1])))
        .map(range => [Math.max(0, Math.trunc(Number(range[0]))), Math.max(0, Math.trunc(Number(range[1])))])
        .filter(range => range[1] > range[0] && range[0] < text.length)
        .sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))
      for (const range of highlights.slice(0, 3)) {
        const start = Math.min(text.length, range[0])
        const end = Math.min(text.length, range[1])
        add(text.slice(Math.max(0, start - 32), Math.min(text.length, end + 48)))
        add(text.slice(start, end))
      }
      return candidates
    }

    function buildJumpTextIndex(root) {
      const positions = []
      let compact = ''
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement
          if (!parent) return NodeFilter.FILTER_REJECT
          if (parent.closest('button, script, style, textarea, noscript, [aria-hidden="true"], [data-conversation-recall-ignore]')) {
            return NodeFilter.FILTER_REJECT
          }
          return NodeFilter.FILTER_ACCEPT
        },
      })
      while (walker.nextNode()) {
        const node = walker.currentNode
        let offset = 0
        for (const character of node.data) {
          const length = character.length
          if (!JUMP_IGNORED_TEXT.test(character)) {
            compact += character
            positions.push([node, offset, length])
          }
          offset += length
        }
      }
      return { compact, positions }
    }

    function findJumpTextRange(root, snippet) {
      const index = buildJumpTextIndex(root)
      if (index.compact === '') return null
      for (const needle of jumpTextCandidates(snippet)) {
        let from = 0
        while (from <= index.compact.length - needle.length) {
          const at = index.compact.indexOf(needle, from)
          if (at < 0) break
          const start = index.positions[at]
          const end = index.positions[at + needle.length - 1]
          if (start && end && start[0].isConnected && end[0].isConnected) {
            try {
              const range = root.ownerDocument.createRange()
              range.setStart(start[0], start[1])
              range.setEnd(end[0], end[1] + end[2])
              return range
            } catch { /* try another occurrence or a weaker anchor */ }
          }
          from = at + Math.max(1, needle.length)
        }
      }
      return null
    }

    function firstJumpRect(range) {
      if (!range) return null
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) return rect
      }
      const rect = range.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 ? rect : null
    }

    function scrollJumpRange(range, outerScroller) {
      if (!range || !outerScroller) return
      let anchor = range.startContainer
      if (anchor && anchor.nodeType !== 1) anchor = anchor.parentElement
      if (!anchor) return
      const chain = []
      for (let current = anchor; current; current = current.parentElement) {
        chain.push(current)
        if (current === outerScroller) break
      }
      for (const current of chain) {
        if (current !== outerScroller) {
          if (current.scrollHeight <= current.clientHeight + 1) continue
          let overflow = ''
          try { overflow = window.getComputedStyle(current).overflowY } catch { /* assume non-scrolling */ }
          if (!/(auto|scroll|overlay)/.test(overflow)) continue
        } else if (current.scrollHeight <= current.clientHeight + 1) {
          continue
        }
        const rect = firstJumpRect(range)
        if (!rect) return
        const box = current.getBoundingClientRect()
        const target = current.scrollTop + (rect.top - box.top) - Math.max(12, (current.clientHeight - rect.height) / 2)
        current.scrollTop = Math.max(0, Math.min(current.scrollHeight - current.clientHeight, target))
      }
    }

    function jumpTargetVisible(range, target, scroller) {
      if (!target || !target.isConnected || !scroller) return false
      const box = scroller.getBoundingClientRect()
      const rect = range ? firstJumpRect(range) : target.getBoundingClientRect()
      if (!rect) return false
      return rect.bottom > box.top + 2 && rect.top < box.bottom - 2
    }

    function revealJumpTarget(target) {
      let changed = false
      let hidden = target.closest('[hidden]')
      while (hidden) {
        hidden.dispatchEvent(new Event('beforematch'))
        changed = true
        hidden = hidden.parentElement ? hidden.parentElement.closest('[hidden]') : null
      }
      return changed
    }

    function switchConversationToChat(root) {
      const panel = root.closest('[data-phase]') || root.parentElement
      if (!panel) return
      const tabs = [...panel.querySelectorAll('[data-conversation-tabs] [role="tab"]')]
      if (tabs.length === 0) return
      const labelOf = tab => String(tab.textContent || '').trim()
      const tab = tabs.find(item => CHAT_VIEW_LABELS.includes(labelOf(item))) || tabs[0]
      if (tab && tab.getAttribute('aria-selected') !== 'true') {
        try { tab.click() } catch { /* the next poll will try again */ }
      }
    }

    let clearJumpHighlight = null

    function highlightJumpTarget(target) {
      if (!target || !target.style) return
      if (clearJumpHighlight) clearJumpHighlight()
      const previous = {
        outline: target.style.outline,
        outlineOffset: target.style.outlineOffset,
        borderRadius: target.style.borderRadius,
      }
      target.style.outline = '2px solid var(--dsw-alias-brand-primary, #315d93)'
      target.style.outlineOffset = '5px'
      target.style.borderRadius = '10px'
      const clear = () => {
        if (target.style) {
          target.style.outline = previous.outline
          target.style.outlineOffset = previous.outlineOffset
          target.style.borderRadius = previous.borderRadius
        }
        if (clearJumpHighlight === clear) clearJumpHighlight = null
      }
      clearJumpHighlight = clear
      setTimeout(clear, JUMP_HIGHLIGHT_MS)
    }

    async function settleJumpTarget(target, snippet, signal, knownRange) {
      const scroller = target.closest('[data-conversation-scroll]')
      if (!scroller) return false
      let range = knownRange === undefined ? findJumpTextRange(target, snippet) : knownRange
      for (let attempt = 0; attempt < 3; attempt += 1) {
        throwIfAborted(signal)
        if (range && range.startContainer.isConnected) {
          scrollJumpRange(range, scroller)
        } else {
          range = null
          target.scrollIntoView({ block: 'center', inline: 'nearest' })
        }
        await waitForJump(120, signal)
        if (!jumpTargetVisible(range, target, scroller)) continue
        await waitForJump(JUMP_SETTLE_MS, signal)
        if (jumpTargetVisible(range, target, scroller)) {
          highlightJumpTarget(target)
          return true
        }
      }
      if (range) {
        // A text-accurate anchor can be unavailable when Markdown turns stored
        // source into links or other transformed content. Still land on the
        // matched message rather than giving up the whole jump.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          throwIfAborted(signal)
          target.scrollIntoView({ block: 'center', inline: 'nearest' })
          await waitForJump(120, signal)
          if (!jumpTargetVisible(null, target, scroller)) continue
          await waitForJump(JUMP_SETTLE_MS, signal)
          if (jumpTargetVisible(null, target, scroller)) {
            highlightJumpTarget(target)
            return true
          }
        }
      }
      return false
    }

    async function waitForConversationTarget(sessionId, anchorKey, snippet, signal) {
      const triedReveal = new WeakSet()
      let lastTabAttempt = 0
      for (;;) {
        throwIfAborted(signal)
        const roots = [...document.querySelectorAll('[data-conversation-session]')]
          .filter(root => root.getAttribute('data-conversation-session') === String(sessionId))
        if (roots.length > 0) {
          if (!roots.some(root => root.querySelector('[data-chat-flow]')) && Date.now() - lastTabAttempt > 400) {
            lastTabAttempt = Date.now()
            switchConversationToChat(roots[0])
          }
          for (const root of roots) {
            const targets = []
            for (const node of root.querySelectorAll('[data-chat-node-key]')) {
              if (node.getAttribute('data-chat-node-key') === anchorKey) targets.push(node)
            }
            if (targets.length === 0) continue
            let waitingForReveal = false
            for (const target of targets) {
              const hidden = target.closest('[hidden]')
              if (hidden) {
                if (!triedReveal.has(hidden)) {
                  triedReveal.add(hidden)
                  try { hidden.dispatchEvent(new Event('beforematch')) } catch { /* React owns the actual state change */ }
                }
                waitingForReveal = true
              }
            }
            if (waitingForReveal) break
            const visible = targets.filter(target => target.getClientRects().length > 0)
            if (visible.length === 0) break
            // A reasoning row and its final answer can share the same chat-node
            // key as separate grouped parts. Prefer the part that actually
            // contains this snippet; only fall back to the main response row
            // when transformed Markdown makes text mapping impossible.
            const ranked = visible.map(target => ({ target, range: findJumpTextRange(target, snippet) }))
            const isMainResponse = item => {
              const part = item.target.getAttribute('data-chat-group-part')
              return part === null || part === 'response'
            }
            const preferred = ranked.find(item => item.range && isMainResponse(item))
              || ranked.find(item => item.range)
              || ranked.find(isMainResponse)
              || ranked[0]
            if (preferred && await settleJumpTarget(preferred.target, snippet, signal, preferred.range ?? null)) return
            break
          }
        }
        await waitForJump(JUMP_POLL_MS, signal)
      }
    }

    async function locateConversationSnippet(sessionId, snippet, options = {}) {
      const sessions = typeof options.getSessions === 'function' ? options.getSessions() : options.sessions
      if (!sessions || typeof sessions.using !== 'function') throw new Error('DSH 的会话服务暂时不可用')
      const seq = Number(snippet && snippet.seq)
      if (!Number.isSafeInteger(seq) || seq < 0) throw new Error('这条片段缺少可定位的消息位置')
      const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : JUMP_TIMEOUT_MS
      const stop = new AbortController()
      const timer = setTimeout(() => {
        stop.abort(new Error('定位超时：对话仍在加载，请稍后再试。'))
      }, timeoutMs)
      const outer = options.signal
      const relay = () => {
        if (!stop.signal.aborted) stop.abort(abortReason(outer, '定位已取消'))
      }
      if (outer) {
        if (outer.aborted) relay()
        else outer.addEventListener('abort', relay, { once: true })
      }
      try {
        await sessions.using(sessionId, {
          source: 'conversationRecallJump',
          connection: true,
          signal: stop.signal,
        }, async (reference) => {
          const session = reference.binding.session
          let event = null
          for (;;) {
            throwIfAborted(stop.signal)
            const snapshot = session.getSnapshot()
            if (!snapshot || snapshot.openState === 'error') {
              throw new Error((snapshot && snapshot.openError && snapshot.openError.message) || '无法打开这个对话。')
            }
            if (snapshot.openState === 'open') {
              const entries = reference.binding.eventSource.getSnapshot().entries
              for (const entry of entries) {
                if (entry && entry.event && entry.event.seq === seq) {
                  event = entry.event
                  break
                }
              }
              if (event) break
              if (snapshot.hasMore) {
                if (!snapshot.loadingOlder) await session.loadThrough(seq)
              } else {
                throw new Error('没有在当前对话历史中找到这条消息。')
              }
            }
            await waitForJump(JUMP_POLL_MS, stop.signal)
          }
          if ((snippet.role === 'user' && event.type !== 'user/message')
            || (snippet.role === 'assistant' && event.type !== 'assistant/message')) {
            throw new Error('这条片段与当前对话中的消息类型不一致。')
          }
          const anchorKey = anchorKeyFromEvent(event)
          if (anchorKey === '') throw new Error('当前 DSH 的对话结构无法定位到这条消息。')
          await waitForConversationTarget(sessionId, anchorKey, snippet, stop.signal)
        })
      } finally {
        clearTimeout(timer)
        if (outer) outer.removeEventListener('abort', relay)
      }
    }

    function readStoredIntent() {
      try { return globalThis.localStorage && globalThis.localStorage.getItem(INTENT_STORAGE_KEY) === '1' } catch { return false }
    }

    function writeStoredIntent(value) {
      try { if (globalThis.localStorage) globalThis.localStorage.setItem(INTENT_STORAGE_KEY, value ? '1' : '0') } catch { /* storage is optional */ }
    }

    function cleanHistoryText(value, maxLength) {
      return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength)
    }

    function readStoredHistory() {
      const empty = { queries: [], opened: [], heat: {} }
      try {
        const parsed = JSON.parse(globalThis.localStorage ? globalThis.localStorage.getItem(HISTORY_STORAGE_KEY) || 'null' : 'null')
        if (!parsed || typeof parsed !== 'object') return empty
        const queries = []
        for (const item of Array.isArray(parsed.queries) ? parsed.queries : []) {
          const query = cleanHistoryText(item, 100)
          if (query !== '' && !queries.includes(query)) queries.push(query)
          if (queries.length >= HISTORY_MAX_QUERIES) break
        }
        const opened = []
        for (const item of Array.isArray(parsed.opened) ? parsed.opened : []) {
          if (!item || typeof item !== 'object') continue
          const title = cleanHistoryText(item.title, 120)
          if (title === '') continue
          const workspace = cleanHistoryText(item.workspace, 60)
          if (opened.some(existing => existing.title === title && existing.workspace === workspace)) continue
          opened.push({ title, workspace })
          if (opened.length >= HISTORY_MAX_OPENED) break
        }
        const heat = {}
        if (parsed.heat && typeof parsed.heat === 'object') {
          for (const [key, value] of Object.entries(parsed.heat)) {
            const text = cleanHistoryText(key, 100)
            const count = Math.min(99, Math.floor(Number(value) || 0))
            if (text !== '' && count > 0 && queries.includes(text)) heat[text] = count
          }
        }
        for (const query of queries) if (!(query in heat)) heat[query] = 1
        return { queries, opened, heat }
      } catch { return empty }
    }

    function writeStoredHistory(history) {
      try { if (globalThis.localStorage) globalThis.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history)) } catch { /* storage is optional */ }
    }

    function historyRequestPayload(history, currentQuery) {
      const normalizedCurrent = cleanHistoryText(currentQuery, 100).toLowerCase()
      return {
        queries: history.queries.filter(query => query.trim().toLowerCase() !== normalizedCurrent).slice(0, 8),
        opened: history.opened.slice(0, 6).map(item => ({ title: item.title, workspace: item.workspace })),
      }
    }

    function limitQueryForIntent(value) {
      const points = Array.from(String(value ?? ''))
      return points.length > 200 ? points.slice(0, 200).join('') : points.join('')
    }

    function quoteHotTerm(value) {
      return `“${String(value ?? '')}”`
    }

    // Record one search phrase and its repeated-use heat. Legacy histories
    // (plain string arrays) start at heat 1 and remain readable.
    function addHistoryQuery(history, rawQuery) {
      const query = cleanHistoryText(rawQuery, 100)
      const previous = history && typeof history === 'object' ? history : {}
      if (query === '') return { queries: [], opened: [], heat: {}, ...previous }
      const previousQueries = Array.isArray(previous.queries) ? previous.queries : []
      const queries = [query, ...previousQueries.filter(item => item !== query)].slice(0, HISTORY_MAX_QUERIES)
      const oldHeat = previous.heat && typeof previous.heat === 'object' ? previous.heat : {}
      const heat = {}
      for (const item of queries) heat[item] = Math.max(1, Math.min(99, Math.floor(Number(oldHeat[item]) || 1)))
      heat[query] = Math.min(99, Math.max(0, Math.floor(Number(oldHeat[query]) || 0)) + 1)
      return { ...previous, queries, opened: Array.isArray(previous.opened) ? previous.opened : [], heat }
    }

    // Pick the hot-word pool from the user's own search history. History
    // terms outrank examples; examples only fill gaps when there are fewer
    // than three real terms (or when there is no history yet). The returned
    // terms are always enough for three visible cards and a rolling window.
    function deriveHotTerms(history) {
      const queries = Array.isArray(history?.queries) ? history.queries : []
      const heat = history?.heat && typeof history.heat === 'object' ? history.heat : {}
      const ranked = []
      const seen = new Set()
      for (let index = 0; index < queries.length; index++) {
        const text = cleanHistoryText(queries[index], 100)
        const length = Array.from(text).length
        if (length < 2 || length > 28 || !/[\p{L}\p{N}]/u.test(text)) continue
        const key = text.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        const count = Math.max(1, Math.min(99, Math.floor(Number(heat[text]) || 1)))
        ranked.push({ text, source: 'history', count, order: index })
      }
      ranked.sort((left, right) => right.count - left.count || left.order - right.order)
      const terms = ranked.map(({ text, source, count }) => ({ text, source, count }))
      const historyCount = terms.length
      const desired = historyCount === 0 ? HOT_DEFAULT_TERMS.length : Math.max(HOT_PAGE_SIZE, historyCount)
      for (const text of HOT_DEFAULT_TERMS) {
        if (terms.length >= desired) break
        if (seen.has(text.toLowerCase())) continue
        seen.add(text.toLowerCase())
        terms.push({ text, source: 'example', count: 0 })
      }
      for (const text of HOT_DEFAULT_TERMS) {
        if (terms.length >= HOT_PAGE_SIZE) break
        if (terms.some(term => term.text === text)) continue
        terms.push({ text, source: 'example', count: 0 })
      }
      return { terms, historyCount, totalCount: terms.length }
    }

    function statusLabel(status) {
      if (!status) return '正在连接本地索引…'
      if (status.phase === 'loading') {
        return status.total > 0 ? `正在整理档案 ${status.done} / ${status.total}` : '正在整理档案…'
      }
      if (status.phase === 'refreshing') return '正在更新索引…'
      if (status.error) {
        return status.indexedSessions > 0
          ? `更新失败，仍显示上次索引 · ${formatCount(status.indexedSessions)} 个对话`
          : '索引暂时不可用'
      }
      if (status.phase === 'error') return '索引暂时不可用'
      if (status.indexedSessions > 0) {
        const skipped = Number(status.skipped) || 0
        return `已索引 ${formatCount(status.indexedSessions)} 个对话 · ${formatCount(status.archivedSessions)} 个已归档`
          + (skipped > 0 ? ` · 跳过 ${formatCount(skipped)} 个无法读取的对话` : '')
      }
      return '还没有可检索的对话'
    }

    function renderHighlighted(snippet) {
      const text = String(snippet && snippet.text ? snippet.text : '')
      const ranges = Array.isArray(snippet && snippet.highlights) ? snippet.highlights : []
      const nodes = []
      let cursor = 0
      let markIndex = 0
      for (const range of ranges) {
        if (!Array.isArray(range)) continue
        let start = Number(range[0])
        let end = Number(range[1])
        if (!Number.isFinite(start) || !Number.isFinite(end)) continue
        start = Math.max(cursor, Math.min(text.length, Math.trunc(start)))
        end = Math.min(text.length, Math.max(start, Math.trunc(end)))
        if (end <= start) continue
        if (start > cursor) nodes.push(text.slice(cursor, start))
        nodes.push(h('mark', { key: `mark-${markIndex}`, className: 'cr-mark' }, text.slice(start, end)))
        cursor = end
        markIndex += 1
      }
      if (cursor < text.length) nodes.push(text.slice(cursor))
      return nodes
    }

    function EmptyState({ onExample, intentEnabled, hotTerms }) {
      const safeHot = hotTerms && Array.isArray(hotTerms.terms) && hotTerms.terms.length >= HOT_PAGE_SIZE
        ? hotTerms
        : deriveHotTerms(null)
      const terms = safeHot.terms
      const hotSignature = terms.map(term => `${term.source}:${term.text}:${term.count}`).join('\u0000')
      const [offset, setOffset] = useState(0)
      const [userPaused, setUserPaused] = useState(() => {
        try {
          return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        } catch { return false }
      })
      const [pointerPaused, setPointerPaused] = useState(false)
      const pointerPausedRef = useRef(false)
      const pauseForPointer = (value) => {
        pointerPausedRef.current = value
        setPointerPaused(value)
      }

      useEffect(() => { setOffset(0) }, [hotSignature])
      useEffect(() => {
        if (userPaused || pointerPaused || terms.length <= 1) return undefined
        const timer = setInterval(() => {
          if (pointerPausedRef.current) return
          setOffset(value => (value + 1) % terms.length)
        }, HOT_ROTATE_MS)
        return () => clearInterval(timer)
      }, [userPaused, pointerPaused, terms.length, hotSignature])

      const paused = userPaused || pointerPaused
      const visibleTerms = Array.from({ length: HOT_PAGE_SIZE }, (_, slot) => terms[(offset + slot) % terms.length])
      const goNext = () => setOffset(value => (value + 1) % terms.length)

      const card = (term, slotIndex) => {
        const fromHistory = term.source === 'history'
        const label = fromHistory
          ? (term.count > 1 ? `搜索热词 · 出现 ${term.count} 次` : '搜索热词 · 最近搜过')
          : '示例热词 · 搜后更新'
        const hint = fromHistory ? '点一下，按这个词重新搜索' : '这是例子；搜过后会换上你的历史热词'
        const ariaLabel = `${fromHistory ? '用搜索热词' : '用示例热词'}“${term.text}”搜索`
        return h('button', {
          key: `${term.source}-${term.text}`,
          type: 'button',
          className: `cr-example${slotIndex === 0 ? ' cr-example--accent' : ''}`,
          onClick: () => onExample(term.text),
          'aria-label': ariaLabel,
        },
        h('span', { className: 'cr-example-number' }, String(slotIndex + 1).padStart(2, '0')),
        h('span', { className: `cr-example-label${fromHistory ? ' is-hot' : ''}` }, label),
        h('span', { className: 'cr-example-query' }, quoteHotTerm(term.text)),
        h('span', { className: 'cr-example-hint' }, hint),
        h(Icon, { name: 'arrowUpRight', size: 16, className: 'cr-example-arrow' }))
      }

      return h('div', { className: 'cr-empty' },
        h('span', { className: 'cr-empty-folio', 'aria-hidden': 'true' }, '01'),
        h('div', { className: 'cr-empty-heading' },
          h('p', { className: 'cr-empty-kicker' }, '尝试一个片段 / TRY A FRAGMENT'),
          h('h2', null, '从模糊的印象开始')),
        h('p', { className: 'cr-empty-lead' }, '词序不同、少写几个字，也能沿着相近的文字找到旧对话。'),
        h('div', {
          className: 'cr-hot-zone',
          onMouseEnter: () => pauseForPointer(true),
          onMouseLeave: () => pauseForPointer(false),
          onFocusCapture: () => pauseForPointer(true),
          onBlurCapture: (event) => {
            if (!event.currentTarget || !event.currentTarget.contains || !event.currentTarget.contains(event.relatedTarget)) {
              pauseForPointer(false)
            }
          },
        },
        h('div', { className: 'cr-hot-bar' },
          h('p', { className: 'cr-hot-status' },
            h('span', { className: `cr-hot-dot${paused ? ' is-paused' : ''}`, 'aria-hidden': 'true' }),
            h('span', null, safeHot.historyCount > 0 ? '热词 · 按你的搜索历史选出' : '示例热词 · 搜过后换成你的历史热词')),
          h('div', { className: 'cr-hot-controls' },
            h('button', {
              type: 'button', className: 'cr-hot-control', onClick: goNext,
              'aria-label': '下一组搜索热词', title: '手动换一组热词',
            }, '换一组'),
            h('button', {
              type: 'button', className: 'cr-hot-control',
              onClick: () => setUserPaused(value => !value),
              'aria-label': userPaused ? '继续自动轮播热词' : '暂停自动轮播热词',
              title: userPaused ? '继续自动轮播' : '暂停自动轮播（鼠标移入或用键盘聚焦时也会暂停）',
            }, userPaused ? '继续轮播' : '暂停轮播'))),
        h('div', {
          className: 'cr-example-grid',
          key: `${hotSignature}\u0000${offset}`,
          role: 'group',
          'aria-label': '搜索热词，点击可直接搜索',
        }, visibleTerms.map((term, slotIndex) => card(term, slotIndex)))),
        h('div', { className: 'cr-scope-note' },
          h(Icon, { name: 'info', size: 15 }),
          h('span', null, '检索你与助手在对话中写下的文字。系统提示、工具日志和子代理内部对话不会进入索引。')),
        intentEnabled && h('p', { className: 'cr-empty-intent-note' },
          h('span', { className: 'cr-intent-live-dot', 'aria-hidden': 'true' }),
          '意图增强已开启：当前搜索词、最近搜索与最近打开对话的标题/工作区会交给当前 DSH 模型，用来扩展关键词；不发送完整对话正文。'))
    }

    function IntentWaiting({ query }) {
      return h('div', { className: 'cr-wait cr-intent-wait', role: 'status', 'aria-live': 'polite' },
        h('p', { className: 'cr-wait-kicker' }, 'INTENT LENS / 理解意图'),
        h('div', { className: 'cr-wait-head' },
          h('h2', { className: 'cr-wait-title' }, '正在把两个字放回你的语境里'),
          h('span', { className: 'cr-wait-count' }, '当前 DSH 模型')),
        h('div', { className: 'cr-progress is-indeterminate', role: 'progressbar', 'aria-label': '正在理解意图并扩展关键词' },
          h('i', { style: { width: '32%' } })),
        h('p', { className: 'cr-wait-note' }, `正在读「${query}」和最近的搜索、打开记录，再扩展成更贴近你的检索词。不会发送完整对话正文。`))
    }

    function IntentPanel({ intent, onRetry, onClearHistory, canClearHistory }) {
      if (!intent) return null
      if (intent.status === 'error') {
        return h('section', { className: 'cr-intent-panel cr-intent-panel--error', role: 'status', 'aria-label': '意图增强状态' },
          h('div', { className: 'cr-intent-top' },
            h('span', { className: 'cr-intent-kicker' }, '意图透镜 / INTENT LENS'),
            h('span', { className: 'cr-intent-meta' }, '未成功')),
          h('p', { className: 'cr-intent-error-text' }, intent.message || '意图增强暂时不可用，已显示按原词匹配的结果。'),
          h('div', { className: 'cr-intent-error-actions' },
            h('button', { type: 'button', className: 'cr-intent-retry', onClick: onRetry }, '再试一次'),
            canClearHistory && h('button', { type: 'button', className: 'cr-intent-clear', onClick: onClearHistory }, '清除历史')))
      }
      const keywords = Array.isArray(intent.keywords) ? intent.keywords : []
      const modelText = intent.model && typeof intent.model.model === 'string' ? intent.model.model : ''
      const history = intent.historyUsed && typeof intent.historyUsed === 'object' ? intent.historyUsed : {}
      const queryCount = Number(history.queries) || 0
      const openedCount = Number(history.opened) || 0
      return h('section', { className: 'cr-intent-panel', 'aria-label': '意图增强的扩展关键词' },
        h('div', { className: 'cr-intent-top' },
          h('span', { className: 'cr-intent-kicker' }, '意图透镜 / INTENT LENS'),
          h('span', { className: 'cr-intent-meta' }, [modelText, intent.cached ? '已复用推断' : '刚刚推断'].filter(Boolean).join(' · '))),
        h('p', { className: 'cr-intent-summary' }, intent.summary || '模型推测的方向'),
        h('div', { className: 'cr-intent-keywords' },
          h('span', { className: 'cr-intent-keywords-label' }, '扩展关键词'),
          h('div', { className: 'cr-intent-keywords-list' },
            keywords.map((keyword, index) => h('span', { key: keyword, className: 'cr-intent-chip' },
              h('span', { className: 'cr-intent-chip-no', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')),
              keyword)))),
        h('div', { className: 'cr-intent-foot' },
          h('span', null, `参考 ${queryCount} 条近期搜索与 ${openedCount} 个最近打开的标题`),
          Array.isArray(intent.ignoredKeywords) && intent.ignoredKeywords.length > 0 && h('span', {
            className: 'cr-intent-broad',
            title: '这些关键词命中了大部分对话，过于宽泛，因此未参与排序',
          }, `泛词未参与排序：${intent.ignoredKeywords.join('、')}`),
          Number(intent.matched) === 0 && h('span', { className: 'cr-intent-warn' }, '意图词未直接命中，下方为原词结果'),
          canClearHistory && h('button', { type: 'button', className: 'cr-intent-clear', onClick: onClearHistory }, '清除历史')))
    }

    function InitialIndexing({ status }) {
      const done = Number(status && status.done) || 0
      const total = Number(status && status.total) || 0
      const percent = total > 0 ? Math.max(4, Math.min(100, Math.round((done / total) * 100))) : 12
      return h('div', { className: 'cr-wait', role: 'status', 'aria-live': 'polite' },
        h('p', { className: 'cr-wait-kicker' }, 'LOCAL INDEX'),
        h('div', { className: 'cr-wait-head' },
          h('h2', { className: 'cr-wait-title' }, '正在整理你的对话档案'),
          h('span', { className: 'cr-wait-count' }, total > 0 ? `${done} / ${total}` : '准备中…')),
        h('div', {
          className: `cr-progress${total > 0 ? '' : ' is-indeterminate'}`,
          role: 'progressbar',
          'aria-label': '对话索引进度',
          'aria-valuemin': 0,
          'aria-valuemax': total > 0 ? total : 100,
          'aria-valuenow': total > 0 ? done : undefined,
        }, h('i', { style: { width: total > 0 ? `${percent}%` : '32%' } })),
        h('p', { className: 'cr-wait-note' }, '首次整理只读取本地会话中的用户与助手文字。完成后会自动出现结果，这期间你可以继续使用 DSH。'),
        h('div', { className: 'cr-skeleton', 'aria-hidden': 'true' },
          [88, 64, 48].map((width, index) => h('div', {
            key: index, className: 'cr-skel-block',
          },
          h('div', { className: 'cr-skel-line cr-skel-line--title', style: { width: `${width * 0.55}%` } }),
          h('div', { className: 'cr-skel-line', style: { width: `${width}%` } }),
          h('div', { className: 'cr-skel-line cr-skel-line--short', style: { width: `${width * 0.68}%` } })))))
    }

    function SearchWaiting({ query }) {
      return h('div', { className: 'cr-wait', role: 'status', 'aria-live': 'polite' },
        h('p', { className: 'cr-wait-kicker' }, 'SEARCHING THE ARCHIVE'),
        h('div', { className: 'cr-wait-head' },
          h('h2', { className: 'cr-wait-title' }, '正在翻找相近的对话'),
          h('span', { className: 'cr-wait-count' }, '本地检索')),
        h('div', { className: 'cr-progress is-indeterminate', role: 'progressbar', 'aria-label': '正在搜索' },
          h('i', { style: { width: '32%' } })),
        h('p', { className: 'cr-wait-note' }, `正在比较与「${query}」相近的文字，只在本机完成。`))
    }

    function ErrorState({ title = '这次没有读出来', message, retryLabel = '重试', onRetry, onRebuild }) {
      return h('div', { className: 'cr-state', role: 'alert' },
        h('p', { className: 'cr-state-kicker' }, 'INTERRUPTED'),
        h('h2', { className: 'cr-state-title' }, title),
        h('p', { className: 'cr-state-text' }, message || '本地索引暂时不可用，请稍后重试。'),
        h('div', { className: 'cr-state-actions' },
          onRetry && h('button', { type: 'button', className: 'cr-btn cr-btn--primary', onClick: onRetry }, retryLabel),
          onRebuild && h('button', { type: 'button', className: 'cr-btn', onClick: onRebuild }, '重建索引')))
    }

    function NoResults({ counts, scope, onShowAll, onRebuild }) {
      const elsewhere = scope !== 'all' ? Number(counts.all) || 0 : 0
      if (elsewhere > 0) {
        return h('div', { className: 'cr-state', role: 'status' },
          h('p', { className: 'cr-state-kicker' }, 'ANOTHER DRAWER'),
          h('h2', { className: 'cr-state-title' }, '这个筛选下没有结果'),
          h('p', { className: 'cr-state-text' }, `不过在其他范围里，还有 ${formatCount(elsewhere)} 个相近的对话。`),
          h('div', { className: 'cr-state-actions' },
            h('button', { type: 'button', className: 'cr-btn cr-btn--primary', onClick: onShowAll }, `查看全部 ${formatCount(elsewhere)} 个`)))
      }
      return h('div', { className: 'cr-state', role: 'status' },
        h('p', { className: 'cr-state-kicker' }, 'NOTHING CLOSE ENOUGH'),
        h('h2', { className: 'cr-state-title' }, '没有找到相近的记录'),
        h('p', { className: 'cr-state-text' }, '换一个你更确定的词，或者把查询缩短一点。也可以试着只输入最核心的名词。'),
        h('div', { className: 'cr-state-actions' },
          h('button', { type: 'button', className: 'cr-btn', onClick: onRebuild }, '重建索引')))
    }

    function ResultCard({ item, index, selected, expanded, openingId, openingSnippetSeq, onSelect, onOpen, onToggleExpand, itemRef }) {
      const isOpening = openingId === item.id
      const isArchive = Boolean(item.archived)
      const snippets = Array.isArray(item.snippets) ? item.snippets : []
      const visibleSnippets = expanded ? snippets : snippets.slice(0, 2)
      const bestSnippet = snippets.length > 0 ? snippets[0] : null
      const openLabel = isArchive ? '恢复并打开' : '打开对话'
      const jumpLabel = isArchive ? '恢复并定位' : '定位并打开'
      const plainOpenLabel = isArchive ? '仅恢复并打开' : '仅打开对话'
      const titleAria = bestSnippet
        ? (isArchive ? `恢复并定位到最相关的一段：${item.title}` : `打开对话并定位到最相关的一段：${item.title}`)
        : (isArchive ? `恢复并打开已归档对话：${item.title}` : `打开对话：${item.title}`)
      const sideAria = bestSnippet
        ? (isArchive ? `恢复并定位：${item.title}` : `定位并打开：${item.title}`)
        : (isArchive ? `恢复并打开：${item.title}` : `打开对话：${item.title}`)
      const sideTitle = bestSnippet
        ? (isArchive ? '取消归档、打开对话并直接定位到最相关的一段' : '打开对话并直接定位到最相关的一段')
        : (isArchive ? '取消归档并在 DSH 中打开这个对话' : `在 DSH 中打开「${item.title}」`)
      const date = formatDate(item.updatedAt)
      const matchText = Number(item.matchCount) > 0 ? `${formatCount(item.matchCount)} 段命中` : '标题命中'
      const intentKeywords = Array.isArray(item.intentKeywords) ? item.intentKeywords : []
      return h('article', {
        className: `cr-result${selected ? ' is-selected' : ''}`,
        role: 'listitem',
        'data-session-id': item.id,
        ref: itemRef,
        onMouseEnter: () => onSelect(index),
      },
      h('div', { className: 'cr-result-main' },
        h('div', { className: 'cr-result-top' },
          h('span', { className: 'cr-result-index', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')),
          h('h2', { className: 'cr-result-title' },
            h('button', {
              type: 'button', className: 'cr-result-title-btn', onClick: () => onOpen(item, bestSnippet),
              'aria-label': titleAria, title: titleAria,
            }, item.title)),
          h('span', { className: `cr-badge ${isArchive ? 'cr-badge--archived' : 'cr-badge--active'}` }, isArchive ? '已归档' : '在档')),
        h('div', { className: 'cr-result-meta' },
          h('span', { className: 'cr-meta-item' }, h(Icon, { name: 'folder', size: 14 }), h('span', { className: 'cr-meta-text', title: item.workspace }, item.workspace)),
          date && h('span', { className: 'cr-meta-dot', 'aria-hidden': 'true' }),
          date && h('span', { className: 'cr-meta-item' }, date),
          h('span', { className: 'cr-meta-dot', 'aria-hidden': 'true' }),
          h('span', { className: 'cr-meta-item' }, matchText)),
        intentKeywords.length > 0 && h('div', { className: 'cr-result-intent' },
          h('span', { className: 'cr-result-intent-label' }, '意图命中'),
          intentKeywords.slice(0, 4).map(keyword => h('span', { key: keyword, className: 'cr-intent-mark' }, keyword)),
          intentKeywords.length > 4 && h('span', { className: 'cr-intent-more' }, `+${intentKeywords.length - 4}`)),
        h('div', { className: 'cr-snippets' },
          visibleSnippets.map((snippet, snippetIndex) => {
            const roleLabel = snippet.role === 'assistant' ? '助手' : '你'
            const excerpt = String(snippet.text || '').replace(/\s+/g, ' ').trim().slice(0, 70)
            const snippetOpening = isOpening && openingSnippetSeq === snippet.seq
            const jumpAria = isArchive
              ? `恢复对话并直接定位到${roleLabel}的这段内容：${excerpt}`
              : `直接定位到${roleLabel}的这段对话：${excerpt}`
            return h('button', {
              key: `${item.id}-${snippet.seq}-${snippetIndex}`,
              type: 'button',
              className: 'cr-snippet cr-snippet--jump',
              disabled: openingId !== null,
              onClick: () => onOpen(item, snippet),
              'aria-label': jumpAria,
              title: isArchive ? '取消归档，打开对话并直接定位到这段内容' : '在 DSH 中打开对话并直接定位到这段内容',
            },
            h('span', { className: 'cr-snippet-role' }, roleLabel),
            h('span', { className: 'cr-snippet-body' },
              h('span', { className: 'cr-snippet-text' }, renderHighlighted(snippet)),
              h('span', { className: 'cr-snippet-jump' },
                snippetOpening ? (isArchive ? '恢复并定位中…' : '正在定位…') : '定位到这段',
                h(Icon, { name: 'arrowRight', size: 14 }))))
          })),
        snippets.length > 2 && h('button', {
          type: 'button', className: 'cr-expand', 'aria-expanded': expanded,
          onClick: () => onToggleExpand(item.id),
        },
        expanded ? '收起片段' : `展开全部 ${snippets.length} 段片段`,
        h(Icon, { name: 'chevronDown', size: 14, className: expanded ? 'cr-chevron-up' : '' }))),
      h('div', { className: 'cr-result-side' },
        h('button', {
          type: 'button',
          className: `cr-open-btn${isArchive ? ' cr-open-btn--archived' : ''}`,
          onClick: () => onOpen(item, bestSnippet),
          disabled: openingId !== null,
          title: sideTitle,
          'aria-label': sideAria,
        },
        h('span', null, isOpening
          ? (openingSnippetSeq !== null
            ? (isArchive ? '恢复并定位中…' : '正在定位…')
            : (isArchive ? '恢复中…' : '打开中…'))
          : (bestSnippet ? jumpLabel : openLabel)),
        h(Icon, { name: isArchive ? 'archive' : 'arrowUpRight', size: 15 })),
      bestSnippet && h('button', {
        type: 'button',
        className: 'cr-open-btn cr-open-btn--plain',
        onClick: () => onOpen(item, null),
        disabled: openingId !== null,
        title: isArchive ? '只取消归档并打开这个对话，不自动定位' : `只打开「${item.title}」，不自动定位`,
        'aria-label': isArchive ? `仅恢复并打开：${item.title}` : `仅打开对话：${item.title}`,
      }, plainOpenLabel)))
    }

    const LAUNCHER_CSS = `
.cr-launcher{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:calc(100% + 4px);height:42px;margin:0 -2px;padding:0 10px 0 8px;border:0;border-radius:12px;background:transparent;color:var(--dsw-alias-label-primary,#181a1f);font-family:inherit;font-size:14px;line-height:20px;font-weight:400;text-align:left;cursor:pointer;overflow:hidden;transition:background 180ms cubic-bezier(.22,1,.36,1),color 180ms cubic-bezier(.22,1,.36,1),transform 120ms ease;}
.cr-launcher:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-primary,#181a1f) 6%,transparent));}
.cr-launcher:active{transform:scale(.985);}
.cr-launcher:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4c6fff);outline-offset:2px;}
.cr-launcher--rail{width:36px;height:36px;margin:0;padding:0;gap:0;justify-content:center;border-radius:50%;}
.cr-launcher-icon{display:block;flex:none;color:var(--dsw-alias-label-secondary,#626975);}
.cr-launcher-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.cr-launcher-hint{flex:none;margin-left:auto;color:var(--dsw-alias-label-tertiary,#8b919b);font:500 10.5px/1 ui-monospace,"Cascadia Code",Consolas,monospace;white-space:nowrap;letter-spacing:.02em;}
@media (prefers-reduced-motion:reduce){.cr-launcher{transition:none}.cr-launcher:active{transform:none}}
`

    const OVERLAY_CSS = `
.cr-root{
  --cr-paper:#f1f3f5;
  --cr-paper-2:#e8ecf1;
  --cr-paper-3:#d9e1e9;
  --cr-ink:#0a1f3d;
  --cr-muted:#425775;
  --cr-faint:#586d87;
  --cr-rule:rgba(10,31,61,.15);
  --cr-rule-strong:rgba(10,31,61,.42);
  --cr-accent:#315d93;
  --cr-accent-deep:#264d7c;
  --cr-accent-soft:rgba(49,93,147,.09);
  --cr-accent-soft-2:rgba(49,93,147,.20);
  --cr-on-accent:#f6f9fc;
  --cr-spine:#0b2239;
  --cr-spine-ink:#e7eef6;
  --cr-spine-sub:#98b3d0;
  --cr-spine-rule:rgba(231,238,246,.18);
  --cr-danger:#9b2d35;
  --cr-danger-bg:rgba(155,45,53,.08);
  --cr-bg:var(--cr-paper);
  --cr-layer2:var(--cr-paper-2);
  --cr-text:var(--cr-ink);
  --cr-tertiary:var(--cr-faint);
  --cr-line:var(--cr-rule);
  --cr-line2:var(--cr-rule-strong);
  --cr-primary:var(--cr-accent);
  --cr-primary-soft:var(--cr-accent-soft);
  --cr-primary-softer:var(--cr-accent-soft);
  --cr-warm:var(--cr-accent);
  --cr-success:var(--cr-accent);
  --cr-hover:var(--cr-paper-2);
  --cr-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",SimSun,Georgia,serif;
  --cr-sans:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  --cr-mono:"Cascadia Code","SFMono-Regular",Consolas,"Liberation Mono",ui-monospace,monospace;
  --cr-dur:180ms;
  --cr-dur-sheet:320ms;
  --cr-ease:cubic-bezier(.22,1,.36,1);
  --cr-ease-sheet:cubic-bezier(.32,.72,0,1);
  position:fixed;
  inset:0;
  z-index:1200;
  display:flex;
  align-items:flex-start;
  justify-content:center;
  padding:24px;
  background:rgba(7,17,29,.38);
  -webkit-backdrop-filter:blur(6px) saturate(112%);
  backdrop-filter:blur(6px) saturate(112%);
  pointer-events:auto;
  color-scheme:light;
  animation:cr-fade var(--cr-dur) var(--cr-ease) both;
}
body[data-ds-dark-theme] .cr-root{
  --cr-paper:#0f1114;
  --cr-paper-2:#171b21;
  --cr-paper-3:#212731;
  --cr-ink:#ece3d4;
  --cr-muted:#c0b6a4;
  --cr-faint:#a39784;
  --cr-rule:rgba(236,227,212,.14);
  --cr-rule-strong:rgba(236,227,212,.42);
  --cr-accent:#d9a65b;
  --cr-accent-deep:#e6b66d;
  --cr-accent-soft:rgba(217,166,91,.10);
  --cr-accent-soft-2:rgba(217,166,91,.22);
  --cr-on-accent:#1b140a;
  --cr-spine:#08090b;
  --cr-spine-ink:#f1e7d5;
  --cr-spine-sub:#c7a36c;
  --cr-spine-rule:rgba(241,231,213,.18);
  --cr-danger:#ff8e86;
  --cr-danger-bg:rgba(255,142,134,.10);
  --cr-hover:var(--cr-paper-2);
  background:rgba(0,0,0,.66);
  color-scheme:dark;
}
.cr-root,.cr-root *{box-sizing:border-box;}
.cr-root button,.cr-root input{font-family:inherit;}
.cr-root button{cursor:pointer;}

.cr-palette{
  position:relative;
  isolation:isolate;
  display:flex;
  flex-direction:row;
  width:min(980px,calc(100vw - 48px));
  height:min(760px,calc(100vh - 48px));
  max-height:calc(100dvh - 48px);
  min-height:0;
  overflow:hidden;
  border:1px solid var(--cr-rule-strong);
  border-radius:5px;
  background:var(--cr-paper);
  color:var(--cr-ink);
  font-family:var(--cr-sans);
  font-size:14px;
  line-height:1.6;
  -webkit-font-smoothing:antialiased;
  box-shadow:0 32px 90px rgba(4,10,19,.34),0 2px 0 rgba(4,10,19,.25);
  animation:cr-rise var(--cr-dur-sheet) var(--cr-ease-sheet) both;
}
.cr-main{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0;}

/* —— 书脊：歸藏杂志风的识别物 —— */
.cr-spine{
  position:relative;
  display:flex;
  flex:none;
  flex-direction:column;
  align-items:center;
  width:76px;
  padding:22px 0 18px;
  overflow:hidden;
  border-right:1px solid var(--cr-spine-rule);
  background:var(--cr-spine);
  color:var(--cr-spine-ink);
  --cr-primary:var(--cr-spine-sub);
  --cr-primary-soft:rgba(231,238,246,.14);
  --cr-warm:var(--cr-spine-sub);
  --cr-bg:var(--cr-spine);
}
.cr-spine::after{
  content:"";
  position:absolute;
  inset:0;
  pointer-events:none;
  background-image:repeating-linear-gradient(135deg,transparent 0 8px,currentColor 8px 9px);
  color:var(--cr-spine-ink);
  opacity:.055;
}
.cr-spine>*{position:relative;z-index:1;}
.cr-spine-brand{display:flex;justify-content:center;}
.cr-spine-brand .cr-mark{width:34px;height:34px;color:var(--cr-spine-ink);}
.cr-spine-word{
  margin-top:26px;
  writing-mode:vertical-rl;
  font-family:var(--cr-serif);
  font-size:14px;
  font-weight:500;
  line-height:1.25;
  letter-spacing:.28em;
  color:var(--cr-spine-ink);
  white-space:nowrap;
}
.cr-spine-small{
  margin-top:16px;
  writing-mode:vertical-rl;
  font-family:var(--cr-mono);
  font-size:8.5px;
  letter-spacing:.22em;
  color:var(--cr-spine-sub);
  white-space:nowrap;
}
.cr-spine-bottom{margin-top:auto;text-align:center;}
.cr-spine-bottom i{display:block;width:18px;height:2px;margin:0 auto 10px;background:var(--cr-spine-sub);}
.cr-spine-bottom strong{display:block;font:600 22px/1 var(--cr-serif);letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--cr-spine-ink);}
.cr-spine-bottom span{display:block;margin-top:5px;font:500 9px/1.4 var(--cr-sans);letter-spacing:.08em;color:var(--cr-spine-sub);white-space:nowrap;}

.cr-icon{display:block;flex:none;}

/* —— 头部：杂志式报头 + 卷号 —— */
.cr-head{position:relative;flex:none;padding:24px 32px 16px;background:linear-gradient(180deg,var(--cr-accent-soft),transparent 82%);}
.cr-head-top{display:flex;align-items:center;gap:10px;min-height:32px;}
.cr-head-mark{display:none;align-items:center;color:var(--cr-accent);}
.cr-head-mark .cr-mark{width:30px;height:30px;}
.cr-eyebrow{margin:0;color:var(--cr-muted);font:600 10.5px/1.4 var(--cr-mono);letter-spacing:.14em;text-transform:uppercase;}
.cr-folio{margin-left:12px;padding-left:12px;border-left:1px solid var(--cr-rule-strong);color:var(--cr-faint);font:500 10px/1.4 var(--cr-mono);letter-spacing:.08em;white-space:nowrap;}
.cr-head-actions{margin-left:auto;display:flex;align-items:center;gap:7px;}
.cr-kbd{display:inline-flex;align-items:center;height:24px;padding:0 7px;border:1px solid var(--cr-rule);border-radius:2px;background:transparent;color:var(--cr-muted);font:500 10px/1 var(--cr-mono);letter-spacing:.02em;white-space:nowrap;}
.cr-icon-btn{display:inline-flex;align-items:center;justify-content:center;flex:none;width:32px;height:32px;padding:0;border:0;border-radius:2px;background:transparent;color:var(--cr-muted);transition:background var(--cr-dur) var(--cr-ease),color var(--cr-dur) var(--cr-ease);}
.cr-icon-btn:hover{background:var(--cr-paper-2);color:var(--cr-ink);}
.cr-icon-btn:disabled{opacity:.42;cursor:default;}
.cr-title{margin:18px 0 0;font-family:var(--cr-serif);font-weight:600;font-size:42px;line-height:1.2;letter-spacing:.02em;color:var(--cr-ink);text-wrap:balance;}
.cr-title-accent{color:var(--cr-accent);}
.cr-subtitle{margin:9px 0 0;color:var(--cr-muted);font-size:14px;line-height:1.7;letter-spacing:.01em;}
.cr-search{
  display:flex;align-items:center;gap:11px;
  height:56px;margin-top:18px;padding:0 10px 0 17px;
  border:1px solid var(--cr-rule-strong);border-radius:2px;
  background:var(--cr-paper);
  box-shadow:0 2px 0 var(--cr-rule);
  transition:border-color var(--cr-dur) var(--cr-ease),box-shadow var(--cr-dur) var(--cr-ease);
}
.cr-search:focus-within{border-color:var(--cr-accent);box-shadow:0 0 0 2px var(--cr-accent-soft-2),0 2px 0 var(--cr-accent-soft);}
.cr-search-icon{color:var(--cr-accent);}
.cr-input{flex:1;min-width:0;height:100%;margin:0;padding:0;border:0;outline:0;background:transparent;color:var(--cr-ink);font:400 16px/1.6 var(--cr-sans);letter-spacing:.01em;}
.cr-input::placeholder{color:var(--cr-faint);opacity:1;}
.cr-clear{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--cr-faint);}
.cr-clear:hover{background:var(--cr-paper-2);color:var(--cr-ink);}
.cr-search-submit{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:none;height:34px;padding:0 13px 0 15px;border:1px solid var(--cr-ink);border-radius:2px;background:var(--cr-ink);color:var(--cr-paper);font:600 12px/1 var(--cr-sans);letter-spacing:.1em;white-space:nowrap;transition:background var(--cr-dur) var(--cr-ease),border-color var(--cr-dur) var(--cr-ease),color var(--cr-dur) var(--cr-ease);}
.cr-search-submit:hover:not(:disabled){background:var(--cr-accent);border-color:var(--cr-accent);}
.cr-search-submit:disabled{opacity:.32;cursor:default;}
.cr-search-submit .cr-icon{transition:transform var(--cr-dur) var(--cr-ease);}
.cr-search-submit:hover:not(:disabled) .cr-icon{transform:translateX(2px);}

/* —— 索引条：文本页签、意图开关、状态 —— */
.cr-toolbar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:14px;margin:0 32px;padding:12px 0 0;border-top:2px solid var(--cr-ink);border-bottom:1px solid var(--cr-rule);}
.cr-tabs{display:flex;align-items:center;gap:19px;min-width:0;}
.cr-tab{display:inline-flex;align-items:baseline;gap:6px;height:34px;padding:0 0 7px;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:var(--cr-faint);font:500 13px/1.4 var(--cr-sans);white-space:nowrap;transition:color var(--cr-dur) var(--cr-ease),border-color var(--cr-dur) var(--cr-ease);}
.cr-tab:hover{color:var(--cr-ink);}
.cr-tab[aria-pressed="true"]{color:var(--cr-ink);border-bottom-color:var(--cr-accent);font-weight:600;}
.cr-tab-count{font:500 10.5px/1 var(--cr-mono);color:var(--cr-faint);font-variant-numeric:tabular-nums;}
.cr-tab[aria-pressed="true"] .cr-tab-count{color:var(--cr-accent);}
.cr-toolbar-right{display:flex;align-items:center;justify-content:flex-end;gap:16px;min-width:0;}
.cr-intent-switch{display:inline-flex;align-items:center;gap:8px;flex:none;padding:4px 0;border:0;border-radius:2px;background:none;color:var(--cr-muted);font:500 12px/1.4 var(--cr-sans);white-space:nowrap;}
.cr-intent-switch:hover{color:var(--cr-ink);}
.cr-intent-track{position:relative;display:block;flex:none;width:30px;height:16px;border:1px solid var(--cr-rule-strong);border-radius:99px;background:transparent;transition:background var(--cr-dur) var(--cr-ease),border-color var(--cr-dur) var(--cr-ease);}
.cr-intent-track>i{position:absolute;left:3px;top:3px;width:8px;height:8px;border-radius:50%;background:var(--cr-muted);transition:left var(--cr-dur) var(--cr-ease),background var(--cr-dur) var(--cr-ease);}
.cr-intent-switch[aria-checked="true"]{color:var(--cr-ink);}
.cr-intent-switch[aria-checked="true"] .cr-intent-track{border-color:var(--cr-accent);background:var(--cr-accent);}
.cr-intent-switch[aria-checked="true"] .cr-intent-track>i{left:17px;background:var(--cr-on-accent);}
.cr-index-strip{display:flex;align-items:center;justify-content:flex-end;gap:7px;min-width:0;color:var(--cr-muted);font-size:11px;line-height:1.5;}
.cr-index-dot{display:block;flex:none;width:5px;height:5px;border-radius:50%;background:var(--cr-accent);}
.cr-index-dot.is-busy{animation:cr-pulse 1.3s ease-in-out infinite;}
.cr-index-dot.is-error{background:var(--cr-danger);}
.cr-index-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.cr-refresh-btn{width:26px;height:26px;border-radius:2px;}

/* —— 共用交互件与焦点环 —— */
.cr-icon-btn:focus-visible,.cr-tab:focus-visible,.cr-example:focus-visible,.cr-btn:focus-visible,.cr-expand:focus-visible,.cr-open-btn:focus-visible,.cr-clear:focus-visible,.cr-result-title-btn:focus-visible,.cr-search-submit:focus-visible,.cr-intent-switch:focus-visible,.cr-intent-retry:focus-visible,.cr-intent-clear:focus-visible,.cr-history-clear:focus-visible,.cr-hot-control:focus-visible{outline:2px solid var(--cr-accent);outline-offset:3px;}

/* —— 滚动主体：留白来自版面，不来自空卡片 —— */
.cr-body{position:relative;flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 32px 16px;scrollbar-width:thin;scrollbar-color:var(--cr-rule-strong) transparent;}
.cr-body::-webkit-scrollbar{width:8px;}
.cr-body::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:99px;background:var(--cr-rule-strong);background-clip:padding-box;}
.cr-body::-webkit-scrollbar-track{background:transparent;}

/* —— 空状态：三张“题签”，头一张为满版 accent highlight —— */
.cr-empty{position:relative;padding:28px 0 22px;}
.cr-empty-folio{position:absolute;right:2px;top:8px;z-index:0;pointer-events:none;user-select:none;font-family:var(--cr-serif);font-size:108px;font-weight:600;line-height:1;letter-spacing:-.04em;color:var(--cr-accent-soft-2);}
.cr-empty>*:not(.cr-empty-folio){position:relative;z-index:1;}
.cr-empty-heading{max-width:640px;}
.cr-empty-kicker,.cr-wait-kicker,.cr-state-kicker{margin:0 0 10px;color:var(--cr-accent);font:600 10px/1.4 var(--cr-mono);letter-spacing:.15em;}
.cr-empty h2{margin:0;font-family:var(--cr-serif);font-weight:600;font-size:28px;line-height:1.4;letter-spacing:.015em;color:var(--cr-ink);}
.cr-empty-lead{max-width:620px;margin:9px 0 0;color:var(--cr-muted);font-size:14px;line-height:1.75;}
.cr-hot-zone{margin-top:17px;}
.cr-hot-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:9px;border-top:1px solid var(--cr-rule);}
.cr-hot-status{display:flex;align-items:center;gap:8px;min-width:0;margin:0;color:var(--cr-muted);font:500 11px/1.6 var(--cr-sans);letter-spacing:.025em;}
.cr-hot-dot{display:block;flex:none;width:6px;height:6px;border-radius:50%;background:var(--cr-accent);box-shadow:0 0 0 3px var(--cr-accent-soft);animation:cr-hot-breathe 2.4s ease-in-out infinite;}
.cr-hot-dot.is-paused{animation:none;background:transparent;border:1px solid var(--cr-accent);opacity:.8;box-shadow:none;}
.cr-hot-controls{display:flex;align-items:center;gap:12px;flex:none;}
.cr-hot-control{flex:none;padding:1px 0;border:0;border-bottom:1px solid transparent;border-radius:2px;background:none;color:var(--cr-faint);font:500 10.5px/1.6 var(--cr-sans);letter-spacing:.02em;white-space:nowrap;}
.cr-hot-control:hover{color:var(--cr-accent);border-bottom-color:var(--cr-accent);}
.cr-example-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:11px;animation:cr-hot-roll 420ms var(--cr-ease) both;}
.cr-example{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:3px;min-height:126px;padding:15px 15px 13px;overflow:hidden;border:1px solid var(--cr-rule);border-radius:2px;background:var(--cr-paper-2);color:var(--cr-ink);text-align:left;transition:transform var(--cr-dur) var(--cr-ease),border-color var(--cr-dur) var(--cr-ease),background var(--cr-dur) var(--cr-ease);}
.cr-example:hover{transform:translateY(-2px);border-color:var(--cr-accent);background:var(--cr-paper);}
.cr-example:active{transform:translateY(0);}
.cr-example--accent{border-color:var(--cr-accent);background:var(--cr-accent);color:var(--cr-on-accent);}
.cr-example--accent::after{content:"";position:absolute;inset:0;pointer-events:none;background-image:repeating-linear-gradient(135deg,transparent 0 7px,var(--cr-on-accent) 7px 8px);opacity:.09;}
.cr-example--accent>*{position:relative;z-index:1;}
.cr-example--accent:hover{border-color:var(--cr-accent-deep);background:var(--cr-accent-deep);}
.cr-example-number{font:600 10px/1.4 var(--cr-mono);letter-spacing:.1em;color:var(--cr-faint);}
.cr-example--accent .cr-example-number{color:var(--cr-on-accent);opacity:.72;}
.cr-example-label{margin-top:2px;color:var(--cr-muted);font:500 10.5px/1.5 var(--cr-sans);letter-spacing:.06em;}
.cr-example-label.is-hot{color:var(--cr-accent);}
.cr-example--accent .cr-example-label{color:var(--cr-on-accent);opacity:.8;}
.cr-example-query{margin-top:1px;font-family:var(--cr-serif);font-weight:600;font-size:20px;line-height:1.5;letter-spacing:.01em;overflow-wrap:anywhere;}
.cr-example-hint{margin-top:auto;padding-top:8px;color:var(--cr-muted);font-size:11.5px;line-height:1.55;}
.cr-example--accent .cr-example-hint{color:var(--cr-on-accent);opacity:.88;}
.cr-example-arrow{position:absolute;right:12px;top:12px;color:var(--cr-faint);transition:transform var(--cr-dur) var(--cr-ease);}
.cr-example:hover .cr-example-arrow{transform:translate(2px,-2px);color:var(--cr-accent);}
.cr-example--accent .cr-example-arrow{color:var(--cr-on-accent);opacity:.85;}
.cr-example--accent:hover .cr-example-arrow{color:var(--cr-on-accent);}
.cr-scope-note{display:flex;align-items:flex-start;gap:9px;max-width:650px;margin-top:22px;padding-top:13px;border-top:1px solid var(--cr-rule);color:var(--cr-muted);font-size:12px;line-height:1.75;}
.cr-scope-note .cr-icon{margin-top:3px;color:var(--cr-faint);}
.cr-empty-intent-note{display:flex;align-items:flex-start;gap:8px;max-width:650px;margin:10px 0 0;color:var(--cr-accent);font-size:11.5px;line-height:1.7;}
.cr-intent-live-dot{display:block;flex:none;width:6px;height:6px;margin-top:6px;border-radius:50%;background:var(--cr-accent);box-shadow:0 0 0 3px var(--cr-accent-soft);}

/* —— 加载、无结果与错误 —— */
.cr-wait{padding:32px 0 22px;max-width:650px;}
.cr-intent-wait{padding-left:18px;border-left:3px solid var(--cr-accent);}
.cr-wait-head{display:flex;align-items:baseline;justify-content:space-between;gap:16px;}
.cr-wait-title{margin:0;font-family:var(--cr-serif);font-weight:600;font-size:23px;line-height:1.45;color:var(--cr-ink);}
.cr-wait-count{flex:none;color:var(--cr-muted);font:500 10.5px/1.5 var(--cr-mono);letter-spacing:.04em;white-space:nowrap;}
.cr-progress{height:3px;margin-top:15px;overflow:hidden;border-radius:0;background:var(--cr-paper-3);}
.cr-progress>i{display:block;height:100%;border-radius:inherit;background:var(--cr-accent);transition:width .35s var(--cr-ease);}
.cr-progress.is-indeterminate>i{animation:cr-indeterminate 1.35s ease-in-out infinite;}
.cr-wait-note{margin:13px 0 0;color:var(--cr-muted);font-size:13px;line-height:1.75;}
.cr-skeleton{display:grid;gap:20px;margin-top:24px;}
.cr-skel-block{display:grid;gap:9px;}
.cr-skel-line{height:10px;background:linear-gradient(90deg,var(--cr-paper-2),var(--cr-paper-3),var(--cr-paper-2));background-size:200% 100%;animation:cr-shimmer 1.7s ease-in-out infinite;}
.cr-skel-line--title{height:16px;margin-bottom:3px;}
.cr-skel-line--short{height:9px;}
.cr-state{padding:34px 0 24px;max-width:580px;}
.cr-state-title{margin:0;font-family:var(--cr-serif);font-weight:600;font-size:26px;line-height:1.4;color:var(--cr-ink);}
.cr-state-text{margin:9px 0 0;color:var(--cr-muted);font-size:14px;line-height:1.75;}
.cr-state-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px;}
.cr-btn{display:inline-flex;align-items:center;justify-content:center;height:34px;padding:0 14px;border:1px solid var(--cr-rule-strong);border-radius:2px;background:transparent;color:var(--cr-ink);font:500 13px/1 var(--cr-sans);white-space:nowrap;transition:background var(--cr-dur) var(--cr-ease),color var(--cr-dur) var(--cr-ease),border-color var(--cr-dur) var(--cr-ease);}
.cr-btn:hover{background:var(--cr-ink);color:var(--cr-paper);border-color:var(--cr-ink);}
.cr-btn--primary{border-color:var(--cr-accent);background:var(--cr-accent);color:var(--cr-on-accent);}
.cr-btn--primary:hover{border-color:var(--cr-accent-deep);background:var(--cr-accent-deep);color:var(--cr-on-accent);}
.cr-truncation-note{margin:12px 0 0;padding:8px 11px;border-left:3px solid var(--cr-accent);background:var(--cr-accent-soft);color:var(--cr-muted);font-size:12px;line-height:1.6;}

/* —— 意图透镜：把模型给出的理由与关键词当作编辑按语 —— */
.cr-intent-panel{position:relative;margin-top:18px;padding:15px 18px 12px 19px;border:1px solid var(--cr-rule);border-left:3px solid var(--cr-accent);border-radius:0;background:color-mix(in srgb,var(--cr-accent) 5%,var(--cr-paper));}
.cr-intent-panel--error{border-left-color:var(--cr-danger);background:var(--cr-danger-bg);}
.cr-intent-top{display:flex;align-items:center;justify-content:space-between;gap:12px;}
.cr-intent-kicker{color:var(--cr-accent);font:600 9.5px/1.4 var(--cr-mono);letter-spacing:.14em;text-transform:uppercase;}
.cr-intent-panel--error .cr-intent-kicker{color:var(--cr-danger);}
.cr-intent-meta{flex:none;color:var(--cr-faint);font:500 9.5px/1.4 var(--cr-mono);letter-spacing:.04em;}
.cr-intent-summary{margin:8px 0 12px;color:var(--cr-ink);font-family:var(--cr-serif);font-weight:500;font-size:16.5px;line-height:1.65;}
.cr-intent-error-text{margin:7px 0 0;color:var(--cr-ink);font-size:13px;line-height:1.7;}
.cr-intent-retry{height:28px;margin-top:11px;padding:0 11px;border:1px solid var(--cr-ink);border-radius:2px;background:transparent;color:var(--cr-ink);font:500 12px/1 var(--cr-sans);}
.cr-intent-retry:hover{background:var(--cr-ink);color:var(--cr-paper);}
.cr-intent-error-actions{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin-top:11px;}
.cr-intent-error-actions .cr-intent-retry{margin-top:0;}
.cr-intent-error-actions .cr-intent-clear{margin-left:0;}
.cr-intent-keywords{display:flex;align-items:baseline;flex-wrap:wrap;gap:7px 10px;}
.cr-intent-keywords-label{flex:none;color:var(--cr-faint);font-size:11px;line-height:1.7;letter-spacing:.04em;}
.cr-intent-keywords-list{display:flex;flex-wrap:wrap;gap:5px;}
.cr-intent-chip{display:inline-flex;align-items:baseline;gap:5px;padding:3px 7px 3px 6px;border:1px solid var(--cr-rule);border-radius:2px;background:var(--cr-paper);color:var(--cr-ink);font:500 12px/1.5 var(--cr-sans);}
.cr-intent-chip:first-child{border-color:var(--cr-accent);background:var(--cr-accent);color:var(--cr-on-accent);}
.cr-intent-chip-no{font:500 9px/1 var(--cr-mono);opacity:.58;}
.cr-intent-foot{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-top:11px;padding-top:8px;border-top:1px solid var(--cr-rule);color:var(--cr-faint);font-size:10.5px;line-height:1.6;}
.cr-intent-warn{color:var(--cr-danger);}
.cr-intent-broad{color:var(--cr-faint);}
.cr-intent-clear{margin-left:auto;padding:0;border:0;border-bottom:1px solid var(--cr-rule-strong);border-radius:0;background:none;color:var(--cr-faint);font:inherit;line-height:1.5;}
.cr-intent-clear:hover{color:var(--cr-accent);border-color:var(--cr-accent);}

/* —— 结果：杂志目录式条目，不用一摞卡片 —— */
.cr-summary{display:flex;align-items:baseline;justify-content:space-between;gap:16px;padding:16px 0 11px;color:var(--cr-muted);font-size:12px;line-height:1.7;}
.cr-summary strong{color:var(--cr-ink);font-weight:600;}
.cr-summary-meta{flex:none;color:var(--cr-faint);font:500 10px/1.4 var(--cr-mono);letter-spacing:.04em;white-space:nowrap;}
.cr-results{display:flex;flex-direction:column;margin:0;padding:0 0 10px;list-style:none;border-top:1px solid var(--cr-rule-strong);}
.cr-result{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:12px 20px;padding:22px 10px 22px 21px;border-bottom:1px solid var(--cr-rule);transition:background var(--cr-dur) var(--cr-ease);}
.cr-result::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--cr-accent);opacity:0;transform:scaleY(.55);transition:opacity var(--cr-dur) var(--cr-ease),transform var(--cr-dur) var(--cr-ease);}
.cr-result.is-selected{background:linear-gradient(90deg,var(--cr-accent-soft),transparent 78%);}
.cr-result.is-selected::before{opacity:1;transform:none;}
.cr-result-main{min-width:0;}
.cr-result-top{display:flex;align-items:flex-start;flex-wrap:wrap;gap:5px 9px;}
.cr-result-index{flex:none;min-width:22px;padding-top:7px;color:var(--cr-accent);font:600 10.5px/1.4 var(--cr-mono);letter-spacing:.03em;}
.cr-result-title{flex:0 1 auto;max-width:calc(100% - 60px);margin:0;color:var(--cr-ink);font-family:var(--cr-serif);font-weight:600;font-size:21px;line-height:1.45;letter-spacing:.008em;text-wrap:pretty;}
.cr-result-title-btn{display:inline;margin:0;padding:0;border:0;border-radius:2px;background:none;color:inherit;font:inherit;text-align:left;text-underline-offset:4px;text-decoration-thickness:1px;}
.cr-result-title-btn:hover{text-decoration:underline;text-decoration-color:var(--cr-accent);}
.cr-badge{display:inline-flex;align-items:center;gap:5px;flex:none;height:21px;margin-top:6px;padding:0 7px;border:1px solid var(--cr-rule-strong);border-radius:2px;font:500 10.5px/1 var(--cr-sans);letter-spacing:.04em;white-space:nowrap;color:var(--cr-ink);background:transparent;}
.cr-badge::before{content:"";display:block;width:4px;height:4px;border-radius:50%;background:var(--cr-accent);}
.cr-badge--archived{border-color:var(--cr-accent);background:var(--cr-accent);color:var(--cr-on-accent);}
.cr-badge--archived::before{background:var(--cr-on-accent);}
.cr-badge--active::before{background:var(--cr-accent);}
.cr-result-meta{display:flex;align-items:center;flex-wrap:wrap;gap:5px 8px;margin:7px 0 0 31px;color:var(--cr-muted);font-size:11.5px;line-height:1.6;}
.cr-meta-item{display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%;}
.cr-meta-item .cr-icon{color:var(--cr-faint);}
.cr-meta-text{min-width:0;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.cr-meta-dot{display:block;flex:none;width:3px;height:3px;border-radius:50%;background:var(--cr-faint);opacity:.7;}
.cr-result-intent{display:flex;align-items:center;flex-wrap:wrap;gap:5px 6px;margin:10px 0 0 31px;}
.cr-result-intent-label{margin-right:2px;color:var(--cr-accent);font:600 9px/1.5 var(--cr-mono);letter-spacing:.09em;white-space:nowrap;}
.cr-intent-mark{padding:2px 6px;border:1px solid var(--cr-accent-soft-2);border-radius:2px;background:var(--cr-accent-soft);color:var(--cr-accent);font:500 10.5px/1.45 var(--cr-sans);white-space:nowrap;}
.cr-intent-more{color:var(--cr-faint);font:500 9.5px/1.4 var(--cr-mono);}
.cr-snippets{display:grid;gap:3px;margin-top:12px;}
.cr-snippet{display:grid;grid-template-columns:30px minmax(0,1fr);align-items:start;width:100%;gap:8px;margin:0;padding:7px 8px 8px 4px;border:1px solid transparent;border-radius:3px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background var(--cr-dur) var(--cr-ease),border-color var(--cr-dur) var(--cr-ease);}
.cr-snippet:hover{background:var(--cr-accent-soft);border-color:var(--cr-accent-soft-2);}
.cr-snippet:focus-visible{outline:2px solid var(--cr-accent);outline-offset:2px;}
.cr-snippet:disabled{cursor:wait;}
.cr-snippet-role{display:block;padding-top:4px;color:var(--cr-accent);font:600 10px/1.7 var(--cr-sans);letter-spacing:.06em;white-space:nowrap;}
.cr-snippet-body{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:3px 12px;min-width:0;}
.cr-snippet-text{display:block;margin:0;max-width:74ch;color:var(--cr-ink);font-family:var(--cr-serif);font-size:15px;font-weight:400;line-height:1.8;overflow-wrap:anywhere;word-break:break-word;}
.cr-snippet-jump{display:inline-flex;align-items:center;gap:4px;flex:none;margin-bottom:2px;color:var(--cr-accent);font:500 10.5px/1.5 var(--cr-sans);white-space:nowrap;opacity:.72;transition:opacity var(--cr-dur) var(--cr-ease);}
.cr-snippet:hover .cr-snippet-jump,.cr-snippet:focus-visible .cr-snippet-jump{opacity:1;text-decoration:underline;text-underline-offset:3px;}
.cr-snippet-jump .cr-icon{transition:transform var(--cr-dur) var(--cr-ease);}
.cr-snippet:hover .cr-snippet-jump .cr-icon,.cr-snippet:focus-visible .cr-snippet-jump .cr-icon{transform:translateX(2px);}
.cr-mark{padding:0 1px;border-radius:0;background:linear-gradient(180deg,transparent 54%,var(--cr-accent-soft-2) 54%);color:var(--cr-ink);font-weight:600;-webkit-box-decoration-break:clone;box-decoration-break:clone;}
.cr-expand{display:inline-flex;align-items:center;gap:4px;width:max-content;margin:9px 0 0 31px;padding:2px 0;border:0;border-radius:2px;background:none;color:var(--cr-accent);font:500 11.5px/1.6 var(--cr-sans);}
.cr-expand:hover{text-decoration:underline;text-underline-offset:3px;}
.cr-expand .cr-icon{transition:transform var(--cr-dur) var(--cr-ease);}
.cr-expand .cr-chevron-up{transform:rotate(180deg);}
.cr-result-side{display:flex;flex-direction:column;align-items:stretch;gap:4px;padding-top:6px;}
.cr-open-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:none;height:34px;min-width:96px;padding:0 11px 0 13px;border:1px solid var(--cr-rule-strong);border-radius:2px;background:transparent;color:var(--cr-ink);font:500 12.5px/1 var(--cr-sans);letter-spacing:.015em;white-space:nowrap;transition:background var(--cr-dur) var(--cr-ease),color var(--cr-dur) var(--cr-ease),border-color var(--cr-dur) var(--cr-ease),transform var(--cr-dur) var(--cr-ease);}
.cr-open-btn:hover{border-color:var(--cr-ink);background:var(--cr-ink);color:var(--cr-paper);transform:translateY(-1px);}
.cr-open-btn:active{transform:none;}
.cr-open-btn--archived{border-color:var(--cr-accent);background:var(--cr-accent);color:var(--cr-on-accent);}
.cr-open-btn--archived:hover{border-color:var(--cr-accent-deep);background:var(--cr-accent-deep);color:var(--cr-on-accent);}
.cr-open-btn--plain{height:24px;min-width:0;padding:0 4px;border-color:transparent;background:transparent;color:var(--cr-faint);font-size:11px;font-weight:400;letter-spacing:.01em;}
.cr-open-btn--plain:hover{border-color:transparent;background:transparent;color:var(--cr-accent);transform:none;text-decoration:underline;text-underline-offset:3px;}
.cr-open-btn:disabled{opacity:.42;cursor:wait;transform:none;}

/* —— 操作提示与底栏 —— */
.cr-op-error{display:flex;align-items:flex-start;flex:none;gap:9px;margin:0 32px 10px;padding:9px 12px;border-left:3px solid var(--cr-danger);background:var(--cr-danger-bg);color:var(--cr-danger);font-size:12px;line-height:1.6;}
.cr-op-error .cr-icon{flex:none;margin-top:2px;}
.cr-foot{display:flex;flex:none;align-items:center;justify-content:space-between;gap:16px;padding:9px 32px 11px;border-top:1px solid var(--cr-rule);background:var(--cr-paper);color:var(--cr-faint);font-size:10.5px;line-height:1.6;}
.cr-keys{display:flex;align-items:center;flex-wrap:wrap;gap:10px;}
.cr-keys>span{display:inline-flex;align-items:center;white-space:nowrap;}
.cr-key{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;margin-right:4px;padding:0 4px;border:1px solid var(--cr-rule);border-radius:2px;color:var(--cr-muted);font:500 9.5px/1 var(--cr-mono);}
.cr-foot-right{display:flex;align-items:center;justify-content:flex-end;gap:12px;min-width:0;}
.cr-history-clear{flex:none;padding:0 0 1px;border:0;border-bottom:1px solid var(--cr-rule-strong);border-radius:0;background:none;color:var(--cr-faint);font:500 10.5px/1.5 var(--cr-sans);white-space:nowrap;}
.cr-history-clear:hover{color:var(--cr-accent);border-color:var(--cr-accent);}
.cr-privacy{display:inline-flex;align-items:center;gap:6px;flex:none;white-space:nowrap;}
.cr-privacy .cr-icon{color:var(--cr-faint);}
.cr-icon.is-spinning{animation:cr-spin 1s linear infinite;}

@keyframes cr-fade{from{opacity:0}to{opacity:1}}
@keyframes cr-rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes cr-pulse{0%,100%{opacity:1}50%{opacity:.3}}
@keyframes cr-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@keyframes cr-indeterminate{0%{transform:translateX(-110%)}55%{transform:translateX(190%)}100%{transform:translateX(330%)}}
@keyframes cr-spin{to{transform:rotate(360deg)}}
@keyframes cr-hot-roll{from{opacity:.2;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes cr-hot-breathe{0%,100%{opacity:1}50%{opacity:.35}}

@media (max-width:840px){
  .cr-root{padding:16px;}
  .cr-spine{display:none;}
  .cr-palette{width:calc(100vw - 32px);height:min(760px,calc(100vh - 32px));max-height:calc(100dvh - 32px);}
  .cr-head{padding:18px 20px 14px;}
  .cr-head-mark{display:inline-flex;}
  .cr-folio{display:none;}
  .cr-title{margin-top:12px;font-size:31px;}
  .cr-toolbar{margin:0 20px;padding-top:10px;}
  .cr-body{padding:0 20px 14px;}
  .cr-foot{padding:9px 20px 11px;}
  .cr-keys{display:none;}
  .cr-foot-right{margin-left:auto;}
  .cr-op-error{margin:0 20px 10px;}
  .cr-empty-folio{font-size:84px;top:10px;}
}
@media (max-width:690px){
  .cr-search{height:52px;margin-top:14px;padding-left:13px;gap:9px;}
  .cr-input{font-size:15px;}
  .cr-head-actions .cr-kbd{display:none;}
  .cr-toolbar{flex-wrap:wrap;gap:8px;padding-top:9px;}
  .cr-toolbar-right{flex:1 1 100%;justify-content:space-between;gap:10px;padding-bottom:8px;}
  .cr-index-text{white-space:normal;}
  .cr-tabs{gap:16px;}
  .cr-hot-bar{flex-wrap:wrap;gap:5px 10px;}
  .cr-example-grid{grid-template-columns:1fr;margin-top:10px;}
  .cr-example{min-height:0;padding:12px 13px;}
  .cr-example-hint{margin-top:3px;padding-top:3px;}
  .cr-empty-folio{display:none;}
  .cr-empty{padding-top:22px;}
  .cr-empty h2{font-size:24px;}
  .cr-result{grid-template-columns:minmax(0,1fr);gap:11px;padding:18px 7px 18px 16px;}
  .cr-result-title{font-size:19.5px;max-width:calc(100% - 58px);}
  .cr-result-side{flex-direction:row;flex-wrap:wrap;align-items:center;gap:2px 12px;padding-top:0;}
  .cr-open-btn--plain{height:30px;}
  .cr-result-meta,.cr-result-intent,.cr-expand{margin-left:0;}
  .cr-snippet-body{grid-template-columns:minmax(0,1fr);gap:2px;}
  .cr-snippet-jump{justify-self:start;}
  .cr-snippet-text{font-size:14.5px;line-height:1.75;}
  .cr-foot{padding:8px 20px 9px;}
  .cr-empty-intent-note{font-size:11px;}
}
@media (max-width:460px){
  .cr-root{padding:8px;}
  .cr-palette{width:calc(100vw - 16px);height:calc(100vh - 16px);max-height:calc(100dvh - 16px);}
  .cr-head{padding:14px 16px 12px;}
  .cr-title{font-size:27px;}
  .cr-subtitle{font-size:12.5px;}
  .cr-toolbar{margin:0 16px;}
  .cr-body{padding:0 16px 12px;}
  .cr-search-submit{padding:0 9px;gap:4px;}
  .cr-search-submit .cr-icon{display:none;}
  .cr-tabs{gap:13px;}
  .cr-tab{font-size:12px;}
  .cr-intent-switch-label{font-size:11.5px;}
  .cr-summary{flex-wrap:wrap;gap:4px 10px;}
  .cr-foot{padding:7px 16px 8px;}
  .cr-privacy{font-size:10px;}
  .cr-foot-right{flex:1 1 100%;flex-wrap:wrap;justify-content:flex-start;gap:5px 10px;margin-left:0;}
  .cr-privacy{flex:1 1 auto;min-width:0;white-space:normal;}
  .cr-intent-summary{font-size:15.5px;}
  .cr-intent-panel{padding:13px 13px 11px 14px;}
}
@media (max-height:560px){
  .cr-head{padding:10px 20px 8px;}
  .cr-head-top{min-height:22px;}
  .cr-head-mark .cr-mark{width:24px;height:24px;}
  .cr-title{margin-top:4px;font-size:23px;line-height:1.18;}
  .cr-subtitle{display:none;}
  .cr-search{height:42px;margin-top:6px;padding-left:12px;gap:8px;}
  .cr-input{font-size:14px;}
  .cr-search-submit{height:30px;}
  .cr-toolbar{margin:0 20px;padding-top:6px;}
  .cr-tab{height:28px;padding-bottom:4px;}
  .cr-toolbar-right{padding-bottom:5px;}
  .cr-body{padding:0 20px 8px;}
  .cr-empty{padding:14px 0 10px;}
  .cr-empty-folio{display:none;}
  .cr-empty h2{font-size:21px;}
  .cr-empty-lead{margin-top:5px;}
  .cr-hot-zone{margin-top:8px;}
  .cr-hot-bar{padding-top:5px;}
  .cr-example-grid{margin-top:6px;}
  .cr-example{min-height:0;padding:8px 10px;}
  .cr-example-hint{padding-top:3px;}
  .cr-scope-note{margin-top:10px;padding-top:8px;}
  .cr-foot{padding:5px 20px 7px;}
  .cr-wait,.cr-state{padding-top:14px;}
  .cr-result{padding-top:12px;padding-bottom:12px;}
  .cr-snippet-text{font-size:14px;line-height:1.65;}
  .cr-intent-panel{margin-top:10px;padding-top:10px;padding-bottom:9px;}
  .cr-intent-summary{margin:5px 0 7px;font-size:15px;}
  .cr-intent-foot{margin-top:7px;padding-top:5px;}
}
@media (prefers-reduced-motion:reduce){
  .cr-root,.cr-palette{animation:none;}
  .cr-root *,.cr-icon.is-spinning{transition:none!important;animation:none!important;}
  .cr-progress.is-indeterminate>i{width:100%!important;opacity:.55;}
}
`

    function Launcher(props) {
      const wide = props.wide !== false
      return h(React.Fragment, null,
        h('style', null, LAUNCHER_CSS),
        h('button', {
          type: 'button',
          className: `cr-launcher${wide ? '' : ' cr-launcher--rail'}`,
          'aria-label': TITLE,
          title: wide ? undefined : TITLE,
          'aria-haspopup': 'dialog',
          onClick: () => setOpen(true),
        },
        h(Icon, { name: 'archiveSearch', size: wide ? 18 : 19, className: 'cr-launcher-icon' }),
        wide && h('span', { className: 'cr-launcher-label' }, '全对话搜索'),
        wide && h('span', { className: 'cr-launcher-hint', 'aria-hidden': 'true' }, SHORTCUT)))
    }

    function Palette({ onClose, openSession, locateSnippet }) {
      const [query, setQuery] = useState('')
      const [composing, setComposing] = useState(false)
      const [debouncedQuery, setDebouncedQuery] = useState('')
      const [scope, setScope] = useState('all')
      const [status, setStatus] = useState(null)
      const [statusError, setStatusError] = useState('')
      const [pollVersion, setPollVersion] = useState(0)
      const [retryNonce, setRetryNonce] = useState(0)
      const [searchState, setSearchState] = useState(IDLE_SEARCH)
      const [selectedIndex, setSelectedIndex] = useState(0)
      const [expandedIds, setExpandedIds] = useState(() => new Set())
      const [openingId, setOpeningId] = useState(null)
      const [openingSnippetSeq, setOpeningSnippetSeq] = useState(null)
      const [operationError, setOperationError] = useState('')
      const [refreshBusy, setRefreshBusy] = useState(false)
      const [intentEnabled, setIntentEnabled] = useState(readStoredIntent)
      const [, setHistoryRevision] = useState(0)

      const inputRef = useRef(null)
      const dialogRef = useRef(null)
      const previousFocusRef = useRef(null)
      const requestSeq = useRef(0)
      const searchAbortRef = useRef(null)
      const jumpAbortRef = useRef(null)
      const searchKeyRef = useRef('')
      const itemRefs = useRef([])
      const historyRef = useRef(null)
      if (historyRef.current === null) historyRef.current = readStoredHistory()
      const skipHistoryOnceRef = useRef(false)

      const indexReady = Boolean(status && (status.indexedSessions > 0 || status.phase === 'ready'))
      const generation = status ? Number(status.generation) || 0 : 0
      const hardStatusError = !indexReady && Boolean(status && status.phase === 'error')
      const showingScope = debouncedQuery !== ''
      const corpusCounts = status
        ? { all: status.indexedSessions || 0, active: status.activeSessions || 0, archived: status.archivedSessions || 0 }
        : EMPTY_COUNTS
      const counts = showingScope ? (searchState.counts || EMPTY_COUNTS) : corpusCounts
      const results = Array.isArray(searchState.results) ? searchState.results : []
      const showResults = Boolean(indexReady && showingScope && searchState.query === debouncedQuery && searchState.scope === scope && (searchState.phase === 'ready' || searchState.phase === 'refreshing') && results.length > 0)
      const busyStatus = Boolean(status && (status.phase === 'loading' || status.phase === 'refreshing')) || refreshBusy
      const hotTerms = deriveHotTerms(historyRef.current)

      // Entry focus, initial selection and focus restoration.
      useEffect(() => {
        previousFocusRef.current = document.activeElement
        const timer = setTimeout(() => {
          const input = inputRef.current
          if (input) {
            try { input.focus(); input.select() } catch { /* focus is a progressive enhancement */ }
          }
        }, 30)
        return () => {
          clearTimeout(timer)
          const previous = previousFocusRef.current
          if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
            try { previous.focus() } catch { /* the old element may be gone */ }
          }
        }
      }, [])

      useEffect(() => () => {
        if (jumpAbortRef.current) jumpAbortRef.current.abort()
      }, [])

      // Debounce typing and pause while an IME composition is active.
      useEffect(() => {
        if (composing) return undefined
        const trimmed = query.trim()
        if (trimmed === '' || !hasSearchableText(trimmed)) {
          setDebouncedQuery('')
          return undefined
        }
        const timer = setTimeout(() => setDebouncedQuery(trimmed), 180)
        return () => clearTimeout(timer)
      }, [query, composing])

      // Status polling. It stops as soon as the index is ready; the refresh
      // button or a search that starts a background refresh restarts it.
      useEffect(() => {
        let cancelled = false
        let timer = null
        const tick = async () => {
          try {
            const response = await fetch(`${API}/status`, { credentials: 'same-origin', headers: { accept: 'application/json' } })
            const data = await response.json()
            if (!response.ok) throw new Error(data && data.error && data.error.message ? data.error.message : '索引状态不可用')
            if (cancelled) return
            setStatus(data)
            setStatusError('')
            if (data.phase === 'loading' || data.phase === 'refreshing' || (data.phase === 'idle' && !data.indexedSessions)) {
              timer = setTimeout(tick, 450)
            }
          } catch (error) {
            if (cancelled) return
            setStatusError(error && error.message ? error.message : '无法连接本地索引')
            setStatus((previous) => {
              if (previous && previous.indexedSessions > 0) {
                return { ...previous, error: { code: 'STATUS_FAILED', message: '无法连接本地索引服务' } }
              }
              return {
                phase: 'error', done: 0, total: 0, indexedSessions: 0, archivedSessions: 0,
                activeSessions: 0, messageCount: 0, updatedAt: null, generation: 0,
                error: { code: 'STATUS_FAILED', message: '无法连接本地索引服务' },
              }
            })
          }
        }
        tick()
        return () => { cancelled = true; if (timer) clearTimeout(timer) }
      }, [pollVersion])

      // Run a new search whenever the settled query, scope, index generation
      // or explicit retry changes. A monotonically increasing sequence number
      // plus AbortController keeps late responses from overwriting newer ones.
      useEffect(() => {
        if (debouncedQuery === '') {
          requestSeq.current += 1
          if (searchAbortRef.current) searchAbortRef.current.abort()
          searchKeyRef.current = ''
          setSearchState(IDLE_SEARCH)
          setSelectedIndex(0)
          setOperationError('')
          return undefined
        }

        if (!indexReady) {
          if (hardStatusError) {
            setSearchState({
              phase: 'error', query: debouncedQuery, scope, results: [], counts: EMPTY_COUNTS,
              tookMs: 0, indexing: false, truncated: false, intent: null, error: (status && status.error && status.error.message) || '无法读取本地对话历史，请稍后重试。',
            })
          } else {
            setSearchState((previous) => ({
              ...previous, phase: 'indexing', query: debouncedQuery, scope, results: [],
              counts: EMPTY_COUNTS, tookMs: 0, indexing: true, truncated: false, intent: null, error: null,
            }))
          }
          return undefined
        }

        const key = `${intentEnabled ? 'intent' : 'lexical'}\u0000${debouncedQuery}\u0000${scope}`
        const sameSearch = searchKeyRef.current === key
        searchKeyRef.current = key
        const sequence = requestSeq.current + 1
        requestSeq.current = sequence
        if (searchAbortRef.current) searchAbortRef.current.abort()
        const controller = new AbortController()
        searchAbortRef.current = controller
        setSearchState((previous) => {
          if (sameSearch && previous.phase === 'ready' && previous.results.length > 0) {
            return { ...previous, phase: 'refreshing', truncated: false, error: null }
          }
          return {
            phase: intentEnabled ? 'intent-loading' : 'loading', query: debouncedQuery, scope, results: [], counts: EMPTY_COUNTS,
            tookMs: 0, indexing: false, truncated: false, intent: null, error: null,
          }
        })
        if (!sameSearch) {
          setSelectedIndex(0)
          setExpandedIds(new Set())
          setOperationError('')
        }
        const intentQuery = intentEnabled ? limitQueryForIntent(debouncedQuery) : debouncedQuery
        const intentQueryTruncated = intentEnabled && intentQuery !== debouncedQuery
        const historyPayload = historyRequestPayload(historyRef.current, debouncedQuery)
        if (!skipHistoryOnceRef.current) {
          historyRef.current = addHistoryQuery(historyRef.current, debouncedQuery)
          writeStoredHistory(historyRef.current)
          setHistoryRevision((value) => value + 1)
        }
        skipHistoryOnceRef.current = false
        let requestUrl
        let requestInit
        if (intentEnabled) {
          requestUrl = `${API}/intent-search`
          requestInit = {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ q: intentQuery, scope, limit: 30, history: historyPayload }),
            signal: controller.signal,
          }
        } else {
          const params = new URLSearchParams({ q: debouncedQuery, scope, limit: '30' })
          requestUrl = `${API}/search?${params.toString()}`
          requestInit = { signal: controller.signal, credentials: 'same-origin', headers: { accept: 'application/json' } }
        }
        fetch(requestUrl, requestInit).then(async (response) => {
          let data
          try { data = await response.json() } catch { throw new Error('搜索响应无法读取，请重试。') }
          if (!response.ok) throw new Error(data && data.error && data.error.message ? data.error.message : '搜索暂时不可用，请重试。')
          if (sequence !== requestSeq.current) return
          if (data.indexing) {
            setSearchState({
              phase: 'indexing', query: debouncedQuery, scope, results: [], counts: EMPTY_COUNTS,
              tookMs: 0, indexing: true, truncated: false, intent: null, error: null,
            })
            setPollVersion((value) => value + 1)
            return
          }
          setSearchState({
            phase: 'ready', query: debouncedQuery, scope,
            results: Array.isArray(data.results) ? data.results : [],
            counts: data.counts || EMPTY_COUNTS,
            tookMs: Number(data.tookMs) || 0,
            indexing: false,
            truncated: Boolean(data.truncated) || intentQueryTruncated,
            intent: data.intent || null,
            error: null,
          })
          setSelectedIndex(0)
          if (data.phase === 'refreshing' || data.phase === 'loading') {
            setStatus((previous) => (previous ? { ...previous, phase: data.phase } : previous))
            setPollVersion((value) => value + 1)
          }
        }).catch((error) => {
          if (error && error.name === 'AbortError') return
          if (sequence !== requestSeq.current) return
          setSearchState((previous) => ({
            ...previous, phase: 'error',
            error: (error && error.message) || '搜索暂时不可用，请重试。', indexing: false,
          }))
        })
        return () => controller.abort()
      }, [debouncedQuery, scope, indexReady, generation, retryNonce, hardStatusError, intentEnabled])

      const activeResult = results.length > 0 ? results[Math.min(selectedIndex, results.length - 1)] : null
      useEffect(() => {
        const node = itemRefs.current[selectedIndex]
        if (node && typeof node.scrollIntoView === 'function') {
          try { node.scrollIntoView({ block: 'nearest' }) } catch { /* not essential */ }
        }
      }, [selectedIndex, searchState.results])

      const moveSelection = useCallback((delta) => {
        if (results.length === 0) return
        setSelectedIndex((current) => (current + delta + results.length) % results.length)
      }, [results])

      const chooseExample = (value) => {
        setQuery(value)
        setDebouncedQuery(value)
        if (inputRef.current) {
          try { inputRef.current.focus(); inputRef.current.select() } catch { /* optional */ }
        }
      }

      const clearQuery = () => {
        setQuery('')
        setDebouncedQuery('')
        setOperationError('')
        if (inputRef.current) {
          try { inputRef.current.focus() } catch { /* optional */ }
        }
      }

      const toggleIntent = () => {
        const next = !intentEnabled
        setIntentEnabled(next)
        writeStoredIntent(next)
        setOperationError('')
      }

      const clearSearchHistory = () => {
        historyRef.current = { queries: [], opened: [], heat: {} }
        writeStoredHistory(historyRef.current)
        if (debouncedQuery !== '') skipHistoryOnceRef.current = true
        setHistoryRevision((value) => value + 1)
        if (debouncedQuery !== '') setRetryNonce((value) => value + 1)
      }

      const handleRefresh = async (force) => {
        if (refreshBusy || busyStatus) return
        setRefreshBusy(true)
        setOperationError('')
        try {
          const response = await fetch(`${API}/refresh`, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ force: force === true }),
          })
          const data = await response.json().catch(() => null)
          if (!response.ok) throw new Error(data && data.error && data.error.message ? data.error.message : '无法开始更新索引')
          setStatus((previous) => (previous ? { ...previous, phase: previous.indexedSessions > 0 ? 'refreshing' : 'loading', error: null } : previous))
          setPollVersion((value) => value + 1)
        } catch (error) {
          setOperationError((error && error.message) || '无法开始更新索引，请稍后重试。')
        } finally {
          setRefreshBusy(false)
        }
      }

      const openResult = useCallback(async (item, requestedSnippet = null) => {
        if (!item || openingId !== null) return
        const snippet = requestedSnippet && typeof requestedSnippet === 'object' ? requestedSnippet : null
        setOperationError('')
        setOpeningId(item.id)
        setOpeningSnippetSeq(snippet ? snippet.seq : null)
        const controller = new AbortController()
        jumpAbortRef.current = controller
        try {
          if (item.archived) {
            const response = await fetch(`${API}/unarchive`, {
              method: 'POST', credentials: 'same-origin',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify({ sessionId: item.id }),
              signal: controller.signal,
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data && data.error && data.error.message ? data.error.message : '无法恢复该对话')
          }
          const nextOpened = [
            { title: item.title || '', workspace: item.workspace || '' },
            ...historyRef.current.opened.filter(existing => !(existing.title === item.title && existing.workspace === item.workspace)),
          ].slice(0, HISTORY_MAX_OPENED)
          historyRef.current = { ...historyRef.current, opened: nextOpened }
          writeStoredHistory(historyRef.current)
          throwIfAborted(controller.signal)
          openSession(item.id)
          if (snippet) {
            await locateSnippet(item.id, snippet, controller.signal)
            throwIfAborted(controller.signal)
          }
          if (jumpAbortRef.current === controller) jumpAbortRef.current = null
          setOpeningId(null)
          setOpeningSnippetSeq(null)
          onClose()
        } catch (error) {
          if (jumpAbortRef.current === controller) jumpAbortRef.current = null
          setOpeningId(null)
          setOpeningSnippetSeq(null)
          if (error && error.name === 'AbortError') return
          setOperationError(`${snippet ? '定位失败' : '打开失败'}：${(error && error.message) || '请稍后重试。'}${snippet ? `（对话已打开；可点「${item.archived ? '仅恢复并打开' : '仅打开对话'}」直接查看）` : ''}`)
        }
      }, [openingId, openSession, locateSnippet, onClose])

      const toggleExpanded = (id) => {
        setExpandedIds((current) => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      const onDialogKeyDown = (event) => {
        if (event.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
          return
        }
        if (event.key === 'Tab') {
          const dialog = dialogRef.current
          if (!dialog) return
          const focusable = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
            .filter((node) => node.getClientRects().length > 0)
          if (focusable.length === 0) {
            event.preventDefault()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !dialog.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last) {
            event.preventDefault()
            first.focus()
          }
          return
        }
        const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp'
        if (arrow && results.length > 0) {
          const target = event.target
          const isInput = target === inputRef.current
          const isDialog = target === dialogRef.current
          if (isInput || isDialog) {
            event.preventDefault()
            moveSelection(event.key === 'ArrowDown' ? 1 : -1)
            return
          }
        }
        const inputMatchesShownResults = query.trim() === debouncedQuery
          && showResults
          && searchState.query === debouncedQuery
          && searchState.scope === scope
        if (event.key === 'Enter' && event.target === inputRef.current && results.length > 0
          && !composing && activeResult && inputMatchesShownResults) {
          event.preventDefault()
          const bestSnippet = Array.isArray(activeResult.snippets) && activeResult.snippets.length > 0
            ? activeResult.snippets[0]
            : null
          openResult(activeResult, bestSnippet)
        }
      }

      const onInputChange = (event) => {
        const value = event.target.value
        setQuery(value)
        if (value.trim() === '') setDebouncedQuery('')
      }

      const onSubmit = (event) => {
        event.preventDefault()
        const trimmed = query.trim()
        if (trimmed === '' || !hasSearchableText(trimmed)) {
          setDebouncedQuery('')
          return
        }
        if (trimmed === debouncedQuery) setRetryNonce((value) => value + 1)
        else setDebouncedQuery(trimmed)
      }

      const onBackdropMouseDown = (event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault()
          onClose()
        }
      }

      let body
      if (!debouncedQuery) {
        if (hardStatusError) {
          body = h(ErrorState, {
            message: (status && status.error && status.error.message) || statusError || '无法读取本地对话历史，请稍后重试。',
            onRetry: () => { setRetryNonce((value) => value + 1); void handleRefresh(true) },
            onRebuild: () => handleRefresh(true),
          })
        } else {
          body = h(EmptyState, { onExample: chooseExample, intentEnabled, hotTerms })
        }
      } else if (!indexReady) {
        if (hardStatusError) {
          body = h(ErrorState, {
            message: (status && status.error && status.error.message) || statusError || '无法读取本地对话历史，请稍后重试。',
            onRetry: () => { setRetryNonce((value) => value + 1); void handleRefresh(true) },
            onRebuild: () => handleRefresh(true),
          })
        } else {
          body = h(InitialIndexing, { status })
        }
      } else if (searchState.phase === 'error') {
        body = h(ErrorState, {
          message: `${searchState.error || '搜索暂时不可用，请重试。'}`,
          retryLabel: '重试搜索',
          onRetry: () => setRetryNonce((value) => value + 1),
          onRebuild: () => handleRefresh(true),
        })
      } else if (searchState.phase === 'indexing') {
        body = h(InitialIndexing, { status })
      } else if (searchState.phase === 'intent-loading') {
        body = h(IntentWaiting, { query: debouncedQuery })
      } else if (!showResults) {
        if (searchState.phase === 'ready' || searchState.phase === 'refreshing') {
          if (searchState.query === debouncedQuery && searchState.scope === scope && (searchState.counts[scope] || 0) === 0) {
            body = h(NoResults, { counts: searchState.counts, scope, onShowAll: () => setScope('all'), onRebuild: () => handleRefresh(true) })
          } else {
            body = h(SearchWaiting, { query: debouncedQuery })
          }
        } else {
          body = h(SearchWaiting, { query: debouncedQuery })
        }
      } else {
        const totalInScope = Number(searchState.counts[scope]) || 0
        const moreThanShown = totalInScope > results.length
        body = h(React.Fragment, null,
          h('div', { className: 'cr-summary', 'aria-live': 'polite' },
            h('span', null, '找到 ', h('strong', null, `${formatCount(totalInScope)} 个相关对话`), moreThanShown ? `，显示前 ${results.length} 个` : ''),
            h('span', { className: 'cr-summary-meta' }, searchState.phase === 'refreshing'
              ? '正在更新…'
              : (intentEnabled && searchState.intent && searchState.intent.status === 'ready' ? '按意图相关度优先' : '按相关度排序'))),
          h('div', { className: 'cr-results', role: 'list', 'aria-label': '相关对话结果', 'aria-busy': searchState.phase === 'refreshing' ? 'true' : 'false' },
            results.map((item, index) => h(ResultCard, {
              key: item.id,
              item, index, selected: index === selectedIndex,
              expanded: expandedIds.has(item.id),
              openingId,
              openingSnippetSeq,
              onSelect: setSelectedIndex,
              onOpen: openResult,
              onToggleExpand: toggleExpanded,
              itemRef: (node) => { itemRefs.current[index] = node },
        }))))
      }

      const localHistoryAvailable = historyRef.current.queries.length > 0 || historyRef.current.opened.length > 0
      const showIntentPanel = Boolean(showingScope
        && searchState.query === debouncedQuery
        && searchState.scope === scope
        && searchState.intent
        && searchState.phase !== 'intent-loading'
        && searchState.phase !== 'indexing')
      const bodyWithIntent = showIntentPanel
        ? h(React.Fragment, null,
          h(IntentPanel, {
            intent: searchState.intent,
            onRetry: () => setRetryNonce((value) => value + 1),
            onClearHistory: clearSearchHistory,
            canClearHistory: localHistoryAvailable,
          }),
          body)
        : body

      const statusText = statusLabel(status)
      const tabData = [
        ['all', '全部'],
        ['active', '在档'],
        ['archived', '已归档'],
      ]

      const spineEl = h('aside', { className: 'cr-spine', 'aria-hidden': 'true' },
        h('div', { className: 'cr-spine-brand' }, h(HeaderMark)),
        h('div', { className: 'cr-spine-word' }, '私人记忆卷宗'),
        h('div', { className: 'cr-spine-small' }, 'DSH · LOCAL ARCHIVE'),
        h('div', { className: 'cr-spine-bottom' },
          h('i'),
          h('strong', null, status ? formatCount(status.indexedSessions) : '—'),
          h('span', null, '份对话'),
          h('span', null, status ? `${formatCount(status.archivedSessions)} 归档` : '')))

      const searchForm = h('form', { className: 'cr-search', role: 'search', onSubmit },
        h(Icon, { name: 'search', size: 20, className: 'cr-search-icon' }),
        h('input', {
          ref: inputRef,
          id: 'cr-search-input',
          className: 'cr-input',
          type: 'text',
          role: 'searchbox',
          value: query,
          placeholder: '比如：做高质量视频，或那次排查里的报错…',
          'aria-label': '描述你还记得的对话内容',
          'aria-controls': 'cr-results',
          autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false,
          enterKeyHint: 'search',
          onChange: onInputChange,
          onCompositionStart: () => setComposing(true),
          onCompositionEnd: (event) => {
            setComposing(false)
            const value = event.currentTarget.value
            setQuery(value)
            if (value.trim() === '') setDebouncedQuery('')
          },
        }),
        query !== '' && h('button', {
          type: 'button', className: 'cr-clear', onClick: clearQuery,
          'aria-label': '清空搜索', title: '清空搜索',
        }, h(Icon, { name: 'close', size: 15 })),
        h('button', {
          type: 'submit', className: 'cr-search-submit', disabled: !hasSearchableText(query),
          'aria-label': '立即检索', title: '立即检索',
        }, h('span', null, '检索'), h(Icon, { name: 'arrowRight', size: 15 })))

      const headerEl = h('header', { className: 'cr-head' },
        h('div', { className: 'cr-head-top' },
          h('span', { className: 'cr-head-mark' }, h(HeaderMark)),
          h('p', { className: 'cr-eyebrow' }, 'DSH · 本地记忆索引'),
          h('span', { className: 'cr-folio', 'aria-hidden': 'true' }, '卷 01 / 私人卷宗'),
          h('div', { className: 'cr-head-actions' },
            h('kbd', { className: 'cr-kbd', 'aria-label': `快捷键 ${SHORTCUT}` }, SHORTCUT),
            h('button', {
              type: 'button', className: 'cr-icon-btn', onClick: onClose,
              'aria-label': '关闭全对话历史模糊搜索', title: '关闭',
            }, h(Icon, { name: 'close', size: 19 })))),
        h('h1', { id: 'cr-title', className: 'cr-title' }, '全对话历史', h('span', { className: 'cr-title-accent' }, '模糊搜索')),
        h('p', { id: 'cr-subtitle', className: 'cr-subtitle' }, '不必记得标题。描述你还记得的那个片段。'),
        searchForm)

      const toolbarRightEl = h('div', { className: 'cr-toolbar-right' },
        h('button', {
          type: 'button', className: 'cr-intent-switch', role: 'switch',
          'aria-checked': intentEnabled ? 'true' : 'false',
          'aria-label': '意图增强：让当前 DSH 模型根据搜索历史扩展检索关键词',
          title: '意图增强：开启后会把当前搜索词、最近搜索记录与最近打开对话的标题/工作区交给当前 DSH 模型来扩展关键词，不会发送完整对话正文。',
          onClick: toggleIntent,
        },
        h('span', { className: 'cr-intent-track', 'aria-hidden': 'true' }, h('i')),
        h('span', { className: 'cr-intent-switch-label' }, '意图增强')),
        h('div', { className: 'cr-index-strip' },
          h('span', {
            className: `cr-index-dot${busyStatus ? ' is-busy' : (status && (status.phase === 'error' || status.error)) ? ' is-error' : ''}`,
            'aria-hidden': 'true',
          }),
          h('span', { className: 'cr-index-text', id: 'cr-index-text', title: statusText }, statusText),
          h('button', {
            type: 'button', className: 'cr-icon-btn cr-refresh-btn', onClick: () => handleRefresh(false),
            disabled: busyStatus,
            'aria-label': '刷新索引，重新读取有变化的对话', title: '刷新索引',
          }, h(Icon, { name: 'refresh', size: 16, className: busyStatus ? 'is-spinning' : '' }))))

      const toolbarEl = h('div', { className: 'cr-toolbar' },
        h('div', { className: 'cr-tabs', role: 'group', 'aria-label': '筛选归档状态' },
          tabData.map(([value, label]) => h('button', {
            key: value, type: 'button', className: 'cr-tab',
            'aria-pressed': scope === value ? 'true' : 'false',
            onClick: () => { if (scope !== value) { setExpandedIds(new Set()); setScope(value) } },
          }, label, h('span', { className: 'cr-tab-count' }, formatCount(counts[value] || 0))))),
        toolbarRightEl)

      const busy = searchState.phase === 'loading' || searchState.phase === 'indexing' || searchState.phase === 'intent-loading'
      const mainEl = h('main', { className: 'cr-body', id: 'cr-results', 'aria-busy': busy ? 'true' : 'false' },
        searchState.truncated && searchState.query === debouncedQuery
          && h('p', { className: 'cr-truncation-note', role: 'status' }, '查询已截断：本次只比较前 200 个字符。'),
        bodyWithIntent)

      const footerEl = h('footer', { className: 'cr-foot' },
        h('div', { className: 'cr-keys', 'aria-hidden': 'true' },
          h('span', null, h('kbd', { className: 'cr-key' }, '↑'), h('kbd', { className: 'cr-key' }, '↓'), '选择'),
          h('span', null, h('kbd', { className: 'cr-key' }, '↵'), '定位'),
          h('span', null, h('kbd', { className: 'cr-key' }, 'Esc'), '关闭')),
        h('div', { className: 'cr-foot-right' },
          localHistoryAvailable && h('button', {
            type: 'button', className: 'cr-history-clear', onClick: clearSearchHistory,
            'aria-label': '清除本地保存的搜索与打开历史',
            title: '清除本地保存的搜索词与打开记录（不清除对话或索引）',
          }, '清除历史'),
          h('div', { className: 'cr-privacy' },
            h(Icon, { name: 'shield', size: 14 }),
            h('span', null, intentEnabled ? '意图增强已开启 · 仅发送查询与历史摘要，不发送正文' : '本地检索 · 内容不离开这台设备'))))

      const paletteEl = h('section', {
        ref: dialogRef,
        className: 'cr-palette',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'cr-title',
        'aria-describedby': 'cr-subtitle',
        onKeyDown: onDialogKeyDown,
      },
      spineEl,
      h('div', { className: 'cr-main' },
        headerEl,
        toolbarEl,
        mainEl,
        operationError && h('div', { className: 'cr-op-error', role: 'alert' },
          h(Icon, { name: 'info', size: 15 }),
          h('span', null, operationError)),
        footerEl))

      return h(React.Fragment, null,
        h('style', null, OVERLAY_CSS),
        h('div', { className: 'cr-root', onMouseDown: onBackdropMouseDown }, paletteEl))
    }

    function OverlayHost({ openSession, locateSnippet }) {
      const open = useOpen()
      useEffect(() => {
        const handleKeyDown = (event) => {
          if (event.defaultPrevented || event.repeat || event.isComposing) return
          if ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.key === 'k' || event.key === 'K')) {
            event.preventDefault()
            event.stopPropagation()
            setOpen(!openStore.open)
          }
        }
        window.addEventListener('keydown', handleKeyDown, true)
        return () => window.removeEventListener('keydown', handleKeyDown, true)
      }, [])
      if (!open) return null
      return h(Palette, { onClose: () => setOpen(false), openSession, locateSnippet })
    }

    return {
      inject: ['slots'],
      __test__: {
        addHistoryQuery, deriveHotTerms, quoteHotTerm, HOT_DEFAULT_TERMS, HOT_ROTATE_MS,
        anchorKeyFromEvent, compactForJump, jumpTextCandidates, locateConversationSnippet,
      },
      apply(ctx) {
        const openSession = (sessionId) => {
          const workspaceService = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : ctx.uiWorkspace
          if (!workspaceService || typeof workspaceService.openSession !== 'function') {
            throw new Error('DSH 的会话打开服务暂时不可用')
          }
          workspaceService.openSession(sessionId)
        }
        const locateSnippet = (sessionId, snippet, signal) => locateConversationSnippet(sessionId, snippet, {
          signal,
          getSessions: () => (typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions),
        })
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'conversation-recall-launcher',
          order: 20,
        }, Launcher))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'conversation-recall-overlay',
          order: 50,
        }, (props) => h(OverlayHost, { ...props, openSession, locateSnippet })))
      },
    }
  },
})
