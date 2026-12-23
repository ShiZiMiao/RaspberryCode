// 定时任务派发器（桌面 Host 与远程 Source Server daemon 共用）。
// 职责：把一次 scheduled / manual run 提交给目标 task service，固定模型选择、恢复绑定会话、
// 订阅 Bot 回推与终态结果，并把运行结果回写 automation_runs。
import {
  formatModelPickerValue,
  resolveWorkspaceKey,
  type ModelSelection,
  type RaspberryCodeAutomation,
  type RaspberryCodeAutomationBotDeliveryTarget,
  type RaspberryCodeAutomationRun,
  type RaspberryCodeAutomationRunOutcome,
  type RaspberryCodeAutomationTrigger,
  type RaspberryCodeTaskMode,
  type TraceId,
} from "@raspberrycode/shared";
import type { AutomationRepo } from "#src/session/automationRepo.js";
import type { IModelSelectionService } from "#src/model-provider/providerFacadeServices.js";
import type { IRaspberryCodeTaskService } from "#src/session/raspberrycodeTaskService.js";

export interface AutomationDispatchRequest {
  automationId: string;
  runId: string;
  prompt: string;
  targetTaskId?: string;
  modelSelection?: ModelSelection;
  mode?: RaspberryCodeTaskMode;
  workspacePath: string;
  workspaceIdentity?: string;
  projectId?: string | null;
  hostId?: string;
  additionalDirectories?: string[];
}

export interface AutomationDispatchResult {
  runId: string;
  ok: boolean;
  taskId?: string;
  sessionId?: string;
  error?: string;
  failureKind?: "transient" | "permanent";
}

export interface AutomationTargetServices {
  taskService: IRaspberryCodeTaskService;
  modelSelectionService: IModelSelectionService;
  botsService?: {
    watchAutomationRun(params: {
      target: RaspberryCodeAutomationBotDeliveryTarget;
      runId?: string;
      taskId: string;
      workspacePath: string;
      workspaceIdentity?: string;
    }): Promise<void>;
  };
}

export interface AutomationDispatcherOptions {
  repo: AutomationRepo;
  resolveTargetServices: (request: {
    workspacePath: string;
    workspaceIdentity?: string;
  }) => AutomationTargetServices;
  logWarn: (message: string, error: unknown) => void;
  reportSessionCreate?: (params: {
    sessionId: string;
    messageId: string;
    source: "automation_scheduled";
    workspaceIdentity?: string;
  }) => void;
  now?: () => number;
}

export interface AutomationDispatcher {
  dispatchScheduledRun(request: AutomationDispatchRequest): Promise<{
    taskId: string;
    sessionId: string;
  }>;
  dispatchManualRun(params: {
    automation: RaspberryCodeAutomation;
    run: RaspberryCodeAutomationRun;
  }): Promise<void>;
  dispose(): void;
}

const MANUAL_CLAIM_HEARTBEAT_MS = 60_000;

function cronRunSubscriptionKey(taskId: string, traceId: TraceId): string {
  return `${taskId}\u0000${traceId}`;
}

