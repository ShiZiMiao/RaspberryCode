# 版本号与发版约定

本文件是 RaspberryCode 版本号分配的**唯一事实来源**。发版、改版本号前先读这里。

## 版本号语义

版本形如 `MAJOR.MINOR.PATCH`（`x.y.z`），当前 `0.1.0`。**本项目的三段位含义与 semver 常规不同**，
按「变更来源」而非「API 破坏性」划分：

| 位 | 触发条件 | 例子 |
| --- | --- | --- |
| **MAJOR** `x.0.0` | **仅当用户明确要求**。不得自行判断或提议 | `1.0.0` |
| **MINOR** `0.x.0` | **同步上游 ZCode 更新**（merge upstream） | `0.1.0` → `0.2.0` |
| **PATCH** `0.0.x` | **自有小更新**（功能、修复、优化、品牌调整） | `0.1.0` → `0.1.1` |

### 细则

1. **默认每次发版自增 PATCH 位 1**。即没有特别说明时，发版就是 `0.0.x + 1`。
2. **同步上游归零 PATCH**：同步上游时 MINOR +1、PATCH 归 0。
   例：`0.3.7` 同步上游 v3.18 → `0.4.0`（不是 `0.4.7`）。
3. **MAJOR 必须由用户明确说明**才会变动。任何情况下不得自动升 MAJOR，
   也不要在对话里「建议」升 MAJOR 后直接执行。
4. 一次发版只升一位，不跳号（除同步上游的 PATCH 归零）。

## 未发版的进行中版本用 `-rc.N`（用户 2026-11-24 明确要求）

**功能已完成但尚未正式发版**的版本号必须带 rc 预发布段，形如 `0.2.8-rc.1`。

```text
0.2.8          ← 正式发版时才是这个
0.2.8-rc.1     ← 开发期、功能已完成但未发版
0.2.8-rc.2     ← 同版本内又攒了一批功能/修复
```

规则：

1. **进入开发就先挂 rc**：一旦确定这一版的目标版本号（如 `0.2.8`），
   立刻写成 `0.2.8-rc.1`，而不是先写 `0.2.8` 再等发版。
   避免「本地版本号看起来已发版、实际没有」的混淆。
2. **同版本内追加功能递增 rc 序号**：`-rc.1` → `-rc.2`，不新增 PATCH。
   PATCH 只在**正式发版**时按上面的语义递增。
3. **正式发版时去掉 rc 段**：`0.2.8-rc.3` → `0.2.8`，这是唯一一次把 rc 去掉的时机。
4. **rc 版本号不得上传到 GitHub Release，也不得打 `v*` tag**。
   发版动作只对无 rc 的正式版本执行。

### 为什么 rc 绝不能发到 GitHub（实测依据，不是保守假设）

`releases.atom` **不会**因为某个 release 被标记为 pre-release 就排除它——
实测 `electron/electron` 的 `v46.0.0-alpha.13` 等 prerelease 条目就在 atom 里。
而我们的 `GitHubProvider` 没有显式设置 `allowPrerelease`，完全依赖 electron-updater
的默认逻辑：**正式版用户的 `allowPrerelease=false`，直接取 atom 第一条**。

推演结果（`v0.2.8-rc.1` 若进入 atom 首位）：

| 当前版本 | 行为 | 后果 |
| --- | --- | --- |
| `0.2.7`（正式） | 取 atom 第一条 = `v0.2.8-rc.1` | **RC 直接被推给全部普通用户** |
| `0.2.8`（正式） | 指向 rc.1，但 semver 判定为降级 | 每次检查多走一轮「发现→拒降级」 |
| `0.2.8-rc.1` | 同 channel 匹配到 rc.1 | 正常 |
| `0.2.8-rc.1`（rc tag 已删） | 无同 channel 条目 | `ERR_UPDATER_NO_PUBLISHED_VERSIONS` |

结论：rc 只作为**本地开发期的版本标记**（用于区分「已改版本号但未发版」），
不参与任何分发。这样零风险，且不需要改 `allowPrerelease`。

### rc 构建自己点「检查更新」会报错，这是预期

