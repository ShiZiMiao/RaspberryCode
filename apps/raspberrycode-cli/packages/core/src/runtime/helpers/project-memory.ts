import type { AgentRuntimeConfig } from "../types.js";
import {
  resolveGlobalMemoryRoot,
  resolveRemoteGlobalMemoryRoot,
} from "../../memory/global/global-root.js";
import { resolveProjectMemoryRoot } from "../../memory/project-root.js";

export function resolveEnabledProjectMemoryRoot(
  config: AgentRuntimeConfig,
  workspacePath: string,
): string | undefined {
  const memory = config.memory;
  if (!memory?.enabled || memory.use === false || !memory.cliStorageRoot) return undefined;
  if (!isMainMemoryTaskType(config.taskType)) return undefined;

  return resolveProjectMemoryRoot({
    cliStorageRoot: memory.cliStorageRoot,
    workspaceIdentity: memory.workspaceIdentity,
    workspacePath,
  });
}

export function resolveEnabledGlobalMemoryRoot(
  config: AgentRuntimeConfig,
): string | undefined {
  const memory = config.memory;
  if (!memory?.enabled || memory.use === false || !memory.cliStorageRoot) return undefined;
  if (memory.global?.enabled !== true) return undefined;
  if (!isMainMemoryTaskType(config.taskType)) return undefined;

  if (config.remoteSessionId && memory.global.machineId) {
    return resolveRemoteGlobalMemoryRoot({
      cliStorageRoot: memory.cliStorageRoot,
      machineId: memory.global.machineId,
    });
  }
  return resolveGlobalMemoryRoot({ cliStorageRoot: memory.cliStorageRoot });
}

export function isMainMemoryTaskType(taskType: AgentRuntimeConfig["taskType"]): boolean {
  return (
    taskType === undefined ||
    taskType === "interactive" ||
    taskType === "fork" ||
    taskType === "selection_side_chat" ||
    taskType === "workflow_parent"
  );
}
