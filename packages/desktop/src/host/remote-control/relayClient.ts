// 桌面被控端：把本机注册为 relay device，接收 Web 终端的应用层请求并调用本地服务。
// 连接生命周期独立于窗口 UI；Host 销毁时由调用方 dispose。
import { hostname } from "node:os";
import { WebSocket, type RawData } from "ws";
import {
  ICredentialService,
  IRaspberryCodeAgentService,
  IRaspberryCodeTaskService,
  withTrustedRaspberryCodeAgentV4Connection,
  type ServiceCollection,
} from "@raspberrycode/services";
import {
  markShareAuthError,
  resolveShareServiceConfig,
  withShareDeviceAuth,
} from "@raspberrycode/services/node";
import { createSessionTraceId, type RaspberryCodePromptAttachment } from "@raspberrycode/shared";
import {
  isWireConversationRow,
  type ConversationRow,
  type ToolCallRow,
} from "@raspberrycode/shared/raspberrycode-protocol-v4";
import {
  createRemoteControlHandler,
  REMOTE_ATTACHMENT_CHUNK_BYTES,
  REMOTE_ATTACHMENT_READ_MAX_BYTES,
  type RemoteControlHost,
  type RemoteControlMessage,
  type RemoteControlPendingPermission,
  type RemoteControlUploadedAttachment,
} from "./protocol.js";

