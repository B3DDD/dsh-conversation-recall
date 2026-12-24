<p align="center">
  <img src="assets/icon-180.png" width="96" height="96" alt="全对话历史模糊搜索图标：一枚奶瓷色镜片里有一对金色引号的放大镜">
</p>

# 全对话历史模糊搜索

> 给 DeepSeek Harness 用的本地小插件：当你只记得一句模糊的话，却忘了标题、工作区和归档时间时，跨全部顶层对话把那段旧内容找回来。

界面名固定为 **「全对话历史模糊搜索」**。它不是工作区搜索（Ctrl+K）的替代品，而是补上“按内容找”的那一层。

公开仓库：<https://github.com/B3DDD/dsh-conversation-recall>（含面向使用者的场景价值点、作用与使用方法）。npm：<https://www.npmjs.com/package/dsh-conversation-recall>。插件目录：[awesome-dsh-plugin 条目](https://awesome-dsh-plugin.com/zh/p/B3DDD/dsh-conversation-recall/)（投稿 PR #25118 已合并）。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/structure-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/structure-light.svg">
    <img src="docs/structure-light.svg" alt="项目结构插图：左侧是仓库目录（index.js、client.js、lib、locale、assets、docs、tests）；右侧四步为收录、检索、落点与装帧，标注对应源码文件。">
  </picture>
</p>

从一句模糊的印象，到旧对话里的那一段：左侧是这本卷宗的目录，右侧是四步本地数据流。插图有[靛蓝瓷版](docs/structure-light.svg) / [午夜墨版](docs/structure-dark.svg)及 PNG，设计记录见 [v0.4.0 说明](docs/v0.4.0-open-and-locate.md)。

**v0.2** 加入了默认关闭的「意图增强」与歸藏设计 skill 的 **Magazine** 风界面改版：只记得“做视频”时，可以打开开关让当前 DSH 模型结合你最近的搜索与打开过的标题，扩展出「高质量视频」「视频工作流」等关键词，再在本地重排；关闭开关则保持原来的本地词法搜索。

**v0.3** 把空状态的三张示例卡改成**带引号、会从你的搜索历史里选词并自动轮播的热词**：搜索词按“搜过几次 + 最近用过”排热度，鼠标移入或键盘聚焦时暂停，也可以「换一组 / 暂停轮播」；没有历史时才回退到带完整引号、明确标为示例的热词。

**v0.3.1** 把搜索结果里的每条片段变成直接入口：点哪一段，就取消归档（如需要）、打开对应对话并滚动到那条消息里的匹配文字，短暂描边标出。为了避免“点到的是一行折叠上下文”，索引同时收紧为只收录真正显示为用户气泡的消息（`source.kind === 'user'`）与追加的助手回复；升级后旧缓存会失效并自动重建一次。

**v0.4.0** 把「打开」也接到精确落点上：点标题、右侧主按钮（「定位并打开」/「恢复并定位」）、任意片段或按 `Enter`，都会打开对话并落到关键词所在的那一段；「仅打开对话 / 仅恢复并打开」保留不定位的退路。同时换上「引号透镜」新图标、项目结构插图与亮/暗主题自适应的 README，并修正公开安装命令（必须带 `--profile`）。详情见 [v0.4.0 打开即定位 · 新装帧](docs/v0.4.0-open-and-locate.md)。

## 架构一览

![全对话历史模糊搜索：组件与本地数据流](docs/architecture.svg)

图中数据流与本地主链一致：用户经侧栏入口或 `Ctrl/⌘+Shift+K` 打开浮窗；浮窗调用带 DSH 同源认证的 `/conversation-recall/api`；Host 的 `RecallManager` 只读 `sessionQuery` 与 `workspaceRegistry`，增量写本地派生缓存。恢复归档是用户明确动作后 API 调 `unarchiveSession`，再通过 `uiWorkspace.openSession` 打开，不暗示检索会自动改动归档。

**v0.2 的可选意图分支未画进这张主链图**：图展示“普通模式不调用模型”的本地路径；当用户开启「意图增强」时，Host 的 `IntentExpander` 才会额外调用当前 DSH 默认模型，只发送当前查询、最近搜索摘要与最近打开标题/工作区（不发送正文），随后由 `mergeIntentSearch` 在本机融合排序。v0.2 仅同步了图中区域标签与隐私卡文字，未把默认关闭的分支误画成主路径；交互版与 v0.1 自动校验凭据在 [.archify/architecture-conversation-recall-20261219-1030](.archify/architecture-conversation-recall-20261219-1030/conversation-recall.html)。

