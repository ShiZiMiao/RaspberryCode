import { hostname } from "node:os";
import {
  createServerHostServices,
  disposeServiceResourcesAndWait,
  materializeRaspberryCodeBuiltinProviderConfig,
  getAppConfigDir,
  RASPBERRYCODE_BUILTIN_PROVIDER_CONFIG_FILE_ENV,
  createTopicResourcePeers,
  AutomationRepo,
  createAutomationDispatcher,
  createAutomationScheduler,
  createServiceLogger,
  type AutomationDispatcher,
} from "@raspberrycode/services/node";
import {
  IBotsService,
  IModelSelectionService,
  IRaspberryCodeAgentService,
  IRaspberryCodeTaskService,
} from "@raspberrycode/services";
import { RASPBERRYCODE_APP_VERSION_ENV, RASPBERRYCODE_VERSION } from "@raspberrycode/shared";
import { createCoreHttpServer } from "./http.js";
import { createIngressToken } from "./ingressToken.js";
import { installParentDisconnectHandler } from "./parentDisconnect.js";
import { resolveCoreServerId } from "./serverIdentity.js";
import { createTaskActivityTracker } from "./taskActivityTracker.js";
import { CORE_HEARTBEAT_INTERVAL_MS } from "../contracts.js";
import { resolveServerLayout } from "../runtime/paths.js";

declare const __RASPBERRYCODE_BUILTIN_PROVIDER_CONFIG_JSON__: string | undefined;

