/**
 * Local, dependency-free fuzzy search for DSH conversation history.
 *
 * The scoring is deliberately deterministic: Han bigrams, Latin words and
 * character trigrams are weighted by corpus document frequency, then combined
 * with character coverage, order coverage, title coverage and an exact-phrase
 * bonus. It does not call a model or the network.
 */

export const SEARCH_VERSION = 1
export const MAX_QUERY_CHARS = 200
export const DEFAULT_LIMIT = 30
// Internal intent merging uses searchConversationCandidates() instead of this
// result page limit, so it can evaluate all candidates without materializing
// snippets. The HTTP API still enforces its own user-facing 1–50 page limit.
export const MAX_LIMIT = 200
export const DEFAULT_THRESHOLD = 0.32
export const SNIPPET_LENGTH = 176
export const MAX_SNIPPETS_PER_RESULT = 3

const HAN_RUN = /\p{Script=Han}+/gu
const WORD_RUN = /[\p{L}\p{N}]+/gu
const COMPACT_STRIP = /[\s\p{P}\p{S}]+/gu
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g

// Whole words people put around the thing they actually remember. Filtering
// only whole Intl.Segmenter tokens keeps words such as "做法" or "看板"
// intact while turning "我想找之前那个做高质量视频的对话" into its content
// words. This is query cleanup, not an attempt at semantic expansion.
const QUERY_STOP_WORDS = new Set([
  '做', '弄', '搞', '找', '找找', '想', '要', '请', '帮', '帮我', '我想找', '帮我找', '帮我搜',
  '我想', '我要', '想要', '我找', '帮我搜', '帮我查', '协助', '麻烦',
  '的', '地', '得', '了', '着', '过', '吗', '呢', '吧', '啊', '呀', '哦', '和', '与', '及', '或',
  '我', '你', '他', '她', '它', '我们', '你们', '他们', '这', '那', '这个', '那个', '这些', '那些',
  '一个', '一下', '之前', '以前', '刚才', '过去', '曾经', '关于', '有关', '对于', '里面', '之中',
  '如何', '怎么', '怎样', '什么', '为什么', '哪些', '哪里', '哪个', '有没有', '是否', '可以', '能不能',
  '对话', '聊天', '记录', '内容', '东西', '事情', '问题', '帮我找一下', '查一下', '搜一下', '找一下',
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'for', 'in', 'on', 'with', 'about', 'how', 'what',
  'where', 'which', 'who', 'please', 'find', 'search', 'my', 'me', 'i', 'we', 'our', 'that', 'this',
])

let zhWordSegmenter
try {
  zhWordSegmenter = new Intl.Segmenter('zh', { granularity: 'word' })
} catch {
  zhWordSegmenter = undefined
}

function cleanQueryWords(normalized) {
  if (normalized === '') return normalized
  // The segmenter splits colloquial "那次" into 那 + 次; strip the whole
  // filler phrase first when it modifies a following noun.
  normalized = normalizeText(normalized.replace(/(?:那次|这次|上次|下次)(?=的|那个|这个)/g, ' '))
  if (zhWordSegmenter !== undefined) {
    const kept = []
    let removed = false
    for (const part of zhWordSegmenter.segment(normalized)) {
      if (part.isWordLike && QUERY_STOP_WORDS.has(part.segment)) {
        removed = true
        // Keep a boundary where a word was removed: joining "另" and "主题"
        // directly after dropping "一个" would invent a bogus "另主" bigram.
        kept.push(' ')
        continue
      }
      kept.push(part.segment)
    }
    const cleaned = normalizeText(kept.join(''))
    if (removed && cleaned !== '') return cleaned
  }
  // Conservative fallback for runtimes without Intl.Segmenter: only strip
  // the longest unambiguous multi-character fillers.
  const fallback = normalizeText(normalized.replace(/(?:帮我找|我想找|之前|以前|那个|这个|关于|有关|如何|怎么|什么|对话记录|聊天记录|对话|聊天)/gu, ' '))
  return fallback === '' ? normalized : fallback
}

/**
 * Normalize text for matching and stable output. The input is never executed
 * or interpreted as HTML.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(ZERO_WIDTH, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Remove whitespace and punctuation so cross-punctuation phrases and order
 * comparisons do not depend on an editor's punctuation style.
 * @param {string} normalized
 * @returns {string}
 */
