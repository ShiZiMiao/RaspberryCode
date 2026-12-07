# CUA 零打扰策略与 Qt 分层方案规格

- 日期：2026-12-04
- 状态：Accepted（P0–P3 已实现）
- 范围：`packages/raspberrycode-cua`、`packages/shared`、`packages/ui`、`packages/desktop`
- 关联：[Windows 自研规格](./2026-11-19-windows-cua-self-hosted-spec.md)、[能力路线图](./2026-11-25-cua-capability-roadmap.md)

## 1. 背景

当前实现默认预算为 `balanced`，UIA 语义动作会激活窗口；`physicalClick` / `physicalDrag` / `launch_app` / `window_offscreen` 仍可能恢复最小化窗口；Qt 应用缺少统一的能力探测和 PostMessage 效果验证。实测结论：

- Qt5（Anytxt）：UIA 仅 7 个节点，只有窗口框架；MSAA 根节点；PostMessage 接受但需验证。
- Qt6（腾讯会议）：UIA 85 个节点，深层 group 树；MSAA 根节点；PostMessage 接受但可能被忽略。
- PySide6/Qt6（dsh-pet）：UIA 1 个节点；MSAA 根节点；PostMessage 接受。
- PixPin（Qt5，提权）：PostMessage 鼠标消息返回 `ERROR_ACCESS_DENIED`（UIPI）。
- 企业微信（Qt5，普通权限）：PostMessage 接受。

因此不能按“是不是 Qt”判断，也不能假设“PostMessage 成功 = 点击成功”。

## 2. 目标与非目标

### 目标

1. 默认 0 打扰：不抢焦点、不抢键鼠、不弹窗。
2. 未开启“允许模拟键盘与拖拽”：绝不调用 `SendInput` / `SetCursorPos` / `SetForegroundWindow`。
3. 未开启“允许恢复最小化窗口”：绝不恢复或弹出最小化窗口。
4. 新增“允许激活后台窗口”独立开关；前台应用不受影响。
5. Qt 应用按能力分层：UIA → PostMessage → 离屏 → 物理注入 → 独立桌面。
6. PostMessage 动作后必须验证效果，禁止盲目重试。
7. 不重写现有 NDJSON helper 协议和 koffi 实现。

### 非目标

- 不一次性重写 helper。
- 不把 MSAA 作为通用回退（实测不可用）。
- 不为提权应用强行做 0 打扰（UIPI 不允许）。
- 不做端到端 GUI 模型。
- 不采用上游 PiP；独立桌面以 Beta 形式实现（见独立桌面 Beta 规格）。

## 3. 术语与状态

### 3.1 DisturbanceLevel

| 等级 | 含义 | 典型动作 |
|---|---|---|
| `none` | 不改变用户桌面 | 观察、截图、PostMessage 点击 |
| `activate` | 激活窗口/移动键盘焦点 | UIA Invoke/Toggle/Select、后台窗口激活 |
| `input` | 抢鼠标键盘 | SendInput、拖拽、键盘输入 |
| `restore` | 恢复最小化窗口 | `ShowWindow(SW_RESTORE)`、`restore_window` |

### 3.2 ActionPolicy

```ts
interface ActionPolicy {
  budget: "quiet" | "balanced" | "unrestricted";
  allowWindowActivation: boolean;
  allowPhysicalInjection: boolean;
  allowWindowRestore: boolean;
}
```

默认值：`budget = "quiet"`，三个授权均为 `false`。

### 3.3 TargetState

```ts
interface TargetState {
  isForeground: boolean;
  isMinimized: boolean;
  isVisible: boolean;
  isElevated: boolean;
  isLayered: boolean;
}
```

判定方式：

- `isMinimized`：`IsIconic(hwnd)`。
- `isForeground`：`GetForegroundWindow() === hwnd` 或属于同一顶层窗口。
- `isVisible`：`IsWindowVisible(hwnd)`。
- `isElevated`：目标进程完整性级别高于当前 Helper，或 `PostMessage` 返回 `ERROR_ACCESS_DENIED`。
- `isLayered`：`GetWindowLong(GWL_EXSTYLE) & WS_EX_LAYERED`。

### 3.4 AppCapability

```ts
interface AppCapability {
  uiaNodeCount: number;
  uiaRich: boolean;              // uiaNodeCount > 10
  msaaChildren: number;          // 可访问 child 数
  elevated: boolean;
  layered: boolean;
  postMessageAccepted: boolean;
  postMessageEffective: boolean | undefined;
}
```

按 `pid + windowKey` 缓存；窗口重建、进程重启、Helper 重启时失效。