export async function runServerCore(generation: number): Promise<void> {
  // Bug 原因：Agent 的模型请求头从 RASPBERRYCODE_APP_VERSION 读 App 版本，缺失时回退到 CLI 包版本
  // （0.17.0）。本地由 Desktop main 注入；远端 Core 由 SSH/WSL/Docker exec → Supervisor fork 拉起，
  // 整条链都没有这个 env，远端请求于是报 0.17.0（按客户端版本拦截的网关会拒绝）。升级时旧 Supervisor
  // 会拉起新 release 的 Core，所以只能由 Core 用自身编译期版本写入，Agent spawn 时继承。
  process.env[RASPBERRYCODE_APP_VERSION_ENV] = RASPBERRYCODE_VERSION;
  let shutdown: ((reason: string) => Promise<void>) | undefined;
  let parentDisconnected = false;
  let disposeParentDisconnectHandler = (): void => undefined;
  disposeParentDisconnectHandler = installParentDisconnectHandler(() => {
    if (shutdown) void shutdown("parent-disconnected");
    else parentDisconnected = true;
  });
  const layout = resolveServerLayout(process.env.RASPBERRYCODE_SERVER_ROOT?.trim());
  const topicResourcePeers = createTopicResourcePeers();
  const explicitRaspberryCodeBuiltinProviderConfigFilePath =
    process.env[RASPBERRYCODE_BUILTIN_PROVIDER_CONFIG_FILE_ENV]?.trim();
  // Built-in Config 物化到所属 Environment 配置根（~/.raspberrycode/v2）而不是 release 自带的 runtime 目录：
  // release 目录是不可变的，同一 releaseId 重装时 assertExistingReleaseMatches 会重算整棵树的
  // 内容哈希，多出的物化文件会让校验失败。
  const raspberrycodeBuiltinProviderConfigFilePath = explicitRaspberryCodeBuiltinProviderConfigFilePath
    ? explicitRaspberryCodeBuiltinProviderConfigFilePath
    : typeof __RASPBERRYCODE_BUILTIN_PROVIDER_CONFIG_JSON__ === "string"
      ? await materializeRaspberryCodeBuiltinProviderConfig({
          environmentConfigRoot: getAppConfigDir(),
          content: __RASPBERRYCODE_BUILTIN_PROVIDER_CONFIG_JSON__,
        })
      : undefined;
  if (!raspberrycodeBuiltinProviderConfigFilePath) {
    throw new Error(
      `当前构建未嵌入 RaspberryCode Built-in Provider Config，且未设置 ${RASPBERRYCODE_BUILTIN_PROVIDER_CONFIG_FILE_ENV}`,
    );
  }
  const sourceServerId = (await resolveCoreServerId()) ?? hostname() ?? "raspberrycode-server";
  const automationLogger = createServiceLogger("automation-scheduler");
  let automationDispatcher: AutomationDispatcher | null = null;
  const { services, workspaceIdentityMapper, migrationFailedPathCount } =
    await createServerHostServices({
      sourceServerId,
      raspberrycodeBuiltinProviderConfigFilePath,
      providerProvisioningTargetEnabled: true,
      topicResourceRelayChannel: (request) => topicResourcePeers.getChannel(request),
      onAutomationManualRunRequested: async (params) => {
        if (!automationDispatcher) {
          throw new Error("Automation dispatcher is not ready");
        }
        await automationDispatcher.dispatchManualRun(params);
      },
    });
  // 远程 workspace 的 automation 记录、运行历史与调度由常驻 daemon 持有；
  // 桌面应用关闭后 daemon 仍按计划触发，不依赖窗口 Host 或桌面连接。
  const automationRepo = new AutomationRepo();
  const automationTaskService = services.getOptional(IRaspberryCodeTaskService);
  if (!automationTaskService) {
    throw new Error("Automation task service is not initialized");
  }
  const automationModelSelectionService = services.getOptional(IModelSelectionService);
  if (!automationModelSelectionService) {
    throw new Error("Automation model selection service is not initialized");
  }
  const automationBotsService = services.getOptional(IBotsService);
  automationDispatcher = createAutomationDispatcher({
    repo: automationRepo,
    resolveTargetServices: () => ({
      taskService: automationTaskService,
      modelSelectionService: automationModelSelectionService,
      botsService: automationBotsService,
    }),
    logWarn: (message, error) => automationLogger.warn(undefined, message, error),
  });
  const automationScheduler = createAutomationScheduler({
    repo: automationRepo,
    dispatch: async (request) => {
      try {
        const result = await automationDispatcher!.dispatchScheduledRun(request);
        return { runId: request.runId, ok: true, ...result };
      } catch (error) {
        return {
          runId: request.runId,
          ok: false,
          failureKind: "transient",
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    log: (level, message) => {
      if (level === "error") automationLogger.error(undefined, message);
      else if (level === "warn") automationLogger.warn(undefined, message);
      else automationLogger.info(undefined, message);
    },
  });
  const taskActivityTracker = createTaskActivityTracker(services.getOptional(IRaspberryCodeAgentService));
  const ingressToken = await createIngressToken(layout);
  const http = await createCoreHttpServer(services, {
    serverId: sourceServerId,
    ingressToken,
    migrationFailedPathCount,
    workspaceIdentityMapper,
    topicResourcePeers,
  });
  // HTTP 入口就绪后再启动常驻调度，避免 daemon 尚未可连接时先派发任务。
  await automationScheduler.start();
  const send = (message: unknown): Promise<void> => {
    if (typeof process.send !== "function" || process.connected === false) return Promise.resolve();
    return new Promise((resolve) => {
      try {
        process.send?.(message, () => resolve());
      } catch {
        // 父进程断连后的最后一条生命周期消息不应阻塞资源释放。
        resolve();
      }
    });
  };
  // ready.version 的语义是 Core 版本；不能误发 Node runtime 版本常量
  // （22.16.0），否则消费方读取会拿到错误值。
  await send({
    type: "ready",
    host: http.host,
    port: http.port,
    version: RASPBERRYCODE_VERSION,
    ...(process.env.RASPBERRYCODE_SERVER_RELEASE_ID?.trim()
      ? { releaseId: process.env.RASPBERRYCODE_SERVER_RELEASE_ID.trim() }
      : {}),
    generation,
  });
  let shutdownStarted = false;
  let lastRunningTaskCount = taskActivityTracker.readRunningTaskCount();
  const activitySubscription = taskActivityTracker.onDidChangeRunningTaskCount(
    (runningTaskCount) => {
      lastRunningTaskCount = runningTaskCount;
      void send({
        type: "task-activity",
        runningTasks: taskActivityTracker.readRunningTasks(),
        runningTaskCount,
      });
    },
  );
  let heartbeatInFlight: Promise<void> | undefined;
  const heartbeat = setInterval(() => {
    if (heartbeatInFlight) return;
    heartbeatInFlight = Promise.resolve(taskActivityTracker.readRunningTaskCount())
      .then((runningTaskCount) => {
        if (runningTaskCount !== lastRunningTaskCount) {
          lastRunningTaskCount = runningTaskCount;
          void send({
            type: "task-activity",
            runningTasks: taskActivityTracker.readRunningTasks(),
            runningTaskCount,
          });
        }
        void send({
          type: "heartbeat",
          runningTasks: taskActivityTracker.readRunningTasks(),
          at: Date.now(),
          runningTaskCount,
        });
      })
      .catch(() => {
        void send({
          type: "heartbeat",
          runningTasks: taskActivityTracker.readRunningTasks(),
          at: Date.now(),
          runningTaskCount: lastRunningTaskCount,
        });
      })
      .finally(() => {
        heartbeatInFlight = undefined;
      });
  }, CORE_HEARTBEAT_INTERVAL_MS);
  shutdown = async (reason: string): Promise<void> => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    disposeParentDisconnectHandler();
    clearInterval(heartbeat);
    activitySubscription.dispose();
    taskActivityTracker.dispose();
    await automationScheduler.dispose().catch(() => undefined);
    automationDispatcher?.dispose();
    try {
      automationRepo.close();
    } catch {
      // 忽略：退出路径尽力而为。
    }
    await http.close().catch(() => undefined);
    await disposeServiceResourcesAndWait(services).catch(() => undefined);
    await send({ type: "shutdown-ack" });
    await send({ type: "exit", reason });
    try {
      process.disconnect?.();
    } catch {
      // 父进程已断连时 disconnect 可能报告 IPC_CHANNEL_CLOSED；不影响资源已释放后的退出。
    }
    // 仅设置 exitCode 无法关闭 Agent/SQLite 等仍持有的事件循环；Supervisor 的有界停止
    // 会因此等待到超时。资源释放完成后显式退出，确保 stop/restart/uninstall 真正收口。
    process.exit(0);
  };
  if (parentDisconnected) void shutdown("parent-disconnected");
  process.on("message", (message: unknown) => {
    if (
      typeof message === "object" &&
      message !== null &&
      "command" in message &&
      message.command === "shutdown"
    ) {
      void shutdown("requested");
    }
  });
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}