rc 版本运行时 `allowPrerelease` 被 electron-updater 自动置为 `true`，
channel 取 `rc`；而 atom 里没有任何 `rc` 条目（rc 不上传），
于是所有条目都不满足 `isNextPreRelease`，最终抛
`ERR_UPDATER_NO_PUBLISHED_VERSIONS`，UI 显示「检查更新失败」。

**这不是缺陷，不要为此加兜底分支**：rc 是开发版，本就不该给自己推更新。
测试 rc 构建时看到这条报错属正常现象。等改成正式版本号并发布后，该行为自动消失。

## 版本号写在哪

发版版本由 **`packages/desktop/package.json` 的 `version`** 决定（electron-builder 据此生成
安装包名与 `latest.yml`）。同步修改：

- `packages/desktop/package.json` → `version`（**权威来源**）
- 根 `package.json` → `version`（保持一致）
- Git tag：`v<version>`（与 `version` 严格一致，自更新据此比对）

**rc 版本不打 tag**：`v0.2.8-rc.1` 这种 tag 一律不创建（见上一节）。
本地 `version` 可以是 rc，但 Git 上的 `v*` tag 只对应正式版本。

**不要改** `apps/raspberrycode-cli/package.json` 的版本（`private: true`，跟随上游 ZCode 版本线，
与产品发版无关）。

## 发版铁律：未全面测试禁止发版

**用户 2026-11-13 明确要求。** 这不是建议，是准入门槛。

发版前必须过 `node scripts/release-gate.mjs`（`pnpm release` 已内置该前置步骤，
`release:raw` 才是裸 release-it）。该脚本自动判定版本一致性、产物内容、三份资产；
**但它无法替代真实安装与功能点验**，脚本末尾会打印人工确认清单，逐项做完才算通过。

历史教训（四次都是用户先发现）：
- `0.2.0` / `0.2.1`：更新下载功能实际不可用（镜像重定向装错 session）。
- `0.1.0` / `0.2.0`：装完没有开始菜单与桌面快捷方式。
- `0.2.5`：**远程连接（SSH）全部不可用**。构建时未设置远程资产发布根，安装包里没有
  Source Server 下载地址，连接时报「Unable to resolve Source Server release descriptor」。
  已加两道防线：`release-gate.mjs` 强制检查产物内是否存在远程资产发布根；
  发版清单第 7 项要求实测远程连接。
- `0.2.7`：**远程连接再次全部不可用，但根因与 0.2.5 相反**——发布根存在且正确，
  错在**拼接**：`tsup` 注入的是已带 tag 的完整根
  （`.../releases/download/v0.2.7`），而 `main/remoteCdn.ts` 又无条件追加了一次版本，
  拼出 `.../download/v0.2.7/0.2.7`（实测 404，正确路径 200）。
  0.2.5 的防线（判「根是否存在」）对此完全无效，因为它判的是存在性不是可用性。
  已修：判定收敛为 server 侧唯一实现 `isReleaseRootAlreadyVersioned`，main 侧复用；
  `release-gate.mjs` 增加「根不得自带重复版本段」+ 发版前真实拉一次 descriptor。
  另暴露一个流程缺陷：0.2.6 的远程连接验证项当时是**未验**状态，等于这条链路从未真跑过。

**判「根存在」永远不等于「根可用」。** 每当远程资产链路的注入形态或消费侧拼接改动，
必须真实连一次远端。

## 远程连接（Source Server）发布要求

远程连接的可用性**不只看 Desktop 版本**，还依赖两件事同时成立：

1. **安装包内有可访问的远程资产发布根**。构建时必须注入其一：
   - `REMOTE_ASSET_RELEASE_ROOT_URL`：完整 URL 根，用于 GitHub Release 这类托管形态
     （形如 `https://github.com/<owner>/<repo>/releases/download/v<version>`）；
   - `CDN_DOMAIN` + `OSS_PATH_PREFIX`：自建 CDN/OSS 形态。
   两源皆空时产物内没有发布根，远程连接必然失败——`release-gate.mjs` 会直接拒绝发版。
