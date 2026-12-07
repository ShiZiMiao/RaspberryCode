/**
 * Qt 应用回归：用实测能力画像验证派发策略。
 *
 * 不启动真实应用——单元测试只验证「给定能力画像时选哪条路」。
 * 真实应用的端到端验证在 `docs/testing/cua-e2e-case-catalog.md` 的场景里。
 *
 * 实测数据（2026-12-04）：
 * - Anytxt（Qt5）：UIA 7 节点，PostMessage 接受；
 * - 腾讯会议（Qt6）：UIA 85 节点，PostMessage 可能被忽略；
 * - dsh-pet（PySide6）：UIA 1 节点；
 * - PixPin（Qt5，提权）：PostMessage ERROR_ACCESS_DENIED；
 * - 企业微信（Qt5）：UIA 7 节点，PostMessage 接受。
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("../src/helper/patterns.ts", () => ({
  detectActions: () => ["press"],
  focusElement: () => ({ pattern: "SetFocus", ok: true, hresult: "0x00000000" }),
  runSemanticAction: () => ({ pattern: "invoke", ok: true, hresult: "0x00000000" }),
}));

import { buildCapability, type AppCapability } from "../src/helper/app-capability.ts";
import { planDispatchPaths } from "../src/helper/dispatch-plan.ts";
import type { WindowState } from "../src/helper/window-state.ts";

const visible: WindowState = {
  isForeground: false,
  isMinimized: false,
  isVisible: true,
  isElevated: false,
  isLayered: false,
};

function capabilityOf(nodeCount: number, overrides: Partial<AppCapability> = {}): AppCapability {
  return { ...buildCapability(nodeCount, visible), ...overrides };
}

function plan(capability: AppCapability, budget: "quiet" | "balanced" | "unrestricted") {
  return planDispatchPaths(
    {},
    { kind: "click" },
    budget,
    { hasBounds: true, capability },
  );
}

describe("Qt 应用派发策略", () => {
  it("Anytxt（Qt5，7 节点）：UIA 贫瘠，消息投递优先", () => {
    const result = plan(capabilityOf(7), "balanced");
    expect(result.candidates).toEqual(["post_message", "ax"]);
  });

  it("腾讯会议（Qt6，85 节点）：UIA 丰富，语义动作优先", () => {
    const result = plan(capabilityOf(85), "balanced");
    expect(result.candidates).toEqual(["ax", "post_message"]);
  });

  it("dsh-pet（PySide6，1 节点）：UIA 贫瘠，消息投递优先", () => {
    const result = plan(capabilityOf(1), "balanced");
    expect(result.candidates).toEqual(["post_message", "ax"]);
  });

  it("PixPin（提权）：直接判定不可操作", () => {
    const result = plan(capabilityOf(7, { elevated: true }), "balanced");
    expect(result.candidates).toEqual([]);
    expect(result.blockedBy).toBe("elevated");
  });

  it("企业微信（Qt5，PostMessage 连续无效）：不再走消息投递", () => {
    const result = plan(capabilityOf(7, { postMessageEffective: false }), "balanced");
    expect(result.candidates).toEqual(["ax"]);
  });

  it("quiet 预算下 UIA 丰富也只允许消息投递", () => {
    const result = plan(capabilityOf(85), "quiet");
    expect(result.candidates).toEqual(["post_message"]);
  });

  it("PostMessage 无效且预算不允许语义动作时明确报因", () => {
    const result = plan(capabilityOf(7, { postMessageEffective: false }), "quiet");
    expect(result.candidates).toEqual([]);
    expect(result.blockedBy).toBe("post_message_ineffective");
  });
});
