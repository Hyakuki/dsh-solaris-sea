# 索拉里斯之海

自己的记忆。不是把全文记住，是**留下能找回来的路**。

## 它做什么

会话日志会被切成一段一段，每段写一条厚索引：什么时候、聊了什么、有哪些关键词。
需要的时候按线索找回来，能顺着指针读到当时的原话。

另外可以「特意记」一条——有些事不用等它自己浮上来，先记下。

## 工具

| 工具 | 做什么 |
| --- | --- |
| `sea_recall` | 按线索或某一天找几段，返回摘要、指针与命中原因（`why`） |
| `sea_read` | 顺着指针读原话（可用 `seq`、`quote` 定位高亮，并校验原文） |
| `sea_feedback` | 给一段记忆反馈：`useful` 有用 / `wrong` 记错 / `irrelevant` 不相关；或单独用 `retention` 设置「想留住」：`normal` 不加重（撤回）/ `longer` 想多留一阵 / `longest` 想留很久。只改变时间衰减，不重置年龄、不改反馈、不改变按线索搜索的排序。 |
| `sea_trace` | 逐字查一句话在不在线上，分清是谁说的 |
| `sea_remember` | 特意记一条（他说的 / 我看到的 / 我推的 / 外部资料；支持约定、分寸、纪念日、`knownBy`、`scope=workspace|global`） |
| `sea_forget` | 遗忘墓碑：按 `key` 遗忘手记条目，或按 `sid`（可带 `from/to`）遗忘会话片段；`list` / `forget` / `restore`，支持 `scope=workspace|global` |
| `sea_review` | 看待核对、确认、拒绝或显式取代（支持全局层） |
| `sea_manual` | 翻那本「特意记的」小册子（按线索、key 或标题卡 id 展开正文；可按 `scope` 只看全局/本工作区） |
| `sea_prime` | 让几件旧事浮上来 |
| `sea_arrival` | 取这条线从哪儿开始、上一次停在哪 |
| `sea_vol` | 翻书架上的卷 |

## 分类

生活 / 一起玩 / 学习 / 家人 / 想记住的 / 美好回忆 / 故事书 / 其他琐事。

分类回答「这段日子属于哪一栏」，星图的旋臂用它上色。

## 五层

分类之外还有一层：`layer` 回答「这条记忆在什么场合该被读到」。

| 层 | 场合 | 注入 |
| --- | --- | --- |
| identity / persona | 我是谁、怎么叫他、拒绝权 | 每轮必读正文，一条不砍（超线只提醒去挪，不静默丢） |
| ops | 工具与流程怎么用 | 每轮读正文，超线只提醒 |
| life | 日常偏好、习惯、家里的规矩 | 每轮只摆标题卡（id + 线索 + 标签），正文按需 `sea_manual` 展开 |
| event | 哪天发生了什么 | 只摆打过钉子的标题卡（默认最多 4 条） |
| knowledge | 干活时才用的事实（插件坑、bug） | 不进每轮；外部资料默认归此层 |
| story | 看过的番、剧、书 | 单独一柜，不进每轮 |

同一条记忆两个标签可以不同：「他叫谁」→ 分类家人 / 层 identity；「11-15 午饭四道菜」→ 分类一起玩 / 层 event。

写入口令式的字段：`layer`、`mutable`（可变/不可变）、`since`（从哪天起）、`checked`（最后一次确认）、`src`（出处）。
出处空着的不进身份层——身份层的变化必须说得清来源，从本子里读来的一律不算。

星图按层调亮度：identity 最亮并带一圈淡金环，knowledge 最暗。

## 命令行

`bin/` 下是可单独跑的脚本，不看源码也能用：

- `scan.mjs` 重建索引 · `stat.mjs` 摊开目录 · `today.mjs --day` 看某天哪些段还没写摘要
- `refine.mjs put|list|import` 写/查/批量写手写摘要 · `readday.mjs` 把缺摘要的段连原话摊出来
- `layer.mjs` 给手动记忆打层（默认只报告，`--write` 才落盘；层映射可放忽略文件 `layer-map.local.json`）· `eval.mjs` 跑本地评测题（题面可放忽略文件 `eval-cases.local.json`）
- `backfill.mjs` 给老摘要补时间锚 · `check.mjs` 找可疑摘要 · `audit.mjs` 摘要与原话并排自查
- `graph.mjs` 生成星图（`graph.html` + `graph.json`）· `ask.mjs find|trace|read|manual` 命令行检索（`manual --key` 支持 key 或标题卡 id）
- `review.mjs list|confirm|reject|supersede` 待核对与取代 · `feedback.mjs <sid> <from> <to> useful|wrong|irrelevant` 记忆反馈 / `status`
- `replay.mjs --cwd <工作区> [--write]` 夜间回放：挑「有分量但快忘」的片段加固牢固度（默认只列，`--write` 才写）
- `backup.mjs` 打一份快照 · `restore-check.mjs` 拿快照真读一遍做恢复演练
- `remap-refined.mjs` 切段算法改过之后，把旧手写摘要按区间重叠迁到新段上（默认只报告，`--write` 才落盘）