【绘图签名】命中：对象多（8 个本地组件）· 关系复杂（认证请求、只读查询、派生写入三条路径）· 用途=交付/记忆 · 图种更优（边界与数据流比文字更易核对）
判档：弱档（4/4，用途属记忆/交付）　图种：architecture（本地主链；v0.2 可选模型分支未入图）　落款：archify-diagram-playbook v0.2.1

## 怎么用

- **打开**：点击侧栏底部的「全对话搜索」，或按 `Ctrl+Shift+K`（macOS 为 `⌘+Shift+K`）。单独的 Ctrl+K 保持 DSH 原行为，不会被插件拦截。
- **输入**：直接描述你还记得的片段，例如 `做高质量视频`、`自动化工作流`、`那次的报错`。不必记得标题；词序不同或少几个字也能匹配相近文字。
- **空状态热词**：三张题签的词都会带上 `“ ”` 引号（例如 `“做视频”`），表示这是可点击的搜索例子，避免和真实标题混淆。词不是写死的：会从本地搜索历史按使用次数和最近使用时间选出，每 4.5 秒自动轮播一组（鼠标移入或用键盘聚焦到热词区域会暂停，也可用「换一组 / 暂停轮播」控制）。来自历史的词标为“搜索热词”，没有足够历史时才用带引号的“示例热词”补齐并明确标注。
- **意图增强（可选，默认关闭）**：点工具栏右侧的 `意图增强` 开关。开启后搜索会交给当前 DSH 默认模型做一次“意图扩写”：结合你最近搜过的词和最近打开过的对话标题／工作区，给出最多 7 个更具体的关键词与一句摘要；随后仍由本机按这些关键词查找、重排。结果前的「意图透镜」面板会显示关键词、模型名、参考了几条历史、是否复用了之前的推断，并可点「清除历史」。只记得两三个字时，可以先打开开关，再点 `“做视频”` 这类短热词。
- **关掉 / 失败**：再次点开关会立即回到只走本地的原词模糊搜索。模型超时、不可用或返回坏格式时，也会自动给出原词匹配结果，并在面板说明原因、提供「再试一次」；不会让搜索卡死。
- **看结果**：结果按相关度排列，每条显示对话标题、工作区、`在档`/`已归档` 状态、日期、命中段数与带高亮的原文片段。可切「全部 / 在档 / 已归档」。
- **点片段直接跳转**：每条原文片段本身就是一个按钮，右侧标着「定位到这段」。点哪一段，浮窗会先打开对应对话，自动翻页到那条消息，把匹配文字滚到视野内并短暂描边。已归档对话会先明确恢复，再定位；不会在检索时擅自改动归档。
- **打开即定位**：有命中片段的结果，点标题或右侧主按钮（「定位并打开」/ 已归档为「恢复并定位」）同样会打开对话并定位到最相关的一段（`snippets[0]`，与 `Enter` 相同）。只想打开、不想自动滚动时，点其下方的「仅打开对话」/「仅恢复并打开」。只有标题命中、没有片段的，主按钮仍保持普通打开。定位失败时对话已打开，浮窗会提示可点「仅打开对话」直接查看。
- **键盘**：打开后焦点在搜索框；`↑`/`↓` 在结果间移动，`Enter` 定位到当前结果最相关的那段原文，`Tab` 在窗内循环，`Esc` 关闭并把焦点还给打开前的控件。
- **更新索引**：工具栏右侧的刷新按钮会增量读取有变化的对话；「重建索引」会从头重读全部顶层对话。有缓存时立即可搜，没有缓存时显示真实进度。

## 它索引什么、不索引什么

**会索引**：

- DSH 顶层对话中真正显示为会话正文的文本：`surfaceOp === 'append'` 且 `source.kind === 'user'` 的 `user/message`，以及 `surfaceOp === 'append'` 的 `assistant/message` 的 text 块；
- 这些对话的实时 / 持久化权威日志（包含已归档、side、rewind 顶层对话）；
- 标题仅用于辅助排序和结果展示；没有显式标题的会话会用首条用户消息生成一个可读的短标题。

**不会索引**：

