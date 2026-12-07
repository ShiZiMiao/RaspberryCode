# CUA 零打扰策略与 Qt 分层方案实施计划

- 日期：2026-12-04
- 状态：P0–P4 已完成（P4-5 独立桌面 Beta 已实现；不采用上游 PiP）
- 对应规格：[2026-12-04-cua-zero-disturbance-policy-spec.md](./2026-12-04-cua-zero-disturbance-policy-spec.md)

## 1. 实施原则

1. 先 spec 后代码；行为变化先更新规格。
2. 不重写 helper 协议；先收口策略，再做能力探测。
3. 每个阶段独立可回滚。
4. 未授权路径必须有测试证明 Win32 调用计数为 0。
5. 所有动作经过统一 `assertActionAllowed`，禁止 handler 自行判断。

## 2. 阶段总览

| 阶段 | 主题 | 依赖 | 主要产出 |
|---|---|---|---|
| P0 | 策略收口 | 无 | 设置字段、`policy.ts`、默认 quiet、统一守卫、收据/错误码 |
| P1 | 窗口状态与守卫 | P0 | 窗口状态探测、物理注入/恢复/启动/离屏守卫 |
| P2 | Qt 能力探测与分层派发 | P0/P1 | `app-capability.ts`、`post-message-verifier.ts`、Qt 分流 |
| P3 | UX | P0/P1/P2 | 按任务授权、用户活跃暂停、操作回执、循环上限/停止 |
| P4 | 可选增强 | P3 | 宿主分类矩阵、delivery attempts、表面/菜单、复合截图、独立桌面、控制器租约 |

## 3. P0：策略收口

### 任务

| # | 任务 | 文件 | 验收 |
|---|---|---|---|
| P0-1 | 新增 `computerUseAllowWindowActivation`，默认 false | `packages/shared/src/validationAppSettings.ts`、`protocol.ts` | schema/patch 测试 |
| P0-2 | 新增 `RASPBERRYCODE_CUA_ALLOW_WINDOW_ACTIVATION` | `packages/shared/src/runtimeEnv.ts` | 常量与解析测试 |
| P0-3 | 设置页新增“允许激活后台窗口”开关 | `packages/ui/src/settings/ComputerUseSection.tsx` | 可持久化、文案说明前台不受影响 |
| P0-4 | desktop main 快照 + host 环境注入 | `packages/desktop/src/main/index.ts`、`desktopHostProcess.ts` | 新 Host 拿到新值 |
| P0-5 | 新增 `policy.ts` | `packages/raspberrycode-cua/src/runtime/policy.ts` | 策略矩阵单测 |
| P0-6 | 默认预算改 `quiet` | `packages/raspberrycode-cua/src/runtime/index.ts` | 默认只允许 `none` |
| P0-7 | 所有 handler 改用 `assertActionAllowed` | `runtime/handlers.ts`、`handler-utils.ts`、`window-handlers.ts`、`session-diagnostics.ts` | 无绕过路径 |
| P0-8 | 收据增加 `disturbance` / `authorization` / `action_sent` / `next_step` | `runtime/sdk-contract.ts`、`receipts.ts` | 收据字段测试 |
| P0-9 | 新错误码 | `runtime/receipts.ts` | 错误码映射测试 |

### 策略矩阵

| 动作需要 | 默认 | 允许激活后台窗口 | 允许模拟键盘与拖拽 | 允许恢复最小化窗口 |
|---|---|---|---|---|
| `none` | ✅ | ✅ | ✅ | ✅ |
| `activate`（前台） | ✅ | ✅ | ✅ | ✅ |
| `activate`（后台） | ❌ | ✅ | ✅ | ✅ |
| `input` | ❌ | ❌ | ✅ + `unrestricted` | ✅ |
| `restore` | ❌ | ❌ | ❌ | ✅ + `unrestricted` |

### 验收

- 默认设置下，`type` / `key` / `drag` / `paste` 全部 `input_not_authorized`。
- 后台应用 `left_click` 在 `post_message` 失败后不升级到 `ax`，返回 `window_activation_not_authorized`。
- 前台应用 `left_click` 在 `post_message` 失败后允许 `ax`。
- 未授权时 `action_sent=false`。