export function compactText(normalized) {
  return normalized.replace(COMPACT_STRIP, '')
}

function codePoints(value) {
  return Array.from(value)
}

function trimToCodePoints(value, max) {
  const points = codePoints(value)
  if (points.length <= max) return value
  return points.slice(0, max).join('')
}

/**
 * Build the query's content features and its compact matching string.
 * @param {string} rawQuery
 */
export function buildQuery(rawQuery) {
  const rawNormalized = normalizeText(rawQuery)
  const exceeded = codePoints(rawNormalized).length > MAX_QUERY_CHARS
  let normalized = trimToCodePoints(rawNormalized, MAX_QUERY_CHARS)

  // Strip whole filler words only when content remains; a query made solely
  // of filler words is searched literally instead of becoming empty.
  normalized = cleanQueryWords(normalized)
  const compact = compactText(normalized)

  const featureMap = new Map()
  const add = (kind, text, baseWeight) => {
    if (text === '') return
    const key = `${kind}:${text}`
    if (featureMap.has(key)) return
    featureMap.set(key, { key, kind, text, baseWeight })
  }

  for (const run of normalized.match(HAN_RUN) ?? []) {
    const chars = codePoints(run)
    if (chars.length === 1) {
      add('char', run, 0.8)
      continue
    }
    for (let i = 0; i < chars.length - 1; i++) add('bigram', chars[i] + chars[i + 1], 1)
  }

  const nonHan = normalized.replace(HAN_RUN, ' ')
  for (const word of nonHan.match(WORD_RUN) ?? []) {
    const chars = codePoints(word)
    if (chars.length === 1) {
      add('char', word, 0.8)
      continue
    }
    add('word', word, 1)
    if (chars.length >= 4) {
      for (let i = 0; i < chars.length - 2; i++) {
        add('gram3', chars.slice(i, i + 3).join(''), 0.35)
      }
    }
  }

  // Exotic scripts without Han/word runs still get a deterministic fallback.
  if (featureMap.size === 0 && compact !== '') {
    for (const ch of codePoints(compact)) add('char', ch, 0.7)
  }

  // Multi-character word-level anchors from the same segmenter. Requiring
  // these anchors is an alternative recall path for documents that discuss
  // the same topic without using the exact adjective+noun bigram (for example
  // a video note that says 质量 and 视频 in different sentences).
  const keyTokens = []
  if (zhWordSegmenter !== undefined) {
    const seenTokens = new Set()
    for (const part of zhWordSegmenter.segment(normalized)) {
      if (!part.isWordLike || QUERY_STOP_WORDS.has(part.segment)) continue
      if (codePoints(part.segment).length < 2 || seenTokens.has(part.segment)) continue
      seenTokens.add(part.segment)
      keyTokens.push(part.segment)
    }
  }

  return {
    original: String(rawQuery ?? '').trim(),
    normalized,
    compact,
    chars: [...new Set(codePoints(compact))],
    features: [...featureMap.values()],
    keyTokens,
    truncated: exceeded,
  }
}

/**
 * Attach normalized document text. Prepared documents are larger but make
 * repeated queries cheap; callers may prepare once and query many times.
 * @template T
 * @param {T & {title?: string, messages?: Array<{text?: string}>}} doc
 * @returns {T & {_haystack: string, _compact: string, _titleNorm: string}}
 */
export function prepareDocument(doc) {
  if (typeof doc._haystack === 'string' && typeof doc._compact === 'string') return doc
  const parts = [doc.title ?? '']
  for (const message of doc.messages ?? []) parts.push(message.text ?? '')
  const haystack = normalizeText(parts.join('\n'))
  return Object.assign(doc, {
    _haystack: haystack,
    _compact: compactText(haystack),
    _titleNorm: normalizeText(doc.title ?? ''),
  })
}

/**
 * @template T
 * @param {readonly T[]} docs
 * @returns {Array<T & {_haystack: string, _compact: string, _titleNorm: string}>}
 */
export function prepareCorpus(docs) {
  return docs.map(doc => prepareDocument(doc))
}

function countOrdered(chars, compactHaystack) {
  let position = 0
  let matched = 0
  for (const ch of chars) {
    const index = compactHaystack.indexOf(ch, position)
    if (index < 0) continue
    matched += 1
    position = index + ch.length
  }
  return chars.length === 0 ? 0 : matched / chars.length
}

