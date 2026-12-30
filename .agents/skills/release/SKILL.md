---
name: release
description: RaspberryCode 桌面端正式发版（去 rc、构建、门禁、人工验收、打 tag、GitHub Release、四平台 workflow、发布后自查）时使用。包含 0.3.2 实测过的命令顺序、验收动作与已知坑。
---

# RaspberryCode 发版 Runbook

权威规则见 `docs/versioning.md`（版本语义、发版铁律、资产清单）。本 skill 只固化「怎么做」：命令顺序、验收动作、已知坑。发版前先读 `docs/versioning.md` 的「发版检查清单」与「发版铁律」。

## 0. 前置

- 工作区干净、在 `main`、与 origin 同步；先跑 `node scripts/check-workspace-freshness.mjs`
- Node 版本按 `mise.toml`
- `gh auth status` 已登录
- 网络：直连 GitHub/镜像可能被重置；`gh` 通常可用，但 curl 与应用内更新检查可能需要本机代理（如 `127.0.0.1:7897`）

## 1. 版本号与文档

1. `packages/desktop/package.json`（权威）与根 `package.json` 的 `version` 去掉 rc 段：`0.3.2-rc.1` → `0.3.2`
2. `docs/versioning.md` 末尾「变更记录」表追加一行：`| 日期 | 版本 | 类型 | 说明 |`
3. 重新生成构建元数据（**必须**，否则产物仍是 rc 版本号）：

```powershell
pnpm --dir packages/desktop run prepare:build-meta
```

## 2. 构建

```powershell
$env:REMOTE_ASSET_RELEASE_ROOT_URL = "https://github.com/ShiZiMiao/RaspberryCode/releases/download/v<version>"
pnpm --dir packages/desktop run build
pnpm bundle:desktop -- --os win --arch x64
```

- 只跑 electron-builder 不会编译 TS，必须 `build`
- 未设置发布根时 `release:gate` 会拒
- 找不到 cmake 时把 `C:\Program Files\CMake\bin` 加到 PATH

## 3. 门禁与测试

```powershell
pnpm release:gate          # 正式发版不得加 --quick
pnpm verify:pre-push
pnpm test:engineering      # 受影响选择器命中全量时会跳过，需显式补跑
```

若出现以下失败，先确认是否为存量问题（与发版改动无关时在报告中如实说明）：Windows 符号链接 EPERM、E2E JWT 白名单、E2E case manifest 路径。

## 4. 人工验收（电脑控制，不可跳过）

### 4.1 干净安装

- 卸载旧版 → 安装 `packages/desktop/dist/RaspberryCode-<version>-win-x64.exe`
- 关于页版本号正确；开始菜单 + 桌面快捷方式存在且能启动
- 新建对话收到回复；终端执行命令；右栏编辑文件并保存；设置页、插件/MCP/技能入口正常

### 4.2 自动更新（旧版 → 新版）

- 安装上一正式版（优先用本地 `dist` 里的旧安装包，避免重新下载）
- 设置 → 常规 → 检查更新 → 下载 → 「重启以更新」→ 安装器 → 重启 → 关于页显示新版本
- 检查更新报 `ERR_CONNECTION_RESET` 时：临时启用系统代理（`ProxyEnable=1`），完成后恢复为 `0`

### 4.3 远端 Source Server 升级

- 远端项目显示「需要更新」→ 更多 → 更新远端（或 设置 → 远程设备 → 更新远端）
- 完成后设备状态「已连接」、版本为新版本

### 验收坑

- 「关闭窗口时隐藏到托盘」开启时，关窗不会退出进程，安装器会卡在「RaspberryCode 正在运行」对话框；先 `Get-Process -Name RaspberryCode | Stop-Process -Force`，或点对话框「确定」
- 安装器进度条长时间不动时，检查是否有隐藏的 owned popup 对话框

## 5. 提交、tag、推送

```powershell
git add -A
git commit -m "chore(release): 准备 <version> 发版"
git push origin main
git tag v<version>
git push origin v<version>
```

## 6. Draft Release + 四平台构建

```powershell
gh release create v<version> --repo ShiZiMiao/RaspberryCode --draft --title "RaspberryCode v<version>" --notes-file <notes.md>
gh workflow run build-windows.yml --repo ShiZiMiao/RaspberryCode -f tag=v<version>
gh workflow run build-macos.yml --repo ShiZiMiao/RaspberryCode -f tag=v<version>
gh workflow run build-linux.yml --repo ShiZiMiao/RaspberryCode -f tag=v<version>
gh workflow run build-server-assets.yml --repo ShiZiMiao/RaspberryCode -f tag=v<version>
```

