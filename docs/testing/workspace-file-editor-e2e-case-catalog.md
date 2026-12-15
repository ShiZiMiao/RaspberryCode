# Workspace File Editor E2E Case Catalog

## Feature Summary

| 字段            | 内容                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------- |
| Change          | 右栏文件区支持原地编辑、保存、文件树写操作、Markdown 可视化、HTML 编辑态和 AI 双写              |
| User-visible    | 文件管理器、Code Viewer、文件树右键/「+」菜单、编辑态标题栏、冲突弹窗、AI 编辑入口              |
| Existing docs   | `docs/ui/workspace-file-editor.md`、`docs/ui/workspace-file-tree.md`、`docs/ui/preview-pane.md` |
| Existing owners | `IFileService`、`IFileWatcherService`、`useAppPanels`、`workspaceSidePane`、`PreviewPane`       |
| Out of scope    | Office/PDF/PPTX 编辑、图片/音视频编辑、独立文件浏览器窗口、云端沙箱任务                         |

## Clarification Log

| Round | Question   | User answer             | Boundary fixed                                                  | Follow-up |
| ----- | ---------- | ----------------------- | --------------------------------------------------------------- | --------- |
| 1     | 首期范围   | 直接对标 WorkBuddy 全量 | 核心编辑 + 文件树操作 + Markdown 可视化 + HTML 编辑态 + AI 双写 | no        |
| 1     | 编辑器选型 | CodeMirror 6            | 源码编辑使用 CodeMirror 6；Markdown 可视化另选编辑器            | no        |
| 1     | 远程/手机  | 首期同时支持远程 Host   | 远程 Host 可编辑；手机本期只读                                  | no        |
| 1     | 保存策略   | 手动保存 + 未保存提示   | 所有文本文件手动保存；Markdown/HTML 不自动保存                  | no        |

## Boundary Decisions

| Boundary     | Decision                        | Includes                               | Excludes / prunes           | Source |
| ------------ | ------------------------------- | -------------------------------------- | --------------------------- | ------ |
| 编辑文件类型 | 文本/代码/Markdown/HTML/SVG/CSV | 源码编辑、Markdown 可视化、HTML 编辑态 | Office/PDF/PPTX/图片/音视频 | user   |
| 保存         | 手动保存                        | Ctrl/Cmd+S、保存按钮、未保存提示       | Markdown/HTML 自动保存      | user   |
| 远程         | 首期支持远程 Host               | SSH/WSL/Docker/Server 写操作           | 旧 Host 写操作降级只读      | user   |
| 手机         | 本期只读                        | 隐藏编辑入口、RPC 拒绝写方法           | 手机编辑草稿/冲突提示       | user   |
| 文件树操作   | 新建/重命名/删除/上传           | 行内输入、确认、刷新                   | 拖拽移动、复制、批量操作    | plan   |
| AI 双写      | 选区 AI 编辑 + 文件绑定对话     | 复用现有会话/侧边对话                  | 新增 session/task 状态      | plan   |
| Office 编辑  | 不做                            | 保持只读预览                           | Word/Excel/PPT 编辑         | plan   |

## Domain Scope

| Domain                     | Include? | Why it can change behavior                         | Primary sources                                             |
| -------------------------- | -------- | -------------------------------------------------- | ----------------------------------------------------------- |
| File/git/terminal/diff     | yes      | 文件读写、文件树、watcher、远程路径                | `docs/ui/workspace-file-tree.md`、`docs/ui/preview-pane.md` |
| Workspace identity/remote  | yes      | 远程 Host 写路由、旧 Host 能力、手机 attachment    | `docs/agents/runtime-boundaries.md`                         |
| Permission/tool            | yes      | Agent Write/Edit 并发写、文件占用、只读文件系统    | `docs/permission-project-approval.md`                       |
| UI shell/theme/locale      | yes      | 编辑态布局、5 语言、深浅主题、桌面/手机            | `DESIGN.md`、`docs/ui/side-pane-tabs.md`                    |
| Conversation/session       | no       | 编辑不改变 session/task/queue；AI 双写复用现有会话 | `docs/conversation-protocol-declaration.md`                 |
| Persistence/index/snapshot | no       | 编辑器草稿不持久化；文件内容由文件系统持有         | `docs/task/task-sqlite-index.md`                            |

