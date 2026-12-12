# Workspace File Editor

## Feature Summary

| 字段       | 内容                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| 变更       | 右栏文件区支持原地编辑、保存、文件树写操作、Markdown 可视化、HTML 编辑态和 AI 双写                                    |
| 用户入口   | 工作区文件树、文件管理器标签、聊天文件链接打开的 Code Viewer                                                          |
| 状态所有者 | 编辑器草稿与脏状态归 UI tab；文件内容与 revision 归 workspace-scoped `IFileService`；外部变更归 `IFileWatcherService` |
| 范围外     | Office/PDF/PPTX 编辑、图片/音视频编辑、独立文件浏览器窗口、云端沙箱任务                                               |
| 对标       | WorkBuddy 右侧边栏 / 独立文件浏览器                                                                                   |

## 目标

右栏文件区从“文件树 + 只读预览”升级为“文件树 + 可编辑预览”。用户可以在应用内直接修改文本、代码、Markdown、HTML 等工作区文件，也可以让 Agent 通过现有 Write/Edit 工具修改同一文件；两条写入路径都必须经过 revision 校验和外部变更提示，不能静默覆盖。

本 spec 定义共享的编辑、保存、脏状态、冲突和远程/手机边界。Markdown 可视化编辑和 AI 双写的交互细节分别见 [Markdown WYSIWYG Editor](markdown-wysiwyg-editor.md) 和 [File AI Cowriting](file-ai-cowriting.md)。

## 支持范围

### 可编辑

- 纯文本与代码：`.txt`、`.log`、`.json`、`.jsonc`、`.js`、`.jsx`、`.ts`、`.tsx`、`.css`、`.scss`、`.less`、`.html`、`.htm`、`.svg`、`.xml`、`.yaml`、`.yml`、`.toml`、`.ini`、`.sh`、`.bash`、`.ps1`、`.py`、`.java`、`.go`、`.rs`、`.c`、`.cpp`、`.h`、`.sql`、`.csv` 等文本文件。
- Markdown：`.md`、`.markdown`，支持预览、可视化编辑和源码编辑。
- HTML：`.html`、`.htm`，支持预览和编辑态。
- SVG：`.svg`，支持预览和源码编辑。
- CSV：支持源码编辑；彩虹列开关沿用现有预览行为。

### 只读

- Office：`.xlsx`、`.xlsm`、`.xls`、`.docx`、`.doc`。
- PDF、PPTX。
- 图片、音频、视频。
- 二进制文件、超过编辑上限的文件、只读文件系统上的文件、被其他进程占用的文件。
- 手机远控：远控页当前不渲染文件区；任何渲染文件区的远控客户端本期只读。

Office/PDF/PPTX 的只读边界沿用 [Office 文件预览](office-file-preview.md) 和 [Preview Pane](preview-pane.md)，本期不扩展编辑能力。

## 入口与编辑态

- 文件树单击文件仍打开预览；预览标题栏提供「编辑」按钮进入编辑态。默认预览优先，避免误触修改。
- 聊天文件链接、文件卡片等打开 Code Viewer 的入口复用同一编辑态。
- 编辑态标题栏显示：面包屑、`编辑/预览` 切换、`保存`、`更多`（自动换行、Markdown 视图模式等）。
- 编辑态正文使用 CodeMirror 6；Markdown 可视化模式使用独立编辑器，源码模式切回 CodeMirror。
- 编辑态保留行号、语法高亮、搜索（Ctrl/Cmd+F）、撤销/重做、自动换行开关。
- 切换文件、关闭 tab、关闭其他/全部、折叠面板不销毁未保存草稿；只有用户明确丢弃或保存后才释放。
- 同一文件在多个 tab 打开时，每个 tab 持有独立草稿；保存时以 revision 校验，后保存者收到冲突提示。

## 保存与脏状态

- 所有文本文件统一手动保存：`Ctrl/Cmd+S` 或标题栏「保存」。
- 编辑内容与已保存内容不同即进入脏状态：tab 标题显示未保存点，标题栏显示「未保存」。
- 保存成功：清除脏状态、更新 revision、显示一次「已保存」反馈。
- 保存失败：保留脏状态，显示本地化错误；不把失败写成成功。
- 关闭/切换/关闭其他/关闭全部时，如果存在脏 tab：
  - 提供「保存」「丢弃」「取消」。
  - 「取消」保留当前 tab 和草稿，不执行关闭/切换。
  - 多个脏 tab 时逐个确认，或提供「全部保存/全部丢弃」的批量选择；批量选择必须明确列出受影响文件。
