import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireController,
  controllerStatus,
  releaseController,
  takeoverController,
} from "../src/runtime/controller-lease.ts";

let lockPath: string;

beforeEach(() => {
  lockPath = join(
    tmpdir(),
    `rc-cua-lease-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.lock`,
  );
  process.env.RASPBERRYCODE_CUA_CONTROLLER_LOCK = lockPath;
});

afterEach(() => {
  delete process.env.RASPBERRYCODE_CUA_CONTROLLER_LOCK;
  try {
    rmSync(lockPath, { force: true });
  } catch {
    // 已清理
  }
});

describe("控制器租约", () => {
  it("同一时间只有一个会话持有", () => {
    expect(acquireController("s-1")).toEqual({ ok: true });
    expect(acquireController("s-2")).toEqual({ ok: false, holder: "s-1" });
    releaseController("s-1");
    expect(acquireController("s-2")).toEqual({ ok: true });
    releaseController("s-2");
  });

  it("同一会话重入成功", () => {
    expect(acquireController("s-1")).toEqual({ ok: true });
    expect(acquireController("s-1")).toEqual({ ok: true });
    releaseController("s-1");
  });

  it("takeover 强制切换持有者", () => {
    acquireController("s-1");
    const status = takeoverController("s-2");
    expect(status.holder).toBe("s-2");
    expect(controllerStatus().holder).toBe("s-2");
    releaseController("s-2");
  });

  it("过期租约视为空闲", () => {
    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        sessionId: "expired",
        acquiredAt: Date.now() - 20 * 60 * 1000,
      }),
    );
    expect(controllerStatus().holder).toBeNull();
    expect(acquireController("s-1")).toEqual({ ok: true });
    releaseController("s-1");
  });
});
