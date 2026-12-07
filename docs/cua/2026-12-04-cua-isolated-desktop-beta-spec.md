# CUA 独立桌面 Beta 规格

- 日期：2026-12-04
- 状态：Implemented (Beta)
- 范围：`packages/raspberrycode-cua`、`packages/shared`、`packages/ui`、`packages/desktop`
- 关联：[零打扰策略规格](./2026-12-04-cua-zero-disturbance-policy-spec.md)

## 1. 目标

在**不要求 SYSTEM 权限**的前提下，提供一个可开关的独立桌面 Beta：

1. 全局设置 `computerUseIsolatedDesktopEnabled`，默认关闭，标注 Beta。
2. 开启后，CUA 使用第二个 Helper 进程，该进程创建并切换到隐藏桌面。
3. 通过 `launch_app` 启动的应用运行在隐藏桌面，用户当前桌面不受影响。
4. 右侧标签页显示隐藏桌面的最新截图，让用户看到 Agent 在做什么。
5. 关闭开关或停止任务时，终止应用、关闭桌面、退出第二 Helper。

预览只在**独立桌面模式**下启用：普通桌面上的 CUA 任务不打开预览标签页。
预览是应用内右侧标签页（`cua-preview`），不是桌面浮窗；任务结束后保留最后一帧并标注「已结束」。

## 2. 非目标

- 不创建 Windows 子会话（需要 SYSTEM 权限）。
- 不把用户桌面上已在运行的应用迁移到隐藏桌面。
- 不实现 PiP；预览只读。
- 不保证 UWP、部分 Chromium/沙箱应用能在隐藏桌面运行。
- 不做连续 60fps 视频流；预览按截图刷新。

## 3. 架构

```text
Desktop main
  ├─ 设置快照 → Host env RASPBERRYCODE_CUA_ISOLATED_DESKTOP=1
  ├─ 预览帧读取 IPC（renderer 轮询临时 PNG）
  └─ CUA turn 状态（已有 reporter）→ renderer 事件

Host / Agent CLI / node-repl-host
  └─ CUA runtime
       ├─ 普通 Helper（用户桌面）
       └─ 隔离 Helper（--isolated-desktop）
            ├─ CreateDesktopW + SetThreadDesktop
            ├─ CreateProcessW(lpDesktop=隐藏桌面)
            ├─ UIA / 截图 / 动作
            └─ 写预览 PNG 到临时文件

Renderer
  └─ 右侧 side pane「独立桌面预览」标签页
       ├─ 订阅 CUA 操作状态（仅 isolatedDesktop=true 自动打开）
       └─ 轮询预览帧并渲染
```

## 4. 关键决策

### 4.1 为什么用第二 Helper

UIA 按桌面隔离。主 Helper 在用户桌面，看不到隐藏桌面的窗口。
第二 Helper 在启动时 `SetThreadDesktop`，之后所有 UIA/窗口调用都在隐藏桌面。

### 4.2 为什么用文件做预览通道

runtime 在 Host/Agent CLI 进程，预览在 Desktop renderer。
新增 host→main→renderer 帧消息需要跨 node-repl-host → agent CLI → host → main → renderer 五层转发。
Beta 用临时 PNG 文件作为旁路：runtime 写、main 读、renderer 轮询，链路短、失败不影响主流程。

### 4.3 预览刷新时机

- `get_app_state(include_screenshot=true)` 后写一帧；
- 写操作完成后最多每 500ms 写一帧；
- 文件路径固定为 `%TEMP%/raspberrycode-cua-preview.png`，同一时间只支持一个隔离桌面；
- renderer 每 500ms 轮询一次，main 按 mtime 去重，未变化时返回 `null`。

### 4.4 预览标签页生命周期

- 操作状态事件携带 `isolatedDesktop`；只有 `active && isolatedDesktop` 且属于当前 workspace 时自动打开（不按 session 过滤，避免首发时 session 晚于事件就绪）。
- 标签页 id 固定为 `cua-preview`，同一 workspace 只保留一个。
- 任务结束后不自动关闭，保留最后一帧并显示「已结束」；用户可手动关闭。
- 应用启动时删除旧预览文件，避免展示上一次运行的残留画面。

## 5. 设置

| 设置 | 默认 | 说明 |
|---|---|---|
| `computerUseIsolatedDesktopEnabled` | `false` | 独立桌面 Beta 总开关；仅 Windows 桌面设置页显示 |

环境变量：`RASPBERRYCODE_CUA_ISOLATED_DESKTOP=1`。

## 6. 限制与失败语义

- 隐藏桌面创建失败：Helper 写 `isolated_desktop_failed` 事件后退出，runtime 返回
  `helper_unavailable` 并带具体原因；不静默回退到用户桌面。
- 应用启动失败：返回 `launch_failed`，保留桌面供重试。
- 预览文件不存在：预览标签页显示「等待画面」，不报错。
- 停止任务：终止应用、关闭桌面、退出隔离 Helper；预览标签页保留最后一帧。
- 只支持 `launch_app` 新启动的 exe 路径或 PATH 中的可执行文件名；显示名/AUMID 明确拒绝。
- 同一时间只支持一个隔离桌面（预览文件路径固定）。

## 7. 验收

1. 开关关闭时行为与现在完全一致。
2. 开关开启后，`launch_app` 启动的应用不出现在用户桌面。
3. `get_app_state` 能观察到该应用，截图可用。
4. 隔离桌面任务开始时，右侧自动打开「独立桌面预览」标签页并显示画面。
5. 普通桌面 CUA 任务不打开预览标签页。
6. 停止任务后，应用与隔离 Helper 退出，预览标签页保留最后一帧并标注「已结束」。