2. **该发布根下有当前版本的 `source-server-release.json` 与六个平台归档**
   （`linux-x64` / `linux-arm64` / `darwin-x64` / `darwin-arm64` / `win32-x64` / `win32-arm64`；
   win32 为 `.zip`，其余为 `.tar.gz`）。
   生成入口：`pnpm --filter @raspberrycode/server-cli run stage:remote-assets`
   （只做 Linux 时加 `--linux`），产物落在 `packages/desktop/mock-cdn/releases/<version>/`，
   发版时需随 Release 一起上传。

> `minCompatibleVersion` 默认回退为当前 `productVersion`，语义是「只承诺同版本兼容」。
> 因此**每发一个新版本，旧版本的远端都必须能升级到新版本**，否则远端会被判为必须升级却无包可下。
> 这条前提成立的条件就是上面的第 1、2 点都做到。

### GitHub Release 托管时的完整发版步骤

```bash
# 1. 生成远程资产（约 17 分钟；Linux 加 --linux，全平台约 350MB）
pnpm --filter @raspberrycode/server-cli run stage:remote-assets

# 2. 构建时注入发布根，指向本版本的 Release 下载目录
REMOTE_ASSET_RELEASE_ROOT_URL=https://github.com/ShiZiMiao/RaspberryCode/releases/download/v<version> \
  pnpm --dir packages/desktop run build

# 3. 打包后把远程资产一并上传到同一个 Release
gh release upload v<version> --repo ShiZiMiao/RaspberryCode \
  packages/desktop/mock-cdn/releases/<version>/source-server-release.json \
  packages/desktop/mock-cdn/releases/<version>/raspberrycode-server-*

# 4. R2 同步为后续备选，当前不需要执行；发版后自建镜像会自动代理 GitHub Release。
```

### 下载镜像

**客户端自更新**与**远程资产下载**是两条链路，**共用同一个默认镜像前缀**：

| 链路 | 实现 | 覆盖范围 |
| --- | --- | --- |
| 客户端自更新 | `packages/desktop/src/main/autoUpdate/updateMirror.ts` | `github.com/<o>/<r>/**` 全站（含 `releases.atom`） |
| 远程资产 | `packages/server/src/remote/remoteAssetCdn.ts` 的 `withGithubMirror` | `releases/download/...` |

**默认镜像的唯一事实源**：`packages/shared/src/client-update/contract.ts` 的
`DEFAULT_UPDATE_MIRROR_PREFIX`（`https://ghm.shizimiao.cc.cd/`）。两边都从这里取，改一处即两边生效。

当前默认源是**自建 Oracle nginx 镜像**（2026-12-14 已升级）：

- `releases.atom` 直接 200，`Cache-Control: public, max-age=120`，命中服务端缓存时 `X-Mirror-Cache: HIT`；
- `releases/latest` 对 `Accept: application/json` 直接 200 返回 JSON（含 `tag_name`），`max-age=60`；
- `latest*.yml` / `source-server-release.json` 直接 200，`max-age=120`；
- release 资产直接 206/200，`Cache-Control: public, max-age=31536000, immutable`；
  元数据与 blockmap 命中 `X-Mirror-Cache: HIT`，大资产当前为 `STREAM`（未落盘缓存）。

GitHub Releases 继续发布，作为发布事实源、手动下载页与直连兜底。

镜像形态是**路径式**：`https://<mirror>/<owner>/<repo>/...`，即保留 GitHub 路径、只替换源站。
它与早期的「前缀 + 完整原 URL」（`https://<mirror>/https://github.com/...`）互不兼容，
后者打到路径式镜像会 404。

为什么要共用：两条链路是两个包、两个进程、两套网络栈（前者走 Electron `webRequest`，
后者走 Host 子进程 undici，`Session.setProxy` 影响不到它），代码无法复用，
但面对的是同一个网络问题、同一批镜像。各维护一份必然出现
「客户端已切到新镜像、远程升级还在用旧镜像」的错位。

共同语义是**镜像在前、直连兜底在后，绝不把镜像作唯一候选**。
客户端自更新的回退链路固定为 `mirror → direct → manual`。

