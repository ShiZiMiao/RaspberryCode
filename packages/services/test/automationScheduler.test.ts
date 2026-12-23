import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationRepo, CLAIM_STALE_MS } from "../src/session/automationRepo.js";
import { createAutomationScheduler } from "../src/session/automationScheduler.js";

const NOW = 1_700_000_000_000;
const MINUTE = 60_000;

function makeParams(overrides: Record<string, unknown> = {}) {
  return {
    title: "每日巡检",
    cronExpr: "0 9 * * *",
    prompt: "检查昨天的错误日志并汇总",
    workspacePath: "/tmp/ws",
    recurring: true,
    ...overrides,
  };
}

describe("createAutomationScheduler", () => {
  let tempDir: string;
  let repo: AutomationRepo;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "raspberrycode-automation-scheduler-"));
    repo = new AutomationRepo(join(tempDir, "tasks-index.sqlite"));
  });

  afterEach(() => {
    repo.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("认领到期任务、派发并在成功后结算", async () => {
    const automation = await repo.create(makeParams(), { nextRunAt: NOW - 1 });
    const dispatch = vi.fn(async (request) => ({
      runId: request.runId,
      ok: true,
      taskId: "task-1",
      sessionId: "task-1",
    }));
    const scheduler = createAutomationScheduler({
      repo,
      dispatch,
      log: vi.fn(),
      now: () => NOW,
      pollIntervalMs: 60_000,
    });
    await scheduler.start();
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => {
      const got = await repo.get(automation.automationId);
      expect(got?.runCount).toBe(1);
      expect(got?.dispatchStatus).toBe("dispatched");
      expect(got?.nextRunAt).toBeGreaterThan(NOW);
    });
    await scheduler.dispose();
  });

  it("错过窗口超过宽限时记 skipped 并重排，不派发", async () => {
    const automation = await repo.create(makeParams(), { nextRunAt: NOW - 10 * MINUTE });
    const dispatch = vi.fn();
    const scheduler = createAutomationScheduler({
      repo,
      dispatch,
      log: vi.fn(),
      now: () => NOW,
      pollIntervalMs: 60_000,
    });
    await scheduler.start();
    await vi.waitFor(async () => {
      const got = await repo.get(automation.automationId);
      expect(got?.dispatchStatus).toBe("idle");
      expect(got?.nextRunAt).toBeGreaterThan(NOW);
    });
    expect(dispatch).not.toHaveBeenCalled();
    await scheduler.dispose();
  });

  it("transient 派发失败按退避写 retry_at", async () => {
    const automation = await repo.create(makeParams(), { nextRunAt: NOW - 1 });
    const dispatch = vi.fn(async (request) => ({
      runId: request.runId,
      ok: false,
      failureKind: "transient" as const,
      error: "boom",
    }));
    const scheduler = createAutomationScheduler({
      repo,
      dispatch,
      log: vi.fn(),
      now: () => NOW,
      pollIntervalMs: 60_000,
    });
    await scheduler.start();
    await vi.waitFor(async () => {
      const got = await repo.get(automation.automationId);
      expect(got?.dispatchStatus).toBe("failed_to_dispatch");
      expect(got?.dispatchAttempts).toBe(1);
      expect(got?.retryAt).toBe(NOW + 30_000);
    });
    await scheduler.dispose();
  });

  it("manual run 派发成功后累计次数并保留 claim 等待终态", async () => {
    const automation = await repo.create(makeParams(), { nextRunAt: NOW + 24 * 60 * MINUTE });
    // 模拟 host 崩溃后遗留的 stale manual run，由 scheduler 的 claimManualRuns 回收认领。
    const claimed = await repo.runNow(automation.automationId, {
      now: NOW - CLAIM_STALE_MS - 1,
    });
    expect(claimed).not.toBeNull();
    const dispatch = vi.fn(async (request) => ({
      runId: request.runId,
      ok: true,
      taskId: "manual-task",
      sessionId: "manual-task",
    }));
    const scheduler = createAutomationScheduler({
      repo,
      dispatch,
      log: vi.fn(),
      now: () => NOW,
      pollIntervalMs: 60_000,
    });
    await scheduler.start();
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => {
      const got = await repo.get(automation.automationId);
      expect(got?.runCount).toBe(1);
      const run = await repo.getRun(claimed!.run.runId);
      expect(run?.dispatchStatus).toBe("dispatched");
    });
    // 成功派发后 claim 保留到 turn 终态，single-flight 仍拒绝新的 manual run。
    expect(await repo.runNow(automation.automationId, { now: NOW + 1 })).toBeNull();
    await scheduler.dispose();
  });

  it("manual run 派发失败后释放 single-flight claim", async () => {
    const automation = await repo.create(makeParams(), { nextRunAt: NOW + 24 * 60 * MINUTE });
    const claimed = await repo.runNow(automation.automationId, {
      now: NOW - CLAIM_STALE_MS - 1,
    });
    const dispatch = vi.fn(async (request) => ({
      runId: request.runId,
      ok: false,
      failureKind: "transient" as const,
      error: "boom",
    }));
    const scheduler = createAutomationScheduler({
      repo,
      dispatch,
      log: vi.fn(),
      now: () => NOW,
      pollIntervalMs: 60_000,
    });
    await scheduler.start();
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => {
      const run = await repo.getRun(claimed!.run.runId);
      expect(run?.dispatchStatus).toBe("failed_to_dispatch");
    });
    // 失败后释放 claim，允许用户再次立即运行。
    expect(await repo.runNow(automation.automationId, { now: NOW + 1 })).not.toBeNull();
    await scheduler.dispose();
  });
});
