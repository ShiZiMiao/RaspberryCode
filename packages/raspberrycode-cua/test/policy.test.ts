import { describe, expect, it } from "vitest";
import {
  ACTION_REQUIREMENTS,
  assertActionAllowed,
  type ActionPolicy,
  type TargetState,
} from "../src/runtime/policy.ts";

const foreground: TargetState = {
  isForeground: true,
  isMinimized: false,
  isVisible: true,
  isElevated: false,
  isLayered: false,
};

const background: TargetState = {
  ...foreground,
  isForeground: false,
};

const minimized: TargetState = {
  ...background,
  isMinimized: true,
};

const defaultPolicy: ActionPolicy = {
  budget: "quiet",
  allowWindowActivation: false,
  allowPhysicalInjection: false,
  allowWindowRestore: false,
};

function policy(overrides: Partial<ActionPolicy> = {}): ActionPolicy {
  return { ...defaultPolicy, ...overrides };
}

describe("assertActionAllowed", () => {
  it("none 动作始终允许", () => {
    expect(assertActionAllowed(ACTION_REQUIREMENTS.OBSERVE, policy(), background)).toEqual({
      allowed: true,
    });
    expect(
      assertActionAllowed(ACTION_REQUIREMENTS.POST_MESSAGE_CLICK, policy(), minimized),
    ).toEqual({ allowed: true });
  });

  it("前台应用的 activate 始终允许", () => {
    expect(assertActionAllowed(ACTION_REQUIREMENTS.AX_ACTION, policy(), foreground)).toEqual({
      allowed: true,
    });
  });

  it("后台应用的 activate 默认拒绝，开启 allowWindowActivation 后允许", () => {
    const denied = assertActionAllowed(ACTION_REQUIREMENTS.AX_ACTION, policy(), background);
    expect(denied.allowed).toBe(false);
    if (!denied.allowed) {
      expect(denied.code).toBe("window_activation_not_authorized");
      expect(denied.actionSent).toBe(false);
    }

    expect(
      assertActionAllowed(
        ACTION_REQUIREMENTS.AX_ACTION,
        policy({ allowWindowActivation: true }),
        background,
      ),
    ).toEqual({ allowed: true });
  });

  it("input 需要 unrestricted + allowPhysicalInjection", () => {
    const quiet = assertActionAllowed(ACTION_REQUIREMENTS.PHYSICAL_CLICK, policy(), background);
    expect(quiet.allowed).toBe(false);
    if (!quiet.allowed) expect(quiet.code).toBe("foreground_required");

    const balanced = assertActionAllowed(
      ACTION_REQUIREMENTS.PHYSICAL_CLICK,
      policy({ budget: "balanced" }),
      background,
    );
    expect(balanced.allowed).toBe(false);
    if (!balanced.allowed) expect(balanced.code).toBe("foreground_required");

    const noAuth = assertActionAllowed(
      ACTION_REQUIREMENTS.PHYSICAL_CLICK,
      policy({ budget: "unrestricted" }),
      background,
    );
    expect(noAuth.allowed).toBe(false);
    if (!noAuth.allowed) expect(noAuth.code).toBe("input_not_authorized");

    expect(
      assertActionAllowed(
        ACTION_REQUIREMENTS.PHYSICAL_CLICK,
        policy({ budget: "unrestricted", allowPhysicalInjection: true }),
        background,
      ),
    ).toEqual({ allowed: true });
  });

  it("restore 需要 unrestricted + allowWindowRestore", () => {
    const noAuth = assertActionAllowed(
      ACTION_REQUIREMENTS.RESTORE_WINDOW,
      policy({ budget: "unrestricted" }),
      minimized,
    );
    expect(noAuth.allowed).toBe(false);
    if (!noAuth.allowed) expect(noAuth.code).toBe("window_restore_not_authorized");

    const quiet = assertActionAllowed(
      ACTION_REQUIREMENTS.RESTORE_WINDOW,
      policy({ allowWindowRestore: true }),
      minimized,
    );
    expect(quiet.allowed).toBe(false);
    if (!quiet.allowed) expect(quiet.code).toBe("foreground_required");

    expect(
      assertActionAllowed(
        ACTION_REQUIREMENTS.RESTORE_WINDOW,
        policy({ budget: "unrestricted", allowWindowRestore: true }),
        minimized,
      ),
    ).toEqual({ allowed: true });
  });

  it("最小化窗口的 activate/input 也必须检查 allowWindowRestore", () => {
    const activate = assertActionAllowed(
      ACTION_REQUIREMENTS.LAUNCH_APP,
      policy({ allowWindowActivation: true }),
      minimized,
    );
    expect(activate.allowed).toBe(false);
    if (!activate.allowed) expect(activate.code).toBe("window_restore_not_authorized");

    const input = assertActionAllowed(
      ACTION_REQUIREMENTS.PHYSICAL_CLICK,
      policy({ budget: "unrestricted", allowPhysicalInjection: true }),
      minimized,
    );
    expect(input.allowed).toBe(false);
    if (!input.allowed) expect(input.code).toBe("window_restore_not_authorized");
  });
});
