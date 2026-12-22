# Workspace Sidebar Footer

## 目标

workspace 侧边栏底部只保留设置入口，不再在侧边栏内重复提供语言、主题、界面模式和界面缩放的快捷菜单。

## 当前行为

- workspace 侧边栏底部只显示设置入口：左侧整行的 ghost 按钮，圆形图标（齿轮）+ 加粗文案「设置」，点击打开设置页；按钮保留 `TID_TASK_SETTINGS_BUTTON` 与「设置」无障碍名。布局与样式沿用原「偏好设置」入口（`flex-1 justify-start gap-2 rounded-tl-2xl rounded-bl-2xl border-0 pl-0`，文案单行截断）。
- 原头像 / 「偏好设置」入口及其下拉菜单已移除。界面语言、界面模式在设置页「常规」分区；界面主题和界面缩放（仅桌面端）在设置页「外观」分区，见 [Appearance Settings](settings-appearance.md)。
- 设置页侧边栏不再复用 footer；返回工作区只保留导航区顶部的返回按钮。
- 调用方传入的底部活动横幅（`banner`）仍显示在设置按钮上方。

## 实现位置

- 底部组件：`packages/ui/src/WorkspaceSidebarFooter.tsx`
- 工作区侧边栏挂载：`packages/ui/src/project-sidebar/index.tsx`
- 设置页外观分区（主题、界面字号、界面缩放）：`packages/ui/src/settingsCodePreview.tsx`
- 浏览器验收候选：`packages/ui/test/browser/manual-review/pending/settings-appearance-zoom.test.mjs`；正式 Electron 覆盖：`settings-ui-polish.test.ts` UP-01。
