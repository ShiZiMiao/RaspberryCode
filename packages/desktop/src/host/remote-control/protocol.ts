// Web 远控应用层协议：relay 只透传 data.payload，本文件定义 payload 形状与设备侧处理。
// 终端（浏览器）与设备（桌面 Host）都使用 JSON 文本；协议不兼容变化时提升 protocol 版本。
import { createHash } from "node:crypto";

export const REMOTE_CONTROL_PROTOCOL_VERSION = 2;

/** 单次附件读取上限：网页只预览图片，超过该大小只展示文件元信息。 */
export const REMOTE_ATTACHMENT_READ_MAX_BYTES = 5 * 1024 * 1024;
/** 网页上传单文件上限；与 agent 侧 20MB 上限相比留出移动端内存余量。 */
export const REMOTE_ATTACHMENT_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
/** 上传分块大小（解码后字节）；base64 后约 341KB，低于 relay 单帧限制。 */
export const REMOTE_ATTACHMENT_CHUNK_BYTES = 256 * 1024;
export const REMOTE_ATTACHMENT_MAX_FILES = 3;
const STAGED_UPLOAD_TTL_MS = 10 * 60 * 1000;
const MAX_STAGED_UPLOADS = 6;

export interface RemoteControlSessionSummary {
  taskId: string;
  title: string;
  workspacePath: string;
  updatedAt: number;
  status?: string;
}

export interface RemoteControlAttachmentMeta {
  ref: string;
  fileName: string;
  mime: string;
  bytes: number;
  /** 在 userInput row 的 attachments 数组中的序号，读取内容时回传。 */
  index: number;
  rowId: number;
  entityId?: string;
}

export interface RemoteControlMessage {
  role: "user" | "assistant" | "tool";
  text: string;
  createdAt: number;
  toolName?: string;
  toolStatus?: string;
  attachments?: RemoteControlAttachmentMeta[];
}

export interface RemoteControlPendingPermission {
  requestId: string;
  toolName: string;
  reason: string;
  riskLevel: string;
  options: Array<{
    optionId: string;
    kind: string;
    name: string;
    description?: string;
  }>;
}

export interface RemoteControlSessionSnapshot {
  taskId: string;
  title: string;
  workspacePath: string;
  running: boolean;
  messages: RemoteControlMessage[];
  pendingPermissions: RemoteControlPendingPermission[];
  /** 最近一次失败的可展示原因；成功轮次不携带。 */
  error?: string;
}

export interface RemoteControlDeviceInfo {
  name: string;
  platform: string;
  version?: string;
}

/** 已暂存并校验完成的网页上传附件；由协议层组装后交给 Host 发送。 */
export interface RemoteControlUploadedAttachment {
  fileName: string;
  mime: string;
  sizeBytes: number;
  dataBase64: string;
}

export interface RemoteControlAttachmentReadParams {
  taskId: string;
  ref: string;
  mime: string;
  rowId?: number;
  entityId?: string;
  attachmentIndex?: number;
}

export interface RemoteControlAttachmentReadResult {
  dataBase64: string;
  mediaType: string;
  totalBytes: number;
}

/** 设备侧能力：由 Host 注入，协议层不直接依赖具体 service。 */
export interface RemoteControlHost {
  listSessions(): Promise<RemoteControlSessionSummary[]>;
  readSession(taskId: string): Promise<RemoteControlSessionSnapshot>;
  sendPrompt(
    taskId: string,
    text: string,
    attachments?: RemoteControlUploadedAttachment[],
  ): Promise<void>;
  readAttachment(params: RemoteControlAttachmentReadParams): Promise<RemoteControlAttachmentReadResult>;
  respondPermission(params: {
    taskId: string;
    permissionRequestId: string;
    optionId: string;
  }): Promise<void>;
}