镜像失效时用户可在设置里覆盖 `updateMirrorPrefix`（空串 = 只走直连），
无需发版；覆盖值同样必须是路径式镜像根。不再维护发版前探测与候选列表。

R2 作为后续备选：`scripts/publish-r2.mjs` 已预留（生成 `releases.atom` / `releases/latest`
并同步资产），当前未启用；接入时把默认常量切到 R2 自定义域即可。

## 发版检查清单

> 操作级命令、验收动作与已知坑见 [发版 Runbook](../.agents/skills/release/SKILL.md)。

1. 确认变更类别 → 决定升哪一位（见上表）。
2. **去掉 rc 段**：`0.2.8-rc.3` → `0.2.8`。同时改
   `packages/desktop/package.json` 与根 `package.json` 的 `version`。
   这是唯一一次移除 rc 的时机；发版后不得再出现 rc 段。
3. **重新生成构建元数据**：`pnpm --dir packages/desktop run prepare:build-meta`。
   跳过这步会打出旧版本号的包 —— `extraMetadata.version` 读的是
   `out/metadata/build-meta.json` 缓存，不是 package.json。
   **从 rc 改成正式版号后必须重跑**，否则产物里仍是 rc 版本号。
4. **完整构建**：`pnpm --dir packages/desktop run build`（= 运行时资产 +
   build-meta + `run-production-build.mjs` 真正编译）。
   **只跑 electron-builder 不会编译 TS**，会拿旧 `out/` 打包。
   构建前必须设置远程资产发布根（见上一节），否则门禁会拒。
5. 跑门禁：`pnpm release:gate`（含 typecheck / lint / audit-neutrality）。
   `--quick` 会跳过自动门禁，仅用于查产物一致性，
   **正式发版必须无 `--quick` 跑一次**。
6. 构建安装包（见项目记忆的打包定式）。
7. **真实安装与升级实测**（不可跳过）：
   - 卸载旧版 → 装新版 → 版本号正确
   - 开始菜单 + 桌面快捷方式存在且能启动
   - 旧版 → 检查更新 → 下载 → 安装 → 重启 → 版本号变新
8. **主要功能以用户视角逐项点过**：新建对话收发消息、文件编辑、终端、
   设置页、MCP/技能/插件、自动化。UI 改动必须看真实截图。
9. 打 tag `v<version>` 并推送；创建 GitHub Release，**标题统一为 `RaspberryCode v<version>`**，**必须上传以下资产**（发布说明顶部必须包含「下载地址」部分，按平台与架构列出 Windows/macOS/Linux 的 x86_64 与 ARM64 六个用户安装包直链，其余更新/远端资产不列入；模板见 [发版 Runbook](../.agents/skills/release/SKILL.md)）：
   - Windows：`RaspberryCode-<version>-win-x64.exe`、`RaspberryCode-<version>-win-x64.exe.blockmap`（差量更新用）；ARM64 另发 `RaspberryCode-<version>-win-arm64.exe` 与 `.blockmap`；两个架构的 `latest.yml` 合并成一份（electron-updater 按文件名里的 `x64` / `arm64` 选择安装包）
   - macOS：`RaspberryCode-<version>-mac-x64.dmg`、`RaspberryCode-<version>-mac-arm64.dmg`，以及自动更新所需的 `RaspberryCode-<version>-mac-<arch>.zip`、`.zip.blockmap` 和合并后的 `latest-mac.yml`
   - Linux：`RaspberryCode-<version>-linux-<arch>.AppImage`，以及合并后的 `latest-linux.yml`（双架构共用）
   - Source Server：`source-server-release.json` 与六个平台 `raspberrycode-server-*`（win32 为 `.zip`，其余 `.tar.gz`）
10. 发布后自查：`latest.yml` 里的 `version` 与 tag 一致、`sha512` 与实际文件匹配；
    镜像上 `releases.atom` 的 tag 与 `releases/latest` 的 `tag_name` 一致。

> 自更新链路依赖 Windows 双架构 exe、blockmap 与合并后的 `latest.yml` 齐全。缺 `.blockmap` 会退化为整包下载（功能不受影响）；
> 缺 `latest.yml` 则**完全无法检查更新**。R2 同步为后续备选，当前不需要执行。

