# Markdown WYSIWYG Editor

## Feature Summary

| 字段       | 内容                                                                                |
| ---------- | ----------------------------------------------------------------------------------- |
| 变更       | 右栏 Markdown 文件支持可视化编辑，并与源码编辑、预览互相切换                        |
| 用户入口   | 文件管理器、Code Viewer、聊天文件链接打开的 Markdown 文件                           |
| 状态所有者 | 编辑器草稿与脏状态归 UI tab；文件内容与 revision 归 workspace-scoped `IFileService` |
| 范围外     | Office/PDF/PPTX 编辑、Markdown 导出、跨端草稿同步                                   |
| 对标       | WorkBuddy Markdown 可视化编辑                                                       |

## 目标

Markdown 文件默认进入渲染预览；用户点「编辑」进入可视化编辑，点「源码」切到 CodeMirror 源码模式。三种模式共享同一份草稿、脏状态、保存和冲突规则，切换模式不能丢失内容或破坏格式。

## 模式与切换

- 预览：现有 Markdown 渲染，支持标题、列表、表格、代码块、链接、图片和文件链接定位。
- 可视化编辑：所见即所得，直接编辑渲染后的内容；工具栏提供标题、粗体、斜体、删除线、列表、任务列表、引用、代码块、表格、链接、图片。
- 源码编辑：CodeMirror 6，保留行号、语法高亮、搜索、撤销/重做和自动换行。
- 模式切换：
  - 预览 → 可视化：进入编辑态，光标位于文档开头或上次位置。
  - 可视化 → 源码：把当前可视化内容序列化为 Markdown 源码；序列化失败时保留可视化模式并提示。
  - 源码 → 可视化：把当前源码解析为可视化内容；解析失败时保留源码模式并提示。
  - 任一模式切换都不清空草稿、不改变脏状态、不触发保存。
- 保存仍走统一 `IFileService.writeTextFile`，手动保存（Ctrl/Cmd+S）；不采用 WorkBuddy 的自动保存。

## 编辑能力

- 标题：H1–H6，支持升降级。
- 列表：有序、无序、任务列表；支持缩进和续写。
- 引用、分隔线。
- 代码块：围栏代码块，保留语言标识；行内代码。
- 表格：插入、增删行列、对齐；表格内编辑不破坏 Markdown 结构。
- 链接：工作区相对路径、绝对路径、HTTP(S)。
- 粗体、斜体、删除线、行内代码。
- 撤销/重做：可视化编辑器与源码编辑器各自维护历史；模式切换后历史不跨模式合并，避免误撤销。
- 中文输入法：组合输入期间不触发 Markdown 序列化、不重建编辑器节点；第一次 Enter 只确认候选词。

## 实现与回退

- 可视化编辑器基于仓库已有的 Lexical 0.42（`@lexical/markdown`、`@lexical/rich-text`、`@lexical/list`、`@lexical/link`、`@lexical/table`、`@lexical/code-core`），不新增第二套富文本框架。
- Markdown ↔ Lexical 往返由 `packages/ui/src/workspace-file-editor/markdown/markdownTransformers.ts` 定义；GFM 表格使用自定义 multiline transformer 导入/导出。
- 以下结构无法无损往返，首次打开该文件时检测到即回退源码模式，并在模式切换条提示原因，避免保存时丢内容：
  - frontmatter；
  - HTML 块（自动链接 `<https://…>` 除外）；
  - 图片 `![alt](url)`；
  - 脚注 `[^1]`；
  - 引用式链接 `[text][ref]` 与链接定义。
- 回退判断只在文件首次加载时执行；编辑过程中新增上述结构不会把用户踢回源码模式，用户可手动切到源码模式继续编辑。
- 图片在可视化模式的支持作为后续独立任务；本期以源码模式保证内容不丢失。

## 保存、脏状态与冲突

- 可视化编辑和源码编辑共享同一草稿与脏状态；任一模式修改都标记未保存。
- 初始 Markdown 转换不产生脏状态；打开编辑器后的第一次修改（包括工具栏加粗）立即写回草稿并标记未保存。
- 保存、关闭/切换确认、保存冲突、外部修改提示、文件占用和大小上限沿用 [Workspace File Editor](workspace-file-editor.md)。
- 外部修改检测到当前文件变化时：
  - 未脏：重新读取并刷新当前模式，保留滚动位置。
  - 已脏：显示「文件已被外部修改」横幅，提供「重新加载」「保留我的修改」。
- Agent 通过 Write/Edit 修改同一 Markdown 文件时走同一条 watcher 路径。

## 性能与依赖

- 可视化编辑器按需懒加载，只在首次进入 Markdown 可视化模式时加载。
- 源码模式使用 CodeMirror 6，语言包按需加载。
- 大文档（超过编辑上限）只读并提示使用外部编辑器。
- 表格、代码块较多时避免整篇重建；只更新变更节点。

## 验收场景

| Case   | 场景                        | 断言                           |
| ------ | --------------------------- | ------------------------------ |
| MDW-01 | 预览 → 可视化 → 源码 → 保存 | 三种模式内容一致；磁盘内容正确 |
| MDW-02 | 可视化编辑标题/列表/表格    | 保存后 Markdown 结构正确       |
| MDW-03 | 源码编辑后切可视化          | 解析正确；不丢内容             |
| MDW-04 | 可视化编辑后切源码          | 序列化正确；不丢格式           |
| MDW-05 | 中文输入法组合输入          | 不重建节点、不误提交、不丢字   |
| MDW-06 | 外部修改（未脏/已脏）       | 自动刷新或提示重新加载/保留    |
| MDW-07 | 关闭/切换脏文档             | 保存/丢弃/取消                 |
| MDW-08 | 大文档                      | 只读并提示                     |

## 相关文件

- `packages/ui/src/workspace-file-editor/markdown/MarkdownWysiwygEditor.tsx`：Lexical 可视化编辑器与工具栏。
- `packages/ui/src/workspace-file-editor/markdown/markdownTransformers.ts`：Markdown ↔ Lexical transformer（含 GFM 表格）。
- `packages/ui/src/workspace-file-editor/markdown/markdownRoundTrip.ts`：无法无损往返结构的检测与回退原因。
- `packages/ui/src/workspace-file-editor/previewPaneEditorContent.tsx`：可视化/源码模式切换与懒加载。
- `packages/ui/src/workspace-file-editor/WorkspaceFileEditor.tsx`：源码编辑器。
- `packages/ui/src/PreviewPane.tsx`：Markdown 预览/编辑模式切换。
- `packages/ui/src/previewPaneContent.tsx`：Markdown 渲染与编辑分派。
- `docs/ui/workspace-file-editor.md`：共享保存、脏状态、冲突规则。