interface StagedUpload {
  taskId: string;
  fileName: string;
  mime: string;
  totalBytes: number;
  totalChunks: number;
  checksum: string;
  chunks: string[];
  createdAt: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function sha256Base64Chunks(chunks: string[]): string {
  const hash = createHash("sha256");
  for (const chunk of chunks) {
    hash.update(Buffer.from(chunk, "base64"));
  }
  return `sha256:${hash.digest("hex")}`;
}

/**
 * 把一条终端 payload 转成设备响应；返回 null 表示忽略（未知类型或缺少必填字段）。
 * 处理函数不抛错：所有失败都转成 error 响应，避免一条坏请求打断 relay 连接。
 * 返回数组表示一次请求需要多条响应（附件读取按块回传）。
 */
export function createRemoteControlHandler(
  host: RemoteControlHost,
  device: RemoteControlDeviceInfo,
): (payload: unknown) => Promise<unknown | unknown[] | null> {
  const stagedUploads = new Map<string, StagedUpload>();

  function pruneStagedUploads(): void {
    const now = Date.now();
    for (const [uploadId, upload] of stagedUploads) {
      if (now - upload.createdAt > STAGED_UPLOAD_TTL_MS) stagedUploads.delete(uploadId);
    }
  }

  function takeStagedUploads(
    taskId: string,
    attachments: unknown,
  ): RemoteControlUploadedAttachment[] {
    if (!Array.isArray(attachments) || attachments.length === 0) return [];
    if (attachments.length > REMOTE_ATTACHMENT_MAX_FILES) {
      throw new Error(`最多一次发送 ${REMOTE_ATTACHMENT_MAX_FILES} 个附件`);
    }
    const resolved: RemoteControlUploadedAttachment[] = [];
    for (const item of attachments) {
      if (!item || typeof item !== "object") throw new Error("附件参数无效");
      const record = item as Record<string, unknown>;
      const uploadId = record.uploadId;
      if (!isNonEmptyString(uploadId)) throw new Error("附件 uploadId 无效");
      const staged = stagedUploads.get(uploadId);
      if (!staged) throw new Error("附件上传已过期，请重新上传");
      if (staged.taskId !== taskId) throw new Error("附件不属于当前任务");
      if (staged.chunks.length !== staged.totalChunks) {
        throw new Error("附件尚未上传完成");
      }
      if (sha256Base64Chunks(staged.chunks) !== staged.checksum) {
        throw new Error("附件校验失败，请重新上传");
      }
      resolved.push({
        fileName: staged.fileName,
        mime: staged.mime,
        sizeBytes: staged.totalBytes,
        dataBase64: staged.chunks.join(""),
      });
      stagedUploads.delete(uploadId);
    }
    return resolved;
  }

  return async (payload) => {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return null;
    }
    const message = payload as Record<string, unknown>;
    const type = typeof message.type === "string" ? message.type : "";
    const requestId = typeof message.requestId === "string" ? message.requestId : undefined;
    switch (type) {
      case "hello":
        return {
          type: "hello_ack",
          protocol: REMOTE_CONTROL_PROTOCOL_VERSION,
          device,
          ...(requestId ? { requestId } : {}),
        };
      case "ping":
        return { type: "pong", ...(requestId ? { requestId } : {}) };
      case "sessions.list": {
        if (!requestId) return null;
        try {
          return {
            type: "sessions.list.result",
            requestId,
            sessions: await host.listSessions(),
          };
        } catch (error) {
          return { type: "error", requestId, message: errorMessage(error) };
        }
      }
      case "session.read": {
        if (!requestId || typeof message.taskId !== "string") return null;
        try {
          return {
            type: "session.read.result",
            requestId,
            ...(await host.readSession(message.taskId)),
          };
        } catch (error) {
          return { type: "error", requestId, message: errorMessage(error) };
        }
      }
      case "session.prompt": {
        if (!requestId || typeof message.taskId !== "string" || typeof message.text !== "string") {
          return null;
        }
        const text = message.text.trim();
        const hasAttachments = Array.isArray(message.attachments) && message.attachments.length > 0;
        if (!text && !hasAttachments) {
          return { type: "error", requestId, message: "empty prompt" };
        }
        try {
          const attachments = takeStagedUploads(message.taskId, message.attachments);
          await host.sendPrompt(message.taskId, text, attachments);
          return { type: "session.prompt.result", requestId, ok: true };
        } catch (error) {
          return { type: "error", requestId, message: errorMessage(error) };
        }
      }
      case "attachment.read": {
        if (!requestId || typeof message.taskId !== "string" || typeof message.ref !== "string") {
          return null;
        }
        try {
          const result = await host.readAttachment({
            taskId: message.taskId,
            ref: message.ref,
            mime: typeof message.mime === "string" ? message.mime : "application/octet-stream",
            ...(isNonNegativeInteger(message.rowId) ? { rowId: message.rowId } : {}),
            ...(isNonEmptyString(message.entityId) ? { entityId: message.entityId } : {}),
            ...(isNonNegativeInteger(message.attachmentIndex)
              ? { attachmentIndex: message.attachmentIndex }
              : {}),
          });
          // 单帧 base64 可能超过 relay 限制，按 256KB 解码块回传；网页按 seq 组装。
          const chunkChars = Math.floor((REMOTE_ATTACHMENT_CHUNK_BYTES / 3) * 4);
          const responses: unknown[] = [];
          let seq = 0;
          for (let offset = 0; offset < result.dataBase64.length; offset += chunkChars) {
            const dataBase64 = result.dataBase64.slice(offset, offset + chunkChars);
            const done = offset + chunkChars >= result.dataBase64.length;
            responses.push({
              type: "attachment.read.chunk",
              requestId,
              seq,
              dataBase64,
              mediaType: result.mediaType,
              totalBytes: result.totalBytes,
              done,
            });
            seq += 1;
          }
          if (responses.length === 0) {
            responses.push({
              type: "attachment.read.chunk",
              requestId,
              seq: 0,
              dataBase64: "",
              mediaType: result.mediaType,
              totalBytes: result.totalBytes,
              done: true,
            });
          }
          return responses;
        } catch (error) {
          return { type: "error", requestId, message: errorMessage(error) };
        }
      }
      case "attachment.upload.begin": {
        if (!requestId || typeof message.taskId !== "string") return null;
        const uploadId = message.uploadId;
        const fileName = message.fileName;
        const mime = message.mime;
        const totalBytes = message.totalBytes;
        const totalChunks = message.totalChunks;
        const checksum = message.checksum;
        if (
          !isNonEmptyString(uploadId) ||
          !isNonEmptyString(fileName) ||
          !isNonEmptyString(mime) ||
          !isNonNegativeInteger(totalBytes) ||
          !isNonNegativeInteger(totalChunks) ||
          !isNonEmptyString(checksum)
        ) {
          return { type: "error", requestId, message: "附件上传参数无效" };
        }
        if (totalBytes > REMOTE_ATTACHMENT_UPLOAD_MAX_BYTES) {
          return { type: "error", requestId, message: "附件超过 10MB 上限" };
        }
        if (totalChunks !== Math.ceil(totalBytes / REMOTE_ATTACHMENT_CHUNK_BYTES)) {
          return { type: "error", requestId, message: "附件分块数量不匹配" };
        }
        pruneStagedUploads();
        if (stagedUploads.size >= MAX_STAGED_UPLOADS) {
          return { type: "error", requestId, message: "待发送附件过多，请稍后重试" };
        }
        stagedUploads.set(uploadId, {
          taskId: message.taskId,
          fileName,
          mime,
          totalBytes,
          totalChunks,
          checksum,
          chunks: [],
          createdAt: Date.now(),
        });
        return { type: "attachment.upload.begin.result", requestId, ok: true };
      }
      case "attachment.upload.chunk": {
        if (!requestId || !isNonEmptyString(message.uploadId)) return null;
        const staged = stagedUploads.get(message.uploadId);
        if (!staged) return { type: "error", requestId, message: "附件上传已过期" };
        if (!isNonNegativeInteger(message.chunkIndex) || typeof message.dataBase64 !== "string") {
          return { type: "error", requestId, message: "附件分块参数无效" };
        }
        if (message.chunkIndex !== staged.chunks.length) {
          return { type: "error", requestId, message: "附件分块顺序错误" };
        }
        staged.chunks.push(message.dataBase64);
        return {
          type: "attachment.upload.chunk.result",
          requestId,
          nextChunkIndex: staged.chunks.length,
        };
      }
      case "attachment.upload.commit": {
        if (!requestId || !isNonEmptyString(message.uploadId)) return null;
        const staged = stagedUploads.get(message.uploadId);
        if (!staged) return { type: "error", requestId, message: "附件上传已过期" };
        if (staged.chunks.length !== staged.totalChunks) {
          return { type: "error", requestId, message: "附件尚未上传完成" };
        }
        if (sha256Base64Chunks(staged.chunks) !== staged.checksum) {
          stagedUploads.delete(message.uploadId);
          return { type: "error", requestId, message: "附件校验失败，请重新上传" };
        }
        return { type: "attachment.upload.commit.result", requestId, ok: true };
      }
      case "attachment.upload.abort": {
        if (!requestId || !isNonEmptyString(message.uploadId)) return null;
        stagedUploads.delete(message.uploadId);
        return { type: "attachment.upload.abort.result", requestId, ok: true };
      }
      case "permission.respond": {
        if (
          !requestId ||
          typeof message.taskId !== "string" ||
          !isNonEmptyString(message.permissionRequestId) ||
          !isNonEmptyString(message.optionId)
        ) {
          return null;
        }
        try {
          await host.respondPermission({
            taskId: message.taskId,
            permissionRequestId: message.permissionRequestId,
            optionId: message.optionId,
          });
          return { type: "permission.respond.result", requestId, ok: true };
        } catch (error) {
          return { type: "error", requestId, message: errorMessage(error) };
        }
      }
      default:
        return null;
    }
  };
}
