# Windows 原生远程支持（Spec）

## 背景

Desktop 的 SSH 远程连接走 R3 Source Server 链路：
`SourceServerConnectionManager → SourceServerTransportAdapter → probe / installOrUpdate / ensureDaemon / openChannel / exec`。
该链路此前只支持 POSIX shell：

- `SSHBackend.detect()` 只执行 `uname` 探测；
- `probeSourceServer`、`transportAdapter`、`sourceServerReleaseDownload` 全部硬编码 `/bin/sh`、`mkdir -p`、`tar -xzf`、`chmod`、`$HOME`；
- `assertSupportedRemoteEnvironment` 直接拒绝 `win32`；
- Desktop 的 `sourceServerReleaseResolver` 只接受 `linux` / `darwin`。

WSL 与 Docker 不受影响：它们运行 Linux 环境，继续走现有 linux archive 与 POSIX 命令。

## 目标

SSH 直连 Windows 10/11（x64 / arm64）时，可以完成：

1. 远端环境探测（Windows + 架构）；
2. 上传并解压 win32 Source Server archive；
3. 启动 `raspberrycode-server` daemon 并完成握手；
4. 断开、重连、升级行为与 POSIX 远端一致。

## 非目标

- 不改变 WSL / Docker / Linux / macOS 的现有行为；
- 不要求 Windows 远端安装 Git Bash、MSYS2 或 WSL；
- 不改造 legacy `connectRemote` / `deployServer` 散资产部署链（Desktop 已不使用）；
- 不在本阶段支持 Windows 原生远程的自动更新（客户端更新与远端 server 升级分开处理）。

## 设计

### 1. 平台探测

`SSHBackend.detect()` 先执行现有 POSIX 探测（`uname -s` / `uname -m` / `/proc/sys/kernel/ostype`）。
若探测命令失败或返回空，再执行 PowerShell 探测（`-EncodedCommand`，避免 cmd/PowerShell 默认 shell 的引号差异）：

```powershell
Write-Output 'platform=win32'
Write-Output ('arch=' + [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture)
```

返回 `{ platform: "win32", arch: "x64" | "arm64" }`。探测结果缓存在 backend 上，后续 `exec` 按该结果选择 shell 策略。

### 2. RemoteShellStrategy

新增 `RemoteShellStrategy`（`packages/server/src/remote/remoteShellStrategy.ts`），由 backend 暴露：

```ts
interface RemoteShellStrategy {
  kind: "posix" | "windows";
  nodeBinaryName: "node" | "node.exe";
  launcherRelativePath: string; // bin/raspberrycode | bin\raspberrycode.cmd
  wrapCommand(command: string): string;
  quoteArg(value: string): string;
  quotePath(path: string): string;
  joinPath(...parts: string[]): string;
  dirname(path: string): string;
  basename(path: string): string;
  resolveHomePath(path: string, homeDir: string): string;
  homeDirProbe(): string;
  existsProbe(path: string): string;
  readFile(path: string): string;
  mkdir(dir: string): string;
  remove(path: string, options?: { recursive?: boolean }): string;
  move(source: string, target: string): string;
  chmodExecutable(path: string): string; // Windows no-op
  restoreExecutableBits(dir: string): string; // Windows no-op
  extractArchive(archive: string, targetDir: string): string;
  launchCli(serverRoot: string, args: string[]): string;
}
```

- `PosixShellStrategy`：现有 `/bin/sh -c`、`mkdir -p`、`mv -f`、`chmod +x`、`tar -xzf` 行为保持不变。
- `WindowsShellStrategy`：统一用 `powershell -NoProfile -NonInteractive -EncodedCommand <base64>` 包裹；命令映射：
  - `mkdir` → `New-Item -ItemType Directory -Force`
  - `move` → `Move-Item -Force`
  - `remove` → `Remove-Item -Recurse -Force`
  - `chmod` → 空操作
  - `extractArchive` → Windows 10+ 自带 `tar.exe -xf`（bsdtar 同时支持 zip 与 tar.gz）
  - `launchCli` → `& "<serverRoot>\bin\raspberrycode.cmd" <args>`
  - `quotePath` 把 `~/` 展开为 `$env:USERPROFILE\...`

