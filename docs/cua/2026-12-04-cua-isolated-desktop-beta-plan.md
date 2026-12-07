# CUA 独立桌面 Beta 实施计划

- 日期：2026-12-04
- 状态：Done
- 对应规格：[2026-12-04-cua-isolated-desktop-beta-spec.md](./2026-12-04-cua-isolated-desktop-beta-spec.md)

## 1. 阶段

| 阶段 | 内容 | 主要文件 |
|---|---|---|
| B0 | 设置字段与链路 | `validationAppSettings.ts`、`protocol.ts`、`runtimeEnv.ts`、`ComputerUseSection.tsx`、desktop main/host |
| B1 | Helper 隐藏桌面 | `helper/isolated-desktop-runtime.ts`、`helper/launch.ts`、`helper/windows-helper.ts` |
| B2 | Runtime 路由 | `runtime/helper-client.ts`、`runtime/helper-registry.ts`、`runtime/index.ts` |
| B3 | 预览帧 | `runtime/preview-frame.ts`、`runtime/index.ts` |
| B4 | 右侧预览标签页 | `ui/app-shell/CuaPreviewPane.tsx`、`ui/lib/workspaceSidePane.ts`、desktop main/preload |
| B5 | 测试与门禁 | 单测、typecheck、lint |

## 2. B0 设置

- `computerUseIsolatedDesktopEnabled` 默认 false。
- UI 开关标注 Beta，说明「应用会启动在隐藏桌面，用户桌面不受影响；仅支持新启动的应用」。
- 开关仅在 Windows 桌面设置页渲染；其他平台不显示，避免开启不可用能力。
- desktop main 快照 → host env `RASPBERRYCODE_CUA_ISOLATED_DESKTOP`。

## 3. B1 Helper

- 新增 `--isolated-desktop` 启动参数。
- 启动时 `CreateDesktopW` + `SetThreadDesktop`，失败则退出并报告。
- `launch_app` 在隔离模式使用 `CreateProcessW` + `lpDesktop`，只支持 exe 路径/名称。
- 记录启动的 pid，退出时 `TerminateProcess`。
- 新增 `ISOLATED_DESKTOP_INFO` 方法，返回桌面名与状态。

## 4. B2 Runtime

- `CuaHelperClient` 增加 `isolatedDesktop` 选项，spawn 时追加参数。
- `helper-registry` 的共享键包含 `#isolated`。
- `ensureHelper(context)` 根据 `context.isolatedDesktop` 或 env 选择隔离 Helper。
- 隔离模式下 `launch_app` 走隔离 Helper；其他方法不变。

## 5. B3 预览帧

- 新增 `runtime/preview-frame.ts`：把 PNG base64 原子写入固定临时文件。
- `get_app_state` 带截图时写一帧；写操作后节流写一帧。
- 写失败只记 debug，不影响主流程。

## 6. B4 预览标签页

- 新增 side pane tab 类型 `cua-preview`，渲染 `CuaPreviewPane`。
- 操作状态事件携带 `isolatedDesktop`；只有 `active && isolatedDesktop` 且属于当前 workspace 时自动打开（不按 session 过滤）。
- renderer 每 500ms 调用 `readCuaPreviewFrame(sinceMtimeMs)`；main 按 mtime 去重。
- 任务结束后保留最后一帧并标注「已结束」；用户可手动关闭。
- 应用启动时删除旧预览文件，避免展示上次运行的残留画面。
- 移除原桌面浮窗（PiP 预览窗口）及其会话链路。

## 7. 验收

- 开关关闭：行为不变。
- 开关开启：应用不出现在用户桌面；`get_app_state` 可观察；隔离任务开始时右侧自动打开预览标签页。
- 普通桌面 CUA 任务不打开预览标签页。
- 停止任务：应用与隔离 Helper 退出，预览标签页保留最后一帧并标注「已结束」。
- `pnpm typecheck`、`pnpm lint`、CUA 测试通过。

## 8. 验证结果

- `pnpm typecheck`：通过。
- `pnpm lint`：0 error（存量 warning 不计入本次改动）。
- CUA 测试：17 文件 / 112 用例通过，新增 `test/isolated-desktop-beta.test.ts`（7 用例）。
- 新增单测：
  - `bootstrap/tests/computer-use-operation-event.test.ts`（4 用例）：环境变量开关、
    `computerUse` 判定与 `isolatedDesktop` 透传。
  - `services/test/cuaOperationTurnTracker.test.ts`（2 用例）：隔离/普通桌面状态透传。
- 真实链路冒烟（Windows）：隔离 Helper 创建隐藏桌面 → `launch_app` 启动
  `charmap.exe` → `list_windows` 找到「字符映射表」→ `capture` 27 节点 →
  `screenshot` 491×437 / 15909 字节 → 空闲超时优雅退出并终止隔离应用。
- 预览标签页运行时验收（Windows，2026-12-04）：
  - 开关开启后重启应用，从首页发送真实 CUA 任务（charmap）。
  - 操作状态事件携带 `isolatedDesktop=true`；右侧 side pane 自动展开并打开
    「独立桌面预览」标签页，标签页内显示 charmap 截图。
  - 任务结束后标签页保留最后一帧，状态显示「已结束」；用户可手动关闭。
  - 通过 CDP 读取 DOM：`[data-testid="cua-preview-pane"]` 存在，
    `data-status="ended"`，`<img>` 已加载。
  - 负向场景：开关关闭时执行真实 CUA 任务（普通桌面），DOM 中不存在预览面板，
    侧边栏不自动展开。
  - 手动关闭：点击标签页关闭按钮后，预览面板与标签页均从 DOM 移除。
  - 验收后已将 `computerUseIsolatedDesktopEnabled` 恢复为 `false`。
- 自动化 WDIO E2E（Windows，2026-12-07）：
  - 新增 `packages/desktop/test/e2e/ui-shell/panels/cua-preview-tab.test.ts`（2 用例）。
  - 通过 `browser.electron.execute` 从 main 向窗口投递 `PlatformChannels.CuaOperationState`，
    并在测试进程写入临时 PNG 作为预览帧，覆盖 renderer 的自动打开、帧渲染、结束保留与手动关闭。
  - 正向：`isolatedDesktop=true` → 标签页自动出现、`data-status="active"`、`<img>` 渲染；
    结束后 `data-status="ended"` 且保留最后一帧；点击关闭按钮后标签页与面板移除。
  - 负向：无 `isolatedDesktop` 的普通桌面操作不打开预览标签页。
  - 结果：`pnpm --filter @raspberrycode/desktop test:e2e:serial -- --spec test/e2e/ui-shell/panels/cua-preview-tab.test.ts`
    通过，2 passing（13.2s）。
  - 覆盖边界：Host → main 的 `isolatedDesktop` 透传由 bootstrap/tracker 单测覆盖，本 E2E 不重复断言。
- 设置页平台收敛（2026-12-07）：`ComputerUseSection` 仅在 `isWindowsDesktop` 时渲染独立桌面开关；
  `tsc -b packages/ui` 通过，`pnpm lint` 0 error（该文件 4 条 exhaustive-deps 为存量告警）。
- 未覆盖：macOS 视觉验收（无可用设备）；Linux 侧不适用（隔离桌面与预览均为 Windows 能力）。
