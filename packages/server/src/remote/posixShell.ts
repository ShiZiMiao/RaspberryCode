import { posix, win32 } from "node:path";

export function quotePosixShellArg(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

export function buildPosixShellExecCommand(command: string): string {
  return `/bin/sh -c ${quotePosixShellArg(command)}`;
}

export function quotePosixPathArg(path: string): string {
  if (path === "~") {
    return '"$HOME"';
  }

  if (path.startsWith("~/")) {
    return `"$HOME"${quotePosixShellArg(path.slice(1))}`;
  }

  return quotePosixShellArg(path);
}

export function resolvePosixHomePath(remotePath: string, homeDir: string): string {
  if (remotePath === "~") {
    return homeDir;
  }

  if (remotePath.startsWith("~/")) {
    return `${homeDir.replace(/\/$/, "")}/${remotePath.slice(2)}`;
  }

  return remotePath;
}

export function buildWriteLiteralFileCommand(targetPath: string, content: string): string {
  return `printf %s ${quotePosixShellArg(content)} > ${quotePosixPathArg(targetPath)}`;
}

/**
 * 远端 shell 策略：把部署链路需要的命令原语收敛到一处。
 *
 * POSIX 远端（Linux / macOS / WSL / Docker）保持原有 `/bin/sh` 语义；
 * Windows 原生远端统一走 PowerShell（`-EncodedCommand` 避免 cmd/PowerShell 默认 shell 的引号差异）。
 * 只有 SSH backend 会按探测结果切换策略，WSL/Docker 固定 POSIX。
 */
export interface RemoteShellStrategy {
  readonly kind: "posix" | "windows";
  readonly nodeBinaryName: "node" | "node.exe";
  /** 远端 CLI 启动器相对 server root 的路径。 */
  readonly launcherRelativePath: string;
  /** 把一段 shell 脚本包成远端默认 shell 可执行的命令。 */
  wrapCommand(command: string): string;
  /** 参数引用（用于 CLI argv）。 */
  quoteArg(value: string): string;
  /** 路径引用（支持 `~/` 展开）。 */
  quotePath(path: string): string;
  /** 拼接远端路径，保留 `~/` 前缀。 */
  joinPath(...parts: string[]): string;
  dirname(path: string): string;
  basename(path: string): string;
  /** 把 `~/` 前缀解析成绝对路径。 */
  resolveHomePath(path: string, homeDir: string): string;
  /** 读取远端 home 的命令。 */
  homeDirProbe(): string;
  /** 判断文件存在的命令；存在时输出 `OK`。 */
  existsProbe(path: string): string;
  /** 读取文本文件的命令。 */
  readFile(path: string): string;
  /** 从 stdin 写入文件的命令（父目录需已存在）。 */
  writeFileFromStdin(path: string): string;
  /** 顺序执行多条命令，任一失败即失败。 */
  chain(commands: string[]): string;
  /** 创建目录（含父目录）。 */
  mkdir(dir: string): string;
  /** 删除文件或目录。 */
  remove(path: string, options?: { recursive?: boolean }): string;
  /** 移动并覆盖目标。 */
  move(source: string, target: string): string;
  /** 补执行位；Windows 为空操作。 */
  chmodExecutable(path: string): string;
  /** 递归补执行位；Windows 为空操作。 */
  restoreExecutableBits(dir: string): string;
  /** 解压归档到目标目录。 */
  extractArchive(archive: string, targetDir: string): string;
  /** 启动远端 CLI。 */
  launchCli(serverRoot: string, args: string[]): string;
}

export const POSIX_SHELL_STRATEGY: RemoteShellStrategy = {
  kind: "posix",
  nodeBinaryName: "node",
  launcherRelativePath: "bin/raspberrycode",
  wrapCommand: (command) => buildPosixShellExecCommand(command),
  quoteArg: (value) => quotePosixShellArg(value),
  quotePath: (path) => quotePosixPathArg(path),
  joinPath: (...parts) => posix.join(...parts),
  dirname: (path) => posix.dirname(path),
  basename: (path) => posix.basename(path),
  resolveHomePath: (path, homeDir) => resolvePosixHomePath(path, homeDir),
  homeDirProbe: () => 'printf %s "$HOME"',
  existsProbe: (path) => `test -f ${quotePosixPathArg(path)} && printf OK`,
  readFile: (path) => `cat ${quotePosixPathArg(path)}`,
  writeFileFromStdin: (path) => `cat > ${quotePosixPathArg(path)}`,
  chain: (commands) => commands.join(" && "),
  mkdir: (dir) => `mkdir -p ${quotePosixPathArg(dir)}`,
  remove: (path, options) =>
    options?.recursive
      ? `rm -rf ${quotePosixPathArg(path)}`
      : `rm -f ${quotePosixPathArg(path)}`,
  move: (source, target) =>
    `command mv -f ${quotePosixPathArg(source)} ${quotePosixPathArg(target)}`,
  chmodExecutable: (path) => `command chmod +x ${quotePosixPathArg(path)}`,
  restoreExecutableBits: (dir) =>
    `find ${quotePosixPathArg(dir)} -type f \\( -name node -o -name spawn-helper -o -name rg -o -name bfs -o -name ugrep -o -name '*.sh' \\) -exec chmod 755 {} +`,
  extractArchive: (archive, targetDir) =>
    `tar -xzf ${quotePosixPathArg(archive)} -C ${quotePosixPathArg(targetDir)}`,
  launchCli: (serverRoot, args) =>
    [
      quotePosixPathArg(`${serverRoot}/bin/raspberrycode`),
      // `--server-root` 的值是路径，必须按路径引用展开 `~/`；其余 argv 按普通参数引用。
      ...args.map((arg) =>
        arg === serverRoot ? quotePosixPathArg(arg) : quotePosixShellArg(arg),
      ),
    ].join(" "),
};

function quoteWindowsArg(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Windows 路径引用：
 * - `~/` 展开为 `$env:USERPROFILE\...`（双引号内变量展开，反斜杠保持字面量）；
 * - 其余路径用单引号，避免 `$`、反引号被 PowerShell 解释。
 */
function quoteWindowsPath(path: string): string {
  if (path === "~") {
    return '"$env:USERPROFILE"';
  }
  if (path.startsWith("~/")) {
    const rest = path
      .slice(2)
      .replaceAll("/", "\\")
      .replaceAll("`", "``")
      .replaceAll("$", "`$");
    return `"$env:USERPROFILE\\${rest}"`;
  }
  return quoteWindowsArg(path);
}

function joinWindowsPath(...parts: string[]): string {
  const [first, ...rest] = parts;
  if (!first) {
    return win32.join(...parts);
  }
  if (first === "~") {
    return rest.length === 0 ? "~" : `~/${rest.join("/")}`;
  }
  if (first.startsWith("~/")) {
    return rest.length === 0 ? first : `${first.replace(/\/+$/u, "")}/${rest.join("/")}`;
  }
  return win32.join(first, ...rest);
}

function encodePowerShellCommand(script: string): string {
  // -EncodedCommand 接收 UTF-16LE base64，避免 cmd.exe / PowerShell 默认 shell 对引号的二次解析。
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`;
}

export const WINDOWS_SHELL_STRATEGY: RemoteShellStrategy = {
  kind: "windows",
  nodeBinaryName: "node.exe",
  launcherRelativePath: "bin\\raspberrycode.cmd",
  wrapCommand: (command) => encodePowerShellCommand(command),
  quoteArg: (value) => quoteWindowsArg(value),
  quotePath: (path) => quoteWindowsPath(path),
  joinPath: (...parts) => joinWindowsPath(...parts),
  dirname: (path) => win32.dirname(path),
  basename: (path) => win32.basename(path),
  resolveHomePath: (path, homeDir) => {
    if (path === "~") {
      return homeDir;
    }
    if (path.startsWith("~/")) {
      return `${homeDir.replace(/[\\/]+$/u, "")}\\${path.slice(2).replaceAll("/", "\\")}`;
    }
    return path;
  },
  homeDirProbe: () => "Write-Output $env:USERPROFILE",
  existsProbe: (path) =>
    `if (Test-Path -LiteralPath ${quoteWindowsPath(path)} -PathType Leaf) { Write-Output 'OK' }`,
  readFile: (path) => `Get-Content -LiteralPath ${quoteWindowsPath(path)} -Raw`,
  writeFileFromStdin: (path) =>
    [
      "$stdin = [Console]::OpenStandardInput()",
      `$out = [System.IO.File]::Create(${quoteWindowsPath(path)})`,
      "try { $stdin.CopyTo($out) } finally { $out.Dispose() }",
    ].join("; "),
  chain: (commands) => ["$ErrorActionPreference = 'Stop'", ...commands].join("\n"),
  mkdir: (dir) => `New-Item -ItemType Directory -Force -Path ${quoteWindowsPath(dir)} | Out-Null`,
  remove: (path, options) =>
    `Remove-Item -LiteralPath ${quoteWindowsPath(path)} -Force${options?.recursive ? " -Recurse" : ""} -ErrorAction SilentlyContinue`,
  move: (source, target) =>
    `Move-Item -LiteralPath ${quoteWindowsPath(source)} -Destination ${quoteWindowsPath(target)} -Force`,
  chmodExecutable: () => "$null = $null",
  restoreExecutableBits: () => "$null = $null",
  extractArchive: (archive, targetDir) =>
    `tar.exe -xf ${quoteWindowsPath(archive)} -C ${quoteWindowsPath(targetDir)}`,
  launchCli: (serverRoot, args) =>
    [
      "&",
      quoteWindowsPath(joinWindowsPath(serverRoot, "bin", "raspberrycode.cmd")),
      // `--server-root` 的值是路径，必须按路径引用展开 `~/`；其余 argv 按普通参数引用。
      ...args.map((arg) => (arg === serverRoot ? quoteWindowsPath(arg) : quoteWindowsArg(arg))),
    ].join(" "),
};

export function resolveRemoteShellStrategy(platform: string): RemoteShellStrategy {
  return platform === "win32" ? WINDOWS_SHELL_STRATEGY : POSIX_SHELL_STRATEGY;
}