function parseCronRunScheduledAt(runId: string, automationId: string): number | null {
  const prefix = `${automationId}:`;
  if (!runId.startsWith(prefix)) return null;
  const value = Number(runId.slice(prefix.length).split(":")[0]);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** 在 Automation Select 转为一次 Submission 的边界固定模型身份。 */
export async function resolveAutomationSubmissionModelSelection(params: {
  selection?: ModelSelection;
  fixedSelection?: ModelSelection;
  readSelection?: () => Promise<ModelSelection | undefined>;
  modelSelectionService: Pick<IModelSelectionService, "getView">;
}): Promise<ModelSelection> {
  // 已固定 run 是执行事实；重试不能重新对应账号，更不能被当前读取失败改变。
  if (params.fixedSelection) return params.fixedSelection;
  // Scheduler 的快照可能早于 Host 单向导入；首次执行用持久层校验后的新版意图。
  const selection = params.readSelection ? await params.readSelection() : params.selection;
  if (selection) {
    const view = await params.modelSelectionService.getView({ selection });
    if (view.selectionIssue || !view.effectiveSelection?.options?.reasoningLevel) {
      throw new Error("Automation 模型选择不可用，请重新选择模型与思考档位");
    }
    return view.effectiveSelection;
  }

  const preferredSelection = (await params.modelSelectionService.getView()).preferredSelection;
  if (!preferredSelection?.options?.reasoningLevel) {
    throw new Error("Automation 无法从目标 Host 解析首选模型");
  }
  return preferredSelection;
}

/**
 * 在 prompt 派发前完成 Bot 终态订阅，避免快速任务先完成、后注册 listener 而漏回推。
 */
export async function watchCronRunBotDelivery(params: {
  automationId: string;
  runId?: string;
  workspaceKey: string;
  workspacePath: string;
  workspaceIdentity?: string;
  taskId: string;
  repo: Pick<AutomationRepo, "getBotDeliveryTarget">;
  botsService: NonNullable<AutomationTargetServices["botsService"]>;
}): Promise<boolean> {
  const target = await params.repo.getBotDeliveryTarget(params.automationId, params.workspaceKey);
  if (!target) return false;
  await params.botsService.watchAutomationRun({
    target,
    ...(params.runId ? { runId: params.runId } : {}),
    taskId: params.taskId,
    workspacePath: params.workspacePath,
    ...(params.workspaceIdentity ? { workspaceIdentity: params.workspaceIdentity } : {}),
  });
  return true;
}

async function applyCronRunConfigToExistingTask(params: {
  taskService: IRaspberryCodeTaskService;
  taskId: string;
  traceId: TraceId;
  modelSelection?: ModelSelection;
  mode?: string;
}): Promise<void> {
  let thoughtAppliedWithModel = false;
  let modeAppliedWithModel = false;
  if (params.modelSelection) {
    await params.taskService.setAutomationSessionConfig({
      taskId: params.taskId,
      traceId: params.traceId,
      modelSelection: params.modelSelection,
      thoughtLevel: params.modelSelection.options?.reasoningLevel,
      mode: params.mode?.trim() as RaspberryCodeTaskMode | undefined,
    });
    thoughtAppliedWithModel = true;
    modeAppliedWithModel = true;
  }
  if (!modeAppliedWithModel && params.mode?.trim()) {
    await params.taskService.setConfigOption({
      taskId: params.taskId,
      traceId: params.traceId,
      configId: "mode",
      value: params.mode.trim(),
    });
  }
  if (!thoughtAppliedWithModel && params.modelSelection?.options?.reasoningLevel) {
    await params.taskService.setConfigOption({
      taskId: params.taskId,
      traceId: params.traceId,
      configId: "thought_level",
      value: params.modelSelection.options.reasoningLevel,
    });
  }
}

export function createAutomationDispatcher(
  options: AutomationDispatcherOptions,
): AutomationDispatcher {
  const { repo, resolveTargetServices, logWarn } = options;
  const now = options.now ?? (() => Date.now());
  const cronRunSubscriptions = new Map<string, { dispose(): void }>();

  function disposeCronRunSubscription(key: string): void {
    const disposable = cronRunSubscriptions.get(key);
    if (!disposable) return;
    cronRunSubscriptions.delete(key);
    disposable.dispose();
  }

  async function recordCronRunOutcomeBestEffort(params: {
    runId: string;
    automationId: string;
    workspaceKey: string;
    scheduledAt: number | null;
    trigger: RaspberryCodeAutomationTrigger;
    outcome: RaspberryCodeAutomationRunOutcome;
    error?: string;
  }): Promise<void> {
    try {
      await repo.ensureRunClaimed({
        runId: params.runId,
        automationId: params.automationId,
        workspaceKey: params.workspaceKey,
        scheduledAt: params.scheduledAt,
        trigger: params.trigger,
      });
      await repo.markRunOutcome(params.runId, params.outcome, params.error);
    } catch (error) {
      logWarn(
        `回写定时任务运行结果失败 automation=${params.automationId} runId=${params.runId}`,
        error,
      );
    }
  }

  function markCronRunOutcome(params: {
    runId: string;
    automationId: string;
    workspaceKey: string;
    scheduledAt: number | null;
    trigger: RaspberryCodeAutomationTrigger;
    outcome: RaspberryCodeAutomationRunOutcome;
    error?: string;
  }): void {
    void recordCronRunOutcomeBestEffort(params);
  }

  async function releaseManualClaimBestEffort(params: {
    automationId: string;
    runId: string;
    workspaceKey: string;
  }): Promise<void> {
    try {
      await repo.releaseManualClaim(params.automationId, params.workspaceKey);
    } catch (error) {
      logWarn(
        `释放 manual automation claim 失败 automation=${params.automationId} runId=${params.runId}`,
        error,
      );
    }
  }

  async function settleCronRunTerminalOutcome(params: {
    runId: string;
    automationId: string;
    workspaceKey: string;
    scheduledAt: number | null;
    trigger: RaspberryCodeAutomationTrigger;
    outcome: Exclude<RaspberryCodeAutomationRunOutcome, "running">;
    error?: string;
  }): Promise<void> {
    await recordCronRunOutcomeBestEffort(params);
    if (params.trigger !== "manual") return;
    await releaseManualClaimBestEffort(params);
  }

  function trackCronRunOutcome(params: {
    taskService: IRaspberryCodeTaskService;
    taskId: string;
    traceId: TraceId;
    workspacePath: string;
    workspaceIdentity?: string;
    runId: string;
    automationId: string;
    workspaceKey: string;
    scheduledAt: number | null;
    trigger: RaspberryCodeAutomationTrigger;
  }): void {
    const key = cronRunSubscriptionKey(params.taskId, params.traceId);
    disposeCronRunSubscription(key);
    markCronRunOutcome({ ...params, outcome: "running" });
    const disposable = params.taskService.onDynamicTaskTerminalOutcome(params.taskId)((result) => {
      if (result.inputId !== params.traceId) return;
      void settleCronRunTerminalOutcome({
        ...params,
        outcome: result.outcome,
        error: result.error,
      });
      // 定时任务在后台完成后统一置为未读，真正打开 task 时再由导航链路清除。
      void params.taskService.setTaskUnread({
        taskId: params.taskId,
        workspacePath: params.workspacePath,
        ...(params.workspaceIdentity ? { workspaceIdentity: params.workspaceIdentity } : {}),
        unread: true,
      });
      disposeCronRunSubscription(key);
    });
    const claimHeartbeat =
      params.trigger === "manual"
        ? startManualClaimHeartbeat({
            ...params,
            repo,
          })
        : null;
    cronRunSubscriptions.set(key, {
      dispose() {
        claimHeartbeat?.dispose();
        disposable.dispose();
      },
    });
  }

  function startManualClaimHeartbeat(params: {
    automationId: string;
    runId: string;
    workspaceKey: string;
    repo: Pick<AutomationRepo, "touchManualClaim">;
  }): { dispose(): void } {
    const timer = setInterval(() => {
      void params.repo
        .touchManualClaim(params.automationId, params.workspaceKey)
        .catch((error) =>
          logWarn(
            `续租 manual automation claim 失败 automation=${params.automationId} runId=${params.runId}`,
            error,
          ),
        );
    }, MANUAL_CLAIM_HEARTBEAT_MS);
    return { dispose: () => clearInterval(timer) };
  }

  async function dispatchScheduledRun(request: AutomationDispatchRequest): Promise<{
    taskId: string;
    sessionId: string;
  }> {
    const targetServices = resolveTargetServices(request);
    const taskService = targetServices.taskService;
    const modelSelectionService = targetServices.modelSelectionService;
    // 长期配置是原意图；首次派发在目标 Host 解析后固定。已有 run 必须直接复用，
    // 不能因账号变化或本次 Registry 读取失败重新解释历史执行选择。
    const existingRun = await repo.getRun(request.runId);
    const resolvedSubmissionModelSelection = await resolveAutomationSubmissionModelSelection({
      selection: request.modelSelection,
      fixedSelection: existingRun?.modelSelection,
      modelSelectionService,
      // Repo 已在读取前完成离线导入；不再为迁移绕行 Agent/账号服务。
      // 未迁入或损坏的新值仍由此入口明确拒绝，不能当成跟随 Workspace。
      readSelection: () =>
        repo.getModelSelectionForDispatch(request.automationId, resolveWorkspaceKey(request)),
    });
    const submissionModelSelection = await repo.fixRunModelSelection(
      request.runId,
      resolvedSubmissionModelSelection,
    );
    let trackedKey: string | null = null;
    const workspaceKey = resolveWorkspaceKey(request);
    const trigger: RaspberryCodeAutomationTrigger = request.runId.includes(":manual:")
      ? "manual"
      : "schedule";
    const scheduledAt = parseCronRunScheduledAt(request.runId, request.automationId);
    try {
      const task = request.targetTaskId
        ? { taskId: request.targetTaskId }
        : await taskService.createTask({
            projectId: request.projectId,
            workspacePath: request.workspacePath,
            workspaceIdentity: request.workspaceIdentity,
            additionalDirectories: request.additionalDirectories,
            model: formatModelPickerValue(submissionModelSelection),
            mode: request.mode,
            thoughtLevel: submissionModelSelection.options?.reasoningLevel,
            automationId: request.automationId,
          });
      // 未绑定会话时不能沿用 createTask 的 session trace 作为首条 prompt trace：
      // CLI 无法从 inputId 还原 manual/schedule admission。
      // 建会话 trace 与执行 runId 是两种身份；两条派发路径的 prompt 都必须统一使用 runId。
      const promptTraceId = request.runId as TraceId;
      if (request.targetTaskId) {
        // 绑定会话在 app 重启或切换 workspace 后通常不处于 active；旧实现直接
        // setConfig/sendPrompt 会立即报 Session is not active，看起来像「立即运行」没有触发。
        await taskService.resumeTask({
          taskId: task.taskId,
          workspacePath: request.workspacePath,
          workspaceIdentity: request.workspaceIdentity,
          additionalDirectories: request.additionalDirectories,
          model: formatModelPickerValue(submissionModelSelection),
          thoughtLevel: submissionModelSelection.options?.reasoningLevel,
          automationId: request.automationId,
        });
        await applyCronRunConfigToExistingTask({
          taskService,
          taskId: task.taskId,
          traceId: promptTraceId,
          modelSelection: submissionModelSelection,
          mode: request.mode,
        });
      }
      const botsService = targetServices.botsService;
      if (botsService) {
        try {
          await watchCronRunBotDelivery({
            automationId: request.automationId,
            runId: promptTraceId,
            workspaceKey,
            workspacePath: request.workspacePath,
            ...(request.workspaceIdentity ? { workspaceIdentity: request.workspaceIdentity } : {}),
            taskId: task.taskId,
            repo,
            botsService,
          });
        } catch (error) {
          // Bot 回推是 best-effort 辅助通道；配置/凭据/订阅失败不能阻断 automation 派发与结算。
          logWarn(
            `automation Bot delivery subscription failed automation=${request.automationId} provider=unknown`,
            error,
          );
        }
      }
      trackedKey = cronRunSubscriptionKey(task.taskId, promptTraceId);
      trackCronRunOutcome({
        taskService,
        taskId: task.taskId,
        traceId: promptTraceId,
        workspacePath: request.workspacePath,
        workspaceIdentity: request.workspaceIdentity,
        runId: request.runId,
        automationId: request.automationId,
        workspaceKey,
        scheduledAt,
        trigger,
      });
      await taskService.sendPrompt({
        taskId: task.taskId,
        traceId: promptTraceId,
        content: request.prompt,
        clientMode: "desktop-continuous",
        automationId: request.automationId,
      });
      // prompt 创建的定时任务带 targetTaskId，追加原会话不能计成 session_create。
      if (!request.targetTaskId) {
        options.reportSessionCreate?.({
          sessionId: task.taskId,
          messageId: promptTraceId,
          source: "automation_scheduled",
          workspaceIdentity: request.workspaceIdentity,
        });
      }
      return { taskId: task.taskId, sessionId: task.taskId };
    } catch (error) {
      if (trackedKey) disposeCronRunSubscription(trackedKey);
      markCronRunOutcome({
        runId: request.runId,
        automationId: request.automationId,
        workspaceKey,
        scheduledAt,
        trigger,
        outcome: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  async function dispatchManualRun(params: {
    automation: RaspberryCodeAutomation;
    run: RaspberryCodeAutomationRun;
  }): Promise<void> {
    let result: Awaited<ReturnType<typeof dispatchScheduledRun>>;
    try {
      result = await dispatchScheduledRun({
        automationId: params.automation.automationId,
        runId: params.run.runId,
        prompt: params.automation.prompt,
        targetTaskId: params.automation.targetTaskId,
        modelSelection: params.run.modelSelection ?? params.automation.modelSelection,
        mode: params.automation.mode,
        workspacePath: params.automation.workspacePath,
        workspaceIdentity: params.automation.workspaceIdentity,
        projectId: params.automation.projectId,
        hostId: params.automation.hostId,
        additionalDirectories: params.automation.additionalDirectories,
      });
    } catch (error) {
      logWarn(
        `direct manual automation dispatch failed automation=${params.automation.automationId} runId=${params.run.runId}`,
        error,
      );
      await settleManualDispatchFailureBestEffort({
        repo,
        automationId: params.automation.automationId,
        runId: params.run.runId,
        workspaceKey: params.automation.workspaceKey,
        dispatchError: error,
        logWarn,
      });
      throw error;
    }

    try {
      await repo.markManualRunDispatched({
        runId: params.run.runId,
        sessionId: result.sessionId,
        dispatchedAt: now(),
      });
    } catch (error) {
      logWarn(
        `回写 manual automation 派发成功状态失败 automation=${params.automation.automationId} runId=${params.run.runId}`,
        error,
      );
    }
  }

  return {
    dispatchScheduledRun,
    dispatchManualRun,
    dispose() {
      for (const key of Array.from(cronRunSubscriptions.keys())) {
        disposeCronRunSubscription(key);
      }
    },
  };
}

async function settleManualDispatchFailureBestEffort(params: {
  repo: AutomationRepo;
  automationId: string;
  runId: string;
  workspaceKey: string;
  dispatchError: unknown;
  logWarn: (message: string, error: unknown) => void;
}): Promise<void> {
  const errorMessage =
    params.dispatchError instanceof Error
      ? params.dispatchError.message
      : String(params.dispatchError);
  try {
    await params.repo.markRunDispatch({
      runId: params.runId,
      dispatchStatus: "failed_to_dispatch",
      error: errorMessage,
    });
  } catch (error) {
    params.logWarn(
      `回写 manual automation 派发失败状态失败 automation=${params.automationId} runId=${params.runId}`,
      error,
    );
  }
  try {
    await params.repo.releaseManualClaim(params.automationId, params.workspaceKey);
  } catch (error) {
    params.logWarn(
      `释放 manual automation claim 失败 automation=${params.automationId} runId=${params.runId}`,
      error,
    );
  }
}