- Markdown 本期也使用手动保存，不采用 WorkBuddy 的自动保存；这是本期明确的产品选择。
- HTML 本期也使用手动保存，不采用 WorkBuddy 的「退出编辑自动保存」；这是本期明确的产品选择。

## 冲突与外部修改

### 保存冲突

- 保存前把当前 tab 的 `expectedRevision` 传给 `IFileService.writeTextFile`。
- Host 比较 `sizeBytes`、`mtimeMs`（可选 `contentHash`）；不匹配时返回 `{ written: false, conflict: true }`，不写盘。
- UI 收到冲突后显示「文件在别处发生了修改」：
  - 「刷新」：重新读取磁盘内容，替换当前草稿；当前未保存修改丢失，必须二次确认。
  - 「另存为」：保留当前草稿，调用现有 `saveFile` 保存副本。
  - 「取消」：保留当前草稿和编辑态，不写盘。
- 不允许静默覆盖，也不允许把冲突当成普通保存失败。

### 外部修改

- 编辑态监听当前文件所在目录（复用 `usePptxFileWatch` 的目录监听模式）。
- 未脏时检测到外部修改：自动重新读取并刷新编辑器，保留滚动位置；显示一次轻量提示。
- 已脏时检测到外部修改：显示「文件已被外部修改」横幅，提供「重新加载」「保留我的修改」。
  - 「重新加载」丢弃当前草稿并读取磁盘版本，必须二次确认。
  - 「保留我的修改」保留草稿；下次保存仍会走 revision 冲突流程。
- Agent 通过 Write/Edit 修改同一文件时走同一条 watcher 路径，不新增 Agent 专用提示。

### 文件占用

- 保存返回 `EACCES`、`EPERM`、`EBUSY` 时，进入只读态并提示「文件已被占用，当前仅可查看」。
- 只读态保留当前内容展示；用户可另存为副本。

## 文件树写操作

文件树右键菜单和文件管理器标题栏「+」菜单提供：

- 新建文件：行内输入名称，创建空文件并打开编辑态。
- 新建文件夹：行内输入名称，创建目录并刷新。
- 重命名：行内输入名称；扩展名固定显示且不可修改；确认后同步磁盘。
- 删除：文件直接确认；目录递归删除必须明确提示影响范围。
- 上传：文件选择器或拖拽文件到文件树；单文件上限 50 MiB；写入后刷新受影响目录。

名称校验：

- 不能为空、不能包含路径分隔符、不能是 `.` 或 `..`。
- Windows 非法字符按平台拒绝；其他平台按文件系统错误返回本地化提示。
- 同一目录已有同名文件/文件夹时提示「已有同名文件，请换一个名称」，输入框保持打开。
- 中文输入法第一次 Enter 只确认候选词，不提交。

写操作完成后：

- 刷新受影响目录；watcher 事件作为兜底。
- 新建文件直接打开编辑态；重命名后已打开的 tab 更新路径和标题；删除后关闭对应 tab。
- 远程工作区走远程 `fileService`；旧 Host 不支持时隐藏/禁用写操作并提示更新。

## Markdown 可视化与 HTML 编辑态

- Markdown 默认预览；「编辑」进入可视化编辑；「源码」切到 CodeMirror。
- 可视化编辑支持标题、列表、任务列表、引用、代码块、表格、链接、图片、粗体/斜体/删除线。
- 保存仍走统一 `writeTextFile`；脏状态、冲突、关闭确认与源码模式一致。
- HTML 默认预览；「编辑」进入编辑态；「退出编辑」回到预览。保存仍走统一手动保存。
- 详细交互见 [Markdown WYSIWYG Editor](markdown-wysiwyg-editor.md)。

## AI 双写

- 编辑器选区提供「AI 编辑」入口；点击后打开文件绑定的侧边对话，携带文件路径、workspace 身份、选区范围和选中文本。
- 指令发送复用现有会话/侧边对话链路，不新增 session/task 状态。
- Agent 通过现有 Write/Edit 工具写回文件；编辑器 watcher 检测变化后按「外部修改」规则提示刷新。
- 手动修改与 AI 修改作用于同一文件；AI 后续修改必须基于最新磁盘版本，不能覆盖用户未保存草稿。
- 详细交互见 [File AI Cowriting](file-ai-cowriting.md)。

## 远程与手机

### 远程 Host

