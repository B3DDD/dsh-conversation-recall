import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

test('client is syntactically valid and declares the exact module-loader id', () => {
  assert.doesNotThrow(() => new Function(source))
  assert.match(source, /window\.__ModuleLoader__\.load\(\{\s*\n\s*id: 'dsh-conversation-recall'/)
  assert.equal(pkg.name, 'dsh-conversation-recall')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.dsh.client.platform, 'web')
})

test('client registers both additive slot occupants through ctx.slots.inject', () => {
  assert.match(source, /require\('react'\)/)
  assert.match(source, /inject: \['slots'\]/)
  assert.match(source, /ctx\.slots\.inject\('sidebar\.footer\.action', \(\) => ctx\.slots\.register\(\{[\s\S]*id: 'conversation-recall-launcher'/)
  assert.match(source, /ctx\.slots\.inject\('shell\.overlay', \(\) => ctx\.slots\.register\(\{[\s\S]*id: 'conversation-recall-overlay'/)
  assert.equal(source.includes('document.body.appendChild'), false)
  assert.equal(source.includes('createRoot'), false)
})

test('the fixed window name and primary copy come from the approved design', () => {
  assert.match(source, /const TITLE = '全对话历史模糊搜索'/)
  for (const phrase of [
    '不必记得标题。描述你还记得的那个片段。',
    '比如：做高质量视频，或那次排查里的报错…',
    '从模糊的印象开始',
    '做高质量视频',
    '自动化工作流',
    '已归档',
    '在档',
    '全部',
    '恢复并打开',
    '打开对话',
    '本地检索 · 内容不离开这台设备',
    '系统提示、工具日志和子代理内部对话不会进入索引。',
  ]) assert.ok(source.includes(phrase), `missing approved copy: ${phrase}`)
})

test('shortcut is Ctrl/Cmd+Shift+K only and does not claim plain Ctrl+K', () => {
  assert.match(source, /\(event\.ctrlKey \|\| event\.metaKey\) && event\.shiftKey && \(event\.key === 'k' \|\| event\.key === 'K'\)/)
  assert.match(source, /event\.preventDefault\(\)[\s\S]{0,80}event\.stopPropagation\(\)[\s\S]{0,80}setOpen\(!openStore\.open\)/)
  const globalShortcut = source.slice(source.indexOf('const handleKeyDown'), source.indexOf("window.addEventListener('keydown', handleKeyDown, true)"))
  assert.equal(globalShortcut.includes('event.shiftKey'), true)
  assert.equal(globalShortcut.includes("event.key === 'Escape'"), false)
})

test('dialog semantics, keyboard handling and focus restoration are present', () => {
  assert.match(source, /role: 'dialog'[\s\S]{0,120}'aria-modal': 'true'/)
  assert.match(source, /'aria-labelledby': 'cr-title'/)
  assert.match(source, /document\.activeElement/)
  assert.match(source, /document\.contains\(previous\)[\s\S]{0,120}previous\.focus\(\)/)
  assert.match(source, /event\.key === 'Escape'/)
  assert.match(source, /event\.key === 'Tab'/)
  assert.match(source, /event\.key === 'ArrowDown' \|\| event\.key === 'ArrowUp'/)
  assert.match(source, /event\.key === 'Enter'/)
  assert.match(source, /const inputMatchesShownResults = query\.trim\(\) === debouncedQuery/)
  assert.match(source, /event\.key === 'Enter'[\s\S]{0,180}activeResult && inputMatchesShownResults/)
  assert.match(source, /scrollIntoView/)
  assert.match(source, /role: 'list'[\s\S]{0,80}'aria-label': '相关对话结果'/)
  assert.match(source, /role: 'progressbar'/)
  assert.match(source, /'aria-live': 'polite'/)
})

test('search requests debounce, handle IME composition, and cancel stale responses', () => {
  assert.match(source, /setTimeout\(\(\) => setDebouncedQuery\(trimmed\), 180\)/)
  assert.match(source, /if \(composing\) return undefined/)
  assert.match(source, /if \(trimmed === '' \|\| !hasSearchableText\(trimmed\)\)/)
  assert.match(source, /onCompositionStart: \(\) => setComposing\(true\)/)
  assert.match(source, /onCompositionEnd:/)
  assert.match(source, /new AbortController\(\)/)
  assert.match(source, /requestSeq\.current/)
  assert.match(source, /sequence !== requestSeq\.current/)
  assert.match(source, /searchAbortRef\.current\.abort\(\)/)
  assert.match(source, /searchState\.phase === 'error'/)
  assert.match(source, /重新读取|重建索引/)
  assert.match(source, /更新失败，仍显示上次索引/)
  assert.match(source, /跳过 \$\{formatCount\(skipped\)\} 个无法读取的对话/)
  assert.match(source, /status\.phase === 'error' \|\| status\.error/)
  assert.match(source, /查询已截断：本次只比较前 200 个字符。/)
})

test('archived results explicitly unarchive before using the public openSession service', () => {
  assert.match(source, /if \(item\.archived\) \{[\s\S]{0,450}\$\{API\}\/unarchive/)
  assert.match(source, /method: 'POST'[\s\S]{0,180}sessionId: item\.id/)
  assert.match(source, /ctx\.get\('uiWorkspace'\)/)
  assert.match(source, /workspaceService\.openSession\(sessionId\)/)
  assert.match(source, /setOperationError\(`\$\{snippet \? '定位失败' : '打开失败'\}/)
  assert.equal(source.includes('history.back'), false)
})

test('every search snippet is a clickable button that opens its exact message location', () => {
  assert.match(source, /visibleSnippets\.map\(\(snippet, snippetIndex\) => \{/)
  assert.match(source, /className: 'cr-snippet cr-snippet--jump'/)
  assert.match(source, /onClick: \(\) => onOpen\(item, snippet\)/)
  assert.match(source, /disabled: openingId !== null/)
  assert.match(source, /定位到这段/)
  assert.match(source, /function anchorKeyFromEvent\(event\)/)
  assert.match(source, /`\$\{'input-message'\.length\}:input-message\$\{String\(id\)\}`/)
  assert.match(source, /`\$\{'assistant-step'\.length\}:assistant-step\$\{turn\}:\$\{step\}`/)
  assert.match(source, /source: 'conversationRecallJump'/)
  assert.match(source, /await session\.loadThrough\(seq\)/)
  assert.match(source, /data-conversation-session/)
  assert.match(source, /data-chat-node-key/)
  assert.match(source, /const targets = \[\]/)
  assert.match(source, /data-chat-group-part/)
  assert.match(source, /const ranked = visible\.map\(target => \(\{ target, range: findJumpTextRange\(target, snippet\) \}\)\)/)
  assert.match(source, /hidden\.dispatchEvent\(new Event\('beforematch'\)\)/)
  assert.match(source, /range\.getClientRects\(\)/)
  assert.match(source, /scrollJumpRange\(range, scroller\)/)
  assert.match(source, /const bestSnippet = Array\.isArray\(activeResult\.snippets\)/)
  assert.match(source, /await locateSnippet\(item\.id, snippet, controller\.signal\)/)
})

test('title and primary open buttons land on the best snippet, with an explicit plain-open fallback', () => {
  assert.match(source, /const bestSnippet = snippets\.length > 0 \? snippets\[0\] : null/)
  assert.match(source, /const jumpLabel = isArchive \? '恢复并定位' : '定位并打开'/)
  assert.match(source, /const plainOpenLabel = isArchive \? '仅恢复并打开' : '仅打开对话'/)
  assert.match(source, /className: 'cr-result-title-btn', onClick: \(\) => onOpen\(item, bestSnippet\)/)
  assert.match(source, /onClick: \(\) => onOpen\(item, bestSnippet\),\s*disabled: openingId !== null,\s*title: sideTitle,/)
  assert.match(source, /bestSnippet \? jumpLabel : openLabel/)
  assert.match(source, /className: 'cr-open-btn cr-open-btn--plain'/)
  assert.match(source, /onClick: \(\) => onOpen\(item, null\)/)
  assert.match(source, /\.cr-open-btn--plain\{/)
  assert.match(source, /const titleAria = bestSnippet[\s\S]{0,180}打开对话并定位到最相关的一段/)
  assert.match(source, /'aria-label': isArchive \? `仅恢复并打开：\$\{item\.title\}` : `仅打开对话：\$\{item\.title\}`/)
})

test('conversation text is rendered safely without HTML injection', () => {
  assert.equal(source.includes('dangerouslySetInnerHTML'), false)
  assert.equal(source.includes('innerHTML'), false)
  assert.equal(source.includes('eval('), false)
  assert.match(source, /h\('mark', \{ key: `mark-\$\{markIndex\}`, className: 'cr-mark' \}, text\.slice\(start, end\)\)/)
  assert.match(source, /Number\.isFinite\(start\)/)
  assert.match(source, /Math\.max\(cursor, Math\.min\(text\.length/)
})

test('all network endpoints are relative to the same-origin API and no external asset is loaded', () => {
  assert.match(source, /const API = '\/conversation-recall\/api'/)
  assert.match(source, /fetch\(`\$\{API\}\/status`/)
  assert.match(source, /requestUrl = `\$\{API\}\/search\?/)
  assert.match(source, /requestUrl = `\$\{API\}\/intent-search`/)
  assert.match(source, /fetch\(`\$\{API\}\/refresh`/)
  assert.match(source, /fetch\(`\$\{API\}\/unarchive`/)
  assert.equal(/https?:\/\//.test(source), false)
  assert.equal(source.includes('@import'), false)
  assert.equal(source.includes('url(http'), false)
  assert.equal(/<img|createElement\('img'\)/.test(source), false)
  assert.equal(source.includes('@deepseek-ai/'), false)
})

test('theme follows 歸藏 magazine palettes, preserves host tokens in the sidebar, and has responsive rules', () => {
  for (const token of [
    '--dsw-alias-label-primary', '--dsw-alias-label-secondary', '--dsw-alias-label-tertiary',
    '--dsw-alias-brand-primary', '--dsw-alias-interactive-bg-hover',
  ]) assert.ok(source.includes(token), `missing host token ${token}`)
  for (const palette of ['--cr-paper:#f1f3f5', '--cr-ink:#0a1f3d', '--cr-accent:#315d93', 'body[data-ds-dark-theme] .cr-root', '--cr-paper:#0f1114', '--cr-accent:#d9a65b']) {
    assert.ok(source.includes(palette), `missing 歸藏 palette token ${palette}`)
  }
  assert.match(source, /color-mix\(in srgb/)
  assert.match(source, /@media \(prefers-reduced-motion:reduce\)/)
  assert.match(source, /@media \(max-width:840px\)/)
  assert.match(source, /@media \(max-width:690px\)/)
  assert.match(source, /@media \(max-height:560px\)/)
  assert.match(source, /@keyframes cr-rise/)
  assert.equal(source.includes('linear-gradient(135deg,#'), false, 'no generic AI purple gradient')
  assert.equal(source.includes('emoji'), false)
})

test('歸藏 magazine redesign has the book spine, editorial examples, gradient highlight and serif snippets', () => {
  for (const marker of ['cr-spine', '私人记忆卷宗', 'cr-example-grid', 'cr-example--accent', 'cr-empty-folio', 'cr-search-submit', 'cr-result-index', 'cr-snippet-text{', '--cr-serif:']) {
    assert.ok(source.includes(marker), `missing redesign marker ${marker}`)
  }
  assert.match(source, /\.cr-snippet-text\{[^}]*font-family:var\(--cr-serif\)/)
  assert.match(source, /\.cr-mark\{[^}]*linear-gradient\(180deg,transparent 54%,var\(--cr-accent-soft-2\) 54%\)/)
  assert.match(source, /\.cr-example--accent::after\{[^}]*repeating-linear-gradient\(135deg/)
})

test('intent enhancement is opt-in, persisted, history-bounded and only posts metadata to the intent endpoint', () => {
  assert.match(source, /globalThis\.localStorage\.getItem\(INTENT_STORAGE_KEY\) === '1'/)
  assert.match(source, /const \[intentEnabled, setIntentEnabled\] = useState\(readStoredIntent\)/)
  assert.match(source, /role: 'switch'[\s\S]{0,120}'aria-checked': intentEnabled \? 'true' : 'false'/)
  assert.match(source, /function historyRequestPayload\(history, currentQuery\)[\s\S]{0,500}queries: history\.queries\.filter/)
  assert.match(source, /const intentQuery = intentEnabled \? limitQueryForIntent\(debouncedQuery\) : debouncedQuery/)
  assert.match(source, /body: JSON\.stringify\(\{ q: intentQuery, scope, limit: 30, history: historyPayload \}\)/)
  assert.match(source, /headers: \{ 'content-type': 'application\/json', accept: 'application\/json' \}/)
  assert.match(source, /IntentPanel/)
  assert.match(source, /扩展关键词/)
  assert.match(source, /意图透镜 \/ INTENT LENS/)
  assert.match(source, /清除历史/)
  assert.match(source, /onClick: \(\) => onExample\(term\.text\)/)
  assert.match(source, /intentEnabled \? '意图增强已开启 · 仅发送查询与历史摘要，不发送正文' : '本地检索 · 内容不离开这台设备'/)
  assert.match(source, /if \(!skipHistoryOnceRef\.current\) \{/)
  assert.match(source, /skipHistoryOnceRef\.current = false/)
  assert.match(source, /if \(debouncedQuery !== ''\) skipHistoryOnceRef\.current = true/)
  assert.match(source, /className: 'cr-history-clear'/)
  assert.match(source, /canClearHistory: localHistoryAvailable/)
  assert.equal(source.includes('/intent-search?'), false, 'intent requests use POST JSON, not a GET query string')
})

test('hot-word tickets are quoted, ranked from search history and auto-roll with accessible controls', () => {
  assert.match(source, /function deriveHotTerms\(history\)/)
  assert.match(source, /function addHistoryQuery\(history, rawQuery\)/)
  assert.match(source, /h\('span', \{ className: 'cr-example-query' \}, quoteHotTerm\(term\.text\)\)/)
  assert.match(source, /const HOT_ROTATE_MS = 4500/)
  assert.match(source, /setInterval\(\(\) => \{[\s\S]{0,180}HOT_ROTATE_MS\)/)
  assert.match(source, /onMouseEnter: \(\) => pauseForPointer\(true\)/)
  assert.match(source, /onFocusCapture: \(\) => pauseForPointer\(true\)/)
  assert.match(source, /'aria-label': '下一组搜索热词'/)
  assert.match(source, /userPaused \? '继续轮播' : '暂停轮播'/)
  assert.match(source, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/)
  assert.match(source, /热词 · 按你的搜索历史选出/)
  assert.match(source, /示例热词 · 搜过后换成你的历史热词/)
  assert.match(source, /@keyframes cr-hot-roll/)
  assert.match(source, /className: 'cr-hot-zone'/)
  assert.match(source, /role: 'group'[\s\S]{0,80}'aria-label': '搜索热词，点击可直接搜索'/)
})

test('manifest exports runtime files and declares the running DSH compatibility range', () => {
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.engines.dsh, '^0.3.0-rc.4 || ^0.4.0-rc.1')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  for (const file of ['index.js', 'client.js', 'icon.svg', 'cordis.patch.yml', 'locale/zh.json', 'locale/en.json', 'lib/search.js', 'lib/recall-manager.js', 'lib/http.js', 'lib/extract.js', 'lib/intent.js']) {
    assert.equal(fs.existsSync(path.join(root, file)), true, `missing ${file}`)
  }
  const locales = ['zh', 'en'].map(code => JSON.parse(fs.readFileSync(path.join(root, 'locale', `${code}.json`), 'utf8')))
  for (const locale of locales) {
    assert.equal(locale.meta.title, '全对话历史模糊搜索')
    assert.ok(locale.meta.description.includes('全对话搜索'))
    assert.ok(locale.meta.description.includes('DSH_HOME/storages/conversation-recall'))
    assert.equal('detail' in locale.meta, false, 'no empty detail document is declared')
  }
})
