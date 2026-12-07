import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_STEPS_PER_TURN,
  clearSession,
  clearTurn,
  isStopped,
  recordStep,
  requestStop,
} from "../src/runtime/control-session.ts";

describe("控制会话停止与循环上限", () => {
  beforeEach(() => clearSession("s-1"));

  it("停止信号按会话生效", () => {
    expect(isStopped("s-1")).toBe(false);
    requestStop("s-1");
    expect(isStopped("s-1")).toBe(true);
    expect(isStopped("s-2")).toBe(false);
  });

  it("停止信号只作用于发起停止的 turn", () => {
    requestStop("s-1", "t-1");
    expect(isStopped("s-1", "t-1")).toBe(true);
    expect(isStopped("s-1", "t-2")).toBe(false);
  });

  it("关闭会话清除停止信号", () => {
    requestStop("s-1");
    clearSession("s-1");
    expect(isStopped("s-1")).toBe(false);
  });

  it("单个 turn 的动作数达到上限后拒绝", () => {
    for (let index = 0; index < MAX_STEPS_PER_TURN; index += 1) {
      expect(recordStep("s-1", "t-1").allowed).toBe(true);
    }
    const denied = recordStep("s-1", "t-1");
    expect(denied.allowed).toBe(false);
    if (!denied.allowed) expect(denied.reason).toBe("max_steps");
  });

  it("不同 turn 独立计数", () => {
    for (let index = 0; index < MAX_STEPS_PER_TURN; index += 1) {
      recordStep("s-1", "t-1");
    }
    expect(recordStep("s-1", "t-2").allowed).toBe(true);
  });

  it("clearTurn 重置计数", () => {
    for (let index = 0; index < MAX_STEPS_PER_TURN; index += 1) {
      recordStep("s-1", "t-1");
    }
    clearTurn("s-1", "t-1");
    expect(recordStep("s-1", "t-1").allowed).toBe(true);
  });
});