## High-Risk Cross-Products

| Cross-product              | Candidate risk                  | Initial handling |
| -------------------------- | ------------------------------- | ---------------- |
| 编辑保存 x Agent 并发写    | 用户保存覆盖 Agent 刚写入的内容 | enumerate        |
| 编辑保存 x 外部修改        | 保存覆盖其他编辑器/进程的修改   | enumerate        |
| 远程编辑 x 断连            | 保存失败、草稿丢失或误写本地    | enumerate        |
| 远程编辑 x 旧 Host         | 新方法不存在导致超时或误判      | enumerate        |
| 手机只读 x RPC 写方法      | UI 隐藏但 RPC 仍可调用          | enumerate        |
| 文件树删除 x 已打开 tab    | 删除后 tab 仍可保存或报错       | enumerate        |
| 重命名 x 已打开 tab        | tab 路径未更新，保存写到旧路径  | enumerate        |
| Markdown 可视化 x 源码切换 | 内容丢失、格式破坏、IME 异常    | enumerate        |
| AI 双写 x 未保存草稿       | AI 基于旧版本修改，覆盖用户草稿 | enumerate        |
| 大文件/二进制 x 编辑入口   | 误打开编辑器导致卡顿或乱码      | prune            |

## Concept Map

| Concept              | Why it matters                           | Source                     |
| -------------------- | ---------------------------------------- | -------------------------- |
| Editor draft         | 未保存内容，关闭/切换/冲突的核心状态     | `workspace-file-editor.md` |
| Dirty state          | tab 标题和关闭确认的依据                 | `side-pane-tabs.md`        |
| File revision        | 保存冲突检测的唯一依据                   | `workspace-file-editor.md` |
| External change      | Agent/其他编辑器写入后的提示与刷新       | `fileWatcher.ts`           |
| Write capability     | 远程 Host 是否支持写操作                 | `workspace-file-editor.md` |
| File tree mutation   | 新建/重命名/删除/上传后的刷新与 tab 同步 | `workspace-file-tree.md`   |
| AI selection context | 选区进入对话的上下文边界                 | `file-ai-cowriting.md`     |

## State Owners

| State / fact        | Authority                    | Mirrors / caches        | Evidence                    |
| ------------------- | ---------------------------- | ----------------------- | --------------------------- |
| Editor draft        | UI editor store（按 tab id） | tab dirty flag          | editor store snapshot       |
| File content        | Host `IFileService`          | editor saved content    | disk content / write result |
| File revision       | Host `IFileService`          | editor expectedRevision | `FileRevision`              |
| External change     | Host `IFileWatcherService`   | editor banner state     | watcher event               |
| File tree cache     | `useWorkspaceFileTreeData`   | rendered rows           | readdir result / refresh    |
| Remote capability   | Remote Host `IFileService`   | UI capability cache     | `getWriteCapabilities()`    |
| Mobile write policy | Host attachment RPC policy   | none                    | rejected RPC error          |

## Dimensions

| Dimension           | Values / equivalence classes                        | Source | Include? | Reason        |
| ------------------- | --------------------------------------------------- | ------ | -------- | ------------- |
| File type           | text/code, Markdown, HTML, SVG, CSV, binary, Office | spec   | yes      | 编辑/只读分派 |
| Save state          | clean, dirty, saving, conflict, error               | spec   | yes      | 核心状态      |
| External change     | none, changed while clean, changed while dirty      | spec   | yes      | 冲突/刷新     |
| Workspace type      | local, remote Host, old remote Host, mobile         | spec   | yes      | 写路由/能力   |
| File tree operation | create file, create folder, rename, delete, upload  | spec   | yes      | 写操作        |
| Editor mode         | preview, source edit, Markdown WYSIWYG, HTML edit   | spec   | yes      | 编辑态        |
| Theme/locale        | light/dark, 5 locales                               | DESIGN | yes      | 展示          |
| Viewport            | desktop, narrow panel, mobile                       | DESIGN | yes      | 响应式        |

## Candidate Combinations

