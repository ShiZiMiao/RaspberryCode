import { beforeEach, describe, expect, it } from "vitest";
import {
  buildCapability,
  capabilityKey,
  clearCapabilities,
  getCapability,
  recordPostMessageResult,
  rememberCapability,
} from "../src/helper/app-capability.ts";
import type { WindowState } from "../src/helper/window-state.ts";

const visible: WindowState = {
  isForeground: true,
  isMinimized: false,
  isVisible: true,
  isElevated: false,
  isLayered: false,
};

describe("应用能力画像", () => {
  beforeEach(() => clearCapabilities());

  it("节点数 > 10 视为 UIA 丰富", () => {
    expect(buildCapability(11, visible).uiaRich).toBe(true);
    expect(buildCapability(10, visible).uiaRich).toBe(false);
    expect(buildCapability(1, visible).uiaRich).toBe(false);
  });

  it("提权与 layered 来自窗口状态", () => {
    const capability = buildCapability(5, {
      ...visible,
      isElevated: true,
      isLayered: true,
    });
    expect(capability.elevated).toBe(true);
    expect(capability.layered).toBe(true);
  });

  it("按 pid + windowKey 缓存", () => {
    const key = capabilityKey(42, "hwnd-0x1");
    expect(key).toBe("42:hwnd-0x1");
    rememberCapability(key, buildCapability(3, visible));
    expect(getCapability(key)?.uiaNodeCount).toBe(3);
    expect(getCapability(capabilityKey(43, "hwnd-0x1"))).toBeUndefined();
  });

  it("连续两次 suspected_noop 才判定 PostMessage 无效", () => {
    const key = capabilityKey(42, "hwnd-0x1");
    rememberCapability(key, buildCapability(3, visible));

    recordPostMessageResult(key, true, "suspected_noop");
    expect(getCapability(key)?.postMessageEffective).toBeUndefined();

    recordPostMessageResult(key, true, "suspected_noop");
    expect(getCapability(key)?.postMessageEffective).toBe(false);
  });

  it("confirmed 会重置无效判定", () => {
    const key = capabilityKey(42, "hwnd-0x1");
    rememberCapability(key, buildCapability(3, visible));

    recordPostMessageResult(key, true, "suspected_noop");
    recordPostMessageResult(key, true, "suspected_noop");
    recordPostMessageResult(key, true, "confirmed");

    expect(getCapability(key)?.postMessageEffective).toBe(true);
  });
});
