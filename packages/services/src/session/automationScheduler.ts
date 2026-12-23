// 定时任务调度状态机（桌面 main scheduler 进程与远程 Source Server daemon 共用）。
// 职责：轮询 tasks-index 的 automations，事务认领到期任务与 manual run，维护 misfire 跳过、
// single-flight 认领、成功结算、失败退避重试；实际派发由调用方注入的 dispatch 完成。
import {
  resolveWorkspaceKey,
  type ModelSelection,
  type RaspberryCodeAutomation,
  type RaspberryCodeAutomationRun,
  type RaspberryCodeAutomationTrigger,
  type RaspberryCodeTaskMode,
} from "@raspberrycode/shared";
import { AutomationRepo } from "#src/session/automationRepo.js";
import { computeAutomationNextRunAt, isOneShotAutomation } from "#src/session/automationCron.js";

/** 轮询间隔：cron 最小粒度是分钟，20s 轮询足以按时命中且开销低。 */
export const AUTOMATION_SCHEDULER_POLL_INTERVAL_MS = 20_000;
/**
 * misfire 宽限：next_run_at 早于 now 超过该值，视为「关机/休眠/退出期间错过的窗口」→ 记 skipped 不补跑。
 * 取值需明显大于一次正常轮询延迟（避免把正常到点误判成 misfire），又能覆盖短暂卡顿。
 */
export const AUTOMATION_SCHEDULER_MISFIRE_GRACE_MS = 5 * 60_000;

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

export interface AutomationSchedulerOptions {
  repo: AutomationRepo;
  dispatch: (request: AutomationDispatchRequest) => Promise<AutomationDispatchResult>;
  log: (level: "info" | "warn" | "error", message: string) => void;
  pollIntervalMs?: number;
  misfireGraceMs?: number;
  now?: () => number;
}

export interface AutomationScheduler {
  start(): Promise<void>;
  dispose(): Promise<void>;
  wake(automationId: string): void;
  requestTick(): void;
}

type InFlight = {
  automationId: string;
  workspaceKey: string;
  trigger: RaspberryCodeAutomationTrigger;
};