## 4. 策略矩阵

| 动作需要 | 默认（quiet，全关） | 允许激活后台窗口 | 允许模拟键盘与拖拽 | 允许恢复最小化窗口 |
|---|---|---|---|---|
| `none` | ✅ | ✅ | ✅ | ✅ |
| `activate`（前台应用） | ✅ | ✅ | ✅ | ✅ |
| `activate`（后台应用） | ❌ | ✅ | ✅ | ✅ |
| `input` | ❌ | ❌ | ✅ + `unrestricted` | ✅ |
| `restore` | ❌ | ❌ | ❌ | ✅ + `unrestricted` |

额外硬规则：任何动作只要可能恢复最小化窗口，都必须检查 `allowWindowRestore`，包括：

- `physicalClick` / `physicalDrag` 的 `SetForegroundWindow`；
- `launch_app` 对已运行且最小化应用的激活；
- `window_offscreen` 的 restore；
- `restore_window` 的 restore。

## 5. 动作路径与降级

### 5.1 分层顺序

```text
Level 0: UIA 元素动作（uiaRich）
Level 1: PostMessage 点击（截图坐标或元素 bounds）
Level 2: 离屏窗口 + WGC/PrintWindow + PostMessage
Level 3: 物理注入（需 allowPhysicalInjection + unrestricted）
Level 4: 独立桌面（Beta）
```

### 5.2 Qt 分流

```text
探测 AppCapability
  ├─ elevated → access_denied，提示降权/提权
  ├─ uiaRich → UIA 元素动作优先；失败再 PostMessage
  ├─ uiaPoor → 截图 + 坐标 + PostMessage
  ├─ PostMessage 被忽略 → 物理注入（需授权）或 background_input_unsupported
  └─ layered → 截图可能不可用，提示用户
```

### 5.3 PostMessage 效果验证

每次 PostMessage 动作后：

1. 重新截图或重新观察 UIA；
2. 比较前后差异（像素哈希、局部区域、UIA 节点/焦点/值、窗口列表）；
3. 判定：
   - `confirmed`：有可见变化；
   - `suspected_noop`：无变化，不重试同一坐标；
   - `unverifiable`：无法判断（动画、异步加载）。

连续两次 `suspected_noop` 后，不再走 PostMessage，改为 UIA 元素动作、物理注入（已授权）或返回 `background_input_unsupported`。

## 6. 设置与配置

| 设置 | 默认 | 说明 |
|---|---|---|
| `computerUseAllowWindowActivation` | `false` | 允许激活后台窗口；前台应用不受影响 |
| `computerUseAllowPhysicalInjection` | `false` | 允许物理注入 |
| `computerUseAllowWindowRestore` | `false` | 允许恢复最小化窗口 |
| `computerUseInterferenceBudget` | `quiet` | 内部预算；由授权开关推导 |

环境变量：

- `RASPBERRYCODE_CUA_ALLOW_WINDOW_ACTIVATION`
- `RASPBERRYCODE_CUA_ALLOW_PHYSICAL_INJECTION`
- `RASPBERRYCODE_CUA_ALLOW_WINDOW_RESTORE`
- `RASPBERRYCODE_CUA_INTERFERENCE_BUDGET`

环境变量在 Host fork 时注入；修改后需重启 RaspberryCode 生效。

## 7. 收据与错误码

### 7.1 收据字段

```ts
interface ActionReceipt {
  disturbance: "none" | "activate" | "input" | "restore";
  authorization: "budget" | "window_activation" | "physical_injection" | "window_restore";
  action_sent: boolean;
  effect: "confirmed" | "suspected_noop" | "unverifiable" | "refused";
  next_step: "correct_argument" | "reobserve" | "retry" | "stop";
  capability?: AppCapability;
  post_message_effect?: "confirmed" | "suspected_noop" | "unverifiable";
}
```

### 7.2 新错误码

| 错误码 | 含义 | 建议 |
|---|---|---|
| `window_activation_not_authorized` | 后台激活未授权 | 开启“允许激活后台窗口” |
| `window_restore_not_authorized` | 恢复最小化未授权 | 开启“允许恢复最小化窗口” |
| `window_minimized` | 目标窗口最小化 | 手动恢复或开启授权 |
| `input_not_authorized` | 物理注入未授权 | 开启“允许模拟键盘与拖拽” |
| `access_denied` | UIPI 拒绝 | 降权目标应用或提权 Helper |
| `elevated_target` | 目标应用提权 | 同上 |
| `background_input_unsupported` | 应用忽略后台输入 | 开启物理注入或手动操作 |
| `layered_window` | layered 窗口截图不可用 | 使用 AX 或手动操作 |
| `user_active` | 用户正在操作 | 等用户空闲后重试 |
| `controller_busy` | 另一个会话控制中 | 等待或接管 |