- 写操作通过 workspace-scoped `fileService` 路由到远程 Host；本地不写远程路径。
- UI 在打开编辑态前调用 `getWriteCapabilities()`；缺失或返回不支持时禁用编辑，提示「远端服务版本过低，请更新远端服务」。
- 远程断连时保留草稿和脏状态；保存失败提示重连，不静默丢弃。
- `workspaceIdentity` 与 `remoteSessionId` 贯穿编辑、保存、watcher 和冲突提示；不能只按路径匹配。

### 手机

- 远控页（`apps/share-cloudflare` 的 `/remote`）当前只渲染任务列表、对话和输入框，不渲染文件树、文件预览、编辑器、终端或 Git 面板。
- 远控仅支持只读：任何渲染文件区的远控客户端都隐藏编辑入口，写方法在 Host attachment RPC 层拒绝（`windowHostAttachmentRpcPolicy.ts`）。
- 手机端不新增编辑草稿、冲突提示或写队列。
- 后续开放手机编辑时另立 spec，并复用同一 `IFileService` 写接口和 revision 语义。

## 状态所有者与事件顺序

| 状态/事实     | 所有者                          | 说明                                        |
| ------------- | ------------------------------- | ------------------------------------------- |
| 编辑器草稿    | UI tab（editor store）          | 未保存内容，不持久化                        |
| 脏状态        | UI tab                          | 草稿与已保存 revision 比较                  |
| 文件内容      | workspace-scoped `IFileService` | 唯一权威                                    |
| 文件 revision | `IFileService`                  | `sizeBytes` + `mtimeMs`，可选 `contentHash` |
| 文件树缓存    | `useWorkspaceFileTreeData`      | 写操作后刷新受影响目录                      |
| 外部变更事件  | `IFileWatcherService`           | 监听文件所在目录                            |
| 冲突提示      | UI                              | 保存前 revision 比较 + watcher 事件         |
| 远程能力      | 远程 Host `IFileService`        | `getWriteCapabilities()`                    |
| 手机写权限    | Host attachment RPC policy      | 本期拒绝写方法                              |

```text
用户编辑 → UI editor store（draft + dirty）
        → 保存 → IFileService.writeTextFile(expectedRevision)
        → Host 校验路径 + revision → 原子写 → 返回新 revision
        → UI 清 dirty、更新 revision

外部修改 → FileWatcher 事件 → UI 比较 revision
        → 未脏：自动重载
        → 已脏：提示「重新加载 / 保留我的修改」

Agent Write/Edit → CLI 写文件 → FileWatcher 事件 → UI 同上

关闭/切换 → dirty 检查 → 保存/丢弃/取消 → 关闭/切换
```

## 接口契约

```ts
export interface FileRevision {
  sizeBytes: number;
  mtimeMs?: number;
  contentHash?: string;
}

export interface FileWriteResult {
  path: string;
  revision: FileRevision;
  written: boolean;
  conflict?: boolean;
}

// IFileService 新增
readTextFileFull(params: {
  path: string;
  maxBytes?: number;
}): Promise<FileTextSlice & { revision: FileRevision }>;

writeTextFile(params: {
  path: string;
  content: string;
  expectedRevision?: FileRevision;
  createParents?: boolean;
  lineEndings?: "auto" | "lf" | "crlf";
}): Promise<FileWriteResult>;

createFile(params: { path: string; content?: string }): Promise<{ path: string; revision: FileRevision }>;
createDirectory(params: { path: string }): Promise<{ path: string }>;
renamePath(params: { from: string; to: string }): Promise<{ path: string }>;
deletePath(params: { path: string; recursive?: boolean }): Promise<void>;
writeFileBytes(params: { path: string; data: Uint8Array }): Promise<{ path: string; sizeBytes: number }>;
getWriteCapabilities(): Promise<{
  writeTextFile: boolean;
  createFile: boolean;
  createDirectory: boolean;
  renamePath: boolean;
  deletePath: boolean;
  writeFileBytes: boolean;
}>;
```

实现约束：

- 所有写路径必须校验在工作区内；拒绝 `..`、工作区外绝对路径和符号链接逃逸。
- 写入使用临时文件 + rename 的原子写；保留 POSIX 执行位。
- 同一文件的写入在 Host 内按路径串行；Agent 的 Write/Edit 是独立进程，仍以 revision 校验和 watcher 兜底。
- 保留原文件 CRLF/LF；默认 UTF-8；二进制拒绝编辑。
- 编辑上限 2 MiB（可配置到 5 MiB）；超过上限只读并提示使用外部编辑器。
- 上传单文件上限 50 MiB；超过上限拒绝并提示。

