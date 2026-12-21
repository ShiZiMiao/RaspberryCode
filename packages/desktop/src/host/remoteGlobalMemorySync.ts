import type {
  IRaspberryCodeAgentService,
  IMemoryService,
  ISettingService,
} from "@raspberrycode/services";
import { resolveLocalGlobalMemoryMachineId } from "@raspberrycode/services/node";
import {
  DEFAULT_RASPBERRYCODE_MODEL_CONTEXT_BUDGET_STRATEGY,
  type RaspberryCodeGlobalMemorySyncSnapshot,
} from "@raspberrycode/shared";

const GLOBAL_MEMORY_SYNC_INTERVAL_MS = 60 * 60 * 1000;

export interface RemoteGlobalMemorySyncLogger {
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
}

export interface RemoteGlobalMemorySyncController {
  /** 包装远程 Agent service：拦截 session 创建/恢复/关闭并应答运行时偏好。 */
  decorateAgentService(service: IRaspberryCodeAgentService): IRaspberryCodeAgentService;
  dispose(): void;
}

/**
 * 远程 Global Memory 同步控制器。
 *
 * - 本机是 source of truth：session 创建/恢复时推送本机快照，并取回远程 namespace 快照。
 * - 长会话每小时拉取一次；session close 前强制拉取一次。
 * - 远程 session 的运行时偏好由本机应答，machineId 使用本机持久化 UUID。
 */
