import { describe, expect, it, vi } from "vitest";

// 测试不依赖真实用户空闲状态：固定为「已空闲」。
vi.mock("../src/helper/user-activity.ts", () => ({
  waitForUserIdle: () => true,
  isUserActive: () => false,
  lastInputAgeMs: () => 10_000,
}));

import {
  assertPhysicalTargetAllowed,
  assertWindowActionAllowed,
  type WindowState,
} from "../src/helper/window-state.ts";
import {
  physicalClick,
  physicalDrag,
  type PhysicalInjectionBackend,
} from "../src/helper/foreground.ts";
import { decideLaunchAction, type RunningAppWindow } from "../src/helper/launch.ts";

const foreground: WindowState = {
  isForeground: true,
  isMinimized: false,
  isVisible: true,
  isElevated: false,
  isLayered: false,
};

const background: WindowState = {
  ...foreground,
  isForeground: false,
};

const minimized: WindowState = {
  ...background,
  isMinimized: true,
};

/**
 * 统计 Win32 调用的假后端。
 *
 * 「未授权时调用次数为 0」必须是被测出来的事实，而不是读代码推断。
 */
function countingBackend(): {
  backend: PhysicalInjectionBackend;
  calls: {
    capture: number;
    isCursorAt: number;
    getForeground: number;
    setForeground: number;
    setCursor: number;
    sendInput: number;
  };
} {
  const calls = {
    capture: 0,
    isCursorAt: 0,
    getForeground: 0,
    setForeground: 0,
    setCursor: 0,
    sendInput: 0,
  };
  const backend: PhysicalInjectionBackend = {
    captureDesktopState: () => {
      calls.capture += 1;
      return { cursorX: 10, cursorY: 20, foregroundHwnd: 1n };
    },
    isCursorAt: () => {
      calls.isCursorAt += 1;
      return true;
    },
    getForegroundHwnd: () => {
      calls.getForeground += 1;
      return 1n;
    },
    setForegroundWindow: () => {
      calls.setForeground += 1;
      return true;
    },
    setCursorPos: () => {
      calls.setCursor += 1;
      return true;
    },
    sendInputs: (inputs) => {
      calls.sendInput += 1;
      return inputs.length;
    },
  };
  return { backend, calls };
}

describe("窗口动作守卫", () => {
  it("最小化窗口未授权恢复时拒绝", () => {
    const decision = assertWindowActionAllowed(minimized, {
      allowWindowActivation: true,
      allowWindowRestore: false,
      requiresActivation: true,
    });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.code).toBe("window_restore_not_authorized");
    }
  });

  it("后台窗口未授权激活时拒绝", () => {
    const decision = assertWindowActionAllowed(background, {
      allowWindowActivation: false,
      allowWindowRestore: false,
      requiresActivation: true,
    });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.code).toBe("window_activation_not_authorized");
    }
  });

  it("前台窗口始终允许激活", () => {
    expect(
      assertWindowActionAllowed(foreground, {
        allowWindowActivation: false,
        allowWindowRestore: false,
        requiresActivation: true,
      }),
    ).toEqual({ allowed: true });
  });

  it("不需要激活的动作不受后台状态影响", () => {
    expect(
      assertWindowActionAllowed(background, {
        allowWindowActivation: false,
        allowWindowRestore: false,
        requiresActivation: false,
      }),
    ).toEqual({ allowed: true });
  });

  it("物理注入守卫只检查恢复授权", () => {
    expect(assertPhysicalTargetAllowed(background, false)).toEqual({ allowed: true });
    expect(assertPhysicalTargetAllowed(minimized, false).allowed).toBe(false);
    expect(assertPhysicalTargetAllowed(minimized, true)).toEqual({ allowed: true });
  });
});

describe("物理注入守卫", () => {
  it("最小化且未授权时 physicalClick 不调用任何 Win32", () => {
    const { backend, calls } = countingBackend();
    const outcome = physicalClick(
      {
        hwnd: 1n,
        screenX: 10,
        screenY: 20,
        targetState: minimized,
        allowWindowRestore: false,
        settleMs: 0,
      },
      backend,
    );

    expect(outcome.refused).toBe(true);
    expect(outcome.reasonCode).toBe("window_restore_not_authorized");
    expect(outcome.injected).toBe(0);
    expect(outcome.targetActivated).toBe(false);
    expect(calls).toEqual({
      capture: 0,
      isCursorAt: 0,
      getForeground: 0,
      setForeground: 0,
      setCursor: 0,
      sendInput: 0,
    });
  });

  it("最小化且未授权时 physicalDrag 不调用任何 Win32", () => {
    const { backend, calls } = countingBackend();
    const outcome = physicalDrag(
      {
        hwnd: 1n,
        fromX: 0,
        fromY: 0,
        toX: 10,
        toY: 10,
        targetState: minimized,
        allowWindowRestore: false,
      },
      backend,
    );

    expect(outcome.refused).toBe(true);
    expect(outcome.reasonCode).toBe("window_restore_not_authorized");
    expect(calls.setForeground).toBe(0);
    expect(calls.setCursor).toBe(0);
    expect(calls.sendInput).toBe(0);
  });

  it("授权后最小化窗口可以注入", () => {
    const { backend, calls } = countingBackend();
    const outcome = physicalClick(
      {
        hwnd: 1n,
        screenX: 10,
        screenY: 20,
        targetState: minimized,
        allowWindowRestore: true,
        settleMs: 0,
        // 测试不等待真实用户空闲，避免在开发机上因鼠标活动而抖动。
        userIdleWaitMs: 0,
      },
      backend,
    );

    expect(outcome.refused).toBeUndefined();
    expect(outcome.injected).toBeGreaterThan(0);
    expect(calls.sendInput).toBeGreaterThan(0);
  });
});

describe("启动应用守卫", () => {
  const running = (minimizedWindow: boolean): RunningAppWindow => ({
    hwnd: 1n,
    pid: 42,
    minimized: minimizedWindow,
    visible: true,
  });

  it("未运行则启动", () => {
    expect(decideLaunchAction([], false)).toEqual({ kind: "launch" });
  });

  it("已运行且最小化、未授权恢复时拒绝", () => {
    expect(decideLaunchAction([running(true)], false)).toEqual({
      kind: "refuse_minimized",
      pid: 42,
    });
  });

  it("已运行且最小化、已授权恢复时不激活", () => {
    expect(decideLaunchAction([running(true)], true)).toEqual({
      kind: "already_running",
      pid: 42,
    });
  });

  it("已运行且可见时不激活", () => {
    expect(decideLaunchAction([running(false)], false)).toEqual({
      kind: "already_running",
      pid: 42,
    });
  });
});
