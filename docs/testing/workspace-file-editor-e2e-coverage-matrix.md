# Workspace File Editor E2E Coverage Matrix

## 范围

本矩阵覆盖右栏文件区的编辑、保存、脏状态、冲突、文件树写操作、Markdown 可视化、HTML 编辑态、AI 双写、远程 Host 和手机只读边界。产品语义见 [Workspace File Editor](../ui/workspace-file-editor.md) 和 [Workspace File Tree](../ui/workspace-file-tree.md)。

App 业务单测已退役；本矩阵只登记 E2E、浏览器验收和必要的安全边界定向测试。未执行的 case 标为 `planned` 或 `missing`，不把计划写成已覆盖。

## Case Index

| ID     | 状态    | Spec / harness                                                                     | Setup                       | Action                      | Assertion                               |
| ------ | ------- | ---------------------------------------------------------------------------------- | --------------------------- | --------------------------- | --------------------------------------- |
| WFE-01 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-save.test.ts`     | 本地 workspace 文本文件     | 编辑并 Ctrl/Cmd+S           | 磁盘内容更新；dirty 清除；revision 更新 |
| WFE-02 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-close.test.ts`    | 脏 tab                      | 关闭 tab                    | 保存/丢弃/取消；取消保留 tab            |
| WFE-03 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-close.test.ts`    | 脏 tab                      | 切换文件                    | 保存/丢弃/取消；取消不切换              |
| WFE-04 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-conflict.test.ts` + 浏览器验收 | 脏 tab + 外部修改           | 保存                        | 冲突提示；刷新/取消；另存为把草稿交给平台保存（浏览器验收 mock 文件框） |
| WFE-05 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-conflict.test.ts` | 脏 tab                      | 外部修改                    | 横幅；重新加载/保留                     |
| WFE-06 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-readonly.test.ts` | 只读/占用文件               | 打开编辑 + 保存             | 保存失败后进入占用只读态（仅 Windows 可模拟） |
| WFE-07 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-readonly.test.ts` | 超过编辑上限                | 打开编辑                    | 只读并提示                              |
| WFE-08 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-readonly.test.ts` | 二进制文件                  | 打开编辑                    | 只读                                    |
| WFE-09 | covered | `packages/desktop/test/e2e/workspace/files/workspace-markdown-wysiwyg.test.ts`     | Markdown 文件               | 可视化编辑 + 保存           | 可视化编辑器接收输入；保存后磁盘内容正确；含图片文档回退源码模式；GFM 表格往返；工具栏加粗保存为 `**text**` |
| WFE-10 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-tree-operations.test.ts` | 文件树                      | 新建文件/文件夹             | 磁盘创建；树刷新；新建文件进入编辑态    |
| WFE-11 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-tree-operations.test.ts` | 文件树                      | 重命名                      | 磁盘重命名；扩展名固定                  |
| WFE-12 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-tree-operations.test.ts` | 文件树                      | 删除                        | 确认后删除；树刷新                      |
| WFE-13 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-tree-operations.test.ts` | 文件树                      | 上传（系统选择框 + 拖拽）   | 字节一致；树刷新；重复名保留输入框并提示 |
| WFE-14 | covered | 人工复核（真实 SSH 远程 Host，见下方记录）                                          | 远程 workspace              | 编辑并保存                  | 远程 Host 落盘；本地不写（2026-12-12 实跑通过） |
| WFE-15 | partial | 人工复核（连接层 fail closed）+ 浏览器验收（编辑器层）                              | 旧远程 Host                 | 打开编辑                    | 旧 Host 显示「需要更新」且连接失败，workspace 不打开；编辑器层只读由 WFE-S4 fixture 覆盖 |
| WFE-16 | fixture-only | `packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs` | 手机视口（Chromium 触屏）   | 打开文件区                  | 只读提示；不挂载编辑器；写 RPC 拒绝见 WFE-S3。真实远控页无文件区，见下方说明 |
| WFE-17 | covered | `packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs`    | 桌面/手机、深浅主题、5 语言 | 渲染                        | 只读提示、冲突弹窗、外部修改横幅、Markdown 模式条文案与布局正确 |
| WFE-18 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-ai-edit.test.ts`       | 编辑器选区                  | AI 编辑 + 外部写回          | 选区后出现入口；提交后对话输入区收到文件选区上下文；未修改时外部写回自动刷新 |
| WFE-19 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-html.test.ts`     | HTML 文件                   | 进入/退出编辑 + 保存        | 手动保存正确；返回预览后编辑器卸载      |
| WFE-20 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-undo-redo.test.ts` | 编辑器                      | 撤销/重做                   | CodeMirror 历史正确（Windows 重做为 Ctrl+Y） |

## 安全边界定向测试

| ID     | 状态    | 目标                                    | 断言                                       |
| ------ | ------- | --------------------------------------- | ------------------------------------------ |
| WFE-S1 | covered | 路径穿越 `../`、工作区外绝对路径        | 写接口拒绝；不写盘；错误不泄露工作区外路径（`scripts/test/workspace-file-write-security.test.ts`） |
| WFE-S2 | covered | 符号链接逃逸                            | 写接口拒绝；真实目标未被改写（同上；文件符号链接在无权限环境自动 skip） |
| WFE-S3 | covered | 手机 `web-remote-replayable` 调用写方法 | RPC 拒绝全部写方法；不触达真实服务；`getWriteCapabilities` 全 false；读取与桌面写不受影响（`scripts/test/mobile-file-write-rpc-policy.test.ts`） |
| WFE-S4 | covered | 旧远程 Host 缺少 `getWriteCapabilities` | UI 禁用编辑；不回退本地文件服务（浏览器验收 fixture 断言 `readTextFileFull` 未被调用） |

安全边界测试按现有 MR CI 定向 job 方式登记，不新增 App 业务单测；本地入口为 `pnpm test:workspace-file-write-security`。

## 运行命令

本地 E2E（示例）：

```bash
pnpm --filter @raspberrycode/desktop exec wdio run wdio.conf.ts --spec './test/e2e/workspace/files/workspace-file-editor-save.test.ts'
```

安全边界定向测试：

```bash
pnpm test:workspace-file-write-security
pnpm test:mobile-file-write-rpc-policy
```

浏览器验收：

```bash
node --test packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs
```

远程 E2E（WFE-14/15）按现有 remote queue / Docker 准入流程执行，需要：

- 私有 `harness/remote` 队列（开源树缺失，`check:e2e-remote-targets` 会跳过）；
- `RASPBERRYCODE_E2E_SSH_HOST` / `RASPBERRYCODE_E2E_SSH_USERNAME` / `RASPBERRYCODE_E2E_SSH_PASSWORD`（可选 `RASPBERRYCODE_E2E_SSH_PORT`）；
- `RASPBERRYCODE_E2E_REMOTE_RELEASE_DIR` 指向已 stage 的 remote release（wdio `onPrepare` 会在调度到 SSH spec 时自动准备）。

环境就绪后的执行顺序：

1. 在私有队列新增 `packages/desktop/test/e2e/workspace/files/workspace-file-editor-remote.test.ts`，覆盖 WFE-14（远程编辑保存、本地不写）和 WFE-15（旧 Host 只读提示）。
2. 运行 `node harness/remote/sync-target-specs.mjs` 同步 `packages/desktop/scripts/e2e-remote-target-specs.json`。
3. 按队列执行该 spec，例如：

```bash
pnpm --filter @raspberrycode/desktop exec wdio run wdio.conf.ts \
  --spec './test/e2e/workspace/files/workspace-file-editor-remote.test.ts'