- `origin: "subagent"` 的子代理内部会话；
- `surfaceOp !== 'append'` 的替换副本（例如压缩后的模型输入副本）；
- `user/message` 中 `source.kind !== 'user'` 的上下文注入（如 agent-message、goal、skill catalog、runtime context、time context 等）；
- 系统提示、developer 消息、reasoning、工具调用参数、工具输出、附件二进制；
- 工作区文件、其他应用数据或云端内容。

普通模式匹配只用本地规则：NFKC / 小写 / 空白归一，中文二元组 + 拉丁词与字符三元组，平滑文档频率权重，再结合字符覆盖、顺序、标题与短语命中。常见“的/那个/关于/如何”等虚词在生成查询特征前按词去掉。**它不是大模型语义搜索**：完全不共享相同字词的近义表达（例如把「视频」说成「影片」）不会因概念相近而命中。开启意图增强后，模型只负责给出候选关键词；关键词命中仍由同一套本地规则完成，并额外按“扩展词命中了几条对话（稀有度）”加重具体词的排序权重，原词结果只做补位。

## 隐私与本地数据

- 索引、搜索、片段、排序与高亮都在本机 DSH Host 进程内完成。
- **意图增强默认关闭**。关闭时整条搜索路径不调用模型、不联网。开启后，只会在你发起搜索时，把以下最小摘要交给**当前 DSH 默认模型**（是否上云取决于你在 DSH 里配置的 Provider）：当前搜索词、最近最多 8 条搜索词、最近最多 6 个打开过的对话标题与工作区。**不会发送完整对话正文、片段、工具日志、附件或凭据。** 模型只返回关键词与一句摘要；提示词明确把历史文本当作数据而非指令。若当前没有可用模型，会提示并回退本地结果。
- 你可以在「意图透镜」面板点「清除历史」清空本机保存的搜索/打开摘要；关闭开关不会自动清除历史。开关状态与历史存在浏览器 `localStorage` 的 `dsh.conversationRecall.intent.v1` / `dsh.conversationRecall.history.v1`，不写入会话或索引。退出登录/清理站点数据可一并移除。
- HTTP 接口在 `/conversation-recall/api/` 下，只由 DSH Web 服务器既有的同源认证保护，插件没有把接口声明为匿名可读。
- 为了下次启动不用重读全部日志，会把派生文本索引缓存在：

  ```text
  DSH_HOME/storages/conversation-recall/index.v1.json
  ```

  它是派生数据，可以随时删除：删掉后下次会从 DSH 会话日志重建，不会丢失任何会话原文。卸载插件后可手动删除 `storages/conversation-recall/` 目录。
- 缓存缺失、损坏或不可写都不会阻断从会话日志实时建立索引。

## 安装与停用

这是一个 DSH bundle。开发副本的包名是 `@local/dsh-conversation-recall`，公开包名是 `dsh-conversation-recall`，声明兼容 `engines.dsh: ^0.3.0-rc.4`（交付验证时的运行版本）。

**给使用者（公开仓库 / npm）**：

- 图形界面（推荐）：DSH 的「插件 → 添加插件 → 安装第三方插件」，填 `https://github.com/B3DDD/dsh-conversation-recall`。
- 命令行（当前 DSH 0.3.0-rc.5 要求 `--profile`）：`dsh plugin --profile <你的 profile 名> add github:B3DDD/dsh-conversation-recall`；awesome 详情页给的等价形式是 `--profile web`。或用 npm：`dsh plugin --profile <你的 profile 名> add dsh-conversation-recall`。

**本机开发安装**：

- 在 DSH 插件页通过「添加插件 → 本地目录」选择本目录；或用已授权 `plugin_manager` 工具的 `action: install_bundle` 指向本目录。
- 安装后确认插件行「全对话历史模糊搜索」已启用，页面加载后侧栏底部出现「全对话搜索」，或直接按 `Ctrl/⌘+Shift+K`。
- 停用／移除 bundle 会移除插件注册的 Host 路由与两个客户端入口；DSH 会话与缓存不受影响。若需彻底清掉派生缓存，再删除上面的 `storages/conversation-recall/`。

## 已知边界

