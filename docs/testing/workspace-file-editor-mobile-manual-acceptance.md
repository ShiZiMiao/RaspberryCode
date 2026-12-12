# Workspace File Editor 手机远控人工验收

> 自动化覆盖：Chromium 触屏视口（`packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs`）
> 覆盖的是「手机视口下文件区只读」这一 UI 状态；真实远控页没有文件区，见第 2 节。
> 写 RPC 拒绝由 `pnpm test:mobile-file-write-rpc-policy` 覆盖。
>
> 决策（2026-12-12）：真机项接受 Chromium 触屏视口模拟，不再要求物理设备执行。
> 本清单保留为后续接入真机 harness 时的执行脚本，当前不作为收尾阻塞项。

## 1. 验收目标

- 手机远控页不提供文件编辑入口，也不挂载 CodeMirror / Markdown 可视化编辑器。
- 手机调用文件写 RPC 被拒绝，不写盘。
- 手机仍可查看任务、继续对话、上传图片或文件。

## 2. 当前远控页的实际能力

`apps/share-cloudflare` 的 `/remote` 页面只渲染三块：

- 左侧任务列表（`#sessions`）；
- 对话消息区（`#messages`）；
- 输入框与附件按钮（`#composer`、`#attach`）。

页面没有文件树、文件预览、编辑器、终端或 Git 面板。因此「手机打开右侧文件树 → 点击文件 → 只读提示」这条路径在真实远控页上不存在，只能在浏览器验收 fixture 中验证组件行为。

## 3. 准备

1. 桌面端打开工作区，头部菜单 →「远程控制」，选择 1 小时有效期并复制链接。
2. 手机与桌面在同一网络，用 Safari（iOS）或 Chrome（Android）打开链接。
3. 确认页面顶部显示设备名与「已连接」。

## 4. MFE-01：远控页无文件编辑入口

1. 手机打开任意任务。
2. 检查页面结构。

预期：

- 只有任务列表、对话和输入框；没有文件树、文件预览或「编辑」按钮。
- 不出现 CodeMirror 光标或 Markdown 模式条。

## 5. MFE-02：写 RPC 拒绝（可选）

在手机浏览器开发者工具或已配对调试环境中调用文件写方法（`writeTextFile` / `createFile` / `renamePath` / `deletePath` / `writeFileBytes`）。

预期：

- 调用返回 `File editing is only available from Desktop`。
- 桌面磁盘文件内容不变。
- `getWriteCapabilities` 返回全部 `false`。

## 6. MFE-03：已放行能力回归

1. 手机在输入框发送一条消息，确认对话正常继续。
2. 点击「＋」上传一张图片或一个文件，确认附件出现在输入框上方。

预期：

- 对话与附件上传正常，不因文件写拒绝而超时或报错。

## 7. MFE-04：真机触控与输入法（已接受 Chromium 模拟）

已接受用 Chromium 触屏视口模拟替代物理设备，本节不再要求真机执行。保留步骤供后续接入真机 harness 时使用：

1. 在输入框用系统输入法输入中文，确认候选词上屏正常、不丢字。
2. 上下滚动任务列表与对话，确认触控滚动流畅。
3. 切换深色/浅色主题后确认文字可读。

预期：

- 输入法组合输入不丢字、不误发送。
- 滚动与主题切换正常。

## 8. 记录

| 项 | 记录 |
| --- | --- |
| 设备与系统 | 例如 iPhone 16 / iOS 19、Pixel 9 / Android 16 |
| 浏览器 | Safari / Chrome 版本 |
| 主题 | light / dark |
| 结果 | 每个用例 PASS / FAIL，FAIL 附截图与复现步骤 |
| 证据 | 截图或录屏路径 |

当前口径：WFE-16 以 Chromium 触屏视口覆盖为准，不声明真机通过；真机执行结果如后续补充，回填到上表。
