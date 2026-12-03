import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";

export interface GlobalSyncState {
  version: 1;
  lastSyncedAt?: string;
  remoteMachineId?: string;
  hashes: Record<string, string>;
}

const EMPTY_SYNC_STATE: GlobalSyncState = {
  version: 1,
  hashes: {},
};

export async function readGlobalSyncState(input: {
  fileSystem: FileSystemPort;
  path: string;
  trace?: TraceContext;
}): Promise<GlobalSyncState> {
  try {
    const read = await input.fileSystem.readTextFile({
      path: input.path,
      trace: input.trace,
    });
    const parsed: unknown = JSON.parse(read.content);
    if (!isRecord(parsed) || parsed.version !== 1) return { ...EMPTY_SYNC_STATE, hashes: {} };
    return {
      version: 1,
      ...(typeof parsed.lastSyncedAt === "string" ? { lastSyncedAt: parsed.lastSyncedAt } : {}),
      ...(typeof parsed.remoteMachineId === "string"
        ? { remoteMachineId: parsed.remoteMachineId }
        : {}),
      hashes: isStringRecord(parsed.hashes) ? parsed.hashes : {},
    };
  } catch {
    return { ...EMPTY_SYNC_STATE, hashes: {} };
  }
}

export async function writeGlobalSyncState(input: {
  fileSystem: FileSystemPort;
  path: string;
  state: GlobalSyncState;
  trace?: TraceContext;
}): Promise<void> {
  await input.fileSystem.writeTextFile({
    path: input.path,
    content: `${JSON.stringify(input.state, null, 2)}\n`,
    createParents: true,
    atomic: true,
    trace: input.trace,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    isRecord(value) &&
    Object.values(value).every((item) => typeof item === "string")
  );
}