## 4. P1：窗口状态与守卫

### 任务

| # | 任务 | 文件 | 验收 |
|---|---|---|---|
| P1-1 | Helper 新增 `getWindowState(hwnd)` | `helper/window-visibility.ts` 或新 `helper/window-state.ts` | visible/minimized/foreground/elevated/layered |
| P1-2 | `physicalClick` / `physicalDrag` 增加 `allowWindowRestore` + `targetState` | `helper/foreground.ts` | 最小化且未授权时 `SendInput`/`SetForegroundWindow` 为 0 |
| P1-3 | `launch_app` 不激活已有窗口；新实例 `SW_SHOWNOACTIVATE` | `helper/launch.ts` | 不弹窗、不抢焦点 |
| P1-4 | `window_offscreen` host-only；restore 需 `allowWindowRestore`，hide 需 `allowWindowActivation` | `runtime/session-diagnostics.ts`、`helper/window-visibility.ts` | 模型不可见；未授权拒绝 |
| P1-5 | `restore_window` 接入统一守卫 | `runtime/window-handlers.ts` | 未授权 `action_sent=false` |
| P1-6 | 所有物理注入调用点传入策略 | `helper/action-handlers.ts`、`helper/coordinate.ts` | 无“只查 budget 不查授权”分支 |
| P1-7 | 守卫测试 | `test/window-guards.test.ts` | 未授权时 Win32 调用计数为 0 |

### 验收

- 最小化目标 + `allowWindowRestore=false`：`SetForegroundWindow` / `SendInput` 为 0。
- 已运行最小化应用 + `launch_app`：不激活。
- `window_offscreen` restore + 未授权：拒绝。
- `restore_window` restore + 未授权：`window_restore_not_authorized`。

## 5. P2：Qt 能力探测与分层派发

### 任务

| # | 任务 | 文件 | 验收 |
|---|---|---|---|
| P2-1 | 新增 `app-capability.ts` | `runtime/app-capability.ts` | 按 `pid + windowKey` 缓存 |
| P2-2 | 新增 `post-message-verifier.ts` | `runtime/post-message-verifier.ts` | 三种结果单测 |
| P2-3 | `postClick` 捕获 `GetLastError` | `helper/dispatch.ts` | 5 → `access_denied`；无效果 → `suspected_noop` |
| P2-4 | `listWindows` 增加 `scope: "all"` | `helper/tree.ts` | 离屏窗口可枚举 |
| P2-5 | `screenshot` 检测 layered / elevated | `helper/screenshot.ts` | `layered_window` / `access_denied` |
| P2-6 | `dispatch-plan.ts` 增加 Qt 策略 | `helper/dispatch-plan.ts` | 策略矩阵测试 |
| P2-7 | 收据增加 `capability` / `post_message_effect` | `runtime/sdk-contract.ts` | 收据字段测试 |
| P2-8 | Qt 回归用例 | `test/qt-apps.test.ts` | 五个应用符合预期 |

### Qt 分流

```text
elevated → access_denied
uiaRich → UIA 元素动作优先；失败再 PostMessage
uiaPoor → 截图 + 坐标 + PostMessage
PostMessage 被忽略 → 物理注入（需授权）或 background_input_unsupported
layered → 截图可能不可用，提示用户
```

### 验收

- Anytxt（Qt5）：UIA 7 节点；截图可用；PostMessage 需验证。
- 腾讯会议（Qt6）：UIA 85 节点；元素索引可用；PostMessage 被忽略时降级。
- dsh-pet（PySide6）：UIA 1 节点；截图 + 坐标。
- PixPin（提权）：`access_denied`，不重试。
- 企业微信（Qt5）：PostMessage 接受，效果验证。

## 6. P3：UX

### 任务

