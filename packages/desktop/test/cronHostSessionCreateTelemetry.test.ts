import { describe, expect, it, vi } from "vitest";
import { createAutomationDispatcher } from "@raspberrycode/services/node";

function setup() {
  const service = {
    createTask: vi.fn(async () => ({ taskId: "new-session" })),
    resumeTask: vi.fn(async () => {}),
    sendPrompt: vi.fn(async () => {}),
    setAutomationSessionConfig: vi.fn(async () => []),
    setConfigOption: vi.fn(async () => []),
    onDynamicTaskTerminalOutcome: vi.fn(() => () => ({ dispose: () => undefined })),
    setTaskUnread: vi.fn(async () => ({})),
  };
  const report = vi.fn();
  const selection = {
    providerId: "test",
    modelId: "test",
    options: { reasoningLevel: "high" },
  };
  const repo = {
    getRun: vi.fn(async () => null),
    fixRunModelSelection: vi.fn(async () => selection),
    getModelSelectionForDispatch: vi.fn(async () => undefined),
    getBotDeliveryTarget: vi.fn(async () => undefined),
    ensureRunClaimed: vi.fn(async () => undefined),
    markRunOutcome: vi.fn(async () => undefined),
    markRunDispatch: vi.fn(async () => undefined),
    touchManualClaim: vi.fn(async () => undefined),
    releaseManualClaim: vi.fn(async () => undefined),
    markManualRunDispatched: vi.fn(async () => true),
  };
  const dispatcher = createAutomationDispatcher({
    repo: repo as never,
    resolveTargetServices: () => ({
      taskService: service as never,
      modelSelectionService: {
        getView: vi.fn(async () => ({
          effectiveSelection: selection,
          preferredSelection: selection,
        })),
      } as never,
    }),
    logWarn: vi.fn(),
    reportSessionCreate: report,
  });
  const request = {
    automationId: "a1",
    runId: "a1:1000",
    workspacePath: "/private",
    workspaceIdentity: "remote:ssh:host:/private",
    prompt: "prompt",
  };
  return { service, report, dispatcher, request };
}

describe("定时任务的 Session 创建口径", () => {
  it.each(["a1:1000", "a1:manual:1000"])("新建会话 %s 首发 accepted 后才报告", async (runId) => {
    const state = setup();
    let accept!: () => void;
    state.service.sendPrompt.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          accept = resolve;
        }),
    );
    const dispatched = state.dispatcher.dispatchScheduledRun({ ...state.request, runId });
    await vi.waitFor(() => expect(state.service.sendPrompt).toHaveBeenCalledOnce());
    expect(state.report).not.toHaveBeenCalled();
    accept();
    await dispatched;
    expect(state.report).toHaveBeenCalledExactlyOnceWith({
      sessionId: "new-session",
      messageId: runId,
      source: "automation_scheduled",
      workspaceIdentity: state.request.workspaceIdentity,
    });
  });

  it("prompt 创建的任务绑定原会话，多次追加都不报告", async () => {
    const state = setup();
    await state.dispatcher.dispatchScheduledRun({
      ...state.request,
      targetTaskId: "existing",
    });
    await state.dispatcher.dispatchScheduledRun({
      ...state.request,
      runId: "a1:2000",
      targetTaskId: "existing",
    });
    expect(state.service.createTask).not.toHaveBeenCalled();
    expect(state.service.resumeTask).toHaveBeenCalledTimes(2);
    expect(state.service.sendPrompt).toHaveBeenCalledTimes(2);
    expect(state.report).not.toHaveBeenCalled();
  });

  it("新建后首发拒绝不报告", async () => {
    const state = setup();
    state.service.sendPrompt.mockRejectedValue(new Error("rejected"));
    await expect(state.dispatcher.dispatchScheduledRun(state.request)).rejects.toThrow(
      "rejected",
    );
    expect(state.report).not.toHaveBeenCalled();
  });
});