## 8. UX

1. **按任务授权**：动作被拒绝时返回 `authorization_required` + capability；用户确认后仅当前任务生效，任务结束/超时失效。
2. **用户活跃时暂停**：物理注入前检查 `GetLastInputInfo`；用户活跃时等待，超时返回 `user_active`。
3. **操作回执**：收据和指示器显示 `disturbance` / `authorization` / `effect`。
4. **循环上限与停止**：`maxSteps`、`maxDurationMs`、`stopSignal`；指示器提供停止按钮。
5. **多 Agent 控制器租约**（P4）：`controller_status` / `controller_takeover` / `controller_stop`；同一时间只有一个会话能注入。

## 9. 状态所有权与事件顺序

- **Runtime**：拥有 `ActionPolicy`、任务级授权、循环上限、停止信号。
- **Helper**：拥有窗口状态、执行路径、PostMessage 效果验证的原始数据。
- **Broker**：拥有会话身份、控制器租约（P4）。
- **UI**：只展示收据和指示器状态，不持有业务事实。

事件顺序：

```text
动作请求
  → 解析 TargetState / AppCapability
  → assertActionAllowed
  → 选择路径（UIA / PostMessage / physical）
  → 执行
  → 验证效果
  → 构造收据
  → 更新指示器
```

## 10. 验收场景

1. 默认设置：执行需要物理输入的任务，光标/键盘不动、窗口不弹出、无 `SendInput` / `SetForegroundWindow` / `ShowWindow`。
2. 开启“允许激活后台窗口”：后台应用可激活；前台应用不受影响。
3. 开启“允许模拟键盘与拖拽”：物理输入可用；未开启时全部 `input_not_authorized`。
4. 开启“允许恢复最小化窗口”：restore 可用；未开启时 `window_restore_not_authorized`。
5. Qt 回归：
   - Anytxt（Qt5）：UIA 7 节点；截图可用；PostMessage 需验证。
   - 腾讯会议（Qt6）：UIA 85 节点；元素索引可用；PostMessage 被忽略时降级。
   - dsh-pet（PySide6）：UIA 1 节点；截图 + 坐标。
   - PixPin（提权）：`access_denied`，不重试。
   - 企业微信（Qt5）：PostMessage 接受，效果验证。
6. 按任务授权：同意后仅当前任务生效；任务结束/超时恢复默认。
7. 用户活跃暂停：用户活跃时 `SendInput` 调用次数为 0；停手后继续。
8. 循环上限/停止：超过上限自动停止；停止后不再执行动作。
9. 多 Agent 控制器租约（P4）：两个会话并发时只有一个能注入。

## 11. 测试矩阵

| 层级 | 内容 | 入口 |
|---|---|---|
| 策略 | 动作 × 预算 × 三个授权 × 目标状态 | `packages/raspberrycode-cua/test/policy.test.ts` |
| 守卫 | 未授权时 Win32 调用计数为 0 | `packages/raspberrycode-cua/test/window-guards.test.ts` |
| 能力 | UIA/MSAA/提权/layered/PostMessage 探测 | `packages/raspberrycode-cua/test/app-capability.test.ts` |
| 验证 | `confirmed` / `suspected_noop` / `unverifiable` | `packages/raspberrycode-cua/test/post-message-verifier.test.ts` |
| Qt | Anytxt / WeMeet / dsh-pet / PixPin / 企业微信 | `packages/raspberrycode-cua/test/qt-apps.test.ts` |
| E2E | 默认设置、三个开关、任务授权、停止 | `docs/testing/cua-e2e-case-catalog.md` |
| 门禁 | typecheck / lint / CUA 测试 | `pnpm typecheck`、`pnpm lint` |

## 12. 回滚

- 设置默认值可回滚：`computerUseAllowWindowActivation` 默认 false。
- 能力探测可通过 feature flag 关闭，回退到现有三级派发。
- 每个阶段独立可回滚；P0/P1 通过设置默认值控制，P2 通过能力探测开关控制，P3 只改文案和收据。

## 13. 明确不做

- 不重写 helper。
- 不把 MSAA 作为通用回退。
- 不假设“Qt = 无树”。
- 不假设“PostMessage 成功 = 点击成功”。
- 不为提权应用强行做 0 打扰。
- 不为了功能多而牺牲默认 0 打扰。