## 错误与边界

| 场景                  | 行为                                           |
| --------------------- | ---------------------------------------------- |
| 路径穿越/符号链接逃逸 | 拒绝写入，返回本地化错误；不泄露工作区外路径   |
| 只读文件系统          | 进入只读态并提示                               |
| 文件被占用            | 进入只读态并提示「文件已被占用，当前仅可查看」 |
| 文件被删除            | 保存时提示文件不存在；提供另存为               |
| 文件超过编辑上限      | 只读并提示使用外部编辑器                       |
| 二进制文件            | 只读                                           |
| 编码无法解码          | 只读并提示                                     |
| 远程断连              | 保留草稿；保存失败提示重连                     |
| 旧远程 Host           | 禁用编辑并提示更新远端服务                     |
| 手机远控              | 只读；写 RPC 被拒绝                            |
| 同名文件/文件夹       | 输入框保持打开并提示换名                       |
| 删除非空目录          | 明确提示递归删除范围，确认后执行               |

## 验收场景

| Case   | 场景                          | 断言                                     |
| ------ | ----------------------------- | ---------------------------------------- |
| WFE-01 | 编辑文本并保存                | 磁盘内容更新；dirty 清除；revision 更新  |
| WFE-02 | 编辑后关闭 tab                | 保存/丢弃/取消；取消保留 tab             |
| WFE-03 | 编辑后切换文件                | 同上；取消不切换                         |
| WFE-04 | 外部修改后保存                | 冲突提示；刷新/另存为/取消；不静默覆盖   |
| WFE-05 | 编辑时外部修改                | watcher 提示；重新加载/保留              |
| WFE-06 | 只读/占用文件                 | 只读并提示                               |
| WFE-07 | 超过大小上限                  | 只读并提示                               |
| WFE-08 | 二进制文件                    | 只读                                     |
| WFE-09 | Markdown 源码/可视化切换      | 内容一致；保存正确                       |
| WFE-10 | 新建文件/文件夹               | 磁盘创建；树刷新                         |
| WFE-11 | 重命名文件/文件夹             | 磁盘重命名；扩展名固定；重复名提示       |
| WFE-12 | 删除文件/文件夹               | 确认后删除；树刷新                       |
| WFE-13 | 上传文件                      | 字节一致；树刷新                         |
| WFE-14 | 远程工作区编辑保存            | 远程 Host 落盘；本地不写                 |
| WFE-15 | 旧远程 Host                   | 编辑禁用并提示更新                       |
| WFE-16 | 手机远控                      | 只读；写 RPC 被拒绝                      |
| WFE-17 | 5 语言 + 深浅主题 + 桌面/手机 | 文案/布局/对比度正确                     |
| WFE-18 | AI 选区编辑                   | 选区进入对话；Agent 写回；编辑器提示刷新 |
| WFE-19 | HTML 编辑态                   | 进入编辑/退出编辑；手动保存正确          |
| WFE-20 | 撤销/重做                     | CodeMirror 历史正确                      |

## 相关文件

- `packages/ui/src/PreviewPane.tsx`：预览/编辑态壳、标题栏、保存与冲突入口。
- `packages/ui/src/previewPaneContent.tsx`：按 source 类型分派预览或编辑器。
- `packages/ui/src/workspace-file-editor/`：CodeMirror 编辑器、editor store、冲突弹窗、语言与主题。
- `packages/ui/src/workspace-file-tree/`：文件树写操作、行内输入、上传。
- `packages/ui/src/lib/workspaceSidePane.ts`：tab 脏状态与关闭/切换语义。
- `packages/ui/src/hooks/useAppPanels.ts`：关闭/切换确认。
- `packages/ui/src/hooks/useWorkspaceFileWatch.ts`：当前文件外部变更监听。
- `packages/services/src/file/file.ts`：`IFileService` 写接口。
- `packages/services/src/file/fileService.ts`：路径校验、原子写、revision、能力查询。
- `packages/services/src/fileWatcher/fileWatcher.ts`：外部变更事件。
- `packages/desktop/src/host/windowHostAttachmentRpcPolicy.ts`：手机写方法收口。
- `docs/ui/preview-pane.md`：预览类型与只读边界。
- `docs/ui/workspace-file-tree.md`：文件树操作与刷新。
- `docs/ui/side-pane-tabs.md`：tab 归属与关闭语义。
- `docs/ui/markdown-wysiwyg-editor.md`：Markdown 可视化编辑。
- `docs/ui/file-ai-cowriting.md`：AI 双写。
