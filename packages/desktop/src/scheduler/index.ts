// 常驻 cron scheduler 进程：由 desktop main 通过 electronUtilityProcess.fork 拉起。
// 职责（tasks-index 属主方案）：
//   - 轮询 tasks-index 的 automations，事务认领到期任务（AutomationRepo.claimDue：BEGIN IMMEDIATE + running 0→1）
//   - 轮询 automation_runs 里的 manual run，手动触发累计 run_count，但不推进 next_run_at / max_runs / lifecycle
//   - 维护派发状态机：misfire 跳过、single-flight 认领、成功结算、失败退避重试
//   - 把到期任务的派发请求发回 main（main 再翻译成 CronRun 转给 workspace host 执行 createTask+sendPrompt）
//   - 收到 main 回报后结算 automation + automation_runs
// 本进程只读写 tasks-index，不碰 UI / agent runtime；createTask 由 host 域执行。
// 状态机本体在 @raspberrycode/services/node 的 createAutomationScheduler，与远程 Source Server daemon 共用。
import { AutomationRepo, createAutomationScheduler } from "@raspberrycode/services/node";
import type { MainToSchedulerMessage, SchedulerToMainMessage } from "./schedulerProtocol.js";
import {
  startSchedulerResourceTelemetry,
  type SchedulerResourceTelemetry,
} from "./schedulerResourceTelemetry.js";

const { parentPort } = process;

const repo = new AutomationRepo();
/** runId → 等待 main 回报的派发 Promise resolver。 */
const pendingDispatchResults = new Map<
  string,
  (result: {
    runId: string;
    ok: boolean;
    taskId?: string;
    sessionId?: string;
    error?: string;
    failureKind?: "transient" | "permanent";
  }) => void
>();
let resourceTelemetry: SchedulerResourceTelemetry | null = null;

function log(level: "info" | "warn" | "error", message: string): void {
  const msg: SchedulerToMainMessage = { type: "scheduler-log", level, message };
  parentPort?.postMessage(msg);
  // 兜底：parentPort 不可用（非 utilityProcess 调试运行）时仍留痕。
  if (!parentPort) {
    // eslint-disable-next-line no-console -- scheduler 调试兜底
    console[level === "error" ? "error" : "log"](`[scheduler] ${message}`);
  }
}

const scheduler = createAutomationScheduler({
  repo,
  log,
  dispatch: (request) => {
    const message: SchedulerToMainMessage = {
      type: "cron-dispatch-request",
      ...request,
    };
    return new Promise((resolve) => {
      pendingDispatchResults.set(request.runId, resolve);
      try {
        parentPort?.postMessage(message);
      } catch (error) {
        pendingDispatchResults.delete(request.runId);
        resolve({
          runId: request.runId,
          ok: false,
          failureKind: "transient",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
  },
});

async function dispose(): Promise<void> {
  await scheduler.dispose();
  for (const [runId, resolve] of pendingDispatchResults) {
    resolve({
      runId,
      ok: false,
      failureKind: "transient",
      error: "scheduler is disposing",
    });
  }
  pendingDispatchResults.clear();
  resourceTelemetry?.stop();
  resourceTelemetry = null;
  try {
    repo.close();
  } catch {
    // 忽略。
  }
  process.exit(0);
}

parentPort?.on("message", (event: Electron.MessageEvent) => {
  const msg = event.data as MainToSchedulerMessage;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "scheduler-dispose") {
    void dispose();
    return;
  }
  if (msg.type === "cron-dispatch-result") {
    const resolve = pendingDispatchResults.get(msg.runId);
    if (!resolve) return;
    pendingDispatchResults.delete(msg.runId);
    resolve(msg);
    return;
  }
  if (msg.type === "scheduler-wake") {
    scheduler.wake(msg.automationId);
  }
});

async function main(): Promise<void> {
  await scheduler.start();
  // 资源遥测：60 秒自采一次 CPU / 内存发给 main（heap 只有本进程读得到）。
  resourceTelemetry = startSchedulerResourceTelemetry({
    postMessage: (message) => parentPort?.postMessage(message),
  });
}

void main().catch((error) => {
  log(
    "error",
    `scheduler bootstrap failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
