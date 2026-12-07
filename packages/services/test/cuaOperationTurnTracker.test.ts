import { describe, expect, it } from "vitest";
import type { RaspberryCodeComputerUseOperationEvent } from "@raspberrycode/shared";
import {
  createCuaOperationTurnTracker,
  type CuaOperationState,
} from "../src/raspberrycode-agent/cuaOperationTurnTracker.js";

const workspace = { workspacePath: "/workspace/demo" };

function event(
  sequenceNumber: number,
  payload: Omit<RaspberryCodeComputerUseOperationEvent, "eventId" | "sequenceNumber" | "sessionId" | "timestamp">,
): RaspberryCodeComputerUseOperationEvent {
  return {
    eventId: `event-${sequenceNumber}`,
    sequenceNumber,
    sessionId: "session-1",
    timestamp: 1_700_000_000_000 + sequenceNumber,
    ...payload,
  } as RaspberryCodeComputerUseOperationEvent;
}

describe("cuaOperationTurnTracker isolatedDesktop", () => {
  it("把 isolatedDesktop 透传到激活与清除状态", () => {
    const states: CuaOperationState[] = [];
    const tracker = createCuaOperationTurnTracker({
      reporter: { onStateChanged: (state) => states.push(state) },
    });

    tracker.accept(workspace, event(1, { kind: "turn-started", turnId: "turn-1" }));
    tracker.accept(
      workspace,
      event(2, {
        kind: "tool-scheduled",
        turnId: "turn-1",
        toolCallId: "call-1",
        toolName: "mcp__node_repl__js",
        computerUse: true,
        isolatedDesktop: true,
      }),
    );
    // bootstrap 会把 isolatedDesktop 加到每个事件上；tracker 在 tool-started 时建记录。
    tracker.accept(
      workspace,
      event(3, {
        kind: "tool-started",
        turnId: "turn-1",
        toolCallId: "call-1",
        isolatedDesktop: true,
      }),
    );

    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ active: true, isolatedDesktop: true });

    tracker.accept(workspace, event(4, { kind: "turn-completed", turnId: "turn-1" }));

    expect(states).toHaveLength(2);
    expect(states[1]).toMatchObject({ active: false, isolatedDesktop: true });
  });

  it("普通桌面操作不携带 isolatedDesktop", () => {
    const states: CuaOperationState[] = [];
    const tracker = createCuaOperationTurnTracker({
      reporter: { onStateChanged: (state) => states.push(state) },
    });

    tracker.accept(workspace, event(1, { kind: "turn-started", turnId: "turn-1" }));
    tracker.accept(
      workspace,
      event(2, {
        kind: "tool-scheduled",
        turnId: "turn-1",
        toolCallId: "call-1",
        toolName: "mcp__node_repl__js",
        computerUse: true,
      }),
    );
    tracker.accept(
      workspace,
      event(3, { kind: "tool-started", turnId: "turn-1", toolCallId: "call-1" }),
    );

    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ active: true });
    expect(states[0]).not.toHaveProperty("isolatedDesktop");
  });
});
