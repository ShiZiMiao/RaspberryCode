/**
 * 独立桌面预览帧 IPC。
 *
 * runtime 在 Host/Agent CLI 进程写临时 PNG，renderer 通过这里读取。
 * 本模块只做文件读取与 mtime 去重，不持有业务状态；预览是旁路，
 * 读取失败一律返回 null，不影响 CUA 主流程。
 */

import { readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ipcMain } from "electron";
import { PlatformChannels, type CuaPreviewFrame } from "@raspberrycode/shared";

/** 预览文件路径；与 runtime 的 `previewFramePath()` 保持一致。 */
export function cuaPreviewFramePath(): string {
  const override = process.env.RASPBERRYCODE_CUA_PREVIEW_PATH?.trim();
  return override || join(tmpdir(), "raspberrycode-cua-preview.png");
}

/**
 * 应用启动时清掉上一次运行残留的预览帧。
 *
 * 文件路径固定，若不清掉，新会话打开预览标签页会先看到上次运行的旧画面。
 */
export function clearCuaPreviewFrame(): void {
  try {
    rmSync(cuaPreviewFramePath(), { force: true });
  } catch {
    // 预览是旁路，失败不影响启动
  }
}

export function registerCuaPreviewIpcHandlers(): void {
  ipcMain.handle(
    PlatformChannels.ReadCuaPreviewFrame,
    (_event, payload?: { sinceMtimeMs?: number }): CuaPreviewFrame | null => {
      try {
        const path = cuaPreviewFramePath();
        const stat = statSync(path);
        if (payload?.sinceMtimeMs && stat.mtimeMs <= payload.sinceMtimeMs) return null;
        const base64 = readFileSync(path).toString("base64");
        return { dataUrl: `data:image/png;base64,${base64}`, mtimeMs: stat.mtimeMs };
      } catch {
        return null;
      }
    },
  );
}
