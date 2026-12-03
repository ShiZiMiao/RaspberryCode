import { join } from "node:path";

const MACHINE_ID_PATTERN = /[^a-zA-Z0-9_-]/gu;

export function sanitizeGlobalMachineId(machineId: string): string {
  const sanitized = machineId.replace(MACHINE_ID_PATTERN, "-").replace(/^-+|-+$/gu, "");
  return sanitized.length > 0 ? sanitized : "unknown";
}

export function resolveGlobalMemoryRoot(input: { cliStorageRoot: string }): string {
  return join(input.cliStorageRoot, "memories", "global", "memory");
}

export function resolveGlobalCandidatesRoot(input: { cliStorageRoot: string }): string {
  return join(input.cliStorageRoot, "memories", "global", "candidates");
}

export function resolveGlobalReferenceCandidatesRoot(input: { cliStorageRoot: string }): string {
  return join(input.cliStorageRoot, "memories", "global", "reference-candidates");
}

export function resolveGlobalRejectedRoot(input: { cliStorageRoot: string }): string {
  return join(input.cliStorageRoot, "memories", "global", ".rejected");
}

export function resolveGlobalSyncStatePath(input: { cliStorageRoot: string }): string {
  return join(input.cliStorageRoot, "memories", "global", ".sync-state.json");
}

export function resolveRemoteGlobalMemoryRoot(input: {
  cliStorageRoot: string;
  machineId: string;
}): string {
  return join(
    input.cliStorageRoot,
    "memories",
    "global",
    "machines",
    sanitizeGlobalMachineId(input.machineId),
    "memory",
  );
}

export function resolveRemoteGlobalCandidatesRoot(input: {
  cliStorageRoot: string;
  machineId: string;
}): string {
  return join(
    input.cliStorageRoot,
    "memories",
    "global",
    "machines",
    sanitizeGlobalMachineId(input.machineId),
    "candidates",
  );
}

export function resolveRemoteGlobalRejectedRoot(input: {
  cliStorageRoot: string;
  machineId: string;
}): string {
  return join(
    input.cliStorageRoot,
    "memories",
    "global",
    "machines",
    sanitizeGlobalMachineId(input.machineId),
    ".rejected",
  );
}