export function createRemoteGlobalMemorySyncController(options: {
  localMemoryService: IMemoryService;
  localSettingService: ISettingService;
  logger: RemoteGlobalMemorySyncLogger;
  intervalMs?: number;
  /** 测试注入；生产使用本机持久化 UUID。 */
  resolveMachineId?: () => Promise<string>;
}): RemoteGlobalMemorySyncController {
  const activeSessions = new Map<
    string,
    {
      sessionId: string;
      workspacePath: string;
      workspaceIdentity?: string;
      remoteSessionId?: string;
    }
  >();
  let currentService: IRaspberryCodeAgentService | undefined;
  let preferencesSubscription: { dispose(): void } | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  let machineIdPromise: Promise<string> | undefined;

  const resolveMachineId = (): Promise<string> =>
    (machineIdPromise ??= (options.resolveMachineId ?? resolveLocalGlobalMemoryMachineId)());

  async function isGlobalMemoryEnabled(): Promise<boolean> {
    try {
      const settings = await options.localSettingService.get();
      return settings.globalMemoryEnabled === true;
    } catch {
      return false;
    }
  }

  async function respondPreferences(
    service: IRaspberryCodeAgentService,
    request: { requestId: string },
  ): Promise<void> {
    try {
      const settings = await options.localSettingService.get();
      await service.respondSessionRuntimePreferences({
        requestId: request.requestId,
        resolution: {
          status: "resolved",
          preferences: {
            memoryEnabled: settings.memoryEnabled !== false,
            globalMemoryEnabled: settings.globalMemoryEnabled === true,
            globalMemoryMachineId: await resolveMachineId(),
            nativeSearchEnhancementsEnabled: settings.nativeSearchEnhancementsEnabled !== false,
            toolSearchMode: settings.toolSearchMode ?? "off",
            ...(settings.compactThreshold
              ? { compactThreshold: settings.compactThreshold }
              : {}),
            askUserQuestionAutoResolutionEnabled:
              settings.askUserQuestionAutoResolutionEnabled !== false,
            totalTokensReminderEnabled: settings.totalTokensReminderEnabled === true,
            agentAlwaysBackgroundEnabled: settings.agentAlwaysBackgroundEnabled !== false,
            modelContextBudgetStrategy: DEFAULT_RASPBERRYCODE_MODEL_CONTEXT_BUDGET_STRATEGY,
          },
        },
      });
    } catch (error) {
      options.logger.warn("remote global memory preferences response failed", {
        error: error instanceof Error ? error.message : String(error),
        requestId: request.requestId,
      });
    }
  }

  async function syncSession(
    service: IRaspberryCodeAgentService,
    target: {
      sessionId: string;
      workspacePath: string;
      workspaceIdentity?: string;
      remoteSessionId?: string;
    },
    mode: "push-pull" | "pull",
  ): Promise<void> {
    if (disposed) return;
    if (!(await isGlobalMemoryEnabled())) return;
    try {
      const machineId = await resolveMachineId();
      const snapshot: RaspberryCodeGlobalMemorySyncSnapshot =
        mode === "push-pull"
          ? await options.localMemoryService.buildGlobalMemorySyncSnapshot({ machineId })
          : { version: 1, machineId, facts: [], tombstones: [] };
      const result = await service.syncGlobalMemory({ ...target, snapshot });
      if (result.accepted && result.snapshot) {
        await options.localMemoryService.applyGlobalMemorySyncSnapshot(result.snapshot);
      }
    } catch (error) {
      options.logger.warn("remote global memory sync failed", {
        error: error instanceof Error ? error.message : String(error),
        mode,
        sessionId: target.sessionId,
      });
    }
  }

  function ensureTimer(): void {
    if (timer) return;
    timer = setInterval(() => {
      const service = currentService;
      if (!service) return;
      for (const target of activeSessions.values()) {
        void syncSession(service, target, "pull");
      }
    }, options.intervalMs ?? GLOBAL_MEMORY_SYNC_INTERVAL_MS);
    timer.unref?.();
  }

  return {
    decorateAgentService(service) {
      currentService = service;
      preferencesSubscription?.dispose();
      preferencesSubscription = service.onDynamicSessionRuntimePreferencesRequest()((request) => {
        void respondPreferences(service, request);
      });
      ensureTimer();
      return new Proxy(service, {
        get(target, property) {
          if (property === "createSession") {
            return async (params: Parameters<IRaspberryCodeAgentService["createSession"]>[0]) => {
              const snapshot = await target.createSession(params);
              const sessionId = snapshot.session.sessionId;
              const sessionTarget = {
                sessionId,
                workspacePath: params.workspacePath,
                ...(params.workspaceIdentity
                  ? { workspaceIdentity: params.workspaceIdentity }
                  : {}),
                ...(params.remoteSessionId ? { remoteSessionId: params.remoteSessionId } : {}),
              };
              activeSessions.set(sessionId, sessionTarget);
              void syncSession(target, sessionTarget, "push-pull");
              return snapshot;
            };
          }
          if (property === "resumeSession") {
            return async (params: Parameters<IRaspberryCodeAgentService["resumeSession"]>[0]) => {
              const snapshot = await target.resumeSession(params);
              const sessionTarget = {
                sessionId: params.sessionId,
                workspacePath: params.workspacePath,
                ...(params.workspaceIdentity
                  ? { workspaceIdentity: params.workspaceIdentity }
                  : {}),
                ...(params.remoteSessionId ? { remoteSessionId: params.remoteSessionId } : {}),
              };
              activeSessions.set(params.sessionId, sessionTarget);
              void syncSession(target, sessionTarget, "push-pull");
              return snapshot;
            };
          }
          if (property === "closeSession") {
            return async (params: Parameters<IRaspberryCodeAgentService["closeSession"]>[0]) => {
              const sessionTarget = activeSessions.get(params.sessionId) ?? {
                sessionId: params.sessionId,
                workspacePath: params.workspacePath,
                ...(params.workspaceIdentity
                  ? { workspaceIdentity: params.workspaceIdentity }
                  : {}),
                ...(params.remoteSessionId ? { remoteSessionId: params.remoteSessionId } : {}),
              };
              await syncSession(target, sessionTarget, "pull");
              activeSessions.delete(params.sessionId);
              return target.closeSession(params);
            };
          }
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
    dispose() {
      disposed = true;
      currentService = undefined;
      preferencesSubscription?.dispose();
      preferencesSubscription = undefined;
      if (timer) clearInterval(timer);
      timer = undefined;
      activeSessions.clear();
    },
  };
}
