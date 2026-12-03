import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createProjectId,
  createSessionId,
  createToolCallId,
  createTraceId,
  createTurnId,
} from "@raspberrycode/contracts";
import { createSqliteSessionStore } from "../src/storage/index.js";

const DAY = 24 * 60 * 60 * 1000;

describe("queryAppUsage", () => {
  it("aggregates tokens, tools, and per-day buckets within range", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "raspberrycode-usage-query-"));
    const dbPath = join(tempRoot, "session.sqlite");
    const store = await createSqliteSessionStore({ dbPath });
    const sessionID = createSessionId("uq");
    const turnID = createTurnId("uq-turn");
    const now = 1_900_000_000_000; // 固定基准，避免依赖 Date.now()
    try {
      await store.createSession({
        id: sessionID,
        projectID: createProjectId("uq"),
        slug: "uq",
        directory: tempRoot,
        title: "uq",
        version: "0.1.0",
      });
      await store.recordModelUsage({
        id: "m1",
        logicalRequestId: "r1",
        sessionID,
        turnID,
        traceID: createTraceId(),
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now - 1 * DAY,
        timeToFirstTokenMs: 100,
        inputTokens: 95,
        outputTokens: 5,
        cacheReadInputTokens: 80,
        cacheCreationInputTokens: 5,
        computedTotalTokens: 100,
      });
      await store.recordModelUsage({
        id: "m2",
        logicalRequestId: "r2",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "error",
        startedAt: now - 2 * DAY,
        inputTokens: 4,
        outputTokens: 0,
        computedTotalTokens: 4,
      });
      await store.upsertTurnUsage({
        sessionID,
        turnID,
        status: "completed",
        startedAt: now - 1 * DAY,
        durationMs: 2000,
        computedTotalTokens: 100,
      });
      await store.upsertToolUsage({
        id: "t1",
        sessionID,
        turnID,
        toolCallID: createToolCallId("c1"),
        toolName: "Read",
        status: "completed",
        startedAt: now - 1 * DAY,
        durationMs: 50,
      });
      await store.upsertToolUsage({
        id: "t2",
        sessionID,
        turnID,
        toolCallID: createToolCallId("c2"),
        toolName: "Read",
        status: "error",
        startedAt: now - 1 * DAY,
        durationMs: 150,
      });

      const result = await store.queryAppUsage({
        since: now - 30 * DAY,
        until: now,
        tzOffsetMs: 0,
      });

      expect(result.totals.totalTokens).toBe(104);
      expect(result.totals.inputTokens).toBe(99);
      expect(result.totals.cacheReadTokens).toBe(80);
      expect(result.totals.modelRequestCount).toBe(2);
      expect(result.totals.modelErrorCount).toBe(1);
      expect(result.turnTotals.totalSessions).toBe(1);
      expect(result.turnTotals.totalTurns).toBe(1);
      expect(result.turnTotals.longestSessionMs).toBe(2000);
      expect(result.toolTotals.toolCallCount).toBe(2);
      expect(result.toolTotals.toolErrorCount).toBe(1);

      const readTool = result.tools.find((t) => t.toolName === "Read");
      expect(readTool).toMatchObject({ toolName: "Read", callCount: 2, errorCount: 1 });
      expect(readTool?.avgDurationMs).toBe(100);

      const modelA = result.models.find((m) => m.modelId === "model-a");
      expect(modelA).toMatchObject({ modelId: "model-a", totalTokens: 104, requestCount: 2 });

      // 两条 model_usage 落在两个不同的本地日
      expect(result.days.length).toBe(2);
      const dayWithTurn = result.days.find((d) => d.turnCount === 1);
      expect(dayWithTurn?.totalTokens).toBe(100);
      expect(dayWithTurn?.toolCallCount).toBe(2);

      expect(result.dayModels.some((d) => d.modelId === "model-a" && d.totalTokens === 100)).toBe(
        true,
      );
    } finally {
      store.close();
      await rm(tempRoot, { force: true, recursive: true });
    }
  });

  it("supports all-time app usage queries without the default 30 day cutoff", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "raspberrycode-usage-all-query-"));
    const dbPath = join(tempRoot, "session.sqlite");
    const store = await createSqliteSessionStore({ dbPath });
    const sessionID = createSessionId("uq-all");
    const oldTurnID = createTurnId("uq-all-old");
    const newTurnID = createTurnId("uq-all-new");
    const now = 1_900_000_000_000;
    try {
      await store.createSession({
        id: sessionID,
        projectID: createProjectId("uq-all"),
        slug: "uq-all",
        directory: tempRoot,
        title: "uq-all",
        version: "0.1.0",
      });
      await store.recordModelUsage({
        id: "all-old-model",
        logicalRequestId: "all-old-request",
        sessionID,
        turnID: oldTurnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-old",
        status: "completed",
        startedAt: now - 45 * DAY,
        inputTokens: 100,
        outputTokens: 20,
        computedTotalTokens: 120,
      });
      await store.recordModelUsage({
        id: "all-new-model",
        logicalRequestId: "all-new-request",
        sessionID,
        turnID: newTurnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-new",
        status: "completed",
        startedAt: now - 1 * DAY,
        inputTokens: 30,
        outputTokens: 10,
        computedTotalTokens: 40,
      });
      await store.upsertTurnUsage({
        sessionID,
        turnID: oldTurnID,
        status: "completed",
        startedAt: now - 45 * DAY,
        durationMs: 3000,
        computedTotalTokens: 120,
      });
      await store.upsertTurnUsage({
        sessionID,
        turnID: newTurnID,
        status: "completed",
        startedAt: now - 1 * DAY,
        durationMs: 4000,
        computedTotalTokens: 40,
      });

      const result = await store.queryAppUsage({
        since: 0,
        until: now,
        tzOffsetMs: 0,
      });

      expect(result.totals.totalTokens).toBe(160);
      expect(result.turnTotals.totalTurns).toBe(2);
      expect(result.turnTotals.longestSessionMs).toBe(7000);
      expect(result.models.map((model) => model.modelId)).toEqual(["model-old", "model-new"]);
    } finally {
      store.close();
      await rm(tempRoot, { force: true, recursive: true });
    }
  });
});

