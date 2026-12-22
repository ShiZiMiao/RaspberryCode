# 自定义供应商自定义图标设计

## 背景

`ProviderConfig.logo` 目前只接受 `{ type: "builtin", key }`，用于引用打包的品牌 Logo。纯自定义供应商创建时不写 `logo`，设置页导航、详情标题和聊天框模型选择器统一回退通用 `Package` 图标。用户希望为纯自定义供应商设置自己的图标，以便在多个自定义端点之间快速区分。

## 目标

- 纯自定义供应商（无 `templateId` 的个人供应商）可以在设置页详情标题处设置自定义图标。
- 支持三种来源：内置图标库、上传本地图片、填写图片 URL。
- 图标作为 `ProviderConfig.logo` 的展示事实保存到 Personal Overlay，并随 Effective Provider Config 投影到设置页导航、详情标题、聊天框模型选择器。
- 保持现有内置品牌 Logo、模板继承 Logo 和未知 key 回退通用图标的行为不变。

## 非目标

- 不允许模板创建的个人供应商、内置/账号供应商覆盖图标；它们继续继承模板或内置配置的 Logo。
- 不引入远程图标上传服务、图标裁剪编辑器或图标主题双版本。
- 不改变 Provider 完整性、可执行性、Registry 投影或模型执行语义。
- 不改变 `provider_config.json` 外层 `schemaVersion`；本次只扩展 `logo` 联合类型。

## 数据模型

扩展 `ProviderLogoRef` 为可辨识联合：

```ts
type ProviderLogoRef =
  | { readonly type: "builtin"; readonly key: string }
  | { readonly type: "icon"; readonly key: string }
  | { readonly type: "url"; readonly url: string }
  | { readonly type: "data"; readonly dataUrl: string };
```

- `builtin`：沿用现有打包品牌 Logo 资源 key，开放字符串，未知 key 回退通用图标。
- `icon`：内置通用图标库 key，开放字符串，未知 key 回退通用图标。
- `url`：`http` 或 `https` 图片地址，最大 2048 字符。
- `data`：`data:image/(png|jpeg|jpg|webp|gif|svg+xml);base64,...` 图片 Data URL，最大 256 KiB 字符长度。

`logo` 仍可为 `null` 或省略；`null` 表示显式清除并回退通用图标。

## 校验与持久化

- `providerLogoDataSchema` 使用 `z.discriminatedUnion("type", ...)`，各分支 `.strict()`。
- URL 分支使用 `z.url({ protocol: /^https?$/ })`，拒绝 `javascript:`、`file:` 等协议。
- Data URL 分支校验 MIME、base64 形态和长度上限。
- 图标保存走现有 `savePersonalProviderOverlay`：只更新 `personalConfig.logo` 与表单 `config.logo`，不新增服务接口或第二份状态。
- 保存前先合并当前未提交的连接/名称草稿，避免设置图标时丢失正在编辑的 Base URL 或 API Key。
- 旧客户端读取到未知 `logo.type` 时会拒绝整份 Personal Config 并保留原文件；这是新增联合类型必须接受的兼容边界，不通过放宽旧 Schema 规避。

## UI 交互

- 仅当 `selectedNavItem.type === "custom"` 且 `provider.templateId` 为空时，详情标题的 Logo 变为可点击触发器。
- 点击 Logo 打开 Popover，包含三个 Tab：
  - 内置图标：通用图标网格（`icon`）与品牌图标网格（`builtin`）。
  - 上传：选择 PNG/JPG/WebP/GIF/SVG；位图在浏览器内等比缩放并居中绘制到 128×128 透明画布后导出 PNG（超限时尝试 WebP），SVG 直接读取为 Data URL；源文件上限 5 MB，SVG 上限 128 KiB。
  - 链接：输入 http(s) 图片地址并应用。
- 当前已有图标时显示“恢复默认图标”，写入 `logo: null`。
- 保存成功关闭 Popover；保存失败保留 Popover 并显示错误。保存过程禁用重复提交。
- 图标选择属于离散操作，立即保存，不进入名称/连接草稿的 idle 保存队列。

## 展示面

- `ProviderLogo` 统一解析四种类型：`builtin` 查打包资源，`icon` 查通用图标组件，`url`/`data` 直接作为 `<img src>`，加载失败或未知 key 回退 `Package` 图标。
- 设置页左侧导航、详情标题、聊天框模型选择器继续只消费 Effective Provider Config 的 `logo`，不新增 Provider ID 映射或解析后 URL 字段。
- 模板选择页继续展示 Template 基线 Logo。

## 测试与验收

- Provider Schema 测试：
  - 接受 `builtin`、`icon`、`url`、`data` 四种 Logo，并完成 JSON round-trip。
  - 拒绝未知 `type`、非 http(s) URL、非法 Data URL、超长 Data URL。
  - Personal Overlay 覆盖、`null` 清除与 Effective Config 投影正确。
- UI 测试：
  - 纯自定义供应商显示图标触发器；模板供应商不显示。
  - 选择内置图标、应用 URL、恢复默认分别提交正确的 `logo`。
  - 上传校验拒绝不支持类型和超大文件；合法图片转换为 Data URL。
  - `ProviderLogo` 对 `icon`、`url`、`data`、未知 key 和加载失败正确渲染或回退。
- 验证命令：`pnpm typecheck`、`pnpm lint`、相关定向单测与 `pnpm architecture:check --changed`。
