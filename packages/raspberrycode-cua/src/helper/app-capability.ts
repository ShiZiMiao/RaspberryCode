/**
 * 应用能力探测与缓存。
 *
 * 为什么需要它：Qt 应用不能按「是不是 Qt」一刀切。实测（2026-12-04）：
 * - Anytxt（Qt5）：UIA 7 节点，只有窗口框架；
 * - 腾讯会议（Qt6）：UIA 85 节点，深层 group 树；
 * - dsh-pet（PySide6）：UIA 1 节点；
 * - PixPin（Qt5，提权）：PostMessage 返回 ERROR_ACCESS_DENIED；
 * - 企业微信（Qt5）：PostMessage 接受。
 *
 * 因此派发策略必须基于**实测能力**，而不是框架名。
 *
 * 缓存键是 `pid + windowKey`：窗口重建会换 HWND，进程重启会换 pid，
 * Helper 重启会清空本模块的 Map——三种失效都自然发生，不需要额外失效逻辑。
 */

import type { HostKind } from "./host-kind.ts";
import type { WindowState } from "./window-state.ts";

/** PostMessage 动作的效果判定。 */
export type PostMessageEffect = "confirmed" | "suspected_noop" | "unverifiable";

/** 单个应用窗口的能力画像。字段含义见 spec §3.4。 */
export interface AppCapability {
  /** 宿主分类（chromium / wpf / qt …），仅用于解释，不替代实测能力。 */
  hostKind: HostKind;
  uiaNodeCount: number;
  /** UIA 树是否足够丰富（> 10 节点）。 */
  uiaRich: boolean;
  /**
   * MSAA 可访问子节点数。
   *
   * 当前恒为 0：MSAA 不作为通用回退（spec §2 非目标）。
   * 保留字段是为了让收据能解释「为什么没走 MSAA」，而不是假装探测过。
   */
  msaaChildren: number;
  elevated: boolean;
  layered: boolean;
  /** PostMessage 是否至少被系统接受过一次。 */
  postMessageAccepted: boolean;
  /**
   * PostMessage 是否被确认有效。
   *
   * `undefined` 表示尚未验证；`false` 表示连续两次 `suspected_noop`，
   * 后续不再优先走 PostMessage。
   */
  postMessageEffective: boolean | undefined;
}

/** UIA 节点数超过该阈值视为「树足够丰富」。 */
const UIA_RICH_THRESHOLD = 10;

/** 连续多少次 suspected_noop 后判定 PostMessage 无效。 */
const NOOP_STREAK_LIMIT = 2;

interface CapabilityEntry {
  capability: AppCapability;
  noopStreak: number;
}

const cache = new Map<string, CapabilityEntry>();

/** 生成缓存键。窗口标识缺失时返回 undefined（不缓存）。 */
export function capabilityKey(
  pid: number | undefined,
  windowKey: string | undefined,
): string | undefined {
  if (!windowKey) return undefined;
  return `${pid ?? "?"}:${windowKey}`;
}

/** 由节点数、窗口状态与宿主分类构造能力画像。 */
export function buildCapability(
  nodeCount: number,
  state: WindowState | undefined,
  hostKind: HostKind = "unknown",
): AppCapability {
  return {
    hostKind,
    uiaNodeCount: nodeCount,
    uiaRich: nodeCount > UIA_RICH_THRESHOLD,
    msaaChildren: 0,
    elevated: state?.isElevated ?? false,
    layered: state?.isLayered ?? false,
    postMessageAccepted: false,
    postMessageEffective: undefined,
  };
}

export function rememberCapability(
  key: string | undefined,
  capability: AppCapability,
): void {
  if (!key) return;
  cache.set(key, { capability, noopStreak: 0 });
}

export function getCapability(key: string | undefined): AppCapability | undefined {
  return key ? cache.get(key)?.capability : undefined;
}

/**
 * 记录一次 PostMessage 结果。
 *
 * 连续两次 `suspected_noop` 才判定无效：单次无变化可能是动画、
 * 异步加载或验证信号本身不敏感，一次就降级会误伤正常应用。
 */
export function recordPostMessageResult(
  key: string | undefined,
  accepted: boolean,
  effect: PostMessageEffect | undefined,
): void {
  if (!key) return;
  const entry = cache.get(key);
  if (!entry) return;

  const capability: AppCapability = {
    ...entry.capability,
    postMessageAccepted: accepted,
  };
  let noopStreak = entry.noopStreak;

  if (effect === "confirmed") {
    capability.postMessageEffective = true;
    noopStreak = 0;
  } else if (effect === "suspected_noop") {
    noopStreak += 1;
    if (noopStreak >= NOOP_STREAK_LIMIT) {
      capability.postMessageEffective = false;
    }
  }

  cache.set(key, { capability, noopStreak });
}

/** 清空缓存。Helper 重启时进程退出自然清空；测试用。 */
export function clearCapabilities(): void {
  cache.clear();
}
