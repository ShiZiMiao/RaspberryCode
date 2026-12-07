import { describe, expect, it } from "vitest";
import { SessionEventType, type SessionEvent } from "@raspberrycode/contracts";
import { mapComputerUseOperationEvent } from "../src/raspberrycode-protocol/computer-use-operation-event.js";

function sessionEvent(
  type: SessionEvent["type"],
  payload: unknown = {},
  turnId = "turn-1",
): SessionEvent {
  return {
    id: "event-1",
    sessionId: "session-1",
    turnId,
    traceId: "trace-1",
    timestamp: new Date(1_700_000_000_000),
    sequenceNumber: 1,
    type,
    payload,
  } as SessionEvent;
}

describe("mapComputerUseOperationEvent isolatedDesktop", () => {
  it("环境变量开启时，所有事件都携带 isolatedDesktop", () => {
    const env = { RASPBERRYCODE_CUA_ISOLATED_DESKTOP: "1" };
    const mapped = mapComputerUseOperationEvent(
      sessionEvent(SessionEventType.TurnStarted),
      env,
    );
    expect(mapped).toMatchObject({ kind: "turn-started", isolatedDesktop: true });
  });

  it("环境变量关闭时，不携带 isolatedDesktop", () => {
    const mapped = mapComputerUseOperationEvent(sessionEvent(SessionEventType.TurnStarted), {});
    expect(mapped).toMatchObject({ kind: "turn-started" });
    expect(mapped).not.toHaveProperty("isolatedDesktop");
  });

  it("tool-scheduled 同时保留 computerUse 判定与 isolatedDesktop", () => {
    const mapped = mapComputerUseOperationEvent(
      sessionEvent(SessionEventType.ToolCallScheduled, {
        toolCallId: "call-1",
        toolName: "mcp__node_repl__js",
        input: { code: "await setupComputerUseRuntime()" },
      }),
      { RASPBERRYCODE_CUA_ISOLATED_DESKTOP: "true" },
    );
    expect(mapped).toMatchObject({
      kind: "tool-scheduled",
      computerUse: true,
      isolatedDesktop: true,
    });
  });

  it("非 CUA 工具不设置 computerUse，但仍携带 isolatedDesktop", () => {
    const mapped = mapComputerUseOperationEvent(
      sessionEvent(SessionEventType.ToolCallScheduled, {
        toolCallId: "call-2",
        toolName: "read_file",
        input: { path: "a.ts" },
      }),
      { RASPBERRYCODE_CUA_ISOLATED_DESKTOP: "1" },
    );
    expect(mapped).toMatchObject({ kind: "tool-scheduled", isolatedDesktop: true });
    expect(mapped).not.toHaveProperty("computerUse");
  });
});
