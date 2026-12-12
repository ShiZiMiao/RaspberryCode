# Workspace File Editor 手机真机人工验收

> 自动化覆盖：Chromium 触屏视口（`packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs`）
> 已覆盖只读提示与不挂载编辑器；本文补充真机触控、输入法和软键盘场景。
> 写 RPC 拒绝由 `pnpm test:mobile-file-write-rpc-policy` 覆盖。

## 1. 验收目标

- 手机远控打开文件区时只读：不显示编辑入口，不挂载 CodeMirror / Markdown 可视化编辑器。
- 只读提示文案正确，深浅主题下可读。
- 手机仍可查看文件内容、使用终端和 Git 等已放行能力。
- 手机调用文件写 RPC 被拒绝，不写盘。

## 2. 准备

1. 桌面端打开工作区，头部菜单 →「远程控制」，选择 1 小时有效期并复制链接。
2. 手机与桌面在同一网络，用 Safari（iOS）或 Chrome（Android）打开链接。
3. 在桌面工作区准备一个文本文件（如 `note.txt`）和一个 Markdown 文件（如 `note.md`）。

## 3. MFE-01：文件区只读

1. 手机打开右侧文件树，点击 `note.txt`。
2. 观察预览区与头部操作区。

预期：

- 预览正常显示文件内容。
- 头部没有「编辑」按钮；没有 CodeMirror 光标或软键盘弹出。
- 若通过其他入口进入编辑态，显示「手机端当前仅支持查看文件。」。
- 切换深色/浅色主题后提示仍可读。

## 4. MFE-02：Markdown 只读

1. 手机点击 `note.md`。
2. 观察是否出现「可视化 / 源码」模式条。

预期：

- 不出现 Markdown 编辑模式条，也不挂载 Lexical 编辑器。
- 预览渲染正常，滚动流畅。

## 5. MFE-03：写 RPC 拒绝（可选）

在手机浏览器开发者工具或已配对调试环境中调用文件写方法（`writeTextFile` / `createFile` / `renamePath` / `deletePath` / `writeFileBytes`）。

预期：

- 调用返回 `File editing is only available from Desktop`。
- 桌面磁盘文件内容不变。
- `getWriteCapabilities` 返回全部 `false`。

## 6. MFE-04：已放行能力回归

1. 手机打开终端，执行 `pwd`。
2. 手机打开 Git 面板，查看变更列表。

预期：

- 终端和 Git 正常可用，不因文件写拒绝而超时或报错。

## 7. 记录

| 项 | 记录 |
| --- | --- |
| 设备与系统 | 例如 iPhone 16 / iOS 19、Pixel 9 / Android 16 |
| 浏览器 | Safari / Chrome 版本 |
| 主题 | light / dark |
| 结果 | 每个用例 PASS / FAIL，FAIL 附截图与复现步骤 |
| 证据 | 截图或录屏路径 |

真机未执行时，WFE-16 只声明 Chromium 触屏视口覆盖，不写成真机通过。