export interface RemoteControlLogger {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

export interface RemoteControlRelayHandle {
  dispose(): void;
}

const HEARTBEAT_MS = 5_000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
// relay 单帧有大小上限；远控页只展示最近消息，长文本按上限截断，避免整帧被丢弃。
const MAX_REMOTE_ROWS = 60;
const MAX_USER_TEXT_CHARS = 4_000;
const MAX_ASSISTANT_TEXT_CHARS = 8_000;

function truncateText(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}

function summarizeToolInput(row: ToolCallRow): string {
  const input = row.input;
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    for (const key of [
      "command",
      "file_path",
      "path",
      "pattern",
      "query",
      "url",
      "description",
      "prompt",
    ]) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  return row.inputText.trim();
}

function projectRows(rows: ConversationRow[]): {
  messages: RemoteControlMessage[];
  running: boolean;
} {
  const messages: RemoteControlMessage[] = [];
  let running = false;
  for (const row of rows) {
    if (!isWireConversationRow(row)) continue;
    switch (row.kind) {
      case "turnHeader":
        running = row.state === "running";
        break;
      case "userInput":
        if (row.text.trim() || (row.attachments?.length ?? 0) > 0) {
          messages.push({
            role: "user",
            text: truncateText(row.text, MAX_USER_TEXT_CHARS),
            createdAt: row.createdAt,
            ...(row.attachments?.length
              ? {
                  attachments: row.attachments.map((attachment, index) => ({
                    ref: attachment.ref,
                    fileName: attachment.fileName,
                    mime: attachment.mime,
                    bytes: attachment.bytes,
                    index,
                    rowId: row.rowId,
                    ...(row.entityId ? { entityId: row.entityId } : {}),
                  })),
                }
              : {}),
          });
        }
        break;
      case "assistantText":
        if (row.text.trim()) {
          messages.push({
            role: "assistant",
            text: truncateText(row.text, MAX_ASSISTANT_TEXT_CHARS),
            createdAt: row.createdAt,
          });
        }
        break;
      case "toolCall": {
        const summary = summarizeToolInput(row).split(/\r?\n/u)[0] ?? "";
        messages.push({
          role: "tool",
          text: summary.length > 160 ? `${summary.slice(0, 160)}…` : summary,
          createdAt: row.createdAt,
          toolName: row.toolName,
          toolStatus: row.status,
        });
        break;
      }
      default:
        break;
    }
  }
  return { messages, running };
}

function toPromptAttachment(
  attachment: RemoteControlUploadedAttachment,
): RaspberryCodePromptAttachment {
  const mime = attachment.mime.split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
  const base = {
    filename: attachment.fileName,
    mimeType: attachment.mime,
    sizeBytes: attachment.sizeBytes,
    dataBase64: attachment.dataBase64,
  };
  if (mime.startsWith("image/")) return { kind: "image", ...base };
  if (mime.startsWith("audio/")) return { kind: "audio", ...base };
  if (mime.startsWith("video/")) return { kind: "video", ...base };
  if (mime === "application/pdf") return { kind: "pdf", ...base };
  return { kind: "file", ...base };
}

function createHostAdapter(services: ServiceCollection): RemoteControlHost | null {
  const taskService = services.getOptional(IRaspberryCodeTaskService);
  const agentService = services.getOptional(IRaspberryCodeAgentService);
  if (!taskService || !agentService) return null;
  // 闭包捕获需要显式别名：函数声明会被提升，TS 不会把上面的收窄带进闭包。
  const tasks = taskService;
  const agents = agentService;

  async function findTask(taskId: string) {
    const result = await tasks.listTaskList({
      kind: "all",
      workspaceScopes: "host",
      sortBy: "updated",
      taskIds: [taskId],
      limit: 1,
    });
    return result.items[0] ?? null;
  }

  async function readPendingPermissions(taskId: string): Promise<RemoteControlPendingPermission[]> {
    const task = await findTask(taskId);
    if (!task) return [];
    try {
      // existing-only：轮询只观察现有 runtime，不因远控页面打开而拉起 Agent。
      const snapshot = await agents.readSession({
        workspacePath: task.workspacePath,
        workspaceIdentity: task.workspaceIdentity,
        sessionId: taskId,
        messageLimit: 1,
        runtimePolicy: "existing-only",
      });
      return (snapshot.projection.pendingPermissions ?? []).map((permission) => ({
        requestId: permission.requestId,
        toolName: permission.toolName,
        reason: permission.reason,
        riskLevel: permission.riskLevel,
        options: permission.options.map((option) => ({
          optionId: option.optionId,
          kind: option.kind,
          name: option.name,
          ...(option.description ? { description: option.description } : {}),
        })),
      }));
    } catch {
      // runtime 未启动或已回收时没有待审批交互；读取失败不影响会话正文。
      return [];
    }
  }

  return {
    async listSessions() {
      const result = await tasks.listTaskList({
        kind: "all",
        workspaceScopes: "host",
        sortBy: "updated",
        limit: 50,
      });
      return result.items.map((item) => ({
        taskId: item.taskId,
        title: item.title,
        workspacePath: item.workspacePath,
        updatedAt: item.updatedAt,
        ...(item.status ? { status: item.status } : {}),
      }));
    },

    async readSession(taskId) {
      const task = await findTask(taskId);
      if (!task) throw new Error("task not found");
      const result = await agents.conversationRowsRangeV4(
        withTrustedRaspberryCodeAgentV4Connection(
          {
            workspacePath: task.workspacePath,
            workspaceIdentity: task.workspaceIdentity,
            sessionId: taskId,
            limit: MAX_REMOTE_ROWS,
          },
          { connectionId: "host-remote-control", clientMode: "desktop-continuous" },
        ),
      );
      const { messages, running } = projectRows(result.rows);
      return {
        taskId,
        title: task.title,
        workspacePath: task.workspacePath,
        running,
        messages,
        pendingPermissions: await readPendingPermissions(taskId),
        ...(task.lastError ? { error: task.lastError.message } : {}),
      };
    },

    async sendPrompt(taskId, text, attachments) {
      const task = await findTask(taskId);
      if (!task) throw new Error("task not found");
      const promptAttachments = attachments?.map(toPromptAttachment);
      await tasks.sendPrompt({
        taskId,
        traceId: createSessionTraceId(),
        content: text,
        clientId: "web-remote-control",
        clientLabel: "Web 远控",
        clientMode: "web-remote-replayable",
        ...(promptAttachments?.length ? { attachments: promptAttachments } : {}),
      });
    },

    async readAttachment(params) {
      const task = await findTask(params.taskId);
      if (!task) throw new Error("task not found");
      const chunks: string[] = [];
      let offset = 0;
      let mediaType = params.mime;
      let totalBytes = 0;
      for (let page = 0; page < 64; page += 1) {
        const base = {
          workspacePath: task.workspacePath,
          workspaceIdentity: task.workspaceIdentity,
          sessionId: params.taskId,
          ref: params.ref,
          offset,
          limit: REMOTE_ATTACHMENT_CHUNK_BYTES,
        };
        const trusted = { connectionId: "host-remote-control", clientMode: "desktop-continuous" } as const;
        const result =
          params.rowId !== undefined && params.entityId
            ? await agents.conversationAttachmentReadV4(
                withTrustedRaspberryCodeAgentV4Connection(
                  {
                    ...base,
                    target: { rowId: params.rowId, entityId: params.entityId },
                    attachmentIndex: params.attachmentIndex ?? 0,
                  },
                  trusted,
                ),
              )
            : await agents.attachmentReadV4(
                withTrustedRaspberryCodeAgentV4Connection(base, trusted),
              );
        mediaType = result.mediaType;
        totalBytes = result.totalBytes;
        if (totalBytes > REMOTE_ATTACHMENT_READ_MAX_BYTES) {
          throw new Error("附件过大，无法在网页预览");
        }
        chunks.push(result.dataBase64);
        if (result.nextOffset === null) break;
        offset = result.nextOffset;
      }
      return { dataBase64: chunks.join(""), mediaType, totalBytes };
    },

    async respondPermission(params) {
      const task = await findTask(params.taskId);
      if (!task) throw new Error("task not found");
      const snapshot = await agents.readSession({
        workspacePath: task.workspacePath,
        workspaceIdentity: task.workspaceIdentity,
        sessionId: params.taskId,
        messageLimit: 1,
        runtimePolicy: "existing-only",
      });
      const pending = (snapshot.projection.pendingPermissions ?? []).find(
        (permission) => permission.requestId === params.permissionRequestId,
      );
      if (!pending) throw new Error("权限请求已失效");
      const option = pending.options.find((item) => item.optionId === params.optionId);
      if (!option) throw new Error("权限选项无效");
      await tasks.respondPermission({
        taskId: params.taskId,
        workspacePath: task.workspacePath,
        workspaceIdentity: task.workspaceIdentity,
        requestId: params.permissionRequestId,
        optionId: params.optionId,
        response: option.response,
      });
    },
  };
}

async function postJson<T>(url: string, token: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: { code?: number; msg?: string; data?: T };
  try {
    parsed = JSON.parse(text) as { code?: number; msg?: string; data?: T };
  } catch {
    throw new Error(`relay API returned non-JSON (HTTP ${response.status})`);
  }
  if (!response.ok || parsed.code !== 0 || parsed.data === undefined) {
    // 401 保留在错误上：设备身份可能已被服务端重置/撤销，连接侧据此重新注册。
    throw markShareAuthError(
      new Error(parsed.msg || `relay API failed with HTTP ${response.status}`),
      response.status,
    );
  }
  return parsed.data;
}

/**
 * 启动被控 relay。返回 null 表示当前环境未配置分享服务或缺少必要服务。
 * 同一安装的多个 Host 会使用同一个 device_sid；relay 以最后连接者为准，
 * 被 KICKED 的 Host 停止重连，避免多窗口互相踢下线。
 */
export function startRemoteControlRelay(params: {
  services: ServiceCollection;
  logger: RemoteControlLogger;
}): RemoteControlRelayHandle | null {
  const { services, logger } = params;
  const config = resolveShareServiceConfig();
  if (!config.registrationToken) {
    logger.info("[remote-control] registration token missing; relay disabled");
    return null;
  }
  const credentialService = services.getOptional(ICredentialService);
  if (!credentialService) {
    logger.warn("[remote-control] credential service missing; relay disabled");
    return null;
  }
  // 闭包捕获需要显式别名：connect 是提升的函数声明，TS 不会把上面的收窄带进闭包。
  const credentials = credentialService;
  const host = createHostAdapter(services);
  if (!host) {
    logger.warn("[remote-control] task/agent service missing; relay disabled");
    return null;
  }

  let disposed = false;
  let kicked = false;
  let socket: WebSocket | null = null;
  let heartbeat: NodeJS.Timeout | null = null;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let reconnectAttempt = 0;
  let deviceSid: string | null = null;

  const handler = createRemoteControlHandler(host, {
    name: hostname(),
    platform: process.platform,
  });

  function clearHeartbeat(): void {
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  }

  function startHeartbeat(): void {
    clearHeartbeat();
    heartbeat = setInterval(() => {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "pair_status_query" }));
      }
    }, HEARTBEAT_MS);
    heartbeat.unref?.();
  }

  function scheduleReconnect(): void {
    if (disposed || kicked || reconnectTimer) return;
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** reconnectAttempt, RECONNECT_MAX_MS);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
    reconnectTimer.unref?.();
  }

  async function onMessage(ws: WebSocket, data: RawData): Promise<void> {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(data.toString()) as Record<string, unknown>;
    } catch {
      return;
    }
    if (message.type === "data") {
      const response = await handler(message.payload);
      const responses = Array.isArray(response) ? response : response ? [response] : [];
      for (const item of responses) {
        if (ws.readyState !== WebSocket.OPEN) break;
        try {
          ws.send(JSON.stringify({ type: "data", payload: item }));
        } catch (error) {
          // 单帧超过 relay 上限时只丢这一帧，不能让异常打断后续请求。
          logger.warn("[remote-control] relay send failed", error);
          break;
        }
      }
      return;
    }
    if (message.type === "error") {
      const code = typeof message.code === "string" ? message.code : "";
      if (code === "KICKED") {
        kicked = true;
        logger.info("[remote-control] relay kicked by another host; stop reconnecting");
        ws.close();
        return;
      }
      if (code === "DEVICE_OFFLINE") {
        // 终端断开后，设备侧在途响应会收到该错误；设备保持连接等待下一个终端。
        return;
      }
      logger.warn("[remote-control] relay error", message);
    }
  }

  async function connect(): Promise<void> {
    if (disposed || kicked) return;
    try {
      const session = await withShareDeviceAuth({
        credentialService: credentials,
        baseUrl: config.baseUrl,
        registrationToken: config.registrationToken!,
        run: async (device) => {
          const registered = await postJson<{ device_sid: string }>(
            `${config.baseUrl}/api/v1/remote/device`,
            device.token,
            { device_mid: device.deviceId },
          );
          const issued = await postJson<{ token: string; expires_in: number }>(
            `${config.baseUrl}/api/v1/remote/token`,
            device.token,
            { role: "device", device_sid: registered.device_sid },
          );
          return { device, deviceSid: registered.device_sid, issued };
        },
      });
      deviceSid = session.deviceSid;
      if (disposed) return;
      const wsUrl = `${config.baseUrl.replace(/^http/u, "ws")}/api/v1/remote/ws2?token=${encodeURIComponent(
        session.issued.token,
      )}&mid=${encodeURIComponent(session.device.deviceId)}`;
      const ws = new WebSocket(wsUrl);
      socket = ws;
      ws.on("open", () => {
        reconnectAttempt = 0;
        ws.send(
          JSON.stringify({
            type: "auth_init",
            device_sid: deviceSid,
            meta: { name: hostname(), platform: process.platform },
          }),
        );
        startHeartbeat();
        logger.info("[remote-control] relay connected", { deviceSid });
      });
      ws.on("message", (data) => {
        void onMessage(ws, data);
      });
      ws.on("close", () => {
        if (socket === ws) socket = null;
        clearHeartbeat();
        scheduleReconnect();
      });
      ws.on("error", (error) => {
        logger.warn("[remote-control] relay socket error", error);
      });
    } catch (error) {
      logger.warn("[remote-control] relay connect failed", error);
      scheduleReconnect();
    }
  }

  void connect();

  return {
    dispose() {
      disposed = true;
      clearHeartbeat();
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      socket?.close();
      socket = null;
    },
  };
}