```

4. 把结果回填到本矩阵；未执行前保持 `blocked`，不写成通过。

没有私有队列时，可用真实 SSH 远程 Host 手工复核（2026-12-12 已按此路径跑通 WFE-14）：

1. `pnpm prepare:remote-assets:linux` 把 linux remote release stage 到 `packages/desktop/mock-cdn/releases/<version>`（Windows 上不能跑全平台入口，`build-windows-runtime-host.mjs` 需要 cmake 与 VS 2022）。
2. 重启 Desktop，让 `resolveAvailableDevelopmentMockCdnDir()` 重新解析 mock-cdn。
3. 侧栏远程项目「更多 → 连接」，把远端服务更新到当前版本；连接成功后选择远端目录并信任。
4. 在远端文件树打开文件 → 编辑 → 保存，用 `wsl -d Ubuntu -- cat <path>` 或 `ssh <host> cat <path>` 确认远端落盘、本机无副本。

手机真机 harness 仍缺；WFE-16 的 UI 只读由 Chromium 触屏 viewport 浏览器验收覆盖，写 RPC 拒绝由 `pnpm test:mobile-file-write-rpc-policy` 覆盖。真实远控页只有任务列表、对话和输入框，没有文件区，触控/输入法按[人工验收清单](workspace-file-editor-mobile-manual-acceptance.md)执行。

## 覆盖决策

| Decision                    | Status   | Reason                                                   |
| --------------------------- | -------- | -------------------------------------------------------- |
| 本地桌面编辑/保存/冲突      | accepted | 核心链路，必须进默认 E2E                                 |
| 文件树新建/重命名/删除/上传 | accepted | 用户明确要求，必须进默认 E2E                             |
| Markdown 可视化/源码切换    | accepted | WorkBuddy 对标核心能力                                   |
| HTML 编辑态                 | accepted | WorkBuddy 对标核心能力                                   |
| AI 双写                     | accepted | WorkBuddy 对标核心能力；需要 case-local provider fixture |
| 远程 Host 编辑              | accepted | 用户明确要求首期支持                                     |
| 手机编辑                    | pruned   | 本期只读；只验证写 RPC 被拒绝                            |
| Office/PDF/PPTX 编辑        | pruned   | 现有 spec 明确只读                                       |
| 图片/音视频编辑             | pruned   | 与文件编辑无关                                           |
| 拖拽移动/复制/批量操作      | pruned   | 本期范围外                                               |
| 独立文件浏览器窗口          | pruned   | 右栏已覆盖                                               |

## 人工复核记录

2026-12-12 在 Windows 11 上用 `pnpm dev:desktop` 启动真实 Desktop，对临时 workspace 逐项操作，结果如下：

| 项 | 操作 | 结果 |
| --- | --- | --- |
| 冲突「另存为」真实系统文件框 | 脏 tab + 外部改写 → 保存 → 冲突弹窗 → 另存为 | 弹出 Windows「另存为」对话框，文件名预填 `conflict.txt`；另存为 `conflict-copy.txt` 后磁盘内容为草稿 `original content draft`，原文件仍是外部内容 `external change`，未覆盖 |
| Markdown 代码块保真 | 可视化模式改段落 → 保存 | 磁盘保留 ` ```ts ` 围栏与语言标识、代码内容不变；表格分隔行被规范化为 `\| --- \| --- \|`，内容未丢 |
| Markdown 中文输入法 | 可视化模式用微软拼音输入 `nihao` → 空格上屏 → 再输入 `shijie` → Enter | 组合串 `ni'hao` 正常显示，上屏为「你好」；第一次 Enter 只确认候选词，不插入换行；保存后磁盘为 UTF-8 中文 |
| AI 双写选区边界 | 选中第 2–3 行 → AI 编辑 → Ctrl+Enter；再选中第 1 行重复 | 对话输入区附件分别显示 `note.txt L2-L3` 与 `note.txt L1`，路径与指令正确；两个不同选区各自成条，未合并 |
| 远程 Host 编辑（WFE-14） | 通过 SSH 连接 WSL Ubuntu 26.04（`lecoo@localhost:22`），把远端服务更新到 `0.3.2-rc.1`，打开 `/home/lecoo/rc-remote-review/remote-note.txt` 编辑并保存 | 远端文件变为 `remote line two edited remotely`（48 字节，mtime 15:32:46）；本机不存在同名副本 |
| 旧远程 Host（WFE-15） | 未更新远端服务时连接 `lecoo@localhost:22` | 项目显示「需要更新」，连接在「安装 RaspberryCode Server」阶段失败并提示「资源下载失败」，workspace 不打开，编辑器不可达（fail closed） |
| 手机远控页（WFE-16） | 桌面生成远控链接，Chrome 打开 `http://127.0.0.1:8787/remote#token=…` | 页面只有任务列表、对话和输入框；没有文件树、文件预览、编辑器、终端或 Git 面板 |

