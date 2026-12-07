/**
 * 应用启动。
 *
 * 零打扰约束（spec §4）：
 * - 已运行的应用**不激活**已有窗口，也不重复拉起；
 * - 已运行且最小化时，未授权恢复则直接拒绝；
 * - 新实例用 `SW_SHOWNOACTIVATE` 启动，不抢前台焦点。
 *
 * 为什么不再用 `spawn`：Node 的 `spawn` 无法设置 `STARTUPINFO.wShowWindow`，
 * 新窗口会按应用自己的默认方式显示（通常抢焦点）。`ShellExecuteW` 的
 * `nShowCmd` 是唯一能稳定表达「显示但不激活」的入口。代价是拿不到 pid，
 * 调用方应改用 `list_windows` 确认窗口出现。
 *
 * 为什么不用 `cmd /c start`：那会引入 shell 解析、引号转义和命令注入面。
 */

import koffi from "koffi";
import {
  getProcessImageName,
  getWindowProcessId,
  getWindowState,
  listTopLevelWindows,
} from "./window-state.ts";

export interface LaunchResult {
  ok: boolean;
  /** 能解析到目标进程时给出；ShellExecute 路径为 null。 */
  pid: number | null;
  /** 是否已把启动请求交给系统。已运行时为 false。 */
  dispatched: boolean;
  mode: "shell_execute" | "already_running";
  reason?: "launch_failed" | "unsupported_platform" | "window_restore_not_authorized";
  message: string;
}

/** 已运行应用的一个顶层窗口。 */
export interface RunningAppWindow {
  hwnd: bigint;
  pid: number;
  minimized: boolean;
  visible: boolean;
}

export type LaunchDecision =
  | { kind: "launch" }
  | { kind: "already_running"; pid: number }
  | { kind: "refuse_minimized"; pid: number };

/**
 * 根据已运行窗口决定是否启动。
 *
 * 纯函数，便于测试「已运行最小化 + 未授权」这类不能靠真实窗口复现的场景。
 */
export function decideLaunchAction(
  windows: readonly RunningAppWindow[],
  allowWindowRestore: boolean,
): LaunchDecision {
  const first = windows[0];
  if (!first) return { kind: "launch" };

  const minimized = windows.find((window) => window.minimized);
  if (minimized) {
    return allowWindowRestore
      ? { kind: "already_running", pid: minimized.pid }
      : { kind: "refuse_minimized", pid: minimized.pid };
  }
  return { kind: "already_running", pid: first.pid };
}

export interface LaunchOptions {
  /** 用户是否允许恢复最小化窗口。默认 false。 */
  allowWindowRestore?: boolean;
  /** 测试注入：查找已运行窗口。 */
  findRunningWindows?: (exeName: string) => RunningAppWindow[];
}

/** SW_SHOWNOACTIVATE：显示窗口但不激活它。 */
const SW_SHOWNOACTIVATE = 4;

let shellExecute: ((...args: unknown[]) => number) | undefined;

function shellExecuteFn(): ((...args: unknown[]) => number) | undefined {
  if (process.platform !== "win32") return undefined;
  if (shellExecute) return shellExecute;
  try {
    const shell32 = koffi.load("shell32.dll");
    shellExecute = shell32.func(
      "intptr __stdcall ShellExecuteW(void *hwnd, const char16_t *op, const char16_t *file, const char16_t *params, const char16_t *dir, int show)",
    ) as unknown as (...args: unknown[]) => number;
    return shellExecute;
  } catch {
    return undefined;
  }
}

/** 判断是否像可执行文件路径。 */
function looksLikeExecutable(app: string): boolean {
  return /^[a-zA-Z]:[\\/]/u.test(app) || app.toLowerCase().endsWith(".exe");
}

/** 从应用标识里取可执行文件名（用于匹配已运行进程）。 */
function exeNameOf(app: string): string | undefined {
  if (!looksLikeExecutable(app)) return undefined;
  const base = app.split(/[\\/]/u).pop()?.trim();
  if (!base) return undefined;
  return base.toLowerCase().endsWith(".exe") ? base : `${base}.exe`;
}