export function createAutomationScheduler(options: AutomationSchedulerOptions): AutomationScheduler {
  const { repo, dispatch, log } = options;
  const pollIntervalMs = options.pollIntervalMs ?? AUTOMATION_SCHEDULER_POLL_INTERVAL_MS;
  const misfireGraceMs = options.misfireGraceMs ?? AUTOMATION_SCHEDULER_MISFIRE_GRACE_MS;
  const now = options.now ?? (() => Date.now());

  /** runId → 在途派发上下文；等 dispatch 回报后结算。scheduler 重启丢失时靠 claimDue 的僵尸回收兜底。 */
  const inFlight = new Map<string, InFlight>();
  let ticking = false;
  let tickRequested = false;
  let schedulerReady = false;
  let disposed = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  /** 派发时间戳：优先用 next_run_at（重试期间不变，保证 runId 稳定），退到 retry_at / now。 */
  function resolveScheduledAt(automation: RaspberryCodeAutomation, currentNow: number): number {
    return automation.nextRunAt ?? automation.retryAt ?? currentNow;
  }

  function buildRunId(automationId: string, scheduledAt: number): string {
    return `${automationId}:${scheduledAt}`;
  }

  async function tick(): Promise<void> {
    if (disposed || !schedulerReady || ticking) return;
    ticking = true;
    try {
      do {
        tickRequested = false;
        try {
          const currentNow = now();
          const claimed = await repo.claimDue(currentNow);
          for (const automation of claimed) {
            await handleClaimed(automation, currentNow);
          }
          const manualRuns = await repo.claimManualRuns(currentNow);
          for (const manualRun of manualRuns) {
            await handleClaimedManual(manualRun.automation, manualRun.run);
          }
        } catch (error) {
          log("error", `tick failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        // manual run 的唤醒可能与当前 tick 重叠；因 ticking=true 直接丢弃会让
        // 用户仍需等待下一轮 20 秒轮询。记录 pending，并在本轮完成后立即补跑。
      } while (tickRequested && !disposed);
    } finally {
      ticking = false;
    }
  }

  function requestTick(): void {
    if (disposed) return;
    if (!schedulerReady || ticking) {
      tickRequested = true;
      return;
    }
    void tick();
  }

  async function handleClaimed(
    automation: RaspberryCodeAutomation,
    currentNow: number,
  ): Promise<void> {
    const scheduledAt = resolveScheduledAt(automation, currentNow);
    const runId = buildRunId(automation.automationId, scheduledAt);
    const workspaceKey = resolveWorkspaceKey({
      workspacePath: automation.workspacePath,
      workspaceIdentity: automation.workspaceIdentity,
    });
    const isRetry = automation.dispatchAttempts > 0;

    // misfire：首轮（非重试）且计划触发时间已远早于 now → 认定错过窗口，跳过不补跑。
    const missed =
      !isRetry && automation.nextRunAt != null && automation.nextRunAt <= currentNow - misfireGraceMs;
    if (missed) {
      // 纯一次性任务（如 delayMinutes 落成的 minute scheduleRule）错过窗口后，
      // 通用重算会给出 anchorAt + k*interval 的下一周期，让“只跑一次”的提醒在后续周期
      // 继续执行。一次性语义是确定的目标时刻，错过即终态，不得再排程新的执行承诺。
      const finalize = isOneShotAutomation(automation);
      const nextRunAt = finalize ? null : computeAutomationNextRunAt(automation, currentNow);
      await repo.skipAndReschedule({
        automationId: automation.automationId,
        runId,
        workspaceKey,
        scheduledAt,
        reason: "computer_asleep_or_app_not_running",
        nextRunAt,
        finalize,
      });
      log(
        "info",
        `skip missed window automation=${automation.automationId} scheduledAt=${scheduledAt}${finalize ? " finalized=one-shot" : ""}`,
      );
      return;
    }

    // 正常派发：先落/更新 run 台账（claimed），再发起派发。
    await repo.upsertRunClaimed({
      runId,
      automationId: automation.automationId,
      workspaceKey,
      scheduledAt,
      trigger: "schedule",
      // 原意图在 dispatch request 中传递，首次有效选择由目标 Host 固定；此处不提前冻结。
    });
    inFlight.set(runId, {
      automationId: automation.automationId,
      workspaceKey,
      trigger: "schedule",
    });
    const run = await repo.getRun(runId);
    postDispatchRequest(automation, runId, run?.modelSelection);
  }

  function postDispatchRequest(
    automation: RaspberryCodeAutomation,
    runId: string,
    fixedSelection?: RaspberryCodeAutomationRun["modelSelection"],
  ): void {
    const request: AutomationDispatchRequest = {
      automationId: automation.automationId,
      runId,
      prompt: automation.prompt,
      ...(automation.targetTaskId ? { targetTaskId: automation.targetTaskId } : {}),
      ...((fixedSelection ?? automation.modelSelection)
        ? { modelSelection: fixedSelection ?? automation.modelSelection }
        : {}),
      ...(automation.mode ? { mode: automation.mode } : {}),
      workspacePath: automation.workspacePath,
      projectId: automation.projectId,
      hostId: automation.hostId,
      additionalDirectories: automation.additionalDirectories,
      ...(automation.workspaceIdentity ? { workspaceIdentity: automation.workspaceIdentity } : {}),
    };
    void dispatch(request)
      .then((result) => settleDispatchResult(result))
      .catch((error: unknown) =>
        settleDispatchResult({
          runId,
          ok: false,
          failureKind: "transient",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  }

  async function handleClaimedManual(
    automation: RaspberryCodeAutomation,
    run: RaspberryCodeAutomationRun,
  ): Promise<void> {
    inFlight.set(run.runId, {
      automationId: automation.automationId,
      workspaceKey: resolveWorkspaceKey({
        workspacePath: automation.workspacePath,
        workspaceIdentity: automation.workspaceIdentity,
      }),
      trigger: "manual",
    });
    postDispatchRequest(automation, run.runId, run.modelSelection);
  }

  async function settleDispatchResult(result: AutomationDispatchResult): Promise<void> {
    if (disposed) return;
    const context = inFlight.get(result.runId);
    inFlight.delete(result.runId);
    const settledAt = now();
    // 从 runId 还原 automationId（context 丢失时兜底，如 scheduler 重启后收到迟到回报）。
    const automationId = context?.automationId ?? result.runId.split(":")[0]!;
    const workspaceKey = context?.workspaceKey;
    const trigger: RaspberryCodeAutomationTrigger =
      context?.trigger ?? (result.runId.includes(":manual:") ? "manual" : "schedule");
    const settleManualClaim = async (ok: boolean): Promise<void> => {
      // host ok 只表示 prompt accepted/queued，真实终态由 host subscription
      // 收口；scheduler 仅在派发失败、没有可等待 turn 时释放 manual claim。
      if (ok) return;
      await releaseManualClaimForSettledRun({
        repo,
        automationId,
        runId: result.runId,
        workspaceKey,
        logError: (message) => log("error", message),
      });
    };

    if (result.ok) {
      if (trigger === "manual") {
        await repo.markManualRunDispatched({
          runId: result.runId,
          sessionId: result.sessionId ?? null,
          dispatchedAt: settledAt,
        });
        await settleManualClaim(true);
        return;
      }
      await repo.markRunDispatch({
        runId: result.runId,
        dispatchStatus: "dispatched",
        sessionId: result.sessionId ?? null,
      });
      const automation = await repo.get(automationId);
      const nextRunAt = automation ? computeAutomationNextRunAt(automation, settledAt) : null;
      await repo.markDispatched(automationId, { dispatchedAt: settledAt, nextRunAt });
      return;
    }

    await repo.markRunDispatch({
      runId: result.runId,
      dispatchStatus: "failed_to_dispatch",
      error: result.error ?? "dispatch failed",
    });
    if (trigger === "manual") {
      await settleManualClaim(false);
      return;
    }
    const kind = result.failureKind ?? "transient";
    await repo.markDispatchFailed(automationId, {
      failedAt: settledAt,
      error: result.error ?? "dispatch failed",
      kind,
      // transient 达上限后循环任务跳下一个正常 next_run_at。
      nextRunAt: await repo
        .get(automationId)
        .then((automation) => (automation ? computeAutomationNextRunAt(automation, settledAt) : null)),
    });
  }

  async function dispose(): Promise<void> {
    if (disposed) return;
    disposed = true;
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    // 释放本进程仍在途的认领，避免下次启动等到 CLAIM_STALE 才回收。
    for (const [, context] of inFlight) {
      try {
        if (context.trigger === "manual") {
          await repo.releaseManualClaim(context.automationId, context.workspaceKey);
        } else {
          await repo.releaseClaim(context.automationId);
        }
      } catch {
        // 忽略：退出路径尽力而为。
      }
    }
    inFlight.clear();
  }

  return {
    async start() {
      await repo.ensureReady();
      schedulerReady = true;
      log("info", "cron scheduler started");
      requestTick();
      pollTimer = setInterval(requestTick, pollIntervalMs);
    },
    dispose,
    wake(automationId: string) {
      if (disposed) return;
      log("info", `manual run wake requested automation=${automationId}`);
      requestTick();
    },
    requestTick,
  };
}

/**
 * manual run 派发失败后的 single-flight 释放。
 * scheduler 重启 / inFlight 丢失后仍可能收到迟到回报；manual single-flight 锁必须用
 * run 台账或 automation 兜回 workspaceKey，否则会卡到 stale 回收。
 */
async function releaseManualClaimForSettledRun(params: {
  repo: AutomationRepo;
  automationId: string;
  runId: string;
  workspaceKey?: string;
  logError: (message: string) => void;
}): Promise<void> {
  try {
    const releaseWorkspaceKey =
      params.workspaceKey ??
      (await params.repo.getRun(params.runId).then((run) => run?.workspaceKey)) ??
      (await params.repo.get(params.automationId).then((automation) => automation?.workspaceKey));
    if (!releaseWorkspaceKey) {
      params.logError(
        `manual claim release skipped: workspaceKey missing automation=${params.automationId} runId=${params.runId}`,
      );
      return;
    }
    await params.repo.releaseManualClaim(params.automationId, releaseWorkspaceKey);
  } catch (error) {
    params.logError(
      `settle manual automation claim failed automation=${params.automationId} runId=${params.runId}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