- Release 标题固定为 `RaspberryCode v<version>`，与 tag `v<version>` 区分；v0.3.2 及之前也使用该格式
- 先 draft 再发布，避免用户看到不完整版本
- 轮询：`gh run list --repo ShiZiMiao/RaspberryCode --limit 4`
- 单个 job 被取消（常见 macOS arm64）：`gh run rerun <run-id> --failed`
- 资产齐全后发布：`gh release edit v<version> --draft=false`

### 发布说明模板（必须包含下载地址）

Release 页共有 20+ 个文件，普通用户分不清该下载哪个。`<notes.md>` 顶部**必须**包含「下载地址」部分，按平台与架构列出六个面向用户的安装包直链；其余 `.blockmap`、`.zip`、`latest*.yml`、`raspberrycode-server-*`、`source-server-release.json` 是自动更新或远端升级用资产，不要列进下载地址。

```markdown
## 下载地址

- Windows x86_64：[RaspberryCode-<version>-win-x64.exe](https://github.com/ShiZiMiao/RaspberryCode/releases/download/v<version>/RaspberryCode-<version>-win-x64.exe)
- Windows ARM64：[RaspberryCode-<version>-win-arm64.exe](https://github.com/ShiZiMiao/RaspberryCode/releases/download/v<version>/RaspberryCode-<version>-win-arm64.exe)
- macOS Intel (x86_64)：[RaspberryCode-<version>-mac-x64.dmg](https://github.com/ShiZiMiao/RaspberryCode/releases/download/v<version>/RaspberryCode-<version>-mac-x64.dmg)
- macOS Apple Silicon (ARM64)：[RaspberryCode-<version>-mac-arm64.dmg](https://github.com/ShiZiMiao/RaspberryCode/releases/download/v<version>/RaspberryCode-<version>-mac-arm64.dmg)
- Linux x86_64：[RaspberryCode-<version>-linux-x86_64.AppImage](https://github.com/ShiZiMiao/RaspberryCode/releases/download/v<version>/RaspberryCode-<version>-linux-x86_64.AppImage)
- Linux ARM64：[RaspberryCode-<version>-linux-arm64.AppImage](https://github.com/ShiZiMiao/RaspberryCode/releases/download/v<version>/RaspberryCode-<version>-linux-arm64.AppImage)

## 更新内容

...
```

必须存在的资产（详见 `docs/versioning.md` 第 9 项）：

- `latest.yml` / `latest-linux.yml` / `latest-mac.yml`
- Windows x64/arm64 exe + blockmap；macOS x64/arm64 dmg + zip + blockmap；Linux x86_64/arm64 AppImage
- 六个 `raspberrycode-server-*` + `source-server-release.json`

## 7. 发布后自查

```powershell
gh release view v<version> --json isDraft,isPrerelease,publishedAt
gh release download v<version> --pattern "latest*.yml" --dir <tmp> --clobber
```

- 三份 latest 的 `version` 与 tag 一致，`size`/`sha512` 与实际资产匹配
- 镜像 atom 含新 tag，`releases/latest` 跳转到新 tag（直连被重置时用 `curl -x <proxy>`）
- `source-server-release.json` 的 version 与六平台 sha256 正确

## 8. 已知坑速查

| 现象                                  | 处置                                                  |
| ------------------------------------- | ----------------------------------------------------- |
| 产物版本号仍是 rc                     | 改版本后重跑 `prepare:build-meta`                     |
| `release:gate` 报 audit-neutrality P0 | 注释/文档里出现上游产品名，改成中性描述               |
| 安装器卡在「正在运行」                | 关闭到托盘导致进程未退出，强制结束 RaspberryCode 进程 |
| 更新检查 `ERR_CONNECTION_RESET`       | 直连被重置，临时启用系统代理后重试，完成后恢复        |
| macOS arm64 job cancelled             | `gh run rerun <id> --failed`                          |
| `gh release download` 中断            | 用本地 `dist` 旧安装包，或 `curl -C -` 续传           |
| 远端连接报版本过低                    | 正常门禁；点「更新远端」升级 Source Server            |