### macOS DMG 构建（GitHub Actions）

macOS DMG 只能在 macOS 上构建，Windows 发版机无法产出。仓库提供
[`.github/workflows/build-macos.yml`](../.github/workflows/build-macos.yml)：

1. 在 GitHub Actions 手动触发 `Build macOS DMG`，填入要发布的 tag（如 `v0.3.1`）。
   如果该 tag 之后有必须随包发布的构建修复，可把 `ref` 填成 `main`（默认与 tag 相同）。
2. workflow 在 `macos-15-intel`（x64）与 `macos-15`（arm64）上分别执行
   `pnpm bundle:desktop -- --os mac --arch <arch>`，构建时注入
   `RASPBERRYCODE_ENV=production` 与 `REMOTE_ASSET_RELEASE_ROOT_URL`。
3. 两个架构各自产出的 `latest-mac.yml` 会合并成一份（electron-updater 按文件名中的
   `arm64` 过滤 files），随后连同 DMG、zip、blockmap 一起上传到该 Release。

当前 workflow 产出**未签名 DMG**。用户首次打开需右键「打开」，或执行：

```bash
sudo xattr -rd com.apple.quarantine /Applications/RaspberryCode.app
```

需要签名与公证时，按 [macOS DMG 签名与公证](desktop/macos-dmg-signing-notarization.md)
配置 Apple 凭据后再启用 `RASPBERRYCODE_ENABLE_MAC_SIGN=1`。

### Linux 客户端与 Windows 构建（GitHub Actions）

- `Build Linux Client`：在 `ubuntu-latest`（x64）与 `ubuntu-24.04-arm`（arm64）上构建
  AppImage（Release 只发 AppImage，deb/rpm/pacman 需要时用
  `RASPBERRYCODE_LINUX_TARGETS` 显式开启），两个架构的更新清单合并成一份
  `latest-linux.yml`。客户端 updater 已把 Linux channel 前缀固定为 `-linux`，
  arm64 也读这份清单，再按文件名中的 `arm64` 选择对应 AppImage。
  runner 标签只是构建机镜像，产物目标仍是 `linux-x64` / `linux-arm64`。
- `Build Windows Client`：在 `windows-2022` 上构建 x64 与 arm64 两个 NSIS 安装包，
  两个架构的 `latest.yml` 合并成一份；electron-updater 按文件名里的 `x64` / `arm64`
  选择对应安装包，因此双架构都能增量更新。
- `Build Source Server Assets`：在 `windows-2022` 上构建六个平台的 Source Server 归档
  （linux/darwin/win32 × x64/arm64），win32 使用 zip，其余使用 tar.gz；
  产物包含 `source-server-release.json` 与六个 archive。

三个 workflow 都支持 `tag`、`ref`、`upload` 输入，用法与 macOS workflow 一致。

## 变更记录

