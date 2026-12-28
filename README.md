<p align="center">
  <img src="https://raw.githubusercontent.com/B3DDD/dsh-conversation-recall/main/assets/icon-180.png" width="104" height="104" alt="全对话历史模糊搜索图标：一枚奶瓷色镜片里有一对金色引号的放大镜">
</p>

<h1 align="center">全对话历史模糊搜索 · Conversation Recall for DSH</h1>

<p align="center"><em>只记得一句话，也能找回那段旧对话。</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-conversation-recall"><img alt="npm 版本" src="https://img.shields.io/npm/v/dsh-conversation-recall?style=flat-square&color=315d93"></a>
  <img alt="DSH 兼容线 ^0.3.0-rc.4 || ^0.4.0-rc.1" src="https://img.shields.io/badge/DSH-0.3.0--rc.4%2B%20%7C%200.4.0--rc.1%2B-315d93?style=flat-square">
  <img alt="测试 76 项通过" src="https://img.shields.io/badge/tests-76%20passing-b27a27?style=flat-square">
  <a href="https://github.com/B3DDD/dsh-conversation-recall/blob/main/LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-0a1f3d?style=flat-square"></a>
</p>

一个给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 用的顶层对话检索插件：跨工作区、跨在档与归档，用你记得的片段找回旧对话；点标题、主按钮或任意片段，都会直接打开对话并落到关键词所在的那一段；还可以选择让当前 DSH 模型结合你的搜索历史，把“做视频”这种短词扩成更接近真实目标的主题词。

当前版本 **v0.5.0**，要求 DSH **0.3.0-rc.4 起（0.3 线）** 或 **0.4.0-rc.1 起（0.4 线）**（`^0.3.0-rc.4 || ^0.4.0-rc.1`；v0.5.0 已在 0.4.0-rc.1 上加载并重建索引验证）。纯 JavaScript 的 Host + Web Client 插件，没有原生模块、没有安装脚本。

## 项目结构一览

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/B3DDD/dsh-conversation-recall/main/docs/structure-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/B3DDD/dsh-conversation-recall/main/docs/structure-light.svg">
    <img src="https://raw.githubusercontent.com/B3DDD/dsh-conversation-recall/main/docs/structure-light.svg" alt="项目结构插图：左侧是仓库目录（index.js、client.js、lib、locale、assets、docs、tests）；右侧四步为收录、检索、落点与装帧，标注对应源码文件。">
  </picture>
</p>

从一句模糊的印象，到旧对话里的那一段：左侧是这本卷宗的目录，右侧是四步本地数据流（收录 → 检索 → 落点 → 装帧），每一步都标着对应的源码文件。插图有[靛蓝瓷版](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/structure-light.svg) / [午夜墨版](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/structure-dark.svg)与各自的 PNG，设计记录见 [v0.4.0 说明](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/v0.4.0-open-and-locate.md)。

> **v0.5.0**：适配 DSH 0.4.0 的升级改动（工作区不再有 `path`，改读默认环境的 `workspaceRegistry.environments.mainDirectory(...)`），同时保持 0.3 线可用；搜索、意图增强、热词、片段定位与「打开即定位」等原有功能不变。详见 [v0.5.0 适配 DSH 0.4.0](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/v0.5.0-dsh-0.4.md)。
>
> 小修 **v0.4.1**：README 里的图片与文档链接改为绝对地址，npmjs.com 的包页面也能正常显示图标与结构插图。

## 场景、价值点与作用

### 你在哪些时候会用到

| 场景 | 当时的情况 | 这个插件怎么帮你 |
|---|---|---|
| **忘了标题和工作区** | 只记得“那次排查 MySQL 超时的结论”，却不记得是哪天、哪个项目里聊的 | 不看标题，直接在你与助手的对话正文里搜；结果卡片同时给出工作区、日期和在档/归档状态 |
| **只记得几个模糊的词** | 记得“做高质量视频”，原话可能是“高质量视频工作流”；词序不同，或少写了几个字 | 本地模糊匹配按字词覆盖、顺序、标题与短语综合排序，片段里直接标出命中的文字 |
| **短词说不清真正想找什么** | 搜“做视频”会命中很多只提过一次“视频”的对话，真正想要的是“高质量视频”或“视频工作流” | 可打开 **意图增强**：当前 DSH 默认模型只负责给出关键词与一句意图摘要，真正的匹配仍在本地重排，具体词优先，原词结果补位 |
| **要找的内容已经归档** | 旧对话不在当前列表里了 | 可切到「已归档」；点「恢复并定位」或任意片段时才会先取消归档，再交给 DSH 打开并定位，不会在检索时擅自改动归档 |
| **找到了片段却还得自己翻** | 明明看到了带高亮的原文，打开对话后却停在末尾，还得上下拉动寻找 | **打开即定位**：点标题、右侧「定位并打开」或任意一段片段，插件都会打开对应对话、翻到那条旧消息，把匹配文字滚到视野里并短暂描边；已归档的会先恢复再定位。不想自动滚动时，用「仅打开对话」 |
| **经常反复找同一类东西** | 想直接点一个最近常搜的词，而不是重新输入 | 空状态三张题签会按你的搜索历史挑出热词并标注热度，带引号展示，每 4.5 秒自动轮播一组；可悬停暂停、换一组或暂停轮播 |

