import { describe, expect, it, vi } from "vitest";

import type {
  IRaspberryCodeAgentService,
  IMemoryService,
  ISettingService,
} from "@raspberrycode/services";
import type { RaspberryCodeGlobalMemorySyncSnapshot } from "@raspberrycode/shared";

import { createRemoteGlobalMemorySyncController } from "../src/host/remoteGlobalMemorySync.js";

const LOCAL_SNAPSHOT: RaspberryCodeGlobalMemorySyncSnapshot = {
  version: 1,
  machineId: "machine-a",
  facts: [{ name: "local-fact", content: "local", hash: "local-hash" }],
  tombstones: [],
};

const REMOTE_SNAPSHOT: RaspberryCodeGlobalMemorySyncSnapshot = {
  version: 1,
  machineId: "machine-a",
  facts: [{ name: "remote-fact", content: "remote", hash: "remote-hash" }],
  tombstones: [],
};

function createFakeAgentService() {
  const preferencesListeners = new Set<(request: { requestId: string }) => void>();
  const service = {
    createSession: vi.fn(async () => ({
      session: { sessionId: "session-1" },
    })),
    resumeSession: vi.fn(async () => ({
      session: { sessionId: "session-2" },
    })),
    closeSession: vi.fn(async () => true),
    syncGlobalMemory: vi.fn(async () => ({ accepted: true, snapshot: REMOTE_SNAPSHOT })),
    respondSessionRuntimePreferences: vi.fn(async () => undefined),
    onDynamicSessionRuntimePreferencesRequest:
      () => (listener: (request: { requestId: string }) => void) => {
        preferencesListeners.add(listener);
        return { dispose: () => preferencesListeners.delete(listener) };
      },
    emitPreferencesRequest: (request: { requestId: string }) => {
      for (const listener of preferencesListeners) listener(request);
    },
  };
  return service;
}

function createFakeMemoryService() {
  return {
    buildGlobalMemorySyncSnapshot: vi.fn(async () => LOCAL_SNAPSHOT),
    applyGlobalMemorySyncSnapshot: vi.fn(async () => undefined),
  };
}

function createFakeSettingService(globalMemoryEnabled: boolean) {
  return {
    get: vi.fn(async () => ({
      memoryEnabled: true,
      globalMemoryEnabled,
      nativeSearchEnhancementsEnabled: true,
      toolSearchMode: "off",
      askUserQuestionAutoResolutionEnabled: true,
      totalTokensReminderEnabled: false,
      agentAlwaysBackgroundEnabled: true,
    })),
  };
}

function createController(input: {
  agentService: ReturnType<typeof createFakeAgentService>;
  memoryService: ReturnType<typeof createFakeMemoryService>;
  settingService: ReturnType<typeof createFakeSettingService>;
}) {
  const controller = createRemoteGlobalMemorySyncController({
    localMemoryService: input.memoryService as unknown as IMemoryService,
    localSettingService: input.settingService as unknown as ISettingService,
    logger: { info: vi.fn(), warn: vi.fn() },
    resolveMachineId: async () => "machine-a",
  });
  const decorated = controller.decorateAgentService(
    input.agentService as unknown as IRaspberryCodeAgentService,
  );
  return { controller, decorated };
}

describe("remote global memory sync controller", () => {
  it("pushes the local snapshot on session create and applies the remote snapshot", async () => {
    const agentService = createFakeAgentService();
    const memoryService = createFakeMemoryService();
    const settingService = createFakeSettingService(true);
    const { controller, decorated } = createController({
      agentService,
      memoryService,
      settingService,
    });

    await decorated.createSession({
      workspacePath: "/remote/workspace",
      workspaceIdentity: "remote-identity",
    });
    await vi.waitFor(() => {
      expect(memoryService.applyGlobalMemorySyncSnapshot).toHaveBeenCalledWith(REMOTE_SNAPSHOT);
    });

    expect(memoryService.buildGlobalMemorySyncSnapshot).toHaveBeenCalledWith({
      machineId: "machine-a",
    });
    expect(agentService.syncGlobalMemory).toHaveBeenCalledWith({
      sessionId: "session-1",
      workspacePath: "/remote/workspace",
      workspaceIdentity: "remote-identity",
      snapshot: LOCAL_SNAPSHOT,
    });
    controller.dispose();
  });

  it("pulls before closing a session", async () => {
    const agentService = createFakeAgentService();
    const memoryService = createFakeMemoryService();
    const settingService = createFakeSettingService(true);
    const { controller, decorated } = createController({
      agentService,
      memoryService,
      settingService,
    });

    await decorated.closeSession({
      sessionId: "session-1",
      workspacePath: "/remote/workspace",
    });

    expect(agentService.syncGlobalMemory).toHaveBeenCalledWith({
      sessionId: "session-1",
      workspacePath: "/remote/workspace",
      snapshot: { version: 1, machineId: "machine-a", facts: [], tombstones: [] },
    });
    expect(agentService.closeSession).toHaveBeenCalled();
    controller.dispose();
  });

  it("answers runtime preferences with the local machine id", async () => {
    const agentService = createFakeAgentService();
    const memoryService = createFakeMemoryService();
    const settingService = createFakeSettingService(true);
    const { controller } = createController({
      agentService,
      memoryService,
      settingService,
    });

    agentService.emitPreferencesRequest({ requestId: "request-1" });
    await vi.waitFor(() => {
      expect(agentService.respondSessionRuntimePreferences).toHaveBeenCalledWith({
        requestId: "request-1",
        resolution: {
          status: "resolved",
          preferences: expect.objectContaining({
            memoryEnabled: true,
            globalMemoryEnabled: true,
            globalMemoryMachineId: "machine-a",
          }),
        },
      });
    });
    controller.dispose();
  });

  it("skips sync when global memory is disabled", async () => {
    const agentService = createFakeAgentService();
    const memoryService = createFakeMemoryService();
    const settingService = createFakeSettingService(false);
    const { controller, decorated } = createController({
      agentService,
      memoryService,
      settingService,
    });

    await decorated.createSession({ workspacePath: "/remote/workspace" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(memoryService.buildGlobalMemorySyncSnapshot).not.toHaveBeenCalled();
    expect(agentService.syncGlobalMemory).not.toHaveBeenCalled();
    controller.dispose();
  });
});
