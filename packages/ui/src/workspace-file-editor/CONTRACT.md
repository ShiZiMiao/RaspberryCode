# workspace-file-editor

右栏文件编辑器的 UI 模块。它把 CodeMirror 编辑器、草稿/脏状态、保存和冲突提示收敛在一个模块里，供 `PreviewPane` 按 tab 挂载。

不变量：

- 草稿和脏状态属于 UI tab，不持久化；文件内容与 revision 属于 workspace-scoped `IFileService`。
- 保存必须携带 `expectedRevision`；冲突时不写盘，由 UI 提示刷新/另存为/取消。
- Office/PDF/PPTX、二进制、超过编辑上限、手机远控和旧远程 Host 一律只读，并给出明确原因。
- 模块不拥有 session/task、文件树缓存或外部变更事件；这些分别由现有会话、`useWorkspaceFileTreeData` 和 `IFileWatcherService` 负责。
- 模块不直接调用 `fs` 或 `window.raspberrycode`；文件读写通过注入的 `IFileService`。

与其它模块的交集：

- `PreviewPane` 负责挂载编辑器、标题栏和保存/冲突入口。
- `useAppPanels` / `workspaceSidePane` 负责 tab 脏标记、关闭/切换确认。
- `IFileWatcherService` 负责外部修改事件；编辑器只消费事件并提示。