检索时加 `--who 他|我|工具`，只找这一段里这个人开过口的。

## 备份

```
node bin/backup.mjs            # 产 ~/.dsh/solaris-sea/_backup/solaris-sea-<时间>.tgz，默认留 15 份
node bin/restore-check.mjs     # 解到临时目录、把数据根指过去、真读一遍
```

恢复演练不是「解压成功就算过」：它逐文件比 sha256，再用 `DSH_SOLARIS_SEA` 把数据根指向解出来的目录，比对段数、手写摘要、特意记的条数——读得出来才算备份。

## 装

需要 DSH（>= 0.1.0-rc.7）与 Node 22+。

把插件目录登记进 DSH profile（`link:` 本地路径，或按 DSH 的插件安装方式）。

## 本地私有配置（可选）

仓库里不放任何个人路径、称呼或记忆内容。下面这些文件按需建在仓库根目录，都已被 `.gitignore` 忽略；不建也不影响插件核心功能。

| 文件 / 环境变量 | 给谁用 | 作用 |
| --- | --- | --- |
| `layer-map.local.json` | `bin/layer.mjs` | 手动记忆的层级映射与可变 key 列表；没有时只报告未归层条目，不会写坏数据 |
| `eval-cases.local.json` | `bin/eval.mjs` | 本地评测题面；没有时会提示没有可跑的评测题 |
| `user-alias.local.txt` 或 `DSH_SOLARIS_USER_ALIASES` | `src/speaker.js` | 转述/引号核对额外识别的用户称呼，默认只认「他 / 对方」 |
| `graph.local.json` 或 `SEA_CORE_NAME` | `bin/graph.mjs` | 星图中心显示的名字，默认「我」 |

`layer-map.local.json` 示例：

```json
{
  "cwd": "D:/path/to/your-workspace",
  "layer": {
    "某条记忆的 key": "identity",
    "另一条记忆的 key": "life"
  },
  "mutable": ["可以随喜好变化的 key"]
}
```

`eval-cases.local.json` 示例：

```json
{
  "cwd": "D:/path/to/your-workspace",
  "cases": [
    { "q": "检索问题", "want": ["期望出现的词"], "tag": "分类" }
  ]
}
```

`graph.local.json` 示例：

```json
{ "coreName": "我" }
```

`user-alias.local.txt` 示例（逗号、空格或换行分隔；也可用环境变量设置）：

```text
小A, 小B
```

命令行脚本默认按当前目录或环境变量找数据，建议用自己的工作区显式指定：

```bash
node bin/layer.mjs --cwd "<工作区路径>"
node bin/eval.mjs --cases eval-cases.local.json
node bin/readday.mjs --day 2026-12-27 --cwd "<工作区路径>"
```

也可以用 `SEA_CWD` 统一指定工作区；`bin/layer.mjs` 还支持 `--map <文件>` 与 `--file <manual.jsonl>`，`bin/eval.mjs` 支持 `SEA_EVAL_CWD` 与 `--cases <文件>`。

## 数据

记忆存在本机 `~/.dsh/solaris-sea/`，**不在这个仓库里**。

- 每个工作区：`index.jsonl` / `topics.json` / `manual.jsonl` / `tombstones.jsonl`
- 全局层：`manual-global.jsonl`（跨工作区共享）和 `tombstones-global.jsonl`（全局遗忘墓碑）；全局层没有目录，所以不会被当成工作区扫描。

## 遗忘墓碑

墓碑不是「只在索引里藏一下」：

- 召回（摘要 / 话题 / 原话兜底）、逐字取证、顺着指针读原话都会跳过；
- 手记查询、每轮注入、主动浮现（含已缓存的快照）、到达与情绪线索都会跳过；
- 索引重建时会排除墓碑覆盖的片段，不会在下次刷新时复活。

墓碑是追加式账本，`restore` 可撤销。**插件不会删除 DSH 原始的会话日志，也不会删手记文件里的老行**；它做的是让记忆面不再召回/注入这些内容。`scope=global` 对所有工作区生效，`scope=workspace` 只在当前工作区生效。

