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
| WFE-14 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-remote.test.ts`（真实 SSH 远程 Host） | 远程 workspace              | 编辑并保存                  | 远程 Host 落盘；本地工作区不产生同名副本（2026-12-12 实跑通过） |
| WFE-15 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-remote-old-host.test.ts`（真实 SSH 远程 Host + 合成旧 Host 构建） | 旧远程 Host（缺 `getWriteCapabilities`） | 打开编辑 | 编辑器只读并提示「远端服务版本过低，请更新远端服务后再编辑」；不挂载 CodeMirror（2026-12-12 实跑通过） |
| WFE-16 | covered | `packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs` | 手机视口（Chromium 触屏）   | 打开文件区                  | 只读提示；不挂载编辑器；写 RPC 拒绝见 WFE-S3。真机项已接受 Chromium 模拟，真实远控页无文件区，见下方说明 |
| WFE-17 | covered | `packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs`    | 桌面/手机、深浅主题、5 语言 | 渲染                        | 只读提示、冲突弹窗、外部修改横幅、Markdown 模式条文案与布局正确 |
| WFE-18 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-ai-edit.test.ts`       | 编辑器选区                  | AI 编辑 + 外部写回          | 选区后出现入口；提交后对话输入区收到文件选区上下文；未修改时外部写回自动刷新 |
| WFE-19 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-html.test.ts`     | HTML 文件                   | 进入/退出编辑 + 保存        | 手动保存正确；返回预览后编辑器卸载      |
| WFE-20 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-editor-undo-redo.test.ts` | 编辑器                      | 撤销/重做                   | CodeMirror 历史正确（Windows 重做为 Ctrl+Y） |
| WFE-21 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-find.test.ts` | 代码文件预览                | Cmd/Ctrl+F + 输入查询       | 查找条打开；大小写不敏感与单行多命中计数；跨 token 命中 Range；正则元字符字面量匹配；无命中 0/0；滚动定位；Enter/Shift+Enter 环绕；标题栏入口与重新聚焦；切换文件重置；Escape 关闭并清除高亮 |
| WFE-22 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-find.test.ts` | 代码文件编辑态              | Cmd/Ctrl+F                  | CodeMirror 搜索面板打开；Escape 关闭 |
| WFE-23 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-find.test.ts` | 文件区外（关闭文件 tab）    | Cmd/Ctrl+F                  | 回退打开任务内查找，不误开文件查找 |
| WFE-24 | covered | `packages/desktop/test/e2e/workspace/files/workspace-file-find.test.ts` | Markdown 渲染预览           | 打开 .md + Cmd/Ctrl+F       | 不显示查找入口；不打开文件查找条或任务内查找 |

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

远程 E2E（WFE-14 / WFE-15）已落成自动化 spec，本地用真实 SSH 远程 Host 执行：

```bash
# Windows 上必须限定 linux scope，全平台入口需要 cmake 与 VS 2022
$env:RASPBERRYCODE_E2E_REMOTE_RELEASE_SCOPE="linux"
pnpm --filter @raspberrycode/desktop exec wdio run wdio.conf.ts \
  --spec './test/e2e/workspace/files/workspace-file-editor-remote.test.ts'
pnpm --filter @raspberrycode/desktop exec wdio run wdio.conf.ts \
  --spec './test/e2e/workspace/files/workspace-file-editor-remote-old-host.test.ts'
```

凭据从仓库根 `.env.e2e.local` 读取（`RASPBERRYCODE_E2E_SSH_HOST` / `_USERNAME` / `_PASSWORD`，可选 `_PORT`、`_WORKSPACE_PATHS`）。wdio `onPrepare` 会在调度到 SSH spec 时自动 stage remote release。

spec 每次用带时间戳的唯一远端目录，避免远端 Source 保留历史项目后给同名项目追加重名后缀、导致按目录名定位项目行失败。

WFE-15（旧远程 Host）已由 `workspace-file-editor-remote-old-host.test.ts` 自动化覆盖：spec 用 `prepareMissingWriteCapabilitiesArchive` 从本轮 release 解包，删除编译产物里的 `getWriteCapabilities` 后重打包，版本号追加 prerelease 段（`0.3.2-rc.1.1`）——semver 仍满足最低兼容要求，连接层只提示可选更新、不阻塞 workspace，同时避开开发态「同版本不同 SHA 必须刷新」的 fail closed 门禁。用例结束后用原 archive 降级恢复远端并清掉降级标记。低于最低兼容版本的远端仍会在连接层 fail closed（workspace 不打开），该路径保留在人工复核记录中。

