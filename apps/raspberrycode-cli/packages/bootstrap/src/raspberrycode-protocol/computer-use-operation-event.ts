import { SessionEventType, type SessionEvent } from "@raspberrycode/contracts";
import {
  RASPBERRYCODE_CUA_ISOLATED_DESKTOP_ENV,
  type RaspberryCodeComputerUseOperationEvent,
} from "@raspberrycode/shared";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * 独立桌面 Beta 是否开启。
 *
 * 与 runtime 读取同一个 Host 注入的环境变量；renderer 只在该字段为 true 时
 * 自动打开预览标签页。环境变量在应用启动时快照，运行期不会变化。
 */
function isIsolatedDesktopEnabled(env: Record<string, string | undefined>): boolean {
  const raw = env[RASPBERRYCODE_CUA_ISOLATED_DESKTOP_ENV]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

/**
 * 这个 cell 是否在用 Computer Use。
 *
 * 只做布尔判定，不从源码里抽取动作名：源码形态会随 node_repl SDK 演进（如改成 `getApp()` +
 * 绑定对象 + `computer.*`），字符串匹配迟早一种都命中不了；测试夹具也容易喂入 SDK 从不
 * 产出的扁平形态，让 CI 假绿。
 *
 * 锚点选 `setupComputerUseRuntime`，因为它是模型**必须原样照抄**的引导语句，且这是架构强制
 * 而非文档软要求：RaspberryCode 的 node_repl 每个 cell 都是全新 Worker、SDK 绑定不跨 cell，所以
 * 参考文档写明「The first executable statement of every CUA cell must be this bootstrap,
 * and the bootstrap and the actions must be in the same cell」。凡用 CUA 的 cell 必然含它。
 *
 * Browser Use 的 `agent.browsers.*` 不含该引导，不会命中。
 */
function usesComputerUse(input: unknown): boolean {
  const code = nonEmptyString(asRecord(input).code);
  if (!code) return false;
  return code.includes("setupComputerUseRuntime");
}

function baseEvent(event: SessionEvent, isolatedDesktop: boolean) {
  return {
    eventId: String(event.id),
    sequenceNumber: event.sequenceNumber,
    sessionId: String(event.sessionId),
    timestamp: event.timestamp.getTime(),
    ...(isolatedDesktop ? { isolatedDesktop: true } : {}),
  };
}

export function mapComputerUseOperationEvent(
  event: SessionEvent,
  env: Record<string, string | undefined> = process.env,
): RaspberryCodeComputerUseOperationEvent | undefined {
  const turnId = event.turnId ? String(event.turnId) : undefined;
  const payload = asRecord(event.payload);
  const isolatedDesktop = isIsolatedDesktopEnabled(env);
  switch (event.type) {
    case SessionEventType.TurnStarted:
      return turnId
        ? { ...baseEvent(event, isolatedDesktop), kind: "turn-started", turnId }
        : undefined;
    case SessionEventType.TurnComplete:
      return turnId
        ? { ...baseEvent(event, isolatedDesktop), kind: "turn-completed", turnId }
        : undefined;
    case SessionEventType.TurnError:
      return turnId
        ? { ...baseEvent(event, isolatedDesktop), kind: "turn-failed", turnId }
        : undefined;
    case SessionEventType.ToolCallScheduled: {
      const toolCallId = nonEmptyString(payload.toolCallId);
      const toolName = nonEmptyString(payload.toolName);
      return turnId && toolCallId && toolName
        ? {
            ...baseEvent(event, isolatedDesktop),
            kind: "tool-scheduled",
            turnId,
            toolCallId,
            toolName,
            ...(toolName === "mcp__node_repl__js" && usesComputerUse(payload.input)
              ? { computerUse: true as const }
              : {}),
          }
        : undefined;
    }
    case SessionEventType.ToolCallStarted: {
      const toolCallId = nonEmptyString(payload.toolCallId);
      if (!toolCallId) return undefined;
      const toolName = nonEmptyString(payload.toolName);
      return {
        ...baseEvent(event, isolatedDesktop),
        kind: "tool-started",
        ...(turnId ? { turnId } : {}),
        toolCallId,
        ...(toolName ? { toolName } : {}),
      };
    }
    case SessionEventType.SessionEnded:
      return { ...baseEvent(event, isolatedDesktop), kind: "session-closed" };
    default:
      return undefined;
  }
}