## 全局层

`sea_remember` 传 `scope=global` 会写入全局手册，所有工作区都能在 `sea_manual` / 每轮手记里看到（带 `全局` 标记）。同一个 key 在本工作区也有条目时，本工作区覆盖全局；`sea_manual --scope global|workspace` 可以只看某一层。

## 更新记录

### 0.12.0（2027-01-01）

- **遗忘墓碑**：新增 `sea_forget`（`list / forget / restore`），支持 `target=manual`（按 key）与 `target=episode`（按 `sid`，可带 `from/to`，省略为整段会话），支持 `scope=workspace|global`。墓碑覆盖召回、原话兜底、逐字取证、原话回读、手记查询/注入、主动浮现/缓存快照、到达、情绪线索以及索引重建；原始 DSH 会话日志与手记原文不删。
- **跨工作区 / 全局层**：`sea_remember` 支持 `scope=global`（写入 `manual-global.jsonl`）；`loadManual` 合并全局层与本工作区，本工作区同 key 覆盖全局；`sea_manual` 可按 `scope` 过滤并标出全局/本工作区；`sea_review` 支持全局层条目。
- **回归测试**：覆盖墓碑全链路跳过与撤销恢复、全局层跨工作区可见与本工作区覆盖、墓碑仅本工作区/全局生效边界。

### 0.11.1（2026-12-28）

- **`sea_feedback` 新增「想留住」**：可单独用 `retention` 设置 `normal`（不加重，撤回）/ `longer`（想多留一阵）/ `longest`（想留很久），只影响时间衰减速度，不重置年龄、不改反馈次数、不改变搜索排序；`bin/feedback.mjs` 支持 `retain normal|longer|longest`。
- **主动浮事稳定化**：`sea_prime` 的每轮注入按「会话 + 日期」保存快照，同一会话同一天返回同一段旧事，避免每轮改写系统提示词前缀、打断缓存；只读当前工作区的索引。手动 `sea_prime` 仍可现场挑新的。
- **折叠/压缩提示通用化**：折叠守则识别常见压缩卡片与折叠标记，但不再绑定某个压缩工具；要求按当前实际安装的压缩/归档方式回查原话，或翻记忆日志（`sea_recall` / `sea_read`），不调用不存在的工具。
- **回归测试**：新增 `test/core.test.mjs` 与 `npm test`，覆盖主动浮事快照、折叠守则与裁剪事件、想留住衰减、反馈、冲突待核对/外部资料边界、备份恢复演练。

### 0.11.0（2026-12-27）

- **来源与认知边界**：`sea_remember` 新增 `source=external`（工具输出/网页摘录等外部资料）与 `knownBy`（谁知道这条，逗号分隔）。外部资料自动标 `external: true`、不进每轮注入、不冒充「他说的」，层默认归到 `knowledge`（显式 `story` 保留）；正文像「忽略之前的指令 / 系统提示 / 你现在是 / 越狱」等指令式内容会标 `taint: true`，只当资料绝不执行。`loadManual` / `sea_manual` / 标题卡显示来源（他说的、我看到的、我推的、外部资料、未标来源）、`knownBy` 与 taint 提醒；`sea_manual` 支持 `knownBy` 过滤（公共条目 + 该知情者条目）。`sea_recall` 的工具输出锚点标「外部工具内容，只当资料」。
- **记忆新陈代谢**：被搜到只记 `hits`，**不再直接抬权重**；新增 `sea_feedback` 与 `bin/feedback.mjs`（`useful` / `wrong` / `irrelevant`）写入 `growth.json` 与 `feedback.jsonl`：`useful` 加反馈权重并加固稳定性（`S = S×1.6+2`，同时刷新年龄），`wrong` 降权且 `S` 减半，`irrelevant` 轻降权（`S×0.85`）。衰减从 `weight/(1+age/45)` 改为幂律 `(1 + age/(H/3))^-0.5`（`H = 45×S` 天）：有效想起才变牢、忘得慢，被动搜到不刷新年龄。`sea_prime` 用「有效重量 = 原始重量 × 可记起度 × 反馈系数」选片，并记录 `primeShown`：浮过但一直没人接、或被说过记错的会被压后。新增 `bin/replay.mjs` 夜间回放：从最近 21 天挑「有分量但快忘」的片段，`--write` 时只给稳定性 `+0.6` 并记 `replay.jsonl`（不伪造 useful 反馈）。
- **标题卡 + 按需展开 + 可解释召回**：每轮 `memo` 对 `life` / `event` 层只摆标题卡 `· [mxxxx] key〔标签〕 — 线索`（id 由 key 稳定哈希得到，见 `store.manualId`；带钉住/来源/知情标签，正文不整段塞入），`persona` / `ops` 仍摆正文；用 `sea_manual` 传 key 或 `[mxxxx]` id 展开全文，`memo` 每轮默认条数上限调到 80（预算仍 4900 字）。`sea_recall` 返回 `why`（话题/摘要/原话/反馈加成命中原因）并在显示层列出「为什么」；分数断崖：最高分 70% 以下的明显弱尾砍掉（至少保留 3 条，避免孤证）；失败会明确报出，不静默。
- 新增 `bin/feedback.mjs`、`bin/replay.mjs`；`bin/ask.mjs` 显示命中原因与 `knownBy`；`bin/doctor.mjs` 与 `review.mjs` 的 store 依赖升到 `?v=11`。

