/**
 * Helper 客户端的进程与管道底层工具。
 *
 * 从 `helper-client.ts` 抽出：这些函数只做系统查询与命名，
 * 与客户端状态机无关，放在主文件里会挤占可读行数。
 */

import { randomUUID } from "node:crypto";
import koffi from "koffi";

/**
 * 取当前进程所在会话号。
 *
 * 不用 helper 里的 `currentSession()`：runtime 层不该依赖执行层的实现细节，
 * 而且这里只需要一个数，重复实现一行比引入跨层依赖更省事。
 * 失败返回 undefined——会话号只用于告警，缺了不影响功能。
 */
export function currentSessionId(): number | undefined {
  try {
    const kernel32 = koffi.load("kernel32.dll");
    const ProcessIdToSessionId = kernel32.func(
      "int __stdcall ProcessIdToSessionId(uint32 pid, _Out_ uint32 *sid)",
    );
    const GetCurrentProcessId = kernel32.func("uint32 __stdcall GetCurrentProcessId()");
    const sid = [0];
    return ProcessIdToSessionId(GetCurrentProcessId(), sid) ? sid[0] : undefined;
  } catch {
    return undefined;
  }
}

/** 生成一个唯一的命名管道路径。 */
export function defaultSocketPath(): string {
  const id = randomUUID();
  return process.platform === "win32"
    ? `\\\\.\\pipe\\raspberrycode-cua-${id}`
    : `/tmp/raspberrycode-cua-${id}.sock`;
}

/**
 * 从 Helper 的 stderr 行里提取独立桌面失败原因。
 *
 * Helper 创建隐藏桌面失败时会写一行 `isolated_desktop_failed` 事件后退出；
 * 把它带进启动错误，避免用户只看到「helper 启动前退出 code=1」。
 */
export function parseIsolatedDesktopFailure(text: string): string | undefined {
  for (const line of text.split("\n")) {
    try {
      const event = JSON.parse(line) as { event?: string; error?: string };
      if (event.event === "isolated_desktop_failed") return event.error ?? "未知原因";
    } catch {
      // 非 JSON 的 stderr 是调试输出
    }
  }
  return undefined;
}
