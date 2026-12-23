import type { AppSettings } from "@raspberrycode/shared";
import type { InputRouting, SessionConfigState } from "@raspberrycode/shared/raspberrycode-protocol-v4";

export function resolveAppFollowupMode(
  settings: AppSettings | null | undefined,
): SessionConfigState["followupMode"] | null {
  if (!settings) return null;
  return settings.raspberrycodeInteractionBehavior === "guide" ? "guide" : "queue";
}

export function resolveOppositeFollowupDelivery(
  mode: SessionConfigState["followupMode"],
): "startNow" | "queue" {
  // queue 模式的修饰键发送曾被解释成 guide；“立即发送”实际是队列既有的抢占语义。
  return mode === "guide" ? "queue" : "startNow";
}

/** setQueueItemDelivery 被拒绝时按 delivery 与 CLI reasonCode 选择用户可读提示。 */
export function resolveQueueDeliveryFailureMessageKey(
  reasonCode: string | undefined,
  delivery: "queue" | "guide",
): string {
  if (delivery === "queue") return "chat.queue.requeue.failed.generic";
  switch (reasonCode) {
    case "guard.queueItemNotSteerable":
      return "chat.queue.guide.failed.notSteerable";
    case "guard.guideAttachmentsUnsupported":
      return "chat.queue.guide.failed.attachments";
    case "guard.queueItemReserved":
      return "chat.queue.guide.failed.reserved";
    case "guard.queueItemEditLocked":
      return "chat.queue.guide.failed.editLocked";
    default:
      return "chat.queue.guide.failed.generic";
  }
}

export function shouldEnableModifiedEnterSubmit({
  inputRoutingMode,
  isMobileTextInputViewport,
  isMobileOverlay,
}: {
  inputRoutingMode: InputRouting["mode"];
  isMobileTextInputViewport: boolean;
  isMobileOverlay: boolean;
}): boolean {
  // Bug 原因：旧门禁把 draft 和通用移动媒体查询当成了“手机端”，导致桌面新任务以及
  // Windows 窄窗口/触屏设备都没有注册 Ctrl+Enter，事件最终退回 Lexical 默认换行。
  // 产品边界是手机 Web 远控；桌面 continuous 链路不应被视口或指针能力改变语义。
  return inputRoutingMode !== "reject" && !(isMobileOverlay && isMobileTextInputViewport);
}

export function shouldReverseFollowupDeliveryForPointer({
  enabled,
  metaKey = false,
  ctrlKey = false,
  isApplePlatform,
}: {
  enabled: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  isApplePlatform?: boolean;
}): boolean {
  return (
    enabled &&
    (isApplePlatform === undefined
      ? metaKey || ctrlKey
      : isPrimaryFollowupModifierPressed({ isApplePlatform, metaKey, ctrlKey }))
  );
}

export function isPrimaryFollowupModifierPressed({
  isApplePlatform,
  metaKey = false,
  ctrlKey = false,
}: {
  isApplePlatform: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
}): boolean {
  return isApplePlatform ? metaKey : ctrlKey;
}

export interface FollowupModifierTooltip {
  delivery: "startNow" | "queue";
  shortcut: string;
  titleId: "chat.followup.sendNow" | "chat.followup.addToQueue";
}

export function resolveFollowupModifierTooltip({
  enabled,
  canSend,
  modifierPressed,
  followupMode,
  isApplePlatform,
}: {
  enabled: boolean;
  canSend: boolean;
  modifierPressed: boolean;
  followupMode: SessionConfigState["followupMode"] | undefined;
  isApplePlatform: boolean;
}): FollowupModifierTooltip | null {
  if (!enabled || !canSend || !modifierPressed || !followupMode) return null;
  const delivery = resolveOppositeFollowupDelivery(followupMode);
  return {
    delivery,
    shortcut: isApplePlatform ? "⌘ + Enter" : "Ctrl + Enter",
    titleId: delivery === "startNow" ? "chat.followup.sendNow" : "chat.followup.addToQueue",
  };
}