describe("queryTaskUsage", () => {
  it("aggregates model usage by session id", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "raspberrycode-task-usage-query-"));
    const dbPath = join(tempRoot, "session.sqlite");
    const store = await createSqliteSessionStore({ dbPath });
    const sessionID = createSessionId("task-usage");
    const otherSessionID = createSessionId("task-usage-other");
    const turnID = createTurnId("task-usage-turn");
    const now = Date.now();
    try {
      for (const id of [sessionID, otherSessionID]) {
        await store.createSession({
          id,
          projectID: createProjectId(`project-${id}`),
          slug: String(id),
          directory: tempRoot,
          title: String(id),
          version: "0.1.0",
        });
      }
      await store.recordModelUsage({
        id: "task-model-1",
        logicalRequestId: "task-request-1",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now,
        inputTokens: 35,
        outputTokens: 10,
        reasoningTokens: 5,
        cacheReadInputTokens: 3,
        cacheCreationInputTokens: 2,
        computedTotalTokens: 45,
      });
      await store.recordModelUsage({
        id: "task-model-2",
        logicalRequestId: "task-request-2",
        sessionID,
        turnID,
        querySource: "subagent",
        providerId: "p",
        modelId: "model-b",
        status: "error",
        startedAt: now + 1,
        inputTokens: 8,
        outputTokens: 0,
        computedTotalTokens: 8,
      });
      await store.recordModelUsage({
        id: "other-task-model",
        logicalRequestId: "other-task-request",
        sessionID: otherSessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now + 2,
        inputTokens: 100,
        outputTokens: 100,
        computedTotalTokens: 200,
      });

      const result = await store.queryTaskUsage({ sessionID });

      expect(result).toMatchObject({
        sessionID,
        totalTokens: 53,
        inputTokens: 43,
        outputTokens: 10,
        reasoningTokens: 5,
        // 缓存写入是会话级原始总量：主链路行 cacheCreation=2 必须计入。
        cacheCreationTokens: 2,
        // 主链路行 cacheRead=3 按增量归因计入；旧实现只累计辅助请求，这里恒为 0。
        cacheReadTokens: 3,
        modelRequestCount: 2,
        modelErrorCount: 1,
        inputBaselineBySource: {
          main_turn: 35,
          subagent: 8,
        },
      });
    } finally {
      store.close();
      await rm(tempRoot, { force: true, recursive: true });
    }
  });

  // 状态条（specs/composer-status-bar.md）：轮/步/模型用时/TTFT/TPS 只认主链路，
  // 辅助请求（compact、标题生成）与 subagent 不得计入主链路步数或速度。
  it("aggregates status-bar session stats from main_turn records only", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "raspberrycode-task-usage-status-bar-"));
    const dbPath = join(tempRoot, "session.sqlite");
    const store = await createSqliteSessionStore({ dbPath });
    const sessionID = createSessionId("task-usage-status-bar");
    const turnID = createTurnId("task-usage-status-bar-turn");
    const now = Date.now();
    try {
      await store.createSession({
        id: sessionID,
        projectID: createProjectId("project-status-bar"),
        slug: String(sessionID),
        directory: tempRoot,
        title: String(sessionID),
        version: "0.1.0",
      });

      // 主链路两步：第一步 2 秒请求、首 token 0.5 秒、输出 100；第二步 1 秒、0.2 秒、输出 50。
      await store.recordModelUsage({
        id: "sb-main-1",
        logicalRequestId: "sb-main-1",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now,
        durationMs: 2000,
        timeToFirstTokenMs: 500,
        inputTokens: 1000,
        outputTokens: 100,
        cacheReadInputTokens: 400,
        cacheCreationInputTokens: 120,
        computedTotalTokens: 1100,
      });
      await store.recordModelUsage({
        id: "sb-main-2",
        logicalRequestId: "sb-main-2",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now + 1,
        durationMs: 1000,
        timeToFirstTokenMs: 200,
        inputTokens: 1200,
        outputTokens: 50,
        cacheReadInputTokens: 600,
        computedTotalTokens: 1250,
      });
      // subagent 与 compact 不参与主链路步数/速度。
      await store.recordModelUsage({
        id: "sb-subagent",
        logicalRequestId: "sb-subagent",
        sessionID,
        turnID,
        querySource: "subagent",
        providerId: "p",
        modelId: "model-b",
        status: "completed",
        startedAt: now + 2,
        durationMs: 9000,
        timeToFirstTokenMs: 4000,
        inputTokens: 300,
        outputTokens: 900,
        computedTotalTokens: 1200,
      });
      await store.recordModelUsage({
        id: "sb-compact",
        logicalRequestId: "sb-compact",
        sessionID,
        turnID,
        querySource: "compact",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now + 3,
        durationMs: 5000,
        timeToFirstTokenMs: 2500,
        inputTokens: 50,
        outputTokens: 500,
        cacheReadInputTokens: 30,
        computedTotalTokens: 550,
      });
      // 无首 token 的失败请求：不进入 TTFT 均值，也不进入 TPS 分母。
      await store.recordModelUsage({
        id: "sb-main-error",
        logicalRequestId: "sb-main-error",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "error",
        startedAt: now + 4,
        durationMs: 300,
        inputTokens: 800,
        outputTokens: 0,
        computedTotalTokens: 800,
      });

      // 轮数只认 turn_usage 行数：两个 product turn 各一行。
      await store.upsertTurnUsage({
        sessionID,
        turnID,
        status: "completed",
        startedAt: now,
        durationMs: 3000,
        computedTotalTokens: 1350,
      });
      await store.upsertTurnUsage({
        sessionID,
        turnID: createTurnId("task-usage-status-bar-turn-2"),
        status: "completed",
        startedAt: now + 5,
        durationMs: 1000,
        computedTotalTokens: 550,
      });

      const result = await store.queryTaskUsage({ sessionID });

      expect(result.roundCount).toBe(2);
      expect(result.stepCount).toBe(3);
      expect(result.modelDurationMs).toBe(3300);
      // (500 + 200) / 2：失败请求没有首 token 样本。
      expect(result.avgTimeToFirstTokenMs).toBe(350);
      // (100 + 50) / ((2000-500) + (1000-200)) 秒 → 150 / 2.3s。
      expect(result.outputTokensPerSecond).toBeCloseTo((150 * 1000) / 2300, 6);
      // 缓存读取按增量归因：400（首行全量）+ 200（第二行上限）+ 30（compact 辅助请求）
      // = 630。归因覆盖所有行，与 inputTokens 的分母范围一致。
      // 输入增量 1000 + 200（context 增长）+ 300（subagent）+ 50（compact）+ 0
      // （失败行 input 侧回落，baseline 随之下降而不产生增量）= 1550。
      expect(result.cacheHitRate).toBeCloseTo(630 / 1550, 6);
      expect(result.uncachedInputTokens).toBe(920);
      // 面板「缓存读取」直接消费该字段：必须与命中率/未缓存输入同一份归因值，
      // 不能只累计辅助请求（否则主链路会话恒为 0）。
      expect(result.cacheReadTokens).toBe(630);
      // 其余聚合值一并锁定，避免只守住面板四行而让总量/输出/请求数漂移。
      expect(result.inputTokens).toBe(1550);
      expect(result.outputTokens).toBe(1550);
      expect(result.totalTokens).toBe(3100);
      // 缓存写入按 provider 原始值累加，主链路行不能被排除。
      expect(result.cacheCreationTokens).toBe(120);
      expect(result.modelRequestCount).toBe(5);
      expect(result.modelErrorCount).toBe(1);
      // 面板四行必须与顶部总量自洽：未缓存输入 + 缓存读取 + 输出 = 总量。
      expect(result.uncachedInputTokens + result.cacheReadTokens + result.outputTokens).toBe(
        result.totalTokens,
      );
    } finally {
      store.close();
      await rm(tempRoot, { force: true, recursive: true });
    }
  });

  it("reports unknown cache hit rate instead of a fabricated zero", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "raspberrycode-task-usage-cache-unknown-"));
    const dbPath = join(tempRoot, "session.sqlite");
    const store = await createSqliteSessionStore({ dbPath });
    const sessionID = createSessionId("task-usage-cache-unknown");
    const turnID = createTurnId("task-usage-cache-unknown-turn");
    try {
      await store.createSession({
        id: sessionID,
        projectID: createProjectId("project-cache-unknown"),
        slug: String(sessionID),
        directory: tempRoot,
        title: String(sessionID),
        version: "0.1.0",
      });
      // provider 没回报任何 input 侧 token：input_side_tokens = 0 → 命中率不可用。
      await store.recordModelUsage({
        id: "cu-main-1",
        logicalRequestId: "cu-main-1",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: Date.now(),
        durationMs: 1000,
        outputTokens: 40,
        computedTotalTokens: 40,
      });

      const result = await store.queryTaskUsage({ sessionID });

      expect(result.cacheHitRate).toBeNull();
      expect(result.uncachedInputTokens).toBe(0);
      expect(result.outputTokensPerSecond).toBeNull();
      expect(result.avgTimeToFirstTokenMs).toBeNull();
    } finally {
      store.close();
      await rm(tempRoot, { force: true, recursive: true });
    }
  });

  it("counts repeated context sources by incremental input and survives compaction resets", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "raspberrycode-task-usage-incremental-"));
    const dbPath = join(tempRoot, "session.sqlite");
    const store = await createSqliteSessionStore({ dbPath });
    const sessionID = createSessionId("task-usage-incremental");
    const turnID = createTurnId("task-usage-incremental-turn");
    const now = Date.now();
    try {
      await store.createSession({
        id: sessionID,
        projectID: createProjectId("project-incremental"),
        slug: String(sessionID),
        directory: tempRoot,
        title: String(sessionID),
        version: "0.1.0",
      });

      await store.recordModelUsage({
        id: "main-1",
        logicalRequestId: "main-1",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now,
        inputTokens: 100,
        outputTokens: 10,
        computedTotalTokens: 110,
      });
      await store.recordModelUsage({
        id: "main-2",
        logicalRequestId: "main-2",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now + 1,
        inputTokens: 130,
        outputTokens: 20,
        computedTotalTokens: 150,
      });
      await store.recordModelUsage({
        id: "compact-1",
        logicalRequestId: "compact-1",
        sessionID,
        turnID,
        querySource: "compact",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now + 2,
        inputTokens: 200,
        outputTokens: 30,
        computedTotalTokens: 230,
      });
      await store.recordModelUsage({
        id: "main-after-compact",
        logicalRequestId: "main-after-compact",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now + 3,
        inputTokens: 80,
        outputTokens: 5,
        computedTotalTokens: 85,
      });
      await store.recordModelUsage({
        id: "main-after-compact-2",
        logicalRequestId: "main-after-compact-2",
        sessionID,
        turnID,
        querySource: "main_turn",
        providerId: "p",
        modelId: "model-a",
        status: "completed",
        startedAt: now + 4,
        inputTokens: 95,
        outputTokens: 7,
        computedTotalTokens: 102,
      });

      const result = await store.queryTaskUsage({ sessionID });

      expect(result).toMatchObject({
        sessionID,
        // main: 100+10, then (130-100)+20; compact counts full 200+30;
        // after compaction input drops to 80 so only output 5 counts, then (95-80)+7.
        totalTokens: 417,
        inputTokens: 345,
        outputTokens: 72,
        modelRequestCount: 5,
        inputBaselineBySource: {
          main_turn: 95,
        },
      });
    } finally {
      store.close();
      await rm(tempRoot, { force: true, recursive: true });
    }
  });
});