function countCharacterCoverage(chars, haystack) {
  if (chars.length === 0) return 0
  let matched = 0
  for (const ch of chars) if (haystack.includes(ch)) matched += 1
  return matched / chars.length
}

/**
 * An anchor-only match must be locally coherent. For a two-token query both
 * content words have to occur in the same message, reasonably near each other;
 * this rejects long transcripts that merely mention both topics in different
 * messages. Multi-token queries do not use the anchor path at all.
 * @param {{messages?: Array<{text?: string}>}} doc
 * @param {string[]} keyTokens
 * @param {number} maxSpan
 */
function hasNearbyAnchorEvidence(doc, keyTokens, maxSpan = 320) {
  if (keyTokens.length === 0 || keyTokens.length > 2) return false
  for (const message of doc.messages ?? []) {
    const normalized = normalizeText(message.text ?? '')
    if (!keyTokens.every(token => normalized.includes(token))) continue
    if (keyTokens.length === 1) return true
    const [left, right] = keyTokens
    let best = Infinity
    let leftAt = normalized.indexOf(left)
    let leftSeen = 0
    while (leftAt >= 0 && leftSeen < 24 && best > right.length + 2) {
      let rightAt = normalized.indexOf(right)
      let rightSeen = 0
      while (rightAt >= 0 && rightSeen < 24) {
        const distance = Math.abs(rightAt - leftAt) - Math.min(left.length, right.length)
        if (distance < best) best = distance
        if (best <= 0) break
        rightAt = normalized.indexOf(right, rightAt + right.length)
        rightSeen += 1
      }
      leftAt = normalized.indexOf(left, leftAt + left.length)
      leftSeen += 1
    }
    if (best <= maxSpan) return true
  }
  return false
}

function compareScored(a, b) {
  return b.score - a.score
    || b.doc.updatedAt - a.doc.updatedAt
    || String(a.doc.id).localeCompare(String(b.doc.id))
}

function mergeHighlights(ranges) {
  if (ranges.length === 0) return []
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged = []
  for (const range of sorted) {
    if (range[1] <= range[0]) continue
    const last = merged.at(-1)
    if (last !== undefined && range[0] <= last[1]) {
      if (range[1] > last[1]) last[1] = range[1]
    } else {
      merged.push([range[0], range[1]])
    }
  }
  return merged
}

function gatherRanges(haystack, terms) {
  const ranges = []
  for (const term of terms) {
    if (term === '') continue
    let from = 0
    let occurrences = 0
    while (occurrences < 24) {
      const index = haystack.indexOf(term, from)
      if (index < 0) break
      ranges.push([index, index + term.length])
      from = index + Math.max(1, term.length)
      occurrences += 1
    }
  }
  return ranges
}

function isLowSurrogate(code) {
  return code >= 0xDC00 && code <= 0xDFFF
}

function isHighSurrogate(code) {
  return code >= 0xD800 && code <= 0xDBFF
}

/**
 * Make one readable excerpt around the strongest available match. Returning
 * UTF-16 ranges (instead of prebuilt HTML) keeps conversation text inert: the
 * client slices the plain text and renders the highlighted parts as text.
 * @param {{role: 'user'|'assistant', seq: number, time: number, text: string}} message
 * @param {Array<{kind: string, text: string, weight: number}>} features
 */
export function makeSnippet(message, features) {
  let display = String(message.text ?? '').replace(/\s+/g, ' ').trim()
  if (display === '') return null
  const lowerDisplay = display.toLowerCase()

  let center = 0
  const strongest = [...features].sort((a, b) => b.weight - a.weight)
  for (const feature of strongest) {
    const index = lowerDisplay.indexOf(feature.text)
    if (index >= 0) {
      center = index
      break
    }
  }

  let start = 0
  let end = display.length
  if (display.length > SNIPPET_LENGTH) {
    start = Math.max(0, Math.min(display.length - SNIPPET_LENGTH, center - Math.floor(SNIPPET_LENGTH / 2)))
    end = start + SNIPPET_LENGTH
    if (start > 0 && isLowSurrogate(display.charCodeAt(start))) start -= 1
    if (end < display.length && isHighSurrogate(display.charCodeAt(end - 1))) end += 1
  }

  let snippet = display.slice(start, end)
  const lowerSnippet = snippet.toLowerCase()
  const multiChar = features.filter(feature => feature.kind !== 'char')
  const highlightTerms = [...new Set((multiChar.length > 0 ? multiChar : features).map(feature => feature.text))]
  let highlights = mergeHighlights(gatherRanges(lowerSnippet, highlightTerms))

  const prefix = start > 0 ? '…' : ''
  const suffix = end < display.length ? '…' : ''
  if (prefix !== '') highlights = highlights.map(([from, to]) => [from + prefix.length, to + prefix.length])
  snippet = prefix + snippet + suffix

  return {
    role: message.role === 'assistant' ? 'assistant' : 'user',
    seq: Number(message.seq) || 0,
    time: Number(message.time) || 0,
    text: snippet,
    highlights,
  }
}

