# Desktop Interface Zoom Entry

## 背景

桌面端已经通过 View 菜单和 `Cmd/Ctrl + +/-/0` 支持页面缩放，内部档位为 `[-3, 5]`，每档倍率是 `1.1 ^ level`。侧边栏头像菜单曾提供 `Interface zoom` 二级菜单；头像 / 「偏好设置」入口移除后，界面缩放入口迁到设置页「外观」分区的「界面缩放」行，仍复用同一套桌面缩放命令与持久化档位。

## 目标

- 桌面端在设置页「外观 → 界面设置」卡片中展示「界面缩放」行，包含缩小、当前百分比、放大和恢复默认四个操作。
- 操作执行现有 `DesktopCommandIds.ZoomIn` / `ZoomOut` / `ResetZoom`，并把成功后的桌面缩放档位保存为 `AppSettings.desktopZoomLevel`。
- 主窗口创建时在 main 进程读取已保存档位并先应用到 `BrowserWindow.webContents`，让首屏、macOS 红绿灯位置和 Windows 标题栏控制区使用同一个缩放事实源。
- 禁用态与 View 菜单一致：最大 `+5` 档禁用放大，最小 `-3` 档禁用缩小，默认档禁用恢复默认。
- renderer 通过 platform 能力读取并订阅当前桌面缩放档位，确保快捷键或顶部菜单触发后设置页控件状态也能同步。

## 非目标

- 不改变 Web / 手机端浏览器自身缩放能力。
- 不改变 Web 远控 replayable 恢复链路，也不向远控链路增加 zoom 状态。
- 不恢复旧的 `raspberrycode-zoom-level` localStorage 读写，也不新增第二份缩放偏好；唯一持久化事实仍是 `AppSettings.desktopZoomLevel`。
- 不把手机 Web 远控的 replayable 恢复语义扩散到桌面端 continuous 主链路；缩放偏好只影响桌面端 BrowserWindow。

## 实现

- `packages/shared/src/platform.ts` 定义 `DesktopZoomState` 和 `IPlatformService` 的桌面缩放读取/订阅能力。
- `packages/shared/src/channels.ts` 增加 `GetDesktopZoomLevel` 与 `DesktopZoomLevelChanged` 平台频道。
- `packages/shared/src/protocol.ts` 与 `packages/shared/src/validationAppSettings.ts` 增加 `desktopZoomLevel`，允许旧配置缺省并按 `[-3, 5]` 接收持久化档位。
- desktop main 在缩放命令成功后向对应窗口发送最新档位，写入 `setting.json`，并继续刷新原生 View 菜单禁用态。
- desktop main 启动读取 `AppSettings.desktopZoomLevel`，创建窗口时通过 `initialDesktopZoomLevel` 传入窗口创建流程。
- desktop preload 缓存最新档位，提供 `getDesktopZoomLevel` / `onDesktopZoomLevelChanged`。
- `packages/ui/src/settingsCodePreview.tsx` 的 `AppearanceSectionContent` 仅在 `isDesktop` 时渲染「界面缩放」行，并复用现有 View 菜单命令文案与快捷键提示；Web / 手机 Web 不渲染该行。
- 桌面系统 View 菜单的可见缩放项顺序与设置页控件保持一致：`Zoom In`、`Zoom Out`、`Actual Size`。

## 验证

- 单元测试覆盖缩放命令成功后写入 `desktopZoomLevel`，以及窗口创建时先应用持久化缩放。
- 设置页外观分区在桌面端显示界面缩放行，Web 不显示；缩放百分比、禁用态与 View 菜单 / 快捷键同步。
- `pnpm typecheck`
- `pnpm lint`
