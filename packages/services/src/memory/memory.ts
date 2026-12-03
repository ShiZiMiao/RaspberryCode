import type {
  Memory,
  MemoryConfig,
  RaspberryCodeGlobalMemorySyncSnapshot,
} from "@raspberrycode/shared";
import { ServiceChannels } from "@raspberrycode/shared";
import { createServiceDescriptor } from "../descriptors.js";

export const PROJECT_MEMORY_PREVIEW_LIMIT_EXCEEDED_ERROR_CODE =
  "PROJECT_MEMORY_PREVIEW_LIMIT_EXCEEDED";
export const PROJECT_MEMORY_FILE_CHANGED_ERROR_CODE = "PROJECT_MEMORY_FILE_CHANGED";

export interface ProjectMemoryFileSummary {
  name: string;
  /** 已由 MemoryService 校验并限制在本地 Project Memory 根目录内的实际路径。 */
  path: string;
  kind: "index" | "item";
  size: number;
  updatedAt: number;
}

export interface ProjectMemoryWorkspaceSummary {
  id: string;
  label: string;
  updatedAt: number;
  files: ProjectMemoryFileSummary[];
}

export interface GlobalMemoryFileSummary {
  name: string;
  path: string;
  kind: "index" | "item";
  size: number;
  updatedAt: number;
  type?: "user" | "feedback" | "reference";
  explicit?: boolean;
  stale?: boolean;
  lastVerifiedAt?: string;
}

export interface GlobalMemorySummary {
  rootDir: string;
  updatedAt: number;
  files: GlobalMemoryFileSummary[];
}

export interface GlobalMemoryStatus {
  enabled: boolean;
  rootDir: string;
  count: number;
  staleCount: number;
  candidateCount: number;
  rejectedCount: number;
}

export interface IMemoryService {
  /**
   * 加载指定 agent 的 memory 文件
   * @param workspacePath workspace 路径
   * @param agentId agent ID (如 'claude', 'gemini' 等)
   */
  loadMemory(params: {
    workspacePath: string;
    agentId: string;
  }): Promise<{ memory: Memory | null }>;

  /**
   * 保存 memory 配置
   */
  saveMemory(params: {
    workspacePath: string;
    agentId: string;
    config: MemoryConfig;
  }): Promise<void>;

  /**
   * 清除 memory 内容
   */
  clearMemory(params: { workspacePath: string; agentId: string }): Promise<void>;

  /**
   * 获取用户级 memory 目录路径，并确保目录存在
   */
  getUserMemoryDirectory(): Promise<{ path: string }>;

  /** 列出当前本地 profile 中可查看的 Project Memory。 */
  listProjectMemories(): Promise<ProjectMemoryWorkspaceSummary[]>;

  /** 原样读取一个 Project Memory Markdown 文件。 */
  readProjectMemoryFile(params: {
    workspaceId: string;
    fileName: string;
  }): Promise<{ content: string; updatedAt: number }>;

  /** 列出当前本地 profile 的 Global Memory。 */
  listGlobalMemories(): Promise<GlobalMemorySummary | null>;

  /** 原样读取一个 Global Memory Markdown 文件。 */
  readGlobalMemoryFile(params: {
    fileName: string;
  }): Promise<{ content: string; updatedAt: number }>;

  /** 删除一条 Global Memory，并写入 tombstone。 */
  deleteGlobalMemory(params: { fileName: string }): Promise<void>;

  /** 标记一条 Global Memory 为已验证。 */
  verifyGlobalMemory(params: { fileName: string }): Promise<void>;

  /** 清空全部 Global Memory，并为每条写入 tombstone。 */
  clearGlobalMemories(): Promise<void>;

  /** 返回 Global Memory 的只读状态摘要。 */
  getGlobalMemoryStatus(): Promise<GlobalMemoryStatus>;

  /** 构建本机 Global Memory 同步快照（只含 user + feedback）。 */
  buildGlobalMemorySyncSnapshot(params: {
    machineId: string;
  }): Promise<RaspberryCodeGlobalMemorySyncSnapshot>;

  /** 应用远程 namespace 快照；本机是 source of truth，已存在的本地事实优先。 */
  applyGlobalMemorySyncSnapshot(snapshot: RaspberryCodeGlobalMemorySyncSnapshot): Promise<void>;
}

export const IMemoryService = createServiceDescriptor<IMemoryService>(ServiceChannels.Memory);