function publicDoc(doc) {
  return {
    id: String(doc.id),
    title: String(doc.title ?? '未命名对话'),
    workspace: String(doc.workspace ?? '未归属工作区'),
    archived: Boolean(doc.archived),
    createdAt: Number(doc.createdAt) || 0,
    updatedAt: Number(doc.updatedAt) || 0,
  }
}

function isInScope(doc, scope) {
  if (scope === 'active') return !doc.archived
  if (scope === 'archived') return Boolean(doc.archived)
  return true
}

/**
 * Score and rank all accepted candidates for a query without building the
 * rendered result evidence. Intent merging needs the full candidate set for
 * union counts and scope filtering before it paginates; materializing snippets
 * for every candidate would make that path much slower for no benefit.
 */
function scoreSearchCore(docs, rawQuery, options) {
  const startedAt = Date.now()
  const scope = options.scope === 'active' || options.scope === 'archived' ? options.scope : 'all'
  const limit = Math.max(1, Math.min(MAX_LIMIT, Number.isFinite(options.limit) ? Math.trunc(options.limit) : DEFAULT_LIMIT))
  const threshold = Number.isFinite(options.threshold) ? options.threshold : DEFAULT_THRESHOLD
  const query = buildQuery(rawQuery)
  const emptyCore = {
    query,
    scope,
    limit,
    truncated: query.truncated,
    counts: { all: 0, active: 0, archived: 0 },
    candidates: [],
    startedAt,
    empty: true,
  }
  if (query.compact === '' || query.features.length === 0 || docs.length === 0) return emptyCore

  const prepared = docs.map(doc => prepareDocument(doc))
  const documentCount = prepared.length
  for (const feature of query.features) {
    let df = 0
    for (const doc of prepared) if (doc._haystack.includes(feature.text)) df += 1
    // Smoothed document-frequency weight: common words keep a meaningful
    // floor (a video query should not become indifferent to the word "视频"),
    // while rare bigrams still receive more influence than common ones.
    const weight = 1 + Math.log(1 + (documentCount + 1) / (df + 1))
    feature.df = df
    feature.weight = weight * feature.baseWeight
  }
  const totalWeight = query.features.reduce((sum, feature) => sum + feature.weight, 0)
  if (!(totalWeight > 0)) return emptyCore

  const candidates = []
  for (const doc of prepared) {
    let matchedWeight = 0
    let titleWeight = 0
    let matchedFeatureCount = 0
    let keyMatches = 0
    for (const feature of query.features) {
      if (!doc._haystack.includes(feature.text)) continue
      matchedWeight += feature.weight
      matchedFeatureCount += 1
      if (doc._titleNorm.includes(feature.text)) titleWeight += feature.weight
    }
    for (const token of query.keyTokens) {
      if (doc._haystack.includes(token)) keyMatches += 1
    }
    if (matchedFeatureCount === 0) continue

    const featureCoverage = Math.min(1, matchedWeight / totalWeight)
    const charCoverage = countCharacterCoverage(query.chars, doc._haystack)
    const orderedCoverage = countOrdered(query.chars, doc._compact)
    const titleCoverage = Math.min(1, titleWeight / totalWeight)
    const phraseHit = query.compact.length >= 2 && doc._compact.includes(query.compact) ? 1 : 0
    const allKeyTokensPresent = query.keyTokens.length > 0 && keyMatches === query.keyTokens.length
    const score = Math.min(1, 0.70 * featureCoverage + 0.20 * charCoverage + 0.06 * orderedCoverage + 0.06 * titleCoverage + 0.12 * phraseHit)

    // A single common word is not enough. The query needs either the exact
    // phrase, or a strong weighted feature share together with most of the
    // query characters. This keeps "高质量视频工作流" recallable while a
    // document that happens to mention only "高质量" or only "视频" is not.
    // Two recall paths, both conservative enough to avoid common-word noise:
    // 1. Strong fuzzy evidence: the exact phrase, or a high weighted bigram
    //    share with most query characters.
    // 2. Topic anchors: every multi-character content word from the query is
    //    present, with at least modest bigram evidence and most characters.
    const anchorAccepted = allKeyTokensPresent
      && query.keyTokens.length <= 2
      && featureCoverage >= 0.25
      && charCoverage >= 0.80
      && hasNearbyAnchorEvidence(doc, query.keyTokens)
    const accepted = phraseHit === 1
      || (featureCoverage >= 0.62 && charCoverage >= 0.75)
      || anchorAccepted
    if (!accepted || score < threshold) continue
    candidates.push({ doc, score })
  }

  candidates.sort(compareScored)
  const counts = { all: candidates.length, active: 0, archived: 0 }
  for (const candidate of candidates) {
    if (candidate.doc.archived) counts.archived += 1
    else counts.active += 1
  }

  return { query, scope, limit, truncated: query.truncated, counts, candidates, startedAt, empty: false }
}