## 未覆盖与风险

- Markdown WYSIWYG 的 IME 与代码块保真已按上表人工复核；表格往返和工具栏加粗由 E2E 覆盖。
- AI 双写的选区边界已按上表人工复核；未修改时的外部写回自动刷新由 E2E 覆盖，脏状态写回走 WFE-05 横幅。
- 冲突弹窗的「另存为」已人工点过真实系统文件框；浏览器验收仍保留 mock 平台 `saveFile` 的草稿传递断言。
- 占用只读态（WFE-06）依赖 Windows 只读属性模拟，POSIX 下 rename 由目录权限决定，用例自动 skip。
- 远程编辑（WFE-14）已用真实 SSH 远程 Host 人工跑通；自动化 remote queue 仍依赖私有 `harness/remote`、SSH 凭据和 staged remote release，当前检出缺失，未写成自动化通过。本机 Docker 29.9.1 与 WSL Ubuntu 已运行，但 `harness/remote/run-local-docker.mjs` 同样不在开源树内。
- 旧远程 Host（WFE-15）在连接层 fail closed：版本不满足时 workspace 不打开，编辑器不可达；「编辑器禁用并提示更新」这一层只有浏览器验收 fixture（WFE-S4）覆盖，真实旧 Host 上未复现该中间态，因为应用会先自动更新远端服务。
- 手机远控页（`apps/share-cloudflare` 的 `/remote`）当前只有任务列表、对话和输入框，没有文件区、终端或 Git 面板；WFE-16 的「手机视口文件区只读」只在浏览器验收 fixture 中成立，真实远控页没有该入口。写 RPC 拒绝（WFE-S3）仍在 RPC 层生效，供未来渲染文件 UI 的客户端复用。
- 浏览器验收使用内存文件端口，不覆盖真实 Host 写盘；真实写盘由 WFE-01..13 的桌面 E2E 和 WFE-14 的人工复核覆盖。
- 大文件/编码/CRLF 的边界需要真实文件 fixture；不在本轮用 mock 代替。
- E2E 没有 agent runtime，后台任务刷新会周期性收起右侧面板并卸载编辑器内容；需要持续操作编辑器的用例通过 `ensureSidePaneExpanded` 重新展开，撤销/重做与加粗用例带重试。
