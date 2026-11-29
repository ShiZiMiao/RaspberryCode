/* eslint-disable max-lines -- raspberrycodeSessionService 聚合 desktop-continuous session 操作、draft lifecycle 和 task index 同步边界，拆分需要单独设计。 */
import { randomUUID } from "node:crypto";
import type { IRaspberryCodeAgentService } from "#src/raspberrycode-agent/raspberrycodeAgent.js";
import type { RaspberryCodeTaskIndexSyncer } from "#src/raspberrycode-agent/raspberrycodeTaskIndexSyncer.js";
import type { ICredentialService } from "#src/credential/credential.js";
import { createServiceLogger } from "#src/logger/serviceLogger.js";
import {
  createSessionTraceId,
  type RaspberryCodeSessionStateSnapshot,
  type RaspberryCodeWorkspaceTaskListChanged,
} from "@raspberrycode/shared";
import {
  ensureShareDeviceCredentials,
  resolveShareServiceConfig,
  sha256Hex,
} from "#src/raspberrycode-session/shareDevice.js";
import {
  isWireConversationRow,
  type WireConversationRow,
} from "@raspberrycode/shared/raspberrycode-protocol-v4";
import type {
  IRaspberryCodeSessionService,
  RaspberryCodeSessionCreateParams,
  RaspberryCodeSessionEventsParams,
  RaspberryCodeSessionListParams,
  RaspberryCodeSessionMessagesParams,
  RaspberryCodeSessionReadParams,
  RaspberryCodeSessionReadWorkspacePresentationParams,
  RaspberryCodeSessionResumeParams,
  RaspberryCodeSessionSetModeParams,
  RaspberryCodeSessionSetModelParams,
  RaspberryCodeSessionSetThoughtLevelParams,
  RaspberryCodeSessionShareParams,
  RaspberryCodeSessionShareResult,
  RaspberryCodeShareAccessMode,
  RaspberryCodeShareDeleteParams,
  RaspberryCodeShareItem,
  RaspberryCodeShareListParams,
  RaspberryCodeShareListResult,
  RaspberryCodeShareStatusParams,
  RaspberryCodeRemoteControlLink,
  RaspberryCodeRemoteControlLinkParams,
  RaspberryCodeTaskTarget,
  RaspberryCodeSessionWorkspaceTarget,
} from "#src/raspberrycode-session/raspberrycodeSession.js";
import { formatModelPickerValue } from "#src/raspberrycode-agent/raspberrycodeConfigOptions.js";
import { createRaspberryCodeSessionApiRetryRuntimeTracker } from "#src/raspberrycode-session/raspberrycodeSessionApiRetry.js";
import { withTrustedRaspberryCodeAgentV4Connection } from "#src/raspberrycode-agent/raspberrycodeAgentConnectionScope.js";
import { appendWorkspaceToFilesystemMcpServers } from "#src/session/mcpWorkspaceScope.js";
import { repairEmptyImportedClaudeSessionSnapshot } from "#src/raspberrycode-session/importedClaudeSessionRepair.js";
import { createRaspberryCodeDeferredDraftRegistry } from "#src/raspberrycode-session/raspberrycodeSessionDraftRegistry.js";
import type { CuaProductMcpServerResolver } from "#src/cua-permission-broker/index.js";

const logger = createServiceLogger("raspberrycode-session-service");

interface CreateRaspberryCodeSessionServiceOptions {
  agentService: IRaspberryCodeAgentService;
  /** 分享设备密钥的加密存储；缺省时回退到环境变量里的管理员 token。 */
  credentialService?: ICredentialService;
  /**
   * 后台 task index sqlite 同步器。注入后，每次 session 被创建/恢复/发送 prompt 或
   * 订阅事件时都会通知 syncer 维护 shadow 订阅，保证 desktop-continuous 路径下
   * sqlite 仍能跟随 runtime 状态收敛；同时每次会变更 session 状态的操作完成后会
   * 主动把最新 snapshot 同步到 sqlite 并广播 workspace_task_list_changed，
   * 让侧边栏列表立刻看到 first_input title 和 updatedAt 排序刷新。
   */
  taskIndexSyncer?: RaspberryCodeTaskIndexSyncer;
  cuaProductMcpServerResolver?: CuaProductMcpServerResolver;
}