/**
 * Search prepared documents.
 *
 * @param {Array<any>} docs Documents with id, title, messages, archived and timestamps.
 * @param {string} rawQuery
 * @param {{scope?: 'all'|'active'|'archived', limit?: number, threshold?: number}} [options]
 */
export function searchConversations(docs, rawQuery, options = {}) {
  const core = scoreSearchCore(docs, rawQuery, options)
  const results = []
  if (!core.empty) {
    for (const candidate of core.candidates) {
      if (!isInScope(candidate.doc, core.scope)) continue
      if (results.length >= core.limit) break
      results.push(buildResult(candidate.doc, candidate.score, core.query))
    }
  }
  return {
    query: core.query.original,
    normalizedQuery: core.query.normalized,
    scope: core.scope,
    limit: core.limit,
    truncated: core.truncated,
    tookMs: Date.now() - core.startedAt,
    counts: core.counts,
    results,
  }
}

/**
 * Candidate-only variant for internal multi-query fusion. Callers receive the
 * weighted query object alongside all scored candidates so they can choose a
 * final page first and materialize snippets only for those rows with
 * buildSearchResult(). Not exposed through HTTP.
 */
export function searchConversationCandidates(docs, rawQuery, options = {}) {
  const core = scoreSearchCore(docs, rawQuery, options)
  return {
    query: core.query,
    normalizedQuery: core.query.normalized,
    truncated: core.truncated,
    counts: core.counts,
    candidates: core.candidates,
    tookMs: Date.now() - core.startedAt,
  }
}

/** Internal evidence materializer for candidate-only searches. */
export function buildSearchResult(doc, query, score) {
  return buildResult(doc, score, query)
}

function buildResult(doc, score, query) {
  const messages = Array.isArray(doc.messages) ? doc.messages : []
  const evidence = []
  for (const message of messages) {
    const normalized = normalizeText(message.text ?? '')
    if (normalized === '') continue
    let weight = 0
    let hits = 0
    for (const feature of query.features) {
      if (normalized.includes(feature.text)) {
        weight += feature.weight
        hits += 1
      }
    }
    if (hits === 0) continue
    const compact = compactText(normalized)
    const featureCoverage = Math.min(1, weight / query.features.reduce((sum, f) => sum + f.weight, 0))
    const charCoverage = countCharacterCoverage(query.chars, normalized)
    const phrase = query.compact.length >= 2 && compact.includes(query.compact) ? 1 : 0
    const strength = 0.75 * featureCoverage + 0.15 * charCoverage + 0.10 * phrase
    evidence.push({ message, strength, featureCoverage, charCoverage })
  }
  evidence.sort((a, b) => b.strength - a.strength || a.message.seq - b.message.seq)
  let chosen = evidence.slice(0, MAX_SNIPPETS_PER_RESULT)
  if (chosen.length === 0) {
    const fallback = messages.find(message => message.role === 'user') ?? messages[0]
    if (fallback !== undefined) chosen = [{ message: fallback }]
  }
  const snippets = chosen.map(entry => makeSnippet(entry.message, query.features)).filter(Boolean)

  return {
    ...publicDoc(doc),
    score: Number(score.toFixed(4)),
    matchCount: evidence.length,
    snippets,
  }
}