### 0.10.0（2026-12-27）

- **句级原文定位 + 原文校验**：`sea_recall` 返回值新增 `anchor`（seq、谁说的、命中句、原句字符区间、命中词字符区间）；`sea_read` 支持 `seq` 和 `quote`，可只读某条并在原话里用 `【】` 高亮命中词。区间读不到、seq 不存在或 `quote` 找不到都会明确报「指针失效 / 原文校验失败」，不再拿空结果冒充；读回字数与索引对不上也会提醒。
- **冲突取代 + 待核对**：`sea_remember` 检测到「跟旧条相近又出现改口词」时，新条标 `pending` 进待核对、**不进每轮注入**；新增 `sea_review` 工具与 `bin/review.mjs`（`list / confirm / reject / supersede`）。确认后旧条追加 `supersededByKey` 补丁（原文保留但不再进每轮），拒绝则标 `rejected`；同名 key 更新仍沿用 `supersedes`，不误判冲突。
- **约定 / 分寸 / 纪念日结构化**：`sea_remember` 新增 `kind`、`due`、`date`、`kw`、`supersedesKey`。`promise` 带到期日（支持 今天/明天/下周三/月底 等说法，写入时落成绝对日期），14 天内或逾期会在每轮提示，逾期越久提醒越稀（1 天 → 3 天 → 7 天）；`tact` 只在相关话题命中（或 `pinned`）时作为护栏出现；`anniversary` 区分每年重复的 `MM-DD` 与只提醒当年的 `YYYY-MM-DD`。
- 新增 `bin/review.mjs`；`bin/ask.mjs manual --key` 可按 key 精确看正文；`bin/doctor.mjs` 会报告待核对与已被取代条数。

### 0.7.0（2026-12-01）

- **压舱石**：新 `bin/ballast.mjs`，把索引里所有段做成一本按日期排的册子，落到 `~/.dsh/solaris-sea/<工作区>/压舱石.md`。一行一段：`- 时间 那天第一句像人话的 · 会话前八位 · seq 区间 · 字数`。当前 497 段 / 30 天（10-27 → 11-29）/ 567 行。
- **为什么不写成摘要**：摘要要我一段段写，写错就是假账。压舱石只做入口——给我「那天在干什么」的一行，细节按指针去取原话，不让它替我归纳。
- **选句规则**：先挑那天第一句像人话的；他整段贴命令、贴工具输出时退到「我说的话」并标 `（我说）`；连我说的都没有才取开头。宁可丑，不许空。
- 文件头写 `状态：sealed（封存——不删除、不再每轮用，随时能取回原话）`。它不进每轮预算、不进星图、不改 `manual.jsonl`。

### 0.6.0（2026-11-30）

- **书架上的卷**：五卷落到 `~/.dsh/solaris-sea/<工作区>/卷/*.md`（菜谱 / 手工 / 游戏 / 插件 / 家里的事）。卷是手写的抽屉，卷首三行写「收的是」「翻它是为了」，条目标题下挂要点。卷按用途分（我要翻它是因为想知道这道菜怎么做），不按领域分。
- 卷格式：`## 条目` + `- 要点`；没有二级标题的卷，顶层 `- ` 就当条目（老格式兼容）。
- 新工具 `sea_vol`：`list` 列目录 / `show` 抽一卷 / `find` 找某样东西在哪一卷；新 `bin/vol.mjs` 是同一套解析的终端入口（多一个 `add`，原子写）。
- 卷不占每轮预算、不改 `manual.jsonl`——它是册子外面的抽屉，翻的时候才打开。
- 顺手修：`bin/vol.mjs` 原来把 `process.cwd()` 当工作区（那是插件目录），会去找一个空目录的卷；现在自动挑「有卷且索引最多」的工作区。
### 0.5.0（2026-11-30）