私有 `harness/remote` 队列（开源树缺失，`check:e2e-remote-targets` 会跳过）只用于队列清单一致性校验，不是运行该 spec 的前置条件。

WFE-16 的 UI 只读由 Chromium 触屏 viewport 浏览器验收覆盖，写 RPC 拒绝由 `pnpm test:mobile-file-write-rpc-policy` 覆盖。真机触控/输入法已接受 Chromium 模拟，不再要求物理设备执行；[人工验收清单](workspace-file-editor-mobile-manual-acceptance.md)保留为后续接入真机 harness 时的执行脚本。真实远控页只有任务列表、对话和输入框，没有文件区。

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
| 远程 Host 编辑自动化（WFE-14） | `workspace-file-editor-remote.test.ts` 用 `.env.e2e.local` 的 `root@127.0.0.1:22` 连接，打开远端文件编辑并保存 | 1 passing（17.5s）；远端文件写入 `remote edit`；本地工作区无同名副本 |
| 旧远程 Host（WFE-15） | 未更新远端服务时连接 `lecoo@localhost:22` | 项目显示「需要更新」，连接在「安装 RaspberryCode Server」阶段失败并提示「资源下载失败」，workspace 不打开，编辑器不可达（fail closed） |
| 旧远程 Host 自动化（WFE-15） | `workspace-file-editor-remote-old-host.test.ts` 用 `.env.e2e.local` 的 `root@127.0.0.1:22` 安装合成旧 Host（`0.3.2-rc.1.1`，缺 `getWriteCapabilities`），打开远端文件点编辑 | 1 passing（76.6s）；编辑器显示「远端服务版本过低，请更新远端服务后再编辑。」，未挂载 CodeMirror；用例结束后远端恢复 `0.3.2-rc.1` 原 archive |
| 手机远控页（WFE-16） | 桌面生成远控链接，Chrome 打开 `http://127.0.0.1:8787/remote#token=…` | 页面只有任务列表、对话和输入框；没有文件树、文件预览、编辑器、终端或 Git 面板 |

## 未覆盖与风险

- Markdown WYSIWYG 的 IME 与代码块保真已按上表人工复核；表格往返和工具栏加粗由 E2E 覆盖。
- AI 双写的选区边界已按上表人工复核；未修改时的外部写回自动刷新由 E2E 覆盖，脏状态写回走 WFE-05 横幅。
- 冲突弹窗的「另存为」已人工点过真实系统文件框；浏览器验收仍保留 mock 平台 `saveFile` 的草稿传递断言。
- 占用只读态（WFE-06）依赖 Windows 只读属性模拟，POSIX 下 rename 由目录权限决定，用例自动 skip。
- 远程编辑（WFE-14）已由 `workspace-file-editor-remote.test.ts` 自动化覆盖，本地用 `.env.e2e.local` 的真实 SSH 远程 Host 跑通。私有 `harness/remote` 队列只影响 `check:e2e-remote-targets` 的清单一致性校验，不是运行该 spec 的前置条件。
- 旧远程 Host（WFE-15）分两层：低于最低兼容版本时连接层 fail closed，workspace 不打开、编辑器不可达（人工复核记录）；版本兼容但缺少 `getWriteCapabilities` 时由 `workspace-file-editor-remote-old-host.test.ts` 覆盖编辑器只读提示。合成旧 Host 的版本号必须用 prerelease 段而不是 build metadata，因为 probe 的 `readUniqueVersion` 不接受 `+xxx`。
- 手机远控页（`apps/share-cloudflare` 的 `/remote`）当前只有任务列表、对话和输入框，没有文件区、终端或 Git 面板；WFE-16 的「手机视口文件区只读」只在浏览器验收 fixture 中成立，真实远控页没有该入口。真机触控/输入法已接受 Chromium 模拟，不再作为未覆盖项。写 RPC 拒绝（WFE-S3）仍在 RPC 层生效，供未来渲染文件 UI 的客户端复用。
- 浏览器验收使用内存文件端口，不覆盖真实 Host 写盘；真实写盘由 WFE-01..13 的桌面 E2E 和 WFE-14 的远程 E2E 覆盖。
- 大文件/编码/CRLF 的边界需要真实文件 fixture；不在本轮用 mock 代替。
- E2E 没有 agent runtime，后台任务刷新会周期性收起右侧面板并卸载编辑器内容；需要持续操作编辑器的用例通过 `ensureSidePaneExpanded` 重新展开，撤销/重做与加粗用例带重试。