export function createRaspberryCodeSessionService({
  agentService,
  credentialService,
  taskIndexSyncer,
  cuaProductMcpServerResolver,
}: CreateRaspberryCodeSessionServiceOptions): IRaspberryCodeSessionService {
  const { withApiRetryRuntime } = createRaspberryCodeSessionApiRetryRuntimeTracker();
  const deferredDraftSessions = createRaspberryCodeDeferredDraftRegistry();

  function notifySyncer(target: RaspberryCodeTaskTarget): void {
    if (!taskIndexSyncer) {
      return;
    }
    taskIndexSyncer.ensureSessionSubscription({
      workspacePath: target.workspacePath,
      workspaceIdentity: target.workspaceIdentity,
      sessionId: target.sessionId,
    });
  }

  async function ensureShareDevice(
    baseUrl: string,
    registrationToken: string,
  ): Promise<{ deviceId: string; secret: string }> {
    if (!credentialService) {
      throw new Error("credential service is not available");
    }
    return ensureShareDeviceCredentials({
      credentialService,
      baseUrl,
      registrationToken,
    });
  }

  async function shareApiRequest<T>(
    baseUrl: string,
    token: string,
    path: string,
    init: RequestInit,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    headers.set("content-type", "application/json");
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
    });
    const text = await response.text();
    let body: { code?: number; msg?: string; data?: T };
    try {
      body = JSON.parse(text) as { code?: number; msg?: string; data?: T };
    } catch {
      throw new Error(`share API returned non-JSON (HTTP ${response.status})`);
    }
    if (!response.ok || body.code !== 0 || body.data === undefined) {
      throw new Error(body.msg || `share API failed with HTTP ${response.status}`);
    }
    return body.data;
  }

  /** 分享 API 的鉴权：优先设备自动注册，其次环境变量里的管理员 token。 */
  async function resolveShareAuth(): Promise<{ baseUrl: string; token: string }> {
    const { baseUrl, adminToken, registrationToken } = resolveShareServiceConfig();
    if (credentialService && registrationToken) {
      const device = await ensureShareDevice(baseUrl, registrationToken);
      return { baseUrl, token: `${device.deviceId}.${device.secret}` };
    }
    if (adminToken) {
      return { baseUrl, token: adminToken };
    }
    throw new Error("share service is not configured");
  }

  interface ShareApiItem {
    share_id: string;
    share_code: string;
    share_url: string;
    title: string;
    access_mode: string;
    status: string;
    created_at: number;
    expires_at: number;
    source_session_id?: string;
  }

  function toShareItem(raw: ShareApiItem): RaspberryCodeShareItem {
    return {
      shareId: raw.share_id,
      shareCode: raw.share_code,
      shareUrl: raw.share_url,
      title: raw.title,
      accessMode: raw.access_mode as RaspberryCodeShareAccessMode,
      status: raw.status === "revoked" ? "revoked" : "active",
      createdAt: raw.created_at,
      expiresAt: raw.expires_at,
      ...(raw.source_session_id ? { sourceSessionId: raw.source_session_id } : {}),
    };
  }

  /**
   * 分享投影不能透传本地 artifact 读取引用（ref 是 Host 授权的本地读取句柄）。
   * 公开分享里统一替换为分享 URI，页面只展示名称/类型/大小。
   */
  function sanitizeShareRow(row: WireConversationRow): WireConversationRow {
    if (row.kind !== "artifact") {
      return row;
    }
    return { ...row, ref: `raspberrycode-artifact://share/${row.artifactVersionId}` };
  }

  async function collectShareRows(
    params: RaspberryCodeSessionShareParams,
  ): Promise<WireConversationRow[]> {
    const collected: WireConversationRow[] = [];
    let beforeRowId: number | undefined;
    for (let page = 0; page < 25 && collected.length < 5000; page += 1) {
      // rows/range 是 host 内部只读查询；session service 属于 host 侧，必须显式声明可信连接，
      // 否则会被 agent facade 的 rowsRangeConnectionUntrusted 拒绝。
      const result = await agentService.conversationRowsRangeV4(
        withTrustedRaspberryCodeAgentV4Connection(
          {
            workspacePath: params.workspacePath,
            workspaceIdentity: params.workspaceIdentity,
            remoteSessionId: params.remoteSessionId,
            sessionId: params.sessionId,
            limit: 200,
            ...(beforeRowId === undefined ? {} : { beforeRowId }),
          },
          { connectionId: "host-session-service", clientMode: "desktop-continuous" },
        ),
      );
      const wireRows = result.rows.filter(isWireConversationRow).map(sanitizeShareRow);
      collected.unshift(...wireRows);
      if (!result.hasMore || result.rows.length === 0) {
        break;
      }
      beforeRowId = result.rows[0]!.rowId;
    }
    return collected;
  }

  function getSessionSnapshotDiagnostics(snapshot: RaspberryCodeSessionStateSnapshot) {
    // 日志诊断不能假设测试 mock 或未来 partial snapshot 一定带齐 messages/pendingRequestIds。
    // 原因是 readSession 的业务结果已经由 agent 层校验，服务层这里只记录观测字段；若日志读取抛错，会反过来打断
    // desktop-continuous snapshot 恢复。这里仅对诊断值做空数组统计，不修改返回给 UI 的 snapshot 本体。
    const messages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
    const pendingRequestIds = Array.isArray(snapshot.runtime.pendingRequestIds)
      ? snapshot.runtime.pendingRequestIds
      : [];
    return {
      activeTurnId: snapshot.runtime.activeTurnId ?? null,
      eventSeq: snapshot.runtime.eventSeq,
      messageCount: messages.length,
      pendingRequestCount: pendingRequestIds.length,
      sessionStatus: snapshot.session.status,
      stateRevision: snapshot.runtime.stateRevision,
    };
  }

  function readSnapshotAvailableThoughtLevels(
    snapshot: RaspberryCodeSessionStateSnapshot,
  ): Set<string> | null {
    const thoughtLevel = snapshot.settings.thoughtLevel;
    if (!thoughtLevel.enabled) {
      return new Set();
    }
    const available = Array.isArray(thoughtLevel.available)
      ? (thoughtLevel.available as readonly unknown[])
      : [];
    if (available.length === 0) {
      return null;
    }
    const values = available
      .map((option) => {
        if (typeof option === "string") {
          return option.trim();
        }
        if (typeof option === "object" && option !== null && "value" in option) {
          const value = (option as { value?: unknown }).value;
          return typeof value === "string" ? value.trim() : "";
        }
        return "";
      })
      .filter((value) => value.length > 0);
    return values.length > 0 ? new Set(values) : null;
  }

  function canReplayThoughtLevelFromResumeSnapshot(params: {
    snapshot: RaspberryCodeSessionStateSnapshot;
    thoughtLevel: string;
  }): boolean {
    const availableThoughtLevels = readSnapshotAvailableThoughtLevels(params.snapshot);
    return availableThoughtLevels === null || availableThoughtLevels.has(params.thoughtLevel);
  }

  // raspberrycodeSessionService 是 desktop-continuous 主路径，状态变更后必须
  // 广播 snapshot，否则 sqlite 永远停留在 createSession 时写的 "New session"，侧边栏也收不到
  // workspace_task_list_changed。旧写路径（send/steer/fork/compact/rewind pass-through）
  // 已删除，仅剩 createSession/resumeSession/setModel 等生命周期与配置 op 调用本方法。
  async function broadcastSnapshot(
    snapshot: RaspberryCodeSessionStateSnapshot,
    tag: string,
    options: {
      modelOverride?: string;
      thoughtLevelOverride?: string;
      moveGroupedTaskToTop?: boolean;
      /** 设计修正：必填，发射点必须声明变更类别。 */
      broadcastReason: RaspberryCodeWorkspaceTaskListChanged["reason"];
    },
  ): Promise<void> {
    if (!taskIndexSyncer) {
      return;
    }
    try {
      // 排查日志（左侧列表随输入框操作刷新）：确认是哪个生命周期 op（setModel/createSession/resumeSession）触发了 snapshot 广播。
      logger.debug(
        undefined,
        `[list-refresh-trace] broadcastSnapshot tag=${tag} taskId=${snapshot.session.sessionId}`,
      );
      await taskIndexSyncer.syncSnapshotAndBroadcast(snapshot, options);
    } catch (error) {
      logger.warn(
        undefined,
        `[raspberrycode-session-service] ${tag} syncSnapshotAndBroadcast 失败 taskId=${snapshot.session.sessionId}`,
        error,
      );
    }
  }

  async function repairEmptyImportedClaudeSession(
    snapshot: RaspberryCodeSessionStateSnapshot,
    params: RaspberryCodeSessionResumeParams | RaspberryCodeSessionReadParams,
  ): Promise<RaspberryCodeSessionStateSnapshot> {
    return withApiRetryRuntime(
      await repairEmptyImportedClaudeSessionSnapshot({
        agentService,
        snapshot,
        target: params,
      }),
    );
  }

  async function withResolvedMcpServers<
    T extends RaspberryCodeSessionCreateParams | RaspberryCodeSessionResumeParams,
  >(params: T): Promise<T> {
    const mcpServers = appendWorkspaceToFilesystemMcpServers(
      params.mcpServers,
      params.workspacePath,
    );
    const resolvedMcpServers = cuaProductMcpServerResolver
      ? await cuaProductMcpServerResolver.resolveMcpServers(mcpServers, {
          workspacePath: params.workspacePath,
        })
      : mcpServers;
    if (resolvedMcpServers === params.mcpServers) {
      return params;
    }
    // desktop-continuous session 路径绕过 legacy task adapter，之前不会执行
    // filesystem MCP 的 workspace 注入，导致同一 MCP 在直接 session 首发时缺少当前项目授权。
    // 这里只改发往 runtime 的临时参数，不回写用户配置，避免污染跨 workspace 的 MCP 设置；
    // product CUA broker socket/token 同样只注入 runtime 参数。
    return { ...params, mcpServers: resolvedMcpServers };
  }

  return {
    async initializeWorkspace(params: RaspberryCodeSessionWorkspaceTarget) {
      const result = await agentService.initialize(params);
      // task index 的 v4 摄入（sessions-index/workspace-config）是
      // workspace 级常驻订阅。v4 命令路径（createSession/sendText 走 v4/command）
      // 不再经过本 service 的 session 操作入口，必须在 workspace 预热点建立订阅，
      // 否则纯 v4 会话的终态/标题/配置目录永远进不了 sqlite 与 workspace 广播。
      if (result.available && taskIndexSyncer) {
        taskIndexSyncer.ensureWorkspaceSubscription({
          workspacePath: params.workspacePath,
          workspaceIdentity: params.workspaceIdentity,
        });
      }
      return result;
    },

    getWorkspaceRuntimeIdentity(params: RaspberryCodeSessionWorkspaceTarget) {
      return agentService.getWorkspaceRuntimeIdentity(params);
    },

    readWorkspacePresentation(params: RaspberryCodeSessionReadWorkspacePresentationParams) {
      return agentService.readWorkspacePresentation(params);
    },

    async createSession(params: RaspberryCodeSessionCreateParams) {
      const startedAt = Date.now();
      const sessionTraceId = params.sessionTraceId ?? createSessionTraceId();
      const agentParams = await withResolvedMcpServers({ ...params, sessionTraceId });
      logger.info(
        sessionTraceId,
        "[raspberrycode-session-service] createSession 分配 session trace",
        {
          persistence: agentParams.persistence,
          workspaceIdentity: agentParams.workspaceIdentity,
          workspacePath: agentParams.workspacePath,
        },
      );
      const snapshot = await agentService.createSession(agentParams);
      logger.info(sessionTraceId, "[raspberrycode-session-service] createSession agent 返回", {
        durationMs: Date.now() - startedAt,
        mcpServerCount: agentParams.mcpServers?.length ?? 0,
        persistence: agentParams.persistence,
        snapshotTraceId: snapshot.session.traceId ?? null,
        sessionId: snapshot.session.sessionId,
        workspaceIdentity: agentParams.workspaceIdentity,
        workspacePath: agentParams.workspacePath,
      });
      if (agentParams.persistence === "deferred") {
        // 未发送前的草稿 session 只用于让 toolbar 和 agent runtime 共用同一份状态。
        // 这类空 session 不能进入 app 的 task index sqlite，否则侧边栏/搜索会出现没有用户输入的会话。
        // 同时记录这个草稿，后续 setModel 等状态变更也必须被挡在 task index 之外。
        deferredDraftSessions.remember(agentParams, snapshot);
        return snapshot;
      }
      // desktop-continuous 路径不会经过 RaspberryCode task adapter，sqlite 的 task index 全靠
      // syncer 的 shadow 订阅刷新。createSession 成功后立刻 ensure，保证后续 runtime
      // 事件首条到达前订阅已就位。
      notifySyncer({
        workspacePath: snapshot.session.workspace.workspacePath,
        workspaceIdentity: snapshot.session.workspace.workspaceIdentity,
        sessionId: snapshot.session.sessionId,
      });
      // 立刻把初始 snapshot 也同步到 sqlite + 广播，让 UI 列表第一时间看到新会话行。
      // desktop-continuous 首发不会经过 legacy createTask，必须在这里同步写 grouped 顶部顺序。
      const snapshotWithRuntime = withApiRetryRuntime(snapshot);
      const broadcastStartedAt = Date.now();
      await broadcastSnapshot(snapshotWithRuntime, "createSession", {
        moveGroupedTaskToTop: true,
        // 首发广播沿用 task_meta_changed 旧语义（低频，一个任务一次）；
        // 语义化成 task_created（insert-active）需连同乐观插入去重一起改。
        broadcastReason: "task_meta_changed",
      });
      logger.info(
        sessionTraceId,
        "[raspberrycode-session-service] createSession task index 同步完成",
        {
          broadcastDurationMs: Date.now() - broadcastStartedAt,
          durationMs: Date.now() - startedAt,
          sessionId: snapshot.session.sessionId,
          workspaceIdentity: params.workspaceIdentity,
          workspacePath: params.workspacePath,
        },
      );
      return snapshotWithRuntime;
    },

    async resumeSession(params: RaspberryCodeSessionResumeParams) {
      const startedAt = Date.now();
      const { broadcastSnapshot: shouldBroadcastSnapshot = true, ...resumeParams } = params;
      const agentParams = await withResolvedMcpServers(resumeParams);
      let snapshot = await repairEmptyImportedClaudeSession(
        withApiRetryRuntime(await agentService.resumeSession(agentParams)),
        agentParams,
      );
      const requestedThoughtLevelOverride = agentParams.thoughtLevel?.trim();
      let thoughtLevelOverride = requestedThoughtLevelOverride;
      if (
        requestedThoughtLevelOverride &&
        snapshot.settings.thoughtLevel.current !== requestedThoughtLevelOverride
      ) {
        if (
          !canReplayThoughtLevelFromResumeSnapshot({
            snapshot,
            thoughtLevel: requestedThoughtLevelOverride,
          })
        ) {
          // 恢复历史 task 时，模型已经被切回 task-local 模型，但旧 task config
          // 仍可能带着上一模型的 thoughtLevel，例如 GLM-5-Turbo 被传入 max。
          // snapshot.settings.thoughtLevel.available 是当前模型能力事实源，不支持时不能再重放给 agent。
          thoughtLevelOverride = undefined;
          logger.warn(
            undefined,
            "[raspberrycode-session-service] resumeSession 跳过不支持的 task 思考强度",
            {
              availableThoughtLevels: Array.from(
                readSnapshotAvailableThoughtLevels(snapshot) ?? [],
              ),
              requestedThoughtLevel: requestedThoughtLevelOverride,
              sessionId: agentParams.sessionId,
              snapshotThoughtLevel: snapshot.settings.thoughtLevel.current ?? null,
              workspaceIdentity: agentParams.workspaceIdentity ?? null,
              workspacePath: agentParams.workspacePath,
            },
          );
        }
      }
      if (thoughtLevelOverride && snapshot.settings.thoughtLevel.current !== thoughtLevelOverride) {
        logger.info(undefined, "[raspberrycode-session-service] resumeSession 重放 task 思考强度", {
          requestedThoughtLevel: thoughtLevelOverride,
          sessionId: agentParams.sessionId,
          snapshotThoughtLevel: snapshot.settings.thoughtLevel.current ?? null,
          workspaceIdentity: agentParams.workspaceIdentity ?? null,
          workspacePath: agentParams.workspacePath,
        });
        // 打开历史 task 时，resume 返回的 snapshot 可能仍带同 workspace 草稿态的最新思考强度。
        // 这里对同一个 session 显式重放 task-local thoughtLevel，再把修正后的 snapshot 广播出去；
        // 否则 syncer/UI 会把草稿的 high 写回原本是 max 的 active task。
        snapshot = await repairEmptyImportedClaudeSession(
          withApiRetryRuntime(
            await agentService.setThoughtLevel({
              workspacePath: agentParams.workspacePath,
              workspaceIdentity: agentParams.workspaceIdentity,
              sessionId: agentParams.sessionId,
              thoughtLevel: thoughtLevelOverride,
            }),
          ),
          agentParams,
        );
      }
      const agentDurationMs = Date.now() - startedAt;
      notifySyncer(agentParams);
      const broadcastStartedAt = Date.now();
      const modelOverride = agentParams.model
        ? formatModelPickerValue(agentParams.model)
        : undefined;
      const syncOptions =
        modelOverride || thoughtLevelOverride
          ? {
              ...(modelOverride ? { modelOverride } : {}),
              ...(thoughtLevelOverride ? { thoughtLevelOverride } : {}),
            }
          : undefined;
      if (shouldBroadcastSnapshot) {
        // 打开/恢复任务是快照收敛，不改变 pin/archive/unread 归属；
        // 缺省 task_meta_changed 会让"每次点开任务"都触发全局 membership 重拉。
        await broadcastSnapshot(snapshot, "resumeSession", {
          ...syncOptions,
          broadcastReason: "task_status_changed",
        });
      } else if (modelOverride && taskIndexSyncer) {
        await taskIndexSyncer.syncTaskModel(
          {
            workspacePath: agentParams.workspacePath,
            workspaceIdentity: agentParams.workspaceIdentity,
            sessionId: agentParams.sessionId,
          },
          modelOverride,
        );
      }
      logger.info(undefined, "[raspberrycode-session-service] resumeSession 历史恢复完成", {
        agentDurationMs,
        broadcastDurationMs: shouldBroadcastSnapshot ? Date.now() - broadcastStartedAt : 0,
        broadcastSnapshot: shouldBroadcastSnapshot,
        durationMs: Date.now() - startedAt,
        mcpServerCount: agentParams.mcpServers?.length ?? 0,
        sessionId: agentParams.sessionId,
        snapshot: getSessionSnapshotDiagnostics(snapshot),
        workspaceIdentity: agentParams.workspaceIdentity ?? null,
        workspacePath: agentParams.workspacePath,
      });
      return snapshot;
    },

    listSessions(params: RaspberryCodeSessionListParams) {
      return agentService.listSessions(params);
    },

    async readSession(params: RaspberryCodeSessionReadParams) {
      const startedAt = Date.now();
      const snapshot = await repairEmptyImportedClaudeSession(
        withApiRetryRuntime(await agentService.readSession(params)),
        params,
      );
      logger.info(undefined, "[raspberrycode-session-service] readSession 历史快照读取完成", {
        deliveryKind: params.deliveryKind,
        durationMs: Date.now() - startedAt,
        messageLimit: params.messageLimit ?? null,
        sessionId: params.sessionId,
        snapshot: getSessionSnapshotDiagnostics(snapshot),
        workspaceIdentity: params.workspaceIdentity ?? null,
        workspacePath: params.workspacePath,
      });
      return snapshot;
    },

    readSessionMessages(params: RaspberryCodeSessionMessagesParams) {
      return agentService.readSessionMessages(params);
    },

    async shareConversation(
      params: RaspberryCodeSessionShareParams,
    ): Promise<RaspberryCodeSessionShareResult> {
      const { baseUrl, token: authToken } = await resolveShareAuth();
      const rows = await collectShareRows(params);
      if (rows.length === 0) {
        throw new Error("conversation has no shareable rows");
      }
      const title = params.title?.trim() || "Shared conversation";
      const rowsJson = JSON.stringify(rows);
      const payloadSha256 = sha256Hex(rowsJson);
      const preparation = await shareApiRequest<{ preparation_id: string }>(
        baseUrl,
        authToken,
        "/shares/preparations",
        {
          method: "POST",
          body: JSON.stringify({
            client_request_id: randomUUID(),
            title,
            schema_version: 1,
            access_mode: "public_readonly",
            payload_sha256: payloadSha256,
            artifact_count: 0,
            ttl_ms: 7 * 24 * 60 * 60 * 1000,
            source_session_id: params.sessionId,
          }),
        },
      );
      const turnIds = [...new Set(rows.map((row) => row.productTurnId ?? row.turnId))];
      const confirmed = await shareApiRequest<{ share_code: string; share_url: string }>(
        baseUrl,
        authToken,
        `/shares/preparations/${encodeURIComponent(preparation.preparation_id)}/confirm`,
        {
          method: "POST",
          body: JSON.stringify({
            selected_product_turn_ids: turnIds,
            projection: { rows },
            integrity: {
              projection_sha256: payloadSha256,
              artifact_set_sha256: sha256Hex("[]"),
            },
            disclosure_confirmation: {
              version: 1,
              accepted_at: Date.now(),
              acknowledged_no_secret_detection: true,
            },
          }),
        },
      );
      logger.info(undefined, "[raspberrycode-session-service] conversation shared", {
        sessionId: params.sessionId,
        shareCode: confirmed.share_code,
        rowCount: rows.length,
      });
      return { shareCode: confirmed.share_code, shareUrl: confirmed.share_url };
    },

    async listShares(
      params: RaspberryCodeShareListParams = {},
    ): Promise<RaspberryCodeShareListResult> {
      const { baseUrl, token } = await resolveShareAuth();
      const query = params.cursor ? `?cursor=${encodeURIComponent(params.cursor)}` : "";
      const data = await shareApiRequest<{ items: ShareApiItem[]; next_cursor?: string }>(
        baseUrl,
        token,
        `/shares/mine${query}`,
        { method: "GET" },
      );
      return {
        items: (data.items ?? []).map(toShareItem),
        ...(data.next_cursor ? { nextCursor: data.next_cursor } : {}),
      };
    },

    async setShareStatus(params: RaspberryCodeShareStatusParams): Promise<RaspberryCodeShareItem> {
      const { baseUrl, token } = await resolveShareAuth();
      const action = params.status === "revoked" ? "revoke" : "restore";
      const data = await shareApiRequest<ShareApiItem>(
        baseUrl,
        token,
        `/shares/mine/${encodeURIComponent(params.shareId)}/${action}`,
        { method: "POST" },
      );
      return toShareItem(data);
    },

    async deleteShare(params: RaspberryCodeShareDeleteParams): Promise<void> {
      const { baseUrl, token } = await resolveShareAuth();
      await shareApiRequest<Record<string, never>>(
        baseUrl,
        token,
        `/shares/mine/${encodeURIComponent(params.shareId)}`,
        { method: "DELETE" },
      );
    },

    async createRemoteControlLink(
      params?: RaspberryCodeRemoteControlLinkParams,
    ): Promise<RaspberryCodeRemoteControlLink> {
      const { baseUrl, registrationToken } = resolveShareServiceConfig();
      if (!credentialService || !registrationToken) {
        throw new Error("remote control is not configured");
      }
      const device = await ensureShareDevice(baseUrl, registrationToken);
      const token = `${device.deviceId}.${device.secret}`;
      // device_mid 复用分享设备 ID：同一安装的 relay 客户端与链接生成端拿到同一个 device_sid。
      const registered = await shareApiRequest<{ device_sid: string }>(
        baseUrl,
        token,
        "/api/v1/remote/device",
        { method: "POST", body: JSON.stringify({ device_mid: device.deviceId }) },
      );
      const issued = await shareApiRequest<{ token: string; expires_in: number }>(
        baseUrl,
        token,
        "/api/v1/remote/token",
        {
          method: "POST",
          body: JSON.stringify({
            role: "terminal",
            device_sid: registered.device_sid,
            ...(params?.ttlMs === undefined ? {} : { ttl_ms: params.ttlMs }),
          }),
        },
      );
      const url = `${baseUrl}/remote#token=${encodeURIComponent(
        issued.token,
      )}&sid=${encodeURIComponent(registered.device_sid)}`;
      return {
        url,
        deviceSid: registered.device_sid,
        expiresAt: Date.now() + issued.expires_in * 1000,
      };
    },

    readSessionEvents(params: RaspberryCodeSessionEventsParams) {
      return agentService.readSessionEvents(params);
    },

    promoteDeferredDraftSession(params: RaspberryCodeTaskTarget) {
      const wasDeferredDraft = deferredDraftSessions.has(params);
      deferredDraftSessions.forget(params);
      if (!wasDeferredDraft) {
        return Promise.resolve();
      }
      // 手机 replayable 首发由 task facade 消费 deferred draft，需要在这里清除草稿标记
      // 并通知 task index 同步，避免桌面后续控制同一 task 时仍按 deferred 规则跳过同步。
      notifySyncer(params);
      logger.info(
        undefined,
        "[raspberrycode-session-service] deferred draft session 已提升为 task",
        {
          sessionId: params.sessionId,
          workspaceIdentity: params.workspaceIdentity ?? null,
          workspacePath: params.workspacePath,
        },
      );
      return Promise.resolve();
    },

    closeSession(params: RaspberryCodeTaskTarget) {
      deferredDraftSessions.forget(params);
      return agentService.closeSession(params).then(() => undefined);
    },

    async closeDeferredDraftSession(params: RaspberryCodeTaskTarget) {
      try {
        const closed = await agentService.closeSession({
          ...params,
          expectedPersistence: "deferred",
        });
        if (closed) {
          deferredDraftSessions.forget(params);
        }
        return closed;
      } catch (error) {
        // 旧 Agent 会拒绝 expectedPersistence。安全降级是保留旧 session 并创建新草稿，
        // 不能回退到无条件 close，否则可能关闭刚被其他客户端提升的 active task。
        logger.warn(
          undefined,
          "[raspberrycode-session-service] 条件关闭 deferred draft 失败，保留旧 session",
          {
            error: error instanceof Error ? error.message : String(error),
            sessionId: params.sessionId,
            workspaceIdentity: params.workspaceIdentity ?? null,
            workspacePath: params.workspacePath,
          },
        );
        return false;
      }
    },

    async setModel(params: RaspberryCodeSessionSetModelParams) {
      const isDeferredDraft = deferredDraftSessions.has(params);
      if (!isDeferredDraft) {
        notifySyncer(params);
      }
      const snapshot = withApiRetryRuntime(await agentService.setModel(params));
      if (isDeferredDraft) {
        // deferred draft 只存在于 runtime 内存中，setModel 返回的是无消息空快照。
        // 如果这里订阅/写入 task index，进程重启后列表会留下无法 resume 的 "Session not found" 脏会话。
        return snapshot;
      }
      await broadcastSnapshot(snapshot, "setModel", {
        modelOverride: formatModelPickerValue(params.model),
        // 切模型属于纯配置变更，广播必须用 task_model_changed；
        // 之前落到缺省 task_meta_changed，UI 会误判为归属相关变更，
        // 触发全局 membership 重拉 + 左侧所有列表整刷。
        broadcastReason: "task_model_changed",
      });
      return snapshot;
    },

    async setThoughtLevel(params: RaspberryCodeSessionSetThoughtLevelParams) {
      return withApiRetryRuntime(await agentService.setThoughtLevel(params));
    },

    async setMode(params: RaspberryCodeSessionSetModeParams) {
      return withApiRetryRuntime(await agentService.setMode(params));
    },

    respondProviderRuntimeHeaders(params) {
      return agentService.respondProviderRuntimeHeaders(params);
    },

    // M5 删波次 2：onDynamicSessionEvent（renderer 侧旧 session/subscribe 订阅面）已删。
    // v4 UI 的会话事件走 agentService 的 conversation 帧通道，本 service 不再向
    // agentService.onDynamicSessionEvent 建立任何订阅。
  };
}
