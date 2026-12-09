# ui-polish 最终报告

目标：在 `arena/ui-graft`（基线 88ca9e2）上打磨 Max Reader 的行为、结构和布局，并新增数据图表与 Agent 对话框。设计和代码由父代理完成，delegate 只做跨厂商评审和盲评。

证据根目录：`docs/pstack/ui-polish/`。决策日志：`decisions.tsv`（66 行）。

## A 类（已合入）

| 改动 | 提交 | 证据 |
|---|---|---|
| Capture、Tag manager 关闭后焦点回到触发按钮（S6/S7） | a048f94 | inventory-after-a.md，jsdom 测试 |
| 提交被拒保留问题；失败或取消后出现 Ask again；Cancel 运行中禁用（S1-S3） | c10eca8 | statecharts.md，3 个测试 |
| Undo 等待正向操作完成再撤销，焦点回到触发处（S4/S5） | d6918dc | 顺序测试 |
| Finish/Reopen 后焦点留在阅读控件（S8） | bc3df02 | 测试 |
| 行、卡片、笔记、置顶、展开项的 :active 状态（active 缺口 55 → 1） | 61b3d8f | inventory-after-a.md |
| 截图前把窗口置前并等动画结束（动效不删） | 4c1a6a6 | motion.md |
| Agent 输入：Enter 发送，Shift+Enter 换行，输入法组字时 Enter 不发送，同时只允许一次提交 | 72c8be5 | 测试 |
| Chat 部分覆盖标注 | 254f2ff | Go 测试 |
| Chat 流式输出 | b078a1c | 逐前缀测试，live drive |
| 每条回答都有 Copy，只有最新一条有 Regenerate | 45c1d20 | DOM 测试 |
| 重启打断的任务标为 interrupted，不再显示为 failed | f1c2044 | DOM 测试 |
| 344px 面板里回答操作合为一组，耗时不再有多余分隔符 | 96ed27d | 06-running.png |
| 行和卡片不再是包着按钮的按钮（axe 零违规） | d7ff141 | a11y/axe-after.json |
| 浅色 ink-subtle 和 danger、深色 ink-subtle 的对比度 | aefd644 c554f58 | a11y/contrast.md |

## C 类（图表，父代理决定）

- 选定：A 每周保存与完成（12 周）、C 未读存放时长（5 档）。放在新开的 Insights 视图（导航改动，单独列出）。用手写 SVG 绘制。
- 淘汰：B 积压随时间变化（首次使用时 0→25 会读成快速增长）；D 每天完成数（和 Weekly review 重复，而且大多是空的）。位置上淘汰 Today 条带（压缩列表）和 Library 页头（1024 下读不清）。绘制方案淘汰 Observable Plot（+95.2KB，aria 只有 "bar"）和 uPlot（+23.4KB，canvas，无可访问性）。
- 盲评后修正（7f9140d）：每周都有刻度，顶部 hairline 标出最大值，存放时长图例写明两种颜色。
- 证据：charts-decision.md，charts/，verify/13-insights.png（run-082718-6b54，122/0）。

## B 类（等你决定，均未合入）

- Agent 对话框位置：推荐 D，放在 Reader 旁分栏（agent-placement.md）。
- L5：推荐 b，进度收进菜单，理由偏弱（b-class.md）。
- 行内操作：推荐 b，hover 或获得焦点时出现，按钮 21 → 9，不增加点击。
- D3：推荐 c，宽度不足 1120 时侧栏收成图标，详情面板保留。
- D4：推荐 b，连续的空周合并成一行。
- D1（块类型）、D2（Tag manager 改为模态）：没有做原型，D1 需要改数据模型（rough-edges.md）。

## 验证

- 9 个 verify-reader feature 全部通过（verify/verify-summary.md）。图表修正后 corpus-acceptance 跑了 3 次，第 3 次 122/0。前 2 次各被 Agent Summary 的一条引用拒绝（invalid_output），基线 88ca9e2 上 2 次里也有 1 次。原因是实时模型 magpie/dgx-spark/Inkling-2-Mini 输出了不在原文里的引用，应用按设计拒绝。被拒的引用原文没有记录，属于日志缺口。
- typecheck、60 个 vitest、go test、lint-literals 全部通过。
- axe-core 4.14：20 个视图零违规。WCAG 66 对颜色零失败。
- 交互清单：257 个元素，剩 1 个 active 缺口（Agent settings summary）。修复在清单之后提交，清单没有重跑。
- 路径计数：点击 313 → 312，按键不变（只合入了 A 类）。布局：间距不在 token 上的 0 → 0，Inbox 基线错位 22，有说明（audit-after.md）。
- 性能：510 行滚动 60.1 fps，受 vsync 限制；Insights 渲染中位数 48 ms，主要是 IPC 开销（bench/bench.md）。
- 盲评 v2（glm-5.4、grok-4.7）：本轮在 22 个名次位中拿到 15 个第一，上一轮 graft 7 个，旧 UI 和 Linear 0 个。图表和 Agent 两组配对，两位评审都选了本轮（review/decoded.md）。v1 作废，原因写在 decisions.tsv 第 62 行。
- VoiceOver：未抽查。VoiceOver 的 AppleScript 控制没有开启，需要在系统设置里手动打开，所以没有脚本化。手动检查方法：打开 VoiceOver，用 VO+→ 依次走过 Today 列表、行按钮、Capture 对话框、Insights 两张图（应读出 aria-label 里的数字）、Agent 回答和引用。

## Linear 对象

本轮只创建了 1 个对象，是一个 Agent chat（e0b8d3bc），已于 2026-12-09T08:10:38Z 删除。重新加载该地址显示 "Chat not found"，Chat history 里也不再出现（linear-ledger.tsv）。

## 还在等你决定

1. Agent 对话框位置（推荐 D），以及 1024 宽度下文章宽度 368px 能否接受。
2. L5、行内操作、D3、D4 各选一种变体。
3. D1、D2 是否立项。
4. 深色 APCA：三个选项写在 a11y/contrast.md。
5. 图表按 UTC 零点还是本地零点分天（decisions.tsv 第 33 行）。
6. 信息密度档位、默认主题、是否偏离 Linear 的强调色。

## 决定已执行（2026-12-09）

以下事项已经实现，不再等待决定。

- Agent 对话现在是独立 `#/agent` 页面，复用同一 Agent 状态和引用逻辑，Esc 返回来源并恢复焦点。
- B 类按推荐合入：进度进菜单，Today 次要操作 hover/focus 出现，空周合并且可展开。
- D1、D2 已立项并完成：Reader 保留块类型，Tag manager 使用原生模态。
- 深色 APCA 维持现状，WCAG 继续作为门槛。
- 图表、Review、Timeline 的周/日边界改成本地时间。
- 强调色没有偏离 Linear。
- 侧栏有收缩按钮，状态写入 localStorage，窄屏详情可打开为覆盖层。

新阶段记录：`docs/pstack/ui-polish-2/`。真实验证：reader-controls 18/0，agent-summary-chat 78/0（含 restart），corpus-acceptance 122/0（run-092028-90e4），其余功能也通过。