### 价值点

- **不靠标题。** 记忆里留下的往往是一句话、一个报错、一个名词；它搜的是对话正文，不是标题。
- **结果有依据。** 每条结果来自本地原文片段，命中文字会高亮；工作区、时间、在档状态和命中段数都在一起，不是模型“编”出来的答案。
- **打开就落到那一段。** 标题、右侧「定位并打开」、任意片段与 `Enter` 都通往原文里的命中位置；另有「仅打开对话 / 仅恢复并打开」保留不自动滚动的退路。普通模式的索引、搜索、排序与片段都在本机完成。
- **智能是选项，不是默认。** 意图增强默认关闭；开启后，模型看到的只有当前查询、最近最多 8 条搜索词和最近最多 6 个打开过的对话标题/工作区，**不发送完整对话正文**。每次推断的关键词、模型名和参考历史都能看到，也能清除历史。
- **坏了也能搜。** 关闭开关就回到纯本地词法搜索；模型超时、不可用或返回不可用内容时，会自动回退原词结果并说明原因。
- **为私人档案而做。** 索引与缓存留在本机；不把整库内容交给模型；已归档对话的按钮明确写「恢复并定位 / 仅恢复并打开」，只有点击它才会先取消归档。
- **用起来不费劲。** `Tab`、方向键、`Enter`、`Esc` 都能完成主要操作；支持亮/暗主题、窄屏、低高度窗口和减少动态偏好；界面采用歸藏 Magazine 的靛蓝瓷 / 午夜墨版式。

### 它具体做了什么

- 在侧栏底部增加「全对话搜索」入口，并注册一个名为 **全对话历史模糊搜索** 的悬浮窗（`Ctrl/⌘+Shift+K` 打开；不拦截单独的 `Ctrl+K`）。
- 只读索引 DSH 的**顶层对话**中你与助手的文本：`user/message` 与 `assistant/message` 的 text 块。系统提示、developer 消息、reasoning、工具调用与输出、子代理内部对话、附件二进制都不会进入索引。
- 标题只用于辅助排序与显示；没有标题的会话会取首条用户消息生成可读简称。归档状态在每次查询时实时读取，所以归档改变后不必重建索引。
- 支持「全部 / 在档 / 已归档」三个作用域；结果过多时只展示最相关的 30 条，所有计数基于完整匹配集。
- 每条带高亮的片段是一个 `button`，右侧标「定位到这段」。点击标题、右侧主按钮（「定位并打开 / 恢复并定位」）或任意片段，都会通过 DSH 的公开 Client 会话服务和当前对话结构，加载到目标事件、展开被折叠的旧消息、滚动到命中位置并短暂描边；浮窗只在定位成功后关闭。定位超时或失败时会留在浮窗说明原因，并提示可用「仅打开对话 / 仅恢复并打开」直接查看。
- 意图增强开启时，通过 DSH 当前的默认模型（最低可用 reasoning effort，15 秒硬超时）扩展最多 7 个关键词；先用具体度给扩展词降权泛词，再把多词命中与强原词结果组合排序。失败时回退普通搜索。
- 工具栏显示本地索引状态，并可手动增量刷新或重建。缓存位于 `DSH_HOME/storages/conversation-recall/index.v1.json`，可随时删除，下次自动重建。

## 安装

要求：DeepSeek Harness `0.3.0-rc.4` 起的 0.3 线，或 `0.4.0-rc.1` 起的 0.4 线（`engines.dsh: ^0.3.0-rc.4 || ^0.4.0-rc.1`；已在 DSH 0.4.0-rc.1 上验证加载与索引）。

- **图形界面（推荐）**：打开 DSH 的「插件 → 添加插件」，选中 **安装第三方插件**，把 Git 仓库地址 `https://github.com/B3DDD/dsh-conversation-recall` 填进输入框并确认安装。
- **命令行**：先选对你的 profile 名（`dsh plugin` 必须带 `--profile`）：

  ```sh
  dsh plugin --profile <你的 profile 名> add github:B3DDD/dsh-conversation-recall
  ```

  awesome-dsh-plugin 详情页显示的等价命令是 `dsh plugin --profile web add github:B3DDD/dsh-conversation-recall`。Desktop 用户建议直接走上面的图形界面，不必记住 profile 名。
