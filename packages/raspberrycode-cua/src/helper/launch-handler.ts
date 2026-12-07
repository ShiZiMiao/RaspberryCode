/**
 * `launch_app` 的 Helper 侧实现。
 *
 * 从 `windows-helper.ts` 抽出：独立桌面 Beta 让这个 handler 多了一条分支，
 * 留在主文件里会超出可读行数上限。
 */

import { stringParam } from "./handler-support.ts";
import { launchApplication } from "./launch.ts";
import { launchOnIsolatedDesktop } from "./isolated-desktop-runtime.ts";

/**
 * 显式启动应用。
 *
 * 参数：`app`（可执行文件名、绝对路径或 AUMID）。
 *
 * 返回 `pid` 只在能解析到子进程时给出；UWP/AUMID 走 ShellExecute，
 * 拿不到 pid，返回 `dispatched: true` + `pid: null`，让调用方用
 * `list_windows` 再确认。这与 macOS `open_application` 的三级信任
 * 语义一致：dispatch-only 不等于进程已就绪。
 */
export function handleLaunchApp(
  params: unknown,
  options: { isolatedDesktop: boolean },
): Record<string, unknown> {
  const app = stringParam(params, "app");
  if (!app) {
    throw Object.assign(new Error("launch_app 需要 app（可执行文件名、路径或 AUMID）"), {
      code: "bad_request",
    });
  }
  const startedAt = Date.now();
  // 独立桌面 Beta：应用必须启动在隐藏桌面上，不能走用户桌面的 ShellExecute。
  if (options.isolatedDesktop) {
    const result = launchOnIsolatedDesktop(app);
    return {
      ok: result.ok,
      pid: result.pid,
      dispatched: result.ok,
      mode: "isolated_desktop",
      ...(result.ok ? {} : { reason: "launch_failed" }),
      message: result.message,
      elapsedMs: Date.now() - startedAt,
    };
  }
  // 已运行且最小化时，恢复窗口需要用户显式授权。
  // 未授权时 launchApplication 直接拒绝，不调用任何激活 API。
  const allowWindowRestore =
    params && typeof params === "object"
      ? (params as Record<string, unknown>).allowWindowRestore === true
      : false;
  const result = launchApplication(app, { allowWindowRestore });
  return {
    ...result,
    elapsedMs: Date.now() - startedAt,
  };
}
