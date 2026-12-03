import type { TraceContext } from "../deps.js";
import type { AgentRuntimeInternal } from "../internal.js";
import {
  resolveGlobalMemoryRoot,
  resolveGlobalRejectedRoot,
  resolveRemoteGlobalMemoryRoot,
  resolveRemoteGlobalRejectedRoot,
} from "../../memory/global/global-root.js";
import {
  applyGlobalMemorySyncSnapshot,
  buildGlobalMemorySyncSnapshot,
  type GlobalMemorySyncSnapshot,
} from "../../memory/global/global-memory-sync.js";
import { isMainMemoryTaskType } from "../helpers/project-memory.js";
import { loadGlobalMemoryIndexContent } from "./context.js";

/**
 * 远程 Global Memory 双向同步：应用 Host 快照并返回本机 namespace 快照。
 *
 * - 远程 session 只读写 `machines/<machineId>/`，与远程主机自己的 `memory/` 隔离。
 * - 本地 session 使用本机 Global root，供 Host 侧回写远程学习结果。
 * - machineId 不匹配时拒绝，避免跨 machine 访问。
 */
export async function syncGlobalMemory(
  this: AgentRuntimeInternal,
  snapshot: GlobalMemorySyncSnapshot,
  traceContext?: TraceContext,
): Promise<GlobalMemorySyncSnapshot | undefined> {
  const memory = this.config.memory;
  if (!memory?.enabled || memory.use === false || !memory.cliStorageRoot) return undefined;
  if (memory.global?.enabled !== true) return undefined;
  if (!isMainMemoryTaskType(this.config.taskType)) return undefined;
  if (!this.fileSystemPort) return undefined;

  const machineId = memory.global.machineId;
  const isRemote = Boolean(this.config.remoteSessionId && machineId);
  if (isRemote && snapshot.machineId !== machineId) {
    this.logger?.warn("Global Memory sync rejected: machineId mismatch", {
      event: "memory.global.sync.rejected",
      module: "core.runtime",
      reason: "machine_id_mismatch",
      sessionId: this.sessionId,
    });
    return undefined;
  }

  const memoryRoot = isRemote
    ? resolveRemoteGlobalMemoryRoot({
        cliStorageRoot: memory.cliStorageRoot,
        machineId: machineId!,
      })
    : resolveGlobalMemoryRoot({ cliStorageRoot: memory.cliStorageRoot });
  const rejectedRoot = isRemote
    ? resolveRemoteGlobalRejectedRoot({
        cliStorageRoot: memory.cliStorageRoot,
        machineId: machineId!,
      })
    : resolveGlobalRejectedRoot({ cliStorageRoot: memory.cliStorageRoot });

  await applyGlobalMemorySyncSnapshot({
    fileSystem: this.fileSystemPort,
    memoryRoot,
    rejectedRoot,
    snapshot,
    trace: traceContext,
  });
  // 同步后刷新本 runtime 的 Global index，让后续 turn 读到最新内容。
  if (this.globalMemoryRoot === memoryRoot) {
    this.globalMemoryIndexContent = await loadGlobalMemoryIndexContent(this, memoryRoot);
  }
  return buildGlobalMemorySyncSnapshot({
    fileSystem: this.fileSystemPort,
    memoryRoot,
    rejectedRoot,
    machineId: machineId ?? "local",
    trace: traceContext,
  });
}
