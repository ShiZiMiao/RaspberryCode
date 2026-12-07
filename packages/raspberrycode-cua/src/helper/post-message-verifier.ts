/**
 * PostMessage 效果验证。
 *
 * 核心事实：`PostMessage` 返回成功只代表消息进了队列，不代表应用处理了。
 * 实测（2026-12-04）：腾讯会议（Qt6）接受 PostMessage 但忽略鼠标消息；
 * 企业微信（Qt5）接受且生效。两者返回值完全一样。
 *
 * 因此每次 PostMessage 动作后必须验证效果，禁止盲目重试同一坐标。
 *
 * 验证信号按可靠性排序：
 * 1. 元素自身的值/勾选/选中状态（最可靠，但只对特定控件可用）；
 * 2. 窗口截图的像素哈希（通用，但动画会造成假阳性）；
 * 3. 都不可用 → `unverifiable`，不据此重试。
 */

import { createHash } from "node:crypto";
import {
  recordPostMessageResult,
  type PostMessageEffect,
} from "./app-capability.ts";
import type { PostClickResult } from "./dispatch.ts";
import { captureWindow } from "./screenshot.ts";
import { readVerificationState } from "./tree.ts";

/** 动作前后的观察快照。 */
export interface PostMessageObservation {
  value?: string;
  toggleState?: number;
  selected?: boolean;
  screenshotHash?: string;
  screenshotUsable: boolean;
}

/**
 * 采集验证信号。
 *
 * 元素有可比较状态时不再截图：截图更贵，且动画会让哈希变化产生假阳性。
 * 只有按钮、菜单项这类没有可读状态的元素才用截图。
 */
export function observeForVerification(
  element: unknown,
  hwnd: bigint,
  kind: string | undefined,
): PostMessageObservation {
  if (element && kind) {
    const state = readVerificationState(element, kind);
    if (
      state.value !== undefined ||
      state.toggleState !== undefined ||
      state.selected !== undefined
    ) {
      return { ...state, screenshotUsable: false };
    }
  }

  const capture = captureWindow(hwnd);
  if (!capture.ok || !capture.png || capture.blank || capture.mayBeFrozen) {
    return { screenshotUsable: false };
  }
  return {
    screenshotHash: createHash("sha1").update(capture.png).digest("hex"),
    screenshotUsable: true,
  };
}

/**
 * 比较前后观察，判定效果。
 *
 * 注意 `suspected_noop` 不是「失败」——它表示「没观察到变化」。
 * 调用方应停止重试同一坐标，改用其他路径或如实告知用户。
 */
export function verifyPostMessageEffect(
  before: PostMessageObservation,
  after: PostMessageObservation,
): PostMessageEffect {
  if (
    before.value !== undefined &&
    after.value !== undefined &&
    before.value !== after.value
  ) {
    return "confirmed";
  }
  if (
    before.toggleState !== undefined &&
    after.toggleState !== undefined &&
    before.toggleState !== after.toggleState
  ) {
    return "confirmed";
  }
  if (
    before.selected !== undefined &&
    after.selected !== undefined &&
    before.selected !== after.selected
  ) {
    return "confirmed";
  }
  if (
    before.screenshotUsable &&
    after.screenshotUsable &&
    before.screenshotHash !== after.screenshotHash
  ) {
    return "confirmed";
  }

  // 有可比较信号但没变化 → 判定为疑似无效。
  if (
    (before.value !== undefined && after.value !== undefined) ||
    (before.toggleState !== undefined && after.toggleState !== undefined) ||
    (before.selected !== undefined && after.selected !== undefined) ||
    (before.screenshotUsable && after.screenshotUsable)
  ) {
    return "suspected_noop";
  }

  return "unverifiable";
}

/**
 * 执行一次 PostMessage 动作并验证效果。
 *
 * 把「前后观察 + 判定 + 记录」收在一处，避免每个调用点重复同样的顺序。
 * 顺序不能反：观察必须在动作之前，否则拿不到基线。
 */
export function runVerifiedPostMessage(input: {
  element: unknown;
  hwnd: bigint;
  kind: string | undefined;
  capabilityKey: string | undefined;
  action: () => PostClickResult;
}): { result: PostClickResult; effect: PostMessageEffect | "refused" } {
  const before = observeForVerification(input.element, input.hwnd, input.kind);
  const result = input.action();
  const effect = result.dispatched
    ? verifyPostMessageEffect(
        before,
        observeForVerification(input.element, input.hwnd, input.kind),
      )
    : "refused";
  recordPostMessageResult(
    input.capabilityKey,
    result.dispatched,
    effect === "refused" ? undefined : effect,
  );
  return { result, effect };
}
