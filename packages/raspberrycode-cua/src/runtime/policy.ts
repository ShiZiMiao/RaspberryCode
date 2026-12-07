/**
 * 电脑控制的统一动作策略。
 *
 * 三原则在这里变成可执行的不变量：
 * 1. 默认 0 打扰：`quiet` 只允许 `none` 动作。
 * 2. 未开启物理注入授权：绝不执行 `input` 动作。
 * 3. 未开启窗口恢复授权：绝不恢复/弹出最小化窗口。
 *
 * 所有 handler 必须经过 `assertActionAllowed`，禁止各自判断预算与授权。
 */

/** 动作对用户桌面的打扰等级。 */
export type DisturbanceLevel = "none" | "activate" | "input" | "restore";

/** 动作策略。由宿主从用户设置注入，模型不可修改。 */
export interface ActionPolicy {
  budget: "quiet" | "balanced" | "unrestricted";
  /** 允许激活后台窗口；前台应用不受影响。 */
  allowWindowActivation: boolean;
  /** 允许物理注入（抢键鼠）。 */
  allowPhysicalInjection: boolean;
  /** 允许恢复最小化窗口。 */
  allowWindowRestore: boolean;
}

/** 目标窗口状态。由 Helper 在执行前探测。 */
export interface TargetState {
  isForeground: boolean;
  isMinimized: boolean;
  isVisible: boolean;
  isElevated: boolean;
  isLayered: boolean;
}

/** 动作声明：它需要什么等级，以及是否可能恢复最小化窗口。 */
export interface ActionRequirement {
  name: string;
  level: DisturbanceLevel;
  /**
   * 即使 level 是 `activate` 或 `input`，只要动作可能把最小化窗口恢复，
   * 也必须检查 `allowWindowRestore`。
   */
  restoresMinimizedWindow?: boolean;
}

export type PolicyErrorCode =
  | "window_activation_not_authorized"
  | "window_restore_not_authorized"
  | "window_minimized"
  | "input_not_authorized"
  | "foreground_required";

export type PolicyDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: PolicyErrorCode;
      message: string;
      actionSent: false;
    };

function deny(code: PolicyErrorCode, message: string): PolicyDecision {
  return { allowed: false, code, message, actionSent: false };
}

/**
 * 判断动作是否允许。
 *
 * 顺序很重要：
 * 1. 先处理最小化窗口——它比普通 activate/input 更严格。
 * 2. 再按 level 判断预算与授权。
 */
export function assertActionAllowed(
  action: ActionRequirement,
  policy: ActionPolicy,
  target: TargetState,
): PolicyDecision {
  // 最小化窗口：任何会恢复/激活它的动作都需要窗口恢复授权。
  if (target.isMinimized && (action.level === "restore" || action.restoresMinimizedWindow)) {
    if (!policy.allowWindowRestore) {
      return deny(
        "window_restore_not_authorized",
        `${action.name} 需要恢复最小化窗口，但用户尚未开启“允许恢复最小化窗口”。不要重试，如实告知用户。`,
      );
    }
    if (policy.budget !== "unrestricted") {
      return deny(
        "foreground_required",
        `${action.name} 需要恢复最小化窗口，但当前预算为 ${policy.budget}。这是用户的设定，不能由调用方修改。`,
      );
    }
    return { allowed: true };
  }

  switch (action.level) {
    case "none":
      return { allowed: true };

    case "activate":
      // 前台应用本来就在前台，激活它不算打扰。
      if (target.isForeground) return { allowed: true };
      if (!policy.allowWindowActivation) {
        return deny(
          "window_activation_not_authorized",
          `${action.name} 需要把后台窗口切到前台，但用户尚未开启“允许激活后台窗口”。不要重试，如实告知用户。`,
        );
      }
      return { allowed: true };

    case "input":
      if (policy.budget !== "unrestricted") {
        return deny(
          "foreground_required",
          `${action.name} 需要物理注入（会抢占鼠标键盘），但当前预算为 ${policy.budget}。这是用户的设定，不能由调用方修改。`,
        );
      }
      if (!policy.allowPhysicalInjection) {
        return deny(
          "input_not_authorized",
          `${action.name} 需要用户在设置中显式授权物理注入（抢鼠标键盘），当前未授权。不要重试，如实告知用户。`,
        );
      }
      return { allowed: true };

    case "restore":
      if (!policy.allowWindowRestore) {
        return deny(
          "window_restore_not_authorized",
          `${action.name} 需要恢复最小化窗口，但用户尚未开启“允许恢复最小化窗口”。不要重试，如实告知用户。`,
        );
      }
      if (policy.budget !== "unrestricted") {
        return deny(
          "foreground_required",
          `${action.name} 需要恢复最小化窗口，但当前预算为 ${policy.budget}。这是用户的设定，不能由调用方修改。`,
        );
      }
      return { allowed: true };
  }
}

/** 常见动作的声明，避免各 handler 散落字符串。 */
export const ACTION_REQUIREMENTS = Object.freeze({
  OBSERVE: { name: "观察", level: "none" },
  POST_MESSAGE_CLICK: { name: "后台点击", level: "none" },
  // UIA 语义动作可能激活/恢复最小化窗口，因此也要检查窗口恢复授权。
  AX_ACTION: { name: "无障碍语义动作", level: "activate", restoresMinimizedWindow: true },
  // 物理注入会 SetForegroundWindow，可能把最小化窗口恢复。
  PHYSICAL_CLICK: { name: "物理点击", level: "input", restoresMinimizedWindow: true },
  PHYSICAL_DRAG: { name: "拖拽", level: "input", restoresMinimizedWindow: true },
  KEYBOARD_INPUT: { name: "键盘输入", level: "input", restoresMinimizedWindow: true },
  PASTE: { name: "粘贴", level: "input", restoresMinimizedWindow: true },
  RESTORE_WINDOW: { name: "恢复窗口", level: "restore" },
  LAUNCH_APP: { name: "启动应用", level: "activate", restoresMinimizedWindow: true },
} satisfies Record<string, ActionRequirement>);