| Candidate ID | State                   | Event                | Target/surface       | Expected guard/effect              | Initial status |
| ------------ | ----------------------- | -------------------- | -------------------- | ---------------------------------- | -------------- |
| WFE-01       | clean                   | edit + save          | text file            | 写盘、清 dirty、更新 revision      | accepted       |
| WFE-02       | dirty                   | close tab            | file manager tab     | 保存/丢弃/取消                     | accepted       |
| WFE-03       | dirty                   | switch file          | file manager         | 保存/丢弃/取消；取消不切换         | accepted       |
| WFE-04       | dirty + external change | save                 | text file            | 冲突提示；刷新/另存为/取消         | accepted       |
| WFE-05       | dirty                   | external change      | editor               | 横幅；重新加载/保留                | accepted       |
| WFE-06       | clean                   | open read-only file  | editor               | 只读并提示                         | accepted       |
| WFE-07       | clean                   | open large file      | editor               | 只读并提示                         | accepted       |
| WFE-08       | clean                   | open binary          | editor               | 只读                               | accepted       |
| WFE-09       | clean                   | Markdown mode switch | Markdown editor      | 内容一致；保存正确                 | accepted       |
| WFE-10       | clean                   | create file/folder   | file tree            | 磁盘创建；树刷新                   | accepted       |
| WFE-11       | clean                   | rename               | file tree            | 磁盘重命名；扩展名固定；重复名提示 | accepted       |
| WFE-12       | clean                   | delete               | file tree            | 确认后删除；树刷新；关闭 tab       | accepted       |
| WFE-13       | clean                   | upload               | file tree            | 字节一致；树刷新                   | accepted       |
| WFE-14       | clean                   | edit + save          | remote workspace     | 远程 Host 落盘；本地不写           | accepted       |
| WFE-15       | clean                   | open editor          | old remote Host      | 编辑禁用并提示更新                 | accepted       |
| WFE-16       | clean                   | open editor          | mobile               | 只读；写 RPC 被拒绝                | accepted       |
| WFE-17       | clean                   | render               | desktop/mobile/theme | 文案/布局/对比度正确               | accepted       |
| WFE-18       | dirty                   | AI selection edit    | editor + side chat   | 选区进入对话；Agent 写回；提示刷新 | accepted       |
| WFE-19       | clean                   | HTML edit            | HTML editor          | 进入/退出编辑；手动保存正确        | accepted       |
| WFE-20       | clean                   | undo/redo            | editor               | CodeMirror 历史正确                | accepted       |
| WFE-21       | clean                   | find in preview      | code file preview    | 查找条、大小写/多命中计数、跨 token Range、正则字面量、无命中、滚动、环绕、标题栏入口与聚焦、切换文件重置、高亮清除 | accepted |
| WFE-22       | clean                   | find in editor       | code file editor     | CodeMirror 搜索面板打开/关闭       | accepted       |
| WFE-23       | clean                   | find outside file    | closed file tab      | 回退任务内查找                     | accepted       |
| WFE-24       | clean                   | find in markdown     | markdown preview     | 不显示查找入口；不打开文件/任务查找 | accepted       |

## Pruning Decisions

| Decision ID | Pruned combinations    | Guard/invariant               | Product reason                  | Representative coverage |
| ----------- | ---------------------- | ----------------------------- | ------------------------------- | ----------------------- |
| P-01        | Office/PDF/PPTX 编辑   | 现有 spec 明确只读            | 编辑引擎和格式保真不在本期范围  | 现有只读预览 E2E        |
| P-02        | 图片/音视频编辑        | 现有预览只读                  | 与文件编辑无关                  | 现有媒体预览 E2E        |
| P-03        | 手机编辑               | 本期只读                      | 移动端交互和写权限另立 spec     | WFE-16                  |
| P-04        | Markdown/HTML 自动保存 | 本期统一手动保存              | 用户明确选择手动保存            | WFE-01/WFE-09/WFE-19    |
| P-05        | 拖拽移动/复制/批量操作 | 本期只做新建/重命名/删除/上传 | 控制范围                        | WFE-10..13              |
| P-06        | 独立文件浏览器窗口     | 右栏已覆盖                    | 不复制 WorkBuddy 的独立窗口形态 | 右栏 E2E                |
| P-07        | 云端沙箱任务           | RaspberryCode 无此形态        | 不适用                          | none                    |

