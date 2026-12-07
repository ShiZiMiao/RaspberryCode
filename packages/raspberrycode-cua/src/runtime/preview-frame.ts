/**
 * 独立桌面预览帧旁路。
 *
 * runtime 在 Host/Agent CLI 进程，预览窗口在 Desktop main。
 * 新增 host→main 帧消息需要跨四层转发；Beta 用临时 PNG 文件作为旁路：
 * runtime 原子写入，main 轮询读取。失败只影响预览，不影响 CUA 主流程。
 */

import { renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** 预览文件路径。测试可用环境变量覆盖。 */
export function previewFramePath(): string {
  const override = process.env.RASPBERRYCODE_CUA_PREVIEW_PATH?.trim();
  return override || join(tmpdir(), "raspberrycode-cua-preview.png");
}

/**
 * 写入一帧预览。
 *
 * 先写临时文件再 rename，避免 main 读到半张图。
 */
export function writePreviewFrame(base64: string): void {
  if (!base64) return;
  try {
    const path = previewFramePath();
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, Buffer.from(base64, "base64"));
    renameSync(temp, path);
  } catch {
    // 预览是旁路，失败不影响主流程
  }
}
