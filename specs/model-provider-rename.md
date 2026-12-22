# 模型供应商重命名

## 产品规则

- 自定义供应商详情标题中的名称支持两个等价入口进入行内重命名：更多菜单的「重命名」项，以及双击标题名称。
- 预置供应商名称承载固定 API Key 入口语义，不提供重命名入口；双击名称不进入编辑态。
- 重命名只更新展示名称，不改变 `providerId`、导航 key、模型配置或连接配置。
- 进入编辑态后沿用既有行为：Enter 确认、Esc 取消、失焦确认；中文输入法组合输入期间不提交。

## 状态所有者

- 编辑态与名称草稿：`packages/ui/src/settings/model-provider-section/InlineEditableProviderCard.tsx`。
- 标题渲染与双击入口：`packages/ui/src/settings/model-provider-section/ProviderCardSections.tsx`（`ProviderCardHeader`）。
- 是否允许改名：`packages/ui/src/settings/model-provider-section/Detail.tsx` 的 `nameEditable`。

## 验收场景

1. 自定义供应商：双击标题名称进入行内输入框，输入新名称后 Enter 保存，导航与标题同步更新。
2. 预置供应商：双击标题名称不出现输入框，也不触发保存。
3. 双击进入编辑后，Esc 取消不保存；失焦与 Enter 仍只提交一次。
