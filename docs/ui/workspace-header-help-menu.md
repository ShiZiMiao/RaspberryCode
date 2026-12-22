# Workspace Header Help Menu

Workspace header action 区在终端按钮左侧提供轻量帮助菜单，作为用户在主工作区内获取文档、诊断和关于信息的固定入口。

## 布局

- 已有任务的完整 Workspace Header 中，帮助按钮位于 Terminal toggle 左侧，和编辑器切换、Terminal、Side pane 属于同一 header action group。
- 新建任务草稿态没有完整 Workspace Header，但右上角仍提供同一个帮助按钮。
- 按钮使用图标按钮样式，保持 `icon-md` 尺寸和 `ghost` 视觉，避免挤占 workspace 标题。
- 远程手机窄屏复用 `simplifyForNarrowRemote`，隐藏帮助按钮和 Terminal 按钮，避免远控标题栏拥挤。
- Windows / Linux 桌面端的新建任务草稿态右上角有自绘窗口控制按钮，帮助按钮必须通过右侧安全间距避开最小化、最大化和关闭区域。

## 菜单项

菜单不显示分组标题，仅桌面端在帮助项与桌面项之间放一条分隔线；漏洞入口未配置或未加载时不渲染该分隔线，避免菜单顶部出现悬空白线。

从上到下：

1. 提交漏洞：仅当 `clientConfigService` 返回 `zsrc.url` 时显示；加载中禁用，点击通过 `IPlatformService.openExternal()` 打开配置地址。
2. 导出日志（仅桌面端）：复用 `titleBar.menu.help.exportLogs` 文案和 `createHelpMenuActionHandlers().exportLogs`，经 `IPlatformService.exportLogs()` 调用系统菜单使用的同一个主进程导出函数。沿用正在导出的 toast、失败提示及完成后在系统文件浏览器中定位日志包的行为，不新增导出实现。
3. 复制设备 MID（仅桌面端）：读取 `IPlatformService.getDeviceId()` 的当前设备标识，并通过标准剪贴板 API 写入文本；成功或失败均显示本地化提示。
4. 资源管理器（仅桌面端）：Windows/Linux 没有原生菜单栏，自绘标题栏箭头菜单也已下线，这里是唯一入口。
5. 关于 RaspberryCode（仅桌面端）：始终为最后一项。

Web（含手机远控）没有本地导出、资源管理器或关于能力，只保留漏洞入口，不渲染桌面项或分隔线。

```text
问号菜单 → 共享导出动作 / toast → IPlatformService.exportLogs() → IPC ─┐
系统菜单 → DesktopCommandIds.ExportLogs ────────────────────────────┤
                                                                  ↓
                                                    main exportLogs → 日志包 / 系统定位
```

更新状态链路：main updater（唯一 owner）→ 平台快照 / 状态事件 → 菜单展示；点击 → 现有桌面命令 → main updater。实时事件优先于较早发出的快照，卸载后不应用响应。

验收：桌面任务页、草稿态和设置页的共享问号菜单均可打开关于窗口，中英文显示“关于 RaspberryCode” / “About RaspberryCode”；Web 不出现无效入口。

导出验收：组件单测覆盖桌面入口、共享动作和 Web 隐藏；`help-menu-about.test.ts` 的英文草稿态与中文设置页场景实际点击导出日志，验证主进程生成 ZIP 并请求系统定位、完成后关闭导出提示，继续验证菜单顺序及关于入口。系统定位调用在隔离 E2E 中拦截，实际归档仍执行。

复制验收：组件单测覆盖成功、剪贴板失败和 Web 隐藏；桌面 E2E 实际点击英文“Copy device MID”，从 Electron 系统剪贴板读取并核对当前 renderer 注入的 device MID。

所有可见文案必须走 i18n；菜单项使用 lucide 图标，不硬编码中文到组件内。
