# File AI Cowriting

## Feature Summary

| 字段       | 内容                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------- |
| 变更       | 编辑器选区支持「AI 编辑」，把选区上下文发送到文件绑定对话，由 Agent 写回当前文件             |
| 用户入口   | 右栏文件编辑器选区工具栏、文件绑定侧边对话                                                   |
| 状态所有者 | 选区与草稿归 UI tab；对话归现有 session/侧边对话；文件内容归 workspace-scoped `IFileService` |
| 范围外     | 新增 session/task 状态、独立 AI 编辑器、Office/PDF/PPTX 编辑                                 |
| 对标       | WorkBuddy 人机双写                                                                           |

## 目标

用户可以在编辑器里选中一段内容，直接让 Agent 针对选区改写、润色、续写或重排。AI 修改与手动修改作用于同一文件；AI 必须基于最新磁盘版本工作，不能覆盖用户未保存草稿。

## 入口与交互

- 源码编辑器（CodeMirror）选区后显示「AI 编辑」浮动入口；点击展开指令输入框。
- 指令输入框支持：
  - Ctrl/Cmd+Enter：提交到当前对话输入框。
  - Escape：关闭输入框。
- 提交后：
  - 复用现有 code comment → composer 链路，把文件路径、选区范围和选中文本作为上下文附件加入当前对话输入框。
  - 用户确认后发送；Agent 通过现有 Write/Edit 工具修改文件。
  - 编辑器 watcher 检测到变化后按「外部修改」规则提示刷新。
- 手动编辑与 AI 编辑共享同一文件；手动修改后，后续 AI 指令必须基于最新磁盘版本。
- Markdown 可视化模式暂不提供选区 AI 入口；用户可切到源码模式使用同一入口。

## 上下文边界

发送给 Agent 的上下文只包含：

- 文件路径（workspace 相对路径优先）。
- `workspaceIdentity` / `remoteSessionId`（远程时）。
- 选区范围（起止行/列或字符偏移）。
- 选中文本。
- 用户指令。

不发送整份文件，除非用户明确要求；不发送工作区外文件；不把编辑器草稿当作磁盘事实发送，发送前以当前编辑器内容为准并标记「未保存草稿」。

## 对话归属

- 复用现有会话/侧边对话链路，不新增 session/task 状态。
- 选区上下文作为 code comment 附件进入当前对话输入框；附件按 `workspaceIdentity?.trim() || workspacePath` + 文件路径 + 选区标识去重。
- 关闭文件 tab 不影响已加入对话的上下文附件；重新打开文件后可再次添加。
- 手机远控本期只读，不提供 AI 编辑入口。

## Agent 写回与冲突

- Agent 使用现有 Write/Edit 工具写文件；不新增专用写接口。
- 编辑器 watcher 检测到文件变化：
  - 未脏：自动刷新编辑器，保留滚动位置。
  - 已脏：显示「文件已被外部修改」横幅，提供「重新加载」「保留我的修改」。
- 用户保存时仍走 revision 校验；如果 Agent 在用户保存前写入，保存返回冲突，按 [Workspace File Editor](workspace-file-editor.md) 处理。
- AI 修改不自动保存；用户仍需手动保存。AI 修改后的内容进入编辑器草稿并标记未保存。

## 撤销与重做

- 手动编辑的撤销/重做由编辑器历史承担。
- Agent 写回后的刷新会重置编辑器历史；刷新前提示用户，避免误以为可以撤销 AI 修改。
- 如需回退 AI 修改，使用现有 Git/文件历史能力，不在本期新增 AI 专用撤销栈。

## 权限与隐私

- AI 编辑只作用于用户主动打开并选中的文件；不扫描其他文件。
- 选区文本和指令进入现有会话上下文，遵循现有日志和隐私规则。
- 远程文件只发送路径和选区文本，不把远程文件复制到本地。
- 不新增凭据、token 或内部服务地址到日志。

## 验收场景

| Case   | 场景                       | 断言                                 |
| ------ | -------------------------- | ------------------------------------ |
| AIC-01 | 选中文本 → AI 编辑 → 发送  | 对话包含文件引用、选区范围和指令     |
| AIC-02 | Agent 写回文件             | 编辑器提示刷新；重新加载后内容正确   |
| AIC-03 | 用户有未保存草稿时 AI 写回 | 提示「文件已被外部修改」；不静默覆盖 |
| AIC-04 | 用户保存与 Agent 写入竞争  | 保存返回冲突；按冲突流程处理         |
| AIC-05 | 切换文件                   | 对话跟随当前文件；不串文件           |
| AIC-06 | 远程文件                   | 只发送路径和选区文本；写回远程 Host  |
| AIC-07 | 手机远控                   | 不显示 AI 编辑入口                   |

## 相关文件

- `packages/ui/src/workspace-file-editor/WorkspaceFileEditor.tsx`：选区捕获、「AI 编辑」入口与指令输入。
- `packages/ui/src/workspace-file-editor/previewPaneEditorContent.tsx`：把选区上下文交给 code comment 链路。
- `packages/ui/src/lib/codeCommentContext.ts`：选区上下文事件与 composer 附件契约。
- `packages/ui/src/v4/composer/useCodeCommentContexts.ts`：composer 消费选区上下文。
- `packages/ui/src/hooks/useWorkspaceFileWatch.ts`：Agent 写回检测。
- `docs/ui/workspace-file-editor.md`：共享保存、脏状态、冲突规则。
