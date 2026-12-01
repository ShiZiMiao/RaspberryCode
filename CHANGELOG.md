# Changelog

## [0.3.0](https://github.com/ShiZiMiao/RaspberryCode/compare/v0.2.9...v0.3.0) (2026-12-01)

### Features

* **cli:** 移植插件私有选项文件 plugin-secrets ([8d5d97d](https://github.com/ShiZiMiao/RaspberryCode/commit/8d5d97df2759a4f441ea2c546f266267ff465444))
  * adapters 新增 plugin-secrets.adapter：分层读取/写入、workspace 路径规范化、
  * config-factory 增加 PluginOptionLayer/optionLayers；config-merger 删除项目层
  * bootstrap 新增 plugin-secrets 叠加与保存入口；resolveRaspberryCodePlugins、
  * configure/reset/uninstall 改为写/删私有文件；新增 plugin_secrets_unreadable 诊断码。
  * adapters config 测试同步新语义：项目 options 不进入运行时配置。

* **composer:** 移植 composer 编辑态（编辑最后一条消息与排队消息） ([1ce9284](https://github.com/ShiZiMiao/RaspberryCode/commit/1ce9284d9f7531dd9c8682061fbdea227ab97a79))

* **share:** 设备自动注册与设备级鉴权 ([e16b7f8](https://github.com/ShiZiMiao/RaspberryCode/commit/e16b7f861623f79bf7394db07654a5bb6d4aecf6))

* **share:** 新增 Cloudflare 分享与远控 PoC ([22f9159](https://github.com/ShiZiMiao/RaspberryCode/commit/22f915976866b2e94c2e5a4026583e9f7a753933))

* **share:** 桌面端分享对话（文本） ([a361e4e](https://github.com/ShiZiMiao/RaspberryCode/commit/a361e4ea05aca6b748de448b777710736a9eab64))


### Bug Fixes

* **更新:** 默认镜像切换为自建 ghm.shizimiao.cc.cd 并支持路径式镜像 ([178e3be](https://github.com/ShiZiMiao/RaspberryCode/commit/178e3be7c8b50a36801366ba9098920a3d7cc034))
  * updateMirror.toMirrorUrl 与 remoteAssetCdn.toRemoteAssetMirrorUrl 改为
  * DEFAULT_UPDATE_MIRROR_PREFIX 改为 https://ghm.shizimiao.cc.cd/
  * 同步更新 spec、docs/versioning.md、CONTRACT 与相关单测

* **构建:** 打包阶段固定 --publish never，避免隐式 GitHub 发布因缺 token 失败 ([8ea8751](https://github.com/ShiZiMiao/RaspberryCode/commit/8ea87515dbd0899d8d9b4d50c469b824c29fda7b))

* **构建:** 打包冒烟清理临时目录改为等待退出并重试，避免 EPERM 误判失败 ([ae0ebe9](https://github.com/ShiZiMiao/RaspberryCode/commit/ae0ebe92bdbcfbb3eedd07df2be75845b66f73e9))

* **构建:** 恢复 installUtil.nsh 补丁调用，修复 Windows 打包 NSIS 6001 中断 ([3a921d4](https://github.com/ShiZiMiao/RaspberryCode/commit/3a921d473d9c608d115a2386b3969ebb6239a743))

* **构建:** 修正 Windows runtime host 的 CMake target 名为 raspberrycode-* ([da447a7](https://github.com/ShiZiMiao/RaspberryCode/commit/da447a7b0741e165a9c589705c37c2270c1d82e2))

* **合并收口:** 修复 v4 模型菜单渲染、补齐设置搜索与 E2E 资产对账 ([e68ad08](https://github.com/ShiZiMiao/RaspberryCode/commit/e68ad08cdb8615f15cb9ca561ff75443f0b54eac))
  * P0：ComposerProviderMenu/ComposerModelMenu 改用 Popover 根兼容实现，修复合并后 MenuSub 渲染错误导致 v4-model-config 锚点缺失；v4-sidebar/v4-compact 会话 E2E 通过
  * P1：合并上游 settings-search 模块与 agentBehavior 分区，补齐设置行锚点、插件自动推荐设置与回复语言平台桥；settings-navigation-search 与 settings-agent-behavior E2E 通过
  * P1：E2E 资产对账：按上游布局迁移 smoke/SSH/工作流/settings 用例，修复编排 meta 测试与 fixture 路径
  * P2：修复 Windows NSIS 夹具、PowerShell 受限语言签名查询、telemetry git 配置隔离与 CLI bootstrap 导出；桌面工程测试 156 文件全通过

* **品牌:** 修复上游 v4.0.0 合并遗留的 zcode 内部标识 ([35f2f34](https://github.com/ShiZiMiao/RaspberryCode/commit/35f2f34cdf73acfc723e24aa099310a9c47da7d2))

* **数据库:** 补回合并丢失的 worktree_root 迁移并重建 schema 基线 ([34da884](https://github.com/ShiZiMiao/RaspberryCode/commit/34da8843211337e76c93fec421373dc5822b242f))
  * 保留 0010_remote_task_ownership（既有安装已应用）。
  * 补回 0010_task_worktree_root，执行 ALTER TABLE + 部分索引。

* **chat:** 恢复计划模式斜杠命令的本地化名称 ([b24b407](https://github.com/ShiZiMiao/RaspberryCode/commit/b24b4071fb1ef94aa80d80090944a24a3c8e8633))

* **chat:** 完成态文件工具使用过去式并修正摘要组 E2E ([b60a99b](https://github.com/ShiZiMiao/RaspberryCode/commit/b60a99bdaee7abe35ea5753257f8af321587c0ed))
  * Write/Edit/Delete 完成态改用 Wrote/Edited/Deleted 文案
  * 摘要组 E2E 排除组头统计图标，只统计展开后的真实工具行
  * 版本号升至 0.3.0 并补充发版记录

* **cli:** 修复 CLI lint 门禁无法执行 ([4d9f592](https://github.com/ShiZiMiao/RaspberryCode/commit/4d9f5929a96f37e9af6101c8ddf9ca8dc75093b9))

* **e2e:** 对齐 toolsearch CLI 参数与 model-io 日志目录 ([8f021f9](https://github.com/ShiZiMiao/RaspberryCode/commit/8f021f9b63dc4d74e67dc97c05193b65b3d79ebb))
  * CLI 已不支持 --no-browser，移除 toolsearch 进程与 TUI 启动参数
  * storage profile 回滚后 model-io 日志回到 ~/.raspberrycode/cli/debug，修正 fixture 读取路径
  * 同步埋点字段合同新增 error_code

* **e2e:** 修复 Radix 选择器在 hydration 重建后点击失效 ([2422f03](https://github.com/ShiZiMiao/RaspberryCode/commit/2422f03fb2bc0aa106c24cb18b0b20426173dac8))

* **e2e:** 修复模型选择器 stale 节点与慢 ACK 误判 ([54d08b0](https://github.com/ShiZiMiao/RaspberryCode/commit/54d08b060b37171c85496e5ec49b31815fac2aaa))
  * 模型/档位触发器改为 DOM 查询内原子点击，避免 Composer hydration 重建节点导致 waitForClickable 超时
  * 合并模型菜单只在未展开时点击，防止把已打开菜单关掉
  * composer 清空等待从 10s 放宽到 30s，覆盖冷启动/插件 seed 期间的慢 ACK
  * 退役依赖已移除 BotsDialog 入口的 feishu 绑定群组与运行时错误 UI 用例
  * 忽略本地 E2E/类型检查临时日志

* **e2e:** 修复上游合并后遗留的 E2E 失败并将未实现用例退役 ([c5e0c09](https://github.com/ShiZiMiao/RaspberryCode/commit/c5e0c09ef8ccb08c13133fd109b486c1827f82ef))
  * 恢复被合并丢弃的 pinE2ELocale、E2E_HOOK_TRUST_SCRIPT_MISSING_LABEL helper
  * 修复刷新后项目草稿被启动参数 initialWorkspace 抢焦点（TD01/03/04）
  * 修复 bot/浏览器/预览卡/归档等 spec 与本仓库 HEAD 契约不一致的断言
  * 将上游专属且本仓库未实现的用例移入 manual-review/pending 并注明退役原因
  * wdio 为浏览器权限用例注入假摄像头；e2e tsconfig 排除 manual-review 目录
  * 补回 services 模型选择错误类型的公开导出

* **e2e:** 修复状态面板重构后的选择器与构建期遥测注入 ([3517726](https://github.com/ShiZiMiao/RaspberryCode/commit/3517726f36a0ff400645a88a6d967dd47cf70e38))
  * status-capsule helper 支持 mini/auto/panel 三态，新增 openStatusPanel/
  * subagent-capsule-stop 改用新 agent 行与 v4-background-work-cancel 按钮，
  * 迁移 git-review-entry、plan-directory-order、subagent-parallel-projection、
  * 旧 Activity 保留/头像摘要/套餐团队连接等已移除能力移入 manual-review/pending。
  * 状态面板补充 status-git-view-all 与 activity-subagent-directory 测试钩子。
  * wdio.conf 单 shard 构建统一走 normalizeE2EDesktopBuildEnv；修复 Windows
  * memory E2E 修正 fixture 相对路径，并排除下一步输入预测这类无 replay 的辅助请求。

* **protocol:** 补齐错误归因的高速卡字段，修复 429 后订阅被拒 ([192c715](https://github.com/ShiZiMiao/RaspberryCode/commit/192c715ea3d0a071046b50ff80e2713415b83e31))

* **side-pane:** 草稿首发后迁移侧栏 tab 与 Browser owner ([9c7fff4](https://github.com/ShiZiMiao/RaspberryCode/commit/9c7fff4637dafe3df02dffaed3ab9a3611cd4081))

* **test:** 修复合并后 Windows shim 构建与 E2E/CLI 测试阻塞 ([eeed732](https://github.com/ShiZiMiao/RaspberryCode/commit/eeed732b1a393bd86cbaf2cc4a4f754c4da84885))
  * Windows 预装入口 shim 的 CMake target 仍叫 zcode-*，产物名与构建脚本期望不一致导致 shim 永远构建失败；统一改为 raspberrycode-*，并修正 shim 错误前缀与文档路径。\n- E2E 构建缓存指纹补上 tsup 读取的 REMOTE_ASSET_RELEASE_ROOT_URL，并清理 tsup 中残留的 VITE_ZCODE_E2E_STORE_BRIDGE。\n- occupation-onboarding 恢复 keepCloudDialog 参数；workspace 探针接受冷启动首页的 conversation backing workspace；补 docker-transport 的 /tmp 豁免；wdio 的 autoCompact 名单与 E2E 测试合同对齐。\n- CLI 修复 runtime-tool-loop 重复变量导致的整文件解析失败、runtime-input-presentation fixture 与实现不一致、node-repl 测试使用 fileURLToPath 的 Windows 路径问题。\n- architecture 策略登记合并引入的 image-preview-editor 共享入口与 shared vitest 配置。

* **ui:** 补齐网页元素 chip 测试钩子并清理失效测试资产 ([61f6c64](https://github.com/ShiZiMiao/RaspberryCode/commit/61f6c64c2696b7eae743cc1707cb54ae946b5abc))

* **ui:** 恢复「工作中」前的本地像素动画 ([2e4fb6b](https://github.com/ShiZiMiao/RaspberryCode/commit/2e4fb6be580d9fee7a2600dcfa31538703552f87))

* **ui:** 修复刷新后会话被草稿意图覆盖 ([83b5650](https://github.com/ShiZiMiao/RaspberryCode/commit/83b56504b55a5ccb9420679a0b8e9b590bf6c82c))


### Chores

* **版本:** 0.2.9 → 0.2.10（更新镜像切换） ([f2096c6](https://github.com/ShiZiMiao/RaspberryCode/commit/f2096c6727c8bd1625eea6fbfa5df15105d0ec40))

* **cli:** 补齐 CLI workspace 依赖并启用 turbo ([0cdac04](https://github.com/ShiZiMiao/RaspberryCode/commit/0cdac04bca9ef32e85db2f81334eb0fb909228cf))

* sync ZCode source v4.0.0 ([a4b4445](https://github.com/ShiZiMiao/RaspberryCode/commit/a4b4445141eb7d3b3e99eada9292775383bfc44e))

* **sync:** 收口上游 v4.0.0 合并遗留并清理已拆业务测试资产 ([15c7b7f](https://github.com/ShiZiMiao/RaspberryCode/commit/15c7b7f8ee125727f3c675007a62fee98ff1513f))
  * 恢复合并丢失的 0010_task_worktree_root 迁移并重新生成两处 schema 基线，修复升级后 worktree 归属缺列。\n- 恢复 design 官方插件 seed 定义与随包资产，补齐 runtime 资产清单哈希。\n- 删除登录/订阅/加速卡/分享/手机远控等已拆业务依赖的上游单测与 E2E spec，清理对应 i18n key。\n- architecture 策略补齐合并引入模块的边界登记。

* **sync:** 收尾清理失效的 vitest 串行测试清单 ([6d5ffb7](https://github.com/ShiZiMiao/RaspberryCode/commit/6d5ffb7fa706b22a2677f92d4649df100cde5922))


### Refactorings

* **上游依赖:** 删除反馈社群、OAuth 登录与账号 Provider 体系 ([558632a](https://github.com/ShiZiMiao/RaspberryCode/commit/558632a51ab52f3f1079db597bae1e7ba0942db6))
  * 删除用户社群/问题上报/产品需求入口及 feedback 服务、UI、E2E 与文档
  * 删除 OAuth 登录服务、回调桥、deep link 路由、UI 登录态与相关测试
  * 删除 zhipu-account 访问类型与 Account Provider 子系统
  * 删除 CLI Start Plan busy 重试与 UI Start Plan 额度横幅
  * 删除计量额度链路与 Coding Plan 订阅服务
  * 接入分享链接远控（有效期、附件、权限审批）与分享管理
  * 中立化收尾：字体 CDN 改为显式配置、PDF 元数据去品牌、错误归因去品牌门控
  * 同步更新 spec、架构策略、内置配置、测试与文档

* **chat:** 工具分组对齐上游跨类型摘要分组 ([994e0da](https://github.com/ShiZiMiao/RaspberryCode/commit/994e0dad8285e5a66c9871cebcd2fc4466f9d1d9))
  * 移除 Explore/Terminal/Changes 三个分组设置与旧同类聚合 renderer
  * 接入上游跨类型连续摘要分组（思考 + Explore/Run/Change/Session）
  * 保留本地 CUA 分组、消息编辑/回退与下一步输入预测
  * 清理旧分组 i18n、测试、E2E 与文档，补齐 CUA 分组中英文文案
  * 修复内置 Provider 测试配置 providerRules 结构

## [3.18.2](https://github.com/ShiZiMiao/RaspberryCode/compare/v0.2.9...v0.3.0) (2026-11-13)

### Chores

* sync ZCode source v3.18.0 ([b95ebaf](https://github.com/ShiZiMiao/RaspberryCode/commit/b95ebaffeab641907b38652f45c1502bd762972d))

* sync ZCode source v3.18.1 ([c590468](https://github.com/ShiZiMiao/RaspberryCode/commit/c5904686ea8341826b3affe5d993d06a134fa779))

* sync ZCode source v3.18.2 ([fec9759](https://github.com/ShiZiMiao/RaspberryCode/commit/fec975905a2abd4c07e35c40d51fa097a2258ec9))
