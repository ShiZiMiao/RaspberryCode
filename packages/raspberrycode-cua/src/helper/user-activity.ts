/**
 * 用户活跃检测。
 *
 * 物理注入前必须确认用户没有正在操作鼠标键盘：抢走用户正在用的输入
 * 是最不可接受的打扰。`GetLastInputInfo` 返回会话内最后一次输入的时间，
 * 与 `GetTickCount` 相减得到空闲时长。
 *
 * 无法判定时按「空闲」处理：探测失败不应让所有物理动作都不可用；
 * 真正的授权检查仍在 runtime 与窗口守卫里。
 */

import koffi from "koffi";

/** 用户最后一次输入距今多久算「正在操作」。 */
export const DEFAULT_IDLE_THRESHOLD_MS = 500;

/** 等待用户停手的轮询间隔。 */
const POLL_INTERVAL_MS = 50;

let user32: koffi.IKoffiLib | undefined;
let fnGetLastInputInfo: ((...args: unknown[]) => number) | undefined;
let fnGetTickCount: (() => number) | undefined;

function api(): {
  getLastInputInfo: (...args: unknown[]) => number;
  getTickCount: () => number;
} | undefined {
  if (process.platform !== "win32") return undefined;
  try {
    user32 ??= koffi.load("user32.dll");
    fnGetLastInputInfo ??= user32.func(
      "int __stdcall GetLastInputInfo(_Out_ void *info)",
    ) as unknown as (...args: unknown[]) => number;
    fnGetTickCount ??= koffi.load("kernel32.dll").func(
      "uint32 __stdcall GetTickCount()",
    ) as unknown as () => number;
    return { getLastInputInfo: fnGetLastInputInfo, getTickCount: fnGetTickCount };
  } catch {
    return undefined;
  }
}

/** 最后一次用户输入距今的毫秒数。无法判定时返回 undefined。 */
export function lastInputAgeMs(): number | undefined {
  const fn = api();
  if (!fn) return undefined;

  const info = Buffer.alloc(8);
  info.writeUInt32LE(8, 0); // cbSize
  if (!fn.getLastInputInfo(info)) return undefined;

  const lastInput = info.readUInt32LE(4);
  // GetTickCount 是 32 位且会回绕；无符号相减得到正确的短间隔。
  return (fn.getTickCount() - lastInput) >>> 0;
}

/** 用户是否正在操作（最后一次输入在阈值内）。 */
export function isUserActive(idleThresholdMs = DEFAULT_IDLE_THRESHOLD_MS): boolean {
  const age = lastInputAgeMs();
  if (age === undefined) return false;
  return age < idleThresholdMs;
}

function sleepSync(ms: number): void {
  if (ms <= 0) return;
  const shared = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(shared, 0, 0, ms);
}

/**
 * 等待用户停手。
 *
 * 返回 true 表示已空闲（可以注入）；false 表示超时后用户仍在操作。
 * `timeoutMs <= 0` 时只检查一次，不等待。
 */
export function waitForUserIdle(
  timeoutMs: number,
  idleThresholdMs = DEFAULT_IDLE_THRESHOLD_MS,
): boolean {
  if (!isUserActive(idleThresholdMs)) return true;
  if (timeoutMs <= 0) return false;

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    sleepSync(POLL_INTERVAL_MS);
    if (!isUserActive(idleThresholdMs)) return true;
  }
  return !isUserActive(idleThresholdMs);
}
