/**
 * 键盘输入 handler。
 *
 * 从 `action-handlers.ts` 抽出：键盘输入恒走物理注入，与点击/派发的
 * 路径选择不是同一类职责；抽出后两个文件都能各自保持在可读范围内。
 *
 * 授权判断仍由 runtime 负责（预算 + 物理注入开关）。本模块只做
 * 「执行前复查窗口状态」：最小化窗口未授权恢复时，在 focusElement /
 * SendInput 之前拒绝。
 */

import { DISPATCH_PATH } from "./dispatch-plan.ts";
import { normalizeHwnd } from "./dispatch.ts";
import { captureDesktopState, restoreCursorTo, verifyRestoration } from "./foreground.ts";
import { boolParam, intParam, stringParam } from "./handler-support.ts";
import { sendKeyChord, sendText } from "./input.ts";
import { focusElement } from "./patterns.ts";
import { readNativeWindowHandle } from "./tree.ts";
import { waitForUserIdle } from "./user-activity.ts";
import { assertWindowActionOrThrow } from "./window-state.ts";

/** 元素解析函数的最小形状（由 `action-handlers.ts` 注入）。 */
export type ResolveElementForKey = (
  stateId: string | undefined,
  index: number | undefined,
) => {
  snapshot: { rootElement: unknown };
  element: unknown;
};

/**
 * 构造键盘输入 handler。
 *
 * 支持三种形态，按参数自动判定：
 *   - `text` 有值且 `chord` 为空 → 逐字符输入（Unicode 事件，支持中文与 emoji）
 *   - `chord` 有值 → 按键或组合键（虚拟键码）
 *   - 两者都有 → 先按键，再输入文本
 *
 * **恒走物理注入**：键盘依赖焦点，消息投递给后台窗口无效（实测 Chromium/WPF/WinUI）。
 */
export function createKeyHandler(resolveElement: ResolveElementForKey) {
  return (params: unknown) => {
    const startedAt = Date.now();
    const chord = stringParam(params, "chord");
    const text = stringParam(params, "text");
    const holdMs = intParam(params, "holdMs") ?? 0;
    const restoreCursor = boolParam(params, "restoreCursor") !== false;
    const allowWindowRestore = boolParam(params, "allowWindowRestore") === true;

    if (!chord && !text) {
      throw Object.assign(new Error("key 需要 chord 或 text"), { code: "bad_request" });
    }

    // 键盘输入会抢走用户正在用的键盘；先等停手，超时取消。
    if (!waitForUserIdle(1000)) {
      throw Object.assign(
        new Error(
          "用户正在操作鼠标键盘；为避免抢走输入，本次键盘输入已取消。" +
            "请等用户停手后重试，不要连续重试。",
        ),
        { code: "user_active" },
      );
    }

    // 可选：先给目标元素焦点。没有焦点时键盘输入会打到别处。
    const targetIndex = intParam(params, "targetIndex");
    const stateId = stringParam(params, "stateId");
    if (targetIndex !== undefined && stateId) {
      const { snapshot, element } = resolveElement(stateId, targetIndex);
      // 聚焦会激活窗口；最小化时还会恢复窗口。未授权时必须在
      // focusElement / SendInput 之前拒绝。
      assertWindowActionOrThrow(normalizeHwnd(readNativeWindowHandle(snapshot.rootElement)), {
        budget: "unrestricted",
        allowWindowActivation: true,
        allowWindowRestore,
        requiresActivation: false,
      });
      // 焦点是靠 UIA SetFocus 拿的，它会激活窗口——这点与二级同性质
      focusElement(element);
    }

    const before = captureDesktopState();
    const results: { step: string; ok: boolean; injected: number; unknownKey?: string }[] = [];

    try {
      if (chord) {
        const result = sendKeyChord(chord, holdMs);
        results.push({ step: `chord:${chord}`, ...result });
        if (!result.ok) {
          throw Object.assign(
            new Error(
              result.unknownKey
                ? `无法发送组合键 "${chord}"：键 "${result.unknownKey}" 不能与修饰键组合。` +
                  "请改用 text 参数直接输入该字符，或用 set_value 设置文本。"
                : `发送组合键 "${chord}" 失败`,
            ),
            { code: "element_unavailable" },
          );
        }
      }

      if (text) {
        const result = sendText(text);
        results.push({ step: `text:${text.length}chars`, ...result });
        if (!result.ok) {
          throw Object.assign(new Error(`输入文本失败（${text.length} 字符）`), {
            code: "element_unavailable",
          });
        }
      }
    } finally {
      if (restoreCursor) restoreCursorTo(before);
    }

    const restored = verifyRestoration(before);
    const totalInjected = results.reduce((sum, r) => sum + r.injected, 0);

    return {
      path: DISPATCH_PATH.FOREGROUND_SEND_INPUT,
      dispatchStatus: totalInjected > 0 ? "sent" : "not_sent",
      effect: totalInjected > 0 ? "unverifiable" : "refused",
      grabInput: true,
      activatesWindow: true,
      cursorRestored: restoreCursor ? restored.cursorRestored : true,
      injectedEvents: totalInjected,
      steps: results,
      elapsedMs: Date.now() - startedAt,
    };
  };
}
