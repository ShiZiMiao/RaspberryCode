/**
 * 滚动 handler。
 *
 * 从 `action-handlers.ts` 抽出：滚动有独立的两条路径（消息投递 / 物理注入），
 * 与点击的派发规划不是同一类职责；抽出后两个文件都能保持在可读范围内。
 */

import { readCoordinate, resolveCoordinate } from "./coordinate.ts";
import { DISPATCH_PATH } from "./dispatch-plan.ts";
import { normalizeHwnd } from "./dispatch.ts";
import { boolParam, budgetParam, intParam, stringParam } from "./handler-support.ts";
import { postScroll, sendScrollAt } from "./input.ts";
import type { SnapshotStore } from "./snapshot-store.ts";
import { readNativeWindowHandle } from "./tree.ts";
import { waitForUserIdle } from "./user-activity.ts";

/** 元素解析函数的最小形状（由 `action-handlers.ts` 注入）。 */
export type ResolveElementForScroll = (
  stateId: string | undefined,
  index: number | undefined,
) => {
  snapshot: { rootElement: unknown };
  node: { bounds?: { left: number; top: number; width: number; height: number } };
  element: unknown;
};

/**
 * 构造滚动 handler。
 *
 * 两条路径：
 *   1. 消息投递（`WM_MOUSEWHEEL`）—— 零干扰，但对 Chromium 无效
 *      （它只认真实输入队列里的滚轮）
 *   2. 物理注入 —— 必生效，抢键鼠
 *
 * 按预算选路。预算为 quiet 时只允许消息投递，若目标不接受就会失败——
 * 这是正确行为，不静默升级到抢键鼠。
 */
export function createScrollHandler(deps: {
  snapshots: SnapshotStore;
  resolveElement: ResolveElementForScroll;
}) {
  const { snapshots, resolveElement } = deps;

  return (params: unknown) => {
    const startedAt = Date.now();
    const wheelCount = intParam(params, "wheelCount");
    if (wheelCount === undefined || wheelCount === 0) {
      throw Object.assign(new Error("wheelCount 缺失或为 0"), { code: "bad_request" });
    }

    // 坐标滚动：不需要元素索引，但仍需要 stateId 定位窗口。
    if (readCoordinate(params)) {
      const target = resolveCoordinate(params, "coordinate", snapshots);
      const budget = budgetParam(params);
      const allowPhysicalInjection = boolParam(params, "allowPhysicalInjection") === true;
      const forcedPath = stringParam(params, "preferPath");

      if (budget !== "unrestricted" && forcedPath !== DISPATCH_PATH.FOREGROUND_SEND_INPUT) {
        const result = postScroll({
          hwnd: target.hwnd,
          screenX: target.screenX,
          screenY: target.screenY,
          wheelCount,
        });
        return {
          path: result.path,
          dispatchStatus: result.ok ? "sent" : "not_sent",
          effect: "unverifiable",
          grabInput: false,
          activatesWindow: false,
          wheelCount,
          budget,
          coordinate: target.coordinate,
          screenPoint: { x: target.screenX, y: target.screenY },
          elapsedMs: Date.now() - startedAt,
        };
      }

      if (!allowPhysicalInjection) {
        throw Object.assign(
          new Error(
            "坐标滚动需要物理注入（抢鼠标），但用户尚未授权。请在设置中开启，或改用 balanced/quiet 预算下的消息投递。",
          ),
          { code: "authorization_required" },
        );
      }

      if (!waitForUserIdle(1000)) {
        throw Object.assign(
          new Error(
            "用户正在操作鼠标键盘；为避免抢走输入，本次滚动已取消。请等用户停手后重试。",
          ),
          { code: "user_active" },
        );
      }
      const result = sendScrollAt({
        screenX: target.screenX,
        screenY: target.screenY,
        wheelCount,
      });
      return {
        path: result.path,
        dispatchStatus: result.ok ? "sent" : "not_sent",
        effect: "unverifiable",
        grabInput: true,
        activatesWindow: false,
        wheelCount,
        budget,
        coordinate: target.coordinate,
        screenPoint: { x: target.screenX, y: target.screenY },
        elapsedMs: Date.now() - startedAt,
      };
    }

    const stateId = stringParam(params, "stateId");
    const index = intParam(params, "index");

    const { snapshot, node, element } = resolveElement(stateId, index);
    if (!node.bounds) {
      throw Object.assign(new Error(`element ${index} 没有可用坐标`), {
        code: "element_unavailable",
      });
    }

    const budget = budgetParam(params);
    const allowPhysicalInjection = boolParam(params, "allowPhysicalInjection") === true;
    const forcedPath = stringParam(params, "preferPath");

    const centerX = Math.round(node.bounds.left + node.bounds.width / 2);
    const centerY = Math.round(node.bounds.top + node.bounds.height / 2);

    const hwnd =
      normalizeHwnd(readNativeWindowHandle(element)) ??
      normalizeHwnd(readNativeWindowHandle(snapshot.rootElement));

    // quiet / balanced：只允许消息投递
    if (budget !== "unrestricted" && forcedPath !== DISPATCH_PATH.FOREGROUND_SEND_INPUT) {
      if (!hwnd) {
        throw Object.assign(new Error("无法获取窗口句柄"), { code: "element_unavailable" });
      }
      const result = postScroll({ hwnd, screenX: centerX, screenY: centerY, wheelCount });
      return {
        path: result.path,
        dispatchStatus: result.ok ? "sent" : "not_sent",
        effect: "unverifiable",
        grabInput: false,
        activatesWindow: false,
        wheelCount,
        budget,
        elapsedMs: Date.now() - startedAt,
      };
    }

    // unrestricted：需要授权才能物理注入
    if (!allowPhysicalInjection) {
      throw Object.assign(
        new Error(
          "滚动需要物理注入（抢鼠标），但用户尚未授权。请在设置中开启，或改用 balanced/quiet 预算下的消息投递。",
        ),
        { code: "authorization_required" },
      );
    }

    if (!waitForUserIdle(1000)) {
      throw Object.assign(
        new Error(
          "用户正在操作鼠标键盘；为避免抢走输入，本次滚动已取消。请等用户停手后重试。",
        ),
        { code: "user_active" },
      );
    }
    const result = sendScrollAt({ screenX: centerX, screenY: centerY, wheelCount });
    return {
      path: result.path,
      dispatchStatus: result.ok ? "sent" : "not_sent",
      effect: "unverifiable",
      grabInput: true,
      activatesWindow: false,
      wheelCount,
      budget,
      elapsedMs: Date.now() - startedAt,
    };
  };
}