- **npm**：已发布 `dsh-conversation-recall`（[npm 页面](https://www.npmjs.com/package/dsh-conversation-recall)），也可以用

  ```sh
  dsh plugin --profile <你的 profile 名> add dsh-conversation-recall
  ```

- 安装后在插件页确认「全对话历史模糊搜索」已启用；侧栏底部会出现「全对话搜索」。若从 `plugin-manager` 对话框安装，完成后点「立即启用」。

## 使用方法

1. **打开**：点侧栏底部「全对话搜索」，或按 `Ctrl+Shift+K`（macOS 为 `⌘+Shift+K`）。单独的 `Ctrl+K` 保留 DSH 原来的行为。
2. **输入你记得的片段**：例如 `做高质量视频`、`自动化工作流`、`做视频`、`那次的报错`。搜不出来时，换一个记得更牢的词，或少写几个字再试。
3. **看结果**：每条显示标题、工作区、在档/已归档、日期、命中段数和带高亮的片段。按需切「全部 / 在档 / 已归档」。
4. **点片段直接定位**：点任意带高亮的片段（已归档片段会显示恢复语义）。浮窗会显示「正在定位…」，完成后打开对话、加载包含目标消息的历史页、滚到那段文字并短暂描边。找不到时会留在浮窗给出「定位失败：…」提示，不悄悄退回会话顶部。
5. **打开即定位**：有命中片段的结果，点标题或右侧主按钮（「定位并打开」/已归档为「恢复并定位」）也会打开对话并直接落到最相关的一段——与在搜索框按 `Enter` 相同。只想打开、不想被滚动，点卡片右侧下方的「仅打开对话」/「仅恢复并打开」。只有标题命中、没有片段时，主按钮保持普通打开。已归档对话只有在你点击打开动作时才会取消归档。
6. **意图增强（可选）**：点工具栏右侧的 `意图增强` 开关。开启后用 `做视频` 之类的短词搜索；结果前的「意图透镜」面板会显示模型给出的意图摘要、扩展关键词、模型名、参考了几条历史，以及是否复用了缓存。可以「清除历史」，或直接关掉开关回到普通搜索。
7. **热词题签**：空状态的三张卡不是写死的例子——它们来自本地搜索历史（按使用次数与最近使用排序），每个词带 `“ ”` 引号并标注「搜索热词」或「示例热词」。每 4.5 秒自动换下一组；鼠标移入或用键盘聚焦会暂停，可用「换一组」「暂停轮播 / 继续轮播」。没有历史或历史不足三项时，才用带引号的示例热词补齐。
8. **键盘**：`↑`/`↓` 在结果间移动，`Enter` 直接定位到当前结果的最佳片段，`Tab` 在窗内循环，`Esc` 关闭并还原焦点。
9. **刷新索引**：工具栏右侧的刷新按钮会增量重读有变化的对话；刷新失败或索引重建时也有对应提示。

## 隐私与本地数据

- 普通模式（默认）只在本机 DSH Host 内完成索引、搜索、排序、片段和热词计算；不调用模型、不联网。
- 开启意图增强后，仅发起搜索时向**当前 DSH 默认模型**发送：当前查询、最近最多 8 个搜索词、最近最多 6 个打开过的对话标题与工作区。不会发送完整对话正文、片段、工具日志或凭据。是否上云取决于你给 DSH 配置的 Provider。
- 搜索词、打开记录与次数（`heat`）仅保存在浏览器 `localStorage` 的 `dsh.conversationRecall.history.v1`（意图开关在 `dsh.conversationRecall.intent.v1`），不写进对话或索引；「清除历史」可清空，关闭开关不会自动清除历史。
- 搜索 HTTP 接口位于 `/conversation-recall/api/`，沿用 DSH Web 自带的同源认证，没有匿名接口。
- 派生索引缓存可随时删除：`DSH_HOME/storages/conversation-recall/index.v1.json`。删掉不会丢失任何对话原文。

## 已知边界

- 它是词法模糊搜索，不是向量模型：完全不共享字词的同义表达（例如只记得“影片”，原文只写“视频”）不会因概念相近而命中；开启意图增强可缓解这类情况，但模型给的关键词可能跑偏。
- 只索引顶层对话正文；系统提示、reasoning、工具日志、子代理内部对话、附件均不参与。
- 意图增强首次在某个查询与历史组合上需要一次模型调用（通常 1–3 秒），成功后按查询+历史+模型在内存中复用 10 分钟；重启 DSH 后首次需要重新推断。
- 精确定位读取运行中的 DSH 客户端对话 DOM 与官方 Client session 服务；DSH 未来改动内部锚点时可能需要适配。若目标已从可见历史中删去或结构不兼容，浮窗会给出定位失败提示，此时对话仍已打开；可点「仅打开对话 / 仅恢复并打开」关闭浮窗直接查看。
- v0.3.1 把索引收紧为真正可见的人类用户消息（`source.kind === 'user'`）与 append 的助手回复，不再收录注入的 user-role 上下文或替换副本；旧缓存会自动失效并重建一次。重建期间仍可用旧缓存搜索。
- v0.5.0 已按 DSH 0.4.0 的升级指南核对 Host 与 Client 接口（详见 [v0.5.0 适配说明](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/v0.5.0-dsh-0.4.md)）；在 0.4.0-rc.1 上完成了加载、真实语料重建与接口源码核对，但浏览器级点击定位的完整验收仍来自 0.3.0-rc.4 的隔离实例。

## 架构与设计

主链：侧栏入口 / 快捷键唤起 `shell.overlay` 悬浮窗；它调用带 DSH 同源认证的 `/conversation-recall/api`；Host 的 `RecallManager` 只读 `sessionQuery` 与 `workspaceRegistry`，并写本地派生缓存。恢复归档是用户明确动作后，API 才取消归档，再通过 `uiWorkspace.openSession` 打开。

可选的意图分支没有画进主链：只有打开「意图增强」时，Host 的 `IntentExpander` 才会把当前查询与历史摘要交给当前 DSH 默认模型，再由 `mergeIntentSearch` 在本机融合排序。

界面按 `guizang-page-skill` 的 Magazine 语言实现：亮色靛蓝瓷、暗色午夜墨；76px「私人记忆卷宗」书脊、衬线标题与摘要、accent 下缘晕染高亮、编号结果、带引号的历史热词轮播。无外链字体、图片或第三方前端依赖。

图标与项目结构插图沿用同一套版式：奶瓷色镜片里的一对金色引号是「只记得一句话」的记号，午夜墨方形图标与亮/暗两版结构图可在 [v0.4.0 说明](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/v0.4.0-open-and-locate.md) 中看到。更细的早期组件数据流图见 [docs/architecture.svg](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/architecture.svg)（v0.1 的 Archify 图，主链仍适用）。

图标中的引号轮廓取自 [Noto Serif SC](https://github.com/notofonts/noto-cjk) 的 `“`（© 2017–2023 Adobe，SIL Open Font License 1.1，见 [assets/OFL-NotoSerifSC.txt](https://github.com/B3DDD/dsh-conversation-recall/blob/main/assets/OFL-NotoSerifSC.txt)）并转为路径；其余图形为本项目原创。

## 开发与测试

源码：`index.js`（Host 入口）、`client.js`（单文件 Web Client，只依赖 DSH 提供的 React）、`lib/search.js`（本地模糊匹配与片段）、`lib/extract.js`（只取用户与助手文本）、`lib/recall-manager.js`（增量索引与缓存）、`lib/intent.js`（意图扩展、解析、缓存）、`lib/http.js`（同源 API）。

```sh
npm test
```

测试用 Node 的 `--test-isolation=none` 运行 8 个文件：76 项单元与契约测试（其中 `tests/real-corpus.test.mjs` 会在本机有 DSH 会话时只读跑真实语料，没有时自动跳过）。测试不依赖网络或外部模型。

主要实现约定：

- 索引只读 DSH 权威会话日志；本地缓存用临时文件 + rename 原子写入，坏缓存或写失败不阻断搜索。
- 意图增强默认关闭；模型只返回 JSON 关键词与摘要，不直接接触或生成结果片段；解析有长度、数量、泛词和线性扫描限制。
- 热词与引号只影响空状态展示，点击仍以不带引号的原词搜索；热词轮播在悬停/聚焦、暂停按钮和 reduced-motion 下都会停下。
- 结果卡上每个打开路径都通向同一套定位实现：标题/主按钮取 `snippets[0]`，片段取被点的那段，「仅打开」传 `null` 跳过定位；打开期间全部动作按钮禁用。
- 片段定位以真实事件推导 DSH 对话节点键，在目标会话根内寻找消息；同一节点拆成推理过程与最终回复两块时，优先含命中文字的最终回复。需要时通过 DSH 的 `beforematch` 展开折叠内容，再用 `Range` 对准命中文字并确认滚动位置没有回弹。

版本记录见 [v0.5.0 适配 DSH 0.4.0](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/v0.5.0-dsh-0.4.md)、[v0.4.1 npm 页面修正](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/v0.4.1-npm-readme.md)、[v0.4.0 打开即定位 · 新装帧](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/v0.4.0-open-and-locate.md) 与 [v0.3.1 点击片段精确跳转](https://github.com/B3DDD/dsh-conversation-recall/blob/main/docs/v0.3.1-precise-jump.md)。

## 许可证

[MIT](https://github.com/B3DDD/dsh-conversation-recall/blob/main/LICENSE) © 2026 B3DDD