## Questions For User

| Question ID | Candidate(s)          | Need to decide                              | Options            | Impact         |
| ----------- | --------------------- | ------------------------------------------- | ------------------ | -------------- |
| Q-01        | Markdown WYSIWYG 选型 | Milkdown / TipTap / CodeMirror live preview | Phase 4 spike 决定 | 影响依赖和实现 |
| Q-02        | 编辑上限              | 2 MiB / 5 MiB                               | 默认 2 MiB         | 影响大文件体验 |
| Q-03        | 上传上限              | 50 MiB / 100 MiB                            | 默认 50 MiB        | 影响上传能力   |

## Accepted Cases

| Case ID | Setup                       | Action                      | Assertions                              | Evidence layers           | E2E status |
| ------- | --------------------------- | --------------------------- | --------------------------------------- | ------------------------- | ---------- |
| WFE-01  | 本地 workspace 文本文件     | 编辑并 Ctrl/Cmd+S           | 磁盘内容更新；dirty 清除；revision 更新 | UI + filesystem           | covered    |
| WFE-02  | 脏 tab                      | 关闭 tab                    | 保存/丢弃/取消；取消保留 tab            | UI + filesystem           | covered    |
| WFE-03  | 脏 tab                      | 切换文件                    | 保存/丢弃/取消；取消不切换              | UI + filesystem           | covered    |
| WFE-04  | 脏 tab + 外部修改           | 保存                        | 冲突提示；刷新/取消；另存为把草稿交给平台保存 | UI + filesystem + browser acceptance | covered |
| WFE-05  | 脏 tab                      | 外部修改                    | 横幅；重新加载/保留                     | UI + filesystem           | covered    |
| WFE-06  | 只读/占用文件               | 打开编辑 + 保存             | 保存失败后进入占用只读态                | UI + filesystem           | covered（仅 Windows） |
| WFE-07  | 超过编辑上限                | 打开编辑                    | 只读并提示                              | UI + filesystem           | covered    |
| WFE-08  | 二进制文件                  | 打开编辑                    | 只读                                    | UI + filesystem           | covered    |
| WFE-09  | Markdown 文件               | 可视化编辑 + 保存           | 可视化编辑器接收输入；保存正确；含图片回退源码；表格往返；工具栏加粗 | UI + filesystem | covered |
| WFE-10  | 文件树                      | 新建文件/文件夹             | 磁盘创建；树刷新；新建文件进入编辑态    | UI + filesystem           | covered    |
| WFE-11  | 文件树                      | 重命名                      | 磁盘重命名；扩展名固定                  | UI + filesystem           | covered    |
| WFE-12  | 文件树                      | 删除                        | 确认后删除；树刷新                      | UI + filesystem           | covered    |
| WFE-13  | 文件树                      | 上传（系统选择框 + 拖拽）   | 字节一致；树刷新；重复名提示            | UI + filesystem           | covered    |
| WFE-14  | 远程 workspace              | 编辑并保存                  | 远程 Host 落盘；本地不写                | UI + remote filesystem    | covered（`workspace-file-editor-remote.test.ts`，2026-12-12 真实 SSH 跑通） |
| WFE-15  | 旧远程 Host（缺 `getWriteCapabilities`） | 打开编辑                    | 编辑禁用并提示更新                      | UI + RPC                  | covered（`workspace-file-editor-remote-old-host.test.ts`，2026-12-12 真实 SSH 跑通） |
| WFE-16  | 手机视口（Chromium 触屏）   | 打开文件区                  | 只读提示；不挂载编辑器；写 RPC 拒绝见 WFE-S3 | UI + browser acceptance | covered（真机项已接受 Chromium 模拟；真实远控页无文件区） |
| WFE-17  | 桌面/手机、深浅主题、5 语言 | 渲染                        | 只读提示、冲突弹窗、外部修改横幅、Markdown 模式条文案与布局正确 | UI + screenshots | covered |
| WFE-18  | 编辑器选区                  | AI 编辑 + 外部写回          | 选区后出现入口；提交后对话收到上下文；未修改时外部写回自动刷新 | UI + session + filesystem | covered |
| WFE-19  | HTML 文件                   | 进入/退出编辑 + 保存        | 手动保存正确；返回预览后编辑器卸载      | UI + filesystem           | covered    |
| WFE-20  | 编辑器                      | 撤销/重做                   | CodeMirror 历史正确（Windows 重做 Ctrl+Y） | UI                     | covered    |
| WFE-21  | 代码文件预览                | Cmd/Ctrl+F + 输入查询       | 查找条打开；大小写不敏感与单行多命中计数；跨 token 命中 Range；正则元字符字面量匹配；无命中 0/0；滚动定位；Enter/Shift+Enter 环绕；标题栏入口与重新聚焦；切换文件重置；Escape 关闭并清除高亮 | UI | covered |
| WFE-22  | 代码文件编辑态              | Cmd/Ctrl+F                  | CodeMirror 搜索面板打开；Escape 关闭 | UI | covered |
| WFE-23  | 文件区外（关闭文件 tab）    | Cmd/Ctrl+F                  | 回退打开任务内查找，不误开文件查找 | UI | covered |
| WFE-24  | Markdown 渲染预览           | 打开 .md + Cmd/Ctrl+F       | 不显示查找入口；不打开文件查找条或任务内查找 | UI | covered |

