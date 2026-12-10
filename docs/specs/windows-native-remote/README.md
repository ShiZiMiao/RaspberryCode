# Windows 原生远程支持（Spec）

## 背景

当前 remote 模式（SSH / WSL / Docker）只支持 POSIX shell 环境。SSH 直连 Windows 原生主机时：

- `assertSupportedRemoteEnvironment` 直接抛出 `remote-platform-unsupported`；
- Source Server 发布清单只有 `linux-x64` / `linux-arm64` / `darwin-x64` / `darwin-arm64`，没有 win32 archive；
- deploy / connect / lock / agent 部署链路大量使用 `mkdir -p`、`chmod`、`mv`、`tar`、`sh -c` 等 POSIX 命令。

WSL 与 Docker 不受影响：它们运行的是 Linux 环境，继续走现有 linux archive。

## 目标

SSH 直连 Windows 10/11（x64 / arm64）时，可以完成：

1. 远端环境探测（Windows + 架构）；
2. 上传并解压 win32 Source Server archive；
3. 启动 `raspberrycode-server` 并完成握手；
4. 部署 agent / 官方插件 / native search tools；
5. 断开、重连、升级与部署锁行为与 POSIX 远端一致。

## 非目标

- 不改变 WSL / Docker 的现有行为；
- 不要求 Windows 远端安装 Git Bash、MSYS2 或 WSL；
- 不在本阶段支持 Windows 原生远程的自动更新（客户端更新与远端 server 升级分开处理）。

## 设计

### 1. 平台探测

`SSHBackend.detect()` 先执行 POSIX 探测（`uname -s` / `uname -m` / `/proc/sys/kernel/ostype`）。
若探测命令失败或返回空，再执行 PowerShell 探测：

```powershell
$PSVersionTable.PSVersion.ToString()
[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
$env:OS
```

返回 `{ platform: "win32", arch: "x64" | "arm64" }`。探测结果缓存在 backend 上，后续 `exec` 按该结果选择 shell 策略。

### 2. RemoteShellStrategy

新增 `RemoteShellStrategy` 接口，由 backend 持有：

```ts
interface RemoteShellStrategy {
  wrapCommand(command: string): string;
  quoteArg(value: string): string;
  mkdir(dir: string): string;
  move(source: string, target: string): string;
  remove(path: string, options?: { recursive?: boolean }): string;
  chmodExecutable(path: string): string; // Windows no-op
  extractTarGz(archive: string, targetDir: string): string;
  launchNode(serverRoot: string, args: string[]): string;
}
```

- `PosixShellStrategy`：现有 `/bin/sh -c`、`mkdir -p`、`mv -f`、`chmod +x`、`tar -xzf` 行为保持不变。
- `WindowsShellStrategy`：统一用 `powershell -NoProfile -NonInteractive -Command` 包裹；命令映射：
  - `mkdir` → `New-Item -ItemType Directory -Force -Path`
  - `move` → `Move-Item -Force`
  - `remove` → `Remove-Item -Recurse -Force`
  - `chmod` → 空操作
  - `extractTarGz` → Windows 10+ 自带 `tar.exe -xzf`
  - `launchNode` → `& "<serverRoot>\runtime\node.exe" "<serverRoot>\runtime\server-cli.js"`

`SSHBackend.exec()` 不再硬编码 `buildPosixShellExecCommand`，改为 `strategy.wrapCommand(command)`。
`WSLBackend` / `DockerBackend` 固定使用 `PosixShellStrategy`。

### 3. Source Server archive

- `SOURCE_SERVER_RELEASE_TARGETS` 增加 `win32-x64`、`win32-arm64`；
- `stage.ts` 已支持 win32 target（`node.exe`、`.exe` 工具、无 chmod），只需放开 target 列表；
- `stageRemoteAssetsCli.ts` 默认构建六个 target；
- Release 上传 `raspberrycode-server-win32-x64.tar.gz`、`raspberrycode-server-win32-arm64.tar.gz`，并更新 `source-server-release.json`；
- `release-gate.mjs` 的 descriptor 校验同步接受 win32 target。

### 4. 部署锁

`remoteDeployLock.ts` 目前把 POSIX 脚本写到远端再 `sh` 执行。Windows 策略改为：

- 用 PowerShell 脚本实现同样的 `mkdir` 原子锁、owner 文件、stale 清理与心跳；
- 或复用同一套“写脚本文件 + 执行”的流程，脚本内容由 strategy 生成。

### 5. 路径与命令

- 远端路径统一由 `resolveRemoteServerBase` 返回；Windows 下为 `C:\Users\<user>\.raspberrycode\...`；
- 所有路径参数经 `strategy.quoteArg` 处理，避免空格与反斜杠转义问题；
- 不再使用 `posix.dirname` 处理 Windows 路径，改为按 strategy 的路径语义解析。

## 状态所有者

| 状态 | 所有者 |
| --- | --- |
| 远端平台与架构 | `SSHBackend.detect()` 缓存 |
| shell 策略 | backend 实例（SSH 按探测结果，WSL/Docker 固定 POSIX） |
| 部署锁 | `remoteDeployLock.ts` + strategy 生成的脚本 |
| Source Server archive 选择 | `source-server-release.json` + `platformArch` |

## 验收场景

1. SSH 连接 Windows 11 x64，首次连接自动部署并进入工作区；
2. SSH 连接 Windows 11 arm64，同上；
3. 断开后重连，版本一致时跳过部署；
4. 两个客户端同时连接同一 Windows 远端，部署锁串行化，不出现半写 archive；
5. 远端升级：旧版本 server 被新版本替换，握手版本正确；
6. WSL / Docker / Linux / macOS 远端回归通过。

## 分阶段

1. **Phase 1（可独立发布）**：win32 archive 构建与发布、descriptor 扩展、release gate 更新。
2. **Phase 2**：平台探测 fallback、`RemoteShellStrategy`、部署锁、server 启动。
3. **Phase 3**：agent / 官方插件 / native search tools 部署、source server probe、真实 Windows 主机 E2E。

Phase 2/3 需要一台可 SSH 的 Windows 10/11 主机做真实回归；没有该环境时只能做命令构建单测，不能宣称支持完成。