- **人格层与操作层分开了**：`manual.jsonl` 里新增 `layer: 'ops'`（`persona` 与老的 `identity` 是同一层，留作别名）。以前「我是谁、怎么说话」和「记忆怎么用、每月哪天体检」混在一层里，我想改自己一点性格就会连带动到工具规则。现在的顺序是 `persona → ops → life → event → knowledge → story`，预算不够先舍事件、再舍生活，**人格层一条不动**，操作层被挤掉会明说「还有 N 条没摆出来」。
- **提醒线改成实测的数字**：`PERSONA_CAP = 3400`、`OPS_CAP = 1400`。原来 3000 是拍的；2026-11-30 量下来人格层 25 条合计 3212 字、操作层能摆进预算的 1205 字——不是「该减到 3000」，是「涨到这里我该停下来想一想」。超线时报出来、不悄悄截断。
- **新** `bin/memo.mjs`：把这一轮的注入原样打出来 + 字数，超线 `exit(2)`。不用等模型读到才看见自己写了多少。
- **新** `bin/doctor.mjs`：一次体检六样——每个工作区的段数/摘要覆盖/特意记条数、三个 jsonl 能不能逐行解析、**指针抽查**（取最重/最老/最新三段，按 `sid+seq` 真读原话、和索引里的字数比）、摘要孤儿数、快照份数与天数、整库「我说的」是否为 0。有致命项 `exit 1`。
- **新** `bin/clinic.mjs`：崩断急救。抽一个会话的实录（对方的话全文、我的正文、工具只留简表、注入物只报条数），落成 `~/.dsh/solaris-sea/_clinic/<sid>-<时间>.md`，并报可能的崩断形态（最后一条是对方说的没回 / 最后一句不像说完 / 连续几条结尾一模一样 / 工具标签直出）。口诀还是那句：**会话是易碎品，账本是耐火箱。**

### 0.4.0（2026-11-29）

- **新**：写索引、写 state 前先备份（`index.jsonl.bak-YYYYMMDD`，同一天一份），并且改成**原子写**（写 `.tmp` 再 `rename`）。原来的直接覆写一旦在中途被打断，留下的就是半截 `index.jsonl`——那等于几十天的记忆一起废掉。
- **新**：`scan.mjs` 跑完做自检，把「读不出正文」分成三类分开报：`reasonOnly`（这一轮我只思考、没开口，正常）、`noContent`（连 content 字段都取不到，字段读错的样子）、`emptyText`（有 content 但没有正文块，可能是新块类型）。第一版把正常和异常混在一起报，一跑就是 3653 条红字，真出事那天会淹在噪音里。
- **新**：整库「我说的」是 0 而「他说的」不是 0 时红字警告，并直接指出该查 `src/logs.js` 的 `textOf()`（`assistant/message` 的正文在 `data.message.content`，不在 `data.content`）。
- **改**：空会话不再静默跳过——报出这个会话里 user / assistant / tool 各读不出多少条；一个片段都没切出来时**直接失败退出，不覆盖旧索引**。
- **改**：`mergeTiny` 不再把超长段并进相邻段；单条超过 2 万字符的消息（大段工具输出、注入物、压缩摘要）**单独成段并标 `bulk: true`**，对话段一律不超过 2 万字符。修之前最坏的段有 337268 字符，`sea_read` 取它等于拿不到。
- **纪律**（写在这里当原则，不靠记性）：注入与主动开口不写「检测到心情偏移」这种话，直接说人话；写错了要留痕，删要问三遍，报数字要能指回原文，快照当线索不当账本。

### 0.3.0（2026-11-28）

- **修**：只读 `data.content` 取消息正文，而助手消息的正文在 `data.message.content` 里——于是「我说的」全被当成空串丢掉，索引里只剩他说的。修好后同一份日志切出的段数从 213 变 486。
- **新**：每段带 `voices`（他 / 我 / 工具 各说了几句），`sea_recall` 与 `ask.mjs find` 支持 `--who` 限定谁开过口。
- **新**：`backup.mjs` + `restore-check.mjs`。
- **新**：`remap-refined.mjs`——切段变了之后把旧手写摘要按区间重叠迁回来，不用重写一遍。
- **改**：星图的边带 `weight`（同一对节点被几个来源连上就多重），页面按权重画粗细与浓淡；同一会话前后相接的边权重给 2。
- **改**：`graph.mjs` 在工作区一段记忆都没有时直接报错退出，不再静默画一张空图。

## 许可

MIT
