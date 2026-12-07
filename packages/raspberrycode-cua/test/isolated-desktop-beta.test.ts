/**
 * 独立桌面 Beta 的回归测试。
 *
 * 覆盖三件容易静默坏掉的事：
 * 1. 预览帧旁路：隔离模式下 `get_app_state` 必须把截图写到约定路径；
 * 2. 模式路由：普通/隔离 Helper 不能复用同一个客户端；
 * 3. 环境变量契约：desktop 注入的 `RASPBERRYCODE_CUA_ISOLATED_DESKTOP` 必须被识别。
 *
 * 不碰真实系统调用：Helper 用假实现，预览文件写到临时目录。
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createComputerUseRuntime } from "../src/runtime/index.js";
import { previewFramePath, writePreviewFrame } from "../src/runtime/preview-frame.js";
import type { CuaHelperClient } from "../src/runtime/helper-client.js";

const PREVIEW_ENV = "RASPBERRYCODE_CUA_PREVIEW_PATH";
const ISOLATED_ENV = "RASPBERRYCODE_CUA_ISOLATED_DESKTOP";

/** 1×1 PNG 的 base64（内容不重要，只验证字节被原样落盘）。 */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const tempDirs: string[] = [];

function makePreviewPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "cua-preview-test-"));
  tempDirs.push(dir);
  return join(dir, "frame.png");
}

function fakeHelper() {
  return {
    ensureReady: () => Promise.resolve(),
    ping: () => Promise.resolve({ sessionId: 6 }),
    capture: () =>
      Promise.resolve({
        text: "tree",
        stateId: "s-1",
        windowTitle: "Notepad",
        processId: 1234,
        frameworkId: "Win32",
        windowKey: "42.1",
        nodeCount: 1,
        truncated: false,
        mode: "full",
        brittleTree: false,
        elapsedMs: 1,
        elements: [],
      }),
    screenshot: () =>
      Promise.resolve({
        base64: PNG_BASE64,
        mime_type: "image/png",
        width: 1,
        height: 1,
        byte_length: Buffer.from(PNG_BASE64, "base64").byteLength,
        blank: false,
      }),
    stop: () => Promise.resolve(),
  } as unknown as CuaHelperClient;
}

const ctx = { sessionId: "t", runtimeScope: "main" as const, workspaceKey: "ws" };

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("预览帧旁路", () => {
  it("环境变量可覆盖预览文件路径", () => {
    const path = makePreviewPath();
    vi.stubEnv(PREVIEW_ENV, path);
    expect(previewFramePath()).toBe(path);
  });

  it("写入后能读回原始字节，且覆盖旧帧", () => {
    const path = makePreviewPath();
    vi.stubEnv(PREVIEW_ENV, path);

    writePreviewFrame(PNG_BASE64);
    expect(readFileSync(path).toString("base64")).toBe(PNG_BASE64);

    const next = Buffer.from("second-frame").toString("base64");
    writePreviewFrame(next);
    expect(readFileSync(path).toString("base64")).toBe(next);
  });

  it("空帧不创建文件", () => {
    const path = makePreviewPath();
    vi.stubEnv(PREVIEW_ENV, path);
    writePreviewFrame("");
    expect(existsSync(path)).toBe(false);
  });
});

describe("隔离模式路由", () => {
  it("隔离模式下 get_app_state 写预览帧", async () => {
    const path = makePreviewPath();
    vi.stubEnv(PREVIEW_ENV, path);
    const rt = createComputerUseRuntime({ helperFactory: fakeHelper, env: {} });

    await rt.execute({
      toolName: "get_app_state",
      arguments: { app_ref: "1234", include_screenshot: true },
      context: { ...ctx, isolatedDesktop: true },
    });
    await rt.dispose();

    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path).toString("base64")).toBe(PNG_BASE64);
  });

  it("普通模式不写预览帧", async () => {
    const path = makePreviewPath();
    vi.stubEnv(PREVIEW_ENV, path);
    const rt = createComputerUseRuntime({ helperFactory: fakeHelper, env: {} });

    await rt.execute({
      toolName: "get_app_state",
      arguments: { app_ref: "1234", include_screenshot: true },
      context: ctx,
    });
    await rt.dispose();

    expect(existsSync(path)).toBe(false);
  });

  it("环境变量开启隔离时，context 省略字段也写预览帧", async () => {
    const path = makePreviewPath();
    vi.stubEnv(PREVIEW_ENV, path);
    const rt = createComputerUseRuntime({
      helperFactory: fakeHelper,
      env: { [ISOLATED_ENV]: "1" },
    });

    await rt.execute({
      toolName: "get_app_state",
      arguments: { app_ref: "1234", include_screenshot: true },
      context: ctx,
    });
    await rt.dispose();

    expect(existsSync(path)).toBe(true);
  });

  it("模式切换时重建 Helper，不复用旧客户端", async () => {
    let created = 0;
    const rt = createComputerUseRuntime({
      helperFactory: () => {
        created += 1;
        return fakeHelper();
      },
      env: {},
    });

    await rt.execute({
      toolName: "get_app_state",
      arguments: { app_ref: "1234", disable_screenshot: true },
      context: ctx,
    });
    expect(created).toBe(1);

    await rt.execute({
      toolName: "get_app_state",
      arguments: { app_ref: "1234", disable_screenshot: true },
      context: { ...ctx, isolatedDesktop: true },
    });
    expect(created).toBe(2);

    await rt.execute({
      toolName: "get_app_state",
      arguments: { app_ref: "1234", disable_screenshot: true },
      context: ctx,
    });
    expect(created).toBe(3);

    await rt.dispose();
  });
});