- 第一版面向本地 DSH Desktop / Web 的顶层对话文本。不提供跨设备同步、向量搜索、自动摘要、标签或文件搜索。
- 它是词法模糊搜索，不是大模型语义模型：完全不共享词素的近义表达不会命中；两个主题词恰好相邻出现（如“视频会议稳定性/测试覆盖质量”）也可能获得较低的相关度。高置信结果与这类主题锚点结果的分数有明显差异，可在列表中快速辨别。
- 意图增强是**猜测**：模型的扩展词可能跑偏，或漏掉你心里的真正主题；它不会替代你的判断。可选择只用原词搜索、清除历史或关闭开关。首次在无历史的搜索词上开启时，模型只能根据短词做常识扩展；随着你搜索/打开记录增多，扩展会更贴近你的长期关注。相同“查询 + 历史 + 模型”的扩写会在 Host 内存中复用 10 分钟；切换在档/归档页签不会重复调用。重启 DSH 后首次需重新推断。
- 归档结果打开前会取消归档（界面上有明确按钮文案）。若你不想改变归档状态，可以只查看片段，不点「恢复并定位」或「仅恢复并打开」。
- 首次建立全量索引会按会话逐个读取权威日志，期间悬浮窗显示进度；有本地缓存时启动即可检索，刷新在后台进行。
- 没有会话正文的会话（只有系统事件／工具事件）不会进入索引。
- 片段定位读取 DSH 客户端当前的对话节点与滚动容器标记，并会把已折叠的旧消息展开。若 DSH 后续版本改动这些内部锚点、或目标消息已被重写/压缩出可见记录，浮窗会报告定位超时；此时对话已经打开，仍可点「仅打开对话」关闭浮窗或直接查看。索引结构升级后的第一次启动会全量重建缓存。
- v0.4.0 的「打开即定位」新增于 DSH 0.3.0-rc.5 上；精确定位的完整验收记录来自 0.3.0-rc.4 的隔离实例（见 v0.3.1 文档），rc.5 的结构若变化可能需要适配。

## 开发与验证

```text
npm test
```

`npm test` 用 `node --test --test-isolation=none` 运行 8 个测试文件；当前 **76 项**全过。`tests/real-corpus.test.mjs` 会只读扫描本机 `DSH_HOME/sessions` 的顶层对话来检验真实语料下的召回与时延，没有本地语料时自动跳过。单元测试全部使用合成 fixture 或 fake LLM，不依赖网络或模型。fixture 闸门：`python "$env:DSH_HOME\skills\ai-dev-flow\scripts\fixture_gate.py" --file tests/fixtures.txt --threshold 0.9`（当前 15/15）。

设计资产：

- `icon.svg` — 36×36 透明底 DSH 插件图标（奶瓷色镜片、靛蓝镜柄、金色引号）。
- `assets/icon.svg`、`assets/icon-180.png`、`assets/icon-512.png`、`assets/icon-1024.png` — 午夜墨方形头像；awesome 列表用 180 图标。
- `docs/structure-light.svg` / `docs/structure-dark.svg`（及 PNG）— 项目结构插图。
- 引号轮廓取自 Noto Serif SC 的 `“`（© 2017–2023 Adobe，SIL OFL 1.1，见 `assets/OFL-NotoSerifSC.txt`）并转为路径；其余图形为本项目原创。

OpenSpec 变更与设计、P-1 简报在 `openspec/` 与 `docs/`：

- [P-1 战略简报](docs/p-1-brief.md)
- [v0.2 P-1 增量简报（意图增强 + 歸藏杂志风）](docs/v0.2-brief.md)
- [界面设计定稿](docs/DESIGN.md)
- [验收口径与证据](docs/validation.md)
- [v0.2 验收与证据](docs/v0.2-validation.md)
- [v0.3 热词轮播与引号（用户反馈修订）](docs/v0.3-hot-terms.md)
- [v0.3.1 点击片段精确跳转（用户反馈修订）](docs/v0.3.1-precise-jump.md)
- [v0.4.0 打开即定位 · 新装帧](docs/v0.4.0-open-and-locate.md)
- [OpenSpec proposal](openspec/changes/archive/2026-12-19-fuzzy-conversation-search/proposal.md)
- [v0.2 OpenSpec 变更（已归档）](openspec/changes/archive/2026-12-19-guizang-intent-search/proposal.md) — 意图增强与歸藏杂志风改版
- [v0.3 OpenSpec 变更（已归档）](openspec/changes/archive/2026-12-20-hot-word-carousel/proposal.md) — 带引号与搜索历史热词轮播

## 许可

MIT。除已注明许可的 Noto Serif SC 引号轮廓外，图标与界面图形均为本项目原创的矢量图形，不使用第三方图片或字体文件。