/**
 * 查找已运行应用的顶层窗口。
 *
 * 只按可执行文件名匹配：显示名/AUMID 无法可靠映射到进程，
 * 那类启动直接交给 ShellExecute，不做「已运行」判定。
 */
function findRunningWindows(exeName: string): RunningAppWindow[] {
  const target = exeName.toLowerCase();
  const windows: RunningAppWindow[] = [];

  for (const hwnd of listTopLevelWindows()) {
    const pid = getWindowProcessId(hwnd);
    if (pid === undefined) continue;
    const image = getProcessImageName(pid);
    if (!image) continue;
    const base = image.split(/[\\/]/u).pop()?.toLowerCase();
    if (base !== target) continue;
    const state = getWindowState(hwnd);
    if (!state) continue;
    windows.push({ hwnd, pid, minimized: state.isMinimized, visible: state.isVisible });
  }

  return windows;
}

/**
 * 启动应用。
 *
 * `app` 可以是：
 * - 绝对路径（`C:\Windows\System32\notepad.exe`）
 * - 可执行文件名（`notepad`）
 * - 开始菜单显示名（`记事本`）
 * - UWP AUMID（`Microsoft.WindowsCalculator_8wekyb3d8bbwe!App`）
 */
export function launchApplication(app: string, options: LaunchOptions = {}): LaunchResult {
  const trimmed = app.trim();
  if (!trimmed) {
    return {
      ok: false,
      pid: null,
      dispatched: false,
      mode: "shell_execute",
      reason: "launch_failed",
      message: "app 不能为空。",
    };
  }

  // 已运行判定：不激活、不重复拉起。
  const exeName = exeNameOf(trimmed);
  if (exeName) {
    const find = options.findRunningWindows ?? findRunningWindows;
    const decision = decideLaunchAction(find(exeName), options.allowWindowRestore === true);

    if (decision.kind === "refuse_minimized") {
      return {
        ok: false,
        pid: decision.pid,
        dispatched: false,
        mode: "already_running",
        reason: "window_restore_not_authorized",
        message:
          `应用已在运行且窗口已最小化（pid=${decision.pid}）。` +
          "恢复它会弹出窗口，但用户尚未开启“允许恢复最小化窗口”。不要重试，如实告知用户。",
      };
    }

    if (decision.kind === "already_running") {
      return {
        ok: true,
        pid: decision.pid,
        dispatched: false,
        mode: "already_running",
        message:
          `应用已在运行（pid=${decision.pid}），未激活窗口。` +
          "请用 list_windows 查看现有窗口，不要重复启动。",
      };
    }
  }

  const fn = shellExecuteFn();
  if (!fn) {
    return {
      ok: false,
      pid: null,
      dispatched: false,
      mode: "shell_execute",
      reason: "unsupported_platform",
      message: "按显示名启动只在 Windows 上可用；请改用可执行文件路径。",
    };
  }

  // UWP AUMID 需要 shell:AppsFolder 前缀；普通显示名直接交给 ShellExecute。
  const target = trimmed.includes("!") ? `shell:AppsFolder\\${trimmed}` : trimmed;
  const result = fn(null, "open", target, null, null, SW_SHOWNOACTIVATE);
  // ShellExecuteW 的返回值 > 32 表示成功；<= 32 是错误码。
  if (typeof result === "number" && result > 32) {
    return {
      ok: true,
      pid: null,
      dispatched: true,
      mode: "shell_execute",
      message:
        `已把启动请求交给系统（${target}），新窗口不会抢焦点。` +
        "请用 list_windows 确认窗口出现。",
    };
  }
  return {
    ok: false,
    pid: null,
    dispatched: false,
    mode: "shell_execute",
    reason: "launch_failed",
    message: `ShellExecute 失败（code=${String(result)}）。请改用可执行文件路径或确认应用已安装。`,
  };
}
