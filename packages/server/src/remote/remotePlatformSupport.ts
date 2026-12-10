import type { PublicRaspberryCodeErrorCode } from "@raspberrycode/shared";
import type { RemoteEnvironment } from "@raspberrycode/server/remote/backend.js";

const SUPPORTED_REMOTE_PLATFORMS = new Set(["linux", "darwin", "win32"]);
const SUPPORTED_REMOTE_ARCHES = new Set(["x64", "arm64"]);

/**
 * 远端平台不在支持范围时的错误；带公开码，让 UI 显示专用原因，
 * 而不是笼统的“远端环境检查失败”或“下载失败”。
 */
export function createUnsupportedRemotePlatformError(message: string): Error {
  return Object.assign(new Error(message), {
    code: "remote-platform-unsupported" satisfies PublicRaspberryCodeErrorCode,
  });
}

/**
 * 远端平台准入边界。
 *
 * Windows 原生远程已由 RemoteShellStrategy 支持（SSH backend 探测后切换 PowerShell 策略），
 * 这里与 Linux / macOS 一样放行 win32 的 x64 与 arm64。保留函数作为统一能力边界：
 * 未知平台集中在这里拒绝，避免 deploy/connect/probe 各自硬编码导致错误信息不一致。
 */
export function assertSupportedRemoteEnvironment(env: RemoteEnvironment): void {
  if (
    SUPPORTED_REMOTE_PLATFORMS.has(env.platform) &&
    SUPPORTED_REMOTE_ARCHES.has(env.arch)
  ) {
    return;
  }
  throw createUnsupportedRemotePlatformError(
    `当前不支持 ${env.platform}-${env.arch} 设备：远程服务只提供 Linux、macOS、Windows 的 x64 与 arm64 版本`,
  );
}