| 日期 | 版本 | 类型 | 说明 |
| --- | --- | --- | --- |
| 2026-11-09 | `0.1.0` | 首个版本 | 公开发布 |
| 2026-11-12 | `0.2.0` | MINOR（同步上游） | 同步 ZCode v3.17.2；另含自更新下载镜像三级回退、E2E 锁清理修复、dev 端口改 6174、版本约定确立 |
| 2026-11-13 | `0.2.1` | PATCH（自有修复） | 修复自更新下载链路：镜像重定向改到 updater 自己的 partition session、按阶段切换代理（镜像直连／直连走系统代理）、检查阶段失败也可降级且降级路线不再被重复错误重置；补齐 Electron 44 剪贴板 API |
| 2026-11-13 | `0.2.2` | PATCH（自有修复） | 修复 Windows 安装后不创建快捷方式：安装段强制重置 keepShortcuts，避免重装/升级时开始菜单与桌面快捷方式被清空 |
| 2026-11-17 | `0.2.3` | PATCH（自有修复） | 修复 Windows 无符号链接权限时无法出包；「检查更新」加超时兜底与失败反馈；回收未完成握手的任务占位行；renderer 跨 HMR 复用单一 React root；任务右键菜单新增删除；上下文来源占比与模型用时统计 |
| 2026-11-17 | `0.2.4` | PATCH（品牌） | 产品图标更换为粉彩透明版（树莓 + 绿叶 + 星环）：全部槽位透明无背板；启动动画、标题栏、关于弹窗、DMG 安装背景同步 |
| 2026-11-18 | `0.2.5` | PATCH（自有功能） | 输入框「增强提示词」（三态 idle/pending/undo，走 workspace/generateText）；轮尾「重新生成」入口与本轮用量 chip（`turnHeader.usage`，live/cold 双路径归约，缺席不落 0） |
| 2026-11-27 | `0.2.10` | PATCH（自有修复） | 默认更新镜像切换为自建 `https://ghm.shizimiao.cc.cd/`，并改为路径式拼接（`https://<mirror>/<owner>/<repo>/...`）；客户端自更新与远程资产下载同步生效，直连兜底不变 |
| 2026-11-30 | `0.3.0` | MINOR（同步上游） | 工具分组对齐上游跨类型连续摘要分组：移除 Explore/Terminal/Changes 三个分组设置与旧同类聚合 renderer，接入思考 + Explore/Run/Change/Session 摘要统计；保留本地 CUA 分组、消息编辑/回退与下一步输入预测；清理旧分组 i18n、测试、E2E 与文档 |
| 2026-12-08 | `0.3.1` | PATCH（自有小更新） | 新增跨项目全局记忆与远程同步；CUA 零打扰策略与独立桌面 Beta 预览标签页；粉彩 1.1 图标（叶片降饱和）；代码块主题跟随界面主题、深色表头对比度与 CSV 预览彩虹列；Token 用量缓存归因口径统一；任务栏未读角标恢复本次运行基线；取消自定义服务端点与更新源仓库设置；预留 R2 发布同步脚本 |
| 2026-12-15 | `0.3.2` | PATCH（自有功能） | 右栏文件区编辑对标 WorkBuddy：文本/代码原地编辑与手动保存、revision 冲突与外部修改提示、文件树新建/重命名/删除/上传、Markdown Lexical 可视化编辑（含 GFM 表格，图片/HTML/frontmatter 等回退源码）、选区「AI 编辑」复用 code comment 链路、文件内查找、手机远控只读；支持 Windows 原生远端 Source Server 连接并修复 daemon 启动/上传与停止/重启版本门禁；修复取消下载按钮无效、镜像慢速时自动切直连；发版链路补齐六平台服务端资产与 Linux/Windows 双架构构建 |
| 2026-12-22 | `0.3.3` | PATCH（自有功能） | 插件市场改为官方/社区分段并接入 ZCode 市场（社区分段按第三方市场 tab 展示、支持添加市场源、识别 `.zcode-plugin` 清单）；移除 image-search 与 raspberrycode-site 内置插件；模拟器插件新增安装 provider 与图标；支持自定义供应商图标与双击重命名；所有用户消息可编辑回退并二次确认级联撤销；支持自定义上下文压缩阈值并按模型覆盖；界面缩放迁入设置页外观；自动化与插件市场顶栏补充帮助与窗口控制按钮；修复 WebFetch 项目授权域名规则、重新生成回放旧权限模式、远端凭据被拒自动重新注册与自动恢复残留失败记录；发布构建注入分享注册 token 并加发版门禁 |
| 2026-12-25 | `0.3.4` | PATCH（自有功能） | 远程 workspace 定时任务改由远端 daemon 常驻调度（本地不再代跑远端任务，自动化编辑页支持选择远程项目）；队列项与待引导项支持双向投递切换（队列面板可切换投递方式，运行时新增 steering 方法） |
| 2026-12-30 | `0.3.5` | PATCH（自有功能） | 优化下一步输入预测质量与交互（上下文改为最近 8 轮并附带工具活动与文件变更摘要，候选收敛为 1–3 条且允许不展示，桌面建议条默认只展示 1 条并可展开/收起/忽略）；缓存官方插件 seed 文件摘要缩短启动同步耗时 |