`SSHBackend.exec()` / `execSimple()` 不再硬编码 `buildPosixShellExecCommand`，改为 `strategy.wrapCommand(command)`。
`WSLBackend` / `DockerBackend` 不实现 `shellStrategy`，统一按 `PosixShellStrategy` 处理。

### 3. Source Server 链路

- `probeSourceServer`：Windows 分支用 PowerShell 读取 `$env:USERPROFILE`、`current.json`、`run/status.json`、`run/ingress-token`，输出同样的 marker 段；
- `transportAdapter.installRelease`：Windows 分支用 PowerShell 完成 staging 清理、`tar.exe` 解压、`bin\raspberrycode.cmd update --from-archive`；
- `ensureDaemon` / `openChannel` / `exec`：通过 `strategy.launchCli` 启动 `bin\raspberrycode.cmd`；
- `sourceServerReleaseDownload`：Windows 分支用 `curl.exe` + `Get-FileHash` 校验；
- `remoteAssetPreflight`：Windows 分支检查 `tar.exe` 与 `curl.exe`。

### 4. 平台准入

- `assertSupportedRemoteEnvironment` 不再拒绝 `win32`；
- Desktop `sourceServerReleaseResolver` 接受 `win32-x64` / `win32-arm64`；
- `SOURCE_SERVER_RELEASE_TARGETS` 已包含六个 target（Phase 1 完成）。

### 5. 路径与命令

- 远端路径统一由 `resolveRemoteServerBase` 返回 `~/.raspberrycode/server`；
- Windows 下由 strategy 展开为 `$env:USERPROFILE\.raspberrycode\server`；
- 所有路径参数经 `strategy.quotePath` 处理，避免空格与反斜杠转义问题。

## 状态所有者

| 状态 | 所有者 |
| --- | --- |
| 远端平台与架构 | `SSHBackend.detect()` 缓存 |
| shell 策略 | backend 实例（SSH 按探测结果，WSL/Docker 固定 POSIX） |
| Source Server archive 选择 | `source-server-release.json` + `platformArch` |
| daemon 生命周期 | 远端 `raspberrycode-server` CLI（与 POSIX 相同） |

## 验收场景

1. SSH 连接 Windows 11 x64，首次连接自动部署并进入工作区；
2. SSH 连接 Windows 11 arm64，同上；
3. 断开后重连，版本一致时跳过部署；
4. 远端升级：旧版本 server 被新版本替换，握手版本正确；
5. WSL / Docker / Linux / macOS 远端回归通过。

## 分阶段

1. **Phase 1（已完成）**：win32 archive 构建与发布、descriptor 扩展、release gate 更新。
2. **Phase 2（已完成）**：平台探测 fallback、`RemoteShellStrategy`、Source Server probe / install / daemon / channel / exec 的 Windows 分支、平台准入。
3. **Phase 3（已完成本机回归）**：Windows 11 x64 本机 + OpenSSH Server（22222 端口）真实回归：
   - 首次连接：probe → 上传 zip → `tar.exe` 解压 → `raspberrycode.cmd update --from-archive` → daemon ready；
   - `status --json` 返回 ready；
   - 重连：probe 读到 `daemonStatus`，`ensureDaemon` 复用同一 daemon（`reusedProbeStatus: true`）；
   - ingress channel：`GET /api/server-info` 返回 HTTP 200 与 server info。

### Windows 启动方式

- SSH 会话里 `serve --daemon` 强制跳过 schtasks 注册（`RASPBERRYCODE_SERVER_SKIP_SERVICE_REGISTRATION=1`）：
  Windows 的 `schtasks /SC ONLOGON` 任务在非交互 SSH 会话中不会运行。
- 管理员用户：`RASPBERRYCODE_SERVER_WMI_SUPERVISOR=1` 时用 WMI 创建 Supervisor，进程挂在
  `WmiPrvSE.exe` 下，可跨 SSH 会话存活。
- 标准用户：WMI 创建进程被拒绝，回退到 `fork(detached)`；daemon 仅存活于当前 SSH 会话，
  断开后重连会重新启动 daemon（部署仍按版本跳过）。
- 上传：Windows 走 SFTP + 正斜杠 Win32 路径；PowerShell stdin 流式写入在 4MB 左右会卡住，
  仅作为 SFTP 不可用时的兜底。