| # | 任务 | 文件 | 验收 |
|---|---|---|---|
| P3-1 | 按任务授权 | `runtime/policy.ts`、`runtime/index.ts`、`runtime/receipts.ts` | 仅当前任务生效；结束/超时恢复 |
| P3-2 | 用户活跃时暂停 | `helper/input.ts` 或 `helper/user-activity.ts`、`runtime/handlers.ts` | 活跃时 `SendInput` 为 0；停手后继续 |
| P3-3 | 操作回执增强 | `runtime/sdk-contract.ts`、`desktop/windowsCuaOperationIndicator.ts` | 显示 disturbance/authorization/effect |
| P3-4 | 循环上限与停止 | `runtime/index.ts`、`runtime/session-diagnostics.ts`、指示器 | 超限自动停止；停止后不再执行 |
| P3-5 | 设置页文案按窗口状态写 | `ComputerUseSection.tsx` | 文案评审 |
| P3-6 | Skill/文档更新 | `SKILL.md`、`computer-use.md`、规格文档 | 文档与实现一致 |

### 验收

- 按任务授权只影响当前任务。
- 用户活跃时物理注入调用次数为 0。
- 收据和指示器能说明 `disturbance` 与 `authorization`。
- 循环上限和停止按钮生效。

## 7. P4：可选增强

| # | 任务 | 说明 | 状态 |
|---|---|---|---|
| P4-1 | 宿主分类矩阵 | chromium / winui3 / wpf / vcl/qt，写入 `capability.hostKind` | ✅ 已实现 |
| P4-2 | `delivery_attempts` + `escalated` | 收据解释升级路径（最小化降级、坐标→物理、set_value→物理） | ✅ 已实现 |
| P4-3 | 表面/菜单模型 | `surfaces` / `modal_blocker` / `associated_menu`，按类名与尺寸分类 | ✅ 已实现 |
| P4-4 | 复合截图 | 主窗口 + 同进程 popup/modal 像素合成（`blitBgra`） | ✅ 已实现 |
| P4-5 | 独立桌面（Beta） | 隐藏桌面 + 第二 Helper + 右侧只读预览；不采用上游 PiP | ✅ 已实现（Beta） |
| P4-6 | 多 Agent 控制器租约 | 跨进程文件锁；`controller_status` / `takeover` / `stop`，按动作 acquire/release | ✅ 已实现 |

## 8. 测试矩阵

| 层级 | 内容 | 入口 |
|---|---|---|
| 策略 | 动作 × 预算 × 三个授权 × 目标状态 | `test/policy.test.ts` |
| 守卫 | 未授权时 Win32 调用计数为 0 | `test/window-guards.test.ts` |
| 能力 | UIA/MSAA/提权/layered/PostMessage | `test/app-capability.test.ts` |
| 验证 | confirmed / suspected_noop / unverifiable | `test/post-message-verifier.test.ts` |
| Qt | Anytxt / WeMeet / dsh-pet / PixPin / 企业微信 | `test/qt-apps.test.ts` |
| E2E | 默认设置、三个开关、任务授权、停止 | `docs/testing/cua-e2e-case-catalog.md` |
| 门禁 | typecheck / lint / CUA 测试 | `pnpm typecheck`、`pnpm lint` |

## 9. 风险与回滚

| 风险 | 影响 | 缓解 |
|---|---|---|
| 默认 quiet 让部分任务失败 | 用户觉得功能变弱 | 错误文案明确开关；文档说明 |
| PostMessage 效果验证误判 | 误报 suspected_noop | 多信号验证；允许手动确认 |
| Qt6 UIA 树不稳定 | 元素索引失效 | 按窗口缓存 + 失效重探；回退截图坐标 |
| 提权应用无法操作 | 用户困惑 | `access_denied` 明确提示 |
| 设置改动需重启 | 用户以为没生效 | UI 文案明确 |
| 守卫遗漏路径 | 违反三原则 | 统一守卫 + 调用点审计 + 测试 |

回滚：每个阶段独立可回滚；P0/P1 通过设置默认值控制，P2 通过能力探测开关控制，P3 只改文案和收据。

## 10. 执行顺序

1. P0-1 ~ P0-4：设置字段和链路。
2. P0-5 ~ P0-9：策略模块、默认 quiet、统一守卫、收据/错误码。
3. P1：窗口状态、物理注入/恢复/启动守卫。
4. P2：Qt 能力探测、PostMessage 验证、分层派发。
5. P3：UX、文档、指示器。
6. P4：可选增强。