## Matrix Backfill

| File                                                        | Change                                   |
| ----------------------------------------------------------- | ---------------------------------------- |
| `docs/testing/workspace-file-editor-e2e-coverage-matrix.md` | 新增 WFE-01..20 覆盖状态                 |
| `docs/testing/workspace-file-tree-e2e-coverage.md`          | 新增 WFE-10..13 文件树写操作             |
| `docs/testing/conversation-session-e2e-coverage-matrix.md`  | 如涉及 conversation 链路，补 WFE-18 引用 |

## E2E Handoff Notes

- Provider fixture：WFE-18 需要 case-local provider fixture，固定选区上下文和 Agent 写回工具调用。
- File-system fixture：WFE-01..13 使用真实 workspace 文件；WFE-14 使用远程 workspace fixture。
- Timing strategy：保存/冲突使用真实文件系统事件和 watcher 等待，不用固定 sleep。
- Docker preset：WFE-14 需要远程环境时按现有 remote queue 准入；WFE-01..13 可进本地默认回放。
- Review risks：Markdown WYSIWYG 的 IME 和代码块保真需要人工复核（表格往返与工具栏加粗已自动化）；AI 双写的选区边界需要人工确认。
- Environment note：E2E 没有 agent runtime，后台任务刷新会周期性收起右侧面板；持续操作编辑器的用例通过 `ensureSidePaneExpanded` 重新展开，撤销/重做与加粗用例带重试。
- Browser acceptance：`node --test packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs`，使用内存文件端口覆盖 WFE-16/17、WFE-S4 和冲突另存为，不写真实磁盘。
- Security directed job：`pnpm test:workspace-file-write-security` 覆盖 WFE-S1/S2，`pnpm test:mobile-file-write-rpc-policy` 覆盖 WFE-S3；按 `docs/testing/unit-test-quality.md` 作为按路径触发的定向取样，不进 pre-push 和工程 Vitest 清单。
- Mobile real device：按 [手机远控人工验收](workspace-file-editor-mobile-manual-acceptance.md) 执行触控、软键盘和输入法场景；真实远控页只有任务列表、对话和输入框，没有文件区，未执行时只声明 Chromium 触屏视口覆盖。
- Remote evidence：2026-12-12 用 `.env.e2e.local` 的 `root@127.0.0.1:22`（WSL Ubuntu）跑通 `workspace-file-editor-remote.test.ts`，远端落盘、本地不写；同日跑通 `workspace-file-editor-remote-old-host.test.ts`（WFE-15），合成旧 Host 版本 `0.3.2-rc.1.1` 缺少 `getWriteCapabilities`，编辑器只读并提示更新远端服务，用例结束后远端恢复原 archive。低于最低兼容版本的远端仍在连接层 fail closed（workspace 不打开）。私有 `harness/remote` 队列只用于 `check:e2e-remote-targets` 的清单一致性校验，不是运行该 spec 的前置条件。
