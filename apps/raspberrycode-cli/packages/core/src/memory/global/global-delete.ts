import { join } from "node:path";

import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";

import { writeGlobalTombstone } from "./global-tombstone.js";
import { rebuildGlobalMemoryIndex } from "./global-write.js";

export async function deleteGlobalMemoryFact(input: {
  fileSystem: FileSystemPort;
  memoryRoot: string;
  rejectedRoot: string;
  name: string;
  description: string;
  nowMs: number;
  machineId?: string;
  reason?: string;
  trace?: TraceContext;
}): Promise<void> {
  await writeGlobalTombstone({
    fileSystem: input.fileSystem,
    rootDir: input.rejectedRoot,
    tombstone: {
      name: input.name,
      description: input.description,
      deletedAt: new Date(input.nowMs).toISOString(),
      ...(input.machineId ? { machineId: input.machineId } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
    },
    trace: input.trace,
  });
  await input.fileSystem.removeFile({
    path: join(input.memoryRoot, `${input.name}.md`),
    missingOk: true,
    trace: input.trace,
  });
  await rebuildGlobalMemoryIndex({
    fileSystem: input.fileSystem,
    rootDir: input.memoryRoot,
    trace: input.trace,
  });
}
