# 内置插件图标

内置插件的商店信息定义在
`apps/raspberrycode-cli/packages/bootstrap/src/app/official-plugin-definitions.ts`。
`listing.icon` 是可选字段，历史上指向官方插件资源 CDN：

```
https://cdn-your-server.example/raspberrycode/official-plugin/assets/<plugin-name>/icon.png
```

官方市场已无默认远端源（vendor CDN 分发断开），因此**当前所有官方插件图标都随客户端打包**，
由 `packages/ui/src/lib/pluginIconSource.ts` 的 `OFFICIAL_PLUGIN_ICON_BY_ID` 按完整 stable ID
命中 `packages/ui/src/assets/plugin-icons/` 下的资源。第三方市场的同名插件不匹配。

| 插件 | 资源 |
| --- | --- |
| `android-emulator` | `android-emulator.svg` |
| `browser-use` | `browser-use.png` |
| `computer-use` | `raspberrycode-cua.png` |
| `design` | `design.png` |
| `documents` | `documents.png` |
| `ios-simulator` | `ios-simulator.svg` |
| `pdf` | `pdf.png` |
| `plugin-creator` | `plugin-creator.png` |
| `presentations` | `presentations.png` |
| `raspberrycode-guide` | `raspberrycode-guide.svg` |
| `skill-creator` | `skill-creator.png` |
| `spreadsheets` | `spreadsheets.png` |
| `visualize` | `visualize.png` |

`computer-use` 复用已发布的 `raspberrycode-cua` 图形：插件标识从 `raspberrycode-cua` 改为
`computer-use` 后，资源目录仍保留原名；图标路径与插件标识可以独立维护。

`node-repl-host` 没有图标：它是 Browser Use 与 Computer Use 共用的运行时宿主，没有 skill、
没有 listing，也不在商店里露出（见 `packages/shared/src/plugin-store-visibility.ts`）。

## 资源要求

- 图形本身不带外层容器；商店用语义化 `bg-surface` 圆角容器承载，深浅主题均保留原图颜色，
  不对整张图片做反相，避免 Android 绿、iOS 蓝等品牌色在深色主题失真。
- PNG 使用透明背景并保留 Figma 原始颜色；SVG 同样要求透明背景，`viewBox` 为 `0 0 128 128`。
- 图标加载失败或未配置时，商店回退到中性 `Blocks` 图标，不产生布局跳变。
- Installed Strip 不得根据插件启用状态对头像整体应用透明度；启用状态由管理视图表达。

Figma 节点 `5080:5352` 的 Installed Strip 定义了内置图标的视觉契约：36px 圆角容器
内居中放置 24px 图形。内置插件定义顺序与图标顺序必须保持一致：

1. `android-emulator` → `android`
2. `document-skills` → `dotpoints-01`
3. `ios-simulator` → `ios`
4. `restore-legacy-sessions` → `Frame`（归档盒上箭头）
5. `skill-creator` → `Frame`（立方体）
6. `raspberrycode-guide` → RaspberryCode 标志
7. `design` → 不在该 Figma 节点里（例外）：图形是设计同学单独给的色卡图

Installed Strip 排序时，内置/inline 插件必须整体排在市场安装插件之前，并按当前语言
下的展示名称稳定排序；其余市场安装插件继续按安装时间倒序。排序依据使用运行时
`source`，不以是否缺失 `installedAt` 间接判断内置身份。

验收在 390px / 1200px、浅色与深色主题下检查图片加载、详情图标及小尺寸识别度。
